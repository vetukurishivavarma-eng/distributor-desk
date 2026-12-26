// Uttamam Retail (apps/uttamam-retail): the shop's own app, linked to Distributor Desk (26-Dec-2026).
// Every entry of the shop is kept here for good, in order; each phone works out stock and cash from them (retail.ts).
// Bills the stock point makes for the linked shop are shown to it at the rate on the bill. The shop never sees anything else of the business.
import { headSeq } from './sync.mjs';
const httpErr = (status, message) => Object.assign(new Error(message), { status });
const PAGE = 2000, SHOW_DAYS = 45;

export async function initRetail(pool) {
  await pool.query(`CREATE TABLE IF NOT EXISTS desk_retail(seq BIGSERIAL PRIMARY KEY, id TEXT NOT NULL UNIQUE, op JSONB NOT NULL, by_user INT, by_name TEXT NOT NULL DEFAULT '',
    at TIMESTAMPTZ NOT NULL DEFAULT now())`);
}
const istStart = (ms) => Math.floor((ms + 5.5 * 3600e3) / 864e5) * 864e5 - 5.5 * 3600e3;

/** The shop an admin linked (setting retail_shop = "<shop id>@<when>"), or null. */
async function shopOf(q) {
  const v = (await q.query("SELECT d->>'v' v FROM desk_rows WHERE t = 'settings' AND k = 'retail_shop' AND NOT deleted")).rows[0]?.v;
  const m = /^(\d+)@(\d+)$/.exec(v ?? '');
  if (!m) return null;
  const r = (await q.query("SELECT d->>'name' name FROM desk_rows WHERE t = 'retailers' AND k = $1 AND NOT deleted", [m[1]])).rows[0];
  return r ? { id: m[1], name: r.name, from: istStart(Number(m[2])) } : null;
}
const p100 = (x) => Math.round((Number(x) || 0) * 100);
/** Bills of the linked shop (one, or the recent ones), lines added up per product. */
async function billsOf(q, shop, id = null) {
  const since = Math.max(shop.from, Date.now() - SHOW_DAYS * 864e5);
  const os = (await q.query(`SELECT k, d FROM desk_rows WHERE t = 'orders' AND NOT deleted AND d->>'retailer_id' = $1 AND (d->>'created_at')::numeric >= $2
    AND ($3::text IS NULL OR k = $3) ORDER BY (d->>'created_at')::numeric`, [shop.id, id == null ? since : shop.from, id])).rows;
  if (!os.length) return [];
  const items = (await q.query("SELECT d FROM desk_rows WHERE t = 'order_items' AND NOT deleted AND d->>'order_id' = ANY($1) ORDER BY (d->>'id')::numeric", [os.map((o) => o.k)])).rows.map((r) => r.d);
  const ps = new Map((await q.query("SELECT k, d FROM desk_rows WHERE t = 'products' AND k = ANY($1)", [[...new Set(items.map((i) => String(i.product_id)))]])).rows.map((r) => [r.k, r.d]));
  return os.map((o) => {
    const lines = new Map();
    for (const i of items.filter((x) => String(x.order_id) === o.k)) {
      const p = ps.get(String(i.product_id)), pid = i.product_id == null ? `x-${String(i.name).slice(0, 60)}` : `d${i.product_id}`, l = lines.get(pid);
      if (l) l.qty += Number(i.qty);
      else lines.set(pid, { pid, name: p?.name ?? i.name, code: p?.code || pid, mrp: p100(p?.mrp), rate: p100(i.price), qty: Number(i.qty) });
    }
    return { id: Number(o.k), at: Number(o.d.created_at), total: Number(o.d.total), lines: [...lines.values()] };
  });
}
let cache = { head: -1, at: 0, shop: null, bills: [] }; // asked again only when something was saved in Distributor Desk
async function linked(pool) {
  const head = headSeq(), day = istStart(Date.now());
  if (cache.head !== head || cache.at !== day) { const shop = await shopOf(pool); cache = { head, at: day, shop, bills: shop ? await billsOf(pool, shop) : [] }; }
  return cache;
}

