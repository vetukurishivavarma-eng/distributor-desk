// Accounts for Distributor Desk: admin / ops / delivery / stock (the stock point: shelf counts only). Passwords are scrypt-hashed, sessions are random tokens
// (only their sha256 is stored). The first account ever created becomes admin; after that, only an admin adds users.
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';

export const ROLES = ['admin', 'ops', 'delivery', 'stock', 'partner', 'checker', 'retail']; // retail (26-Dec-2026): the Uttamam Retail shop app only, nothing in Distributor Desk // checker (1.42.0): sees the Checks, reads only // partner = investor: looks at Business as on date only (1.27.0)
const SESSION_DAYS = 90;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const httpErr = (status, message) => Object.assign(new Error(message), { status });

export function hashPassword(pw) {
  const salt = randomBytes(16).toString('hex');
  return `scrypt$${salt}$${scryptSync(pw, salt, 32).toString('hex')}`;
}
export function checkPassword(pw, stored) {
  const [kind, salt, hash] = String(stored).split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const a = Buffer.from(hash, 'hex'), b = scryptSync(pw, salt, 32);
  return a.length === b.length && timingSafeEqual(a, b);
}

const cleanUser = (s) => String(s ?? '').trim().toLowerCase();
function validate({ username, password, name, role }, needPassword = true) {
  const u = cleanUser(username);
  if (!/^[a-z0-9._-]{3,30}$/.test(u)) throw httpErr(400, 'Username: 3 to 30 letters, digits, dot, dash or underscore.');
  if (needPassword && (typeof password !== 'string' || password.length < 6)) throw httpErr(400, 'Password must be at least 6 characters.');
  if (role !== undefined && !ROLES.includes(role)) throw httpErr(400, 'Role must be admin, ops, delivery, stock, partner, checker or retail.');
  return { username: u, name: String(name ?? '').trim().slice(0, 60) || u };
}

