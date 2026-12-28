// The Uttamam Retail app's server part. Runs against a THROWAWAY Postgres: DATABASE_URL=postgres://... node check-retail.mjs
import assert from 'node:assert/strict';
process.env.PORT = '0'; process.env.NO_RESUME = '1';
const { server, pool } = await import('./index.mjs');
await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
const base = `http://127.0.0.1:${server.address().port}`;
const call = async (m, p, body, tok) => { const r = await fetch(base + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}) }, body: body && JSON.stringify(body) }); return { s: r.status, j: await r.json().catch(() => null) }; };
const A = (await call('POST', '/auth/setup', { username: 'boss', password: 'secret1' })).j.token;
for (const [username, role] of [['shopone', 'retail'], ['rider', 'delivery'], ['shelf', 'stock']]) assert.equal((await call('POST', '/users', { username, password: 'secret1', role }, A)).s, 200, role);
const login = (username, app) => call('POST', '/auth/login', { username, password: 'secret1', app });
const app = 'uttamam-retail';
// the shop's login opens the shop app only, and nothing else of the business
assert.equal((await login('shopone')).s, 403, 'not Distributor Desk'); assert.equal((await login('rider', app)).s, 403); assert.equal((await login('shelf', app)).s, 403);
const R = (await login('shopone', app)).j.token, D = (await login('rider')).j.token;
for (const [m, p, b] of [['GET', '/sync/pull?since=0'], ['POST', '/sync/push', { changes: [] }], ['POST', '/sync/device'], ['GET', '/users'], ['GET', '/bills'], ['GET', '/app/latest'], ['GET', '/history/stock?product=1'], ['POST', '/ai/ask', {}], ['GET', '/admin/export'], ['GET', '/cash/recipients'], ['POST', '/track', { points: [] }], ['POST', '/route/trip', {}]])
  assert.equal((await call(m, p, b, R)).s, 403, p);
assert.equal((await call('GET', '/auth/me', undefined, R)).j.role, 'retail');
const sync = (since, ops, tok = R) => call('POST', '/retail-api/sync', { since, ops }, tok);
assert.equal((await sync(0, [], D)).s, 403); assert.equal((await sync(0, [], null)).s, 401);

const now = Date.now(), row = (t, k, d) => ({ t, k: String(k), ts: Date.now(), d });
const push = async (...changes) => { const r = await call('POST', '/sync/push', { changes }, A); assert.equal(r.s, 200); assert.deepEqual(r.j.rejected ?? [], []); };
const prod = (id, name, x = {}) => row('products', id, { id, code: `T${id}`, name, category: 'Milk', price: 24.5, mrp: 28.5, cost: 20, stock: 77, ...x });
// the only link: the product list, with MRP and retailer rate; never the landing price, stock, shops or bills
await push(prod(1, 'Test milk'), prod(2, 'Test ice cream', { category: 'Dairy · Ice cream', price: 40, mrp: 50 }), prod(3, 'Old drink', { category: 'Badam milk' }), row('retailers', 5, { id: 5, name: 'A shop' }),
  row('orders', 50, { id: 50, retailer_id: 5, total: 97, note: '', created_at: now, counter: 1, assigned_to: 0, assigned_name: '', by_name: '', line: '', gst_no: '' }));
let r = (await sync(0, [])).j;
assert.deepEqual(r.list, [{ pid: 'd1', name: 'Test milk', unit: '', code: 'T1', group: 'Milk', mrp: 2850, rate: 2450 }, { pid: 'd2', name: 'Test ice cream', unit: '', code: 'T2', group: 'Ice cream', mrp: 5000, rate: 4000 }]);
assert.ok(!/cost|stock|A shop|77/.test(JSON.stringify(r)), 'nothing else of the business');
assert.deepEqual(r.bills, []);
const same = async (v) => (await call('POST', '/retail-api/sync', { since: 0, ops: [], listV: v }, R)).j;
assert.equal((await same(r.listV)).list, undefined, 'not sent again when the phone has it');
await push(row('payments', 9, { id: 9, retailer_id: 5, amount: 1 })); assert.equal((await same(r.listV)).list, undefined, 'other work in Distributor Desk does not send it again');
await push(prod(1, 'Test milk', { price: 25.5, mrp: 30 }));
const n2 = await same(r.listV); assert.deepEqual([n2.list[0].mrp, n2.list[0].rate], [3000, 2550], 'a rate changed there is here at the next look');

