// Moving to a new Postgres (e.g. Neon's monthly network transfer used up): in Render's environment either add MOVE_TO_URL = the NEW
// database (DATABASE_URL left as the old one), or set DATABASE_URL to the NEW database and MIGRATE_FROM_URL to the old one. On start, if the new database is still empty, every table is copied across (ids and the sync
// sequence kept, so phones carry on syncing and stay logged in), then the server runs on the new one. Remove MIGRATE_FROM_URL afterwards.
// Also: the full export used by "Download full backup" on the admin page.
import pg from 'pg';

/** Every table the server keeps, parents first. desk_app (the APK) last: the biggest. */
export const ALL = ['desk_users', 'desk_sessions', 'desk_devices', 'desk_rows', 'desk_backups', 'desk_snapshots', 'desk_bills', 'desk_bank_mail', 'desk_track', 'desk_history', 'desk_retail', 'desk_app'];

export function poolFor(url, max = 3) {
  const u = new URL(url);
  u.searchParams.delete('channel_binding'); u.searchParams.delete('sslmode'); // node-pg does not understand Neon's params
  return new pg.Pool({ connectionString: u.toString(), ssl: ['localhost', '127.0.0.1'].includes(u.hostname) ? false : true, max });
}
// dates and times copied as Postgres wrote them (a JS Date would drop the microseconds)
const EXACT = { getTypeParser: (oid, fmt) => ([1082, 1083, 1114, 1184, 1266].includes(oid) ? (v) => v : pg.types.getTypeParser(oid, fmt)) };
const exists = async (pool, t) => (await pool.query('SELECT to_regclass($1) r', [t])).rows[0].r != null;
// jsonb / json values come back as objects: send them back as JSON text (node-pg would turn a JS array into a Postgres array)
const jsonCols = async (pool, t) => new Set((await pool.query(`SELECT column_name c FROM information_schema.columns WHERE table_name = $1 AND data_type IN ('json', 'jsonb')`, [t])).rows.map((r) => r.c));

/** Copy all tables from `from` into `to` (tables already created there by the normal start-up). Only into a database without business data. */
export async function copyAll(from, to, log = console.log) {
  // "empty" = no business data: logins alone (an admin someone created while it ran empty) do not count and are wiped by the copy
  if ((await to.query('SELECT count(*) n FROM desk_rows')).rows[0].n > 0) {
    log('migrate: the new database already has data, nothing copied');
    return null;
  }
  // the old database must really be Distributor Desk's: a wrong address (another project, an empty database) must stop the server,
  // never leave it running on an empty one (4-Dec-2026: phones would be logged out and anyone could create the first admin)
  const users = (await exists(from, 'desk_users')) ? Number((await from.query('SELECT count(*) n FROM desk_users')).rows[0].n) : 0;
  const rowsN = (await exists(from, 'desk_rows')) ? Number((await from.query('SELECT count(*) n FROM desk_rows')).rows[0].n) : 0;
  if (!users || !rowsN) throw new Error(`the old database has no Distributor Desk data (${users} users, ${rowsN} rows): wrong address?`);
  const done = {};
  const c = await to.connect();
  try {
    await c.query('BEGIN');
    // whatever the new database picked up while it ran empty (bank mail checks, an admin created on it): gone, the copy is the truth
    const here = [];
    for (const t of ALL) if (await exists(to, t)) here.push(t);
    if (here.length) await c.query(`TRUNCATE ${here.join(', ')} RESTART IDENTITY CASCADE`);
    for (const t of ALL) {
      if (!(await exists(from, t)) || !(await exists(to, t))) continue;
      const { rows, fields } = await from.query({ text: `SELECT * FROM ${t}`, types: EXACT });
      const have = new Set((await to.query('SELECT column_name c FROM information_schema.columns WHERE table_name = $1', [t])).rows.map((r) => r.c));
      const cols = fields.map((f) => f.name).filter((n) => have.has(n)), js = await jsonCols(to, t);
      for (let i = 0; i < rows.length; i += 200) {
        const part = rows.slice(i, i + 200), vals = [];
        const ph = part.map((r) => `(${cols.map((col) => { const v = r[col]; vals.push(js.has(col) && v != null ? JSON.stringify(v) : v); return `$${vals.length}`; }).join(',')})`);
        await c.query(`INSERT INTO ${t}(${cols.join(',')}) VALUES ${ph.join(',')}`, vals);
      }
      // SERIAL ids continue after the copied ones
      for (const col of cols) {
        const seq = (await c.query('SELECT pg_get_serial_sequence($1, $2) s', [t, col])).rows[0].s;
        if (seq && rows.length) await c.query(`SELECT setval($1, (SELECT max(${col}) FROM ${t}))`, [seq]);
      }
      done[t] = rows.length;
    }
    // the sync cursor: phones pull "rows after seq N", so new rows must get higher numbers than any phone has seen
    const top = (await c.query('SELECT max(seq) m FROM desk_rows')).rows[0].m;
    if (top != null) await c.query("SELECT setval('desk_row_seq', $1)", [top]);
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  log(`migrate: copied ${Object.entries(done).map(([t, n]) => `${t} ${n}`).join(', ')}`);
  return done;
}

/** Everything in one JSON file (the APK left out: publish it again; bill PDFs as base64). For "Download full backup". */
export async function exportAll(pool) {
  const out = { app: 'distributor-desk', kind: 'full-server-backup', at: new Date().toISOString(), tables: {} };
  for (const t of ALL) {
    if (t === 'desk_app' || !(await exists(pool, t))) continue;
    out.tables[t] = (await pool.query(`SELECT * FROM ${t}`)).rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Buffer.isBuffer(v) ? { base64: v.toString('base64') } : v])));
  }
  return out;
}
