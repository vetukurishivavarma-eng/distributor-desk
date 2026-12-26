// Uttamam Retail (apps/uttamam-retail): the retail shop's own app, a business of its own (26-Dec-2026: "don't mix distributor with retail").
// The only link: the product list. Names, MRP and retailer rates come from Distributor Desk, so a change there is not typed again here.
// Stock, sales and cash are the shop's own: every entry is kept here for good, in order; each phone works out stock and cash from them (retail.ts).
import { createHash } from 'node:crypto';
import { headSeq } from './sync.mjs';
const httpErr = (status, message) => Object.assign(new Error(message), { status });
const PAGE = 2000;

export async function initRetail(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS desk_retail(seq BIGSERIAL PRIMARY KEY, id TEXT NOT NULL UNIQUE, op JSONB NOT NULL, by_user INT, by_name TEXT NOT NULL DEFAULT '',
    at TIMESTAMPTZ NOT NULL DEFAULT now())`);
}
const p100 = (x) => Math.round((Number(x) || 0) * 100);
let cache = { head: -1, top: '', v: '', list: [] }; // read again only when a product changed in Distributor Desk
async function productList(pool) {
  const head = headSeq();
  if (cache.head === head) return cache;
  const top = (await pool.query("SELECT COALESCE(max(seq), 0) || '/' || count(*) x FROM desk_rows WHERE t = 'products'")).rows[0].x;
  if (top === cache.top) return (cache = { ...cache, head });
  // never the landing price or the distributor's stock; Badam milk is no longer sold
  const list = (await pool.query(`SELECT k, d->>'name' name, d->>'code' code, d->>'category' cat, d->>'mrp' mrp, d->>'price' price FROM desk_rows
    WHERE t = 'products' AND NOT deleted ORDER BY k`)).rows.filter((r) => r.name && !/^\s*badam/i.test(r.cat ?? ''))
    .map((r) => ({ pid: `d${r.k}`, name: r.name.slice(0, 200), code: (r.code ?? '').slice(0, 60), group: ((r.cat ?? '').replace(/^Dairy · /, '') || 'Other').slice(0, 60), mrp: p100(r.mrp), rate: p100(r.price) }));
  return (cache = { head, top, v: createHash('sha256').update(JSON.stringify(list)).digest('hex').slice(0, 16), list });
}

// ---- checking what a phone sends ----
const text = (v, max, empty = true) => typeof v === 'string' && v.length <= max && (empty || v.trim() !== '');
const whole = (v, max = 1e8, min = 0) => Number.isSafeInteger(v) && v >= min && v <= max;
const day = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const item = (l) => text(l?.pid, 80, false) && text(l.name, 200, false) && text(l.code, 60) && text(l.group, 60) && whole(l.mrp) && whole(l.rate);
const some = (o) => Array.isArray(o.lines) && o.lines.length > 0 && o.lines.length <= 2000;
const SHAPE = {
  sale: (o) => (o.payment === 'Cash' || o.payment === 'UPI') && text(o.reference, 60) && some(o)
    && o.lines.every((l) => text(l?.pid, 80, false) && text(l.name, 200) && whole(l.qty, 1e5, 1) && whole(l.mrp, 1e8, 1) && whole(l.rate)),
  return: (o) => text(o.saleId, 60, false) && text(o.pid, 80, false) && whole(o.qty, 1e5, 1) && typeof o.restock === 'boolean',
  product: (o) => item(o) && /^own-/.test(o.pid) && o.mrp > 0,
  receive: (o) => some(o) && o.lines.every((l) => item(l) && whole(l.qty, 1e5, 1)),
  count: (o) => some(o) && o.lines.every((l) => item(l) && whole(l.counted, 1e5) && whole(l.was, 1e7, -1e7)),
  close: (o) => day(o.day) && whole(o.opening) && whole(o.counted) && whole(o.expected, 1e10, -1e10),
  reopen: (o) => day(o.day),
};
function check(me, o) {
  if (!Object.hasOwn(SHAPE, o.type) || !SHAPE[o.type](o)) return 'This entry could not be read.';
  if (o.type === 'reopen' && me.role !== 'admin') return 'Only an admin can open a closed day again.';
  return o;
}

/** POST /retail-api/sync { since, ops, listV }: keeps the new entries (sent twice = kept once) and returns everything newer than `since`,
 *  and the product list when it is not the one the phone has. */
export async function retailSync(pool, me, b) {
  const since = Number(b?.since) || 0, ops = b?.ops ?? [], rejected = [];
  if (!Array.isArray(ops) || ops.length > 200) throw httpErr(400, 'Send at most 200 entries at a time.');
  if (ops.length) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN'); await c.query('SELECT pg_advisory_xact_lock(7002)'); // one at a time: seq order = the order kept
      for (const o of ops) {
        if (!o || typeof o !== 'object' || !text(o.id, 60, false) || !whole(o.at, Number.MAX_SAFE_INTEGER, 1)) throw httpErr(400, 'Bad entry.');
        if ((await c.query('SELECT 1 FROM desk_retail WHERE id = $1', [o.id])).rowCount) continue;
        const r = check(me, o);
        if (typeof r === 'string') { rejected.push({ id: o.id, why: r }); continue; }
        await c.query('INSERT INTO desk_retail(id, op, by_user, by_name) VALUES ($1, $2, $3, $4)', [o.id, { ...r, at: Math.min(o.at, Date.now()) }, me.id, me.name]);
      }
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }
  const rows = (await pool.query('SELECT seq, op FROM desk_retail WHERE seq > $1 ORDER BY seq LIMIT $2', [since, PAGE])).rows;
  const { v, list } = await productList(pool);
  return { ops: rows.map((r) => r.op), seq: rows.length ? Number(rows[rows.length - 1].seq) : since, more: rows.length === PAGE, rejected,
    listV: v, ...(b?.listV === v ? {} : { list }), user: { name: me.name, role: me.role },
    shop: { name: 'Uttamam Retail' }, bills: [], billsFrom: Number.MAX_SAFE_INTEGER }; // these three only for the 0.2.0 app
}
