// Uttamam Retail (apps/uttamam-retail): the retail shop's own app, a business of its own (26-Dec-2026: "don't mix distributor with retail").
// Two links. The product list: names, MRP and retailer rates come from Distributor Desk, so a change there is not typed again here.
// And (28-Dec-2026) the bills made there to the shop called "Uttamam Retail": shown to the shop until it accepts them, packets in its stock only then.
// Stock, sales and cash are the shop's own: every entry is kept here for good, in order; each phone works out stock and cash from them (retail.ts).
import { createHash, randomUUID } from 'node:crypto';
import { pdfText } from './pages.mjs';
import { parseDesk } from './parse.mjs';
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
  const list = (await pool.query(`SELECT k, d->>'name' name, d->>'unit' unit, d->>'code' code, d->>'category' cat, d->>'mrp' mrp, d->>'price' price FROM desk_rows
    WHERE t = 'products' AND NOT deleted ORDER BY k`)).rows.filter((r) => r.name && !/^\s*badam/i.test(r.cat ?? ''))
    .map((r) => ({ pid: `d${r.k}`, name: r.name.slice(0, 160), unit: (r.unit ?? '').trim().slice(0, 30), code: (r.code ?? '').slice(0, 60), group: ((r.cat ?? '').replace(/^Dairy · /, '') || 'Other').slice(0, 60), mrp: p100(r.mrp), rate: p100(r.price) }));
  return (cache = { head, top, v: createHash('sha256').update(JSON.stringify(list)).digest('hex').slice(0, 16), list });
}

// ---- bills Distributor Desk made to this shop ----
const SHOP = 'uttamam retail', SHOW_DAYS = 45;
/** The bills made to the shop's name there (one, or the last 45 days), lines added up per product. Never anything of another shop. */
async function billsTo(q, id = null) {
  const os = (await q.query(`SELECT o.k, o.d FROM desk_rows o JOIN desk_rows r ON r.t = 'retailers' AND r.k = o.d->>'retailer_id' AND NOT r.deleted AND lower(trim(r.d->>'name')) = $1
    WHERE o.t = 'orders' AND NOT o.deleted AND (o.d->>'created_at')::numeric >= $2 AND ($3::text IS NULL OR o.k = $3) ORDER BY (o.d->>'created_at')::numeric, o.k`, [SHOP, Date.now() - SHOW_DAYS * 864e5, id])).rows;
  if (!os.length) return [];
  const items = (await q.query("SELECT d FROM desk_rows WHERE t = 'order_items' AND NOT deleted AND d->>'order_id' = ANY($1) ORDER BY (d->>'id')::numeric", [os.map((o) => o.k)])).rows.map((r) => r.d);
  const ps = new Map((await q.query("SELECT k, d FROM desk_rows WHERE t = 'products' AND k = ANY($1)", [[...new Set(items.map((i) => String(i.product_id)))]])).rows.map((r) => [r.k, r.d]));
  return os.map((o) => {
    const lines = new Map();
    for (const i of items) {
      if (String(i.order_id) !== o.k || !(Number(i.qty) > 0)) continue;
      const p = ps.get(String(i.product_id)), pid = p ? `d${i.product_id}` : `x-${String(i.name).slice(0, 60)}`, l = lines.get(pid);
      if (l) l.qty = Math.round((l.qty + Number(i.qty)) * 1000) / 1000;
      else lines.set(pid, { pid, name: String(p?.name ?? i.name).slice(0, 160), unit: String(p?.unit ?? i.unit ?? '').trim().slice(0, 30), code: String(p?.code ?? '').slice(0, 60), group: ((p?.category ?? '').replace(/^Dairy · /, '') || 'Other').slice(0, 60), mrp: p100(p?.mrp), rate: p100(i.price), qty: Number(i.qty) });
    }
    return { id: o.k, at: Number(o.d.created_at), total: p100(o.d.total), lines: [...lines.values()] };
  }).filter((b) => b.lines.length);
}
let toShop = { head: -1, at: 0, list: [] }; // asked again only when something was saved in Distributor Desk (or an hour passed)
async function waiting(pool) {
  const head = headSeq();
  if (toShop.head !== head || Date.now() - toShop.at > 3600e3) toShop = { head, at: Date.now(), list: await billsTo(pool) };
  if (!toShop.list.length) return [];
  const taken = new Set((await pool.query("SELECT (op->'bill'->>'no') || '|' || (op->'bill'->>'total') x, op->'bill'->>'desk' d FROM desk_retail WHERE op->>'type' = 'receive' AND op->'bill'->>'no' = ANY($1)", [toShop.list.map((b) => b.id)])).rows.flatMap((r) => [r.x, `desk ${r.d}`]));
  return toShop.list.filter((b) => !taken.has(`${b.id}|${b.total}`) && !taken.has(`desk ${b.id}`)); // the PDF of the same bill counts too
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
  receive: (o) => (o.bill === undefined || (text(o.bill?.no, 100, false) && text(o.bill.supplier, 100) && whole(o.bill.total, 1e10) && (o.bill.desk === undefined || (text(o.bill.desk, 40, false) && o.bill.desk === o.bill.no))))
    && (o.names === undefined || (o.names && typeof o.names === 'object' && Object.entries(o.names).length <= 500 && Object.entries(o.names).every(([k, v]) => k.length <= 300 && text(v, 80, false)))) && some(o) && o.lines.every((l) => item(l) && whole(l.qty, 1e5, 1)),
  count: (o) => some(o) && o.lines.every((l) => item(l) && whole(l.counted, 1e5) && whole(l.was, 1e7, -1e7)),
  close: (o) => day(o.day) && whole(o.opening) && whole(o.counted) && whole(o.expected, 1e10, -1e10),
  reopen: (o) => day(o.day),
};
async function check(c, me, o) {
  if (!Object.hasOwn(SHAPE, o.type) || !SHAPE[o.type](o)) return 'This entry could not be read.';
  if (o.type === 'reopen' && me.role !== 'admin') return 'Only an admin can open a closed day again.';
  if (o.type === 'receive' && o.bill && (await c.query("SELECT 1 FROM desk_retail WHERE op->>'type' = 'receive' AND op->'bill'->>'no' = $1 AND op->'bill'->>'total' = $2", [o.bill.no, String(o.bill.total)])).rowCount)
    return `Bill ${o.bill.no} was already added to stock on another phone. It was not added again.`;
  if (o.type === 'receive' && o.bill?.desk) { // a bill of Distributor Desk: as it stands there now, taken once
    if ((await c.query("SELECT 1 FROM desk_retail WHERE op->>'type' = 'receive' AND op->'bill'->>'desk' = $1", [o.bill.desk])).rowCount) return `Bill ${o.bill.no} was already accepted on another phone. It was not added again.`;
    const b = (await billsTo(c, o.bill.desk))[0], now = new Map(b?.lines.map((l) => [l.pid, l.qty]));
    if (!b) return `Bill ${o.bill.no} was cancelled in Distributor Desk. It was not added to stock.`;
    if (b.total !== o.bill.total || o.lines.some((l) => !(l.qty <= now.get(l.pid)))) return `Bill ${o.bill.no} was changed in Distributor Desk. Check it again and accept it.`;
  }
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
        const r = await check(c, me, o);
        if (typeof r === 'string') { rejected.push({ id: o.id, why: r }); continue; }
        await c.query('INSERT INTO desk_retail(id, op, by_user, by_name) VALUES ($1, $2, $3, $4)', [o.id, { ...r, at: Math.min(o.at, Date.now()) }, me.id, me.name]);
      }
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
  }
  const rows = (await pool.query('SELECT seq, op FROM desk_retail WHERE seq > $1 ORDER BY seq LIMIT $2', [since, PAGE])).rows;
  const { v, list } = await productList(pool);
  return { ops: rows.map((r) => r.op), seq: rows.length ? Number(rows[rows.length - 1].seq) : since, more: rows.length === PAGE, rejected, fromDesk: await waiting(pool),
    listV: v, ...(b?.listV === v ? {} : { list }), user: { name: me.name, role: me.role },
    shop: { name: 'Uttamam Retail' }, bills: [], billsFrom: Number.MAX_SAFE_INTEGER }; // these three only for the 0.2.0 app
}