export async function initAuth(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS desk_users(id SERIAL PRIMARY KEY, username TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin','ops','delivery','stock','partner','checker','retail')), pass TEXT NOT NULL, active BOOLEAN NOT NULL DEFAULT true,
      at TIMESTAMPTZ NOT NULL DEFAULT now());
    CREATE TABLE IF NOT EXISTS desk_sessions(token TEXT PRIMARY KEY, user_id INT NOT NULL REFERENCES desk_users(id) ON DELETE CASCADE,
      at TIMESTAMPTZ NOT NULL DEFAULT now(), expires TIMESTAMPTZ NOT NULL);`);
  // a deleted login keeps its row (so its name stays on everything it entered); it can never log in again
  await pool.query('ALTER TABLE desk_users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ');
  // 1.25.3: a login that is not ops/admin may still upload GCMMF bills (switched on per login by admin; e.g. a van driver)
  await pool.query('ALTER TABLE desk_users ADD COLUMN IF NOT EXISTS can_bills BOOLEAN NOT NULL DEFAULT false');
  await pool.query('ALTER TABLE desk_users ADD COLUMN IF NOT EXISTS can_receive_bills BOOLEAN NOT NULL DEFAULT false');
  // 1.46.52: a login opened by an admin / ops from their own login: whose it really is
  await pool.query('ALTER TABLE desk_sessions ADD COLUMN IF NOT EXISTS opened_by INT');
  // the stock point login (1.23.0): widen the role check on an existing table
  await pool.query(`ALTER TABLE desk_users DROP CONSTRAINT IF EXISTS desk_users_role_check;
    ALTER TABLE desk_users ADD CONSTRAINT desk_users_role_check CHECK (role IN ('admin','ops','delivery','stock','partner','checker','retail'))`);
}

// Slow down password guessing: 8 wrong tries per username+address per 15 minutes.
const fails = new Map();
function throttle(key, bad) {
  const now = Date.now();
  const f = (fails.get(key) ?? []).filter((t) => now - t < 15 * 60e3);
  if (!bad && f.length >= 8) throw httpErr(429, 'Too many wrong tries. Wait 15 minutes.');
  if (bad) f.push(now);
  fails.set(key, f);
}

async function newSession(pool, user) {
  const token = randomBytes(32).toString('hex');
  await pool.query("INSERT INTO desk_sessions(token, user_id, expires) VALUES ($1, $2, now() + $3 * interval '1 day')", [sha(token), user.id, SESSION_DAYS]);
  return { token, user: { id: user.id, username: user.username, name: user.name, role: user.role, can_bills: !!user.can_bills, can_receive_bills: !!user.can_receive_bills } };
}

export async function status(pool) {
  return { needsSetup: (await pool.query('SELECT 1 FROM desk_users LIMIT 1')).rowCount === 0 };
}

/** Only works while no user exists: the first person to open the app becomes admin. */
export async function setup(pool, b) {
  const v = validate({ ...b, role: 'admin' });
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('LOCK TABLE desk_users IN EXCLUSIVE MODE');
    if ((await c.query('SELECT 1 FROM desk_users LIMIT 1')).rowCount) throw httpErr(409, 'Setup is already done. Ask your admin for a login.');
    const { rows } = await c.query("INSERT INTO desk_users(username, name, role, pass) VALUES ($1, $2, 'admin', $3) RETURNING id, username, name, role",
      [v.username, v.name, hashPassword(b.password)]);
    await c.query('COMMIT');
    return newSession(pool, rows[0]);
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

export async function login(pool, b, ip) {
  const u = cleanUser(b?.username), key = `${u}|${ip}`;
  throttle(key, false);
  const { rows } = await pool.query('SELECT id, username, name, role, pass, active, can_bills, can_receive_bills FROM desk_users WHERE username = $1', [u]);
  const r = rows[0];
  // Same work whether or not the user exists, so timing does not reveal usernames.
  const ok = checkPassword(String(b?.password ?? ''), r?.pass ?? 'scrypt$00$00');
  if (!r || !ok || !r.active) { throttle(key, true); throw httpErr(401, 'Wrong username or password.'); }
  fails.delete(key);
  // the shop's login opens only the shop app; the shop app takes the shop's login and those who run it
  if (r.role === 'retail' && b?.app !== 'uttamam-retail') throw httpErr(403, 'This login is for the Uttamam Retail app.');
  if (b?.app === 'uttamam-retail' && !['retail', 'admin', 'ops'].includes(r.role)) throw httpErr(403, 'This login is not for the Uttamam Retail app. Ask your admin.');
  return newSession(pool, r);
}

/**
 * Open another person's login without the password (client 29-Dec-2026): an admin any login, ops the riders' only. It ends after 12 hours,
 * when the opener logs out of it, and at once when the opener is switched off or loses the role (userFor checks it on every call).
 */
const MAY_OPEN = "(o.role = 'admin' OR (o.role = 'ops' AND u.role = 'delivery'))";
export async function openable(pool, me) {
  if (me.opened_by) return [];
  return (await pool.query(`SELECT u.id, u.username, u.name, u.role FROM desk_users u JOIN desk_users o ON o.id = $1
    WHERE u.active AND u.deleted_at IS NULL AND u.id <> o.id AND u.role <> 'retail' AND ${MAY_OPEN} ORDER BY u.name`, [me.id])).rows;
}
export async function openLogin(pool, me, id) {
  if (me.opened_by) throw httpErr(403, 'Go back to your own login first.');
  const u = (await pool.query(`SELECT u.* FROM desk_users u JOIN desk_users o ON o.id = $1 WHERE u.id = $2 AND u.active AND u.deleted_at IS NULL AND u.id <> o.id AND u.role <> 'retail' AND ${MAY_OPEN}`, [me.id, id])).rows[0];
  if (!u) throw httpErr(403, 'You cannot open this login.');
  const token = randomBytes(32).toString('hex');
  await pool.query("INSERT INTO desk_sessions(token, user_id, expires, opened_by) VALUES ($1, $2, now() + interval '12 hours', $3)", [sha(token), u.id, me.id]);
  return { token, user: { id: u.id, username: u.username, name: u.name, role: u.role, can_bills: !!u.can_bills, can_receive_bills: !!u.can_receive_bills } };
}

/** User for a Bearer token, or null. */
export async function userFor(pool, header) {
  const m = /^Bearer ([0-9a-f]{64})$/.exec(header ?? '');
  if (!m) return null;
  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.name, u.role, u.can_bills, u.can_receive_bills, s.opened_by FROM desk_sessions s JOIN desk_users u ON u.id = s.user_id LEFT JOIN desk_users o ON o.id = s.opened_by
      WHERE s.token = $1 AND s.expires > now() AND u.active AND (s.opened_by IS NULL OR (o.active AND ${MAY_OPEN}))`,
    [sha(m[1])]);
  return rows[0] ?? null;
}

export const logout = (pool, header) => {
  const m = /^Bearer ([0-9a-f]{64})$/.exec(header ?? '');
  return m ? pool.query('DELETE FROM desk_sessions WHERE token = $1', [sha(m[1])]) : null;
};

