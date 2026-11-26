// Admin tools: daily backups of the shared data (with restore) and uploading a new app version. Used by the /admin web page.
import { gzipSync, gunzipSync } from 'node:zlib';

const KEEP = 30; // backups kept (daily ones + manual + "before restore")
const DAY = 24 * 3600e3;
const httpErr = (status, message) => Object.assign(new Error(message), { status });

export async function initAdmin(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS desk_backups(id SERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(), kind TEXT NOT NULL,
    rows INT NOT NULL, bytes INT NOT NULL, data BYTEA NOT NULL);`);
}

/** Copy every shared row (deleted ones too) into one gzipped snapshot. */
export async function backupNow(pool, kind = 'manual') {
  const { rows } = await pool.query('SELECT t, k, d, ts, deleted FROM desk_rows ORDER BY t, k');
  const data = gzipSync(JSON.stringify(rows));
  const r = (await pool.query('INSERT INTO desk_backups(kind, rows, bytes, data) VALUES ($1, $2, $3, $4) RETURNING id, at, kind, rows, bytes',
    [kind, rows.length, data.length, data])).rows[0];
  await pool.query('DELETE FROM desk_backups WHERE id NOT IN (SELECT id FROM desk_backups ORDER BY id DESC LIMIT $1)', [KEEP]);
  return r;
}

// The free server sleeps when idle, so a timer is not reliable: check (at most every 10 min) whenever the server is used,
// and back up if the newest daily backup is older than a day.
let lastCheck = 0, checking = false;
export function maybeDailyBackup(pool, force = false) {
  if (checking || (!force && Date.now() - lastCheck < 10 * 60e3)) return;
  checking = true; lastCheck = Date.now();
  (async () => {
    const last = (await pool.query("SELECT max(at) at FROM desk_backups WHERE kind = 'daily'")).rows[0].at;
    if (last && Date.now() - new Date(last).getTime() < DAY) return;
    if (!(await pool.query('SELECT 1 FROM desk_rows LIMIT 1')).rowCount) return; // nothing to keep yet
    const b = await backupNow(pool, 'daily');
    console.log(`daily backup #${b.id}: ${b.rows} rows, ${b.bytes} bytes`);
  })().catch((e) => console.error('daily backup failed', e)).finally(() => { checking = false; });
}

export const listBackups = async (pool) => (await pool.query('SELECT id, at, kind, rows, bytes FROM desk_backups ORDER BY id DESC')).rows;

/** Put the shared data back to a backup. Every phone follows at its next sync:
 *  rows in the backup are rewritten with a fresh timestamp (so they beat any older edit still waiting on a phone),
 *  rows added since are deleted. A "before restore" backup is taken first, so a restore can itself be undone. */
export async function restore(pool, id) {
  const b = (await pool.query('SELECT data FROM desk_backups WHERE id = $1', [id])).rows[0];
  if (!b) throw httpErr(404, 'No such backup');
  const snap = JSON.parse(gunzipSync(b.data).toString('utf8'));
  const before = await backupNow(pool, 'before restore');
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock(7001)'); // same lock as sync pushes: seq stays in commit order
    const now = Date.now();
    await c.query(`CREATE TEMP TABLE snap ON COMMIT DROP AS SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(t TEXT, k TEXT, d JSONB, deleted BOOLEAN)`, [JSON.stringify(snap)]);
    // rows that exist now but not (alive) in the backup -> deleted
    const del = await c.query(`UPDATE desk_rows r SET d = NULL, deleted = true, ts = $1, seq = nextval('desk_row_seq'), by_user = NULL
      WHERE NOT r.deleted AND NOT EXISTS (SELECT 1 FROM snap s WHERE s.t = r.t AND s.k = r.k AND NOT s.deleted)`, [now]);
    // every row of the backup -> back as it was
    const put = await c.query(`INSERT INTO desk_rows(t, k, d, ts, deleted, seq, by_user)
      SELECT t, k, CASE WHEN deleted THEN NULL ELSE d END, $1, deleted, nextval('desk_row_seq'), NULL FROM snap
      ON CONFLICT (t, k) DO UPDATE SET d = EXCLUDED.d, ts = EXCLUDED.ts, deleted = EXCLUDED.deleted, seq = EXCLUDED.seq, by_user = NULL`, [now]);
    await c.query('COMMIT');
    return { restored: put.rowCount, removed: del.rowCount, undo: before.id };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

// ---- new app version ----
async function raw(req, limit) {
  const chunks = []; let n = 0;
  for await (const c of req) { if ((n += c.length) > limit) throw httpErr(413, 'File is too big'); chunks.push(c); }
  return Buffer.concat(chunks);
}

/** Body = the APK bytes; headers x-version (e.g. 1.4.1) and x-version-code (e.g. 8). Refuses a lower or equal version code. */
export async function uploadApk(pool, req) {
  const version = String(req.headers['x-version'] ?? '').trim();
  const code = Number(req.headers['x-version-code']);
  if (!/^\d+\.\d+(\.\d+)?$/.test(version) || !Number.isInteger(code) || code <= 0) throw httpErr(400, 'Give the version (like 1.4.1) and the version code (a whole number).');
  const cur = (await pool.query('SELECT version_code, version FROM desk_app')).rows[0];
  if (cur && code <= cur.version_code) throw httpErr(400, `The server already has ${cur.version} (code ${cur.version_code}). The new version code must be higher.`);
  const apk = await raw(req, 150e6);
  if (apk.length < 1000 || apk.subarray(0, 2).toString('latin1') !== 'PK' || !apk.includes(Buffer.from('AndroidManifest.xml')))
    throw httpErr(400, 'That is not an APK file.');
  await pool.query(`INSERT INTO desk_app(id, version_code, version, apk) VALUES (1, $1, $2, $3)
    ON CONFLICT (id) DO UPDATE SET version_code = $1, version = $2, apk = $3, at = now()`, [code, version, apk]);
  return { version, version_code: code, bytes: apk.length };
}

/** Start fresh: every shared business row is deleted (as tombstones, so every phone empties itself at its next sync) and uploaded
 *  bills are removed. Logins, business details (settings), app versions and backups stay. A "before clear" backup is taken first. */
export async function clearAll(pool) {
  const before = await backupNow(pool, 'before clear');
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock(7001)');
    const r = await c.query(`UPDATE desk_rows SET d = NULL, deleted = true, ts = $1, seq = nextval('desk_row_seq'), by_user = NULL
      WHERE NOT deleted AND t <> 'settings'`, [Date.now()]);
    const b = await c.query('DELETE FROM desk_bills');
    await c.query('COMMIT');
    return { cleared: r.rowCount, bills: b.rowCount, undo: before.id };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
