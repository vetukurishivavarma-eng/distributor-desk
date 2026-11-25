// The REAL src/db.ts (expo-sqlite swapped for node:sqlite) doing normal app actions, then synced to a second phone through the real server.
// Run: scripts/db-check.sh   (needs tsx outside the project and a throwaway Postgres; see the script)
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
const { TABLES_SQL, TRIGGERS_SQL } = await import('../src/schema.ts');
await new Promise<void>((r) => (server.listening ? r() : server.once('listening', r)));
const base = `http://127.0.0.1:${(server.address() as any).port}`;
await pool.query('TRUNCATE desk_rows, desk_devices, desk_sessions, desk_users RESTART IDENTITY CASCADE');
const api = async (m: string, p: string, body?: any, tok?: string) => {
  const r = await fetch(base + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j: any = await r.json(); if (!r.ok) throw new Error(`${r.status} ${j.error}`); return j;
};
const tok = (await api('POST', '/auth/setup', { username: 'boss', password: 'secret1' })).token;
const tr = { push: (changes: any) => api('POST', '/sync/push', { changes }, tok), pull: (since: number) => api('GET', `/sync/pull?since=${since}&limit=500`, undefined, tok) };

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

// roles in the data layer
D.setRole('delivery');
assert.throws(() => D.placeOrder(r1.id, [{ product: T, qty: 1 }], ''), /cannot do this/);
D.addPayment(r1.id, 1, 'Cash', ''); // delivery may collect
D.setRole('ops');
assert.throws(() => D.setBiz({ name: 'x', phone: '', gstin: '', address: '', upi: '' }), /Admin only/);
console.log('db ok');
await pool.query('TRUNCATE desk_rows, desk_devices, desk_sessions, desk_users RESTART IDENTITY CASCADE');
process.exit(0);