// ---- a supplier's bill, scanned or as a PDF -> its lines (nothing is stored; the shop checks them and adds the packets itself) ----
const jobs = new Map(); // id -> { user, at, bill, error }
/** POST /retail-api/bill { pdf } starts reading and gives { id }; { id } gives { done, bill, error }. `ai` = the reader for any layout. */
export async function retailBill(me, b, ai) {
  for (const [k, j] of jobs) if (Date.now() - j.at > 30 * 60e3) jobs.delete(k);
  if (b?.id) {
    const j = jobs.get(b.id);
    if (!j || j.user !== me.id) throw httpErr(404, 'The server restarted while reading. Scan the bill again.');
    return { done: !!(j.bill || j.error), bill: j.bill, error: j.error };
  }
  if (typeof b?.pdf !== 'string' || !b.pdf.startsWith('JVBER')) throw httpErr(400, 'This is not a PDF file.');
  if ([...jobs.values()].filter((j) => !j.bill && !j.error).length >= 3) throw httpErr(429, 'Other bills are being read. Try again in a minute.');
  const id = randomUUID(), j = { user: me.id, at: Date.now(), bill: null, error: '' }; jobs.set(id, j);
  (async () => {
    const own = parseDesk(await pdfText(Buffer.from(b.pdf, 'base64')).catch(() => ''));
    const r = own.ok ? { ...own, warnings: [] } : await ai(b.pdf);
    j.bill = { exact: own.ok, warnings: (r.warnings ?? []).map(String), invoices: r.invoices };
  })().catch((e) => { j.error = String(e?.message ?? e).slice(0, 200) || 'Could not read this bill.'; });
  return { id };
}
