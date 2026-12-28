// Uttamam Retail (apps/uttamam-retail): the retail shop's own app, a business of its own (26-Dec-2026: "don't mix distributor with retail").
// Two links. The product list: names, MRP and retailer rates come from Distributor Desk, so a change there is not typed again here.
// Packets sent back wait at the stock point until it counts and accepts them; then they are a shop return there, linked to the shop's bills.
// And (28-Dec-2026) the bills made there to the shop called "Uttamam Retail": shown to the shop until it accepts them, packets in its stock only then.
// Stock, sales and cash are the shop's own: every entry is kept here for good, in order; each phone works out stock and cash from them (retail.ts).
import { createHash, randomUUID } from 'node:crypto';
import { pdfText } from './pages.mjs';
import { parseDesk } from './parse.mjs';
import { bump, headSeq } from './sync.mjs';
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
  sendback: (o) => WHY.includes(o.why) && some(o) && o.lines.every((l) => item(l) && whole(l.qty, 1e5, 1)) && new Set(o.lines.map((l) => l.pid)).size === o.lines.length,
  taken: (o) => text(o.ref, 60, false) && o.cancel === true && o.got && typeof o.got === 'object' && !Object.keys(o.got).length, // from a phone only "cancelled": what was taken is written by the stock point's Accept
};
const WHY = ['Returned good', 'Leaked', 'Spoiled / expired']; // the same words as a shop return in Distributor Desk
// ---- packets the shop sends back to the stock point ----
const waitingBack = async (q, id = null) => (await q.query(`SELECT r.seq, r.id, r.op, r.by_name FROM desk_retail r WHERE r.op->>'type' = 'sendback' AND ($1::text IS NULL OR r.id = $1)
  AND NOT EXISTS (SELECT 1 FROM desk_retail t WHERE t.op->>'type' = 'taken' AND t.op->>'ref' = r.id) ORDER BY r.seq`, [id])).rows;
/** The shop's bill lines of these products, newest bill first, with what can still come back on each. */
async function billLines(q, pids) {
  const rows = (await q.query(`SELECT i.k, i.d, o.d->>'retailer_id' shop, COALESCE((SELECT SUM((x.d->>'qty')::numeric) FROM desk_rows x WHERE x.t = 'returns' AND NOT x.deleted AND x.d->>'item_id' = i.k), 0) back
    FROM desk_rows i JOIN desk_rows o ON o.t = 'orders' AND o.k = i.d->>'order_id' AND NOT o.deleted
    JOIN desk_rows r ON r.t = 'retailers' AND r.k = o.d->>'retailer_id' AND NOT r.deleted AND lower(trim(r.d->>'name')) = $1
    WHERE i.t = 'order_items' AND NOT i.deleted AND 'd' || (i.d->>'product_id') = ANY($2) ORDER BY (o.d->>'created_at')::numeric DESC, i.k`, [SHOP, pids])).rows;
  return rows.map((r) => ({ pid: `d${r.d.product_id}`, shop: Number(r.shop), d: r.d, left: Math.round((Number(r.d.qty) - Number(r.back)) * 1000) / 1000 })).filter((r) => r.left > 0);
}
const leftOf = (lines, pid) => lines.reduce((a, l) => a + (l.pid === pid ? l.left : 0), 0);

