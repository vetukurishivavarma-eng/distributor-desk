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
const order = (id, rid, at = now) => row('orders', id, { id, retailer_id: rid, total: 97, note: '', created_at: at, counter: 0, assigned_to: 0, assigned_name: '', by_name: '', line: '', gst_no: '' });
const item = (id, o, p, qty, price) => row('order_items', id, { id, order_id: o, product_id: p, name: 'Test milk', unit: '', qty, price, cost: 20 });
await push(row('products', 1, { id: 1, code: 'T1', name: 'Test milk', price: 24.5, mrp: 28.5, cost: 20 }), row('retailers', 5, { id: 5, name: 'Test own shop' }), row('retailers', 6, { id: 6, name: 'Another shop' }),
  order(50, 5), item(500, 50, 1, 3, 24.25), item(501, 50, 1, 1, 24.25), order(60, 6), item(600, 60, 1, 9, 24.5), order(40, 5, now - 5 * 864e5), item(400, 40, 1, 7, 24));
let r = (await sync(0, [])).j; assert.equal(r.shop, null); assert.deepEqual(r.bills, [], 'nothing before the shop is linked');
await push(row('settings', 'retail_shop', { k: 'retail_shop', v: `5@${now}` }));
r = (await sync(0, [])).j;
assert.equal(r.shop.name, 'Test own shop');
assert.deepEqual(r.bills, [{ id: 50, at: now, total: 97, lines: [{ pid: 'd1', name: 'Test milk', code: 'T1', mrp: 2850, rate: 2425, qty: 4 }] }], 'its own bills since the link, lines added up, at the billed rate; never the landing price or another shop');
assert.ok(!JSON.stringify(r).includes('cost'));

const op = (id, x, at = now) => ({ id, at, ...x }), take = (id, billId, got, extra = {}) => op(id, { type: 'bill', billId, lines: [{ pid: 'd1', name: 'made up', code: '', mrp: 1, rate: 1, billed: 99, got, ...extra }] });
assert.match((await sync(0, [take('x1', 60, 9)])).j.rejected[0].why, /cancelled/, 'another shop\'s bill');
r = (await sync(0, [take('b1', 50, 3)])).j;
assert.deepEqual(r.ops[0].lines[0], { pid: 'd1', name: 'Test milk', code: 'T1', mrp: 2850, rate: 2425, billed: 4, got: 3 }, 'name, rate and billed come from the bill');
assert.match((await sync(0, [take('b2', 50, 3)])).j.rejected[0].why, /already/);
const sale = op('s1', { type: 'sale', payment: 'Cash', reference: '', lines: [{ pid: 'd1', name: 'Test milk', qty: 1, mrp: 2850, rate: 2425 }] }, now + 9e8);
r = (await sync(r.seq, [sale])).j; assert.equal(r.ops.length, 1); assert.ok(r.ops[0].at <= Date.now(), 'a wrong phone clock cannot date a sale ahead');
r = (await sync(0, [sale, { ...sale, id: 's2' }])).j; assert.deepEqual(r.ops.map((o) => o.id), ['b1', 's1', 's2'], 'sent twice, kept once; in order');
assert.match((await sync(0, [op('q', { type: 'sale', payment: 'Due', reference: '', lines: sale.lines })])).j.rejected[0].why, /could not be read/);
assert.match((await sync(0, [op('o1', { type: 'reopen', day: '2026-12-26' })])).j.rejected[0].why, /Only an admin/);
assert.deepEqual((await sync(0, [op('o1', { type: 'reopen', day: '2026-12-26' })], A)).j.rejected, []);
// the bill changed in Distributor Desk: shown at once; a bill changed before it is received must be looked at again
await push(item(501, 50, 1, 5, 24.25)); assert.equal((await sync(r.seq, [])).j.bills[0].lines[0].qty, 8);
await push(order(51, 5), item(510, 51, 1, 2, 24.25), item(511, 51, 2, 2, 10));
assert.match((await sync(0, [take('b3', 51, 2)])).j.rejected[0].why, /changed this bill/);
const both = await Promise.all([1, 2, 3, 4].map((i) => sync(0, [{ ...sale, id: `p${i}` }])));
assert.ok(both.every((x) => x.s === 200)); assert.equal((await sync(0, [])).j.ops.filter((o) => /^p\d/.test(o.id)).length, 4, 'phones sending together lose nothing');
assert.ok((await call('GET', '/admin/export', undefined, A)).j.tables.desk_retail.length >= 7, 'in the full backup');
const page = await fetch(base + '/retail'); assert.equal(page.status, 200); assert.match(await page.text(), /\/retail\/_expo/);
console.log('retail ok'); process.exit(0);
