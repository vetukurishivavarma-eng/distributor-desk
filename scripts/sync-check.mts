// Sync end-to-end: simulated phones (node:sqlite, the real schema + triggers + engine) against the real server on a throwaway Postgres.
// Run: DATABASE_URL=postgres://postgres@127.0.0.1:5544/desk npx tsx scripts/sync-check.mts   (tsx is not a project dependency)
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
process.env.PORT = '0'; process.env.NO_RESUME = '1';
const { server, pool } = await import('../server/index.mjs');
const { TABLES_SQL, TRIGGERS_SQL } = await import('../src/schema.ts');
const E = await import('../src/syncengine.ts');
await new Promise<void>((r) => (server.listening ? r() : server.once('listening', r)));
const base = `http://127.0.0.1:${(server.address() as any).port}`;
await pool.query('TRUNCATE desk_rows, desk_devices, desk_sessions, desk_users RESTART IDENTITY CASCADE');

const api = async (m: string, p: string, body?: any, tok?: string) => {
  const r = await fetch(base + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j: any = await r.json(); if (!r.ok) throw new Error(`${r.status} ${j.error}`); return j;
};
const admin = (await api('POST', '/auth/setup', { username: 'boss', password: 'secret1' })).token;
await api('POST', '/users', { username: 'opsy', password: 'secret1', role: 'ops' }, admin);
await api('POST', '/users', { username: 'rider', password: 'secret1', role: 'delivery' }, admin);
const login = async (u: string) => (await api('POST', '/auth/login', { username: u, password: 'secret1' })).token;
const tokens = { admin, ops: await login('opsy'), delivery: await login('rider') };

async function phone(role: keyof typeof tokens) {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON'); raw.exec(TABLES_SQL); raw.exec(TRIGGERS_SQL);
  const d: any = {
    all: (s: string, ...p: any[]) => raw.prepare(s).all(...p), first: (s: string, ...p: any[]) => raw.prepare(s).get(...p),
    run: (s: string, ...p: any[]) => { raw.prepare(s).run(...p); }, exec: (s: string) => raw.exec(s),
    tx: (fn: () => void) => { raw.exec('BEGIN'); try { fn(); raw.exec('COMMIT'); } catch (e) { raw.exec('ROLLBACK'); throw e; } },
  };
  const dev = (await api('POST', '/sync/device', {}, tokens[role])).n; let c = 0;
  const tr = {
    push: (changes: any) => api('POST', '/sync/push', { changes }, tokens[role]),
    pull: (since: number) => api('GET', `/sync/pull?since=${since}&limit=500`, undefined, tokens[role]),
  };
  return { d, id: () => dev * 1e9 + ++c, sync: () => E.syncOnce(d, tr), q: (s: string, ...p: any[]) => d.all(s, ...p) };
}
const A = await phone('admin'), B = await phone('ops'), D = await phone('delivery');
assert.notEqual(A.id(), B.id());
const stock = (P: any, id: number) => P.q('SELECT stock FROM products WHERE id = ?', id)[0].stock;

// 1. admin builds a catalogue + an order; ops sees it, stock is derived
const R = A.id(), P1 = A.id(), O1 = A.id();
A.d.run('INSERT INTO retailers(id, name, created_at, credit_limit) VALUES (?,?,?,?)', R, 'Shop 1', Date.now(), 5000);
A.d.run('INSERT INTO products(id, name, price, updated_at) VALUES (?,?,?,?)', P1, 'Milk', 25, Date.now());
A.d.run('INSERT INTO stock_moves(id, product_id, kind, qty, created_at) VALUES (?,?,?,?,?)', A.id(), P1, 'recv', 100, Date.now());
A.d.run('INSERT INTO orders(id, retailer_id, total, created_at) VALUES (?,?,?,?)', O1, R, 250, Date.now());
A.d.run('INSERT INTO order_items(id, order_id, product_id, name, qty, price) VALUES (?,?,?,?,?,?)', A.id(), O1, P1, 'Milk', 10, 25);
A.d.run('INSERT INTO crates(id, retailer_id, order_id, given, created_at) VALUES (?,?,?,?,?)', A.id(), R, O1, 3, Date.now());
A.d.run('INSERT INTO standing(retailer_id, product_id, qty) VALUES (?,?,?)', R, P1, 10);
A.d.run('UPDATE products SET stock = 90 WHERE id = ?', P1); // the local cache the app maintains; never synced
const a1 = await A.sync(); assert.equal(a1.pushed, 7);
await B.sync();
assert.equal(B.q('SELECT name FROM retailers')[0].name, 'Shop 1');
assert.equal(B.q('SELECT COUNT(*) n FROM order_items')[0].n, 1);
assert.equal(stock(B, P1), 90, 'stock derived from moves - items');
assert.deepEqual(B.q('SELECT qty FROM standing').map((r: any) => r.qty), [10]);
assert.deepEqual(await B.sync(), { pushed: 0, rejected: 0, pulled: 0 }, 'nothing echoes back forever');
assert.equal(B.q('SELECT COUNT(*) n FROM outbox')[0].n, 0, 'applying a pull never marks rows dirty');

// 2. ops takes a payment + another order, concurrently with admin; both end up with everything, no lost update
B.d.run('INSERT INTO payments(id, retailer_id, amount, created_at) VALUES (?,?,?,?)', B.id(), R, 100, Date.now());
const O2 = B.id();
B.d.run('INSERT INTO orders(id, retailer_id, total, created_at) VALUES (?,?,?,?)', O2, R, 125, Date.now());
B.d.run('INSERT INTO order_items(id, order_id, product_id, name, qty, price) VALUES (?,?,?,?,?,?)', B.id(), O2, P1, 'Milk', 5, 25);
const O3 = A.id();
A.d.run('INSERT INTO orders(id, retailer_id, total, created_at) VALUES (?,?,?,?)', O3, R, 50, Date.now());
A.d.run('INSERT INTO order_items(id, order_id, product_id, name, qty, price) VALUES (?,?,?,?,?,?)', A.id(), O3, P1, 'Milk', 2, 25);
await B.sync(); await A.sync(); await B.sync();
for (const P of [A, B]) {
  assert.equal(P.q('SELECT COUNT(*) n FROM orders')[0].n, 3);
  assert.equal(stock(P, P1), 83, 'two phones sold at once: 100-10-5-2 on both');
  assert.equal(P.q('SELECT SUM(amount) a FROM payments')[0].a, 100);
}

// 3. conflicting edits to the same row: the later one wins everywhere
A.d.run('UPDATE products SET price = 26, updated_at = ? WHERE id = ?', Date.now(), P1);
await new Promise((r) => setTimeout(r, 1100)); // outbox timestamps are in ms but make the order unambiguous
B.d.run('UPDATE products SET price = 27, updated_at = ? WHERE id = ?', Date.now(), P1);
await A.sync(); await B.sync(); await A.sync();
assert.equal(A.q('SELECT price p FROM products')[0].p, 27); assert.equal(B.q('SELECT price p FROM products')[0].p, 27);

// 4. a local unsent edit is never overwritten by a pull
B.d.run('UPDATE products SET name = ?, updated_at = ? WHERE id = ?', 'Milk 500ml', Date.now(), P1);
A.d.run('UPDATE products SET name = ?, updated_at = ? WHERE id = ?', 'Milk X', Date.now() - 5000, P1);
await A.sync(); // server now has A's older-stamped name... B pulls while its own edit is still dirty:
await B.sync();
assert.equal(B.q('SELECT name FROM products')[0].name, 'Milk 500ml');
await A.sync();
assert.equal(A.q('SELECT name FROM products')[0].name, 'Milk 500ml', 'B edit was newer, so it wins on A too');

// 5. cancel an order (explicit child deletes, like db.ts): gone on the other phone, stock returns
A.d.run('DELETE FROM crates WHERE order_id = ?', O1); A.d.run('DELETE FROM order_items WHERE order_id = ?', O1); A.d.run('DELETE FROM orders WHERE id = ?', O1);
await A.sync(); await B.sync();
assert.equal(B.q('SELECT COUNT(*) n FROM orders WHERE id = ?', O1)[0].n, 0);
assert.equal(B.q('SELECT COUNT(*) n FROM crates')[0].n, 0);
assert.equal(stock(B, P1), 93);
// remove a standing line (composite key)
A.d.run('DELETE FROM standing WHERE retailer_id = ? AND product_id = ?', R, P1); await A.sync(); await B.sync();
assert.equal(B.q('SELECT COUNT(*) n FROM standing')[0].n, 0);

// 6. delivery: payment OK; catalogue edit / order cancel REJECTED by the server and rolled back on the phone
await D.sync();
const price0 = D.q('SELECT price p FROM products')[0].p;
D.d.run('INSERT INTO payments(id, retailer_id, amount, created_at) VALUES (?,?,?,?)', D.id(), R, 40, Date.now());
D.d.run('UPDATE products SET price = 1, updated_at = ? WHERE id = ?', Date.now(), P1);
D.d.run('DELETE FROM order_items WHERE order_id = ?', O2); D.d.run('DELETE FROM orders WHERE id = ?', O2);
const dres = await D.sync();
assert.equal(dres.rejected, 3); // product edit, order delete, its item delete assert.equal(dres.pushed, 1);
assert.equal(D.q('SELECT price p FROM products')[0].p, price0, 'rejected edit rolled back');
assert.equal(D.q('SELECT COUNT(*) n FROM orders WHERE id = ?', O2)[0].n, 1, 'rejected delete rolled back');
await A.sync(); assert.equal(A.q('SELECT SUM(amount) a FROM payments')[0].a, 140);

// 7. ops can edit a shop but the server keeps the admin-only credit limit
B.d.run('UPDATE retailers SET credit_limit = 999999, area = ? WHERE id = ?', 'Zone 9', R);
await B.sync(); await A.sync();
assert.equal(A.q('SELECT area, credit_limit c FROM retailers')[0].area, 'Zone 9');
assert.equal(A.q('SELECT credit_limit c FROM retailers')[0].c, 5000);
assert.equal(B.q('SELECT credit_limit c FROM retailers')[0].c, 5000, 'ops phone is corrected back');

// 8. paging: 1200 payments cross the 500-row pull limit
A.d.exec('BEGIN');
for (let i = 0; i < 1200; i++) A.d.run('INSERT INTO payments(id, retailer_id, amount, created_at) VALUES (?,?,?,?)', A.id(), R, 1, Date.now());
A.d.exec('COMMIT');
await A.sync(); await B.sync();
assert.equal(B.q('SELECT COUNT(*) n FROM payments')[0].n, 1202);

// 9. a brand-new phone gets everything
const N = await phone('ops'); await N.sync();
assert.equal(N.q('SELECT COUNT(*) n FROM payments')[0].n, 1202);
assert.equal(stock(N, P1), 93);
// 10. ids never collide between phones
assert.equal(new Set([A.id(), B.id(), D.id(), N.id()]).size, 4);
console.log('sync ok');
await pool.query('TRUNCATE desk_rows, desk_devices, desk_sessions, desk_users RESTART IDENTITY CASCADE');
process.exit(0);
