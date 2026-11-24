// Shared live data. One generic row store: every synced row of every table lives in desk_rows as JSON with a timestamp.
// Phones PUSH their changed rows (last write wins by timestamp) and PULL everything newer than their cursor (seq).
// Writes are serialized with an advisory lock so seq order == commit order and a puller can never skip a row.
const httpErr = (status, message) => Object.assign(new Error(message), { status });

export const TABLES = ['settings', 'products', 'retailers', 'orders', 'order_items', 'payments', 'returns', 'stock_moves', 'crates', 'standing', 'purchases'];
// Who may write which table, and which tables they may delete from (a delete is a tombstone row).
const WRITE = { admin: TABLES, ops: TABLES.filter((t) => t !== 'settings'), delivery: ['payments', 'returns', 'crates'] };
const DELETE = { admin: TABLES, ops: ['orders', 'order_items', 'crates', 'payments', 'standing'], delivery: [] };
const MAX_CHANGES = 500;

export async function initSync(pool) {
  await pool.query(`
    CREATE SEQUENCE IF NOT EXISTS desk_row_seq;
    CREATE TABLE IF NOT EXISTS desk_rows(t TEXT NOT NULL, k TEXT NOT NULL, d JSONB, ts BIGINT NOT NULL, deleted BOOLEAN NOT NULL DEFAULT false,
      seq BIGINT NOT NULL, by_user INT, PRIMARY KEY(t, k));
    CREATE INDEX IF NOT EXISTS ix_desk_rows_seq ON desk_rows(seq);
    CREATE TABLE IF NOT EXISTS desk_devices(n SERIAL PRIMARY KEY, user_id INT, at TIMESTAMPTZ NOT NULL DEFAULT now());`);
}

/** A new phone install gets its own number: row ids it creates are n * 1e9 + counter, so ids never collide between phones. */
export async function newDevice(pool, me) {
  return { n: (await pool.query('INSERT INTO desk_devices(user_id) VALUES ($1) RETURNING n', [me.id])).rows[0].n };
}

const rowOut = (r) => ({ t: r.t, k: r.k, d: r.deleted ? null : r.d, ts: Number(r.ts), seq: Number(r.seq) });

export async function push(pool, me, body) {
  const changes = body?.changes;
  if (!Array.isArray(changes) || changes.length > MAX_CHANGES) throw httpErr(400, `Send at most ${MAX_CHANGES} changes at a time.`);
  const canWrite = WRITE[me.role] ?? [], canDelete = DELETE[me.role] ?? [];
  const rejected = [];
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock(7001)');
    const now = Date.now();
    for (const ch of changes) {
      if (!TABLES.includes(ch?.t) || typeof ch.k !== 'string' || ch.k.length > 100 || !Number.isFinite(ch.ts)) throw httpErr(400, 'Bad change.');
      const del = ch.d === null;
      if (!del && (typeof ch.d !== 'object' || Array.isArray(ch.d))) throw httpErr(400, 'Bad change.');
      const cur = (await c.query('SELECT t, k, d, ts, deleted, seq FROM desk_rows WHERE t = $1 AND k = $2', [ch.t, ch.k])).rows[0];
      if (!(del ? canDelete : canWrite).includes(ch.t)) { rejected.push({ ...ch, cur: cur ? rowOut(cur) : null }); continue; }
      const ts = Math.min(ch.ts, now + 60_000); // a phone with a wrong clock cannot win forever
      if (cur && Number(cur.ts) > ts) continue; // older than what the server has: ignore, the puller brings the newer one
      let d = ch.d;
      // Ops may edit a shop but never its credit limit (admin only): keep what the server has.
      if (!del && ch.t === 'retailers' && me.role !== 'admin') d = { ...d, credit_limit: cur && !cur.deleted ? cur.d.credit_limit ?? 0 : 0 };
      await c.query(`INSERT INTO desk_rows(t, k, d, ts, deleted, seq, by_user) VALUES ($1, $2, $3, $4, $5, nextval('desk_row_seq'), $6)
        ON CONFLICT (t, k) DO UPDATE SET d = EXCLUDED.d, ts = EXCLUDED.ts, deleted = EXCLUDED.deleted, seq = EXCLUDED.seq, by_user = EXCLUDED.by_user`,
        [ch.t, ch.k, del ? null : JSON.stringify(d), ts, del, me.id]);
    }
    await c.query('COMMIT');
    return { ok: true, rejected };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}

export async function pull(pool, since, limit = 500) {
  const n = Math.max(0, Number(since) || 0), lim = Math.min(1000, Math.max(1, Number(limit) || 500));
  const { rows } = await pool.query('SELECT t, k, d, ts, deleted, seq FROM desk_rows WHERE seq > $1 ORDER BY seq LIMIT $2', [n, lim]);
  return { rows: rows.map(rowOut), seq: rows.length ? Number(rows[rows.length - 1].seq) : n, more: rows.length === lim };
}