// the shop's own entries
const op = (id, x, at = now) => ({ id, at, ...x }), milk = { pid: 'd1', name: 'Test milk', code: 'T1', group: 'Milk', mrp: 3000, rate: 2550 }, bad = async (o) => (await sync(0, [o])).j.rejected[0]?.why ?? '';
const sale = op('s1', { type: 'sale', payment: 'Cash', reference: '', lines: [{ pid: 'd1', name: 'Test milk', qty: 1, mrp: 3000, rate: 2550 }] }, now + 9e8);
r = (await sync(0, [op('r1', { type: 'receive', lines: [{ ...milk, qty: 5 }] }), sale])).j; assert.equal(r.ops.length, 2);
assert.ok(r.ops[1].at <= Date.now(), 'a wrong phone clock cannot date a sale ahead');
r = (await sync(0, [sale, { ...sale, id: 's2' }])).j; assert.deepEqual(r.ops.map((o) => o.id), ['r1', 's1', 's2'], 'sent twice, kept once; in order');
assert.equal((await sync(r.seq, [])).j.ops.length, 0);
assert.match(await bad(op('q', { type: 'sale', payment: 'Due', reference: '', lines: sale.lines })), /could not be read/);
assert.match(await bad(op('q2', { type: 'receive', lines: [{ ...milk, qty: -5 }] })), /could not be read/); assert.match(await bad(op('q3', { type: 'constructor' })), /could not be read/);
assert.match(await bad(op('q4', { type: 'product', ...milk })), /could not be read/, 'a product of the list is changed in Distributor Desk only');
assert.equal(await bad(op('p0', { type: 'product', ...milk, pid: 'own-1', name: 'Local kulfi' })), ''); assert.equal(await bad(op('c1', { type: 'count', lines: [{ ...milk, was: 3, counted: 4 }] })), '');
const billed = (id, no) => op(id, { type: 'receive', bill: { supplier: 'S', no, total: 500 }, names: { milky: 'd1' }, lines: [{ ...milk, qty: 1 }] });
assert.equal(await bad(billed('b1', '77')), ''); assert.match(await bad(billed('b2', '77')), /already added to stock on another phone/); assert.equal(await bad(billed('b3', '78')), '');
// bills Distributor Desk made to the shop called "Uttamam Retail": shown until accepted, once, as they stand there now
const order = (id, retailer_id, total) => row('orders', id, { id, retailer_id, total, note: '', created_at: now, counter: 1, assigned_to: 0, assigned_name: '', by_name: '', line: '', gst_no: '' });
const line = (id, order_id, qty, price = 25.5) => row('order_items', id, { id, order_id, product_id: 1, name: 'Test milk', unit: '', qty, price, cost: 20 });
const desk = async () => (await sync(0, [])).j.fromDesk;
assert.deepEqual(await desk(), [], 'another shop\'s bill is never shown');
await push(row('retailers', 6, { id: 6, name: 'Uttamam Retail ' }), order(60, 6, 510), line(601, 60, 12), line(602, 60, 8), order(61, 6, 255), line(611, 61, 10), order(62, 6, 51), line(621, 62, 2));
let w = await desk(); assert.deepEqual(w.map((b) => [b.id, b.total, b.lines.map((l) => [l.pid, l.qty, l.rate, l.mrp])]), [['60', 51000, [['d1', 20, 2550, 3000]]], ['61', 25500, [['d1', 10, 2550, 3000]]], ['62', 5100, [['d1', 2, 2550, 3000]]]]);
assert.ok(!/cost|A shop/.test(JSON.stringify(w)));
const take = (id, no, total, qty) => op(id, { type: 'receive', lines: [{ ...milk, qty }], bill: { supplier: 'Distributor Desk', no, total, desk: no } });
assert.match(await bad(take('k1', '60', 51000, 21)), /was changed/, 'never more than billed'); assert.match(await bad(take('k2', '50', 9700, 1)), /cancelled/, 'a bill of another shop cannot be taken');
await push(order(60, 6, 484.5), line(602, 60, 7)); assert.match(await bad(take('k3', '60', 51000, 20)), /was changed/); assert.equal((await desk())[0].total, 48450, 'the corrected bill is shown');
const two = await Promise.all(['k4', 'k5'].map((i) => sync(0, [take(i, '60', 48450, 18)]))); assert.equal(two.filter((x) => x.j.rejected.length).length, 1, 'two phones: accepted once');
await push(order(60, 6, 459), line(602, 60, 6)); assert.deepEqual((await desk()).map((b) => b.id), ['61', '62'], 'accepted: not shown again, even when changed later');
assert.equal(await bad(op('k6', { type: 'receive', lines: [{ ...milk, qty: 10 }], bill: { supplier: 'S', no: '61', total: 25500 } })), ''); assert.deepEqual((await desk()).map((b) => b.id), ['62'], 'added from its PDF: not waiting any more');
await push({ ...order(62, 6, 51), d: null }); assert.deepEqual(await desk(), [], 'deleted there: gone here'); assert.match(await bad(take('k7', '62', 5100, 2)), /cancelled/);
// packets sent back: wait for the stock point, then a shop return at the rate of the shop's own bills (newest first), once
const S = (await login('shelf')).j.token, waits = async (t = S) => (await call('GET', '/shop-returns', undefined, t)).j, back = (id, qty, why = 'Returned good') => op(id, { type: 'sendback', why, lines: [{ ...milk, qty }] });
const rowsOf = async (t) => (await pool.query("SELECT d FROM desk_rows WHERE t = $1 AND NOT deleted AND k::numeric >= 8e15 ORDER BY k", [t])).rows.map((x) => x.d);
for (const t of [R, D]) assert.equal((await call('GET', '/shop-returns', undefined, t)).s, 403);
await push({ ...order(61, 6, 275), d: { ...order(61, 6, 275).d, created_at: now + 1000 } }, line(611, 61, 10, 27.5)); // bill 60: 18 at 25.5; bill 61, newer: 10 at 27.5
assert.match(await bad(back('z0', 29)), /only 28 were billed/); assert.match(await bad({ ...back('z0', 1), why: 'Other' }), /could not be read/);
assert.equal(await bad(back('z1', 14)), ''); assert.match(await bad(back('z2', 15)), /only 14 were billed/, 'what is waiting counts');
assert.deepEqual((await waits()).map((x) => [x.id, x.why, x.lines]), [['z1', 'Returned good', [{ pid: 'd1', name: 'Test milk', qty: 14 }]]]);
const acc = (id, got, t = S) => call('POST', '/shop-returns', { id, got }, t);
assert.equal((await acc('z1', { d1: 12 }, R)).s, 403); assert.equal((await acc('z1', { d1: 15 })).s, 400); assert.equal((await acc('z1', {})).s, 400); assert.equal((await rowsOf('returns')).length, 0, 'nothing half done');
assert.deepEqual((await Promise.all([acc('z1', { d1: 12 }), acc('z1', { d1: 12 })])).map((x) => x.s).sort(), [200, 409], 'two phones: once');
assert.deepEqual((await rowsOf('returns')).map((x) => [x.retailer_id, x.product_id, x.qty, x.price, x.restock, x.order_id, x.item_id]), [[6, 1, 10, 27.5, 1, 61, 611], [6, 1, 2, 25.5, 1, 60, 601]]);
assert.deepEqual((await sync(0, [])).j.ops.filter((o) => o.type === 'taken').map((o) => [o.ref, o.got]), [['z1', { d1: 12 }]]); assert.deepEqual(await waits(), []);
assert.match(await bad(op('z3', { type: 'taken', ref: 'z1', got: {}, cancel: true })), /already accepted/); assert.match(await bad(op('z4', { type: 'taken', ref: 'z1', got: { d1: 5 } })), /could not be read/, 'a phone cannot say what was taken');
assert.equal(await bad(back('z5', 3, 'Leaked')), ''); assert.equal(await bad(op('z6', { type: 'taken', ref: 'z5', got: {}, cancel: true })), ''); assert.equal((await acc('z5', { d1: 3 })).s, 409, 'cancelled by the shop');
assert.equal(await bad(back('z7', 2, 'Leaked')), ''); assert.equal((await acc('z7', { d1: 2 }, A)).j.value, 51); assert.deepEqual((await rowsOf('returns')).slice(2).map((x) => [x.reason, x.restock]), [['Leaked', 0]]);
// a supplier's bill as a PDF: our own invoice is read by code, only for the login that sent it
const { parseDesk } = await import('./parse.mjs'), { readFileSync } = await import('node:fs'), read = (x, t = R) => call('POST', '/retail-api/bill', x, t);
assert.equal((await read({ pdf: 'aGVsbG8=' })).s, 400); assert.equal((await read({ pdf: 'JVBER' }, '')).s, 401); assert.equal((await read({ id: 'none' })).s, 404);
for (const [file, total, tax] of [['bill-sample.pdf', 30828.63, 0], ['bill-sample-gst.pdf', 30567, 27]]) {
  const { id } = (await read({ pdf: readFileSync(new URL(`./samples/${file}`, import.meta.url)).toString('base64') })).j; let j;
  for (let i = 0; i < 40 && !(j = (await read({ id })).j).done; i++) await new Promise((ok) => setTimeout(ok, 250));
  assert.equal(j.error, ''); const v = j.bill.invoices[0]; assert.ok(j.bill.exact); assert.deepEqual([v.supplier, v.bill_no, v.total, v.items.reduce((a, i) => a + i.tax, 0)], ['Test Dairy', '4321', total, tax]);
  assert.deepEqual(v.items.slice(0, 2).map((i) => [i.name, i.qty]), [['Test Milk 500 ml', 1200], ['Test Curd 450 g (tub)', 18]]); assert.equal((await read({ id }, A)).s, 404);
}
const inv = (rows, total) => parseDesk(`Test Dairy\nNo. 9\n26 Dec 2026\n# Item Qty Rate Amount\n${rows}\nInvoice total ${total}`);
assert.ok(inv('1 Milk 2 L 3 ₹10 ₹30\n2 Pack 12 x 2 kg 4 ₹5 ₹20', '₹50').ok); assert.equal(inv('1 Milk 2 L 3 ₹10 ₹30', '₹50').ok, false, 'a total that does not agree is not trusted'); assert.equal(inv('1 Milk 3 ₹10 ₹31', '₹31').ok, false);
assert.match(await bad(op('o1', { type: 'reopen', day: '2026-12-26' })), /Only an admin/);
assert.deepEqual((await sync(0, [op('o1', { type: 'reopen', day: '2026-12-26' })], A)).j.rejected, []);
const both = await Promise.all([1, 2, 3, 4].map((i) => sync(0, [{ ...sale, id: `p${i}` }])));
assert.ok(both.every((x) => x.s === 200)); assert.equal((await sync(0, [])).j.ops.filter((o) => /^p[1-4]$/.test(o.id)).length, 4, 'phones sending together lose nothing');
assert.ok(!/Local kulfi/.test(JSON.stringify((await call('GET', '/sync/pull?since=0&limit=500', undefined, A)).j)), 'nothing of the shop goes into Distributor Desk');
assert.ok((await call('GET', '/admin/export', undefined, A)).j.tables.desk_retail.length >= 9, 'in the full backup');
const page = await fetch(base + '/retail'); assert.equal(page.status, 200); assert.match(await page.text(), /\/retail\/_expo/);
console.log('retail ok'); process.exit(0);
