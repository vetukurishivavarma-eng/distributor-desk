// The REAL src/db.ts (expo-sqlite swapped for node:sqlite) doing normal app actions, then synced to a second phone through the real server.
// Run: scripts/db-check.sh   (needs tsx outside the project and a throwaway Postgres; see the script)
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const round = (n: number) => Math.round(n * 100) / 100;

const stub = process.env.STUB_FILE!;
writeFileSync(stub, `import { DatabaseSync } from 'node:sqlite';
export const openDatabaseSync = () => { const db = new DatabaseSync(':memory:');
  return { execSync: (s) => db.exec(s),
    runSync: (s, ...p) => { const r = db.prepare(s).run(...p.flat()); return { lastInsertRowId: Number(r.lastInsertRowid), changes: r.changes }; },
    getAllSync: (s, ...p) => db.prepare(s).all(...p.flat()), getFirstSync: (s, ...p) => db.prepare(s).get(...p.flat()) ?? null,
    withTransactionSync: (fn) => { db.exec('BEGIN'); try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } } }; };`);
process.env.PORT = '0'; process.env.NO_RESUME = '1';
const { server, pool } = await import('../server/index.mjs');
const D = await import('../src/db.ts');
const E = await import('../src/syncengine.ts');
const { TABLES_SQL, TRIGGERS_SQL, SCHEMA_VERSION } = await import('../src/schema.ts');
await new Promise<void>((r) => (server.listening ? r() : server.once('listening', r)));
const base = `http://127.0.0.1:${(server.address() as any).port}`;
await pool.query('TRUNCATE desk_rows, desk_devices, desk_sessions, desk_users RESTART IDENTITY CASCADE');
const api = async (m: string, p: string, body?: any, tok?: string) => {
  const r = await fetch(base + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j: any = await r.json(); if (!r.ok) throw new Error(`${r.status} ${j.error}`); return j;
};
const tok = (await api('POST', '/auth/setup', { username: 'boss', password: 'secret1' })).token;
const tr = { push: (changes: any) => api('POST', '/sync/push', { changes }, tok), pull: (since: number) => api('GET', `/sync/pull?since=${since}&limit=500&v=${SCHEMA_VERSION}`, undefined, tok) };

// --- phone A = the real db.ts ---
assert.throws(() => D.saveProduct({ name: 'x', code: '', unit: '', category: '', price: 1, mrp: 0, stock: 0, low_at: 5 }), /Your login cannot do this|not registered/);
D.setRole('admin');
assert.throws(() => D.saveProduct({ name: 'x', code: '', unit: '', category: '', price: 1, mrp: 0, stock: 0, low_at: 5 }), /not registered/);
D.setDevice((await api('POST', '/sync/device', {}, tok)).n);

const p1 = D.saveProduct({ name: 'Taaza 500ml', code: 'T5', unit: 'pkt', category: 'Milk', price: 27, mrp: 28, stock: 200, low_at: 20 });
const p2 = D.saveProduct({ name: 'Curd 400g', code: 'C4', unit: 'pkt', category: 'Curd', price: 30, mrp: 32, stock: 50, low_at: 5 }, 10);
D.saveRetailer({ name: 'Ram Stores', phone: '9000000001', area: 'Zone 1', code: 'R1', opening_due: 500, credit_limit: 0, route: 'North', route_days: 127, route_seq: 1 });
D.saveRetailer({ name: 'Sita Dairy', phone: '9000000002', area: 'Zone 2', code: 'R2', opening_due: 0, credit_limit: 1000, route: 'North', route_days: 127, route_seq: 2 });
const [r1, r2] = D.retailers();
const P = D.products(); const T = P.find((x) => x.id === p1)!, C = P.find((x) => x.id === p2)!;
assert.ok(T.id > 1e9, 'ids are device-scoped');
const o1 = D.placeOrder(r1.id, [{ product: T, qty: 40 }, { product: C, qty: 5 }], 'first', { given: 2, taken: 0 });
const o2 = D.placeOrder(r2.id, [{ product: T, qty: 10 }], '');
D.addPayment(r1.id, 300, 'Cash', '');
D.addReturn({ retailerId: r1.id, product: T, qty: 3, price: 27, reason: 'leak', restock: false });
D.addReturn({ retailerId: r2.id, product: T, qty: 2, price: 27, reason: 'ok', restock: true });
D.addReturn({ retailerId: null, product: C, qty: 4, price: 30, reason: 'godown', restock: false });
D.addCrates(r1.id, { given: 0, taken: 1 });
D.setStanding(r1.id, [{ product: T, qty: 20 }, { product: C, qty: 5 }]);
D.setStanding(r1.id, [{ product: T, qty: 25 }]);
D.receiveBill({ bill_no: 'B1', supplier: 'GCMMF', bill_date: '24.11.2026', total: 1000 }, [{ productId: T.id, units: 100 }, { productId: null, newProduct: { name: 'Butter', code: 'BT', unit: 'pkt', category: 'Dairy', price: 55, mrp: 56 }, units: 30 }]);
D.placeOrder(r2.id, [{ product: D.products().find((x) => x.id === p1)!, qty: 1 }], 'to cancel');
const cancelId = D.recentIdOf?.() ?? D.ordersOf(r2.id).find((o) => o.note === 'to cancel')!.id;
D.deleteOrder(cancelId);
D.setBiz({ name: 'Test Dist', phone: '1', gstin: '', address: '', upi: 'a@b' });
assert.ok(D.syncSql.all('SELECT * FROM outbox').length > 20, 'triggers recorded the changes');

// --- dispatch + delivered/unsold + returns linked to an order (real db.ts) ---
{
  const dueOf = (id: number) => D.retailers().find((r) => r.id === id)!.due;
  const stockT = () => D.products().find((x) => x.id === p1)!.stock;
  D.assignOrders([o2], 77, 'Rider');
  assert.equal(D.order(o2)!.assigned_name, 'Rider');
  const [l2] = D.orderLines(o2);
  assert.equal(l2.qty, 10);
  const due0 = dueOf(r2.id), st0 = stockT();
  assert.throws(() => D.markDelivered(o2, { [l2.id]: 11 }, 77), /kept must be 0 to 10/);
  D.markDelivered(o2, { [l2.id]: 8 }, 77); // shop kept 8 of 10
  assert.equal(stockT(), st0 + 2, '2 unsold back in stock');
  assert.equal(Math.round((due0 - dueOf(r2.id)) * 100) / 100, 2 * 27, 'credited 2 at the order rate');
  assert.deepEqual(D.orderLines(o2).map((l) => [l.returned, l.left]), [[2, 8]]);
  assert.throws(() => D.markDelivered(o2, {}, 77), /Already marked delivered/);
    D.assignOrders([o2], 0, ''); // a delivered order stays with its rider
  assert.equal(D.order(o2)!.assigned_to, 77);
  const d = D.dispatchOrders(D.workDay()).find((o) => o.id === o2)!;
  assert.ok(d.delivered_at && d.lines[0].returned === 2);
  assert.equal(D.dispatchOrders(D.workDay(), 77).length, 1, 'rider sees only own orders');
  const day = D.workDay();
  D.setCollectRoute(78, 'Collector', 'pm', [r1.id, r2.id]);
  D.setRole('delivery', 78);
  assert.equal(D.ordersOf(r2.id).length, 0, 'the bill remains assigned to the other rider');
  const delivery = D.collectionDeliveries(r2.id, day)!;
  assert.deepEqual(delivery.map((bill) => bill.id), [o2]);
  assert.deepEqual(delivery[0].lines.map(({ kept, returned, amount }) => [kept, returned, amount]), [[8, 2, 216]]);
  assert.deepEqual(D.collectionDeliveries(r1.id, day), [], 'a pending order is not a delivery');
  assert.deepEqual(D.collectionDeliveries(r2.id, day - 864e5), [], 'only deliveries on the selected day');
  D.setRole('delivery', 79);
  assert.equal(D.collectionDeliveries(r2.id, day), null, 'shops outside the collector’s rounds are excluded');
  D.setRole('admin');
  D.setCollectRoute(78, '', 'pm', []);
  // a later shop return against order 1: capped at what was delivered, priced at that order
  const lT = D.orderLines(o1).find((l) => l.product_id === p1)!;
  assert.throws(() => D.addOrderReturn(o1, { [lT.id]: 41 }, 'Leaked', false), /only 40 can come back/);
  D.addOrderReturn(o1, { [lT.id]: 5 }, 'Leaked', false);
  assert.equal(D.orderLines(o1).find((l) => l.id === lT.id)!.left, 35);
}

const a = await E.syncOnce(D.syncSql, tr);
assert.equal(a.rejected, 0);

// --- phone B = fresh database with the same schema, only the engine ---
const raw = new DatabaseSync(':memory:'); raw.exec('PRAGMA foreign_keys = ON'); raw.exec(TABLES_SQL); raw.exec(TRIGGERS_SQL);
const bsql: any = { all: (s: string, ...p: any[]) => raw.prepare(s).all(...p), first: (s: string, ...p: any[]) => raw.prepare(s).get(...p), run: (s: string, ...p: any[]) => { raw.prepare(s).run(...p); },
  exec: (s: string) => raw.exec(s), tx: (fn: () => void) => { raw.exec('BEGIN'); try { fn(); raw.exec('COMMIT'); } catch (e) { raw.exec('ROLLBACK'); throw e; } } };
await E.syncOnce(bsql, tr);

// everything equal on both, including derived stock and per-shop dues
const same = (sql: string) => assert.deepEqual(bsql.all(sql), D.syncSql.all(sql), sql);
same('SELECT id, name, price, stock, low_at FROM products ORDER BY id');
same('SELECT id, name, opening_due, credit_limit, route, route_seq FROM retailers ORDER BY id');
same('SELECT id, retailer_id, total FROM orders ORDER BY id');
same('SELECT id, order_id, product_id, qty FROM order_items ORDER BY id');
same('SELECT id, retailer_id, order_id, given, taken FROM crates ORDER BY id');
same('SELECT * FROM standing ORDER BY product_id');
same('SELECT k, v FROM settings ORDER BY k');
same('SELECT bill_no, units FROM purchases');
same('SELECT id, kind, qty FROM stock_moves ORDER BY id');
same('SELECT id, order_id, item_id, qty, price, reason, restock FROM returns ORDER BY id');
same('SELECT order_id, user_id FROM deliveries ORDER BY id');
same('SELECT id, assigned_to, assigned_name FROM orders ORDER BY id');
// the local running stock (maintained by db.ts) equals what the derivation gives on the other phone
const stockOf = (s: any) => s.all('SELECT name, stock FROM products ORDER BY name').map((r: any) => `${r.name}:${r.stock}`).join(',');
console.log('stock A', stockOf(D.syncSql), '| B', stockOf(bsql));
assert.equal(stockOf(D.syncSql), stockOf(bsql));
assert.equal(D.syncSql.all('SELECT COUNT(*) n FROM orders')[0].n, 2, 'cancelled order is gone');
assert.equal(bsql.all('SELECT COUNT(*) n FROM orders')[0].n, 2);
assert.equal(bsql.all('SELECT COUNT(*) n FROM outbox')[0].n, 0);
// deletes made through db.ts reach B
D.deleteProduct(D.products().find((x) => x.name === 'Butter')!.id.valueOf()); // Butter has no orders but has a stock move + standing none
await E.syncOnce(D.syncSql, tr); await E.syncOnce(bsql, tr);
assert.equal(bsql.all("SELECT COUNT(*) n FROM products WHERE name = 'Butter'")[0].n, 0);
assert.equal(bsql.all('SELECT COUNT(*) n FROM stock_moves m WHERE NOT EXISTS (SELECT 1 FROM products p WHERE p.id = m.product_id)')[0].n, 0, 'no orphan moves');
// ---- landing price + profit, and that it syncs ----
D.setRole('admin');
const t0 = Date.now() - 1;
const tz = D.products().find((x) => x.id === p1)!;
D.saveProduct({ ...tz, cost: 24 }); // set by hand
assert.equal(D.products().find((x) => x.id === p1)!.cost, 24);
D.saveProduct({ ...D.products().find((x) => x.id === p1)! }); // saving without a cost keeps it
assert.equal(D.products().find((x) => x.id === p1)!.cost, 24);
// a GCMMF bill updates the landing price
D.receiveBill({ bill_no: 'B2', supplier: 'GCMMF', bill_date: '25.11.2026', total: 2520 }, [{ productId: p1, units: 100, cost: 25.2 }]);
const T2 = D.products().find((x) => x.id === p1)!;
assert.equal(T2.cost, 25.2);
D.placeOrder(r1.id, [{ product: T2, qty: 10 }], 'profit test'); // 10 x (27 - 25.2) = 18
D.addReturn({ retailerId: r1.id, product: T2, qty: 1, price: 27, reason: 'leak', restock: false }); // -27
const pr = D.profit(t0, Date.now() + 1);
assert.equal(pr.sales, 270); assert.equal(pr.cost, 252); assert.equal(pr.gross, 18); assert.equal(pr.returnsLoss, 27); assert.equal(pr.profit, -9);
await E.syncOnce(D.syncSql, tr); await E.syncOnce(bsql, tr);
same('SELECT id, cost FROM products ORDER BY id');
same('SELECT id, price, cost FROM order_items ORDER BY id');
same('SELECT id, price, cost FROM returns ORDER BY id');
// a cost-only edit is a real change: it must sync too
D.syncSql.run('UPDATE products SET cost = 26 WHERE id = ?', p1);
assert.ok(D.syncSql.all("SELECT 1 FROM outbox WHERE t = 'products'").length, 'cost change marked for sync');
await E.syncOnce(D.syncSql, tr); await E.syncOnce(bsql, tr);
assert.equal(bsql.all('SELECT cost FROM products WHERE id = ?', p1)[0].cost, 26);
assert.equal(D.today().profit, D.profit(new Date(new Date().setHours(0, 0, 0, 0)).getTime(), Date.now() + 1).profit);

// ---- the client's sheets: products (cost, per crate), then retailers (route, pending, usual order -> standing) ----
{
  const L = await import('../src/logic.ts');
  D.setRole('admin');
  const pg = [['S.No', 'GCMMF code', 'Product', 'Units per crate', 'GCMMF basic rate per crate (₹)', 'GST %', 'Cost per unit (₹)', 'Our sale price (₹)', 'Margin per unit (₹)', 'Margin %', 'MRP (₹)'],
    [1, 'CUDCP118', 'Masti Dahi pouch 120g (small curd)', 90, 683.57, 5, '7.97', 8.5, '0.53', '6.6%', 10],
    [3, 'CUDCP99', 'Masti Dahi pouch 450g', 24, 654.4, 5, '28.63', 30.66, '2.03', '7.1%', 35]];
  const pd = L.diffProducts(D.existingForDiff(), L.parseProducts(pg).items);
  D.applyPriceImport(pd.changed, pd.added, false);
  const curd = D.products().find((x) => x.code === 'CUDCP99')!;
  assert.deepEqual([curd.price, curd.cost, curd.per_crate, curd.unit], [30.66, 28.63, 24, '450 g']);
  const rg = [['S.No', 'Route', 'Retailer', 'Usual order', 'Order value', 'Order list date', 'Pending (₹) as on 21-11', 'Remarks'],
    [1, 'Ajay Van', 'Parlour Z', 'Curd 450g 24, Small curd 10, Shakti 60', 1, '21-11', 500, ''], [2, 'Ajay Van', 'Raju Shop', 'Shakti 5', 1, '21-11', '', '']];
  const res = D.importRetailers(L.parseRetailers(rg).items);
  assert.equal(res.added, 2); assert.equal(res.standing, 1); assert.deepEqual(res.unmatched, [['Shakti', 2]]);
  const z = D.retailers().find((x) => x.name === 'Parlour Z')!;
  assert.deepEqual([z.route, z.route_seq, z.opening_due, z.due], ['Ajay Van', 1, 500, 500]);
  assert.deepEqual(D.standingOf(z.id).map((x) => x.qty).sort((a, b) => a - b), [10, 24]);
  // the same file again later (milk products added meanwhile): nothing duplicated, opening due not added twice
  const again = D.importRetailers(L.parseRetailers(rg).items);
  assert.equal(again.added, 0); assert.equal(D.retailers().find((x) => x.name === 'Parlour Z')!.due, 500);
  await E.syncOnce(D.syncSql, tr); await E.syncOnce(bsql, tr);
  same('SELECT id, name, route, route_seq, opening_due FROM retailers ORDER BY id');
  same('SELECT * FROM standing ORDER BY retailer_id, product_id');
  same('SELECT id, price, cost, per_crate FROM products ORDER BY id');
}

// ---- admin corrections of old entries ----
{
  D.setRole('admin'); D.setEditor('Owner');
  const sh = D.retailers().find((x) => x.name === 'Ram Stores')!;
  const T = D.products().find((x) => x.id === p1)!;
  const old = Date.now() - 10 * 86400e3; // "a wrong entry 10 days ago"
  const oid = D.placeOrder(sh.id, [{ product: T, qty: 20 }], 'wrong one');
  D.syncSql.run('UPDATE orders SET created_at = ? WHERE id = ?', old, oid);
  const stock0 = D.products().find((x) => x.id === p1)!.stock, due0 = D.retailer(sh.id)!.due;
  const [line] = D.orderLines(oid);
  D.editOrder(oid, { at: old, lines: [{ itemId: line.id, qty: 12, price: 26 }] });
  assert.equal(D.order(oid)!.total, 312);
  assert.equal(D.products().find((x) => x.id === p1)!.stock, stock0 + 8, 'stock back for the 8 removed');
  assert.equal(D.retailer(sh.id)!.due, round(due0 - 20 * T.price + 312));
  assert.throws(() => D.editOrder(oid, { at: old, lines: [{ itemId: line.id, qty: 0, price: 26 }] }), /at least one line/);
  D.addOrderReturn(oid, { [line.id]: 2 }, 'Leaked', false);
  assert.throws(() => D.editOrder(oid, { at: old, lines: [{ itemId: line.id, qty: 1, price: 26 }] }), /already came back/);
  D.addPayment(sh.id, 500, 'Cash', '');
  const pay = D.paymentsOf(sh.id)[0];
  D.editPayment(pay.id, { amount: 450, mode: 'UPI', note: 'typo', at: old });
  assert.deepEqual([D.paymentById(pay.id)!.amount, D.paymentById(pay.id)!.mode, D.paymentById(pay.id)!.created_at], [450, 'UPI', old]);
  const ret = D.returnsOf(sh.id).find((x) => x.item_id === line.id)!;
  assert.throws(() => D.editReturn(ret.id, { qty: 13, price: 0, at: old }), /can come back/);
  D.editReturn(ret.id, { qty: 3, price: 999, at: old });
  assert.equal(D.returnById(ret.id)!.price, 26, 'a return from an order keeps the order rate');
  D.addCrates(sh.id, { given: 4, taken: 0 });
  const cr = D.cratesOf(sh.id)[0];
  D.editCrates(cr.id, { given: 3, taken: 1, at: old });
  assert.equal(D.retailer(sh.id)!.crates, D.cratesOf(sh.id).reduce((a, c) => a + c.given - c.taken, 0));
  const log = D.allEdits();
  assert.deepEqual(log.map((e) => e.what).sort(), ['crates', 'order', 'payment', 'return']);
  assert.ok(log.every((e) => e.by_name === 'Owner'));
  D.editPayment(pay.id, { amount: 450, mode: 'UPI', note: 'typo', at: old }); // no change: no log line
  assert.equal(D.allEdits().length, 4);
  D.setRole('ops');
  assert.throws(() => D.editPayment(pay.id, { amount: 1, mode: 'Cash', note: '', at: old }), /Admin only/);
  D.setRole('admin');
  await E.syncOnce(D.syncSql, tr); await E.syncOnce(bsql, tr);
  same('SELECT id, total, created_at FROM orders ORDER BY id');
  same('SELECT id, qty, price FROM order_items ORDER BY id');
  same('SELECT id, amount, mode, created_at FROM payments ORDER BY id');
  same('SELECT id, given, taken FROM crates ORDER BY id');
  same('SELECT id, what, ref, by_name FROM edits ORDER BY id');
  assert.equal(stockOf(D.syncSql), stockOf(bsql), 'stock still identical on both phones after corrections');
}

// ---- Tally style: working date, day-only lists, closing a day ----
{
  const L = await import('../src/logic.ts');
  D.setRole('admin'); D.setEditor('Owner');
  const today = L.dayStart(Date.now()), yday = L.dayStart(today - 43200e3);
  const sh = D.retailers().find((x) => x.name === 'Sita Dairy')!;
  const T = D.products().find((x) => x.id === p1)!;
  assert.throws(() => D.setWorkDay(today + 2 * 86400e3), /future/);
  D.setWorkDay(yday);
  assert.equal(D.workDay(), yday); assert.equal(D.isWorkToday(), false);
  const oy = D.placeOrder(sh.id, [{ product: T, qty: 3 }], 'entered for yesterday');
  assert.equal(L.dayStart(D.order(oy)!.created_at), yday, 'dated on the working date');
  D.addPayment(sh.id, 50, 'Cash', '');
  assert.equal(L.dayStart(D.paymentsOf(sh.id)[0].created_at), yday);
  // each day's list stays on that day (no carry-over of yesterday's undelivered bills into today)
  assert.ok(D.dispatchOrders(yday).some((o) => o.id === oy));
  assert.ok(!D.dispatchOrders(today).some((o) => o.id === oy), 'yesterday\'s bill not in today\'s dispatch');
  assert.ok(D.orderedOn(yday).has(sh.id));
  // close yesterday: ops can no longer enter on it, admin still can (corrections), reopen = admin
  D.closeDay(yday, { sales: 1 });
  assert.ok(D.dayClosed(yday));
  D.setRole('ops');
  assert.throws(() => D.addPayment(sh.id, 10, 'Cash', ''), /is closed/);
  assert.throws(() => D.placeOrder(sh.id, [{ product: T, qty: 1 }], ''), /is closed/);
  assert.throws(() => D.reopenDay(yday), /Admin only/);
  D.setWorkDay(today);
  D.addPayment(sh.id, 10, 'Cash', ''); // today is open
  D.setRole('admin'); D.setWorkDay(yday);
  D.addPayment(sh.id, 5, 'UPI', ''); // admin may still enter on a closed day
  D.reopenDay(yday); assert.equal(D.dayClosed(yday), null);
  D.closeDay(yday, { sales: 2 });
  D.setWorkDay(today);
  // 1.43.10: the stock point login picks a date too; a delivery login still cannot
  D.setRole('stock', 10); D.setWorkDay(yday); assert.equal(D.workDay(), yday, 'stock point on yesterday'); assert.ok(D.canChangeDay());
  D.setWorkDay(today); assert.equal(D.workDay(), today);
  D.setRole('delivery', 11); assert.ok(!D.canChangeDay()); assert.throws(() => D.setWorkDay(yday), /change the working date/); assert.equal(D.workDay(), today);
  D.setRole('admin');
  // dues "as of now" = every shop's due added up; at the end of yesterday = start of yesterday + yesterday's bill - its payments
  assert.equal(D.duesAsOf(Date.now() + 1000), L.round2(D.retailers().reduce((x, r) => x + r.due, 0)));
  assert.equal(D.duesAsOf(today), L.round2(D.duesAsOf(yday) + 3 * T.price - 50 - 5));
  // a bill MISSED two days ago, entered now: that day's closing, the next day's opening/closing and today's stock all drop by it
  const d2 = L.dayStart(yday - 43200e3);
  const at = (day: number) => D.stockReport(day).find((x) => x.p.id === p1)!;
  const b2 = at(d2), b1 = at(yday), stockBefore = D.products().find((x) => x.id === p1)!.stock;
  // previous days are FROZEN: ops cannot enter on them until admin unfreezes the day
  D.setRole('ops'); D.setWorkDay(d2);
  assert.ok(D.isFrozen(d2));
  assert.throws(() => D.placeOrder(sh.id, [{ product: T, qty: 4 }], 'missed bill'), /frozen/);
  D.setRole('admin'); D.setDayFrozen(d2, false); D.setRole('ops');
  assert.equal(D.isFrozen(d2), false);
  D.placeOrder(sh.id, [{ product: T, qty: 4 }], 'missed bill');
  D.setRole('admin'); D.setDayFrozen(d2, true); D.setRole('ops');
  assert.throws(() => D.addPayment(sh.id, 1, 'Cash', ''), /frozen/, 'frozen again');
  D.setRole('delivery'); assert.equal(D.workDay(), today, 'a delivery login is always on today (5-Dec-2026), never on a past day');
  D.setRole('admin'); D.setWorkDay(today);
  const a2 = at(d2), a1 = at(yday);
  assert.equal(a2.out, b2.out + 4); assert.equal(a2.opening, b2.opening, 'opening of the missed day unchanged');
  assert.equal(a2.closing, b2.closing - 4, 'closing of the missed day');
  assert.equal(a1.opening, b1.opening - 4, 'next day opening = missed day closing');
  assert.equal(a1.closing, b1.closing - 4);
  assert.equal(a1.opening, a2.closing);
  assert.equal(D.products().find((x) => x.id === p1)!.stock, stockBefore - 4, 'stock now');
  // previous dues: ops sets a shop's opening due (dues follow), delivery cannot, admin changes are logged
  const due0 = D.retailers().find((x) => x.id === sh.id)!;
  D.setRole('delivery'); assert.throws(() => D.setOpeningDue(sh.id, 100), /cannot do this/);
  D.setRole('ops'); assert.throws(() => D.setOpeningDue(sh.id, -1), /0 or more/);
  D.setOpeningDue(sh.id, due0.opening_due + 1200.5);
  assert.equal(D.retailers().find((x) => x.id === sh.id)!.due, L.round2(due0.due + 1200.5));
  D.setRole('admin'); D.setOpeningDue(sh.id, due0.opening_due);
  assert.equal(D.retailers().find((x) => x.id === sh.id)!.due, due0.due);
  assert.equal(D.allEdits(1)[0].what, 'prevdue');
  await E.syncOnce(D.syncSql, tr); await E.syncOnce(bsql, tr);
  same('SELECT id, opening_due FROM retailers ORDER BY id');
  same('SELECT k, by_name FROM days ORDER BY k');
  same('SELECT id, created_at FROM orders ORDER BY id');
}

// ---- sale at the stock point + final stock on the shelf (1.14.0) ----
{
  const L = await import('../src/logic.ts');
  D.setRole('ops'); D.setEditor('Ops');
  const today = L.dayStart(Date.now());
  const sh = D.retailers().find((x) => x.name === 'Ram Stores')!; // a shop on the van route "North"
  const T = D.products().find((x) => x.id === p1)!, Cu = D.products().find((x) => x.id === p2)!;
  const before = D.stockPointsDay(today);
  const vanBefore = before.points.find((p) => p.name === 'North')?.orders ?? 0, mainBefore = before.points[0].orders;
  const oc = D.placeOrder(sh.id, [{ product: T, qty: 3 }], 'collected at godown', { given: 0, taken: 0 }, true);
  assert.equal(D.order(oc)!.counter, 1);
  const after = D.stockPointsDay(today);
  assert.equal(after.points[0].orders, mainBefore + 1, 'counted at the stock point');
  assert.equal(after.points.find((p) => p.name === 'North')?.orders ?? 0, vanBefore, 'not on the van');
  // shelf count: Taaza 2 short, Curd matches, saved as count moves; stock = the count; the day closes on the count
  const sT = D.products().find((x) => x.id === p1)!.stock, sC = D.products().find((x) => x.id === p2)!.stock;
  D.setRole('delivery'); assert.throws(() => D.saveShelfCount([{ id: p1, qty: 1 }]), /cannot do this/); D.setRole('ops');
  assert.throws(() => D.saveShelfCount([{ id: p1, qty: -1 }]), /0 or more/);
  const res = D.saveShelfCount([{ id: p1, qty: sT - 2, reason: 'Leak' }, { id: p2, qty: sC, reason: 'Leak' }]);
  assert.deepEqual(res, { counted: 2, short: 2, extra: 0 });
  assert.equal(D.products().find((x) => x.id === p1)!.stock, sT - 2);
  assert.deepEqual(D.shelfCountsOn(today).map((c) => c.diff).sort((a, b) => a - b), [-2, 0]);
  // 1.18.4: the short is kept with its reason (a matching row gets none); Close the day lists it
  assert.deepEqual(D.shortByReason(today).map((r) => `${r.reason} ${r.qty}`), ['Leak 2']);
  assert.equal(D.syncSql.first("SELECT reason FROM stock_moves WHERE kind = 'count' AND product_id = ? ORDER BY created_at DESC", p2).reason, '');
  // the shop billed today is found, so New bill can warn before a second bill
  const nb = D.placeOrder(r1.id, [{ product: D.products().find((x) => x.id === p1)!, qty: 1 }], 'same day');
  assert.ok(D.billsOn(r1.id, today).some((o) => o.id === nb)); assert.equal(D.billsOn(r1.id, today - 400 * 864e5).length, 0);
  D.deleteOrder(nb);
  const g = D.stockPointsDay(today).godown;
  assert.equal(g.counted, -2);
  assert.equal(D.stockReport(today).find((r) => r.p.id === p1)!.closing, sT - 2, 'closing = what was on the shelf');
  const st = D.stockReport(today).find((r) => r.p.id === p1)!;
  assert.equal(L.round2(st.opening + st.recv + st.adj + st.ret - st.out - st.dmg + st.cnt), st.closing);
  // a count for a PAST working date: compared with that day's stock, and the sales entered after it still count today
  const yd = L.dayStart(today - 43200e3);
  const now0 = D.products().find((x) => x.id === p2)!.stock;
  D.setRole('admin'); D.setWorkDay(yd); // yesterday is closed by now in this test: admin may still enter on it
  const ydStock = D.appStockAt(D.stamp()).get(p2)!;
  D.saveShelfCount([{ id: p2, qty: ydStock + 3 }]); // 3 more on the shelf yesterday than the app knew
  D.setWorkDay(today); D.setRole('ops');
  // 5-Dec-2026: today's own shelf count (made after it) is the stock: yesterday's late count does not add on top of it
  assert.equal(D.products().find((x) => x.id === p2)!.stock, now0, 'the latest physical count stands');
  assert.equal(D.shelfCountsOn(yd).find((c) => c.product_id === p2)!.diff, 3);
  // stock below zero (billed more than came in): the count brings it to the shelf, diff = shelf - (negative app stock)
  const neg = D.products().find((x) => x.id === p2)!;
  // never below zero now: a bill for more than is in stock is refused (also a route batch, a write-off, a correction)
  assert.throws(() => D.placeOrder(r1.id, [{ product: neg, qty: neg.stock + 5 }], 'oversold'), /Not enough stock/);
  assert.throws(() => D.placeOrders([{ retailerId: r1.id, lines: [{ product: neg, qty: neg.stock }] }, { retailerId: r2.id, lines: [{ product: neg, qty: 1 }] }], 'route'), /Not enough stock/,
    'two shops together cannot take more than is there');
  assert.throws(() => D.addReturn({ retailerId: null, product: neg, qty: neg.stock + 1, price: 1, reason: 'damaged', restock: false }), /cannot write off/);
  assert.equal(D.products().find((x) => x.id === p2)!.stock, neg.stock, 'nothing saved');
  // stock already below zero from before (older app versions): the shelf count still brings it back
  D.syncSql.run("INSERT INTO stock_moves(id, product_id, kind, qty, created_at) VALUES (?,?,'adj',?,?)", 990000100, p2, -(neg.stock + 5), D.stamp());
  D.syncSql.run('UPDATE products SET stock = -5 WHERE id = ?', p2);
  assert.equal(D.products().find((x) => x.id === p2)!.stock, -5);
  assert.deepEqual(D.belowZero(D.dayEnd()).map((x) => [x.id, x.stock]), [[p2, -5]], 'below-zero alert on Home');
  // Home split: previous dues + today's dues = every shop's positive due today
  const sp = D.duesSplit(today);
  assert.equal(L.round2(sp.prev + sp.today), L.round2(D.retailers().reduce((x, r) => x + Math.max(0, r.due), 0)));
  assert.ok(sp.today > 0 && sp.prev > 0);
  assert.deepEqual(D.saveShelfCount([{ id: p2, qty: 7 }]), { counted: 1, short: 0, extra: 12 }, 'the +12 the client saw: 7 - (-5)');
  assert.equal(D.belowZero(D.dayEnd()).length, 0);
  void Cu;
  await E.syncOnce(D.syncSql, tr); await E.syncOnce(bsql, tr);
  same('SELECT id, counter FROM orders ORDER BY id');
  same('SELECT id, kind, qty, reason FROM stock_moves ORDER BY id');
  assert.equal(stockOf(D.syncSql), stockOf(bsql), 'shelf count gives the same stock on the other phone');
  D.setRole('admin');
}

// ---- shop locations (1.15.0) ----
{
  const sh = D.retailers().find((x) => x.name === 'Sita Dairy')!;
  D.setRole('delivery'); assert.throws(() => D.setShopLocation(sh.id, 17.7, 83.3, 5), /cannot do this/);
  D.setRole('ops'); D.setEditor('Ravi');
  assert.throws(() => D.setShopLocation(sh.id, 0, 0, 5), /not a position/);
  D.setShopLocation(sh.id, 17.7466, 83.3326, 6.5);
  const r = D.retailer(sh.id)!;
  assert.deepEqual([r.lat, r.lng, r.loc_acc, r.loc_by], [17.7466, 83.3326, 6.5, 'Ravi']);
  assert.throws(() => D.setShopLocation(sh.id, 17.8, 83.4, 5), /Only admin/);
  assert.throws(() => D.setPointLocation(17.72, 83.30), /Admin only/);
  D.saveRetailer({ ...r, area: 'Zone 2b' }); // editing the shop keeps its location
  assert.equal(D.retailer(sh.id)!.lat, 17.7466);
  D.setRole('admin'); D.setEditor('Owner');
  D.setShopLocation(sh.id, 17.7470, 83.3330, null);
  assert.equal(D.allEdits(1)[0].what, 'shoploc');
  D.setPointLocation(17.72, 83.30);
  assert.deepEqual(D.pointLocation(), { lat: 17.72, lng: 83.30 });
  D.setRole('ops'); D.setRouteOrder([sh.id]); D.setRole('admin');
  assert.equal(D.retailer(sh.id)!.route_seq, 1);
  await E.syncOnce(D.syncSql, tr); await E.syncOnce(bsql, tr);
  same('SELECT id, lat, lng, loc_acc, loc_by, route_seq FROM retailers ORDER BY id');
  same("SELECT k, v FROM settings WHERE k LIKE 'point_%' ORDER BY k");
  D.clearShopLocation(sh.id);
  assert.equal(D.retailer(sh.id)!.lat, null);
}

// ---- 1.16.0: shop rates, morning stock check, a GCMMF bill received differently ----
{
  const L = await import('../src/logic.ts');
  D.setRole('ops'); D.setEditor('Ops');
  const today = L.dayStart(Date.now());
  const sh = D.retailers().find((x) => x.name === 'Ram Stores')!;
  const T = D.products().find((x) => x.id === p1)!, Cu = D.products().find((x) => x.id === p2)!;
  // shop rate: used on bills (single and route batch); a typed rate beats it; other shops keep the normal rate
  D.setRole('delivery'); assert.throws(() => D.setRate(sh.id, T.id, 25), /cannot do this/); D.setRole('ops');
  assert.throws(() => D.setRate(sh.id, T.id, -1), /0 or more/);
  D.setRate(sh.id, T.id, 25.5);
  assert.equal(D.ratesOf(sh.id).get(T.id), 25.5);
  const oa = D.placeOrder(sh.id, [{ product: T, qty: 2 }, { product: Cu, qty: 1 }], 'shop rate');
  assert.equal(D.order(oa)!.total, L.round2(2 * 25.5 + Cu.price));
  assert.equal(D.orderItems(oa).find((i) => i.product_id === T.id)!.price, 25.5);
  const ob = D.placeOrder(sh.id, [{ product: T, qty: 1, price: 24 }], 'typed rate');
  assert.equal(D.order(ob)!.total, 24);
  D.placeOrders([{ retailerId: sh.id, lines: [{ product: T, qty: 4 }] }], 'route');
  assert.equal(D.ordersOf(sh.id).find((o) => o.note === 'route')!.total, 102);
  const other = D.retailers().find((x) => x.name === 'Sita Dairy')!;
  assert.equal(D.order(D.placeOrder(other.id, [{ product: T, qty: 1 }], 'normal'))!.total, T.price);
  assert.equal(D.rateList(sh.id)[0].normal, T.price);
  // morning check AFTER the GCMMF bill (client: yesterday 7 on the shelf, bill brought 12 -> 19 on the shelf): compared with
  // yesterday's closing + the bill, so counting 19 is "matches" and the bill is never counted twice
  const fresh = D.saveProduct({ name: 'Curd 1kg packet', code: 'CK1', unit: '1 kg', category: 'Curd', price: 70, mrp: 75, stock: 0, low_at: 0 });
  D.setRole('admin'); D.setWorkDay(L.dayStart(today - 43200e3)); // yesterday: 7 left on the shelf at closing
  D.saveShelfCount([{ id: fresh, qty: 7 }]);
  D.setWorkDay(today); D.setRole('ops');
  assert.equal(D.appStockAt(today).get(fresh), 7, 'opening = yesterday closing');
  D.receiveBill({ bill_no: 'MORN1', supplier: 'GCMMF', bill_date: '01.12.2026', total: 840 }, [{ productId: fresh, units: 12 }]);
  // a van bill of 5 made BEFORE the morning check: the 5 are still on the shelf, so 19 still matches; stock = 19 - 5 sold
  const vanShop = D.retailers().find((x) => x.name === 'Ram Stores')!;
  D.placeOrder(vanShop.id, [{ product: D.products().find((x) => x.id === fresh)!, qty: 5 }], 'van bill before the check');
  assert.equal(D.morningExpected(D.stamp()).get(fresh), 19, 'should be on shelf = yesterday + bill, sales not taken off');
  // the morning count IS the stock (client: "don't do + or -"): 19 counted -> stock 19, even with a bill of 5 made before the check
  D.syncSql.run("UPDATE stock_moves SET saved_at = ? WHERE kind = 'count' AND created_at >= ?", today + 1, today); // the counts of the checks above = last night's, finished after midnight
  D.saveShelfCount([{ id: fresh, qty: 19 }], true);
  assert.equal(D.products().find((x) => x.id === fresh)!.stock, 19, 'stock = exactly what was counted (never 31)');
  // one packet missing from the delivery: counted 18 -> 1 short, stock 18
  assert.deepEqual(D.saveShelfCount([{ id: fresh, qty: 18 }], true), { counted: 1, short: 1, extra: 0 });
  assert.equal(D.products().find((x) => x.id === fresh)!.stock, 18, 'counted again: stock = the new count');
  const rep = D.stockReport(today).find((x) => x.p.id === fresh)!;
  assert.deepEqual([rep.opening, rep.recv, rep.out, rep.mcnt, rep.closing], [7, 12, 5, 4, 18]);
  assert.equal(D.stockPointsDay(today).godown.morning, 4);
  assert.equal(D.shelfCountsOn(today, true).find((c) => c.product_id === fresh)!.diff, 4);
  const md = -1;
  // who sold what to whom: every line with shop, where from, billed by, delivered by
  const sl = D.soldLines(today, today + 864e5);
  const shopRate = sl.find((l) => l.order_id === oa && l.product_id === T.id)!;
  assert.deepEqual([shopRate.shop, shopRate.qty, shopRate.price, shopRate.by_name, shopRate.counter, shopRate.route], ['Ram Stores', 2, 25.5, 'Ops', 0, 'North']);
  assert.ok(sl.every((l) => l.at >= today), 'only the period');
  assert.ok(sl.some((l) => l.counter === 1), 'stock point sale is there too');
  assert.ok(sl.some((l) => l.returned > 0), 'returns linked to the line');
  // GCMMF bill: 2 crates of Taaza billed, but 40 Curd came instead + 5 Taaza not on the bill
  const sT = D.products().find((x) => x.id === T.id)!.stock, sC = D.products().find((x) => x.id === Cu.id)!.stock, costT = D.products().find((x) => x.id === T.id)!.cost;
  D.receiveBill({ bill_no: 'SWAP1', supplier: 'GCMMF', bill_date: '01.12.2026', total: 900 },
    [{ productId: Cu.id, units: 40 }, { productId: T.id, units: 5 }]);
  assert.equal(D.products().find((x) => x.id === Cu.id)!.stock, sC + 40);
  assert.equal(D.products().find((x) => x.id === T.id)!.stock, sT + 5);
  assert.equal(D.products().find((x) => x.id === T.id)!.cost, costT, 'no landing price from the bill for a swapped item');
  await E.syncOnce(D.syncSql, tr); await E.syncOnce(bsql, tr);
  same('SELECT * FROM rates ORDER BY retailer_id, product_id');
  same('SELECT id, by_name FROM orders ORDER BY id');
  same("SELECT id, kind, qty, created_at FROM stock_moves WHERE kind = 'mcount'"); void md;
  assert.equal(stockOf(D.syncSql), stockOf(bsql));
  D.setRole('admin');
}

// ---- 1.18.0: GCMMF account (balance typed by ops/admin) + crates from the GCMMF bills ----
{
  const L = await import('../src/logic.ts');
  const today = L.dayStart(Date.now()), yd = L.dayStart(today - 43200e3);
  const T = D.products().find((x) => x.id === p1)!;
  D.setRole('admin'); D.setWorkDay(yd); // yesterday's bill: closing balance 380 (yesterday is closed in this test: admin)
  D.receiveBill({ bill_no: 'CR-Y', supplier: 'GCMMF', bill_date: '', total: 1, crates_sent: 130, crate_closing: 380 }, [{ productId: T.id, units: 1 }]);
  D.setWorkDay(today); D.setRole('ops');
  // today: milk bill 104 crates, curd bill 32 crates; both print the same running balance 243 (one account, taken once) -> credited 380 + 136 - 243 = 273
  D.receiveBill({ bill_no: 'CR-M', supplier: 'GCMMF', bill_date: '', total: 1, crates_sent: 104, crate_closing: 243 }, [{ productId: T.id, units: 1 }]);
  D.receiveBill({ bill_no: 'CR-C', supplier: 'GCMMF', bill_date: '', total: 1, crates_sent: 32, crate_closing: 243 }, [{ productId: T.id, units: 1 }]);
  // "received" on the day = GCMMF bills only; admin stock corrections are their own line
  const g0 = D.stockPointsDay(today).godown;
  D.setRole('admin'); const Tn = D.products().find((x) => x.id === T.id)!;
  D.saveProduct({ ...Tn, stock: Tn.stock + 50 }); // a "Stock now" correction of +50
  const g1 = D.stockPointsDay(today).godown;
  assert.equal(g1.received, g0.received, 'a correction is not a GCMMF bill'); assert.equal(g1.adjusted, L.round2(g0.adjusted + 50));
  D.setRole('ops');
  let acc = D.crateAccount(), t = acc.days.find((x) => x.k === D.dayKey(today))!;
  assert.deepEqual([t.prev, t.sent, t.closing, t.credited], [380, 136, 243, 273]);
  assert.equal(D.crateRate(), 150); assert.equal(t.closing! * D.crateRate(), 36450);
  // ops types the GCMMF balance (also after the day is closed) and corrects a misread closing balance; the bills' figures stay
  D.setRole('delivery'); assert.throws(() => D.saveGcmmf(today, { balance: 1, crates_sent: null, crate_closing: null }), /cannot do this/); D.setRole('ops');
  assert.throws(() => D.saveGcmmf(today, { balance: 5, crates_sent: -1, crate_closing: null }), /0 or more/);
  D.saveGcmmf(today, { balance: 125000.5, crates_sent: null, crate_closing: 253 });
  t = D.crateAccount().days.find((x) => x.k === D.dayKey(today))!;
  assert.deepEqual([t.sent, t.closing, t.credited], [136, 253, 263], 'typed closing wins, sent still from the bills');
  assert.deepEqual({ ...D.gcmmfBalanceAsOf(today + 1000) }, { k: D.dayKey(today), balance: 125000.5 });
  assert.equal(D.purchasesOn(today).filter((x) => x.bill_no.startsWith('CR-')).length, 2);
  D.setRole('ops'); assert.throws(() => D.setCrateRate(160), /Admin only/); D.setRole('admin');
  // Business as on date: confirmed up to 3 days ago, app bills after that, days without bills estimated
  const kd = (t: number) => D.dayKey(t);
  D.setRole('ops');
  assert.throws(() => D.setBizSetup({ start: kd(today - 9 * 864e5), opening: 1, confirmedTo: '', confirmedProfit: 0, expensePerMonth: 0, investment: 0, interestPerLakh: 1000 }), /Admin only/);
  assert.throws(() => D.addTopup(today, 100, 'X', ''), /Admin only/);
  D.saveGcmmf(today, { balance: 125000.5, crates_sent: null, crate_closing: 253, cash: 8000 });
  // Close of the day (1.26.0): bank balance typed alone keeps the crate / balance figures; where the money is, and whether profit explains the change
  D.saveGcmmf(today, { bank: 40000.25 });
  const gr = D.gcmmfRow(today)!; assert.deepEqual([gr.balance, gr.crate_closing, gr.cash, gr.bank], [125000.5, 253, 8000, 40000.25], 'a field not given keeps what was saved');
  D.saveGcmmf(today, { balance: 125000.5, crates_sent: null, crate_closing: 253, cash: 8000 }); // the GCMMF screen's save does not wipe the bank
  assert.equal(D.gcmmfRow(today)!.bank, 40000.25);
  const pos = D.dayPosition(today), PT = pos.today;
  assert.deepEqual([PT.cash, PT.bank, PT.gcmmf, PT.crates], [8000, 40000.25, 125000.5, 253 * 150]);
  assert.equal(PT.total, Math.round((PT.cash + PT.bank + PT.gcmmf + PT.dues + PT.crates + PT.stock) * 100) / 100);
  assert.equal(PT.from.bank, D.dayKey(today));
  assert.equal(pos.change, Math.round((PT.total - pos.prev.total) * 100) / 100);
  assert.equal(pos.unexplained, Math.round((pos.change - pos.profit - pos.topups) * 100) / 100);
  assert.equal(PT.crateBal, 253); assert.equal(PT.shopCrates, D.cratesWithShops(today + 864e5));
  assert.deepEqual({ ...D.bankAsOf(today + 2 * 864e5) }, { k: D.dayKey(today), bank: 40000.25 }, 'a later day without its own entry uses the last one');
  D.setRole('admin');
  D.setBizSetup({ start: kd(L.dayStart(today - 9 * 864e5 + 3600e3)), opening: 170603.44, confirmedTo: kd(L.dayStart(today - 3 * 864e5 + 3600e3)), confirmedProfit: 70000,
    expensePerMonth: 46500, investment: 823337, interestPerLakh: 1000 });
  D.addTopup(today - 5 * 864e5, 29922, 'Partner A', 'opening top-ups');
  const bz = D.businessAsOf(today)!;
  assert.equal(bz.days, 10); assert.equal(bz.confirmedDays, 7);
  assert.equal(bz.appDays + bz.missingDays, 3);
  assert.ok(bz.appDays >= 1, 'today has bills');
  assert.equal(bz.topups, 29922);
  assert.equal(bz.crates!.closing, 253); assert.equal(bz.expenses, 15500);
  assert.equal(bz.should, L.round2(170603.44 + 29922 + bz.profit));
  assert.equal(bz.balance, L.round2(bz.should - 253 * 150));
  assert.equal(bz.cash!.cash, 8000); assert.equal(bz.gcmmf!.balance, 125000.5);
  assert.equal(bz.actual, L.round2(8000 + 40000.25 + bz.pending + 125000.5 + bz.stock), 'cash + bank + dues + GCMMF + stock (1.27.0: bank too)');
  assert.equal(bz.gap, L.round2(bz.actual - bz.balance));
  // 1.27.0 expenses typed at Close the day: net profit for the day, and in Business as on date from the first day typed (estimate before)
  D.setRole('ops'); D.saveGcmmf(today, { expenses: 700, exp_note: 'diesel' }); D.setRole('admin');
  assert.deepEqual([D.gcmmfRow(today)!.bank, D.gcmmfRow(today)!.cash], [40000.25, 8000], 'saving expenses keeps the money figures');
  const dp = D.dayPosition(today);
  assert.equal(dp.expenses, 700); assert.equal(dp.net, L.round2(dp.profit - 700)); assert.equal(dp.unexplained, L.round2(dp.change - dp.net - dp.topups));
  const bz2 = D.businessAsOf(today)!;
  assert.equal(bz2.expTyped, 700); assert.equal(bz2.estDays, 9); assert.equal(bz2.expenses, L.round2(46500 * 9 / 30 + 700));
  assert.equal(bz2.afterCosts, L.round2(bz2.should - bz2.expenses - bz2.interest));
  assert.equal(D.moneyDays(today, 3).length, 3); assert.equal(D.moneyDays(today, 3)[0].net, dp.net);
  // a partner (investor) login: looks at any date, enters nothing
  D.setRole('partner'); assert.throws(() => D.saveGcmmf(today, { expenses: 1 }), /cannot do this/);
  D.setWorkDay(today - 864e5); assert.equal(D.workDay(), L.dayStart(today - 864e5)); D.setWorkDay(today);
  assert.throws(() => D.stockPointSale(1, [], { mode: 'Cash', amount: 0 }), /cannot do this/);
  D.setRole('admin');
  await E.syncOnce(D.syncSql, tr); await E.syncOnce(bsql, tr);
  same('SELECT * FROM topups ORDER BY id');
  same("SELECT k, v FROM settings WHERE k LIKE 'biz_%' ORDER BY k");
  same('SELECT * FROM gcmmf ORDER BY k');
  same("SELECT bill_no, crates_sent, crate_closing FROM purchases WHERE bill_no LIKE 'CR-%' ORDER BY bill_no");
}

// ---- final count = closing (client: counted 0 yesterday, next opening was not 0) ----
{
  const L = await import('../src/logic.ts');
  const today = L.dayStart(Date.now()), yd = L.dayStart(today - 43200e3);
  D.setRole('admin'); // yesterday is closed in this test run
  const pid = D.saveProduct({ name: 'Gold 6L', code: 'G6', unit: '6 L', category: 'Milk', price: 300, mrp: 320, stock: 0, low_at: 0 });
  D.setWorkDay(yd);
  D.receiveBill({ bill_no: 'FC-1', supplier: 'GCMMF', bill_date: '', total: 1 }, [{ productId: pid, units: 10 }]);
  D.saveShelfCount([{ id: pid, qty: 0 }]); // final count 0 (everything sold or gone)
  const cm = D.syncSql.all("SELECT created_at, counted FROM stock_moves WHERE kind = 'count' AND product_id = ?", pid)[0];
  assert.equal(cm.created_at, yd + 864e5 - 1, 'saved as the last entry of the day'); assert.equal(cm.counted, 0);
  // something entered for yesterday after the count was typed (a late shop return put back in stock): the count is the physical
  // stock at the end of that day, so yesterday still closes on 0 and today opens on 0 (5-Dec-2026: no gap, nothing to correct)
  const shop = D.retailers()[0];
  D.addReturn({ retailerId: shop.id, product: D.products().find((x) => x.id === pid)!, qty: 3, price: 300, reason: 'late', restock: true });
  D.setWorkDay(today);
  assert.equal(D.appStockAt(today).get(pid), 0, "today's opening = yesterday's final count");
  assert.equal(D.stockReport(yd).find((r) => r.p.id === pid)!.closing, 0);
  assert.equal(D.finalCountGaps(yd).length, 0);
  assert.equal(D.syncSql.all("SELECT counted FROM stock_moves WHERE kind = 'count' AND product_id = ?", pid)[0].counted, 0, 'what was counted is never rewritten');
  D.setRole('ops'); assert.equal(D.alignFinalCount(yd), 0, 'no automatic corrections any more');
  D.setRole('admin');
  // a count saved the old way (mid-day, no counted value): the gap is still found from the stock right after it
  const old = D.saveProduct({ name: 'Old way', code: 'OW', unit: '1', category: 'Milk', price: 1, mrp: 1, stock: 0, low_at: 0 });
  D.syncSql.run("INSERT INTO stock_moves(id, product_id, kind, qty, created_at) VALUES (?,?,'recv',?,?)", 990000000, old, 5, yd + 8 * 3600e3);
  D.syncSql.run('UPDATE products SET stock = stock + 5 WHERE id = ?', old); // 5 came in at 08:00 yesterday
  D.syncSql.run("INSERT INTO stock_moves(id, product_id, kind, qty, created_at, counted) VALUES (?,?,'count',?,?,NULL)", 990000001, old, -5, yd + 10 * 3600e3);
  D.syncSql.run('UPDATE products SET stock = stock - 5 WHERE id = ?', old); // counted 0 at 10:00
  D.syncSql.run("INSERT INTO stock_moves(id, product_id, kind, qty, created_at) VALUES (?,?,'recv',?,?)", 990000002, old, 2, yd + 20 * 3600e3);
  D.syncSql.run('UPDATE products SET stock = stock + 2 WHERE id = ?', old); // 2 more entered at 20:00 that day
  assert.deepEqual(D.finalCountGaps(yd).map((g) => [g.counted, g.closing]), [[0, 2]]);
  await E.syncOnce(D.syncSql, tr); await E.syncOnce(bsql, tr);
  same("SELECT id, kind, qty, created_at, counted FROM stock_moves WHERE kind = 'count' ORDER BY id");
  assert.equal(stockOf(D.syncSql), stockOf(bsql));
}

// 5-Dec-2026 (client): "finally physical stock is to be taken". The GCMMF bill is what Amul sent, verified at the morning check:
// a bill entered after the check adds nothing; a count stays exactly what was counted on every phone, whatever arrives late.
{
  const L = await import('../src/logic.ts');
  D.setRole('ops'); D.setWorkDay(L.dayStart(Date.now()));
  const pid = D.saveProduct({ name: 'Taaza 500ml check', code: 'TZC', unit: '500 ml', category: 'Milk', price: 28, mrp: 30, stock: 0, low_at: 0 });
  const st = () => D.products().find((x) => x.id === pid)!.stock;
  D.saveShelfCount([{ id: pid, qty: 792 }], true); // morning check: 792 on the shelf (today's milk included)
  assert.equal(st(), 792);
  D.receiveBill({ bill_no: 'MC-LATE', supplier: 'GCMMF', bill_date: '', total: 1 }, [{ productId: pid, units: 768 }]); // bill typed in after the check
  assert.equal(st(), 792, 'a GCMMF bill entered after the morning check does not add: the check already counted that milk');
  assert.equal(D.stockPointsDay(L.dayStart(Date.now())).godown.received >= 768, true, 'it still shows as received (to compare with the shelf)');
  const shop = D.retailers()[0];
  const o = D.placeOrder(shop.id, [{ product: D.products().find((x) => x.id === pid)!, qty: 768 }], 'morning bills');
  assert.equal(st(), 24, 'bills after the check come off');
  // phone B gets everything and agrees exactly; a count row keeps what was counted
  await E.syncOnce(D.syncSql, tr); await E.syncOnce(bsql, tr);
  assert.equal(bsql.all('SELECT stock FROM products WHERE id = ?', pid)[0].stock, 24);
  // phone B makes a bill dated BEFORE a later count on A, which reaches A only after A's count: A's count still stands
  D.saveShelfCount([{ id: pid, qty: 30 }], false); // A: final count 30 (dated end of day)
  const at = D.syncSql.all("SELECT created_at FROM stock_moves WHERE product_id = ? AND kind = 'count'", pid)[0].created_at;
  const bid = 7_000_000_001;
  bsql.run('INSERT INTO orders(id, retailer_id, total, created_at, note) VALUES (?,?,?,?,?)', bid, shop.id, 28, at - 3600e3, 'late phone');
  bsql.run('INSERT INTO order_items(id, order_id, product_id, name, unit, qty, price) VALUES (?,?,?,?,?,?,?)', bid + 1, bid, pid, 'Taaza', '500 ml', 6, 28);
  await E.syncOnce(bsql, tr); await E.syncOnce(D.syncSql, tr); await E.syncOnce(bsql, tr);
  assert.equal(st(), 30, 'the final count is the stock even after a bill made before it arrives late');
  assert.equal(bsql.all('SELECT stock FROM products WHERE id = ?', pid)[0].stock, 30, 'both phones agree');
  assert.equal(D.stockReport(L.dayStart(Date.now())).find((r) => r.p.id === pid)!.closing, 30, 'closing = the final count');
  D.deleteOrder(o);
  assert.equal(st(), 30, 'a bill deleted before the count changes nothing after it');
}

// 5-Dec-2026 (client): a delivery login sees only its own orders, and always works on today
{
  const L = await import('../src/logic.ts');
  const today = L.dayStart(Date.now());
  D.setRole('ops', 3); D.setWorkDay(today - 864e5); assert.notEqual(D.workDay(), today);
  D.setRole('delivery', 501); assert.equal(D.workDay(), today, 'a new login starts on today');
  D.setRole('ops', 3); D.setWorkDay(today);
  const [sa, sb] = D.retailers();
  const P = D.products()[0];
  const oa = D.placeOrder(sa.id, [{ product: P, qty: 1 }], 'for 501'), ob = D.placeOrder(sb.id, [{ product: P, qty: 2 }], 'for 502');
  D.assignOrders([oa], 501, 'Driver A'); D.assignOrders([ob], 502, 'Driver B');
  D.setRole('ops', 3); D.setWorkDay(today - 864e5);
  D.setRole('delivery', 501);
  assert.equal(D.workDay(), today, 'delivery: today, whatever the phone was on');
  assert.ok(D.ordersOf(sa.id).every((o) => o.assigned_to === 501) && D.ordersOf(sa.id).some((o) => o.id === oa));
  assert.equal(D.ordersOf(sb.id).some((o) => o.id === ob), false, "another driver's bill is not shown");
  const m = D.myDay(today);
  assert.equal(m.orders, D.dispatchOrders(today, 501).length);
  assert.deepEqual([...D.myShops(today)].includes(sb.id) && !D.dispatchOrders(today, 501).some((o) => o.retailer_id === sb.id), false, "B's shop is not on A's list");
  assert.ok(m.toCollect <= m.sales + 1e-9, 'only what this driver billed');
  D.setRole('ops', 3);
  assert.ok(D.ordersOf(sb.id).some((o) => o.id === ob), 'ops sees every bill');
}

// 5-Dec-2026: yesterday's missing bills entered today were blocked by TODAY's stock (admin typed 1000 as a morning check to get round it)
{
  const L = await import('../src/logic.ts');
  const today = L.dayStart(Date.now()), yd = L.dayStart(today - 43200e3);
  D.setRole('admin', 9);
  const pid = D.saveProduct({ name: 'Back-dated check', code: 'BD', unit: '500 ml', category: 'Milk', price: 25, mrp: 26, stock: 0, low_at: 0 });
  const P = () => D.products().find((x) => x.id === pid)!;
  const shop = D.retailers()[0];
  assert.throws(() => D.placeOrder(shop.id, [{ product: P(), qty: 5 }], 'today, nothing in stock'), /Not enough stock/, "today's bill still needs stock");
  D.setWorkDay(yd); if (D.isFrozen(yd)) D.setDayFrozen(yd, false);
  const o = D.placeOrders([{ retailerId: shop.id, lines: [{ product: P(), qty: 5 }] }], 'Standing order'); // yesterday's bills, entered late
  assert.equal(P().stock, -5, 'allowed; the stock that day shows the shortage');
  D.setWorkDay(today);
  D.saveShelfCount([{ id: pid, qty: 12 }], true); // this morning's physical count
  assert.equal(P().stock, 12, "today = the morning count, yesterday's late bills do not come off it");
  D.setWorkDay(yd); D.placeOrders([{ retailerId: shop.id, lines: [{ product: P(), qty: 3 }] }], 'one more for yesterday'); D.setWorkDay(today);
  assert.equal(P().stock, 12, 'still the count');
  void o;
}

// 5-Dec-2026: "Uttamam counter sale" (no route) showed on Load the vans under "No route": bills of a shop with no route / route
// "Stock point" are counter sales automatically
{
  D.setRole('admin', 9); D.setWorkDay(Date.now());
  const sh = D.retailers()[1], was = D.syncSql.first('SELECT route FROM retailers WHERE id = ?', sh.id).route;
  D.syncSql.run("UPDATE retailers SET route = '' WHERE id = ?", sh.id);
  const pid = D.saveProduct({ name: 'Counter check', code: 'CC', unit: '1', category: 'Milk', price: 1, mrp: 1, stock: 20, low_at: 0 });
  const o = D.placeOrder(sh.id, [{ product: D.products().find((x) => x.id === pid)!, qty: 1 }], 'counter');
  assert.equal(D.order(o)!.counter, 1, 'no route: counter sale');
  D.syncSql.run("UPDATE retailers SET route = 'Stock point' WHERE id = ?", sh.id);
  assert.equal(D.order(D.placeOrder(sh.id, [{ product: D.products().find((x) => x.id === pid)!, qty: 1 }], 'counter 2'))!.counter, 1, 'route "Stock point": counter sale');
  D.syncSql.run('UPDATE retailers SET route = ? WHERE id = ?', 'North', sh.id);
  assert.equal(D.order(D.placeOrder(sh.id, [{ product: D.products().find((x) => x.id === pid)!, qty: 1 }], 'van'))!.counter, 0, 'a van route: not a counter sale');
  // 1.26.2 sale at the stock point: admin, ops and the stock login; a counter bill + the money received; delivery cannot
  const due0 = D.retailers().find((x) => x.id === sh.id)!.due, st0 = D.products().find((x) => x.id === pid)!.stock;
  const prod = () => D.products().find((x) => x.id === pid)!;
  for (const r of ['admin', 'ops', 'stock'] as const) {
    D.setRole(r, 9);
    const sale = D.stockPointSale(sh.id, [{ product: prod(), qty: 2 }], { mode: 'Cash', amount: 2 });
    assert.equal(D.order(sale.id)!.counter, 1, `${r}: a counter bill`); assert.equal(sale.total, 2);
  }
  D.setRole('stock', 9);
  D.stockPointSale(sh.id, [{ product: prod(), qty: 1 }], { mode: 'Credit', amount: 0 });       // on credit: due goes up by 1
  D.stockPointSale(sh.id, [{ product: prod(), qty: 1 }], { mode: 'UPI', amount: 0.5 });        // part paid: 0.5 stays due
  assert.equal(prod().stock, st0 - 8, 'stock went down by every sale');
  assert.equal(D.retailers().find((x) => x.id === sh.id)!.due, Math.round((due0 + 1.5) * 100) / 100, 'paid sales add nothing to dues; credit and part-paid do');
  assert.throws(() => D.stockPointSale(sh.id, [], { mode: 'Cash', amount: 0 }), /at least one/);
  D.setRole('delivery', 9); assert.throws(() => D.stockPointSale(sh.id, [{ product: prod(), qty: 1 }], { mode: 'Cash', amount: 1 }), /cannot do this/);
  // 26-Dec-2026: the stock point is wholesale: retailers and the staff list only, nothing to the old walk-in, its past stays
  {
    D.setRole('ops', 9); const mk = (name: string, area: string, route = '') => { D.saveRetailer({ name, phone: '', area, code: '', opening_due: 0, credit_limit: 0, route, route_days: 127, route_seq: 0 }); return D.retailers().find((x) => x.name === name)!; };
    const w = mk('Counter sale TEST', ''), c = mk('Staff member TEST', D.RETAIL_AREA), v = mk('Zz van shop TEST', '', 'Test Van'), h = mk('Zz collects TEST', '');
    D.placeOrder(w.id, [{ product: prod(), qty: 1 }], 'an old walk-in bill'); const due = D.retailers().find((x) => x.id === w.id)!.due;
    D.setRole('stock', 9);
    const b = D.stockPointBuyers(), at = (id: number) => b.shops.findIndex((x) => x.id === id);
    assert.ok(![...b.shops, ...b.staff].some((x) => D.isWalkIn(x)), 'no walk-in to choose');
    assert.ok(at(h.id) >= 0 && at(h.id) < at(v.id) && at(c.id) < 0 && b.staff.some((x) => x.id === c.id), 'who collects here first; staff apart');
    assert.throws(() => D.stockPointSale(w.id, [{ product: prod(), qty: 1 }], { mode: 'Cash', amount: 1 }), /only to retailers/);
    assert.equal(D.retailers().find((x) => x.id === w.id)!.due, due, 'its old bill and due stay');
    D.stockPointSale(c.id, [{ product: prod(), qty: 2 }], { mode: 'Credit', amount: 0 });
    assert.equal(D.retailers().find((x) => x.id === c.id)!.due, 2, 'a staff packet goes on their own due');
  }
  // 1.27.0 the stock point's own day: given to vans vs sold here (retail), the retail money
  D.setRole('stock', 9);
  const sp = D.stockPointStatement(D.workDay());
  const mine = sp.retail.filter((r) => r.shop === sh.name);
  assert.ok(mine.length >= 5, 'the stock point sales are listed'); assert.ok(sp.retailQty >= 8);
  assert.equal(sp.toVans, Math.round((sp.g.out - sp.retailQty) * 1000) / 1000);
  assert.ok(sp.cash >= 6 && sp.upi >= 0.5, 'cash and UPI taken at the stock point');
  // 1.27.1 a GCMMF bill's day = the day it is scanned and added (the day distributed), whatever date is printed on it
  D.setRole('ops', 9);
  const L0 = await import('../src/logic.ts');
  const t0 = L0.dayStart(Date.now());
  D.receiveBill({ bill_no: 'EVE-1', supplier: 'GCMMF', bill_date: D.dayKey(t0 - 864e5), total: 1 }, [{ productId: pid, units: 5 }]); // printed yesterday
  const nm = D.syncSql.first("SELECT created_at FROM stock_moves WHERE kind = 'recv' AND product_id = ? ORDER BY created_at DESC LIMIT 1", pid);
  assert.equal(L0.dayStart(nm.created_at), t0, 'stock on the day added');
  assert.equal(D.stockReport(t0).find((r) => r.p.id === pid)!.recv, 5, "in today's stock flow");
  assert.equal(D.purchasesOn(t0).filter((b) => b.bill_no === 'EVE-1').length, 1, 'crates on the day added, not the printed date');
  assert.equal(D.purchasesOn(t0 - 864e5).filter((b) => b.bill_no === 'EVE-1').length, 0);
  D.setRole('admin', 9);
  D.syncSql.run('UPDATE retailers SET route = ? WHERE id = ?', was, sh.id);
}

// 1.19.0 collections vs bank: collected today against transfers out of Bank of India
{
  const L = await import('../src/logic.ts');
  D.setRole('ops');
  const wd = D.workDay(), b0 = D.bankDay(wd);
  assert.equal(b0.carried, null, 'no transfer yet: no running check');
  D.addPayment(r1.id, 700, 'UPI', ''); D.addPayment(r2.id, 300, 'Cash', '');
  const b1 = D.bankDay(wd);
  assert.equal(L.round2(b1.collected - b0.collected), 1000);
  assert.throws(() => D.addTransfer(0, 'GCMMF', ''), /amount/); assert.throws(() => D.addTransfer(5, ' ', ''), /Pick/);
  D.addTransfer(b1.collected - 250, 'GCMMF', 'UTR 111'); D.addTransfer(50, 'HDFC', '');
  const b2 = D.bankDay(wd);
  assert.equal(b2.sent, L.round2(b1.collected - 200)); assert.equal(b2.diff, 200, '200 collected, not transferred');
  assert.equal(b2.carried, 200); assert.equal(D.sentToGcmmf(wd), L.round2(b1.collected - 250));
  assert.equal(b2.list[0].to_acct, 'GCMMF'); assert.equal(b2.list[0].note, 'UTR 111');
  assert.equal(D.bankDay(wd - 864e5).list.length, 0, 'yesterday has no transfers');
  D.setRole('delivery'); assert.throws(() => D.addTransfer(1, 'HDFC', ''), /cannot do this/); D.setRole('ops');
  await E.syncOnce(D.syncSql, tr); await E.syncOnce(bsql, tr);
  same('SELECT id, at, amount, to_acct, note FROM transfers ORDER BY id');
  D.deleteTransfer(b2.list[1].id);
  await E.syncOnce(D.syncSql, tr); await E.syncOnce(bsql, tr);
  assert.equal(bsql.all('SELECT COUNT(*) n FROM transfers')[0].n, 1, 'delete reaches B');
  assert.equal(D.bankDay(wd).diff, 250);
  // from the WhatsApp group: a message dated yesterday lands on yesterday; a closed day refuses it
  const past = L.dayStart(wd - 5 * 864e5); assert.equal(D.dayClosed(past), null);
  assert.throws(() => D.addTransfer(900, 'GCMMF', 'UTR WA1', past + 12 * 3600e3), /frozen/, 'a previous day is frozen for ops');
  D.setRole('admin'); D.setDayFrozen(past, false); D.setRole('ops');
  D.addTransfer(900, 'GCMMF', 'UTR WA1', past + 12 * 3600e3);
  D.setRole('admin'); D.setDayFrozen(past, true); D.setRole('ops');
  assert.equal(D.bankDay(past).sent, 900); assert.equal(D.bankDay(wd).list.some((t) => t.note === 'UTR WA1'), false);
  assert.ok(L.sameTransfer({ at: past + 3600e3, amount: 900, utr: 'WA1' }, D.allTransfers().find((t) => t.note === 'UTR WA1')!));
  const yd = L.dayStart(wd - 864e5 / 2); assert.ok(D.dayClosed(yd), 'fixture: yesterday is closed');
  assert.throws(() => D.addTransfer(5, 'HDFC', '', yd + 3600e3), /closed/);
  // collection -> bank (deposits into BOI / Central Bank) and bank -> out with the bank it left from
  const cashToday = D.bankDay(wd).cash, sentBefore = D.bankDay(wd).sent;
  D.addTransfer(300, 'BOI', 'cash deposit', D.stamp(), 'Collection', 'deposit');
  D.addTransfer(100, 'Central Bank', '', D.stamp(), 'Collection', 'deposit');
  assert.throws(() => D.addTransfer(50, 'GCMMF', '', D.stamp(), 'Collection', 'deposit'), /BOI or Central Bank/);
  D.addTransfer(40, 'HDFC', 'UTR CB1', D.stamp(), 'Central Bank', 'out');
  const bd = D.bankDay(wd);
  assert.equal(bd.deposited, 400); assert.equal(bd.cashLeft, L.round2(cashToday - 400));
  assert.equal(bd.deposits.length, 2); assert.ok(bd.list.every((t) => t.kind !== 'deposit'), 'deposits are not transfers out');
  assert.equal(bd.list.find((t) => t.note === 'UTR CB1')!.from_acct, 'Central Bank');
  assert.equal(bd.sent, L.round2(sentBefore + 40), 'transferred out does not include deposits');
  await E.syncOnce(D.syncSql, tr); await E.syncOnce(bsql, tr);
  same('SELECT id, amount, to_acct, from_acct, kind FROM transfers ORDER BY id');
}

// ---- previous dues count from the day the shop was added (client: an amount to collect on 27-11, before the app was used) ----
{
  const L = await import('../src/logic.ts');
  const today = L.dayStart(Date.now());
  D.setRole('ops');
  D.saveRetailer({ name: 'New Shop', phone: '', area: '', code: '', opening_due: 500, credit_limit: 0, route: '', route_days: 127, route_seq: 0 });
  const ns = D.retailers().find((x) => x.name === 'New Shop')!;
  assert.equal(D.duesByShopAsOf(today - 3 * 864e5).get(ns.id), 0, 'nothing owed before it was added');
  assert.equal(D.duesAsOf(today) + 0, D.duesAsOf(today), 'sanity');
  const row = D.duesSplitByShop(today).find((x) => x.id === ns.id)!;
  assert.deepEqual([row.prev, row.today], [500, 0], 'a previous due is an older due, never this day\'s bill');
  assert.equal(D.duesSplitByShop(today - 3 * 864e5).find((x) => x.id === ns.id), undefined);
  D.setRole('admin');
}

// ---- 1.21.0: shops' requests (day before) -> GCMMF indent -> bill vs indent; the next day's bill starts from the request ----
{
  const L = await import('../src/logic.ts');
  const today = L.dayStart(Date.now()), tmr = today + 864e5;
  D.setRole('ops');
  const P = D.saveProduct({ name: 'Indent Gold', code: 'IG1', unit: '500 ml', category: 'Milk', price: 33, mrp: 34, stock: 0, low_at: 0 });
  D.syncSql.run('UPDATE products SET per_crate = 24 WHERE id = ?', P);
  const Pr = D.products().find((x) => x.id === P)!;
  const [sA, sB] = D.retailers();
  D.setRequest(sA.id, tmr, [{ product: Pr, qty: 20 }]);
  D.setRequest(sB.id, tmr, [{ product: Pr, qty: 10 }]);
  D.setRequest(sB.id, tmr, [{ product: Pr, qty: 12 }]); // changed: replaces, not adds
  assert.deepEqual(D.requestOf(sB.id, tmr).map((x) => x.qty), [12]);
  assert.equal(D.requestShops(tmr).filter((x) => x.asked).length, 2, 'two shops changed');
  // no buttons: every shop due that day with a standing order is in the list with it, and in the indent
  const withStanding = D.requestShops(tmr).filter((x) => !x.asked);
  assert.ok(withStanding.length >= 1 && withStanding.every((x) => x.lines.length > 0), 'standing-order shops are there by themselves');
  const T0 = D.products().find((x) => x.id === p1)!;
  const stTotal = withStanding.reduce((a, x) => a + x.lines.filter((l) => l.product_id === T0.id).reduce((b, l) => b + l.qty, 0), 0);
  assert.equal(D.indentDay(tmr).find((r) => r.id === T0.id)?.requested ?? 0, stTotal, 'standing orders count in the indent');
  let row = D.indentDay(tmr).find((r) => r.id === P)!;
  assert.deepEqual([row.requested, row.ordered, row.received], [32, null, 0]);
  assert.equal(L.indentQty(row.requested, 24).packets, 48, 'rounded up to 2 crates');
  D.saveIndent(tmr, [{ id: P, qty: 48 }]);
  assert.equal(D.indentOf(tmr).get(P), 48);
  { // 1.46.40 orders and indent together: ordered 32, free stock taken off, whole crates suggested; the typed indent and the orders stay
    const at = () => D.indentPlan(tmr).find((r) => r.id === P)!, st = (n: number) => D.syncSql.run('UPDATE products SET stock = ? WHERE id = ?', n, P);
    assert.deepEqual([at().requested, at().free, at().suggest, at().indent], [32, 0, 48, 48]);
    st(10); assert.deepEqual([at().free, at().suggest], [10, 24], '22 more needed: 1 crate');
    D.setRole('admin'); D.saveRetailer({ name: 'Unbilled Shop', phone: '', area: '', code: 'UBS', opening_due: 0, credit_limit: 0, route: '', route_days: 127, route_seq: 0 }); D.setRole('ops');
    const sC = D.retailers().find((r) => r.name === 'Unbilled Shop')!; // not billed today: its order for today comes off the free stock
    D.setRequest(sC.id, today, [{ product: Pr, qty: 6 }]); D.setRequest(sC.id, tmr, [], 1, true); st(10);
    assert.deepEqual([at().requested, at().free, at().suggest], [32, 4, 48], "today's order still to bill is not free");
    D.setRequest(sC.id, today, []); D.setRequest(sC.id, tmr, []); D.setRole('admin'); D.deleteRetailer(sC.id); D.setRole('ops');
    st(0); assert.equal(D.indentPlan(today).find((r) => r.id === P)!.suggest, 0, 'no suggestion once the day has come');
    { // 1.46.46: no indent, no bill yet: the dashboard's expected GCMMF bill comes from the shops' orders
      const c = new Map(D.products().map((p) => [p.id, p.cost ?? 0])), b = D.billTonight(today);
      const want = D.indentPlan(tmr).reduce((n, r) => n + r.suggest * (c.get(r.id) ?? 0), 0);
      assert.equal(b.orders, b.bills || b.indented ? 0 : Math.round(want * 100) / 100, 'expected bill from the orders'); assert.equal(b.paid, D.sentToGcmmf(today));
      if (b.orders) assert.ok(Math.abs(b.lines.reduce((n, l) => n + l.amount, 0) - b.orders) < 0.5, 'the lines add up to the bill');
    }
    const sum = (more?: Map<number, number>) => L.indentSums(D.indentPlan(tmr).filter((r) => r.id === P), more);
    assert.deepEqual([sum().orders, sum().indent, sum().short], [1.3, 2, []]);
    assert.deepEqual(sum(new Map([[P, 20]])).short, [{ id: P, packets: 4 }], 'what is being typed counts');
    assert.equal(D.indentSent(tmr), null); D.markIndentSent(tmr); assert.equal(D.indentSent(tmr)!.changed, false);
    D.saveIndent(tmr, [{ id: P, qty: 24 }]); assert.equal(D.indentSent(tmr)!.changed, true, 'changed after sending'); assert.equal(sum().short[0].packets, 8);
    assert.deepEqual(D.requestOf(sA.id, tmr).map((x) => x.qty), [20], 'cutting the indent leaves the order'); D.saveIndent(tmr, [{ id: P, qty: 48 }]); assert.equal(D.indentSent(tmr)!.changed, false);
    const m = D.indentMoney(tmr); assert.ok(m.have == null || Math.abs(m.have - (m.gcmmf! + m.bank! + m.people)) < 0.01);
  }
  D.setRole('delivery'); assert.throws(() => D.setRequest(sA.id, tmr, [{ product: Pr, qty: 1 }]), /cannot do this/); D.setRole('ops');
  // a previous day is frozen for requests / indent too
  assert.throws(() => D.setRequest(sA.id, today - 2 * 864e5, [{ product: Pr, qty: 1 }]), /frozen|closed/);
  // start from standing orders: shops due that weekday with a standing order and no request
  assert.deepEqual(D.requestOf(sA.id, tmr).map((x) => x.qty), [20], 'an existing request is kept');
  // the bill for today vs today's indent: received 24 against an indent of 48 -> 24 short
  D.saveIndent(today, [{ id: P, qty: 48 }]);
  D.receiveBill({ bill_no: 'IND-1', supplier: 'GCMMF', bill_date: '', total: 1 }, [{ productId: P, units: 24 }]);
  row = D.indentDay(today).find((r) => r.id === P)!;
  assert.deepEqual([row.ordered, row.received], [48, 24]);
  // 1.26.1 indent screen: every product (no shops), the saved indent / receipt on it; the next day can start from the last indent
  const ip = D.indentProducts(today);
  assert.equal(ip.length, D.products().length, 'every product listed');
  assert.deepEqual((({ ordered, received }) => [ordered, received])(ip.find((r) => r.id === P)!), [48, 24]);
  const li = D.lastIndent(tmr + 864e5)!; assert.equal(li.k, D.dayKey(tmr)); assert.equal(li.qty.get(P), 48, 'the latest saved indent before that day');
  assert.equal(D.lastIndent(today - 30 * 864e5), null);
  await E.syncOnce(D.syncSql, tr); await E.syncOnce(bsql, tr);
  same('SELECT * FROM requests ORDER BY k, retailer_id, product_id');
  same('SELECT * FROM indent ORDER BY k, product_id');
  D.setRole('admin');
}

// ---- product names follow the GCMMF bill ----
{
  D.setRole('ops');
  const a = D.saveProduct({ name: 'Taaza small', code: '', unit: '180 ml', category: 'Milk', price: 10, mrp: 10, stock: 0, low_at: 0 });
  const b = D.saveProduct({ name: 'Paneer', code: 'PNR1', unit: '200 g', category: 'Paneer', price: 90, mrp: 95, stock: 0, low_at: 0 });
  D.receiveBill({ bill_no: 'NM-1', supplier: 'GCMMF', bill_date: '', total: 1 }, [
    { productId: a, units: 60, billName: 'Amul Taaza 60x180 ml Pouch', billCode: 'TONCP46' }, // received as billed: takes the bill name + code
    { productId: b, units: 15 },                                                          // a different item came: name kept
  ]);
  const pa = D.products().find((x) => x.id === a)!, pb = D.products().find((x) => x.id === b)!;
  assert.deepEqual([pa.name, pa.code], ['Amul Taaza 60x180 ml Pouch', 'TONCP46']);
  assert.equal(pb.name, 'Paneer');
  D.applyBillNames([{ id: b, name: 'Amul Fresh Paneer 15x200 gm Carton', code: 'FPRCP07' }]);
  const pb2 = D.products().find((x) => x.id === b)!;
  assert.deepEqual([pb2.name, pb2.code], ['Amul Fresh Paneer 15x200 gm Carton', 'FPRCP07'], "the shop's own short code gives way to the GCMMF code");
  D.applyBillNames([{ id: b, name: 'Amul Fresh Paneer 15x200 gm Carton', code: 'XYZAB99' }]);
  assert.equal(D.products().find((x) => x.id === b)!.code, 'FPRCP07 / XYZAB99', 'a new GCMMF code of the same item is added, the old one kept');
  D.setRole('delivery'); assert.throws(() => D.applyBillNames([{ id: b, name: 'x', code: '' }]), /cannot do this/);
  await E.syncOnce(D.syncSql, tr); await E.syncOnce(bsql, tr);
  same('SELECT id, name, code FROM products ORDER BY id');
  D.setRole('admin');
}

// ---- a final count that landed on TODAY (done after midnight) must not cancel today's bill; one tap moves it to yesterday ----
{
  const L = await import('../src/logic.ts');
  const today = L.dayStart(Date.now()), yd = today - 864e5;
  D.setRole('ops'); D.setWorkDay(today);
  const P = D.saveProduct({ name: 'Taaza 180 night', code: '', unit: '180 ml', category: 'Milk', price: 10, mrp: 10, stock: 0, low_at: 0 });
  D.saveShelfCount([{ id: P, qty: 0 }]);                    // last night's count of 0, saved after midnight = today's closing
  D.syncSql.run("UPDATE stock_moves SET saved_at = ? WHERE kind = 'count' AND created_at >= ?", today + 1, today); // really saved after midnight, before the deliveries
  D.receiveBill({ bill_no: 'NIGHT-1', supplier: 'GCMMF', bill_date: '', total: 1 }, [{ productId: P, units: 240 }]);
  // what the old automatic fix had done to the client: the count entry absorbed the bill
  const cm = D.syncSql.all("SELECT id FROM stock_moves WHERE kind = 'count' AND product_id = ?", P)[0].id;
  D.syncSql.run('UPDATE stock_moves SET qty = -240 WHERE id = ?', cm); D.syncSql.run('UPDATE products SET stock = 0 WHERE id = ?', P);
  assert.equal(D.products().find((x) => x.id === P)!.stock, 0, 'the client: 0 in stock, "not enough stock"');
  assert.equal(D.alignFinalCount(today), 0, 'today is never pulled back to a count any more');
  assert.ok(D.finalCountsOn(today) >= 1);
  const onToday = D.finalCountsOn(today);
  D.setRole('ops');
  if (Date.now() >= today + 6 * 3600e3) assert.throws(() => D.moveCountsToPrevDay(today), /admin/, 'after 6 am ops ask an admin');
  D.setRole('admin');
  assert.equal(D.moveCountsToPrevDay(today), onToday, 'every count saved on today moves');
  assert.equal(D.products().find((x) => x.id === P)!.stock, 240, "today's bill is back");
  assert.equal(D.stockReport(yd).find((r) => r.p.id === P)!.closing, 0, "yesterday closes on last night's count");
  assert.equal(D.appStockAt(today).get(P), 0, 'opening today = the count');
  assert.equal(D.finalCountsOn(today), 0);
  await E.syncOnce(D.syncSql, tr); await E.syncOnce(bsql, tr);
  same("SELECT id, created_at, qty, counted FROM stock_moves WHERE kind = 'count' ORDER BY id");
  assert.equal(stockOf(D.syncSql), stockOf(bsql));
}

// ---- 1.46.51: a final count saved after the day's deliveries is the day's own: a late morning check neither moves it nor is taken ----
{
  const L = await import('../src/logic.ts'); const today = L.dayStart(Date.now()), yd = today - 864e5;
  D.setRole('admin'); D.setWorkDay(today);
  const P = D.saveProduct({ name: 'Taaza late check', code: '', unit: '1 L', category: 'Milk', price: 50, mrp: 50, stock: 0, low_at: 0 });
  D.receiveBill({ bill_no: 'LATE-1', supplier: 'GCMMF', bill_date: '', total: 1 }, [{ productId: P, units: 24 }]);
  D.saveRetailer({ name: 'Late check shop', phone: '', area: '', code: 'LCS', opening_due: 0, credit_limit: 0, route: '', route_days: 127, route_seq: 0 });
  const r = D.retailers().find((x) => x.name === 'Late check shop')!, o = D.placeOrder(r.id, [{ product: D.products().find((x) => x.id === P)!, qty: 20 }], '');
  D.syncSql.run('INSERT INTO deliveries(id, order_id, user_id, at) VALUES (?,?,?,?)', 990000701, o, 41, Date.now() - 1000);
  D.saveShelfCount([{ id: P, qty: 5 }]); // vans back, shelf counted
  assert.ok(D.ownFinal(today).at); D.setRole('stock', 9);
  assert.throws(() => D.saveShelfCount([{ id: P, qty: 5, receivedCount: 25 }], true), /already saved/);
  const P2 = D.products().find((x) => x.id !== P)!; D.saveShelfCount([{ id: P2.id, qty: 9, receivedCount: 9 }], true); // another product: allowed, and the count above stays
  D.fixTodayCounts(); D.setRole('admin'); D.syncSql.run("DELETE FROM stock_moves WHERE kind = 'mcount' AND product_id = ? AND counted = 9", P2.id); D.moveCountsToPrevDay(today);
  assert.equal(D.syncSql.all("SELECT COUNT(*) n FROM stock_moves WHERE kind = 'count' AND product_id = ? AND created_at >= ?", P, today)[0].n, 1, 'stays on today');
  assert.equal(D.stockReport(yd).find((x) => x.p.id === P)?.closing ?? 0, 0); assert.equal(D.products().find((x) => x.id === P)!.stock, 5);
  for (const [t, c, v] of [['deliveries', 'id', 990000701], ['stock_moves', 'product_id', P], ['order_items', 'order_id', o], ['orders', 'id', o]] as const) D.syncSql.run(`DELETE FROM ${t} WHERE ${c} = ?`, v); D.setRole('ops');
}

// ---- current data like the client's photos: last night's count on today + a morning check -> stock = the morning count ----
{
  const L = await import('../src/logic.ts');
  const today = L.dayStart(Date.now());
  D.setRole('ops'); D.setWorkDay(today);
  const P = D.saveProduct({ name: 'Taaza photo', code: '', unit: '180 ml', category: 'Milk', price: 10, mrp: 10, stock: 0, low_at: 0 });
  // 1.21.1 phones: last night's count (0) saved on today, the morning bill of 240, then a morning check of 240 (compared without the count)
  D.saveShelfCount([{ id: P, qty: 0 }]);
  D.receiveBill({ bill_no: 'PHOTO-1', supplier: 'GCMMF', bill_date: '', total: 1 }, [{ productId: P, units: 240 }]);
  const cm = D.syncSql.all("SELECT id FROM stock_moves WHERE kind = 'count' AND product_id = ?", P)[0].id;
  D.syncSql.run('UPDATE stock_moves SET qty = -240 WHERE id = ?', cm); D.syncSql.run('UPDATE products SET stock = 0 WHERE id = ?', P); // absorbed by 1.20.0
  D.syncSql.run("UPDATE stock_moves SET saved_at = NULL WHERE id = ?", cm); // a 1.21.x row: no save time
  D.syncSql.run("INSERT INTO stock_moves(id, product_id, kind, qty, created_at, counted) VALUES (?,?,'mcount',0,?,240)", cm + 900000, P, D.stamp() + 1000); // after the bill, same phone, later
  assert.equal(D.products().find((x) => x.id === P)!.stock, 0, 'Products said 0 while the morning check said 240');
  D.fixTodayCounts();
  assert.equal(D.products().find((x) => x.id === P)!.stock, 240, 'stock = the morning count');
  assert.equal(D.syncSql.all("SELECT COUNT(*) n FROM stock_moves WHERE id = ? AND created_at >= ?", cm, today)[0].n, 0, "last night's count moved to yesterday");
  assert.equal(D.fixTodayCounts(), 0, 'again: nothing to do');
  // in the EVENING too: tonight's real final count (saved after the morning check) stays on today
  const R = D.saveProduct({ name: 'Taaza tonight', code: '', unit: '500 ml', category: 'Milk', price: 28, mrp: 29, stock: 0, low_at: 0 });
  D.receiveBill({ bill_no: 'TON-1', supplier: 'GCMMF', bill_date: '', total: 1 }, [{ productId: R, units: 30 }]);
  D.saveShelfCount([{ id: R, qty: 30 }], true);                       // this morning
  D.syncSql.run("UPDATE stock_moves SET saved_at = ? WHERE kind = 'mcount' AND product_id = ?", Date.now() - 3600e3, R);
  D.saveShelfCount([{ id: R, qty: 4 }]);                              // tonight's final count (saved now, after the morning check)
  D.fixTodayCounts();
  assert.equal(D.syncSql.all("SELECT COUNT(*) n FROM stock_moves WHERE kind = 'count' AND product_id = ? AND created_at >= ?", R, today)[0].n, 1, "tonight's count is not moved");
  assert.equal(D.products().find((x) => x.id === R)!.stock, 4);
  // last night's count saved BEFORE the morning check (by save time) moves at any hour
  const S = D.saveProduct({ name: 'Taaza last night', code: '', unit: '1 L', category: 'Milk', price: 55, mrp: 56, stock: 0, low_at: 0 });
  D.saveShelfCount([{ id: S, qty: 2 }]);                              // "last night" (saved first)
  D.syncSql.run("UPDATE stock_moves SET saved_at = ? WHERE kind = 'count' AND product_id = ?", Date.now() - 20 * 3600e3, S);
  D.receiveBill({ bill_no: 'LN-1', supplier: 'GCMMF', bill_date: '', total: 1 }, [{ productId: S, units: 10 }]);
  D.syncSql.run("INSERT INTO stock_moves(id, product_id, kind, qty, created_at, counted, saved_at) VALUES (?,?,'mcount',0,?,12,?)", 990000600, S, D.stamp() + 2000, Date.now() - 10 * 3600e3);
  D.fixTodayCounts();
  assert.equal(D.syncSql.all("SELECT COUNT(*) n FROM stock_moves WHERE kind = 'count' AND product_id = ? AND created_at >= ?", S, today)[0].n, 0, "last night's count moved to yesterday");
  assert.equal(D.products().find((x) => x.id === S)!.stock, 12, 'stock = the morning count (2 + 10)');
  // from now on a morning check moves such a count by itself
  const Q = D.saveProduct({ name: 'Taaza photo 2', code: '', unit: '1 L', category: 'Milk', price: 50, mrp: 50, stock: 0, low_at: 0 });
  D.saveShelfCount([{ id: Q, qty: 3 }]);                     // last night's count of 3 on today
  D.syncSql.run("UPDATE stock_moves SET saved_at = ? WHERE kind = 'count' AND product_id = ?", today + 1, Q);
  D.receiveBill({ bill_no: 'PHOTO-2', supplier: 'GCMMF', bill_date: '', total: 1 }, [{ productId: Q, units: 12 }]);
  D.saveShelfCount([{ id: Q, qty: 15 }], true);              // morning: 3 + 12 on the shelf
  assert.equal(D.products().find((x) => x.id === Q)!.stock, 15);
  await E.syncOnce(D.syncSql, tr); await E.syncOnce(bsql, tr);
  assert.equal(stockOf(D.syncSql), stockOf(bsql));
  D.setRole('admin');
}

// roles in the data layer
D.setRole('delivery');
assert.throws(() => D.placeOrder(r1.id, [{ product: T, qty: 1 }], ''), /cannot do this/);
D.addPayment(r1.id, 1, 'Cash', ''); // delivery may collect
D.setRole('ops');
assert.throws(() => D.setBiz({ name: 'x', phone: '', gstin: '', address: '', upi: '' }), /Admin only/);
// 1.28.1 stock point stock = morning count - routes - counter sales + returned + leaked; closing = final count, else that
{
  D.setRole('admin', 9); D.setWorkDay(Date.now());
  const day = D.workDay();
  const van = D.retailers().find((r) => D.syncSql.first('SELECT route FROM retailers WHERE id = ?', r.id).route === 'North') ?? D.retailers()[0];
  D.syncSql.run("UPDATE retailers SET route = 'North' WHERE id = ?", van.id);
  const desk = D.retailers().find((r) => r.id !== van.id)!; D.syncSql.run("UPDATE retailers SET route = '' WHERE id = ?", desk.id);
  const pid = D.saveProduct({ name: 'Board milk 24x500 ml Pouch', code: 'BRDCP01', unit: '500 ml', category: 'Milk', price: 1, mrp: 1, stock: 0, low_at: 0 });
  const P = () => D.products().find((x) => x.id === pid)!;
  D.setRole('ops', 9);
  D.receiveBill({ bill_no: 'BRD-1', supplier: 'GCMMF', bill_date: D.dayKey(day), total: 1 }, [{ productId: pid, units: 48 }]);
  let b = D.stockPointBoard(day).rows.find((x) => x.id === pid)!;
  assert.deepEqual([b.checked, b.morning, b.total], [false, 48, 48], 'no morning check yet: opening + bill');
  D.saveShelfCount([{ id: pid, qty: 46 }], true); // 2 short on the shelf
  const o = D.placeOrder(van.id, [{ product: P(), qty: 30 }], 'van bill');
  D.placeOrder(desk.id, [{ product: P(), qty: 4 }], 'counter');
  const line = D.orderItems(o)[0];
  D.addOrderReturn(o, { [line.id]: 3 }, 'Returned good', true);
  D.addOrderReturn(o, { [line.id]: 2 }, 'Leaked', false);
  b = D.stockPointBoard(day).rows.find((x) => x.id === pid)!;
  assert.deepEqual([b.morning, b.routes, b.counter, b.returned, b.leaked], [46, 30, 4, 3, 2]);
  assert.equal(b.sellable, 46 - 30 - 4 + 3); assert.equal(b.total, b.sellable + 2, 'leaked packets kept apart, added to the total');
  assert.equal(b.closing, b.sellable, 'no final count: closing = sellable stock');
  assert.equal(P().stock, b.sellable, "the app's stock agrees");
  assert.equal(D.stockPointsDay(day).godown.leakedItems.find((x) => x.name.startsWith('Board milk'))!.qty, 2, 'leaked shown at the stock point');
  D.setRole('stock', 9); D.saveShelfCount([{ id: pid, qty: 14 }], false); // tonight's final count
  b = D.stockPointBoard(day).rows.find((x) => x.id === pid)!;
  assert.deepEqual([b.closing, b.finalCounted], [14, true], 'closing = the final count');
  D.setRole('partner', 9);
  const m = D.dashMoney(day);
  assert.equal(m.pending, Math.round((m.pendingOld + m.pendingToday) * 100) / 100); assert.ok(m.sales >= 34);
  assert.equal(D.stockPointBoard(day + 864e5).rows.find((x) => x.id === pid)!.opening, 14, "next day's opening = this closing");
}
// 1.29.0 admin: change / delete a GCMMF bill in stock, a count, a delivered order; route logins see no amounts
{
  const L1 = await import('../src/logic.ts');
  D.setRole('admin', 9); D.setWorkDay(Date.now());
  const pid = D.saveProduct({ name: 'Edit milk 24x500 ml Pouch', code: 'EDTCP01', unit: '500 ml', category: 'Milk', price: 1, mrp: 1, stock: 0, low_at: 0 });
  const P = () => D.products().find((x) => x.id === pid)!;
  D.receiveBill({ bill_no: 'EDT-1', supplier: 'GCMMF', bill_date: D.dayKey(Date.now()), total: 10 }, [{ productId: pid, units: 48 }]);
  const pur = D.syncSql.first("SELECT id FROM purchases WHERE bill_no = 'EDT-1'").id;
  const pl = D.purchaseLines(pur)!;
  assert.equal(pl.lines[0].qty, 48);
  D.setRole('ops', 9); assert.throws(() => D.deletePurchase(pur), /cannot do this|Admin only/); D.setRole('admin', 9);
  D.editPurchase(pur, { bill_no: 'EDT-1A', total: 12, crates_sent: 2, crate_closing: 30, lines: [{ id: pl.lines[0].id, qty: 24 }] });
  assert.equal(P().stock, 24, 'stock follows the changed bill');
  assert.equal(D.purchaseLines(pur)!.p.bill_no, 'EDT-1A');
  D.deletePurchase(pur);
  assert.equal(P().stock, 0, 'bill taken out of stock'); assert.equal(D.purchaseLines(pur), null);
  D.receiveBill({ bill_no: 'EDT-2', supplier: 'GCMMF', bill_date: D.dayKey(Date.now()), total: 10 }, [{ productId: pid, units: 20 }]);
  D.saveShelfCount([{ id: pid, qty: 21, reason: 'Extra from GCMMF' }], true); // 1.29.3: more than the bill came: the reason is kept
  assert.equal(D.syncSql.first("SELECT reason FROM stock_moves WHERE kind = 'mcount' AND product_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1", pid).reason, 'Extra from GCMMF');
  { const sv = D.countsSaved(D.workDay(), true).get(pid)!; assert.deepEqual([sv.diff, sv.reason, sv.counted], [1, 'Extra from GCMMF', 21], 'what was saved shows after saving (1.29.4)'); }
  D.syncSql.run("DELETE FROM stock_moves WHERE kind = 'mcount' AND product_id = ?", pid);
  D.saveShelfCount([{ id: pid, qty: 18 }], true);
  const mc = D.syncSql.first("SELECT id FROM stock_moves WHERE kind = 'mcount' AND product_id = ?", pid).id;
  assert.equal(P().stock, 18);
    D.editCount(mc, 19); assert.equal(P().stock, 19, 'changed count = the stock');
  D.deleteCount(mc); assert.equal(P().stock, 20, 'count deleted: back to the bill');
  const shop = D.retailers()[0];
  const o = D.placeOrder(shop.id, [{ product: P(), qty: 5 }], 'to deliver');
  D.syncSql.run('INSERT INTO deliveries(order_id, user_id, at) VALUES (?, 9, ?)', o, Date.now());
  D.setRole('ops', 9); D.deleteOrder(o); // ops too since 1.46.24
  assert.equal(D.order(o), null); assert.equal(P().stock, 20, 'delivered order deleted by ops: stock back');
  D.setRole('delivery', 9); assert.equal(L1.inr(120), '₹ —', 'a route login sees no amounts');
  D.setRole('ops', 9); assert.equal(L1.inr(120), '₹120');
}
// 1.30.0 orders for a day: order 1 taken the night before; new orders kept apart (order 2, 3...); the bill adds them up
{
  D.setRole('ops', 9); D.setWorkDay(Date.now());
  const day = D.workDay(), tmr = day + 864e5;
  const pid = D.saveProduct({ name: 'Order milk 24x500 ml Pouch', code: 'ORDCP01', unit: '500 ml', category: 'Milk', price: 1, mrp: 1, stock: 100, low_at: 0 });
  const P = () => D.products().find((x) => x.id === pid)!;
  D.saveRetailer({ name: 'Two orders TEST', phone: '', area: '', code: '', opening_due: 0, credit_limit: 0, route: 'Two orders Van', route_days: 127, route_seq: 1 }); // its own shop: other checks bill the shops above
  const shop = D.retailers().find((r) => r.name === 'Two orders TEST')!;
  D.setRequest(shop.id, tmr, [{ product: P(), qty: 10 }]);                       // last night: order 1 for tomorrow
  assert.equal(D.nextOrderNo(shop.id, tmr), 2);
  D.setRequest(shop.id, tmr, [{ product: P(), qty: 3 }], D.nextOrderNo(shop.id, tmr)); // a new order on the day
  D.setRequest(shop.id, tmr, [{ product: P(), qty: 2 }], D.nextOrderNo(shop.id, tmr)); // and another
  assert.deepEqual(D.requestOf(shop.id, tmr).map((l) => l.qty), [10], 'order 1 untouched');
  const rows = D.requestShops(tmr).filter((r) => r.id === shop.id);
  assert.deepEqual(rows.map((r) => [r.n, r.packets]), [[1, 10], [2, 3], [3, 2]], 'order 1 + new orders listed apart');
  assert.equal(D.dayOrderOf(shop.id, tmr).find((l) => l.product_id === pid)!.qty, 15, 'the bill adds them up');
  assert.equal(D.indentDay(tmr).find((r) => r.id === pid)!.requested, 15, 'the indent counts every order');
  assert.equal(D.ordersSaved(tmr) >= 1, true);
  D.setRequest(shop.id, tmr, [], 3); // delete new order 2 (order no. 3)
  assert.equal(D.dayOrderOf(shop.id, tmr).find((l) => l.product_id === pid)!.qty, 13);
  // billed already today: a bill made later starts from the new orders saved after it only
  D.setRequest(shop.id, day, [{ product: P(), qty: 4 }]);
  D.placeOrder(shop.id, [{ product: P(), qty: 4 }], 'first bill');
  const at = D.lastBillAt(shop.id, day);
  assert.ok(at > 0); assert.deepEqual(D.dayOrderOf(shop.id, day, at), [], 'nothing new yet');
  await new Promise((r) => setTimeout(r, 5));
  D.setRequest(shop.id, day, [{ product: P(), qty: 1 }], D.nextOrderNo(shop.id, day));
  assert.deepEqual(D.dayOrderOf(shop.id, day, at).map((l) => l.qty), [1], 'only the new order');
}
// 1.31.0 each route's bills go to its rider; stock point sales to the stock point person; vans out until delivered
{
  D.setRole('admin', 9); D.setWorkDay(Date.now());
  const day = D.workDay();
  const [van, desk] = D.retailers();
  D.syncSql.run("UPDATE retailers SET route = 'Ajay Van' WHERE id = ?", van.id); D.syncSql.run("UPDATE retailers SET route = '' WHERE id = ?", desk.id);
  D.setRouteRider('Ajay Van', { id: 41, name: 'Ajay' }); D.setPointPerson({ id: 42, name: 'Deepika' });
  assert.deepEqual(D.routeRider('Ajay Van'), { id: 41, name: 'Ajay' });
  assert.ok(D.routeRiders().some((r) => r.route === 'Ajay Van' && r.who?.name === 'Ajay'));
  const pid = D.saveProduct({ name: 'Rider milk 24x500 ml Pouch', code: 'RIDCP01', unit: '500 ml', category: 'Milk', price: 1, mrp: 1, stock: 100, low_at: 0 });
  const P = () => D.products().find((x) => x.id === pid)!;
  D.setRole('ops', 9);
  const before = D.vansOut(day);
  const o = D.placeOrder(van.id, [{ product: P(), qty: 5 }], 'from orders');
  assert.deepEqual([D.order(o)!.assigned_to, D.order(o)!.assigned_name], [41, 'Ajay'], 'van bill goes to the route rider');
  assert.equal(D.vansOut(day).left, before.left + 1, 'van out until delivered');
  D.setRole('stock', 9);
  const sale = D.stockPointSale(desk.id, [{ product: P(), qty: 2 }], { mode: 'Cash', amount: 2 });
  assert.deepEqual([D.order(sale.id)!.counter, D.order(sale.id)!.assigned_name], [1, 'Deepika'], 'stock point sale with the stock point person');
  assert.equal(D.vansOut(day).left, before.left + 1, 'a stock point sale is not a van');
  D.setRole('ops', 9);
  D.assignOrders([o], 77, 'Earlier rider'); { const sh = D.order(o)!.retailer_id; assert.equal(D.billsWithOtherRider(sh, 'Ajay Van'), 1, 'still with the earlier rider'); assert.equal(D.billsWithOtherRider(sh, 'No such route'), 0); }
  assert.equal(D.assignByRoute(day) >= 1, true); assert.equal(D.billsWithOtherRider(D.order(o)!.retailer_id, 'Ajay Van'), 0); assert.equal(D.order(o)!.assigned_to, 41, 'give back to route rider');
  D.markDelivered(o, {}, 41);
  assert.equal(D.vansOut(day).left, before.left, 'delivered: van done');
  D.setRole('delivery', 41); assert.throws(() => D.setRouteRider('Ajay Van', null), /Admin only|cannot do this|login/); // ops may since 1.46.50
  D.setRole('admin', 9); D.setRouteRider('Ajay Van', null); assert.equal(D.routeRider('Ajay Van'), null);
}
// 1.32.0 day tally: sale booked, collection and where it went, expected cash, book and realised profit
{
  D.setRole('admin', 9); D.setWorkDay(Date.now());
  const day = D.workDay();
  const shop = D.retailers()[1];
  const pid = D.saveProduct({ name: 'Tally milk 24x500 ml Pouch', code: 'TALCP01', unit: '500 ml', category: 'Milk', price: 12, mrp: 12, stock: 50, low_at: 0 });
  D.syncSql.run('UPDATE products SET cost = 10 WHERE id = ?', pid);
  const P = () => D.products().find((x) => x.id === pid)!;
  const t0 = D.dayTally(day);
  D.saveGcmmf(day - 864e5, { cash: 1000, bank: 5000, balance: 2000 });
  D.saveGcmmf(day, { expenses: 50, exp_note: 'diesel' });
  const o = D.placeOrder(shop.id, [{ product: P(), qty: 5, price: 12 }], 'tally');
  D.addPayment(shop.id, 100, 'Cash', '');
  D.addTransfer(60, 'BOI', 'cash in', D.stamp(), 'BOI', 'deposit');
  D.addTransfer(30, 'GCMMF', 'next bill', D.stamp(), 'BOI', 'out');
  const t1 = D.dayTally(day);
  assert.equal(Math.round((t1.flow.booked - t0.flow.booked) * 100) / 100, 60, 'sale booked + 60');
  assert.equal(Math.round((t1.pl.sold - t0.pl.sold) * 100) / 100, 10, 'profit on the bills 5 x (12 - 10)');
  assert.equal(t1.money.expect.cash, Math.round((1000 + t1.money.cash - Math.max(0, t1.money.deposited - t1.money.upi - (t1.money.other ?? 0)) - 50) * 100) / 100, 'expected cash');
  assert.equal(t1.money.toGcmmf - t0.money.toGcmmf, 30, 'sent to GCMMF for the next bill');
  D.saveGcmmf(day, { cash: t1.money.expect.cash! - 20 }); // 20 short in hand
  const t2 = D.dayTally(day);
  assert.equal(t2.money.diff.cash, -20, 'cash short 20');
  { // 1.46.3: a figure typed days ago is not this day's check (19-Dec: GCMMF 11-Dec + nothing = ₹11,427 "profit")
    const later = day + 3 * 864e5, tl = D.dayTally(later);
    assert.equal(tl.money.expect.cash, null, 'cash typed 3 days back: not checked');
    assert.equal(tl.money.stale.cash, true, 'shown as yesterday not typed');
    assert.equal(tl.money.diff.cash, null, 'no difference');
  }
  D.saveShelfCount([{ id: pid, qty: P().stock - 1 }], false); // 1 short on the shelf
  const t3 = D.dayTally(day);
  assert.equal(Math.round((t3.pl.stockLoss - t2.pl.stockLoss) * 100) / 100, -10, 'shelf short 1 at landing price 10');
  assert.equal(t3.pl.realised, Math.round((t3.pl.book + t3.pl.unsold + t3.pl.rates + t3.pl.uncollected + t3.pl.stockLoss + t3.pl.moneyDiff - t3.pl.expenses) * 100) / 100, 'realised');
  // GCMMF van short on the morning check: a loss of that same day
  D.receiveBill({ bill_no: 'TAL-1', supplier: 'GCMMF', bill_date: D.dayKey(day), total: 1 }, [{ productId: pid, units: 10 }]);
  const b4 = D.dayTally(day).pl.stockLoss;
  D.syncSql.run("UPDATE stock_moves SET saved_at = NULL WHERE kind = 'count' AND product_id = ?", pid); // (not after the deliveries of the checks above)
  D.saveShelfCount([{ id: pid, qty: 8, reason: 'Short from GCMMF' } as any], true);
  const t4 = D.dayTally(day);
  assert.ok(t4.pl.stock.some((x) => /gcmmf/i.test(x.reason) && x.qty < 0), 'GCMMF short listed');
  assert.ok(t4.pl.stockLoss < b4, 'GCMMF short lowers the realised profit the same day');
  D.deleteOrder(o);
}
// 1.33.0 expenses by type, paid from cash or bank; the day's total feeds the tally
{
  D.setRole('ops', 9); D.setWorkDay(Date.now());
  const day = D.workDay();
  for (const x of D.expensesOn(day)) D.deleteExpense(x.id);
  D.addExpense(day, 'Diesel', 1200, 'Ajay van');
  D.addExpense(day, 'Salary', 800, 'helper', 'Bank');
  D.addExpense(day, 'Diesel', 300, 'Murthy auto');
  assert.equal(D.gcmmfRow(day)!.expenses, 2300, 'day total in the GCMMF day row');
  assert.match(D.gcmmfRow(day)!.exp_note, /Diesel 1500/);
  const t = D.dayTally(day);
  assert.deepEqual([t.money.expCash, t.money.expBank], [1500, 800], 'cash vs bank expenses');
  assert.equal(t.money.expTypes.find((x) => x.type === 'Diesel')!.amount, 1500);
  const mo = D.expensesByType(day, day + 864e5);
  assert.equal(mo.total, 2300); assert.equal(mo.list[0].type, 'Diesel');
  D.addExpense(day, 'Bank charges', 50, '');
  assert.ok(D.otherExpenseNames().includes('Bank charges'), 'an "Any other" name is offered again');
  assert.equal(D.expensesByType(day, day + 864e5).list.find((x) => x.type === 'Bank charges')!.t, 50, 'own name kept as its own type');
  D.deleteExpense(D.expensesOn(day).find((x) => x.type === 'Bank charges')!.id);
  assert.throws(() => D.addExpense(day, 'Rent', 0, ''), /amount/);
  D.setRole('delivery', 9); assert.throws(() => D.addExpense(day, 'Rent', 10, ''), /cannot do this/); D.setRole('ops', 9);
  D.deleteExpense(D.expensesOn(day).find((x) => x.type === 'Salary')!.id);
  assert.equal(D.gcmmfRow(day)!.expenses, 1500);
  for (const x of D.expensesOn(day)) D.deleteExpense(x.id);
  assert.equal(D.gcmmfRow(day)!.expenses, null, 'no entries: no total');
}
// 1.34.0 week / month tally = the days added up
{
  D.setRole('ops', 9); D.setWorkDay(Date.now());
  const day = D.workDay();
  const one = D.periodTally(day, day + 864e5), dt = D.dayTally(day);
  assert.equal(one.n, 1);
  assert.deepEqual([one.flow.booked, one.pl.book, one.money.collected], [dt.flow.booked, dt.pl.book, dt.money.collected], 'one day = the day tally');
  const wk = D.periodTally(day - 6 * 864e5, day + 864e5);
  assert.equal(wk.n, 7, 'seven days');
  assert.equal(wk.flow.booked, Math.round(wk.list.reduce((a, x) => a + x.booked, 0) * 100) / 100, 'week = sum of its days');
  assert.equal(wk.pl.realised, Math.round(wk.list.reduce((a, x) => a + x.realised, 0) * 100) / 100);
  assert.equal(D.periodTally(day + 864e5, day + 8 * 864e5).n, 0, 'nothing after the working date');
}
// 1.34.1 a product counted again the same day (typing mistake put right) nets out in the tally
{
  D.setRole('ops', 9); D.setWorkDay(Date.now());
  const day = D.workDay();
  const pid = D.saveProduct({ name: 'Net paneer 15x200 gm Carton', code: 'NETPN01', unit: '200 g', category: 'Milk', price: 95, mrp: 95, stock: 45, low_at: 0 });
  D.syncSql.run('UPDATE products SET cost = 88 WHERE id = ?', pid);
  const b0 = D.dayTally(day).pl;
  D.saveShelfCount([{ id: pid, qty: 675 }], false); // typed crates as packets
  D.saveShelfCount([{ id: pid, qty: 45 }], false);  // put right
  const b1 = D.dayTally(day).pl;
  assert.ok(!b1.stockItems.some((x) => x.name.startsWith('Net paneer')), 'nets to nothing, no extra / short lines');
  assert.equal(Math.round((b1.stockLoss - b0.stockLoss) * 100) / 100, 0);
}
// 1.35.0 Ask (admin chatbot): look-ups are read-only, the loop runs tools here, the server forwards to the model (admin only)
{
  const A = await import('../src/assistant.ts');
  D.setRole('admin', 9);
  for (const bad of ['DELETE FROM orders', 'SELECT 1; DROP TABLE orders', 'UPDATE products SET price = 0', 'PRAGMA query_only = 0', 'SELECT * FROM outbox', "ATTACH 'x' AS y"])
    assert.throws(() => A.runSql(bad), bad);
  assert.equal(A.checkSql("SELECT name FROM products WHERE name LIKE '%delete%' -- note"), "SELECT name FROM products WHERE name LIKE '%delete%'");
  const n = (A.runSql('SELECT COUNT(*) n FROM products').rows[0] as any).n;
  assert.ok(n > 0);
  // a write sneaking past the text check is still refused by query_only, and normal writes work again afterwards
  D.db.execSync('PRAGMA query_only = 1');
  assert.throws(() => D.db.runSync("INSERT INTO settings(k, v) VALUES ('x', 'y')"));
  D.db.execSync('PRAGMA query_only = 0');
  A.runSql('SELECT 1');
  D.db.runSync("INSERT OR REPLACE INTO settings(k, v) VALUES ('ask-test', '1')");
  assert.match(A.schemaText(), /orders\(id, retailer_id, total/);
  assert.ok(!/outbox|sync_state/.test(A.schemaText()));
  const today = D.dayKey(Date.now());
  assert.match(A.runTool('day_tally', { date: today }).text, /"profit_loss"/);
  assert.match(A.runTool('period_tally', { from: today, to: today }).text, /"by_day"/);
  assert.match(A.runTool('shop_dues', {}).text, /"total_due"/);
  assert.throws(() => A.runTool('day_tally', { date: 'yesterday' }));
  // the loop: model asks for a query, then answers from the result; a failing look-up goes back as ERROR, not a crash
  let calls = 0; const seen: any[] = [];
  const send: any = async (b: any) => { seen.push(b); calls++;
    if (calls === 1) return { model: 'm', message: { role: 'assistant', content: '', tool_calls: [
      { id: 'a', type: 'function', function: { name: 'run_sql', arguments: JSON.stringify({ sql: 'SELECT COUNT(*) n FROM products' }) } },
      { id: 'b', type: 'function', function: { name: 'run_sql', arguments: JSON.stringify({ sql: 'DELETE FROM products' }) } }] } };
    return { model: 'm', message: { role: 'assistant', content: `There are ${n} products.` } }; };
  const r = await A.ask('How many products?', [], send);
  assert.equal(r.answer, `There are ${n} products.`);
  assert.equal(r.steps.length, 2); assert.ok(r.steps[1].error);
  const toolMsgs = seen[1].messages.filter((m: any) => m.role === 'tool');
  assert.equal(toolMsgs[0].content, JSON.stringify([{ n }])); assert.match(toolMsgs[1].content, /^ERROR/);
  assert.equal(seen[0].messages[0].role, 'system');
  assert.ok((D.db.getFirstSync('SELECT COUNT(*) n FROM products') as any).n === n, 'nothing deleted');

  // 1.36.0 the chatbot runs on the SERVER, on the live database: no key -> 503; with a key the look-ups run on the server's copy
  await E.syncOnce(D.syncSql, tr);
  const ask = (question: string, t = tok) => fetch(base + '/ai/ask', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` }, body: JSON.stringify({ question, history: [] }) });
  const res0 = await ask('hi');
  assert.equal(res0.status, 503); assert.match((await res0.json()).error, /GROQ_API_KEY/);
  const real = globalThis.fetch; const sent: any[] = [];
  process.env.GROQ_API_KEY = 'test-key';
  (globalThis as any).fetch = async (u: any, o: any) => {
    if (!String(u).includes('api.groq.com')) return real(u, o);
    const body = JSON.parse(o.body); sent.push({ auth: o.headers.authorization, body });
    const tool = body.messages.find((m: any) => m.role === 'tool');
    const message = tool ? { role: 'assistant', content: `Products: ${JSON.parse(tool.content)[0].n}` }
      : { role: 'assistant', content: null, tool_calls: [{ id: 'q1', type: 'function', function: { name: 'run_sql', arguments: JSON.stringify({ sql: "SELECT COUNT(*) n FROM products WHERE name NOT LIKE 'Ask live%'" }) } }] };
    return new Response(JSON.stringify({ choices: [{ message }] }), { status: 200 }); };
  try {
    const serverCount = async () => Number((await pool.query("SELECT COUNT(*) n FROM desk_rows WHERE t = 'products' AND NOT deleted AND d->>'name' NOT LIKE 'Ask live%'")).rows[0].n);
    const j1 = await (await ask('How many products?')).json();
    assert.equal(j1.answer, `Products: ${await serverCount()}`); assert.equal(j1.model, 'openai/gpt-oss-120b');
    assert.equal(sent[0].auth, 'Bearer test-key'); assert.ok(sent[0].body.tools.length >= 4); assert.equal(j1.steps[0].tool, 'run_sql');
    // another phone saves a product: the very next question sees it, although THIS phone has not synced
    const pid = 777000123;
    await api('POST', '/sync/push', { changes: [{ t: 'products', k: String(pid), ts: Date.now(), d: { id: pid, code: 'LIVE1', name: 'Live new product', category: 'Milk', unit: '1 L', price: 50, mrp: 50, low_at: 0, updated_at: Date.now(), cost: 45, per_crate: 12 } }] }, tok);
    const j2 = await (await ask('How many products now?')).json();
    assert.equal(j2.answer, `Products: ${await serverCount()}`);
    assert.equal(Number(j2.answer.split(': ')[1]), Number(j1.answer.split(': ')[1]) + 1, 'the new product is counted straight away');
    assert.ok(j2.asOf > j1.asOf);
    // a non-admin login cannot use it
    await api('POST', '/users', { username: 'askops', password: 'secret12', name: 'Ops', role: 'ops' }, tok);
    const otok = (await api('POST', '/auth/login', { username: 'askops', password: 'secret12' })).token;
    assert.equal((await ask('hi', otok)).status, 403);
    assert.equal((await real(base + '/ai/chat', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}` }, body: '{}' })).status, 404, 'no direct model route');
  } finally { (globalThis as any).fetch = real; delete process.env.GROQ_API_KEY; }

  // live sync: /sync/wait answers at once when behind, and wakes a waiting phone the moment another phone saves
  const head = (await api('GET', '/sync/wait?since=0', undefined, tok)).seq;
  assert.ok(head > 0);
  const t0 = Date.now();
  const waiting = api('GET', `/sync/wait?since=${head}`, undefined, tok);
  await new Promise((r) => setTimeout(r, 300));
  await api('POST', '/sync/push', { changes: [{ t: 'settings', k: 'live-test', ts: Date.now(), d: { k: 'live-test', v: '1' } }] }, tok);
  const woke = await waiting;
  assert.ok(woke.seq > head, 'woken with the new seq'); assert.ok(Date.now() - t0 < 3000, 'woken at once, not after the 25 s wait');
}
// 1.37.0 leaked packets stay in the physical stock until replaced by GCMMF or destroyed
{
  D.setRole('ops', 9);
  const day = D.workDay();
  const pid = D.saveProduct({ name: 'Leak test milk 500 ml', code: 'LEAK01', unit: '500 ml', category: 'Milk', price: 30, mrp: 30, stock: 100, low_at: 0 });
  const good0 = (D.db.getFirstSync('SELECT stock FROM products WHERE id = ?', pid) as any).stock;
  assert.equal(D.leakHeld().get(pid) ?? 0, 0);
  // found leaked in the closing count: short 6 with reason Leak -> 6 held; typed wrong first and put right the same day nets
  D.saveShelfCount([{ id: pid, qty: 90, reason: 'Leak' }], false);
  D.saveShelfCount([{ id: pid, qty: 94, reason: 'Leak' }], false);
  assert.equal(D.leakHeld().get(pid), 6);
  // brought back leaked from a shop (not put back on the shelf): +4
  const rid = D.db.getFirstSync('SELECT id FROM retailers LIMIT 1') as any;
  D.db.runSync("INSERT INTO returns(id, retailer_id, product_id, name, unit, qty, price, reason, restock, created_at) VALUES (?,?,?,?,?,?,?,?,0,?)", 990000001, rid.id, pid, 'Leak test milk 500 ml', '500 ml', 4, 30, 'Leak', D.stamp());
  assert.equal(D.leakHeld().get(pid), 10);
  const b = D.stockPointBoard(day).rows.find((r) => r.id === pid)!;
  assert.equal(b.held, 10); assert.equal(b.physical, Math.round((b.sellable + 10) * 1000) / 1000);
  const goodBefore = (D.db.getFirstSync('SELECT stock FROM products WHERE id = ?', pid) as any).stock;
  // stock point clears: 7 replaced by GCMMF, then more than held refused, then 3 destroyed
  D.setRole('stock', 10);
  D.clearLeak(pid, 7, 'Sent to GCMMF');
  assert.equal(D.leakHeld().get(pid), 3);
  assert.throws(() => D.clearLeak(pid, 4, 'Destroyed'), /Only 3/);
  assert.throws(() => D.clearLeak(pid, 1, 'Sold'), /Sent to GCMMF or Destroyed/);
  D.clearLeak(pid, 3, 'Destroyed');
  assert.equal(D.leakHeld().get(pid) ?? 0, 0);
  assert.ok(!D.leakedList(day).some((x) => x.id === pid));
  assert.equal((D.db.getFirstSync('SELECT stock FROM products WHERE id = ?', pid) as any).stock, goodBefore, 'good stock never changes when leaked packets leave');
  const lg = D.leakLog(day, day + 86400e3).filter((e) => e.name === 'Leak test milk 500 ml');
  assert.deepEqual(lg.map((e) => `${e.kind} ${e.qty}`).sort(), ['in 4', 'in 6', 'out 3', 'out 7']);
  // found leaked outside a count: +2 held, good stock unchanged, shown as "in"
  D.setRole('stock', 10);
  D.addLeak(pid, 2);
  assert.equal(D.leakHeld().get(pid), 2);
  assert.equal((D.db.getFirstSync('SELECT stock FROM products WHERE id = ?', pid) as any).stock, goodBefore);
  assert.ok(D.leakLog(day, day + 86400e3).some((e) => e.name === 'Leak test milk 500 ml' && e.kind === 'in' && e.qty === 2 && e.how === 'Found leaked'));
  D.clearLeak(pid, 2, 'Destroyed');
  assert.equal(D.leakHeld().get(pid) ?? 0, 0);
  // 1.37.2 the 7 sent to GCMMF wait for replacement; GCMMF gives back 5, then 3 (1 extra): good stock +8 that day, waiting never below 0
  assert.equal(D.withGcmmf().find((x) => x.id === pid)!.waiting, 7);
  const sell0 = D.stockPointBoard(day).rows.find((r) => r.id === pid)!.sellable;
  D.receiveFromGcmmf(pid, 5);
  assert.equal(D.withGcmmf().find((x) => x.id === pid)!.waiting, 2);
  D.receiveFromGcmmf(pid, 3);
  assert.ok(!D.withGcmmf().some((x) => x.id === pid), 'nothing waiting once given back (extra included)');
  assert.equal((D.db.getFirstSync('SELECT stock FROM products WHERE id = ?', pid) as any).stock, goodBefore + 8, 'good stock up by every packet given back');
  const bb = D.stockPointBoard(day).rows.find((r) => r.id === pid)!;
  assert.equal(bb.fromGcmmf, 8); assert.equal(bb.sellable, sell0 + 8);
  assert.equal(D.gcmmfBack(day, day + 86400e3), 8);
  assert.equal(D.leakHeld().get(pid) ?? 0, 0, 'packets from GCMMF are good stock, not leaked held');
  assert.ok(D.leakLog(day, day + 86400e3).some((e) => e.name === 'Leak test milk 500 ml' && e.kind === 'good' && e.qty === 3));
  assert.throws(() => D.receiveFromGcmmf(pid, 0), /how many/);
  void good0;
  // morning check extra with the reason Leaked packets return = good packets GCMMF sent for leaked ones: waiting goes down
  {
    D.setRole('ops', 9);
    const q = D.saveProduct({ name: 'Leak return curd 120 g', code: 'LEAK02', unit: '120 g', category: 'Curd', price: 10, mrp: 10, stock: 50, low_at: 0 });
    D.setRole('stock', 10);
    D.addLeak(q, 3); D.clearLeak(q, 3, 'Sent to GCMMF');
    assert.equal(D.withGcmmf().find((x) => x.id === q)!.waiting, 3);
    D.saveShelfCount([{ id: q, qty: 52, reason: D.LEAK_RETURN }], true);
    assert.equal(D.withGcmmf().find((x) => x.id === q)!.waiting, 1, '2 came back in the morning load');
    assert.ok(D.leakLog(day, day + 86400e3).some((e) => e.name === 'Leak return curd 120 g' && e.kind === 'good' && e.qty === 2));
    assert.equal((D.db.getFirstSync('SELECT stock FROM products WHERE id = ?', q) as any).stock, 52, 'the count is the stock: no double add');
  }
  D.setRole('ops', 9);
  // server: a stock point login may save 'leak' entries (qty forced to 0, so it can never change stock), not other stock entries
  await E.syncOnce(D.syncSql, tr);
  await api('POST', '/users', { username: 'leakstock', password: 'secret12', name: 'Stock', role: 'stock' }, tok);
  const st = (await api('POST', '/auth/login', { username: 'leakstock', password: 'secret12' })).token;
  const r1 = await api('POST', '/sync/push', { changes: [{ t: 'stock_moves', k: '990000077', ts: Date.now(), d: { id: 990000077, product_id: pid, kind: 'leak', qty: 50, created_at: Date.now(), counted: 1, reason: 'Destroyed', saved_at: Date.now() } }] }, st);
  assert.equal(r1.rejected.length, 0);
  assert.equal(Number((await pool.query("SELECT d->>'qty' q FROM desk_rows WHERE t = 'stock_moves' AND k = '990000077'")).rows[0].q), 0);
  const r2 = await api('POST', '/sync/push', { changes: [{ t: 'stock_moves', k: '990000078', ts: Date.now(), d: { id: 990000078, product_id: pid, kind: 'recv', qty: 50, created_at: Date.now(), counted: null, reason: '', saved_at: null } }] }, st);
  assert.equal(r2.rejected.length, 1);
  const r3 = await api('POST', '/sync/push', { changes: [{ t: 'stock_moves', k: '990000079', ts: Date.now(), d: { id: 990000079, product_id: pid, kind: 'leak', qty: 4, created_at: Date.now(), counted: 9, reason: 'Received from GCMMF', saved_at: Date.now() } }] }, st);
  assert.equal(r3.rejected.length, 0);
  const g79 = (await pool.query("SELECT d FROM desk_rows WHERE t = 'stock_moves' AND k = '990000079'")).rows[0].d;
  assert.equal(Number(g79.qty), 4); assert.equal(Number(g79.counted), 0, 'received from GCMMF never changes leaked held');
  // 1.37.6 a delivery login writes only its own load check
  const dv = await api('POST', '/users', { username: 'loadrider', password: 'secret12', name: 'Rider', role: 'delivery' }, tok);
  const dt = (await api('POST', '/auth/login', { username: 'loadrider', password: 'secret12' })).token;
  const dvId = dv.id ?? dv.user?.id;
  const okK = `load 2026-12-06 ${dvId}`, badK = 'load 2026-12-06 999999';
  const p1 = await api('POST', '/sync/push', { changes: [{ t: 'days', k: okK, ts: Date.now(), d: { k: okK, closed_at: Date.now(), by_name: 'Rider', summary: '{"lines":[]}' } }] }, dt);
  assert.equal(p1.rejected.length, 0, 'own load check saved');
  const p2 = await api('POST', '/sync/push', { changes: [{ t: 'days', k: badK, ts: Date.now(), d: { k: badK, closed_at: Date.now(), by_name: 'Rider', summary: '' } }, { t: 'days', k: '2026-12-06', ts: Date.now(), d: { k: '2026-12-06', closed_at: Date.now(), by_name: 'Rider', summary: '' } }] }, dt);
  assert.equal(p2.rejected.length, 2, 'not another rider\'s, never a day close');
  // 1.38.1 the stock point login may save "given <date> <id>" rows only
  const g1 = await api('POST', '/sync/push', { changes: [{ t: 'days', k: 'given 2026-12-06 7', ts: Date.now(), d: { k: 'given 2026-12-06 7', closed_at: Date.now(), by_name: 'Stock', summary: '{"lines":[]}' } }] }, st);
  assert.equal(g1.rejected.length, 0);
  const g4 = await api('POST', '/sync/push', { changes: ['part 2026-12-06 7', 'part 2026-12-06'].map((k) => ({ t: 'days', k, ts: Date.now(), d: { k, closed_at: Date.now(), by_name: 'Stock', summary: '{"lines":[]}' } })) }, st);
  assert.deepEqual(g4.rejected.map((r: any) => r.k), ['part 2026-12-06'], 'the packets of a bill another rider gave (1.46.57)');
  const g3 = await api('POST', '/sync/push', { changes: [{ t: 'days', k: 'back 2026-12-06 7', ts: Date.now(), d: { k: 'back 2026-12-06 7', closed_at: Date.now(), by_name: 'Stock', summary: '{"lines":[]}' } }] }, st);
  assert.equal(g3.rejected.length, 0, '1.40.0 the stock point saves what came back on a van');
  { const pk = '990000777', pn = Date.now();
    const g4 = await api('POST', '/sync/push', { changes: [{ t: 'payments', k: pk, ts: pn, d: { id: 990000777, retailer_id: 1, amount: 50, mode: 'Cash', note: 'Sale at stock point', created_at: pn, by_name: 'Someone else' } }] }, st);
    assert.equal(g4.rejected.length, 0);
    const pr = (await pool.query("SELECT d FROM desk_rows WHERE t = 'payments' AND k = $1", [pk])).rows[0].d;
    assert.equal(pr.by_name, 'Stock', '1.41.0 the server stamps who entered the payment (who holds the cash)'); }
  const g2 = await api('POST', '/sync/push', { changes: [{ t: 'days', k: '2026-12-06', ts: Date.now(), d: { k: '2026-12-06', closed_at: Date.now(), by_name: 'Stock', summary: '' } }] }, st);
  assert.equal(g2.rejected.length, 1, 'the stock point cannot close a day');
  // 1.38.2 a delivery login may make only NEW "Extra from van" bills on itself, at the shop's rate
  const vid = 990000555, vnow = Date.now();
  const vOrder = { id: vid, retailer_id: rid.id, total: 60, note: 'Extra from van', created_at: vnow, assigned_to: 1, assigned_name: 'Rider', counter: 0, by_name: 'Rider' };
  const v1 = await api('POST', '/sync/push', { changes: [
    { t: 'order_items', k: String(vid + 1), ts: vnow, d: { id: vid + 1, order_id: vid, product_id: pid, name: 'x', unit: '', qty: 2, price: 30, cost: 0 } },
    { t: 'orders', k: String(vid), ts: vnow, d: vOrder }] }, dt);
  assert.equal(v1.rejected.length, 0, 'van bill and its line (line sent first) saved');
  assert.equal(Number((await pool.query("SELECT d->>'assigned_to' a FROM desk_rows WHERE t = 'orders' AND k = $1", [String(vid)])).rows[0].a), dvId, 'on the rider');
  const v2 = await api('POST', '/sync/push', { changes: [{ t: 'order_items', k: String(vid + 2), ts: vnow, d: { id: vid + 2, order_id: vid, product_id: pid, name: 'x', unit: '', qty: 1, price: 1, cost: 0 } }] }, dt);
  assert.equal(v2.rejected.length, 1, 'wrong rate refused');
  const v3 = await api('POST', '/sync/push', { changes: [{ t: 'orders', k: String(vid + 9), ts: vnow, d: { ...vOrder, id: vid + 9, note: 'Big order' } }, { t: 'orders', k: String(vid), ts: vnow + 1, d: { ...vOrder, total: 1 } }] }, dt);
  assert.equal(v3.rejected.length, 2, 'not other bills, never changing one');
}
// 1.37.0 packing list per auto for the stock point: the shops' orders (7b), other routes not shown; 1.37.3 bills never change it
{
  D.setRole('ops', 9);
  const day = D.workDay();
  const pid = D.saveProduct({ name: 'Pack test curd 400 g', code: 'PACK01', unit: '400 g', category: 'Curd', price: 30, mrp: 30, stock: 500, low_at: 0 });
  D.syncSql.run('UPDATE products SET per_crate = 24 WHERE id = ?', pid);
  const Pp = D.products().find((p) => p.id === pid)!;
  for (const [name, route] of [['Pack A', 'Pack Auto'], ['Pack B', 'Pack Auto'], ['Pack C', 'Pack Van']]) D.saveRetailer({ name, phone: '', area: '', code: name, opening_due: 0, credit_limit: 0, route, route_days: 0, route_seq: 1 });
  const shop = (n: string) => D.retailers().find((r) => r.name === n)!;
  D.setRequest(shop('Pack A').id, day, [{ product: Pp, qty: 30 }]);
  D.setRequest(shop('Pack B').id, day, [{ product: Pp, qty: 20 }]);
  D.setRequest(shop('Pack C').id, day, [{ product: Pp, qty: 99 }]);
  let L = D.autoPackLists(day);
  assert.ok(!L.some((a) => a.route === 'Pack Van'), 'only autos');
  let a = L.find((x) => x.route === 'Pack Auto')!;
  assert.equal(a.lines.find((x) => x.id === pid)!.qty, 50); assert.equal(a.orders, 2);
  // Pack A billed with a changed qty: the list still shows the orders (7b)
  D.placeOrder(shop('Pack A').id, [{ product: Pp, qty: 36 }], '');
  a = D.autoPackLists(day).find((x) => x.route === 'Pack Auto')!;
  assert.equal(a.lines.find((x) => x.id === pid)!.qty, 50); assert.equal(a.orders, 2); assert.equal(a.shops, 2);
  // tomorrow's orders taken today in 7b: their own list
  D.setRequest(shop('Pack B').id, day + 86400e3, [{ product: Pp, qty: 7 }]);
  assert.equal(D.autoPackLists(day + 86400e3).find((x) => x.route === 'Pack Auto')!.lines.find((x) => x.id === pid)!.qty, 7);
  // 1.37.4 orders confirmed in 7b: not until pressed; changed after -> needs confirming again; never clashes with closing the day
  const nx = day + 86400e3;
  assert.equal(D.ordersConfirmed(nx), null);
  D.confirmOrders(nx);
  let cf = D.ordersConfirmed(nx)!; assert.ok(cf && !cf.changed);
  assert.equal(D.dayClosed(nx), null, 'confirming orders is not closing the day');
  await new Promise((r) => setTimeout(r, 5));
  D.setRequest(shop('Pack B').id, nx, [{ product: Pp, qty: 8 }]);
  assert.ok(D.ordersConfirmed(nx)!.changed, 'changed after confirming');
  D.confirmOrders(nx); assert.ok(!D.ordersConfirmed(nx)!.changed);
  D.setRole('stock', 10); assert.throws(() => D.confirmOrders(nx)); D.setRole('ops', 9);
  // 1.37.6 rider confirms the load received: all, or the quantities that differ; a later bill = confirm again
  {
    const L0 = D.placeOrder(shop('Pack A').id, [{ product: Pp, qty: 12 }], '');
    D.assignOrders([L0], 601, 'Load rider');
    D.setRole('delivery', 601);
    const rows = () => (D as any).dispatchOrders(day, 601).flatMap((o: any) => o.lines.map((l: any) => ({ key: `p${l.product_id}`, name: l.name, unit: l.unit, loaded: l.qty })));
    assert.equal(D.loadConfirm(day, 601), null);
    D.confirmLoad(day, rows().map((r: any) => ({ ...r, got: r.loaded })));
    let lc = D.loadConfirm(day, 601, rows())!; assert.equal(lc.diffs.length, 0); assert.ok(!lc.changed);
    D.confirmLoad(day, rows().map((r: any) => ({ ...r, got: r.loaded - 2 })));
    lc = D.loadConfirm(day, 601, rows())!; assert.equal(lc.diffs.length, 1); assert.equal(lc.diffs[0].got, 10);
    D.setRole('ops', 9);
    const lk = D.loadChecks(day).find((x) => x.uid === 601)!; assert.equal(lk.c!.diffs.length, 1);
    const L1 = D.placeOrder(shop('Pack B').id, [{ product: Pp, qty: 5 }], ''); D.assignOrders([L1], 601, 'Load rider');
    assert.ok(D.loadChecks(day).find((x) => x.uid === 601)!.c!.changed, 'a bill added after confirming: check again');
    assert.equal(D.dayClosed(day), null, 'a load check is not a day close');
    // 1.38.1 the stock point gives the load (bills + 3 extra), the rider confirms what was given
    // (1.46.1: the load follows the ORDERS; here the shops' orders are made to match their bills: Pack A 36 + 12, Pack B 5)
    D.setRequest(shop('Pack A').id, day, [{ product: Pp, qty: 48 }]); D.setRequest(shop('Pack B').id, day, [{ product: Pp, qty: 5 }]);
    const pl = D.loadPlan(day).find((x) => x.uid === 601)!;
    assert.equal(pl.from, 'bills'); assert.equal(pl.expected.find((l) => l.product_id === pid)!.qty, 17); assert.equal(pl.given, null);
    D.setRole('stock', 10);
    D.giveLoad(day, 601, 'Load rider', pl.expected.map((l) => ({ ...l, qty: l.product_id === pid ? l.qty + 3 : l.qty })));
    D.setRole('ops', 9);
    const pl2 = D.loadPlan(day).find((x) => x.uid === 601)!;
    assert.ok(pl2.given); assert.deepEqual(pl2.extra.map((e) => e.qty), [3], '3 extra on the van');
    assert.ok(pl2.c!.changed, 'the rider confirmed the bills, not what was given: confirm again');
    D.setRole('delivery', 601);
    const rl = D.riderLoad(day, 601); assert.equal(rl.rows.find((r) => r.key === `p${pid}`)!.loaded, 20);
    D.confirmLoad(day, rl.rows.map((r) => ({ key: r.key, name: r.name, unit: r.unit, loaded: r.loaded, got: r.loaded })));
    D.setRole('ops', 9);
    const pl3 = D.loadPlan(day).find((x) => x.uid === 601)!; assert.ok(pl3.c && !pl3.c.changed && !pl3.c.diffs.length, 'rider received all that was given');
    D.setRole('delivery', 601); assert.throws(() => D.giveLoad(day, 601, 'x', pl.expected), /cannot do this/); D.setRole('ops', 9);
    // 1.38.2 a shop takes more: billed from the van's extra (3), never more; a shop cancels: all back, reason Cancelled
    D.setRole('delivery', 601);
    assert.equal(D.myVanExtra(day).get(`p${pid}`), 3);
    const vs = D.vanSale(shop('Pack C').id, [{ product: Pp, qty: 2 }]);
    const vo = (D as any).dispatchOrders(day, 601).find((o: any) => o.id === vs);
    assert.ok(vo && vo.delivered_at && vo.note === D.VAN_NOTE && vo.lines[0].qty === 2, 'van bill on the rider, delivered');
    assert.equal(D.myVanExtra(day).get(`p${pid}`), 1, 'extra left on the van');
    assert.throws(() => D.vanSale(shop('Pack C').id, [{ product: Pp, qty: 2 }]), /Only 1 extra/);
    const ln = (D as any).orderLines(L1);
    D.markDelivered(L1, Object.fromEntries(ln.map((l: any) => [l.id, 0])), 601, null, D.CANCELLED);
    assert.equal((D.db.getFirstSync("SELECT SUM(qty) q, MIN(reason) r FROM returns WHERE order_id = ?", L1) as any).r, 'Cancelled');
    assert.equal((D.db.getFirstSync("SELECT SUM(qty) q FROM returns WHERE order_id = ?", L1) as any).q, 5);
    D.setRole('ops', 9);
    // 1.40.0 after delivery: what should come back on the van = took 20 - sold (12 + 5 + 2) + shop returns 5 = 6; counted 4 good + 1 leaked = 1 missing
    { const vb = () => D.vanBackPlan(day).find((x) => x.uid === 601)!;
      let x = vb(), l = x.lines.find((y) => y.key === `p${pid}`)!;
      assert.deepEqual([l.took, l.sold, l.returned, l.expected, l.good, x.saved], [20, 19, 5, 6, null, null]);
      D.setRole('delivery', 601); assert.throws(() => D.saveVanBack(day, 601, 'Load rider', [{ key: `p${pid}`, good: 4, leaked: 1 }]), /cannot do this/);
      D.setRole('stock', 10); assert.throws(() => D.saveVanBack(day, 601, 'Load rider', [{ key: `p${pid}`, good: -1, leaked: 0 }]), /0 or more/);
      const st0 = D.products().find((p) => p.id === pid)!.stock;
      D.saveVanBack(day, 601, 'Load rider', [{ key: `p${pid}`, good: 4, leaked: 1 }]); D.setRole('ops', 9);
      x = vb(); l = x.lines.find((y) => y.key === `p${pid}`)!;
      assert.deepEqual([l.good, l.leaked, l.missing, x.missing, x.leaked], [4, 1, 1, 1, 1]); assert.ok(x.saved);
      assert.equal(D.products().find((p) => p.id === pid)!.stock, st0, 'the van check changes no stock');
      const paneer = D.saveProduct({ name: 'Paneer van return test', code: 'VBPN', unit: '200 g', category: 'Dairy', price: 90, mrp: 95, stock: 0, low_at: 0 });
      const paneerKey = `p${paneer}`;
      assert.ok(!vb().lines.some((y) => y.key === paneerKey), 'paneer has no load or bill on this van');
      D.setRole('stock', 10);
      D.saveVanBack(day, 601, 'Load rider', [{ key: `p${pid}`, good: 4, leaked: 1 }, { key: paneerKey, good: 2, leaked: 1 }]);
      const extra = vb().lines.find((y) => y.key === paneerKey)!;
      assert.deepEqual([extra.name, extra.expected, extra.good, extra.leaked, vb().extra], ['Paneer van return test', 0, 2, 1, 3]);
      assert.equal(D.products().find((p) => p.id === paneer)!.stock, 0, 'extra packets are recorded in the van check only');
      D.saveVanBack(day, 601, 'Load rider', [{ key: `p${pid}`, good: 4, leaked: 1 }]);
      D.setRole('ops', 9);
      assert.equal(D.dayClosed(day), null, 'a van check is not a day close'); }
  }
  // 1.38.3 bills from the confirmed orders: only on the day; stock shared out in route order; never twice
  {
    assert.throws(() => D.makeBills(nx), /later day/);
    const bp = D.saveProduct({ name: 'Bill test lassi', code: 'BILL01', unit: '200 ml', category: 'Milk', price: 15, mrp: 15, stock: 10, low_at: 0 });
    const Bp = D.products().find((p) => p.id === bp)!;
    for (const [name, seq] of [['Bill X', 1], ['Bill Y', 2]] as const) D.saveRetailer({ name, phone: '', area: '', code: name, opening_due: 0, credit_limit: 0, route: 'Bill Auto', route_days: 0, route_seq: seq });
    const bx = D.retailers().find((r) => r.name === 'Bill X')!, by = D.retailers().find((r) => r.name === 'Bill Y')!;
    D.setRequest(bx.id, day, [{ product: Bp, qty: 6 }]); D.setRequest(by.id, day, [{ product: Bp, qty: 6 }]);
    D.setRole('admin', 9); D.setRouteRider('Bill Auto', { id: 77, name: 'Bill rider' }); D.setRole('ops', 9);
    { const ro = D.riderOrders(day, 77); assert.deepEqual(ro.map((r) => r.name), ['Bill X', 'Bill Y'], 'rider sees its route orders before bills'); assert.equal(ro[0].lines[0].qty, 6);
      assert.equal(D.riderOrders(day, 78).length, 0, 'another rider does not'); }
    { const v = D.ordersVsStock(day).list.find((x) => x.id === bp)!; assert.deepEqual([v.ordered, v.billed, v.toBill, v.stock, v.short], [12, 0, 12, 10, 2], 'orders vs stock'); }
    const plan = D.billPlan(day);
    const px = plan.bills.find((b) => b.r.id === bx.id)!, py = plan.bills.find((b) => b.r.id === by.id)!;
    assert.equal(px.lines[0].qty, 6); assert.equal(py.lines[0].qty, 6, '1.38.9: the order in full, past the app stock');
    const sh = plan.short.find((x) => x.name.startsWith('Bill test lassi'))!; assert.deepEqual([sh.need, sh.billed], [12, 12]);
    D.makeBills(day);
    assert.ok(D.orderedOn(day).has(bx.id) && D.orderedOn(day).has(by.id));
    assert.equal(D.riderOrders(day, 77).length, 0, 'gone once billed');
    { const v = D.ordersVsStock(day).list.find((x) => x.id === bp)!; assert.deepEqual([v.billed, v.toBill, v.short], [12, 0, 0], 'billed: nothing short'); }
    assert.ok(!D.billPlan(day).bills.some((b) => b.r.id === bx.id || b.r.id === by.id), 'never billed twice');
    assert.equal(D.products().find((p) => p.id === bp)!.stock, -2);
    D.setRequest(bx.id, day, [{ product: Bp, qty: 6 }], 2); // the same order saved again
    { const po = D.productOrders(day, bp); const ba = po.routes.find((r) => r.route === 'Bill Auto')!;
      assert.deepEqual(ba.list.map((x) => `${x.name}#${x.n}`), ['Bill X#1', 'Bill X#2', 'Bill Y#1'], 'new order under its order 1');
      assert.deepEqual([ba.qty, ba.shops, po.same.length, po.same[0].name, po.sameQty], [18, 2, 1, 'Bill X', 6]); assert.ok(ba.list[0].billed && !ba.list[0].same); }
    D.setRequest(bx.id, day, [], 2); assert.equal(D.productOrders(day, bp).same.length, 0);
    // 1.38.7 the bill follows the order
    const stk = () => D.products().find((p) => p.id === bp)!.stock;
    const billQty = (rid: number) => D.dispatchOrders(day).filter((o) => o.retailer_id === rid && !o.counter).flatMap((o) => o.lines).filter((l) => l.product_id === bp).reduce((a, l) => a + l.qty, 0);
    assert.equal(D.setRequest(bx.id, day, [{ product: Bp, qty: 3 }]).kind, 'updated'); assert.deepEqual([billQty(bx.id), stk()], [3, 1], 'order down: bill down, stock back');
    assert.equal(D.billMismatches(day).filter((x) => x.name.startsWith('Bill ')).length, 0);
    { const r = D.setRequest(bx.id, day, [{ product: Bp, qty: 9 }]); assert.equal(r.kind, 'updated'); assert.equal(r.short.length, 1, 'past the app stock: said'); assert.deepEqual([billQty(bx.id), stk()], [9, -5], 'the order in full'); }
    D.setRequest(bx.id, day, [{ product: Bp, qty: 9 }], 2); assert.deepEqual([billQty(bx.id), D.billMismatches(day).filter((x) => x.name.startsWith('Bill ')).length], [18, 0], 'a new order goes onto the bill');
    D.setRequest(bx.id, day, [], 2);
    assert.equal(D.setRequest(by.id, day, []).kind, 'removed'); assert.equal(stk(), 1, 'order removed: bill cancelled, stock back');
    // 1.39.0 "no order today": the standing order is not used, the bill goes
    D.setStanding(bx.id, [{ product: Bp, qty: 2 }]);
    assert.equal(D.setRequest(bx.id, day, [], 1, true).kind, 'removed'); assert.equal(D.dayOrderOf(bx.id, day).length, 0, 'no order: not the standing order');
    { const r = D.dayRequests(day).find((x) => x.id === bx.id)!; assert.ok(r.none && r.asked && r.packets === 0); }
    assert.ok(!D.billPlan(day).bills.some((b) => b.r.id === bx.id)); assert.ok(!D.ordersSummary(day).products.some((x) => x.id === bp && x.qty > 0));
    D.setRequest(bx.id, day, []); assert.ok(!D.dayRequests(day).find((x) => x.id === bx.id)?.none, 'undone'); D.setStanding(bx.id, []);
    // 1.39.1 no standing orders: a day's order is copied from the last day the shop ordered (whole day), the standing order only at first
    { D.saveRetailer({ name: 'Carry Z', phone: '', area: '', code: 'CZ', opening_due: 0, credit_limit: 0, route: 'Carry Route', route_days: 127, route_seq: 1 });
      const z = D.retailers().find((r) => r.name === 'Carry Z')!; D.setStanding(z.id, [{ product: Bp, qty: 2 }]);
      const q = (d: number) => D.dayOrderOf(z.id, d).find((l) => l.product_id === bp)?.qty ?? 0;
      assert.equal(q(day), 2, 'nothing typed yet: the old standing order'); assert.equal(D.dayRequests(day).find((r) => r.id === z.id)!.from, 'standing');
      D.setRequest(z.id, day, [{ product: Bp, qty: 5 }]); D.setRequest(z.id, day, [{ product: Bp, qty: 1 }], 2);
      assert.equal(q(day + 86400e3), 6, "tomorrow = today's whole order"); { const r = D.dayRequests(day + 86400e3).find((x) => x.id === z.id)!; assert.ok(!r.asked && r.from === D.dayKey(day)); }
      assert.equal(D.carriedOrderOf(z.id, day + 86400e3).lines[0].qty, 6);
      D.setRequest(z.id, day + 86400e3, [{ product: Bp, qty: 3 }]); assert.equal(q(day + 2 * 86400e3), 3, 'changed tomorrow: the day after follows it');
      D.setRequest(z.id, day + 2 * 86400e3, [], 1, true); assert.equal(q(day + 2 * 86400e3), 0); assert.equal(q(day + 3 * 86400e3), 3, '"no order" day skipped');
      for (const d of [day, day + 86400e3, day + 2 * 86400e3]) { D.setRequest(z.id, d, []); D.setRequest(z.id, d, [], 2); } D.setStanding(z.id, []); }
  }
  { const sm = D.ordersSummary(nx); const pa = sm.routes.find((r) => r.route === 'Pack Auto')!;
    assert.ok(pa.shops >= 1 && pa.packets >= 8); assert.ok(sm.products.some((x) => x.id === pid)); assert.equal(sm.packets, Math.round(sm.routes.reduce((a, r) => a + r.packets, 0) * 1000) / 1000); }
}
// 1.41.0 cash in hand: a route's cash is with its rider, stock point sales with the stock point person; deposit / transfer / hand over
{
  D.setRole('admin', 9);
  D.saveRetailer({ name: 'Cash Shop', phone: '', area: '', code: 'CSH', opening_due: 0, credit_limit: 0, route: 'Cash Auto', route_days: 127, route_seq: 1 });
  D.setRouteRider('Cash Auto', { id: 91, name: 'Cash rider' }); D.setPointPerson({ id: 92, name: 'Point lady' });
  D.setRole('ops', 9);
  const cs = D.retailers().find((r) => r.name === 'Cash Shop')!, wd = D.workDay();
  for (const t of D.allTransfers().filter((t) => t.from_acct === 'Collection' && t.at >= D.CASH_FROM)) D.deleteTransfer(t.id); // earlier tests' deposits
  const row = (n: string) => D.cashLedger(wd).people.find((x) => x.name === n)!;
  const c0 = row('Cash rider')?.closing ?? 0;
  D.setEditor('Shyam prasad'); D.addPayment(cs.id, 300, 'Cash', ''); D.setEditor('');
  assert.equal(row('Shyam prasad').collected, 300, 'whoever entered the payment holds the cash');
  D.addCashMove('transfer', 'Shyam prasad', 'BOI', 300); assert.equal(row('Shyam prasad').closing, 0, 'sent to the bank by UPI');
  D.addPayment(cs.id, 1000, 'Cash', ''); D.addPayment(cs.id, 500, 'UPI', '');
  assert.equal(row('Cash rider').closing, c0 + 1000, 'no name (older app): with the route rider; cash only');
  const out0 = D.bankDay(wd).list.length, dep0 = D.bankDay(wd).deposited - 300;
  D.addCashMove('handover', 'Cash rider', 'Point lady', 600, 'evening');
  assert.deepEqual([row('Cash rider').gave, row('Point lady').got, row('Cash rider').closing], [600, 600, c0 + 400]);
  assert.equal(D.bankDay(wd).list.length, out0, 'a hand-over is not a bank transfer out');
  D.addCashMove('transfer', 'Point lady', 'BOI', 600);
  assert.equal(row('Point lady').banked, 600); assert.equal(D.bankDay(wd).deposited, Math.round((dep0 + 300 + 600) * 100) / 100, 'shows in Collections vs bank');
  assert.ok(D.cashLedger(wd).moves.some((t) => t.note.startsWith('Bank transfer')));
  assert.throws(() => D.addCashMove('handover', 'Cash rider', 'Cash rider', 10), /different person/);
  assert.throws(() => D.addCashMove('deposit', 'Cash rider', 'GCMMF', 10), /BOI or Central Bank/);
  D.setRole('delivery', 91); assert.throws(() => D.addCashMove('deposit', 'Cash rider', 'BOI', 10), /cannot do this/); D.setRole('ops', 9);
  assert.ok(D.cashPeople().includes('Point lady') && D.cashPeople().includes('Cash rider'));
  // a payment saved as Cash that was UPI: switched, it leaves the cash in hand
  { const pc = D.paymentsOn(wd).find((p) => p.amount === 1000 && p.shop === 'Cash Shop')!; const before = row('Cash rider').closing;
    D.setPaymentMode(pc.id, 'UPI'); assert.equal(row('Cash rider').closing, before - 1000, 'UPI is not cash in hand');
    assert.equal(D.paymentsOn(wd).find((p) => p.id === pc.id)!.mode, 'UPI');
    D.setRole('delivery', 91); assert.throws(() => D.setPaymentMode(pc.id, 'Cash'), /cannot do this/); D.setRole('ops', 9);
    D.setPaymentMode(pc.id, 'Cash'); assert.equal(row('Cash rider').closing, before); }
  // a deposit on Collections vs bank (no person): off whoever held the day's cash, biggest first; never below 0
  // (1.43.2: a deposit is cash or UPI, so the day's UPI is covered first; deposit it here so the 300 below is all cash)
  D.addTransfer(D.paymentsOn(wd).filter((p) => !/cash/i.test(p.mode)).reduce((a, p) => a + p.amount, 0) || 0.01, 'BOI', 'UPI of the day', D.stamp(), 'Collection', 'deposit');
  { const tot0 = D.cashLedger(wd).total, big = [...D.cashLedger(wd).people].sort((a, b) => b.closing - a.closing)[0];
    D.addTransfer(300, 'BOI', 'from collections', D.stamp(), 'Collection', 'deposit');
    assert.equal(D.cashLedger(wd).total, tot0 - 300, 'a Collections deposit leaves the cash with people');
    assert.equal(row(big.name).closing, big.closing - 300, 'from the biggest holder');
    D.addTransfer(tot0 + 5000, 'BOI', 'older cash too', D.stamp(), 'Collection', 'deposit');
    assert.ok(D.cashLedger(wd).people.every((x) => x.closing > -0.01), 'nobody goes below 0'); assert.ok(Math.abs(D.cashLedger(wd).total) < 0.01);
    assert.ok(D.cashLedger(wd).fromCollections >= tot0 + 5300); }
  { // 1.46.41 mark how a shop paid, all its UPI at once; cash and what is marked already stay
    const base = D.workDay(); D.addPayment(cs.id, 61, 'UPI', ''); D.addPayment(cs.id, 62, 'UPI', '', 'amul', 'BOI'); D.addPayment(cs.id, 63, 'Cash', '');
    D.setRole('admin', 1); D.setWorkDay(base - 3 * 864e5); D.addPayment(cs.id, 64, 'UPI', ''); D.setWorkDay(base); D.setRole('ops', 9);
    const me = () => D.paymentsToMark().find((x) => x.id === cs.id)!, get = (a: number) => D.paymentsOf(cs.id).find((p) => p.amount === a)!, ids = () => me().open.map((p) => p.id), Z = { label: 'UPI to Owner Z', mode: 'UPI', to: 'Owner Z' };
    assert.ok(ids().includes(get(61).id) && ids().includes(get(64).id) && !ids().includes(get(62).id) && !ids().includes(get(63).id));
    assert.throws(() => D.markPayments(ids(), Z), /frozen|closed/); assert.equal(get(61).upi_to, '', 'one frozen day in it: none are changed');
    { // 1.46.42 the admin lets ops / one delivery login mark earlier days: how it was paid only
      const B = { label: '', mode: 'UPI', to: 'BOI' }, C1 = { label: '', mode: 'Cash', to: '' };
      assert.throws(() => D.setMarkAllowed('ops', true)); D.setRole('admin', 1); D.setMarkAllowed('ops', true); D.setRole('ops', 9);
      D.markPayments([get(64).id], B); assert.equal(get(64).upi_to, 'BOI'); assert.throws(() => D.deletePayment(get(64).id), /frozen|closed/, 'still frozen for the rest');
      D.setRole('delivery', 91); assert.throws(() => D.markPayments([get(64).id], Z), /cannot do this/); assert.ok(!D.canMarkPays());
      D.setRole('admin', 1); D.setMarkAllowed('ops', false); D.setMarkAllowed(91, true); D.setRole('delivery', 91); D.setEditor('Coll Q'); assert.ok(D.canMarkPays());
      D.markPayments([get(64).id], C1); D.markPayments([get(64).id], B); D.addPayment(cs.id, 65, 'Cash', ''); D.addPayment(cs.id, 66, 'UPI', '', 'amul', 'Coll Q');
      for (const n of [65, 66]) assert.throws(() => D.markPayments([get(n).id], B), /counted with you/, 'not off their own name');
      D.setRole('delivery', 92); assert.throws(() => D.markPayments([get(64).id], Z)); D.setEditor(''); D.setRole('admin', 1); D.setMarkAllowed(91, false); for (const n of [65, 66]) D.deletePayment(get(n).id); D.setRole('ops', 9);
      assert.throws(() => D.markPayments([get(64).id], Z), /frozen|closed/, 'off again');
    }
    const was = get(500)?.upi_to; D.setRole('admin', 1); D.markPayments([get(61).id, get(64).id], Z);
    assert.deepEqual([get(61).upi_to, get(64).upi_to, get(62).upi_to, get(63).mode, get(500)?.upi_to], ['Owner Z', 'Owner Z', 'BOI', 'Cash', was]);
    assert.ok(me().how.some((h) => h.label === 'UPI to Owner Z' && h.amount === 125), 'the total to any other person is shown'); assert.ok(D.cashPeople().includes('Owner Z'), 'who then holds that money');
    for (const a of [61, 62, 63, 64]) D.deletePayment(get(a).id); D.setRole('ops', 9);
  }
  { // 1.46.39 the money trail: shops paid = in the bank + with people + gap
    for (const t of D.allTransfers().filter((t) => t.from_acct === 'Collection' && t.at >= D.CASH_FROM)) D.deleteTransfer(t.id);
    const t0 = D.moneyTrail(wd), near = (a: number, b: number, m: string) => assert.ok(Math.abs(a - b) < 0.01, `${m}: ${a} is not ${b}`);
    near(t0.gap, t0.total.paid - t0.total.bank - t0.held, 'the sum holds');
    const boi0 = D.bankBalancesAsOf(wd).find((x) => x.bank === 'BOI')!.amount;
    D.setEditor('Shyam prasad'); D.addPayment(cs.id, 1000, 'UPI', '', 'amul', 'Owner Z'); D.setEditor('');
    near(D.moneyTrail(wd).gap, t0.gap, 'UPI to a person is with that person, not a gap'); near(row('Owner Z').closing, 1000, 'the person holds it'); near(row('Owner Z').upi, 1000, 'as UPI');
    near(D.bankBalancesAsOf(wd).find((x) => x.bank === 'BOI')!.amount, boi0, 'not in BOI yet');
    D.addCashMove('transfer', 'Owner Z', 'BOI', 700, '');
    near(row('Owner Z').closing, 300, 'sent on, 300 left'); near(D.moneyTrail(wd).gap, t0.gap, 'still no gap');
    D.addPayment(cs.id, 444, 'UPI', '', 'amul', 'BOI');
    { const t = D.moneyTrail(wd); near(t.gap, t0.gap + 444, 'UPI to BOI with no bank entry is the gap'); assert.ok(t.missing.some((p) => p.amount === 444 && p.shop === 'Cash Shop')); assert.ok(t.ways.some((w) => w.label === 'UPI to Owner Z'));
      const ps = D.trailPays(wd); assert.ok(ps.some((p) => p.way === 'UPI to BOI' && p.amount === 444 && p.shop === 'Cash Shop'), 'the shop behind the line'); // 1.46.42
      for (const w of t.ways) near(ps.filter((p) => p.way === w.label).reduce((a, p) => a + p.amount, 0), w.total, `the shops of ${w.label} add up to its line`); }
    D.addTransfer(444, 'BOI', '', D.stamp(), 'BOI', 'deposit', D.SHOPS_UPI);
    { const t = D.moneyTrail(wd); near(t.gap, t0.gap, 'found in the bank'); assert.ok(!t.missing.some((p) => p.amount === 444)); near(t.held, t0.held + 300, 'and off nobody'); assert.ok(!t.everyone.includes(D.SHOPS_UPI)); }
    D.addTransfer(300, 'BOI', '', D.stamp(), 'BOI', 'deposit');
    { // 1.46.42 PhonePe Business: one bank credit for several shops' UPI to BOI
      const boi = D.paymentsOn(wd).filter((p) => p.upi_to === 'BOI').map((p) => p.id), left = () => D.moneyTrail(wd).missing.filter((p) => [511, 522].includes(p.amount)).length, old = D.allTransfers().map((x: any) => x.id);
      D.addPayment(cs.id, 511, 'UPI', '', 'amul', 'BOI'); D.addPayment(cs.id, 522, 'UPI', '', 'amul', 'BOI'); assert.equal(left(), 2, 'not in the bank yet');
      D.addTransfer(1000, 'BOI', '', D.stamp(), 'BOI', 'deposit', D.SHOPS_UPI); assert.equal(left(), 2); assert.equal(D.moneyTrail(wd).loose, 1000, 'a total that does not agree is said, not guessed');
      const drop = () => { for (const x of D.allTransfers()) if (!old.includes(x.id)) D.deleteTransfer(x.id); };
      D.setRole('admin', 1); drop(); D.addTransfer(1033, 'BOI', '', D.stamp(), 'BOI', 'deposit', D.SHOPS_UPI); assert.equal(left(), 0, 'one total covers both shops');
      drop(); D.addTransfer(1033, 'BOI', '', D.stamp(), 'BOI', 'deposit'); assert.equal(left(), 0); assert.equal(D.moneyTrail(wd).unnamed.find((x) => x.amount === 1033)?.maybe, D.SHOPS_UPI, 'still asks who sent it, with the likely answer');
      drop(); for (const p of D.paymentsOn(wd)) if (p.upi_to === 'BOI' && !boi.includes(p.id)) D.deletePayment(p.id); D.setRole('ops', 9);
    }
    { // 1.46.42 GCMMF paid from a person's own account: off that person, to GCMMF, no bank moves, still no gap
      const z = () => row('Owner Z')?.closing ?? 0, z0 = z(), g0 = D.moneyTrail(wd).gap, b0 = D.bankBalancesAsOf(wd).find((x) => x.bank === 'BOI')!.amount, s0 = D.sentToGcmmf(wd);
      D.addCashMove('gcmmf', 'Owner Z', '', 120, ''); near(z(), z0 - 120, 'off the person'); near(D.moneyTrail(wd).gap, g0, 'no gap'); near(D.moneyTrail(wd).direct.today, 120, 'said on its own line');
      near(D.bankBalancesAsOf(wd).find((x) => x.bank === 'BOI')!.amount, b0, 'BOI does not move'); near(D.sentToGcmmf(wd), s0 + 120, 'GCMMF got it');
      assert.throws(() => D.addCashMove('gcmmf', 'BOI', '', 5), /whose account/); D.setRole('delivery', 91); assert.throws(() => D.addCashMove('gcmmf', 'Owner Z', '', 5)); D.setRole('ops', 9);
      D.deleteTransfer(D.allTransfers().find((t) => t.from_acct === 'Owner Z' && t.to_acct === 'GCMMF')!.id); near(z(), z0, 'deleted: back');
    }
    { // 1.46.60 BOI sends money to a person (NetBanking down), who pays GCMMF: two steps, no gap, nothing counted twice
      const z = () => row('Owner Z')?.closing ?? 0, boi = () => D.bankBalancesAsOf(wd).find((x) => x.bank === 'BOI')!.amount, bk = () => D.balanceBook(wd).find((x) => x.acct === 'BOI')!.expected;
      // the bank figure typed the evening before, so today's entries move it
      const kept = D.syncSql.all("SELECT * FROM days WHERE k LIKE 'banks %'") as any[]; D.syncSql.run("DELETE FROM days WHERE k LIKE 'banks %'");
      D.syncSql.run('INSERT INTO days(k, closed_at, by_name, summary) VALUES (?,?,?,?)', `banks ${D.dayKey(wd - 864e5)}`, 1, 'x', '{"BOI":9000}');
      const z0 = z(), g0 = D.moneyTrail(wd).gap, b0 = boi(), k0 = bk(), s0 = D.sentToGcmmf(wd), d0 = D.bankDay(wd), all0 = D.cashLedger(wd).total;
      D.addBankToPerson('BOI', 'Owner Z', 550, 'made up'); near(z(), z0 + 550, 'with the person'); near(boi(), b0 - 550, 'off BOI'); if (k0 != null) near(bk()!, k0 - 550, 'off the expected BOI balance');
      near(D.moneyTrail(wd).gap, g0, 'no gap'); near(D.moneyTrail(wd).back.today, 550); near(D.sentToGcmmf(wd), s0, 'GCMMF not paid yet'); near(D.bankDay(wd).sent, d0.sent, 'not sent on yet'); near(D.bankDay(wd).toPeople, d0.toPeople + 550);
      near(D.cashLedger(wd).total, all0 + 550); assert.ok(!D.cashPeople().includes('BOI'), 'the bank is not a person');
      D.addCashMove('gcmmf', 'Owner Z', '', 565, ''); near(z(), z0 - 15, 'paid 15 more than BOI sent'); near(boi(), b0 - 550, 'BOI only once'); near(D.sentToGcmmf(wd), s0 + 565); near(D.moneyTrail(wd).gap, g0, 'still no gap'); near(D.bankDay(wd).sent, d0.sent + 565, 'counted once');
      for (const [b, p, a] of [['BOI', 'GCMMF', 5], ['BOI', 'BOI', 5], ['BOI', '', 5], ['Owner Z', 'Cash rider', 5], ['BOI', 'Owner Z', 0]] as const) assert.throws(() => D.addBankToPerson(b, p, a));
      for (const r of ['delivery', 'stock'] as const) { D.setRole(r, 91); assert.throws(() => D.addBankToPerson('BOI', 'Owner Z', 5)); } D.setRole('ops', 9);
      for (const t of D.allTransfers().filter((t) => t.kind === 'person' || (t.from_acct === 'Owner Z' && t.to_acct === 'GCMMF'))) D.deleteTransfer(t.id); near(z(), z0); near(boi(), b0, 'deleted: back');
      D.syncSql.run("DELETE FROM days WHERE k LIKE 'banks %'"); for (const r of kept) D.syncSql.run('INSERT INTO days(k, closed_at, by_name, summary) VALUES (?,?,?,?)', r.k, r.closed_at, r.by_name, r.summary);
    }
    const dep = D.moneyTrail(wd).unnamed.find((x) => x.amount === 300)!; assert.ok(dep, 'a bank entry with no sender is listed');
    D.setDepositFrom(dep.id, 'Owner Z'); near(row('Owner Z').closing, 0, 'named: it comes off that person'); near(D.moneyTrail(wd).gap, t0.gap, 'nothing lost');
    assert.ok(!D.moneyTrail(wd).unnamed.some((x) => x.id === dep.id));
    D.setRole('delivery', 91); assert.throws(() => D.setDepositFrom(dep.id, 'Cash rider')); D.setRole('ops', 9);
    for (const t of D.allTransfers().filter((t) => t.from_acct === 'Owner Z' || t.from_acct === D.SHOPS_UPI)) D.deleteTransfer(t.id);
    for (const p of D.paymentsOf(cs.id).filter((p) => p.upi_to)) D.deletePayment(p.id);
    near(D.moneyTrail(wd).gap, t0.gap, 'back to the start');
  }
}
// 1.43.2 live balances: with no per-bank figure yet, the typed bank total is BOI's and deposits move it; GCMMF = typed + paid - bills
{
  D.setRole('admin', 1);
  const d0 = D.workDay() - 3 * 86400000, d1 = d0 + 86400000;
  assert.ok(!D.bankBalancesAsOf(d1).some((x) => x.k && !x.fromTotal), 'no per-bank figure typed yet');
  D.setWorkDay(d0); D.saveGcmmf(d0, { bank: 10000, balance: 5000 });
  D.setWorkDay(d1);
  const before = D.bankBalancesAsOf(d1).find((x) => x.bank === 'BOI')!;
  assert.equal(before.k, D.dayKey(d0)); assert.ok(before.fromTotal);
  D.addTransfer(2500, 'BOI', 'cash in', d1 + 10 * 3600e3, 'Collection', 'deposit');
  D.addTransfer(1200, 'GCMMF', 'next bill', d1 + 11 * 3600e3, 'BOI', 'out');
  const boi = D.bankBalancesAsOf(d1).find((x) => x.bank === 'BOI')!;
  assert.equal(Math.round((boi.amount - before.amount) * 100) / 100, 2500 - 1200, 'a deposit adds, a payment out takes off');
  const g = D.gcmmfBalanceLive(d1)!, billed = D.gcmmfBilledOn(d1); // the next morning's bill, made and paid the evening before (client 9-Dec)
  assert.equal(g.typed, 5000); assert.ok(g.paid >= 1200);
  assert.equal(g.balance, Math.round((5000 + g.paid - billed) * 100) / 100, 'GCMMF: typed + paid - bills');
  // the next morning's bill (scanned the next day) is made and paid the evening before: it comes off that evening's GCMMF balance
  { const b0 = D.gcmmfBalanceLive(d1)!.billed; D.setWorkDay(d1 + 86400000);
    D.receiveBill({ bill_no: 'NEXTMORN', supplier: 'GCMMF', bill_date: '', total: 777 }, []);
    assert.equal(Math.round((D.gcmmfBalanceLive(d1)!.billed - b0) * 100) / 100, 777, "tomorrow's bill is debited this evening");
    assert.equal(D.purchasesOn(d1 + 86400000).some((p) => p.bill_no === 'NEXTMORN'), true); D.setWorkDay(d1); }
  // an expense paid from a bank (Bank -> out: Expense, or Expenses paid from BOI / Central Bank) comes off that bank, and shows as money out
  const cb0 = D.bankBalancesAsOf(d1).find((x) => x.bank === 'Central Bank')!.amount, boi0 = D.bankBalancesAsOf(d1).find((x) => x.bank === 'BOI')!.amount, x0 = D.bankDay(d1).expOut;
  D.addExpense(d1, 'Diesel', 400, 'from bank', 'Central Bank');
  assert.equal(D.expensesOn(d1).find((x) => x.note === 'from bank')!.paid_from, 'Central Bank');
  assert.equal(Math.round((cb0 - D.bankBalancesAsOf(d1).find((x) => x.bank === 'Central Bank')!.amount) * 100) / 100, 400, 'bank expense off Central Bank');
  assert.equal(D.bankBalancesAsOf(d1).find((x) => x.bank === 'BOI')!.amount, boi0, 'not BOI');
  assert.equal(D.bankDay(d1).expOut - x0, 400, 'listed with money out of the banks');
  assert.equal(D.dayTally(d1).money.expBank >= 400, true, 'a bank expense in the day tally');
  D.setWorkDay(Date.now()); D.setRole('ops', 9);
}
// 1.42.2 each bank's balance: typed per bank at Close the day, total kept in the GCMMF entry, deposits / transfers move the right bank
{
  D.setRole('admin', 1); // earlier days are frozen for ops
  const day0 = D.workDay() - 2 * 86400000, day1 = day0 + 86400000;
  D.setWorkDay(day0); D.saveBankBalances(day0, { BOI: 50000, 'Central Bank': 20000 });
  assert.equal(D.gcmmfRow(day0)!.bank, 70000, 'the total is the sum of the banks');
  D.setWorkDay(day1);
  D.addTransfer(3000, 'Central Bank', 'cash in', day1 + 10 * 3600e3, 'BOI', 'deposit');
  D.addTransfer(10000, 'GCMMF', 'bill', day1 + 11 * 3600e3, 'BOI', 'out');
  const b1 = new Map(D.bankBalancesAsOf(day1).map((x) => [x.bank, x]));
  assert.equal(b1.get('Central Bank')!.amount, 23000, 'a deposit goes into its bank');
  assert.equal(b1.get('BOI')!.typed, 50000); assert.ok(b1.get('BOI')!.amount < 50000 + D.paymentsOn(day1).reduce((a, p) => a + p.amount, 0) - 9999, 'a transfer out leaves BOI');
  D.saveBankBalances(day1, { BOI: 41000 }); // Central Bank left empty: its last figure is kept in the total
  assert.equal(D.gcmmfRow(day1)!.bank, 41000 + 20000, 'an empty bank keeps its last typed figure');
  assert.equal(D.bankBalancesAsOf(day1).find((x) => x.bank === 'BOI')!.amount, 41000);
  D.setRole('delivery', 91); assert.throws(() => D.saveBankBalances(day1, { BOI: 1 }), /cannot do this/);
  D.setRole('admin', 1); D.setWorkDay(Date.now()); D.setRole('ops', 9);
}
// 1.43.0 Badam milk (from Uttamam): own bills, own dues, own payments, UPI into Central Bank, never on the GCMMF indent
{
  D.setRole('admin', 1); D.setWorkDay(Date.now());
  const wd = D.workDay();
  const bid = D.saveProduct({ name: 'Badam milk 200ml', code: 'BM2', unit: 'btl', category: 'Badam milk', price: 20, mrp: 25, stock: 0, low_at: 5, cost: 15 }, 100);
  assert.equal(D.products().find((x) => x.id === bid)!.stock, 100, 'stock received from Uttamam');
  assert.ok(D.hasBadam());
  assert.ok(!D.activeProducts().some((x) => x.id === bid), 'discontinued Badam milk is hidden from new sales');
  assert.ok(D.activeProducts().some((x) => x.id === p1), 'ordinary milk remains available');
  assert.ok(!D.indentProducts(wd).some((x) => x.id === bid), 'Badam milk is not on the GCMMF indent');
  D.saveRetailer({ name: 'Badam Shop', phone: '9000000077', area: 'Z', code: 'BS', opening_due: 100, credit_limit: 0, route: 'North', route_days: 127, route_seq: 9 });
  const sh = D.retailers().find((x) => x.name === 'Badam Shop')!;
  const T = D.products().find((x) => x.category === 'Milk')!, B = D.products().find((x) => x.id === bid)!;
  const first = D.placeOrder(sh.id, [{ product: T, qty: 2 }, { product: B, qty: 5 }], '', { given: 1, taken: 0 });
  const os = D.ordersOf(sh.id);
  assert.equal(os.length, 2, 'one bill per line');
  assert.equal(os.find((o) => o.line === 'badam')!.total, 100);
  assert.equal(D.cratesOfOrder(first).given, 1, 'crates go with the first bill');
  const due = D.retailer(sh.id)!.due;
  D.addPayment(sh.id, 60, 'UPI', '', 'badam');
  const ls = new Map(D.duesByLine(sh.id, D.retailer(sh.id)!.due).map((x) => [x.line, x.due]));
  assert.equal(ls.get('badam'), 40, 'Badam milk due'); assert.equal(ls.get('amul'), Math.round((due - 100) * 100) / 100, 'Amul due keeps the opening due');
  const col = D.collectedByLine(wd).find((x) => x.line === 'badam')!;
  assert.ok(col.upi >= 60 && col.bank === 'Central Bank');
  // 1.43.2: a UPI payment alone does not move a bank (it reaches the bank as a "Collection -> bank" entry, cash or UPI); the deposit does
  const before = new Map(D.bankBalancesAsOf(wd).map((x) => [x.bank, x.amount]));
  D.addPayment(sh.id, 10, 'UPI', '', 'badam');
  const mid = new Map(D.bankBalancesAsOf(wd).map((x) => [x.bank, x.amount]));
  assert.equal(mid.get('Central Bank'), before.get('Central Bank'), 'UPI is not counted until deposited'); assert.equal(mid.get('BOI'), before.get('BOI'));
  // a Collections deposit that is partly UPI: the UPI part takes nobody's cash
  const cash0 = D.cashLedger(wd).total, upiToday = D.paymentsOn(wd).filter((p: any) => !/cash/i.test(p.mode)).reduce((a: number, p: any) => a + p.amount, 0);
  D.addTransfer(upiToday, 'Central Bank', 'UPI of the day', D.stamp(), 'Collection', 'deposit');
  assert.equal(Math.round((D.cashLedger(wd).total - cash0) * 100) / 100, 0, 'a deposit covering only the UPI leaves the cash with people');
  const after = new Map(D.bankBalancesAsOf(wd).map((x) => [x.bank, x.amount]));
  if (D.bankBalancesAsOf(wd).find((x) => x.bank === 'Central Bank')!.k) assert.equal(Math.round((after.get('Central Bank')! - before.get('Central Bank')!) * 100) / 100, Math.round(upiToday * 100) / 100, 'the deposit moves Central Bank');
  assert.equal(after.get('BOI'), before.get('BOI'), 'not BOI');
  // Older Badam orders may still be in the database, but do not carry into billing.
  D.setRequest(sh.id, wd, [{ product: T, qty: 2 }, { product: B, qty: 8 }]);
  assert.ok(!D.dayOrderOf(sh.id, wd).some((l) => l.product_id === bid));
  assert.ok(!D.dayRequests(wd + 864e5).find((x) => x.id === sh.id)?.lines.some((l) => l.product_id === bid));
  assert.equal(D.ordersOf(sh.id).find((o) => o.line === 'badam')!.total, 100, 'existing Badam bill is unchanged');
  assert.ok(!D.billMismatches(wd).some((x) => x.rid === sh.id), 'retired products do not show false bill mismatches');
  // stock point sale of both: two counter bills, the money split by bill
  const pt = D.stockPointBuyers().shops[0] ?? sh;
  const sp = D.stockPointSale(pt.id, [{ product: T, qty: 1 }, { product: B, qty: 1 }], { mode: 'Cash', amount: 1000 });
  assert.ok(sp.id);
  // 1.43.8: the Badam milk dashboard (bottles, sales, profit, collected, dues, stock, owed to Uttamam)
  const bd0 = D.badamDash(wd);
  assert.equal(bd0.products, 1); assert.equal(bd0.today.received, 100); assert.equal(bd0.today.receivedValue, 1500, '100 bottles at ₹15');
  assert.equal(bd0.today.bottles, 6, '5 to the shop + 1 at the counter');
  assert.equal(bd0.today.cost, 90); assert.equal(bd0.today.profit, Math.round((bd0.today.sales - 90) * 100) / 100);
  assert.ok(bd0.today.sales  >= 100 + 20 - 0.01, 'the shop bill 100 + the counter bottle');
  assert.ok(bd0.today.upi >= 70, 'Badam UPI'); assert.equal(bd0.owedUttamam, 1500, 'nothing paid to Uttamam yet');
  assert.equal(bd0.shops.find((x) => x.id === sh.id)?.due, 30, 'the shop: 100 − 70 paid');
  assert.equal(bd0.bottlesOnHand, 94, '100 − 6');
  const g0 = D.sentToGcmmf(wd);
  D.addTransfer(1000, 'Uttamam', 'Badam milk', D.stamp(), 'Central Bank');
  const bd1 = D.badamDash(wd);
  assert.equal(bd1.today.paidUttamam, 1000); assert.equal(bd1.owedUttamam, 500);
  assert.equal(D.sentToGcmmf(wd), g0, 'paying Uttamam is not a GCMMF payment');
  assert.equal(bd1.total.sales, bd1.today.sales, 'started today: since-start = today');
  // who may see it: none chosen = admins; then only the chosen logins
  D.setRole('admin', 1); assert.ok(D.canSeeBadam()); D.setRole('ops', 4); assert.ok(!D.canSeeBadam(), 'ops: not until chosen');
  D.setRole('admin', 1); D.setBadamViewers([{ id: 1, name: 'Owner' }, { id: 4, name: 'Prasad' }, { id: 9, name: 'Raghu' }]);
  D.setRole('ops', 4); assert.ok(D.canSeeBadam(), 'chosen ops login'); D.setRole('ops', 8); assert.ok(!D.canSeeBadam(), 'another ops login');
  assert.throws(() => D.setBadamViewers([]), /login|admin/i);
  D.setRole('admin', 2); assert.ok(!D.canSeeBadam(), 'an admin not on the list'); D.setRole('admin', 1);
  D.setRole('ops', 9);
}
// 1.42.0 Checks (checker login): every line, read only, never throws; the checker can look at another date and cannot write
{
  D.setRole('checker', 77);
  const wd = D.workDay(), list = D.checks(wd);
  assert.ok(list.length >= 13, 'every check line');
  for (const c of list) { assert.ok(c.title && typeof c.value === 'string' && c.go, c.title); assert.ok(c.ok === true || c.ok === false || c.ok === null); }
  assert.ok(list.some((c) => c.title === 'Payments marked Cash or UPI'));
  assert.ok(D.checks(wd - 86400000).length >= 13, 'an earlier date');
  D.setWorkDay(wd - 86400000); assert.ok(D.workDay() < wd, "checker picks an earlier date"); D.setWorkDay(Date.now());
  assert.throws(() => D.setPaymentMode(1, 'Cash'), /cannot do this/);
  D.setRole('ops', 9);
}
// 1.43.4 (client 9-Dec-2026: "count both paneer as one"): paneer 200 g in cartons of 15 and 45 is one line on the shelf count
{
  D.setRole('admin', 1); D.setWorkDay(Date.now());
  const a = D.saveProduct({ name: 'Amul Fresh Paneer 15x200 gm Carton TEST', code: 'PANT15', unit: '200 g', category: 'Paneer', price: 94.2, mrp: 110, stock: 10, low_at: 0 });
  const b = D.saveProduct({ name: 'Amul Fresh Paneer Block 45x200 Gm Carton TEST', code: 'PANT45', unit: '200 g', category: 'Paneer', price: 94.2, mrp: 110, stock: 20, low_at: 0 });
  D.syncSql.run('UPDATE products SET cost = 88.44 WHERE id IN (?, ?)', a, b);
  const L = await import('../src/logic');
  const grp = () => D.products().filter((x) => L.countKey(x.name) === 'paneer 200 g');
  const tot = () => Math.round(grp().reduce((t, x) => t + x.stock, 0) * 1000) / 1000;
  assert.ok(grp().some((x) => x.id === a) && grp().some((x) => x.id === b), 'both cartons in one count group');
  const before = tot();
  // all typed under one carton: the total on the shelf; the difference lands on one line, the other cartons keep their stock (up to the total)
  D.saveShelfCount([{ id: b, qty: before - 3 }]);
  assert.equal(tot(), before - 3, 'the cartons together = the count');
  const items = D.dayTally(D.workDay()).pl.stockItems.filter((x) => /cartons/.test(x.name));
  assert.equal(items.length, 1, 'one paneer line in the day tally');
  assert.equal(items[0].diff, -3, '3 short in all');
  // typed against both: the total counts
  D.saveShelfCount([{ id: a, qty: 5 }, { id: b, qty: 22 }]);
  assert.equal(tot(), 27, 'typed on both: the total');
  D.setRole('ops', 9);
}
{ // 1.43.6 (client 10-Dec-2026): adjustments (own money put in) per person on the Dashboard
  D.setRole('admin'); D.setEditor('Srinivasa varma');
  const day = D.workDay(), before = D.adjustments(day);
  D.addTopup(day, 15000, '', 'adjusted');
  D.addTopup(day, 2500, 'Bhaskara raju', '');
  D.addTopup(day - 86400e3, 100, 'Old', '');
  const a = D.adjustments(day);
  assert.equal(a.count, before.count + 3);
  assert.equal(a.people.find((p) => p.name === 'Srinivasa varma')?.total, 15000 + (before.people.find((p) => p.name === 'Srinivasa varma')?.total ?? 0), 'blank name = who entered it');
  assert.equal(a.people.find((p) => p.name === 'Bhaskara raju')?.total, 2500 + (before.people.find((p) => p.name === 'Bhaskara raju')?.total ?? 0));
  assert.equal(a.onDay, before.onDay + 17500, 'the day: only that day');
  assert.equal(a.recent[0].at >= a.recent[1].at, true, 'latest first');
  const old = D.topups().find((t) => t.partner === 'Old')!;
  D.setTopupPartner(old.id, 'Bhaskara raju');
  assert.equal(D.adjustments(day).people.find((p) => p.name === 'Bhaskara raju')?.count, 2 + (before.people.find((p) => p.name === 'Bhaskara raju')?.count ?? 0), 'named later');
  D.setRole('ops', 9); assert.throws(() => D.setTopupPartner(old.id, 'x'), /login|admin/i);
}
{ // 1.43.7: tonight's GCMMF bill on the Dashboard: estimate from the next day's indent until the bill is uploaded
  D.setRole('admin');
  const day = D.workDay(), next = day + 86400e3, p = D.products().find((x) => (x.cost ?? 0) > 0)!;
  const before = D.billTonight(day);
  D.saveIndent(next, [{ id: p.id, qty: 10 }]);
  const b = D.billTonight(day);
  assert.equal(b.indented, true); assert.equal(b.supply, D.dayKey(next));
  assert.equal(b.orders, 0, 'an indent is saved: it is used, not the orders');
  if (!b.bills) assert.deepEqual(b.lines.map((l) => [l.id, l.qty]), [[p.id, 10]], 'pressing the tile shows the indent lines');
  { // 1.46.46: collection against the bill; an uploaded bill is not taken off twice
    const c = D.billCover(day), im = D.indentMoney(next), r2 = (n: number) => Math.round(n * 100) / 100;
    assert.equal(c.diff, r2(D.dashMoney(day).collected - c.bill), 'short / excess = collected less the bill');
    assert.equal(c.bill, r2(b.goods + b.crates * D.crateRate()), 'crates × deposit are in the bill');
    if (im.have != null && b.last == null) assert.equal(c.left, r2(im.have - (b.bills ? b.deposit : c.bill)));
    { // 1.46.48: money left with GCMMF worked out from the last typed balance, payments, bills and the crates printed on them
      const yk = D.dayKey(day - 86400e3), g0 = D.syncSql.all('SELECT * FROM gcmmf WHERE k IN (?, ?)', yk, D.dayKey(day)) as any[];
      D.syncSql.run('DELETE FROM gcmmf WHERE k = ?', D.dayKey(day));
      const put = (bal: number) => D.syncSql.run('INSERT OR REPLACE INTO gcmmf(k, balance, crates_sent, crate_closing, updated_at, by_name, cash, bank, expenses, exp_note) VALUES (?,?,NULL,200,1,?,NULL,NULL,NULL,?)', yk, bal, 'x', '');
      put(1000.5); let t = D.billTonight(day); assert.equal(t.last, 1000.5); assert.equal(t.missing, 0);
      assert.equal(t.pay, r2(t.total - t.credit - 1000.5 - t.paid)); assert.equal(D.billCover(day).gcmmf, r2(1000.5 + t.paid + t.credit));
      if (!t.bills) { // the bill comes: 20 crates sent, 190 held: 30 empties were credited since 200
        D.syncSql.run("INSERT INTO purchases(id, bill_no, supplier, bill_date, total, units, created_at, crates_sent, crate_closing) VALUES (991199, '1166000001', 'GCMMF (Amul)', ?, 5000, 10, ?, 20, 190)", D.dayKey(day), next); D.notifyChanged();
        t = D.billTonight(day); assert.deepEqual([t.exact, t.empties, t.pay], [true, 30, r2(5000 + 3000 - 4500 - 1000.5 - t.paid)]);
        assert.equal(D.gcmmfLeft(day)!.left, r2(-t.pay!), 'after the bill: what is left is the balance the next evening starts from');
        D.syncSql.run('DELETE FROM purchases WHERE id = 991199'); D.notifyChanged();
      }
      put(-900); t = D.billTonight(day); assert.deepEqual([t.pay, t.missing], [null, 900], 'below zero: payments are not entered');
      D.syncSql.run('DELETE FROM gcmmf WHERE k = ?', yk);
      for (const r of g0) D.syncSql.run(`INSERT INTO gcmmf(${Object.keys(r).join(',')}) VALUES (${Object.keys(r).map(() => '?').join(',')})`, ...Object.values(r) as any[]);
    }
    const sid = D.retailers()[0].id; D.addPayment(sid, 70, 'Cash', 'cover check');
    assert.equal(D.billCover(day).diff, r2(c.diff + 70), 'a payment closes the shortage');
    D.syncSql.run("DELETE FROM payments WHERE note = 'cover check'");
  }
  if (!before.bills) assert.equal(b.estimate, Math.round(10 * p.cost! * 100) / 100, 'indent × landing price');
  assert.equal(b.amount, D.gcmmfBilledOn(day), 'uploaded bills = what the GCMMF balance counts');
  if (!b.bills) { // 1.46.49: the balance step by step; only one of the two bills in; typed against worked out
    const keep = ['gcmmf', 'purchases', 'stock_moves', 'transfers'].map((t) => [t, D.syncSql.all(`SELECT * FROM ${t}`)] as const), r2 = (n: number) => Math.round(n * 100) / 100, D1 = 864e5;
    D.syncSql.run('DELETE FROM purchases'); D.syncSql.run('DELETE FROM gcmmf'); D.syncSql.run("DELETE FROM transfers WHERE to_acct = 'GCMMF'");
    const mk = (name: string) => D.saveProduct({ name, code: '', unit: '500 ml', category: 'Milk', price: 30, mrp: 32, stock: 0, low_at: 0, cost: 27 }), milk = mk('Tile Gold 500 ml Pouch'), curd = mk('Tile Masti Dahi Pouch');
    let n = 992000; const bill = (at: number, kind: 'milk' | 'curd', total: number, sent: number, closing: number) => { n++; const t = at + 6 * 36e5 + n - 992000;
      D.syncSql.run("INSERT INTO purchases(id, bill_no, supplier, bill_date, total, units, created_at, crates_sent, crate_closing) VALUES (?, ?, 'GCMMF (Amul)', '', ?, 10, ?, ?, ?)", n, `${kind === 'milk' ? 1166 : 1167}${n}`, total, t, sent, closing);
      D.syncSql.run("INSERT INTO stock_moves(id, product_id, qty, kind, reason, created_at) VALUES (?, ?, 10, 'recv', '', ?)", n, kind === 'milk' ? milk : curd, t); };
    for (let i = 3; i >= 0; i--) { bill(day - i * D1, 'milk', 8000, 100, 300); bill(day - i * D1, 'curd', 2000, 30, 300); }
    const typed = (d: number, v: number) => { D.syncSql.run('INSERT OR REPLACE INTO gcmmf(k, balance, updated_at, by_name, exp_note) VALUES (?, ?, 1, ?, ?)', D.dayKey(d), v, 'x', ''); D.notifyChanged(); };
    typed(day - D1, 4000); D.syncSql.run("INSERT INTO transfers(id, at, amount, to_acct, note, by_name, from_acct, kind) VALUES (992900, ?, 9000, 'GCMMF', '', 'x', 'BOI', 'out')", day + 36e5); D.notifyChanged();
    let g = D.gcmmfDay(day); assert.deepEqual([g.opening, g.paid, g.bills, g.closing, g.late], [4000, 9000, 0, null, []], 'evening: the opening and what is paid, no balance after a bill that is not in');
    assert.equal(g.expected, r2(-D.billTonight(day).pay!), 'and what is expected to be left');
    bill(next, 'milk', 8000, 100, 310); D.notifyChanged(); g = D.gcmmfDay(day);
    assert.deepEqual([g.toCome, g.closing, D.billTonight(day).pay], [['curd'], null, null], 'only the milk bill: no balance and no amount to pay yet');
    bill(next, 'curd', 2000, 30, 310); D.notifyChanged(); g = D.gcmmfDay(day);
    assert.deepEqual([g.toCome, g.crates, g.closing], [[], -1500, 1500], '4,000 + 9,000 − 10,000 − 10 crates more × 150');
    assert.equal(g.closing, D.gcmmfLeft(day)!.left, 'the same as the next opening');
    assert.deepEqual([g.when.paid, D.dayKey(g.when.bill!), g.when.typed], [day + 36e5, D.dayKey(next), null], 'when each figure is from'); assert.ok(D.lastMoneyAt('BOI', day)! >= day + 36e5);
    assert.equal(D.gcmmfTypedGap(day, 1500.4), null); assert.deepEqual([D.gcmmfTypedGap(day, 2100)!.diff, /4 crates/.test(D.gcmmfTypedGap(day, 2100)!.why)], [600, true]);
    typed(day, 3500); g = D.gcmmfDay(day); assert.deepEqual([g.typed, g.closing, g.diff, /same as bill/.test(g.why)], [3500, 1500, 2000, true], 'typed and worked out both stay visible');
    D.syncSql.run('DELETE FROM gcmmf WHERE k IN (?, ?)', D.dayKey(day), D.dayKey(day - D1)); typed(day - 3 * D1, 50000);
    D.syncSql.run("DELETE FROM purchases WHERE total = 2000 AND created_at >= ? AND created_at < ?", day, day + D1); D.notifyChanged();
    g = D.gcmmfDay(day); assert.deepEqual([g.late, g.closing], [['curd'], null], "last night's curd bill is not added: the opening is not final");
    D.deleteProduct?.(milk); D.deleteProduct?.(curd);
    for (const [t, rows] of keep) { D.syncSql.run(`DELETE FROM ${t}`); for (const r of rows as any[]) D.syncSql.run(`INSERT INTO ${t}(${Object.keys(r).join(',')}) VALUES (${Object.keys(r).map(() => '?').join(',')})`, ...Object.values(r) as any[]); }
    D.notifyChanged();
  }
  const m = D.dayTally(day).money;
  assert.equal(m.billPending, !b.bills, 'indent for tomorrow and no bill yet: the GCMMF check waits');
  if (!b.bills) assert.equal(m.diff.gcmmf, null, 'no −bill counted as money short');
  D.setRole('ops', 9);
}
{ // 1.43.9: load riders in one step; live list till the rider leaves, one button, then only the difference
  D.setRole('admin', 9); D.setWorkDay(Date.now());
  const day = D.workDay();
  const lp = D.saveProduct({ name: 'Leave test milk', code: 'LV01', unit: '500 ml', category: 'Milk', price: 30, mrp: 32, stock: 100, low_at: 0, cost: 27 });
  const Lp = D.products().find((p) => p.id === lp)!;
  for (const [name, seq] of [['Leave A', 1], ['Leave B', 2]] as const) D.saveRetailer({ name, phone: '', area: '', code: name, opening_due: 0, credit_limit: 0, route: 'Leave Auto', route_days: 127, route_seq: seq });
  const la = D.retailers().find((r) => r.name === 'Leave A')!, lb = D.retailers().find((r) => r.name === 'Leave B')!;
  D.setRouteRider('Leave Auto', { id: 8501, name: 'Leave rider' });
  D.setRole('ops', 9);
  D.setRequest(la.id, day, [{ product: Lp, qty: 4 }]); D.setRequest(lb.id, day, [{ product: Lp, qty: 6 }]);
  const card = () => D.riderBoard(day).find((x) => x.uid === 8501)!;
  let c = card();
  assert.ok(!c.left); assert.equal(c.packets, 10, 'live from the orders'); assert.equal(c.toBill, 2);
  D.setRequest(la.id, day, [{ product: Lp, qty: 5 }]); assert.equal(card().packets, 11, 'an order changed before leaving: the list follows, no bills');
  assert.ok(!D.orderedOn(day).has(la.id), 'no bill before leaving');
  const ex = [{ key: `p${lp}`, product_id: lp, name: Lp.name, unit: Lp.unit, per_crate: Lp.per_crate, qty: 2 }];
  const r = D.riderLeaving(day, 8501, 'Leave rider', ex);
  assert.equal(r.made, 2); assert.equal(r.packets, 13, '11 billed + 2 extra');
  c = card(); assert.ok(c.left); assert.equal(c.changes.length, 0); assert.equal(c.extraPackets, 2); assert.equal(c.confirmed, null, 'the rider confirms next');
  assert.ok(D.orderedOn(day).has(la.id) && D.orderedOn(day).has(lb.id), 'bills made');
  assert.ok((D as any).dispatchOrders(day, 8501).length >= 2, 'bills on the rider');
  // changed after leaving: bills follow by themselves; only a shortfall needs ops
  D.setRequest(la.id, day, [{ product: Lp, qty: 8 }]);
  c = card(); assert.equal(c.changes.length, 1); assert.equal(c.changes[0].diff, 1, '+3 ordered, 2 extra on the van: short 1');
  D.riderLeaving(day, 8501, 'Leave rider', c.extra);
  c = card(); assert.equal(c.changes.length, 0, 'shortfall sent'); assert.equal(D.loadGiven(day, 8501)!.lines.find((l) => l.key === `p${lp}`)!.qty, 14, '13 + 1 sent');
  // an order made smaller: no take-back, more extra on the van
  D.setRequest(la.id, day, [{ product: Lp, qty: 3 }]);
  c = card(); assert.equal(c.changes.length, 0, 'smaller order: nothing for ops'); assert.equal(c.onVanExtra.find((e) => e.key === `p${lp}`)?.qty, 5, '14 on the van − 9 billed');
  // a new order for a shop already billed: its bill follows (enough extra on the van)
  D.setRequest(lb.id, day, [{ product: Lp, qty: 1 }], 2);
  c = card(); assert.equal(c.changes.length, 0, 'covered by the extra'); assert.equal(c.onVanExtra[0]?.qty, 4);
  D.setRequest(lb.id, day, [{ product: Lp, qty: 0 }], 2, true);
  // a shop with no bill orders after the rider left: billed at once, on the rider
  D.saveRetailer({ name: 'Leave C', phone: '', area: '', code: 'Leave C', opening_due: 0, credit_limit: 0, route: 'Leave Auto', route_days: 127, route_seq: 3 });
  const lc = D.retailers().find((r) => r.name === 'Leave C')!;
  D.setRequest(lc.id, day, [{ product: Lp, qty: 2 }]);
  assert.ok((D as any).dispatchOrders(day, 8501).some((o: any) => o.retailer_id === lc.id), 'new shop billed on the rider at once');
  D.setRole('stock', 10); assert.throws(() => D.riderLeaving(day, 8501, 'x', []), /cannot do this/); D.setRole('ops', 9);
}
{ // 1.46.0: a rider loading at the GCMMF godown: no load from the stock point; the morning check leaves its packets out of the shelf
  D.setRole('admin', 9); D.setWorkDay(Date.now());
  const day = D.workDay();
  const gp = D.saveProduct({ name: 'Godown test milk', code: 'GD01', unit: '500 ml', category: 'Milk', price: 30, mrp: 32, stock: 0, low_at: 0, cost: 27 });
  const Gp = D.products().find((p) => p.id === gp)!;
  D.saveRetailer({ name: 'Godown A', phone: '', area: '', code: 'Godown A', opening_due: 0, credit_limit: 0, route: 'Godown Van', route_days: 127, route_seq: 1 });
  const ga = D.retailers().find((r) => r.name === 'Godown A')!;
  D.setRouteRider('Godown Van', { id: 8601, name: 'Godown rider' });
  D.setRole('stock', 10); assert.throws(() => D.setDirectRider(8601, true), /cannot do this/);
  D.setRole('ops', 9); D.setDirectRider(8601, true);
  assert.ok(D.isDirectRider(8601)); assert.ok(!D.isDirectRider(8501), 'other riders unchanged');
  D.setRequest(ga.id, day, [{ product: Gp, qty: 12 }]);
  // a stock-point rider: Deepika types the load
  D.setRole('stock', 10); assert.ok(D.typeLoad(day, 8501, 'Leave rider', D.loadPlan(day).find((x) => x.uid === 8501)!.expected).short.length === 0); D.setRole('ops', 9);
  let g = D.directLoads(day);
  assert.equal(g.total.get(gp), 12, 'before leaving: from the orders'); assert.equal(g.riders.find((x) => x.uid === 8601)!.from, 'orders');
  assert.ok(D.loadChecks(day).find((x) => x.uid === 8601)!.direct, 'marked on the load checks (stock point skips it)');
  assert.ok(D.riderBoard(day).find((x) => x.uid === 8601)!.direct);
  D.riderLeaving(day, 8601, 'Godown rider', []);
  g = D.directLoads(day); assert.equal(g.total.get(gp), 12); assert.equal(g.riders.find((x) => x.uid === 8601)!.from, 'loaded');
  assert.equal(D.loadGiven(day, 8601)!.typed, false, 'leaving makes bills: the load is not typed yet');
  // typed by hand: every product, the stock point may not type a godown load, short of the bills is shown (bills unchanged)
  const L = (q: number) => [{ key: `p${gp}`, product_id: gp, name: Gp.name, unit: Gp.unit, per_crate: Gp.per_crate, qty: q }];
  assert.throws(() => D.typeLoad(day, 8601, 'Godown rider', []), /Type the packets/);
  D.setRole('stock', 10); assert.throws(() => D.typeLoad(day, 8601, 'Godown rider', L(11)), /ops types/); D.setRole('ops', 9);
  const t = D.typeLoad(day, 8601, 'Godown rider', L(11));
  assert.equal(t.short.length, 1); assert.equal(t.short[0].diff, -1, 'typed 11, billed 12');
  assert.ok(D.loadGiven(day, 8601)!.typed);
  const card = D.riderBoard(day).find((x) => x.uid === 8601)!;
  assert.equal(card.changes[0]?.diff, 1, 'ops sees the van 1 short'); assert.equal(D.dispatchOrders(day, 8601)[0].lines[0].qty, 12, 'bill unchanged');
  g = D.directLoads(day); assert.equal(g.total.get(gp), 11); assert.equal(g.riders[0].from, 'typed');
  const t2 = D.typeLoad(day, 8601, 'Godown rider', L(14)); assert.equal(t2.extra[0].diff, 2, 'typed over the bills: extra on the van');
  assert.equal(D.riderBoard(day).find((x) => x.uid === 8601)!.extraPackets, 2);
  D.typeLoad(day, 8601, 'Godown rider', L(12));
  D.setRole('delivery', 8601);
  const rl = D.riderLoad(day, 8601); assert.ok(rl.direct, 'My load says: count at the godown'); assert.equal(rl.rows[0].loaded, 12, 'the rider checks the typed load');
  D.confirmLoad(day, rl.rows.map((r) => ({ key: r.key, name: r.name, unit: r.unit, loaded: r.loaded, got: r.loaded - 2 })));
  D.setRole('ops', 9);
  g = D.directLoads(day); assert.equal(g.total.get(gp), 10, 'GCMMF loaded 2 short: the count is used'); assert.equal(g.riders.find((x) => x.uid === 8601)!.from, 'counted');
  // 1.46.1: an order cut after its bill was made: Load to riders shows (and checks the typed load against) the order, not the bill
  // (orders changed after leaving make the bills follow; a bill made by hand that differs from the order stays apart)
  D.saveRetailer({ name: 'Godown B', phone: '', area: '', code: 'Godown B', opening_due: 0, credit_limit: 0, route: 'Godown Van', route_days: 127, route_seq: 2 });
  const gb = D.retailers().find((r) => r.name === 'Godown B')!;
  D.syncSql.run('UPDATE products SET stock = 100 WHERE id = ?', gp);
  D.setRequest(gb.id, day, [{ product: Gp, qty: 7 }]); // the rider has left: billed at once
  // the order changed where its bill did not follow (live 18-Dec: Falloda "no order" with a bill of 13 Gold): order 4, bill 7
  D.syncSql.run('UPDATE requests SET qty = 4 WHERE retailer_id = ?', gb.id);
  assert.ok(D.dispatchOrders(day, 8601).some((o) => o.retailer_id === gb.id && o.lines[0].qty === 7), 'bill 7');
  assert.equal(D.loadPlan(day).find((x) => x.uid === 8601)!.expected[0].qty, 16, 'load list = orders 12 + 4, not bills 12 + 7');
  assert.equal(D.riderBoard(day).find((x) => x.uid === 8601)!.lines[0].qty, 16, 'ops card not counted twice');
  const t3 = D.typeLoad(day, 8601, 'Godown rider', L(16)); assert.equal(t3.short.length + t3.extra.length, 0, '16 typed = as ordered');
  // 1.46.2: bills that differ from the orders are flagged on the load screens; ops corrects them in one tap
  let bc = D.riderBoard(day).find((x) => x.uid === 8601)!;
  assert.deepEqual(bc.billDiffs.map((m) => [m.name, m.diffs[0].billed, m.diffs[0].ordered]), [['Godown B', 7, 4]]);
  D.setRole('stock', 10); assert.throws(() => D.fixRiderBills(day, 8601), /cannot do this/); D.setRole('ops', 9);
  assert.equal(D.fixRiderBills(day, 8601).fixed, 1);
  assert.ok(D.dispatchOrders(day, 8601).some((o) => o.retailer_id === gb.id && o.lines[0].qty === 4), 'bill now 4');
  assert.equal(D.riderBoard(day).find((x) => x.uid === 8601)!.billDiffs.length, 0);
  // packets returned from the van: an order cut to 1 leaves 3 more on the van than ordered; the stock point takes them back
  D.setRequest(gb.id, day, [{ product: Gp, qty: 1 }]);
  bc = D.riderBoard(day).find((x) => x.uid === 8601)!; assert.equal(bc.onVanExtra[0]?.qty, 3, '16 on the van, 13 ordered');
  const st0 = D.products().find((p) => p.id === gp)!.stock;
  D.setRole('delivery', 8601); assert.throws(() => D.returnFromVan(day, 8601, 'Godown rider', [{ key: `p${gp}`, qty: 3 }]), /cannot do this/);
  D.setRole('stock', 10);
  assert.throws(() => D.returnFromVan(day, 8601, 'Godown rider', [{ key: `p${gp}`, qty: 99 }]), /only 16/);
  assert.equal(D.returnFromVan(day, 8601, 'Godown rider', [{ key: `p${gp}`, qty: 3 }]).packets, 3);
  D.setRole('ops', 9);
  const gv = D.loadGiven(day, 8601)!; assert.equal(gv.lines[0].qty, 13); assert.equal(gv.returned[0].qty, 3); assert.ok(gv.typed, 'still a typed load');
  bc = D.riderBoard(day).find((x) => x.uid === 8601)!; assert.equal(bc.onVanExtra.length, 0); assert.equal(bc.returned.length, 1);
  assert.equal(D.products().find((p) => p.id === gp)!.stock, st0, 'a return moves no stock (the bills did)');
  D.setDirectRider(8601, false); assert.equal(D.directLoads(day).total.size, 0, 'switched off');
  assert.ok(!D.loadChecks(day).find((x) => x.uid === 8601)!.direct);
}
// Balances (1.45.0): expected = start statement + entries since; a statement that differs shows it; a recorded difference closes it
{
  D.setRole('ops', 9);
  const d0 = new Date(2027, 2, 1, 12).getTime(), d1 = new Date(2027, 2, 2, 12).getTime();
  const line = (day: number, a: string) => D.balanceBook(day).find((x) => x.acct === a)!;
  D.saveStatement('BOI', d0, 1000); D.setBookFrom('BOI', d0);
  D.saveStatement('GCMMF', d0, 2000); D.setBookFrom('GCMMF', d0);
  D.addTransfer(500, 'BOI', '', d1, 'Collection', 'deposit');
  D.addTransfer(300, 'GCMMF', '', d1 + 3600e3, 'BOI', 'out');
  assert.equal(line(d1, 'BOI').expected, 1200, 'BOI: 1000 + 500 in − 300 to GCMMF');
  assert.equal(line(d1, 'GCMMF').expected, 2300, 'GCMMF: 2000 + 300 paid');
  assert.equal(line(d1, 'BOI').diff, 0, 'statement of the start day matches');
  D.saveStatement('BOI', d1, 1150);
  assert.equal(line(d1, 'BOI').diff, -50, 'statement 50 less: something the app did not know');
  assert.equal(line(d1, 'BOI').statement!.amount, 1150);
  D.addBookAdjustment('BOI', d1, -50, 'Bank charges', 'SMS charges');
  assert.deepEqual([line(d1, 'BOI').expected, line(d1, 'BOI').diff], [1150, 0], 'recorded: expected moves, statement stays');
  assert.equal(line(d0, 'BOI').expected, 1000, 'a day before is unchanged');
  const a = D.bookAdjustments('BOI').find((x) => x.reason === 'Bank charges')!;
  assert.equal(a.amount, -50); assert.equal(a.note, 'SMS charges');
  assert.throws(() => D.addBookAdjustment('BOI', d1, 10, ''), /reason/);
  D.setRole('stock', 10); assert.throws(() => D.addBookAdjustment('BOI', d1, 10, 'Interest'), /cannot do this/); D.setRole('ops', 9);
  D.deleteBookAdjustment(a.key);
  assert.equal(line(d1, 'BOI').diff, -50, 'deleted: the difference shows again');
  assert.equal(line(d1, 'Central Bank').acct, 'Central Bank');
}
// GST tax invoice of a shop bill (1.44.0): numbering, taxable value + CGST/SGST (IGST from another state), HSN/GST from the GCMMF bill
{
  D.setRole('admin', 1);
  assert.throws(() => D.saveRetailer({ name: 'Bad GST', phone: '', area: '', code: '', opening_due: 0, credit_limit: 0, route: '', route_days: 127, route_seq: 0, gstin: '37ABC' }), /Check the GSTIN/);
  D.setBiz({ ...D.getBiz(), gstin: '', gst_prefix: '', gst_from: '' });
  const cream = D.saveProduct({ name: 'GST Fresh Cream 1 L', code: 'GSTCR', unit: '1 L', category: 'Dairy · Milk & cream', price: 238, mrp: 250, stock: 50, low_at: 0, cost: 223.75 });
  const chs = D.saveProduct({ name: 'GST Cheese Slices 400 g', code: 'GSTCH', unit: '400 g', category: 'Dairy · Cheese', price: 265, mrp: 275, stock: 50, low_at: 0 });
  const btr = D.saveProduct({ name: 'GST Thing 500 g', code: 'GSTBT', unit: '500 g', category: 'Dairy · Other', price: 303, mrp: 325, stock: 0, low_at: 0 });
  D.receiveBill({ bill_no: 'GSTB1', supplier: 'GCMMF', bill_date: '', total: 1 }, [{ productId: btr, units: 50, hsn: '040510', gst: 5 }]);
  const P = (id: number) => D.products().find((p) => p.id === id)!;
  assert.deepEqual([P(btr).hsn, P(btr).gst], ['040510', 5], 'the bill sets HSN + GST %');
  D.saveRetailer({ name: 'GST Resort', phone: '9666819819', area: 'Beach Road', code: '', opening_due: 0, credit_limit: 0, route: 'GST Route', route_days: 127, route_seq: 0, gstin: '37aaccs3976n1zn' });
  D.saveRetailer({ name: 'GST Hyderabad', phone: '', area: '', code: '', opening_due: 0, credit_limit: 0, route: '', route_days: 127, route_seq: 0, gstin: '36AACCS3976N1ZN' });
  const shop = D.retailers().find((r) => r.name === 'GST Resort')!, far = D.retailers().find((r) => r.name === 'GST Hyderabad')!;
  assert.equal(shop.gstin, '37AACCS3976N1ZN');
  D.setRole('ops', 9);
  const ob = D.placeOrder(shop.id, [{ product: P(cream), qty: 12 }, { product: P(chs), qty: 2 }, { product: P(btr), qty: 15 }], '');
  assert.throws(() => D.gstInvoiceOf(ob), /business GSTIN/);
  D.setRole('admin', 1); D.setBiz({ ...D.getBiz(), name: 'UTTAMAM INFRA', gstin: '37AAGFU0895F1ZW', gst_from: '2' }); D.setRole('ops', 9);
  const g = D.gstInvoiceOf(ob);
  assert.match(g.no, /^UI\/\d\d-\d\d\/002$/, 'prefix = initials, starts at gst_from');
  // the client's sample bill (Shivaai SE-906): 7,931, taxable 7,689.33 (Tally 7,689.31), CGST = SGST 120.83
  assert.deepEqual([g.total, g.taxable, g.cgst, g.sgst, g.igst], [7931, 7689.33, 120.83, 120.83, 0]);
  assert.deepEqual(g.lines.map((l) => [l.hsn, l.gst]), [['0401', 0], ['0406', 5], ['040510', 5]]);
  assert.deepEqual(g.unknown, ['GST Fresh Cream 1 L', 'GST Cheese Slices 400 g'], 'rates from the name are flagged');
  assert.equal(D.gstInvoiceOf(ob).no, g.no, 'same number the second time');
  assert.equal(D.order(ob)!.gst_no, g.no);
  const html = (await import('../src/gstinvoice.ts')).gstInvoiceHtml(g);
  for (const t of ['Tax Invoice', '37AAGFU0895F1ZW', '37AACCS3976N1ZN', 'Seven Thousand Nine Hundred Thirty One', 'Two Hundred Forty One and Sixty Six paise', 'Andhra Pradesh']) assert.ok(html.includes(t), t);
  const of2 = D.placeOrder(far.id, [{ product: P(btr), qty: 10 }], '');
  const g2 = D.gstInvoiceOf(of2);
  assert.ok(g2.no.endsWith('/003') && g2.interstate && g2.igst === round(3030 / 1.05 * 0.05) && g2.cgst === 0, 'another state: IGST');
  D.addOrderReturn(ob, Object.fromEntries(D.orderLines(ob).filter((l) => l.name.startsWith('GST Thing')).map((l) => [l.id, 5])), 'Returned good', true);
  assert.equal(D.gstInvoiceOf(ob).lines[2].qty, 10, 'returns are taken off');
  const of3 = D.placeOrder(shop.id, [{ product: P(cream), qty: 1 }], '');
  D.setRole('stock', 10); assert.throws(() => D.gstInvoiceOf(of3), /cannot do this/, 'only ops / admin give numbers'); D.setRole('ops', 9);
}
{ // 1.46.4 collection rounds: ops allot a collector's morning / evening shops; the collector sees what each owes and what was paid
  D.setRole('ops', 9); D.setEditor('Ops');
  const day = D.workDay(), base = { phone: '', area: 'Beach', credit_limit: 0, route: 'Beach', route_days: 127, route_seq: 1 };
  D.saveRetailer({ ...base, name: 'Coll A', code: 'CA', opening_due: 500 }); D.saveRetailer({ ...base, name: 'Coll B', code: 'CB', opening_due: 0 });
  const idA = D.retailers().find((r) => r.name === 'Coll A')!.id, idB = D.retailers().find((r) => r.name === 'Coll B')!.id;
  D.setCollectRoute(8611, 'Collector', 'am', [idB, idA, idA]);
  D.setCollectRoute(8611, '', 'pm', [idA]);
  assert.deepEqual(D.collectRoute(8611), { uid: 8611, name: 'Collector', am: [idB, idA], pm: [idA] }, 'order kept, no repeats, name kept');
  assert.ok(D.collectRoutes().some((c) => c.uid === 8611));
  D.setRole('delivery', 8611); D.setEditor('Collector');
  assert.throws(() => D.setCollectRoute(8611, 'x', 'am', []), /cannot do this/, 'a collector cannot allot');
  const LC = await import('../src/logic.ts');
  assert.equal(LC.inr(120), '₹120', 'a collector sees amounts');
  D.addPayment(idA, 200, 'Cash', '');
  const l = D.collectList(8611, 'am', day);
  assert.deepEqual(l.shops.map((x) => [x.name, x.due, x.paid]), [['Coll B', 0, 0], ['Coll A', 300, 200]], 'round in order, due after payment');
  assert.equal(l.due, 300); assert.equal(l.open, 1); assert.equal(D.collectedBy('Collector', day), 200);
  { // 1.46.39: every shop in the collector's list, and how each paid: cash, UPI to a person, UPI to BOI
    D.setRole('admin', 1); D.setBiz({ ...D.getBiz(), upi_person: 'Owner X' }); D.setRole('delivery', 8611);
    assert.deepEqual(D.payWays().map((w) => w.label), ['Cash', 'UPI to Owner X', 'UPI to BOI']);
    D.addPayment(idA, 50, 'UPI', '', 'amul', 'BOI'); D.addPayment(idA, 20, 'UPI', '', 'amul', 'Owner X'); D.addPayment(idA, 5, 'Cash', '', 'amul', 'BOI');
    assert.deepEqual(D.collectList(8611, 'all', day).shops.map((x) => x.id), [idB, idA], '1.46.47: a rider sees only its own shops');
    const may = D.riderShops(day)!; assert.ok(may.has(idA) && may.has(idB) && may.size < D.retailers().length, 'the shop list too');
    assert.throws(() => D.setCollectsAll(8611, true), /Admin only/, 'a rider cannot open all shops for itself');
    D.setRole('ops', 9); assert.throws(() => D.setCollectsAll(8611, true)); D.setRole('admin', 1); D.setCollectsAll(8611, true); D.setRole('delivery', 8611); assert.equal(D.riderShops(day), null);
    const every = D.collectList(8611, 'all', day), A = every.shops.find((x) => x.id === idA)!, how = (x = A) => x.how.map((w) => `${w.label} ${w.amount}`);
    assert.equal(every.shops.length, D.retailers().filter((r) => !D.isRetailCustomer(r)).length, 'all shops, not only the round');
    assert.deepEqual(how(), ['Cash 205', 'UPI to BOI 50', 'UPI to Owner X 20']); assert.equal(A.paid, 275);
    const next = D.collectList(8611, 'all', day + 864e5).shops.find((x) => x.id === idA)!; assert.deepEqual([next.how, next.last?.label], [[], 'Cash'], 'the next day: how it paid last');
    D.setRole('ops', 9); const pays = D.paymentsOf(idA), boi = pays.find((p) => p.upi_to === 'BOI')!, x = pays.find((p) => p.upi_to === 'Owner X')!;
    assert.equal(pays.filter((p) => p.mode === 'UPI').length, 2, 'still UPI in every report');
    assert.ok(D.bankDay(day).modes.some((m) => m.mode === 'UPI to BOI'));
    D.setPaymentMode(x.id, 'UPI', 'BOI'); assert.equal(D.paymentsOf(idA).filter((p) => p.upi_to === 'BOI').length, 2);
    D.setPaymentMode(boi.id, 'Cash'); assert.equal(D.paymentsOf(idA).find((p) => p.id === boi.id)!.upi_to, '');
    D.setRole('admin', 1); D.editPayment(x.id, { amount: 21, mode: 'UPI', upi_to: 'Owner X', note: '', at: x.created_at });
    assert.deepEqual([D.paymentsOf(idA).find((p) => p.id === x.id)!.upi_to, JSON.parse(D.editsOf(x.id)[0].after).mode], ['Owner X', 'UPI to Owner X']);
    D.setRole('ops', 9); for (const p of D.paymentsOf(idA).filter((p) => p.amount !== 200)) D.deletePayment(p.id);
  }
  D.setRole('ops', 9); D.setEditor('Ops');
  assert.equal(D.collectList(8611, 'all', day).shops.length, D.retailers().filter((r) => !D.isRetailCustomer(r)).length, 'ops see every shop');
  { // the stock point login that receives the riders' cash: what each holds, what it handed over
    D.setRole('stock', 8612); D.setEditor('Point P'); assert.deepEqual(D.cashWithRiders(day), [], 'not without the tick');
    D.setRole('admin', 1); D.setCollectsAll(8612, true); D.setRole('ops', 9); D.setEditor('Ops');
    const t0 = D.allTransfers().length; D.addCashMove('handover', 'Collector', 'Point P', 150, '');
    { // cash given to somebody who sends it to the bank by UPI: one entry, off the giver, the note says whose UPI
      D.setRole('admin', 1); D.setCashHandoverEnabled(8612, true); D.setRole('stock', 8612); D.setEditor('Point P');
      const has = () => D.cashLedger(day).people.find((p) => p.name === 'Point P')!.closing, h0 = has(); D.addCashMove('transfer', 'Point P', 'BOI', 40, 'UPI by Someone');
      const t = D.allTransfers().find((x) => x.from_acct === 'Point P')!; assert.equal(t.note, 'Bank transfer · UPI by Someone'); assert.equal(Math.round((h0 - has()) * 100), 4000);
      assert.throws(() => D.addCashMove('deposit', 'Collector', 'BOI', 10), /own collections/, 'only its own cash');
      D.syncSql.run('DELETE FROM transfers WHERE id = ?', t.id);
    }
    D.setRole('stock', 8612); D.setEditor('Point P');
    assert.deepEqual(D.cashWithRiders(day).find((r) => r.name === 'Collector'), { name: 'Collector', holds: 50, gave: 150 });
    D.setRole('ops', 9); D.setEditor('Ops'); D.deleteTransfer(D.allTransfers().find((t) => t.from_acct === 'Collector' && t.to_acct === 'Point P')!.id); assert.equal(D.allTransfers().length, t0);
  }
  D.setCollectRoute(8611, '', 'am', []); D.setCollectRoute(8611, '', 'pm', []);
  assert.ok(!D.collectRoutes().some((c) => c.uid === 8611), 'emptied: gone');
  D.setRole('delivery', 8611); assert.equal(LC.inr(120), '₹ —', 'no round: no amounts again'); D.setRole('ops', 9);
  // 1.46.5 PhonePe list: shops that pay themselves; one owing with no payment for 3+ days comes first, marked late
  D.setPhonepeShops([idB, idA]);
  assert.deepEqual(D.phonepeShops(), [idB, idA]);
  assert.ok(!D.collectRoutes().some((c) => c.uid === D.PHONEPE), 'not a collector');
  let pl = D.phonepeList(day);
  assert.deepEqual(pl.shops.map((x) => [x.name, x.due, x.days, x.late]), [['Coll A', 300, 0, false], ['Coll B', 0, null, false]], 'A paid today, B owes nothing');
  pl = D.phonepeList(day + 4 * 864e5);
  assert.deepEqual(pl.shops.map((x) => [x.name, x.days, x.late]), [['Coll A', 4, true], ['Coll B', null, false]], '4 days later A is late');
  assert.equal(pl.late, 1); assert.equal(pl.lateDue, 300);
  D.setRole('delivery', 8611); assert.throws(() => D.setPhonepeShops([]), /cannot do this/); D.setRole('ops', 9);
  D.setPhonepeShops([]);
}
{ // 1.46.6 pending dues milk / dairy: payments clear the oldest bills; the newest unpaid bills split by their lines; a previous due is milk
  D.setRole('ops', 9); D.setEditor('Ops');
  const base = { phone: '', area: '', credit_limit: 0, route: 'MD', route_days: 127, route_seq: 1 };
  D.saveRetailer({ ...base, name: 'MD Shop', code: 'MDS', opening_due: 30 });
  const id = D.retailers().find((r) => r.name === 'MD Shop')!.id;
  const mk = D.saveProduct({ name: 'MD Milk', code: 'MDM', unit: '500 ml', category: 'Milk', price: 10, mrp: 11, stock: 100, low_at: 0 });
  const bt = D.saveProduct({ name: 'MD Butter', code: 'MDB', unit: '100 g', category: 'Dairy · Butter', price: 20, mrp: 22, stock: 100, low_at: 0 });
  const PP = (x: number) => D.products().find((p) => p.id === x)!;
  D.placeOrder(id, [{ product: PP(mk), qty: 10 }], '');                               // 100 milk (older)
  D.placeOrder(id, [{ product: PP(mk), qty: 6 }, { product: PP(bt), qty: 2 }], '');   // 60 milk + 40 dairy (newest)
  D.addPayment(id, 150, 'Cash', '');                                                  // 30 + 100 + 100 - 150 = 80 owed
  const md = D.duesMilkDairy(D.workDay()), x = md.shops.find((r) => r.id === id)!;
  assert.deepEqual([x.due, x.milk, x.dairy], [80, 48, 32], 'the newest bill covers the 80: 60/40 of it');
  D.addPayment(id, -100, 'Cash', '');                                                 // owes 180: both bills + 0 of the opening
  const y = D.duesMilkDairy(D.workDay()).shops.find((r) => r.id === id)!;
  assert.deepEqual([y.due, y.milk, y.dairy], [180, 140, 40]);
}
{ // 1.46.7 book profit on the stock landed; what is not billed comes off in realised (unsold); shop rates are the rest; realised unchanged
  D.setRole('ops', 9); D.setEditor('Ops');
  const day = D.workDay(), before = D.dayTally(day, true).pl;
  const lp = D.saveProduct({ name: 'LB Milk', code: 'LBM', unit: '500 ml', category: 'Milk', price: 10, mrp: 11, stock: 0, low_at: 0, cost: 8 }, 10);
  const pr = D.products().find((p) => p.id === lp)!;
  D.saveRetailer({ phone: '', area: '', credit_limit: 0, route: 'LB', route_days: 127, route_seq: 1, name: 'LB Shop', code: 'LBS', opening_due: 0 });
  D.placeOrder(D.retailers().find((r) => r.name === 'LB Shop')!.id, [{ product: pr, qty: 6 }], '');
  const after = D.dayTally(day, true).pl;
  assert.equal(round(after.book - before.book), 20, '10 landed × (10 − 8)');
  assert.equal(round(after.unsold - before.unsold), -8, '4 not billed × 2');
  assert.equal(round(after.sold - before.sold), 12, 'on the bills 6 × 2');
  assert.equal(round(after.realised - before.realised), 0, '1.46.9: nothing paid yet, nothing realised');
  assert.equal(round(after.uncollected - before.uncollected), -12, 'not collected yet');
  const lb = D.landedBook(day, day + 864e5);
  assert.equal(round(lb.lines.reduce((a, l) => a + l.profit, 0)), lb.book, 'the Book profit screen lines add up to the tile');
  assert.equal(lb.book, after.book); assert.ok(lb.lines.some((l) => l.name === 'LB Milk' && l.qty === 10 && l.margin === 2));
  // 1.46.9 realised on money collected: half the bill paid → half its profit; the rest when paid; a refund takes it back
  const lbShop = D.retailers().find((r) => r.name === 'LB Shop')!.id;
  D.addPayment(lbShop, 30, 'Cash', '');
  assert.equal(round(D.dayTally(day, true).pl.collected - before.collected), 6, 'paid 30 of 60: 6 of the 12');
  D.addPayment(lbShop, 40, 'Cash', '');
  assert.equal(round(D.dayTally(day, true).pl.collected - before.collected), 12, 'paid 70 of 60: all 12, the 10 extra is an advance');
  D.addPayment(lbShop, -40, 'Cash', 'refund');
  assert.equal(round(D.collectedProfit(day, day + 864e5).shops.find((x) => x.id === lbShop)!.profit), 6, 'refund: back to 30 paid, 6');
}
{ // 25-Dec-2026 urgent stock from another distributor at a higher price: GCMMF's landing price stays, the extra shows on its own
  D.setRole('ops', 9); D.setEditor('Ops');
  const day = D.workDay(), to = day + 864e5, r2 = (n: number) => Math.round(n * 100) / 100, cost = (id: number) => D.products().find((p) => p.id === id)!.cost;
  const cr = D.saveProduct({ name: 'UR Cream 1 L', code: 'URC', unit: '1 L', category: 'Dairy · Milk & cream', price: 232.5, mrp: 250, stock: 0, low_at: 0, cost: 220 });
  const recv = (bill_no: string, supplier: string, units: number, c?: number) => D.receiveBill({ bill_no, supplier, bill_date: D.dayKey(day), total: 0 }, [{ productId: cr, units, cost: c }]);
  recv('UR-G1', 'GCMMF', 12, 223.75); assert.equal(cost(cr), 223.75);
  const t0 = D.dayTally(day), p0 = D.dayPosition(day), u0 = D.urgentExtra(day, to).total;
  recv('Metro/UR1000001', 'Metro', 24, 237.51);
  assert.deepEqual([cost(cr), D.products().find((p) => p.id === cr)!.stock], [223.75, 36], 'cost stays GCMMF\'s, stock is in');
  const t1 = D.dayTally(day), x = r2(24 * 13.76);
  assert.deepEqual([r2(D.urgentExtra(day, to).total - u0), r2(t1.pl.urgent - t0.pl.urgent), r2(t1.pl.realised - t0.pl.realised), r2(D.dayPosition(day).net - p0.net)], [x, x, -x, -x]);
  assert.ok(t1.pl.urgentItems.some((i) => i.name === 'UR Cream 1 L' && i.qty === 24 && i.value === x));
  recv('Metro/UR1000002', 'Metro', 1); assert.equal(r2(D.urgentExtra(day, to).total - u0), x, 'no price on the bill: no extra'); assert.equal(D.ownCost(cr), 223.75, 'still its own price');
  recv('UR-G2', 'GCMMF', 12, 225); assert.equal(cost(cr), 225, 'the next GCMMF bill sets the price'); assert.equal(r2(D.urgentExtra(day, to).total - u0), x, 'the past extra does not change');
  recv('Metro/UR1000003', 'Metro', 10, 220); assert.equal(r2(D.urgentExtra(day, to).total - u0), r2(x - 50), 'cheaper than GCMMF: saved');
  // never from GCMMF: that supplier's newest bill is its price
  const lo = D.saveProduct({ name: 'UR Local', code: '', unit: '1', category: 'Other', price: 20, mrp: 20, stock: 0, low_at: 0, cost: 0 });
  for (const [n, c] of [['UR2000001', 10], ['UR2000002', 12]] as const) { D.receiveBill({ bill_no: `Loc/${n}`, supplier: 'Local', bill_date: '', total: 0 }, [{ productId: lo, units: 5, cost: c }]); assert.equal(cost(lo), c); }
  D.setRole('admin', 1); D.deletePurchase(D.syncSql.first("SELECT id FROM purchases WHERE bill_no = 'Metro/UR1000001'").id); assert.equal(r2(D.urgentExtra(day, to).total - u0), -50, 'bill deleted: its extra goes too');
}
{ // 1.46.11 another supplier's bill: stock + expected profit; never the GCMMF bill / balance / crates; owed till paid (Bank → out)
  D.setRole('ops', 9); D.setEditor('Ops');
  const day = D.workDay(), g0 = D.gcmmfBilledOn(day - 864e5), gp0 = D.purchasesOn(day).length, lb0 = D.landedBook(day, day + 864e5).book, pos0 = D.dayPosition(day).today.total;
  const gh = D.saveProduct({ name: 'OS Ghee 1 L', code: 'OSG', unit: '1 L', category: 'Dairy · Ghee', price: 620, mrp: 650, stock: 0, low_at: 0, cost: 0 });
  D.receiveBill({ bill_no: 'Sri Vijaya/77', supplier: 'Sri Vijaya Dairy', bill_date: D.dayKey(day), total: 1050 }, [{ productId: gh, units: 2, cost: 525 }]);
  // 21-Dec-2026: the same bill read again under another supplier's name is refused
  assert.throws(() => D.receiveBill({ bill_no: 'Other Name/77', supplier: 'Other Name', bill_date: D.dayKey(day), total: 1050 }, [{ productId: gh, units: 2, cost: 525 }]), /already in stock/);
  assert.equal(D.products().find((p) => p.id === gh)!.stock, 2, 'in stock');
  assert.equal(D.purchasesOn(day).length, gp0, 'not a GCMMF bill of the day');
  assert.equal(D.gcmmfBilledOn(day - 864e5), g0, 'GCMMF balance not debited');
  assert.equal(round(D.landedBook(day, day + 864e5).book - lb0), 190, 'expected profit 2 × (620 − 525)');
  let o = D.suppliersOwed(); let v = o.list.find((x) => x.name === 'Sri Vijaya Dairy')!;
  assert.deepEqual([v.billed, v.paid, v.owed], [1050, 0, 1050]);
  assert.ok(D.otherSuppliers().includes('Sri Vijaya Dairy') && !D.otherSuppliers().some((x) => /gcmmf/i.test(x)));
  assert.equal(round(D.dayPosition(day).today.suppliers), -1050, 'owed comes off the money in the business');
  D.addTransfer(1000, 'Sri Vijaya Dairy', 'part', D.stamp(), 'BOI', 'out');
  v = D.suppliersOwed().list.find((x) => x.name === 'Sri Vijaya Dairy')!;
  assert.deepEqual([v.paid, v.owed], [1000, 50], 'paid from BOI: 50 still owed');
  assert.ok(D.isGcmmfBill('GCMMF (Amul)') && D.isGcmmfBill('') && !D.isGcmmfBill('Sri Vijaya Dairy'));
  void pos0;
}
{
  D.setRole('ops', 9);
  const day = D.workDay(), end = day + 864e5;
  D.saveRetailer({ phone: '', area: '', credit_limit: 0, route: 'FIFO', route_days: 127, route_seq: 1, name: 'FIFO Shop', code: 'FIFO', opening_due: 20 });
  const id = D.retailers().find(r => r.code === 'FIFO')!.id;
  const mid = D.saveProduct({ name: 'FIFO Milk', code: 'FML', unit: '1', category: 'Milk', price: 10, mrp: 10, stock: 0, low_at: 0, cost: 8 }, 4);
  const milk = D.products().find(p => p.id === mid)!;
  const result = (from: number, to: number) => {
    const rows = D.collectedProfit(from, to).shops.filter(s => s.id === id);
    return rows.map(s => [s.paid, s.profit]);
  };
  D.db.runSync('UPDATE retailers SET created_at=? WHERE id=?', day - 2, id);
  D.addPayment(id, 50, 'Cash', '');
  D.db.runSync('UPDATE payments SET created_at=? WHERE retailer_id=?', day - 1, id);
  D.placeOrder(id, [{ product: milk, qty: 4 }], '');
  assert.deepEqual(result(day - 864e5, day), [[50, 0]]);
  assert.deepEqual(result(day, end), [[0, 6]], 'advance after opening due covers 30 of milk');
  D.addPayment(id, 40, 'Cash', '', 'badam');
  assert.deepEqual(result(day, end), [[40, 6]], 'Badam payment cannot clear milk');
  const pid = D.saveProduct({ name: 'FIFO Badam', code: 'FBM', unit: '1', category: 'Badam', price: 40, mrp: 40, stock: 0, low_at: 0, cost: 25 }, 2);
  D.placeOrder(id, [{ product: D.products().find(p => p.id === pid)!, qty: 1 }], '');
  assert.deepEqual(result(day, end), [[40, 21]]);
  assert.deepEqual(result(day - 864e5, end), [[90, 21]]);
}
{
  const product = D.products().find(p => p.id === p1)!;
  const bill = { bill_no: 'STOCK-PERMISSION-CHECK', supplier: 'GCMMF', bill_date: '', total: 25 };
  const lines = [{ productId: product.id, units: 1, cost: 25 }];
  D.setRole('stock', 105);
  assert.throws(() => D.receiveBill(bill, lines), /cannot add bills/);
  D.setRole('stock', 105, true);
  D.receiveBill(bill, lines);
  assert.ok(D.receivedBillNos().has(bill.bill_no));
  assert.throws(() => D.receiveBill(bill, lines), /already in stock/);
  D.setRole('admin');
}
{
  const day = D.workDay();
  const id = D.saveProduct({ name: 'Morning receipt test', code: 'MRC', unit: '1', category: 'Milk', price: 10, mrp: 10, stock: 0, low_at: 0 });
  D.setRole('stock', 105);
  D.saveShelfCount([{ id, qty: 17, receivedCount: 12 }], true);
  assert.equal(D.countsSaved(day, true).get(id)!.received_count, 12);
  D.setRole('admin');
  D.receiveBill({ bill_no: 'MORNING-RECEIPT-CHANGED', supplier: 'GCMMF', bill_date: '', total: 130 }, [{ productId: id, units: 13 }]);
  assert.equal(D.countsSaved(day, true).get(id)!.received_count, 12, 'adding a later bill cannot change the physical count');
  const board = () => D.stockPointBoard(day).rows.find((row) => row.id === id);
  assert.deepEqual([board()?.morningReceived, board()?.morning], [12, 17], 'show the exact entry alongside the morning balance');

  // The receipt travels through the standard stock movement sync schema.
  const changes = [
    { t: 'products', d: D.db.getFirstSync('SELECT * FROM products WHERE id = ?', id) },
    { t: 'stock_moves', d: D.db.getFirstSync("SELECT * FROM stock_moves WHERE product_id = ? AND kind = 'mcount'", id) },
  ].map(({ t, d }) => ({ t, d, k: String((d as { id: number }).id), ts: Date.now() }));
  assert.deepEqual((await tr.push(changes)).rejected, []);
  const { received_count, ...oldPhoneRow } = changes[1].d as Record<string, unknown>;
  assert.deepEqual((await tr.push([{ ...changes[1], ts: Date.now() + 1, d: oldPhoneRow }])).rejected, []);
  await E.pullAll(bsql, tr);
  assert.equal(bsql.first("SELECT received_count FROM stock_moves WHERE product_id = ? AND kind = 'mcount'", id).received_count, received_count);

  D.setRole('stock', 105);
  D.saveShelfCount([{ id, qty: 0, receivedCount: 0 }], true);
  assert.equal(D.countsSaved(day, true).get(id)!.received_count, 0, 'an explicitly recounted zero overrides the old value');
  assert.deepEqual([board()?.checked, board()?.morningReceived, board()?.sellable], [true, 0, 0], 'show a saved zero even when all stock balances are zero');
  D.setRole('admin');
}
{
  D.setRole('admin');
  const day = D.workDay();
  const id = D.saveProduct({ name: 'Fresh Cream 1 L', code: 'METRO-CREAM', unit: '1 L', category: 'Dairy', price: 200, mrp: 210, stock: 0, low_at: 0 });
  const receive = (bill_no: string, supplier: string, units: number) =>
    D.receiveBill({ bill_no, supplier, bill_date: D.dayKey(day), total: units * 150 }, [{ productId: id, units, cost: 150 }]);
  const board = () => D.stockPointBoard(day).rows.find((x) => x.id === id)!;
  const stock = () => D.products().find((p) => p.id === id)!.stock;

  receive('Metro/BEFORE-COUNT', 'Metro', 5);
  assert.deepEqual([board().receivedLater, board().sellable], [0, 5], 'receipts are counted once before a morning count');
  D.saveShelfCount([{ id, qty: 5 }], true);
  D.db.runSync("UPDATE stock_moves SET created_at = ? WHERE product_id = ? AND kind = 'recv'", day, id);
  D.db.runSync("UPDATE stock_moves SET created_at = ? WHERE product_id = ? AND kind = 'mcount'", day + 1, id);
  receive('Metro/AFTER-COUNT', 'Metro', 24);
  assert.equal(stock(), 29);
  assert.deepEqual([board().morning, board().receivedLater, board().sellable], [5, 24, 29]);

  const tagged = D.db.getFirstSync<{ at: number; reason: string }>("SELECT created_at at, reason FROM stock_moves WHERE product_id = ? AND kind = 'recv' AND created_at > ?", id, day + 1)!;
  assert.equal(tagged.reason, 'Other supplier receipt');
  D.db.runSync("UPDATE stock_moves SET reason = '' WHERE product_id = ? AND created_at = ? AND kind = 'recv'", id, tagged.at);
  D.notifyChanged();
  assert.equal(stock(), 29, 'an older receipt is recovered using the original purchase timestamp');
  assert.deepEqual([board().morning, board().receivedLater, board().sellable], [5, 24, 29]);
  const dairy = () => D.dairyStock(day, D.stockPointBoard(day).rows);
  const metroCream = dairy().rows.filter((row) => row.id === id);
  assert.deepEqual(metroCream.map((row) => row.sellable), [29], 'Metro cream in a legacy category appears under Dairy stock');
  const packaged = dairy();
  D.db.runSync("UPDATE products SET category = 'Dairy · Milk & cream' WHERE id = ?", id);
  assert.deepEqual([dairy().packets, dairy().value], [packaged.packets, packaged.value], 'Metro stock already categorized as dairy is only counted once');
}
{
  D.setRole('admin');
  const day = D.workDay();
  const id = D.saveProduct({ name: 'Final shelf count test', code: 'FSC-TEST', unit: '1', category: 'Dairy', price: 10, mrp: 10, stock: 0, low_at: 0 });
  const board = () => D.stockPointBoard(day).rows.find((row) => row.id === id);
  D.saveShelfCount([{ id, qty: 0 }]);
  assert.deepEqual([board()?.finalCounted, board()?.closing], [true, 0], 'a product with a saved final zero stays visible');
  D.saveShelfCount([{ id, qty: 7 }]);
  D.receiveBill({ bill_no: 'Metro/FINAL-COUNT-TEST', supplier: 'Metro', bill_date: D.dayKey(day), total: 50 }, [{ productId: id, units: 5, cost: 10 }]);
  assert.deepEqual([board()?.sellable, board()?.closing], [5, 7], 'a bill added after saving can change the calculation while closing keeps the physical count');
  assert.equal(D.countsSaved(day).get(id)?.counted, 7);
  assert.equal(D.stockPointBoard(day + 864e5).rows.find((row) => row.id === id)?.opening, 7);
}
{
  D.setRole('admin');
  const day = D.workDay(), rider = 9491;
  const id = D.saveProduct({ name: 'Van load stock test', code: 'VAN-STOCK-TEST', unit: '1', category: 'Dairy', price: 10, mrp: 10, stock: 100, low_at: 0 });
  D.saveRetailer({ name: 'Van load stock shop', code: 'VAN-STOCK-SHOP', phone: '', area: '', route: 'Van Stock Test', route_days: 127, route_seq: 1, opening_due: 0, credit_limit: 0 });
  const shop = D.retailers().find((r) => r.code === 'VAN-STOCK-SHOP')!;
  const product = () => D.products().find((p) => p.id === id)!;
  const board = () => D.stockPointBoard(day).rows.find((row) => row.id === id)!;
  const key = `p${id}`;
  const line = { key, product_id: id, name: product().name, unit: product().unit, per_crate: 0, qty: 30 };
  const bill = D.placeOrder(shop.id, [{ product: product(), qty: 20 }], '');
  D.assignOrders([bill], rider, 'Van stock rider');
  D.db.runSync('UPDATE orders SET created_at = ? WHERE id = ?', day + 1, bill);
  D.saveShelfCount([{ id, qty: 80, receivedCount: 100 }], true);
  assert.equal(board().sellable, 80, 'before loading, use the bill already in the morning stock');

  D.giveLoad(day, rider, 'Van stock rider', [line], [], true);
  assert.deepEqual([board().sellable, board().loadAdjustment, product().stock], [70, -10, 80], 'take off the physical 30 once while leaving book stock alone');
  const later = D.placeOrder(shop.id, [{ product: product(), qty: 5 }], '');
  D.assignOrders([later], rider, 'Van stock rider');
  assert.equal(board().sellable, 70, 'bills from the same van do not deduct the packets again');
  const billLine = D.orderLines(bill)[0];
  D.addOrderReturn(bill, { [billLine.id]: 2 }, 'Good return', true);
  assert.equal(board().sellable, 70, 'linked shop returns stay on the van until counted back');
  D.returnFromVan(day, rider, 'Van stock rider', [{ key, qty: 2 }]);
  assert.equal(board().sellable, 72);
  D.saveVanBack(day, rider, 'Van stock rider', [{ key, good: 7, leaked: 1 }]);
  assert.equal(board().sellable, 79, 'add only the good packets physically counted back');
  D.saveShelfCount([{ id, qty: 78 }]);
  assert.equal(board().closing, 78, 'the final shelf count remains the closing stock');
}
{
  D.setRole('admin');
  const day = D.workDay(), rider = 9492;
  const pid = D.saveProduct({ name: 'Delivery add-on test', code: 'DELIVERY-ADD-ON', unit: '1', category: 'Dairy', price: 10, mrp: 15, stock: 40, low_at: 0 });
  const curdId = D.saveProduct({ name: 'Delivery add-on curd', code: 'DELIVERY-ADD-ON-CURD', unit: '1', category: 'Dairy', price: 15, mrp: 20, stock: 10, low_at: 0 });
  D.saveRetailer({ name: 'Delivery add-on shop', code: 'DELIVERY-ADD-ON-SHOP', phone: '', area: '', route: 'Delivery Add-on Van', route_days: 127, route_seq: 1, opening_due: 0, credit_limit: 0 });
  const shop = D.retailers().find((row) => row.code === 'DELIVERY-ADD-ON-SHOP')!;
  const product = D.products().find((row) => row.id === pid)!;
  const curd = D.products().find((row) => row.id === curdId)!;
  const requested = [{ product, qty: 8 }, { product: curd, qty: 2 }];
  D.setRequest(shop.id, day, requested);
  const original = D.placeOrder(shop.id, requested, '');
  D.assignOrders([original], rider, 'Add-on rider');
  D.giveLoad(day, rider, 'Add-on rider', [
    { key: `p${pid}`, product_id: pid, name: product.name, unit: product.unit, per_crate: 0, qty: 10 },
    { key: `p${curdId}`, product_id: curdId, name: curd.name, unit: curd.unit, per_crate: 0, qty: 2 },
  ], [], true);
  D.setRole('delivery', rider);
  assert.equal(D.myVanExtra(day).get(`p${pid}`), 2);
  const onVan = () => D.riderVanStock(day, rider);
  const vanLine = () => onVan().lines.find((line) => line.key === `p${pid}`)!;
  assert.deepEqual([onVan().total, vanLine().pending], [12, 8], 'the van still carries orders awaiting delivery');
  assert.throws(() => D.markDelivered(original, {}, rider, null, D.UNSOLD, [{ product, qty: 3 }]), /Only 2 extra/);
  assert.equal(D.deliveryOf(original), null, 'an excessive add-on leaves the original delivery open');
  assert.deepEqual(D.dispatchOrders(day, rider).map((row) => row.id), [original]);
  const line = D.orderLines(original).find((item) => item.product_id === pid)!;
  const curdLine = D.orderLines(original).find((item) => item.product_id === curdId)!;
  assert.throws(() => D.markDelivered(original, { [line.id]: 9 }, rider, null, D.UNSOLD, [{ product, qty: 2 }]), /kept must be/);
  assert.deepEqual(D.dispatchOrders(day, rider).map((row) => row.id), [original], 'an invalid delivery rolls back the extra bill');
  D.markDelivered(original, { [line.id]: 7, [curdLine.id]: 0 }, rider, null, D.UNSOLD, [{ product, qty: 2 }]);
  const addOn = D.dispatchOrders(day, rider).find((row) => row.note === D.VAN_NOTE)!;
  assert.equal(addOn.lines[0].qty, 2);
  assert.ok(D.deliveryOf(original) && D.deliveryOf(addOn.id));
  assert.equal(D.orderLines(original).find((item) => item.id === line.id)?.left, 7);
  assert.equal(D.orderLines(original).find((item) => item.id === curdLine.id)?.left, 0, 'the full curd line can come back while adding another product');
  assert.deepEqual([onVan().total, vanLine().good, vanLine().pending], [3, 1, 0], 'unsold packets stay on the van');
  assert.equal(D.myVanExtra(day).get(`p${pid}`), 1, 'the refused good packet is available for another shop');
  D.setRole('admin');
  D.returnFromVan(day, rider, 'Add-on rider', [{ key: `p${pid}`, qty: 1 }]);
  assert.equal(onVan().total, 2, 'a packet handed back early is removed from the van balance');
  D.saveVanBack(day, rider, 'Add-on rider', [{ key: `p${pid}`, good: 0, leaked: 0 }]);
  assert.deepEqual(onVan(), { lines: [], total: 0, handedBack: true });
}
{
  D.setRole('admin');
  D.setWorkDay(Date.now());
  const pid = D.saveProduct({ name: 'Ops edit test', code: 'OPS-EDIT-TEST', unit: '1', category: 'Dairy', price: 20, mrp: 25, stock: 10, low_at: 0 });
  const product = D.products().find((p) => p.id === pid)!;
  const shop = D.retailers().find((r) => r.name === 'Ram Stores')!;
  const id = D.placeOrder(shop.id, [{ product, qty: 4 }], '');
  const at = D.order(id)!.created_at, [line] = D.orderLines(id);
  D.setRole('ops', 9);
  D.setEditor('Ops tester');
  assert.equal(D.orderBlock(D.order(id)!), '');
  const change = { at, lines: [{ itemId: line.id, qty: 3, price: 21 }] };
  assert.throws(() => D.editOrder(id, { ...change, at: at - 60_000 }), /change the order date/);
  D.editOrder(id, change);
  assert.equal(D.order(id)!.total, 63);
  assert.equal(D.products().find((p) => p.id === pid)!.stock, 7);
  assert.equal(D.editsOf(id)[0].by_name, 'Ops tester');
  assert.match(D.orderBlock({ ...D.order(id)!, gst_no: 'TEST/001' }), /GST invoice/);
  // 1.46.24: ops may also change and delete a delivered bill with returns
  const stock = () => D.products().find((p) => p.id === pid)!.stock, due = () => D.retailer(shop.id)!.due, due0 = due();
  D.markDelivered(id, { [line.id]: 2 }, 9); // kept 2 of 3
  assert.equal(stock(), 8);
  assert.throws(() => D.editOrder(id, { at, lines: [{ itemId: line.id, qty: 0.5, price: 21 }] }), /already came back/);
  D.editOrder(id, { at, lines: [{ itemId: line.id, qty: 5, price: 20 }] });
  assert.equal(stock(), 6); // 5 billed, 1 back
  D.syncSql.run('UPDATE orders SET created_at = ? WHERE id = ?', at - 864e5, id); // a previous day: frozen for ops
  assert.throws(() => D.deleteOrder(id), /frozen|closed/);
  assert.throws(() => D.editOrder(id, { at: at - 864e5, lines: change.lines }), /frozen|closed/);
  D.syncSql.run("UPDATE orders SET created_at = ?, gst_no = 'TEST/001' WHERE id = ?", at, id);
  assert.throws(() => D.deleteOrder(id), /GST invoice/);
  D.syncSql.run("UPDATE orders SET gst_no = '' WHERE id = ?", id);
  D.setRole('delivery', 6);
  assert.throws(() => D.editOrder(id, change), /cannot do this/);
  assert.throws(() => D.deleteOrder(id), /cannot do this/);
  D.setRole('ops', 9);
  D.deleteOrder(id);
  assert.equal(D.order(id), null);
  assert.equal(D.deliveryOf(id), null);
  assert.equal(stock(), 10, 'stock as if the bill was never made');
  assert.equal(due(), Math.round((due0 - 63) * 100) / 100, 'its return credit goes with it');
}
{
  // 24-Dec-2026, Gold 500 ml: bills made at 05:48, morning check, then four bills deleted and three made again. The stock must not take them twice.
  D.setRole('admin'); D.setWorkDay(Date.now());
  const pid = D.saveProduct({ name: 'Rebill test', code: 'REBILL-TEST', unit: '500 ml', category: 'Milk', price: 34, mrp: 36, stock: 548, low_at: 0 });
  const p = () => D.products().find((x) => x.id === pid)!, stock = () => p().stock, shop = D.retailers().find((r) => r.name === 'Ram Stores')!;
  const board = () => D.stockPointBoard(D.workDay()).rows.find((r) => r.id === pid)!.sellable;
  const count = () => D.syncSql.first("SELECT id, counted FROM stock_moves WHERE kind = 'mcount' AND product_id = ?", pid);
  const bill = (qty: number, early = true) => {
    const id = D.placeOrder(shop.id, [{ product: p(), qty }], '');
    if (early) D.syncSql.run('UPDATE orders SET created_at = created_at - 5000 WHERE id = ?', id);
    return id;
  };
  D.syncSql.run('UPDATE stock_moves SET created_at = created_at - 10000 WHERE product_id = ?', pid); // the opening stock came first
  const [big, ...gone] = [479, 30, 4, 20, 4].map((q) => bill(q));
  D.saveShelfCount([{ id: pid, qty: 11, receivedCount: 190 }], true);
  assert.equal(stock(), 11);
  D.syncSql.run('UPDATE stock_moves SET created_at = created_at - 1000 WHERE id = ?', count().id); // the check was minutes before the new bills
  D.setRole('ops', 9);
  for (const id of gone) D.deleteOrder(id);
  assert.equal(stock(), 69, 'deleted bills from before the check are back in stock');
  for (const q of [24, 4, 20]) bill(q, false);
  const last = bill(10, false);
  assert.equal(stock(), 11, 'made again: taken once');
  assert.equal(board(), 11, 'the stock point table agrees');
  D.markDelivered(last, { [D.orderLines(last)[0].id]: 5 }, 9);
  assert.equal(stock(), 16, 'the live case: 16, not -42');
  D.deleteOrder(last); // a bill made after the check: its packets come back once, the check is not touched
  assert.equal(stock(), 21);
  const [l] = D.orderLines(big), at = D.order(big)!.created_at;
  D.editOrder(big, { at, lines: [{ itemId: l.id, qty: 470, price: l.price }] });
  assert.equal(stock(), 30, 'an earlier bill cut by 9');
  D.editOrder(big, { at, lines: [{ itemId: l.id, qty: 480, price: l.price }] });
  assert.equal(stock(), 20, 'and raised by 10');
  D.editOrder(big, { at, lines: [{ itemId: l.id, qty: 480, price: l.price + 1 }] });
  assert.equal(stock(), 20, 'a rate change moves no stock');
  assert.throws(() => D.editOrder(big, { at, lines: [{ itemId: l.id, qty: 501, price: l.price }] }), /Not enough stock/);
  assert.equal(stock(), 20); assert.equal(D.orderLines(big)[0].qty, 480, 'nothing half saved');
  // the same when a shop's order changes and its bill follows it: less, more, and nothing at all
  {
    const day = D.workDay();
    D.saveRetailer({ name: 'Rebill shop', phone: '', area: '', code: '', opening_due: 0, credit_limit: 0, route: 'Rebill Van', route_days: 127, route_seq: 0 });
    const sid = D.retailers().find((r) => r.name === 'Rebill shop')!.id;
    const b = D.placeOrder(sid, [{ product: p(), qty: 6 }], '');
    D.syncSql.run('UPDATE orders SET created_at = created_at - 5000 WHERE id = ?', b); // before the check, which was saved without it
    D.syncSql.run('UPDATE stock_moves SET counted = counted - 6 WHERE id = ?', count().id);
    const go = (qty: number) => D.setRequest(sid, day, qty ? [{ product: p(), qty }] : [], 1, !qty).kind;
    assert.equal(go(6), 'same'); assert.equal(stock(), 14);
    assert.equal(go(2), 'updated'); assert.equal(stock(), 18);
    assert.equal(go(9), 'updated'); assert.equal(stock(), 11);
    assert.equal(go(0), 'removed'); assert.equal(stock(), 20);
  }
  // a check typed as a plain shelf count (no received quantity) stays exactly what was counted
  D.syncSql.run('UPDATE stock_moves SET received_count = NULL WHERE id = ?', count().id);
  const counted = count().counted;
  D.deleteOrder(big);
  assert.equal(count().counted, counted); assert.equal(stock(), 20);
}
{ // 26-Dec-2026: a line read with another product's code never puts that code on the product it goes to; the bill is compared with its stock
  D.setRole('admin'); D.setWorkDay(Date.now());
  const half = D.saveProduct({ name: 'Codetest 24x500 ml Pouch', code: 'ZZLCP01', unit: '500 ml', category: 'Milk', price: 34, mrp: 36, stock: 0, low_at: 0 }), litre = D.saveProduct({ name: 'Codetest 12x1 L Pouch', code: 'ZZLCP02', unit: '1 L', category: 'Milk', price: 67, mrp: 72, stock: 0, low_at: 0 });
  D.receiveBill({ bill_no: 'CODETEST1', supplier: 'GCMMF (Amul)', bill_date: '', total: 100 }, [{ productId: half, units: 48, cost: 33, billName: 'Codetest 24x500 ml Pouch', billCode: 'ZZLCP02' }, { productId: litre, units: 36, cost: 66, billName: 'Codetest 12x1 L Pouch', billCode: 'ZZLCP02' }]);
  assert.deepEqual([half, litre].map((i) => { const p = D.products().find((x) => x.id === i)!; return [p.code, p.stock]; }), [['ZZLCP01', 48], ['ZZLCP02', 36]]);
  assert.deepEqual(D.receivedLines(0).get('CODETEST1')!.map((l) => [l.product_id, l.qty]).sort(), [[half, 48], [litre, 36]].sort());
  D.deletePurchase((D.syncSql.all("SELECT id FROM purchases WHERE bill_no = 'CODETEST1'") as { id: number }[])[0].id); for (const i of [half, litre]) D.deleteProduct(i);
}
{ // 25-Dec-2026: the stock point login's own cash, with the admin's tick
  D.setRole('admin'); D.setWorkDay(Date.now());
  assert.throws(() => { D.setRole('stock', 9031); D.addCashMove('deposit', 'x', 'BOI', 1); });
  assert.equal(D.canRecordOwnCash(), false); D.setRole('admin'); D.setCashHandoverEnabled(9031, true);
  D.setRole('stock', 9031); assert.equal(D.canRecordOwnCash(), true);
  assert.throws(() => D.addCashMove('deposit', 'Somebody else', 'BOI', 1), /only from your own/);
  assert.throws(() => D.addCashMove('deposit', D.editorName(), 'BOI', 1e9), /exceeds your cash/);
  D.setRole('ops', 9032); assert.equal(D.canRecordOwnCash(), false); D.setRole('admin'); D.setCashHandoverEnabled(9031, false);
}
{ // 25-Dec-2026: a rider left with no load typed and a shop wants more than its bill
  D.setRole('admin'); D.setWorkDay(Date.now());
  const day = D.workDay(), pid = D.saveProduct({ name: 'No load test', code: 'NOLOAD', unit: '500 ml', category: 'Milk', price: 30, mrp: 32, stock: 40, low_at: 0 }), key = `p${pid}`;
  const p = () => D.products().find((x) => x.id === pid)!;
  const mk = (name: string) => { D.saveRetailer({ name, phone: '', area: '', code: '', opening_due: 0, credit_limit: 0, route: 'Noload Van', route_days: 0, route_seq: 1 }); return D.retailers().find((r) => r.name === name)!.id; };
  const [a, b, c] = [mk('Noload A'), mk('Noload B'), mk('Noload C')];
  D.setRouteRider('Noload Van', { id: 9020, name: 'Early rider' });
  for (const r of [a, b, c]) D.setRequest(r, day, [{ product: p(), qty: 10 }]);
  const [oa, ob, oc] = [a, b, c].map((r) => D.placeOrder(r, [{ product: p(), qty: 10 }], ''));
  const van = () => D.riderVanStock(day, 9020).lines.find((l) => l.key === key), back = () => D.vanBackPlan(day, 9020)[0].lines.find((l) => l.key === key)!.expected;
  const todo = () => D.loadsToType(day).filter((x) => x.uid === 9020).map((x) => [x.typed, x.lines[0].qty]);
  assert.deepEqual(todo(), [], 'not left yet: the usual Load to riders step');
  const line = (o: number) => D.orderLines(o)[0].id;
  D.setRole('delivery', 9020);
  D.markDelivered(oa, { [line(oa)]: 6 }, 9020, null, D.UNSOLD, []);
  assert.deepEqual([van()!.available, back()], [4, 4], 'only what a shop gave back is extra');
  assert.deepEqual(todo(), [[false, 30]], 'already delivering: the stock point is asked to type the load');
  assert.throws(() => D.vanSale(b, [{ product: p(), qty: 5 }]), /Only 4 extra/);
  D.syncSql.run('UPDATE products SET stock = 0 WHERE id = ?', pid); // the shelf shows nothing free; the packets are on the van all the same
  D.vanSale(b, [{ product: p(), qty: 3 }]);
  assert.deepEqual([van()!.available, van()!.good, back()], [1, 21, 1], 'a packet given to a shop cannot be given twice');
  assert.throws(() => D.vanSale(b, [{ product: p(), qty: 2 }]), /Only 1 extra/);
  D.setRole('stock', 9021); D.typeLoad(day, 9020, 'Early rider', [{ key, product_id: pid, name: 'x', unit: '', per_crate: 0, qty: 38 }]);
  assert.deepEqual([van()!.available, todo()], [9, []], 'load typed (8 more than billed): the rider can give them');
  D.setRole('delivery', 9020); D.vanSale(c, [{ product: p(), qty: 9 }]); assert.deepEqual([van()!.available, back()], [0, 0]);
  D.setRole('admin'); void ob; void oc;
}
{
  // 24-Dec-2026: new orders after the vans are done, given to anyone (Satish 9011 has no route; ops 9012). Murthy = 9010 has the route.
  D.setRole('admin'); D.setWorkDay(Date.now());
  const day = D.workDay(), pid = D.saveProduct({ name: 'Second trip test', code: 'TRIP2', unit: '450 g', category: 'Curd', price: 30, mrp: 32, stock: 100, low_at: 0 });
  const p = () => D.products().find((x) => x.id === pid)!, key = `p${pid}`;
  const mk = (name: string, route = 'Trip Van') => { D.saveRetailer({ name, phone: '', area: '', code: '', opening_due: 0, credit_limit: 0, route, route_days: 0, route_seq: 1 }); return D.retailers().find((r) => r.name === name)!.id; };
  const [a, b, c, walk] = [mk('Trip A'), mk('Trip B'), mk('Trip C'), mk('Trip none', '')];
  D.setRouteRider('Trip Van', { id: 9010, name: 'Route rider' });
  const satish = { id: 9011, name: 'Spare rider' }, ops = { id: 9012, name: 'Ops person' };
  D.setRole('ops', 9012); D.saveShelfCount([{ id: pid, qty: 100, receivedCount: 100 }], true);
  D.syncSql.run('UPDATE stock_moves SET created_at = created_at - 1000 WHERE product_id = ?', pid);
  D.setRequest(a, day, [{ product: p(), qty: 20 }]); D.setRequest(b, day, [{ product: p(), qty: 15 }]);
  assert.equal(D.riderGone(a), null, 'still here: nothing to ask');
  D.riderLeaving(day, 9010, 'Route rider', []);
  assert.equal(D.riderGone(a)?.id, 9010, 'left: ask who delivers'); assert.equal(D.riderGone(walk), null);
  const load = (uid: number, name: string, qty: number) => D.typeLoad(day, uid, name, [{ key, product_id: pid, name: 'x', unit: '', per_crate: 0, qty }]);
  load(9010, 'Route rider', 35);
  const todo = () => D.loadsToType(day).filter((x) => x.uid >= 9010 && x.uid <= 9012).map((x) => [x.uid, x.typed, x.lines[0].qty]);
  assert.deepEqual(todo(), [], 'load typed as ordered: nothing to type');
  const need = (uid: number) => D.loadPlan(day).find((x) => x.uid === uid)?.expected.find((l) => l.key === key)?.qty ?? 0;
  const card = (uid: number) => D.riderBoard(day).find((x) => x.uid === uid)!, mine = (uid: number) => D.dispatchOrders(day, uid);
  const openB = mine(9010).find((o) => o.retailer_id === b)!; D.markDelivered(mine(9010).find((o) => o.retailer_id === a)!.id, {}, 9010);
  const n1 = D.placeOrder(c, [{ product: p(), qty: 10 }], 'before 4', undefined, false, satish), n2 = D.placeOrder(a, [{ product: p(), qty: 5 }], '', undefined, false, satish);
  assert.deepEqual([D.order(n1)!.assigned_to, D.order(n1)!.note, D.order(n2)!.note], [9011, 'New order: before 4', 'New order']);
  assert.deepEqual([need(9010), need(9011)], [35, 15], 'each has only its own packets');
  assert.deepEqual(card(9010).changes, [], 'the route rider is not short'); assert.equal(card(9010).billDiffs.length, 0, 'orders and bills agree');
  assert.deepEqual(todo(), [[9011, false, 15]], 'a new order: the stock point types its load');
  D.riderLeaving(day, 9010, 'Route rider', []); D.assignByRoute(day);
  assert.equal(D.order(n1)!.assigned_to, 9011, 'not given back to the route rider');
  assert.equal(load(9011, 'Spare rider', 15).short.length, 0);
  assert.deepEqual(card(9011).changes, []);
  D.setRole('stock', 9013); // the stock point login too, but only with somebody chosen
  assert.throws(() => D.placeOrder(c, [{ product: p(), qty: 1 }], ''), /cannot do this/); assert.throws(() => D.assignOrders([n1], 0, ''), /Choose who/);
  { // 25-Dec-2026: the order first, its rider when it is loaded: meanwhile it is nobody's, and never the route rider's
    const n0 = D.placeOrder(c, [{ product: p(), qty: 2 }], '', undefined, false, D.AT_LOADING), wait = () => D.ordersToLoad(day).filter((o) => o.id === n0).length;
    assert.deepEqual([D.order(n0)!.assigned_to, wait(), need(9010), need(9011)], [0, 1, 35, 15], 'in nobody\'s load yet');
    D.setRole('ops', 9012); D.riderLeaving(day, 9010, 'Route rider', []); D.assignByRoute(day); assert.equal(D.order(n0)!.assigned_to, 0); assert.deepEqual(card(9010).changes, []);
    D.setRole('stock', 9013); D.assignOrders([n0], 9011, 'Spare rider'); assert.deepEqual([wait(), need(9011)], [0, 17]); assert.deepEqual(todo(), [[9011, true, 2]], 'now its load is typed');
    D.setRole('ops', 9012); D.deleteOrder(n0); D.setRequest(c, day, [], D.nextOrderNo(c, day) - 1, true); D.setRole('stock', 9013);
  }
  assert.deepEqual(todo(), []); D.assignOrders([n1], 9010, 'Route rider'); assert.deepEqual(todo(), [[9010, true, 10]], 'a bill added to a load already typed');
  D.assignOrders([openB.id], 9012, 'Ops person'); assert.deepEqual(todo().filter((x) => x[0] === 9012), [[9012, false, 15]], 'a bill moved to somebody with no load'); D.assignOrders([openB.id], 9010, 'Route rider');
  D.assignOrders([n1], 9012, 'Ops person'); assert.equal(D.order(n1)!.assigned_to, 9012); D.assignOrders([n1], 9011, 'Spare rider');
  D.deleteOrder && assert.throws(() => D.deleteOrder(n1), /cannot do this/); D.setRole('ops', 9012);
  const w = D.placeOrder(walk, [{ product: p(), qty: 3 }], '', undefined, false, ops);
  assert.deepEqual([D.order(w)!.counter, D.order(w)!.assigned_to], [0, 9012], 'a shop with no route can be sent to as well');
  D.riderLeaving(day, 9011, 'Spare rider', []); assert.equal(D.order(w)!.assigned_to, 9012);
  // a new order already typed in Today's orders is not counted twice when its bill is made
  D.setRequest(a, day, [{ product: p(), qty: 4 }], D.nextOrderNo(a, day));
  const n3 = D.placeOrder(a, [{ product: p(), qty: 6 }], '', undefined, false, ops);
  assert.equal(D.billMismatches(day).filter((x) => x.name.startsWith('Trip')).length, 0, 'ordered 4, 6 sent: 2 more ordered');
  D.markDelivered(w, {}, 9012); D.markDelivered(n3, {}, 9012);
  D.setRole('delivery', 9011); D.markDelivered(n1, {}, 9011); D.markDelivered(n2, { [D.orderLines(n2)[0].id]: 3 }, 9011);
  D.setRole('ops', 9012); D.markDelivered(openB.id, {}, 9010);
  D.saveVanBack(day, 9010, 'Route rider', [{ key, good: 0, leaked: 0 }]); D.saveVanBack(day, 9011, 'Spare rider', [{ key, good: 2, leaked: 0 }]);
  const row = D.stockPointBoard(day).rows.find((r) => r.id === pid)!;
  assert.deepEqual([p().stock, row.sellable], [100 - 35 - 10 - 3 - 3 - 6, 43], 'stock and the stock point table agree');
  D.setRole('admin');
}
{
  // Stock history explains a morning check (24-Dec-2026, curd 450 g): on shelf 289, already billed 127, free 162. Ajay (5) loads at the godown.
  const day = Math.floor((Date.now() + 5.5 * 3600e3) / 86400e3) * 86400e3 - 5.5 * 3600e3 - 86400e3, h = (x: number) => day + x * 3600e3, PID = 990001;
  let sq = 0;
  const put = (t: string, k: any, d: any) => pool.query("INSERT INTO desk_rows(t, k, d, ts, deleted, seq) VALUES ($1, $2, $3, 1, false, nextval('desk_row_seq')) ON CONFLICT (t, k) DO UPDATE SET d = EXCLUDED.d, deleted = false", [t, String(k), JSON.stringify(d)]);
  const mv = (kind: string, qty: number, at: number, counted: number | null = null, received_count: number | null = null) => { const id = 990100 + sq++; return put('stock_moves', id, { id, product_id: PID, kind, qty, created_at: at, counted, reason: '', received_count }).then(() => id); };
  const bill = async (rider: number, qty: number, at: number) => { const id = 990200 + sq++; await put('orders', id, { id, retailer_id: 1, created_at: at, assigned_to: rider }); await put('order_items', id, { id, order_id: id, product_id: PID, qty }); return id; };
  const check = async () => (await api('GET', `/history/stock?product=${PID}&days=5`, undefined, tok)).entries.filter((e: any) => e.type === 'mcount').at(-1);
  await put('products', PID, { id: PID, name: 'History curd', unit: '450 g' }); await put('settings', 'gcmmf_direct', { k: 'gcmmf_direct', v: '5' });
  await mv('count', 154, h(-0.001), 154); await mv('recv', 288, h(5.5));
  await bill(5, 152, h(5.8)); await bill(6, 77, h(5.8)); await bill(7, 50, h(5.8));
  const mc = await mv('mcount', 0, h(6.3), 162, 135);
  await bill(6, 28, h(8)); // after the check: not in it
  let e = await check();
  assert.deepEqual(e.morning, { opening: 154, received: 135, adj: 0, shelf: 289, billed: 127, returned: 0, other: 0, free: 162 });
  assert.equal(e.qty, -1, '1 less than the bill'); assert.equal(e.rider, undefined);
  await mv('adj', -4, h(5.9)); await put('returns', 990900, { id: 990900, product_id: PID, qty: 3, retailer_id: 1, restock: 1, created_at: h(6), order_id: null });
  e = await check();
  assert.deepEqual(e.morning, { opening: 154, received: 135, adj: -4, shelf: 285, billed: 127, returned: 3, other: 1, free: 162 }, 'what the entries do not explain is shown as other');
  await put('stock_moves', mc, { id: mc, product_id: PID, kind: 'mcount', qty: 0, created_at: h(6.3), counted: 162, reason: '' });
  assert.equal((await check()).morning, undefined, 'a plain shelf count has no parts');
}
{
  // 25-Dec-2026: all of a milk billed, 3 fewer came: the morning check saves (stock −3 = bills to cut) and does not stop the other products
  D.setRole('admin'); D.setWorkDay(Date.now());
  const day = D.workDay(), mk = (name: string) => D.saveProduct({ name, code: name.replace(/ /g, ''), unit: '1 L', category: 'Milk', price: 30, mrp: 32, stock: 40, low_at: 0 });
  const [full, okay] = [mk('Short Milk Test'), mk('Other Milk Test')], P = (id: number) => D.products().find((x) => x.id === id)!;
  D.saveRetailer({ name: 'Short Milk Shop', phone: '', area: '', code: '', opening_due: 0, credit_limit: 0, route: 'Short Milk Van', route_days: 0, route_seq: 9 });
  const shop = D.retailers().find((r) => r.name === 'Short Milk Shop')!.id;
  const bill = D.placeOrder(shop, [{ product: P(full), qty: 40 }], ''); assert.equal(P(full).stock, 0);
  D.setRole('stock', 9013);
  D.saveShelfCount([{ id: full, qty: -3, receivedCount: 37, reason: 'Short from GCMMF' }, { id: okay, qty: 40, receivedCount: 40 }], true);
  assert.deepEqual([P(full).stock, P(okay).stock, D.shelfCountsOn(day, true).filter((c) => c.product_id === full || c.product_id === okay).length], [-3, 40, 2]);
  const row = D.stockPointBoard(day).rows.find((r) => r.id === full)!; assert.equal(row.sellable, -3, 'the table says the same');
  assert.throws(() => D.saveShelfCount([{ id: full, qty: -1 }], true), /0 or more/); assert.throws(() => D.saveShelfCount([{ id: full, qty: -1 }]), /0 or more/);
  D.setRole('ops', 9012); const [ln] = D.orderLines(bill); D.editOrder(bill, { at: D.order(bill)!.created_at, lines: [{ itemId: ln.id, qty: 38, price: ln.price }] }); assert.equal(P(full).stock, -1, 'bill cut by 2');
  D.setRequest(shop, day, [{ product: P(full), qty: 37 }]); assert.equal(P(full).stock, 0, 'or the shop\'s order: right again');
  D.setRole('admin');
}
{
  // 27-Dec-2026: realised profit high in the morning, low in the evening. (1) a guess from the orders never takes more than the bill leaves;
  // (2) packets the morning check finds over the bill wait for that product's final count
  assert.equal(D.godownTook(588, 588, 492, 24), 468, 'ordered 588, billed 492, 24 on the shelf: 468, nothing extra');
  assert.equal(D.godownTook(160, 160, 180, 39), 141, 'ordered 160, billed 180, 39 on the shelf: 141, nothing extra');
  assert.equal(83 + 210 + D.godownTook(197, 197, 360 + 24, 210) - 347, 120, 'one extra crate typed: opening + bill + extra - sales');
  assert.equal(D.godownTook(120, 120, 180, 39), 120, 'less than the bill leaves: as ordered, the shortage shows');
  assert.equal(D.godownTook(588, 0, 492, 24), 588, 'typed or counted at the godown: as it is');
  assert.equal(D.godownTook(500, 100, 492, 24), 468, 'two riders: only the guessed part is cut');
  assert.equal(D.godownTook(20, 20, 0, 0), 20, 'no bill yet');
  D.setRole('admin'); D.setWorkDay(Date.now());
  const day = D.workDay(), id = D.saveProduct({ name: 'Wait Milk Test', code: 'WMT', unit: '1 L', category: 'Milk', price: 30, mrp: 32, cost: 25, stock: 40, low_at: 0 });
  const pl = () => D.dayTally(day).pl, a = pl(), near = (x: number, y: number, m: string) => assert.ok(Math.abs(x - y) < 0.01, `${m}: ${x} / ${y}`);
  D.saveShelfCount([{ id, qty: 50, receivedCount: 10, reason: 'Extra from GCMMF' }], true);
  const b = pl(); near(b.realised, a.realised, 'morning extra is not profit yet'); near(b.stockWait.value - a.stockWait.value, 250, 'shown as waiting');
  const less = D.saveProduct({ name: 'Wait Milk Less', code: 'WML', unit: '1 L', category: 'Milk', price: 30, mrp: 32, cost: 25, stock: 40, low_at: 0 });
  D.saveShelfCount([{ id: less, qty: 38, receivedCount: 0, reason: 'Short from GCMMF' }], true); near(pl().realised, a.realised - 50, 'a shortage counts at once');
  D.saveShelfCount([{ id, qty: 47 }]);
  const c = pl(); near(c.realised - a.realised, 125, 'after the final count: +10 -3 at 25, less the shortage'); near(c.stockWait.value, a.stockWait.value, 'nothing waits');
}
{
  // 27-Dec-2026 (client): the whole GCMMF load is on the godown rider's van; he gives the stock point the rest, which loads the others. Who is short?
  D.setRole('admin'); D.setWorkDay(Date.now());
  const day = D.workDay(), id = D.saveProduct({ name: 'Trail Gold', code: 'TRG', unit: '500 ml', category: 'Milk', price: 34, mrp: 35, cost: 33, stock: 1, low_at: 0 });
  const P = () => D.products().find((p) => p.id === id)!;
  const mk = (name: string, route: string) => { D.saveRetailer({ name, phone: '', area: '', code: '', opening_due: 0, credit_limit: 0, route, route_days: 127, route_seq: 1 }); return D.retailers().find((r) => r.name === name)!.id; };
  const far = mk('Trail Far Shop', 'Trail Godown Van'), near = mk('Trail Near Shop', 'Trail Auto');
  D.setRouteRider('Trail Godown Van', { id: 8701, name: 'Trail Godown' }); D.setRouteRider('Trail Auto', { id: 8702, name: 'Trail Auto Rider' }); D.setDirectRider(8701, true);
  D.receiveBill({ bill_no: 'TRG-1', supplier: 'GCMMF', bill_date: D.dayKey(day), total: 1 }, [{ productId: id, units: 528 }]);
  const want = new Map<number, number>(), bill = (shop: number, uid: number, name: string, qty: number) => { want.set(shop, (want.get(shop) ?? 0) + qty); D.syncSql.run('DELETE FROM requests WHERE retailer_id = ?', shop); D.syncSql.run('INSERT INTO requests(k, retailer_id, product_id, qty, updated_at, by_name) VALUES (?,?,?,?,?,?)', D.dayKey(day), shop, id, want.get(shop)!, Date.now(), 'x'); const o = D.placeOrder(shop, [{ product: P(), qty }], ''); D.syncSql.run('UPDATE orders SET assigned_to = ?, assigned_name = ? WHERE id = ?', uid, name, o); return o; };
  bill(far, 8701, 'Trail Godown', 343);
  const g = D.directLoads(day); assert.equal(g.total.get(id), 343);
  const took = D.godownTook(343, 343, 528 + 24, 207); assert.equal(took, 343);
  D.setRole('stock', 9013);
  D.saveShelfCount([{ id, qty: 1 + 207 + took - 343, receivedCount: 207, reason: 'Extra from GCMMF' }], true);
  D.saveGcmmfSent(day, [{ id, x: 24, g: 343, t: took }]);
  D.typeLoad(day, 8702, 'Trail Auto Rider', [{ key: `p${id}`, product_id: id, name: P().name, unit: P().unit, per_crate: 0, qty: 95 }]);
  D.setRole('admin');
  for (const o of D.dispatchOrders(day, 8702).filter((x) => x.retailer_id === near)) D.deleteOrder(o.id);
  bill(near, 8702, 'Trail Auto Rider', 92); D.setRole('stock', 9013);
  const row = () => D.shortTrail(day).rows.find((r) => r.id === id)!, by = (k: string) => row().steps.find((x) => x.kind === k)!.short;
  assert.deepEqual([by('godown'), by('rider'), by('shelf')], [2, null, null], 'sent 552 - shops 343 - given 207 = 2 short; the rest not counted yet');
  D.saveVanBack(day, 8702, 'Trail Auto Rider', [{ key: `p${id}`, good: 2, leaked: 0 }]); assert.equal(by('rider'), 1, 'loaded 95, shops 92, back 2');
  D.setRole('admin'); bill(far, 8701, 'Trail Godown', 11); // a later order of his shop comes from the stock point
  assert.equal(D.directLoads(day).total.get(id), 343, 'not on the godown van'); assert.equal(by('godown'), 2);
  const should = 1 + 207 - 95 + 2 - 11; assert.ok(row().steps.find((x) => x.kind === 'shelf')!.text.includes(`Should be ${should}`), row().steps.map((x) => x.text).join(' | '));
  D.saveShelfCount([{ id, qty: should - 1 }]); assert.equal(by('shelf'), 1, 'stock point 1 short');
  assert.ok(D.checks(day).some((c) => c.title === 'Who is short' && c.ok === false));
  D.saveGcmmfSent(day, [{ id, x: -24, g: 999, t: took }]); assert.equal(D.gcmmfSent(day).get(id)!.g, 343, 'the first check\'s orders are kept'); assert.equal(by('godown'), -46);
  D.setRole('delivery', 8702); assert.throws(() => D.saveGcmmfSent(day, []), /cannot do this/); D.setRole('admin'); D.setDirectRider(8701, false);
}
{ // 1.46.62: extra / short crates typed right after the bill: the stock follows at once, the return stock count still has the last word, nothing twice
  D.setRole('admin', 9); D.setWorkDay(Date.now());
  const day = D.workDay(), mk = (name: string) => D.saveProduct({ name, code: name.slice(-5), unit: '500 ml', category: 'Milk', price: 34, mrp: 35, cost: 30, stock: 10, low_at: 0 });
  const a = mk('Crate More A'), b = mk('Crate Less B'), c = mk('Crate None C'), off = mk('Not On Bill D'), st = (id: number) => D.products().find((p) => p.id === id)!.stock;
  D.receiveBill({ bill_no: 'CRX-1', supplier: 'GCMMF', bill_date: D.dayKey(day), total: 1 }, [a, b, c].map((productId) => ({ productId, units: 240 })));
  const pending = D.shelfCountsOn(day, true).length, pr = () => D.dayTally(day).pl, r0 = pr();
  const row = (id: number) => D.gcmmfExtraList(day).find((r) => r.id === id);
  assert.equal(row(a)!.x, null, 'nothing typed yet'); assert.equal(row(off), undefined);
  D.setRole('stock', 9013); D.saveGcmmfExtra(day, [{ id: a, x: 24 }, { id: b, x: -24 }, { id: c, x: 0 }]);
  assert.deepEqual([st(a), st(b), st(c)], [274, 226, 250], 'stock changes at once');
  const board = (id: number) => D.stockPointBoard(day).rows.find((r) => r.id === id)!; assert.deepEqual([board(a).sellable, board(b).sellable], [264, 216], 'the stock point table too (without the 10 corrected in today)');
  D.saveGcmmfExtra(day, [{ id: a, x: 48 }]); assert.equal(st(a), 298, 'typed again = the new figure'); D.saveGcmmfExtra(day, [{ id: a, x: 24 }]); assert.equal(st(a), 274);
  assert.equal(D.shelfCountsOn(day, true).length, pending, 'not a return stock count'); assert.equal(D.countsSaved(day, true).has(a), false);
  assert.throws(() => D.saveGcmmfExtra(day, [{ id: off, x: 24 }]), /not on the GCMMF bill/); assert.throws(() => D.saveGcmmfExtra(day, [{ id: b, x: -999 }]), /bill has only 240/); assert.equal(st(b), 226);
  D.setRole('delivery', 8702); assert.throws(() => D.saveGcmmfExtra(day, []), /cannot do this/); D.setRole('admin', 9);
  const r1 = pr(); assert.ok(Math.abs(r1.realised - r0.realised + 24 * 30) < 0.01, 'short from GCMMF counts at once, extra waits for the final count');
  D.saveShelfCount([{ id: a, qty: 270, receivedCount: 260, reason: 'Not traceable' }], true); assert.equal(st(a), 270, 'the count is the stock: 10 + 260');
  D.saveGcmmfSent(day, [{ id: a, x: 24, g: 0, t: 0 }]); assert.equal(D.gcmmfSent(day).get(a)!.b, 1); assert.equal(row(a)!.x, 24);
  assert.equal(D.shelfCountsOn(day, true).find((x) => x.product_id === a)!.diff, -4, 'only what is really missing');
  D.saveGcmmfExtra(day, [{ id: a, x: 20 }]); assert.equal(st(a), 270, 'what was counted stays'); assert.equal(D.gcmmfSent(day).get(a)!.x, 20);
  D.saveShelfCount([{ id: a, qty: 270 }]); assert.ok(Math.abs(pr().realised - r1.realised - 20 * 30) < 0.01, 'after the final count: +24 - 4, once');
  D.setDirectRider(8701, true); const step = () => D.shortTrail(day).rows.find((r) => r.id === a)!.steps.find((x) => x.kind === 'godown')!.short; assert.equal(step(), 0, 'sent 260, given 260');
  assert.equal(D.shortTrail(day).rows.find((r) => r.id === b)!.steps.find((x) => x.kind === 'godown')!.short, null, 'not counted yet: nobody is short'); D.setDirectRider(8701, false);
}
{ // 1.46.62: cash with people, banks and GCMMF counted from a fresh date; the days before read as they did
  D.setRole('admin', 9); D.setWorkDay(Date.now());
  const day = D.workDay(), eve = D.daysBefore(day + 432e5, 1), r2 = (n: number) => Math.round(n * 100) / 100;
  const shop = (D.saveRetailer({ name: 'Fresh Start Shop', phone: '', area: '', code: '', opening_due: 0, credit_limit: 0, route: 'Fresh', route_days: 127, route_seq: 1 }), D.retailers().find((r) => r.name === 'Fresh Start Shop')!.id);
  const ins = (id: number, at: number, amount: number, by: string) => D.syncSql.run("INSERT INTO payments(id, retailer_id, amount, mode, note, created_at, by_name) VALUES (?,?,?,'Cash','',?,?)", id, shop, amount, at, by);
  ins(991001, eve + 36e6, 700, 'Start Rider'); ins(991002, day + 1000, 300, 'Start Rider');
  const who = (d: number) => D.cashLedger(d).people.find((p) => p.name === 'Start Rider')!, old = D.cashLedger(eve).total, trail = D.moneyTrail(eve, 1).gap, b0 = D.bookFrom('BOI'), g0 = D.bookFrom('GCMMF');
  assert.equal(who(day).collected, 300); assert.equal(D.moneyTiles(day).set, false);
  D.saveMoneyStart(day, { 'Start Rider': 250, 'Never Paid': 0 }, { BOI: -1500 });
  assert.deepEqual([who(day).opening, who(day).collected, who(day).closing], [250, 300, 550], 'typed + since, not December'); assert.equal(D.cashLedger(eve).total, old, 'the day before as it was'); assert.equal(D.moneyTrail(eve, 1).gap, trail);
  const t = D.moneyTiles(day); assert.equal(t.cash.opening, 250); assert.equal(r2(t.cash.opening + t.cash.inn - t.cash.out), t.cash.now);
  const boi = t.book.find((x) => x.acct === 'BOI')!; assert.deepEqual([boi.start!.k, boi.start!.amount], [D.dayKey(eve), -1500]); assert.equal(boi.expected, r2(-1500 + boi.since!.inn - boi.since!.out + boi.since!.adj));
  const m = D.moneyTrail(day); assert.equal(m.from, day); assert.equal(m.open, 250); assert.ok(D.trailPays(day).every((p) => p.at >= day));
  assert.ok(D.trailPays(day, D.CASH_FROM).some((p) => p.id === 991001), 'the shops\' payments still go back to December');
  const was = D.oldMoney(day, 'Start Rider')!; assert.equal(was.start, D.dayKey(day)); assert.ok(was.rows.some((r) => r.amount === 700 && /^Shops/.test(r.text))); assert.ok(was.rows.every((r) => r.at < day)); assert.equal(D.oldMoney(eve), null);
  assert.equal(D.oldMoney(day)!.rows.length, D.allTransfers().filter((x) => x.at < day).length, 'every older entry is there');
  const gap = m.gap; D.addCashMove('deposit', 'Start Rider', 'BOI', 550); assert.equal(who(day).closing, 0); assert.equal(D.moneyTrail(day).gap, gap, 'sent on: no gap'); assert.equal(D.moneyTiles(day).cash.now, r2(t.cash.now - 550));
  D.setRole('ops', 4); assert.throws(() => D.saveMoneyStart(day, {}, {}), /cannot do this|admin/i); D.setRole('admin', 9); assert.throws(() => D.saveMoneyStart(day + 864e5 * 2, {}, {}), /up to today/);
  D.syncSql.run("DELETE FROM settings WHERE k = 'cash_start'"); D.syncSql.run('DELETE FROM payments WHERE id IN (991001, 991002)'); D.syncSql.run("DELETE FROM transfers WHERE from_acct = 'Start Rider'"); D.syncSql.run('DELETE FROM days WHERE k = ?', 'banks ' + D.dayKey(eve));
  for (const [a, v] of [['BOI', b0], ['GCMMF', g0]]) { D.syncSql.run('DELETE FROM settings WHERE k = ?', 'book_from ' + a); if (v) D.syncSql.run('INSERT INTO settings(k, v) VALUES (?, ?)', 'book_from ' + a, v); }
}
{ // 1.46.62: one person holds the money; each night's count against the last count + the entries since
  D.setRole('admin', 9); D.setWorkDay(Date.now());
  const day = D.workDay(), eve = D.daysBefore(day + 432e5, 1), P = 'Night Ops'; D.syncSql.run("INSERT OR REPLACE INTO settings(k, v) VALUES ('upi_person', ?)", P);
  const shop = D.retailers().find((r) => r.name === 'Fresh Start Shop')!.id, pay = (id: number, at: number, amount: number, by: string, mode = 'Cash', to = '') => D.syncSql.run("INSERT INTO payments(id, retailer_id, amount, mode, note, created_at, by_name, upi_to) VALUES (?,?,?,?,'',?,?,?)", id, shop, amount, mode, at, by, to);
  assert.equal(D.nightMoney(day).sum, null, 'first night: nothing to compare with');
  D.syncSql.run('INSERT INTO days(k, closed_at, by_name, summary) VALUES (?,?,?,?)', `money ${D.dayKey(eve)} 0`, eve, 'x', JSON.stringify({ who: P, cash: 1000, acct: 4000 }));
  pay(992001, day + 1000, 2000, P); pay(992002, day + 2000, 3000, 'x', 'UPI', P); pay(992003, day + 3000, 700, 'Night Rider'); pay(992004, day + 4000, 900, 'x', 'UPI', 'BOI');
  let n = D.nightMoney(day); assert.equal(n.who, P); assert.deepEqual([n.sum!.start, n.sum!.shops, n.sum!.should], [5000, 5000, 10000], 'UPI to BOI is not with the person');
  assert.equal(n.others.find((x) => x.name === 'Night Rider')!.amount, 700); D.addCashMove('handover', 'Night Rider', P, 700); D.addBankToPerson('BOI', P, 1300); D.addCashMove('gcmmf', P, '', 6000);
  n = D.nightMoney(day); assert.ok(!n.others.some((x) => x.name === 'Night Rider')); assert.equal(n.sum!.should, 6000, '5000 + 5000 + 700 + 1300 - 6000');
  D.setRole('ops', 4); D.saveNightCount(day, 1500, 4200); n = D.nightMoney(day); assert.equal(n.done!.cash, 1500); assert.equal(n.nights[0].diff, -300, 'short 300'); assert.equal(n.nights.at(-1)!.diff, null);
  D.addCashMove('gcmmf', P, '', 300); assert.equal(D.nightMoney(day).nights[0].diff, 0, 'an entry typed after the count explains it'); assert.equal(D.nightMoney(day).done!.acct, 4200, 'the count stays as typed');
  { const was = new Set(D.expensesOn(day).map((e) => e.id)), s0 = D.nightMoney(day).sum!; D.addExpense(day, 'Diesel', 250, '', 'Cash'); D.addExpense(day, 'Diesel', 90, '', 'BOI');
    const s1 = D.nightMoney(day).sum!; assert.deepEqual([s1.spent - s0.spent, s0.should - s1.should], [250, 250], 'diesel paid in cash comes off, paid from BOI does not'); for (const e of D.expensesOn(day)) if (!was.has(e.id)) D.deleteExpense(e.id); }
  assert.throws(() => D.saveNightCount(day, -1, 0), /both amounts/); D.setRole('delivery', 8702); assert.throws(() => D.saveNightCount(day, 1, 1), /cannot do this/); D.setRole('admin', 9);
  D.syncSql.run('DELETE FROM payments WHERE id BETWEEN 992001 AND 992004'); D.syncSql.run('DELETE FROM transfers WHERE from_acct IN (?, ?) OR to_acct = ?', P, 'Night Rider', P); D.syncSql.run("DELETE FROM days WHERE k LIKE 'money %'"); D.syncSql.run("DELETE FROM settings WHERE k = 'upi_person'");
}
{ // 1.46.49: a statement uploaded: missing lines entered on their own day; a payment entered without its payer is named, not entered twice
  D.setRole('admin', 9); D.setWorkDay(Date.now());
  const day = D.workDay(), k = D.dayKey(day), r2 = (n: number) => Math.round(n * 100) / 100, line = (i: number, amount: number, text: string, what = 'bank') => ({ i, k, amount, text, ref: `REF00${i}77`, bill: '', what }) as any;
  const st = (kind: string, lines: any[], opening: number, closing: number) => ({ kind, from: k, to: k, lines, opening, closing, skipped: 0 }) as any;
  const exp = (a: string) => D.balanceBook(day).find((x) => x.acct === a)!.expected!;
  D.saveStatement('Central Bank', day - 864e5, 1000); D.setBookFrom('Central Bank', day - 864e5); const e0 = exp('Central Bank');
  D.addTransfer(4321.5, 'GCMMF', 'GCMMF ledger 140999: payer not named', Date.now(), '', 'out'); assert.equal(exp('Central Bank'), e0, 'no payer: no bank moves');
  const s1 = st('bank', [line(1, 9000, 'DEP BY SELF'), line(2, -4321.5, 'NEFT GCMMF'), line(3, -11.8, 'SMS CHRG')], 1000, r2(1000 + 9000 - 4321.5 - 11.8));
  assert.deepEqual(D.statementMatch('Central Bank', s1).missing.map((l) => l.i), [1, 2, 3]);
  assert.deepEqual(s1.lines.map((l: any) => D.statementGuess('Central Bank', l)), ['', 'GCMMF', 'Bank charges']);
  assert.throws(() => D.enterStatementLine('Central Bank', s1.lines[0], ''), /Choose/);
  const n0 = D.allTransfers().length, x0 = D.statementMatch('Central Bank', s1).extra.length; // entries of the checks above
  D.enterStatementLine('Central Bank', s1.lines[0], D.SHOPS_UPI); assert.equal(D.enterStatementLine('Central Bank', s1.lines[1], 'GCMMF'), 'payer named'); D.enterStatementLine('Central Bank', s1.lines[2], 'Bank charges');
  assert.equal(D.allTransfers().length, n0 + 1, 'the GCMMF payment is not entered twice');
  const m = D.statementMatch('Central Bank', s1), b = D.statementBalance('Central Bank', s1); assert.deepEqual([m.missing.length, m.extra.length], [0, x0]); assert.equal(r2(b.amount! - b.expected!), r2(1000 - e0), 'only what was different before is left');
  assert.equal(b.before, 0, 'the balance before the statement agrees');
  assert.throws(() => D.enterStatementLine('BOI', line(4, -4321.5, 'NEFT GCMMF'), 'GCMMF'), /already entered/);
  D.setRole('delivery', 8702); assert.throws(() => D.enterStatementLine('BOI', line(5, 10, ''), 'Interest'), /login|cannot/i); D.setRole('admin', 9);
}
{ // 1.46.63: an uploaded statement: the sure lines go in by themselves on their own (frozen, closed) day, doubtful ones and typed entries stay
  D.setRole('admin', 9); D.setWorkDay(Date.now()); const DAY1 = 864e5, day = D.workDay(), yk = D.dayKey(day - 3 * DAY1), y = day - 3 * DAY1 + 12 * 36e5;
  for (const x of D.allTransfers()) if (x.to_acct === 'Central Bank' && D.dayKey(x.at) === yk) D.deleteTransfer(x.id); // left by the checks above
  D.saveMoneyStart(day - 4 * DAY1, {}, { 'Central Bank': 1000 }); D.addTransfer(777, 'Central Bank', 'typed', y, 'Collection', 'deposit'); D.addTransfer(640, 'GCMMF', 'GCMMF ledger 88: payer not named', y, '', 'out'); D.saveStatement('BOI', day - 3 * DAY1, 55);
  const ln = (i: number, amount: number, text: string, k = yk) => ({ i, k, amount, text, ref: '', bill: '', what: 'bank' }) as any;
  const st = { kind: 'bank', bank: 'Central Bank', tail: '4321', from: yk, to: yk, opening: 1000, closing: 3000, skipped: 0, lines: [ln(0, 900, 'NEFT/AX1/UTIB/PHONEPE'), ln(1, -5.9, 'Charges:NEFT/1'), ln(2, -640, 'NEFT/GCMMF LTD'), ln(3, 2500, 'BY CASH'), ln(4, -5000, 'SOMEBODY CHARGES'), ln(5, 777, 'UPI/A')] } as any;
  assert.equal(D.statementOwner('Central Bank', st), 'ask'); D.setRole('ops', 9); D.keepStatementOwner('Central Bank', st); assert.equal(D.statementOwner('Central Bank', st), 'ok');
  assert.deepEqual([D.statementOwner('Central Bank', { ...st, tail: '9999' }), D.statementOwner('BOI', st), D.statementOwner('BOI', { ...st, bank: 'other' }), D.statementOwner('Central Bank', { ...st, tail: '' })], ['other', 'other', 'other', 'ask']);
  const typed = JSON.stringify(D.allTransfers().filter((t) => t.note === 'typed')), n0 = D.allTransfers().length;
  assert.throws(() => D.addTransfer(5, 'Central Bank', '', y, 'Collection', 'deposit'), /frozen|closed/, 'by hand a past day stays frozen');
  const scan = D.statementAuto('Central Bank', { ...st, lines: [st.lines[0]] }, { scan: true }); assert.deepEqual([scan.done.length, scan.kept], [0, null], 'a scan: its first line and its closing are looked at by a person');
  const a = D.statementAuto('Central Bank', st); assert.deepEqual(a.done.map((x) => [x.line.i, x.as, x.how]), [[0, D.SHOPS_UPI, 'entered'], [1, 'Bank charges', 'entered'], [2, 'GCMMF', 'payer named']]); assert.equal(a.kept, 3000);
  assert.deepEqual(D.statementMatch('Central Bank', st).missing.map((l) => l.i), [3, 4], 'cash without a name and a large charge are asked'); assert.equal(D.allTransfers().length, n0 + 1); assert.equal(JSON.stringify(D.allTransfers().filter((t) => t.note === 'typed')), typed);
  assert.equal(D.statementsOf('BOI').find((x) => x.k === yk)!.amount, 55, 'the other bank\'s balance of that night stays');
  const again = D.statementAuto('Central Bank', { ...st, closing: 3100 }); assert.deepEqual([again.done.length, again.kept, D.statementsOf('Central Bank').find((x) => x.k === yk)!.amount], [0, null, 3000], 'sent again: nothing twice, the kept balance stays');
  const tk = D.dayKey(day); assert.equal(D.statementAuto('Central Bank', { ...st, from: tk, to: tk, lines: [ln(0, 1, 'x', tk)] }).kept, null, 'today is not over');
  D.addTransfer(300, 'Central Bank', '', Date.now(), 'Collection', 'deposit'); assert.equal(D.statementAuto('Central Bank', { ...st, from: tk, to: tk, lines: [ln(0, 310, 'NEFT/AX2/UTIB/PHONEPE', tk)] }).done.length, 0, 'typed with another amount: asked, not entered twice');
  const ok = D.dayKey(day - 5 * DAY1); assert.equal(D.statementAuto('Central Bank', { ...st, from: ok, to: ok, lines: [ln(0, 12, 'NEFT/AX3/UTIB/PHONEPE', ok)] }).done.length, 0, 'before the start day nothing goes in by itself');
  D.setRole('delivery', 8702); assert.throws(() => D.statementAuto('Central Bank', st)); D.setRole('admin', 9);
}
{ // 1.46.50: a shop's route is one of the routes there are; ops may change a route's rider
  D.setRole('ops', 9); const nr = (name: string, route: string, seq: number) => { D.saveRetailer({ name, phone: '', area: '', code: name, opening_due: 0, credit_limit: 0, route, route_days: 127, route_seq: seq }); return D.retailers().find((r) => r.name === name)!; };
  const a = nr('Beat A', 'Hill Auto', 4), b = nr('Beat B', '  hill   AUTO ', D.nextStop('Hill Auto'));
  assert.deepEqual([a.route, b.route, b.route_seq], ['Hill Auto', 'Hill Auto', 5], 'another spelling is not a new route'); assert.equal(D.sameRoute(' New  Beat '), 'New Beat');
  D.setRouteRider('Hill Auto', { id: 8601, name: 'Hill rider' }); assert.equal(D.routeRider('Hill Auto')!.id, 8601);
  assert.throws(() => D.setPointPerson({ id: 8601, name: 'x' }), /login|admin/i, 'who runs the stock point: admin only');
  D.setRouteRider('Hill Auto', null); assert.equal(D.routeRider('Hill Auto'), null); D.setRole('admin', 9);
}
{ // 1.46.52: the stock point enters what a shop paid: off the due, UPI not in its cash, cash in it, only with the admin's tick
  D.setRole('admin', 9); D.setWorkDay(Date.now()); const day = D.workDay(), shop = D.retailers()[0], was = shop.due, n0 = D.recentPays(shop.id).length;
  D.setCollectsAll(77, false); D.setRole('stock', 77); D.setEditor('Desk'); assert.throws(() => D.addShopPay(shop.id, 50, { mode: 'UPI', to: 'BOI' }));
  D.setRole('admin', 9); D.setCollectsAll(77, true); D.setRole('stock', 77); const cash = () => D.cashLedger(day).people.find((p) => p.name === 'Desk')?.closing ?? 0, c0 = cash();
  assert.throws(() => D.addShopPay(shop.id, 0, { mode: 'UPI', to: 'BOI' })); assert.throws(() => D.addShopPay(shop.id, 50, { mode: 'UPI', to: ' ' }));
  D.addShopPay(shop.id, 50, { mode: 'UPI', to: 'BOI' }); const p = D.recentPays(shop.id).find((x) => x.by === 'Desk')!;
  assert.deepEqual([D.recentPays(shop.id).length, p.mode, p.upi_to, p.amount], [n0 + 1, 'UPI', 'BOI', 50]); assert.equal(Math.round((was - D.retailer(shop.id)!.due) * 100), 5000); assert.equal(cash(), c0);
  D.addShopPay(shop.id, 30, { mode: 'Cash', to: '' }); assert.equal(Math.round((cash() - c0) * 100), 3000, 'cash it took is with it'); const pc = D.recentPays(shop.id).find((x) => x.by === 'Desk' && x.mode === 'Cash')!;
  assert.throws(() => D.deletePayment(p.id), 'add only'); D.setRole('admin', 9); D.deletePayment(p.id); D.deletePayment(pc.id); D.setCollectsAll(77, false); D.setEditor('');
}
{ // 1.46.59: the daily report shows what each screen shows; nobody below ops can make it
  D.setRole('admin', 9); D.setWorkDay(Date.now()); const day = D.workDay(), r = D.dailyReport(day), pl = D.dayTally(day).pl, b = D.dayBook(day), m = D.moneyTrail(day), due = D.duesSplit(day), c = (v: number) => Math.round(v * 100);
  assert.deepEqual([r.bills, c(r.sales), c(r.own.billProfit), c(r.own.expected), c(r.own.realised)], [b.orders, c(b.sales - b.returns), c(pl.sold), c(pl.book), c(pl.realised)]);
  assert.deepEqual([c(r.collected), c(r.cash + r.upi + r.other), c(r.own.ways.reduce((a, x) => a + x.amount, 0)), c(r.due), c(r.own.held)], [c(m.today.paid), c(m.today.paid), c(m.today.paid), c(due.prev + due.today), c(m.held)]);
  assert.equal(c(r.own.gap ?? 0), Math.abs(m.gap) < D.TRAIL_OK ? 0 : c(m.gap)); const now = D.shortPeople(day).people; assert.equal(r.people.length, now.length);
  for (const p of now) { const q = r.people.find((x) => x.who === p.who && x.lines.length === p.lines.length)!; assert.ok(q, p.who); assert.deepEqual(q.lines.map((x) => x.short), p.lines.map((x) => x.short)); assert.ok(q.waiting <= p.waiting); }
  for (const role of ['delivery', 'stock', 'partner', 'checker'] as const) { D.setRole(role, 77); assert.throws(() => D.dailyReport(day), undefined, role); } D.setRole('admin', 9);
}
{ // 1.46.51: shortage and excess per person, one record a day, carried forward from 1 January to the month end; a rider sees only the own
  D.setRole('admin', 9); D.setWorkDay(Date.now()); const day = D.workDay(), J = D.SHORT_FROM;
  const live = D.shortPeople(day), tr = D.shortTrail(day); D.recordShort(day);
  assert.deepEqual(D.shortRecorded(day)?.people ?? [], live.people); assert.equal(D.recordShort(day), false, 'the same again: nothing written');
  for (const p of live.people) { const st = tr.rows.flatMap((r) => r.steps).filter((x) => x.uid === p.uid);
    assert.equal(p.short, Math.round(st.reduce((a, x) => a + Math.max(0, x.short ?? 0), 0) * 1000) / 1000); assert.equal(p.waiting, st.filter((x) => x.short == null).length); }
  for (const b of D.stockPointBoard(day).rows.filter((x) => x.finalCounted)) assert.ok(tr.rows.find((r) => r.id === b.id)?.steps.some((x) => x.uid === 0), 'a counted product always has its stock point line');
  const put = (t: number, people: any[]) => D.syncSql.run('INSERT OR REPLACE INTO days(k, closed_at, by_name, summary) VALUES (?,?,?,?)', `short ${D.dayKey(t)} 0`, t, 'x', JSON.stringify({ people, gcmmf: { typed: true, extra: 0, short: 0 } }));
  const one = (uid: number, short: number, more: number, waiting = 0) => ({ uid, who: `R${uid}`, kind: 'rider', short, more, loss: short * 30, gain: more * 30, waiting, lines: [] });
  put(J - 864e5, [one(1, 50, 0)]); put(J, [one(1, 4, 0), one(2, 0, 1)]); put(J + 2 * 864e5, [one(1, 1, 2, 1)]); put(J + 31 * 864e5, [one(1, 3, 0)]);
  assert.equal(D.shortMonth(J - 1).started, false, 'nothing is added up before 1 January');
  const m = D.shortMonth(J + 2 * 864e5), r1 = m.people.find((p) => p.uid === 1)!;
  assert.deepEqual(r1.days.map((x) => [x.net, x.balance]), [[-120, -120], [30, -90]], 'carried forward day by day'); assert.deepEqual([r1.short, r1.more, r1.loss, r1.gain, r1.balance, r1.notCounted], [5, 2, 150, 60, -90, 1]);
  assert.equal(m.people.find((p) => p.uid === 2)!.balance, 30);
  assert.deepEqual(D.shortMonth(J + 31 * 864e5).people.map((p) => p.balance), [-90], 'a new month starts at 0');
  D.setRole('delivery', 1); assert.deepEqual([D.seesShort(1), D.seesShort(2), D.seesShort(0)], [true, false, false]); assert.equal(D.recordShort(day), false, 'a rider writes no record');
  D.setRole('stock', 3); assert.equal(D.seesShort(2), true); D.setRole('admin', 9); D.syncSql.run("DELETE FROM days WHERE k LIKE 'short %'");
}
{ // 1.46.56: the shops behind one rider's figure add up to the "shops N" of the page; a rider sees only the own
  D.setRole('admin', 9); D.setWorkDay(Date.now()); const day = D.workDay(), pid = D.products()[0].id, [a, b, c] = D.retailers().slice(0, 3), U = 8701;
  const bill = (id: number, shop: number, qty: number, at: number, note = '') => { D.syncSql.run("INSERT INTO orders(id, retailer_id, total, note, created_at, assigned_to, assigned_name) VALUES (?,?,0,?,?,?,'Test rider')", id, shop, note, at, U);
    D.syncSql.run("INSERT INTO order_items(id, order_id, product_id, name, qty, price) VALUES (?,?,?,'x',?,1)", id, id, pid, qty); };
  const ids = [977001, 977002, 977003, 977004, 977005]; bill(ids[0], a.id, 24, day + 1000); bill(ids[1], a.id, 5, day + 2000, D.VAN_NOTE); bill(ids[2], b.id, 12, day + 1000); bill(ids[3], b.id, 12, day - 864e5 + 1000); bill(ids[4], c.id, 7, day - 864e5 + 1000);
  const L = D.shortShops(day, U, pid), of = (id: number) => L.find((x) => x.shop === id)!;
  assert.deepEqual([of(a.id).qty, of(a.id).van, of(b.id).qty, of(b.id).last, of(c.id).qty, of(c.id).last], [29, 5, 12, 12, 0, 7], 'today, extra, the time before, and a shop left out today');
  assert.equal(L.reduce((t, x) => t + x.qty, 0), 41); assert.equal(L.at(-1)!.qty, L.at(-1)!.last, 'the same as before comes last');
  D.setRole('delivery', 1); assert.equal(D.shortShops(day, U, pid).length, 0, 'not another rider'); D.setRole('admin', 9);
  for (const id of ids) { D.syncSql.run('DELETE FROM order_items WHERE id = ?', id); D.syncSql.run('DELETE FROM orders WHERE id = ?', id); }
}
{ // 1.46.57: one bill, two riders. Whatever was typed and in whichever order, the stock and everybody's shortage come out as the packets really went
  D.setRole('admin', 9); D.setEditor('Check'); D.setWorkDay(Date.now()); const day = D.workDay(), G = 8711, A = 8712, B = 8713, N: Record<number, string> = { [G]: 'Part Godown', [A]: 'Part Auto', [B]: 'Part Bike' };
  const wasDirect = [...D.directRiders()]; wasDirect.forEach((u: number) => D.setDirectRider(u, false));
  const mk = (name: string, route: string) => { D.saveRetailer({ name, phone: '', area: '', code: '', opening_due: 0, credit_limit: 0, route, route_days: 127, route_seq: 1 }); return D.retailers().find((r) => r.name === name)!.id; };
  const shops: Record<number, number> = { [G]: mk('Part Far Shop', 'Part Godown Van'), [A]: mk('Part Near Shop', 'Part Auto'), [B]: mk('Part Bike Shop', 'Part Bike') }, two = mk('Part Two Places', 'Part Godown Van');
  for (const [u, r] of [[G, 'Part Godown Van'], [A, 'Part Auto'], [B, 'Part Bike']] as const) D.setRouteRider(r, { id: u, name: N[u] });
  D.setDirectRider(G, true);
  const own: Record<number, number> = { [G]: 300, [A]: 90, [B]: 40 }; let n = 0;
  for (const [from, to] of [[A, G], [A, B], [G, B], [G, A]] as const) for (let c = 0; c < 32; c++) {
    const [late, aTyped, bTyped, confirmed, again] = [1, 2, 4, 8, 16].map((b) => !!(c & b)); if (again && !(confirmed && late)) continue;
    const id = D.saveProduct({ name: `Part Milk ${++n}`, code: `PRT${n}`, unit: '500 ml', category: 'Milk', price: 34, mrp: 35, cost: 33, stock: 0, low_at: 0 }), P = () => D.products().find((p) => p.id === id)!, key = `p${id}`;
    D.setRole('admin', 9); D.receiveBill({ bill_no: `PRT-${n}`, supplier: 'GCMMF', bill_date: D.dayKey(day), total: 1 }, [{ productId: id, units: 528 }]);
    const ids: number[] = [], bill = (shop: number, uid: number, qty: number) => { D.syncSql.run('INSERT OR REPLACE INTO requests(k, retailer_id, product_id, qty, updated_at, by_name) VALUES (?,?,?,?,?,?)', D.dayKey(day), shop, id, qty, Date.now(), 'x'); const o = D.placeOrder(shop, [{ product: P(), qty }], ''); D.syncSql.run('UPDATE orders SET assigned_to = ?, assigned_name = ? WHERE id = ?', uid, N[uid], o); ids.push(o); return o; };
    for (const u of [G, A, B]) bill(shops[u], u, own[u]);
    const o = bill(two, from, 30), took: Record<number, number> = { ...own }; took[from] += 20; took[to] += 10;
    const part = () => { D.setRole('admin', 9); D.saveBillPart(o, { id: to, name: N[to] }, [{ id, qty: 10 }]); };
    const confirm = () => { D.setRole('delivery', G); D.confirmLoad(day, D.riderLoad(day, G).rows.map((r) => ({ key: r.key, name: r.name, unit: r.unit, loaded: r.loaded, got: r.loaded }))); D.setRole('admin', 9); D.syncSql.run('UPDATE days SET closed_at = closed_at - 1 WHERE k = ?', `load ${D.dayKey(day)} ${G}`); };
    if (!late) part(); if (confirmed) confirm();
    const gave = 528 - took[G], dl = D.directLoads(day).total.get(id) ?? 0, all = 300 + 90 + 40 + 30, tag = `${N[from]} -> ${N[to]} ${JSON.stringify({ late, aTyped, bTyped, confirmed, again })}`;
    D.setRole('stock', 9); D.saveShelfCount([{ id, qty: gave + dl - all, receivedCount: gave, reason: '' }], true); D.saveGcmmfSent(day, [{ id, x: 0, g: dl, t: dl }]);
    if (aTyped) D.typeLoad(day, A, N[A], [{ key, product_id: id, name: P().name, unit: P().unit, per_crate: 0, qty: took[A] }]);
    if (bTyped) D.typeLoad(day, B, N[B], [{ key, product_id: id, name: P().name, unit: P().unit, per_crate: 0, qty: took[B] }]);
    if (late) { while (Date.now() <= D.loadPlan(day).reduce((m, x) => Math.max(m, x.c?.at ?? 0), 0)); part(); if (again) confirm(); }
    D.setRole('stock', 9); for (const u of [A, B]) D.saveVanBack(day, u, N[u], [{ key, good: 0, leaked: 0 }]);
    const steps = () => D.shortTrail(day).rows.find((r) => r.id === id)!.steps, left = gave - took[A] - took[B];
    assert.equal(D.stockPointBoard(day).rows.find((r) => r.id === id)!.sellable, left, `stock: ${tag}`);
    assert.deepEqual(steps().filter((x) => x.short != null && x.short !== 0).map((x) => x.text), [], `nobody is short: ${tag}`); assert.ok(steps().find((x) => x.uid === 0)!.text.includes(`Should be ${left}`), tag);
    if (n === 1) { // the bill stays whole; the lists show who gave what; the limits
      D.setRole('admin', 9); assert.equal(D.order(o)!.total, 30 * 34); assert.equal(D.dispatchOrders(day).filter((x) => x.retailer_id === two).length, 1);
      const q = (u: number) => D.shortShops(day, u, id).find((x) => x.shop === two)?.qty; assert.deepEqual([q(G), q(A)], [10, 20]);
      assert.throws(() => D.saveBillPart(o, { id: G, name: N[G] }, [{ id, qty: 31 }]), /only 30/); assert.throws(() => D.saveBillPart(o, { id: A, name: N[A] }, [{ id, qty: 5 }]), /already/); assert.throws(() => D.saveBillPart(o, { id: G, name: N[G] }, [{ id, qty: -1 }]));
      D.setRole('delivery', G); assert.throws(() => D.saveBillPart(o, { id: G, name: N[G] }, [{ id, qty: 5 }]), /cannot do this/); D.setRole('admin', 9);
      D.saveBillPart(o, { id: G, name: N[G] }, []); assert.equal(D.billPart(D.order(o)!), null); assert.deepEqual([q(G), q(A)], [undefined, 30], 'taken back: the whole bill is its rider\'s');
      part(); D.syncSql.run('UPDATE orders SET assigned_to = ? WHERE id = ?', G, o); assert.deepEqual([q(G), q(A)], [30, undefined], 'the whole bill moved to that rider: nothing to share');
    }
    D.setRole('admin', 9); for (const x of ids) D.deleteOrder(x); D.syncSql.run('DELETE FROM requests WHERE product_id = ?', id);
    D.syncSql.run("DELETE FROM days WHERE k LIKE 'given %' OR k LIKE 'back %' OR k LIKE 'load %' OR k LIKE 'part %' OR k LIKE 'gcmmf %'"); D.notifyChanged();
  }
  D.setDirectRider(G, false); for (const r of ['Part Godown Van', 'Part Auto', 'Part Bike']) D.setRouteRider(r, null); wasDirect.forEach((u: number) => D.setDirectRider(u, true)); D.setEditor('');
}
{ // 1.46.58: the return stock saved again after a shop gave packets back: they are in that count and in what the van brought back, and count once
  D.setRole('admin', 9); D.setWorkDay(Date.now()); const day = D.workDay(), U = 8721, id = D.saveProduct({ name: 'Twice Milk', code: 'TWM', unit: '500 ml', category: 'Milk', price: 34, mrp: 35, cost: 33, stock: 0, low_at: 0 }), key = `p${id}`, P = () => D.products().find((p) => p.id === id)!;
  D.saveRetailer({ name: 'Twice Shop', phone: '', area: '', code: '', opening_due: 0, credit_limit: 0, route: 'Twice Auto', route_days: 127, route_seq: 1 }); const shop = D.retailers().find((r) => r.name === 'Twice Shop')!.id;
  D.setRouteRider('Twice Auto', { id: U, name: 'Twice rider' }); D.receiveBill({ bill_no: 'TWM-1', supplier: 'GCMMF', bill_date: D.dayKey(day), total: 1 }, [{ productId: id, units: 60 }]);
  const o = D.placeOrder(shop, [{ product: P(), qty: 40 }], ''); D.syncSql.run("UPDATE orders SET assigned_to = ?, assigned_name = 'Twice rider' WHERE id = ?", U, o);
  D.typeLoad(day, U, 'Twice rider', [{ key, product_id: id, name: P().name, unit: P().unit, per_crate: 0, qty: 50 }]);
  D.addOrderReturn(o, { [D.orderLines(o)[0].id]: 5 }, 'Returned good', true); while (Date.now() <= D.db.getFirstSync<{ t: number }>('SELECT MAX(created_at) t FROM returns')!.t);
  D.saveShelfCount([{ id, qty: 60 - 40 + 5, receivedCount: 60 }], true); const left = () => D.stockPointBoard(day).rows.find((r) => r.id === id)!.sellable;
  assert.equal(left(), 10, '60 - 50 on the van'); D.saveVanBack(day, U, 'Twice rider', [{ key, good: 15, leaked: 0 }]); assert.equal(left(), 25, 'and 15 brought back, the 5 among them');
  D.deleteOrder(o); D.syncSql.run('DELETE FROM days WHERE k LIKE ?', `% ${U}`); D.setRouteRider('Twice Auto', null); D.notifyChanged();
}
{ // 1.46.55: the final count typed twice, on two devices: the one saved last is the closing and the next opening, whatever the device's number
  D.setRole('admin', 9); D.setWorkDay(Date.now()); const day = D.workDay(), end = day + 864e5 - 1, pid = D.products()[0].id, dev = D.deviceNo();
  D.syncSql.run("DELETE FROM stock_moves WHERE kind = 'count' AND product_id = ? AND created_at >= ? AND created_at < ?", pid, day, day + 864e5);
  const put = (id: number, n: number, saved: number) => D.syncSql.run("INSERT INTO stock_moves(id, product_id, kind, qty, created_at, counted, reason, saved_at) VALUES (?, ?, 'count', 0, ?, ?, '', ?)", id, pid, end, n, saved);
  put(977e9 + 1, 100, Date.now() - 9e6); put(3e9 + 977001, 72, Date.now() - 1e6); D.notifyChanged();
  const stock = () => D.products().find((p) => p.id === pid)!.stock;
  assert.equal(stock(), 72, 'stock = the later count'); assert.equal(D.countsSaved(day).get(pid)!.counted, 72); assert.equal(D.lastCounts().get(pid)!.counted, 72); assert.equal(D.stockPointBoard(day).rows.find((r) => r.id === pid)!.closing, 72);
  assert.ok(!D.finalCountGaps(day).some((g) => g.id === pid)); assert.equal(D.deviceNo(), dev);
  D.syncSql.run('DELETE FROM stock_moves WHERE id IN (?, ?)', 977e9 + 1, 3e9 + 977001); D.notifyChanged();
}
{ // 1.46.51: the morning count is named after the godown rider
  D.setRole('admin', 9); const was = [...D.directRiders()]; was.forEach((u: number) => D.setDirectRider(u, false)); assert.equal(D.returnStock(), 'Godown return stock');
  D.setRouteRider('Hill Auto', { id: 8699, name: 'Hill rider' }); D.setDirectRider(8699, true); assert.equal(D.returnStock(), 'Hill return stock');
  D.setDirectRider(8699, false); D.setRouteRider('Hill Auto', null); was.forEach((u: number) => D.setDirectRider(u, true));
}
console.log('db ok');
await pool.query('TRUNCATE desk_rows, desk_devices, desk_sessions, desk_users RESTART IDENTITY CASCADE');
process.exit(0);