/** GET /shop-returns (admin, ops, stock point): what the shop sent and nobody accepted yet. */
export const shopReturns = async (pool) => (await waitingBack(pool)).map((r) => ({ id: r.id, at: r.op.at, by: r.by_name, why: r.op.why, lines: r.op.lines.map((l) => ({ pid: l.pid, name: l.name, qty: l.qty })) }));
/** POST /shop-returns { id, got: { pid: packets counted } }: a shop return in Distributor Desk at the rate of the shop's own bills (newest first), once. */
export async function acceptReturn(pool, me, b) {
  const c = await pool.connect();
  try {
    await c.query('BEGIN'); await c.query('SELECT pg_advisory_xact_lock(7002)'); await c.query('SELECT pg_advisory_xact_lock(7001)'); // the shop's entries, then Distributor Desk's
    const [r] = text(b?.id, 60, false) ? await waitingBack(c, b.id) : [];
    if (!r) throw httpErr(409, 'This return was already accepted, or the shop cancelled it.');
    const now = Date.now(), got = {}, bills = await billLines(c, r.op.lines.map((l) => l.pid));
    let n = 0, value = 0;
    for (const l of r.op.lines) {
      const q = b.got?.[l.pid];
      if (!whole(q, l.qty)) throw httpErr(400, `${l.name}: type the packets counted, 0 to ${l.qty}.`);
      if (q > leftOf(bills, l.pid)) throw httpErr(409, `${l.name}: only ${leftOf(bills, l.pid)} were billed to the shop and not returned yet. Check its bills.`);
      if (q) got[l.pid] = q;
      for (let need = q, i = 0; need > 0; i++) {
        const x = bills[i];
        if (x.pid !== l.pid) continue;
        const qty = Math.min(need, x.left), id = 8e15 + Number(r.seq) * 1000 + n++; // no phone has device number 80,00,000
        if (n > 999) throw httpErr(400, 'Too many lines in one return.');
        const d = { id, retailer_id: x.shop, product_id: x.d.product_id, name: x.d.name, unit: x.d.unit ?? '', qty, price: x.d.price, reason: r.op.why, restock: r.op.why === WHY[0] ? 1 : 0, created_at: now, order_id: x.d.order_id, item_id: x.d.id, cost: x.d.cost ?? 0 };
        await c.query("INSERT INTO desk_history(t, k, by_user, old_d, new_d, old_by, ts) VALUES ('returns', $1, $2, NULL, $3, NULL, $4)", [String(id), me.id, JSON.stringify(d), now]);
        await c.query("INSERT INTO desk_rows(t, k, d, ts, deleted, seq, by_user) VALUES ('returns', $1, $2, $3, false, nextval('desk_row_seq'), $4)", [String(id), JSON.stringify(d), now, me.id]);
        x.left -= qty; need -= qty; value += qty * Number(x.d.price);
      }
    }
    await c.query('INSERT INTO desk_retail(id, op, by_user, by_name) VALUES ($1, $2, $3, $4)', [`taken-${r.id}`.slice(0, 80), { id: `taken-${r.id}`.slice(0, 80), at: now, type: 'taken', ref: r.id, got }, me.id, me.name]);
    await c.query('COMMIT'); await bump(pool);
    return { ok: true, packets: Object.values(got).reduce((a, q) => a + q, 0), value: Math.round(value * 100) / 100 };
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
}
async function check(c, me, o) {
  if (!Object.hasOwn(SHAPE, o.type) || !SHAPE[o.type](o)) return 'This entry could not be read.';
  if (o.type === 'reopen' && me.role !== 'admin') return 'Only an admin can open a closed day again.';
  if (o.type === 'receive' && o.bill && (await c.query("SELECT 1 FROM desk_retail WHERE op->>'type' = 'receive' AND op->'bill'->>'no' = $1 AND op->'bill'->>'total' = $2", [o.bill.no, String(o.bill.total)])).rowCount)
    return `Bill ${o.bill.no} was already added to stock on another phone. It was not added again.`;
  if (o.type === 'taken') return (await waitingBack(c, o.ref)).length ? o : 'The stock point already accepted this return. It was not cancelled.';
  if (o.type === 'sendback') {
    const pids = o.lines.map((l) => l.pid), bills = await billLines(c, pids), sent = await waitingBack(c);
    for (const l of o.lines) {
      const left = leftOf(bills, l.pid) - sent.reduce((a, r) => a + r.op.lines.reduce((t, x) => t + (x.pid === l.pid ? x.qty : 0), 0), 0);
      if (l.qty > left) return `Return not sent. ${l.name}: only ${Math.max(0, left)} were billed to this shop by the stock point and not returned yet.`;
    }
  }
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