// ---- user management (admin) ----
export const listUsers = async (pool) => (await pool.query('SELECT id, username, name, role, active, at, can_bills, can_receive_bills FROM desk_users WHERE deleted_at IS NULL ORDER BY id')).rows;

export async function addUser(pool, b) {
  const v = validate(b);
  if (!ROLES.includes(b.role)) throw httpErr(400, 'Pick a role.');
  checkBillPermissions(b);
  try {
    return (await pool.query('INSERT INTO desk_users(username, name, role, pass, can_bills, can_receive_bills) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, username, name, role, active, at, can_bills, can_receive_bills',
      [v.username, v.name, b.role, hashPassword(b.password), b.can_bills ?? false, b.role === 'stock' && !!b.can_receive_bills])).rows[0];
  } catch (e) { throw e.code === '23505' ? httpErr(409, 'That username is taken.') : e; }
}

function checkBillPermissions(b) {
  for (const key of ['can_bills', 'can_receive_bills']) {
    if (b[key] !== undefined && typeof b[key] !== 'boolean') throw httpErr(400, key + ' must be true or false.');
  }
}

/** Change role / name / active / password. Never leaves the business without an active admin. */
export async function updateUser(pool, id, b, me) {
  const { rows } = await pool.query('SELECT id, role, active FROM desk_users WHERE id = $1 AND deleted_at IS NULL', [id]);
  if (!rows[0]) throw httpErr(404, 'No such user');
  const role = b.role ?? rows[0].role, active = b.active ?? rows[0].active;
  if (!ROLES.includes(role)) throw httpErr(400, 'Role must be admin, ops, delivery, stock, partner, checker or retail.');
  if (b.password !== undefined && (typeof b.password !== 'string' || b.password.length < 6)) throw httpErr(400, 'Password must be at least 6 characters.');
  if ((role !== 'admin' || !active) && rows[0].role === 'admin' && rows[0].active) {
    const n = (await pool.query("SELECT count(*)::int n FROM desk_users WHERE role = 'admin' AND active AND id <> $1", [id])).rows[0].n;
    if (!n) throw httpErr(400, 'There must be at least one active admin.');
  }
  checkBillPermissions(b);
  await pool.query('UPDATE desk_users SET role = $2, active = $3, name = COALESCE($4, name), pass = COALESCE($5, pass), can_bills = COALESCE($6, can_bills), can_receive_bills = CASE WHEN $2 = \'stock\' THEN COALESCE($7, can_receive_bills) ELSE false END WHERE id = $1',
    [id, role, active, b.name ? String(b.name).trim().slice(0, 60) : null, b.password ? hashPassword(b.password) : null, b.can_bills ?? null, b.can_receive_bills ?? null]);
  // A password reset or a deactivation ends that person's sessions (except the admin's own current one).
  if (b.password || !active) await pool.query('DELETE FROM desk_sessions WHERE (user_id = $1 OR opened_by = $1) AND ($2::int IS NULL OR user_id <> $2)', [id, me?.id ?? null]);
  return (await pool.query('SELECT id, username, name, role, active, at, can_bills, can_receive_bills FROM desk_users WHERE id = $1', [id])).rows[0];
}

/** Delete a login for good (admin). Nothing they entered is touched: bills, payments, deliveries, returns, corrections and GPS points
 *  stay exactly as they are, with their name. The row is kept (marked deleted, username freed for reuse) so old entries still show who.
 *  Not yourself, and never the last active admin. */
export async function deleteUser(pool, id, me) {
  if (me && me.id === id) throw httpErr(400, 'You cannot delete your own login.');
  const { rows } = await pool.query('SELECT id, role, active, username FROM desk_users WHERE id = $1 AND deleted_at IS NULL', [id]);
  if (!rows[0]) throw httpErr(404, 'No such user');
  if (rows[0].role === 'admin' && rows[0].active) {
    const n = (await pool.query("SELECT count(*)::int n FROM desk_users WHERE role = 'admin' AND active AND deleted_at IS NULL AND id <> $1", [id])).rows[0].n;
    if (!n) throw httpErr(400, 'There must be at least one active admin.');
  }
  await pool.query("UPDATE desk_users SET deleted_at = now(), active = false, username = '~deleted-' || id || '-' || username WHERE id = $1", [id]);
  await pool.query('DELETE FROM desk_sessions WHERE user_id = $1', [id]); // logged out everywhere at once
  return { ok: true };
}