// ---- checking what a phone sends ----
const text = (v, max, empty = true) => typeof v === 'string' && v.length <= max && (empty || v.trim() !== '');
const whole = (v, max = 1e8, min = 0) => Number.isSafeInteger(v) && v >= min && v <= max;
const day = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const SHAPE = {
  sale: (o) => (o.payment === 'Cash' || o.payment === 'UPI') && text(o.reference, 60) && Array.isArray(o.lines) && o.lines.length > 0 && o.lines.length <= 500
    && o.lines.every((l) => text(l?.pid, 80, false) && text(l.name, 200) && whole(l.qty, 1e5, 1) && whole(l.mrp, 1e8, 1) && whole(l.rate)),
  return: (o) => text(o.saleId, 60, false) && text(o.pid, 80, false) && whole(o.qty, 1e5, 1) && typeof o.restock === 'boolean',
  product: (o) => text(o.pid, 80, false) && text(o.name, 200, false) && text(o.code, 60) && whole(o.mrp, 1e8, 1) && whole(o.rate),
  count: (o) => text(o.pid, 80, false) && whole(o.counted, 1e5) && Number.isFinite(o.was) && Math.abs(o.was) <= 1e7,
  close: (o) => day(o.day) && whole(o.opening) && whole(o.counted) && whole(o.expected, 1e10, -1e10),
  reopen: (o) => day(o.day),
  bill: (o) => whole(o.billId, Number.MAX_SAFE_INTEGER, 1) && Array.isArray(o.lines) && o.lines.length <= 500 && o.lines.every((l) => text(l?.pid, 300, false) && Number.isFinite(l.got) && l.got >= 0 && l.got <= 1e5),
};
async function check(c, me, o) {
  if (!SHAPE[o.type]?.(o)) return 'This entry could not be read.';
  if (o.type === 'reopen' && me.role !== 'admin') return 'Only an admin can open a closed day again.';
  if (o.type !== 'bill') return o;
  if ((await c.query("SELECT 1 FROM desk_retail WHERE op->>'type' = 'bill' AND op->>'billId' = $1", [String(o.billId)])).rowCount) return 'This bill was already taken into stock on another phone.';
  const shop = await shopOf(c), b = shop && (await billsOf(c, shop, String(o.billId)))[0];
  if (!b) return 'The stock point cancelled this bill.';
  const got = new Map(o.lines.map((l) => [l.pid, l.got])); // names, rates and billed packets always from the bill itself
  if (b.lines.some((l) => !got.has(l.pid)) || o.lines.length !== b.lines.length) return 'The stock point changed this bill. Check it and receive it again.';
  return { ...o, lines: b.lines.map(({ qty, ...l }) => ({ ...l, billed: qty, got: got.get(l.pid) })) };
}

/** POST /retail-api/sync { since, ops }: keeps the new entries (sent twice = kept once) and returns everything newer than `since`. */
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
        const r = await check(c, me, o);
        if (typeof r === 'string') { rejected.push({ id: o.id, why: r }); continue; }
        await c.query('INSERT INTO desk_retail(id, op, by_user, by_name) VALUES ($1, $2, $3, $4)', [o.id, { ...r, at: Math.min(o.at, Date.now()) }, me.id, me.name]);
      }
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }
  const rows = (await pool.query('SELECT seq, op FROM desk_retail WHERE seq > $1 ORDER BY seq LIMIT $2', [since, PAGE])).rows;
  const { shop, bills } = await linked(pool);
  return { ops: rows.map((r) => r.op), seq: rows.length ? Number(rows[rows.length - 1].seq) : since, more: rows.length === PAGE, rejected,
    shop: shop && { name: shop.name }, billsFrom: shop ? Math.max(shop.from, Date.now() - (SHOW_DAYS - 1) * 864e5) : 0, bills, user: { name: me.name, role: me.role } };
}
