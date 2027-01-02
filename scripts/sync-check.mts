// Sync end-to-end: simulated phones (node:sqlite, the real schema + triggers + engine) against the real server on a throwaway Postgres.
// Run: DATABASE_URL=postgres://postgres@127.0.0.1:5544/desk npx tsx scripts/sync-check.mts   (tsx is not a project dependency)
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
process.env.PORT = '0'; process.env.NO_RESUME = '1';
const { server, pool } = await import('../server/index.mjs');
const { TABLES_SQL, TRIGGERS_SQL, SCHEMA_VERSION } = await import('../src/schema.ts');
const E = await import('../src/syncengine.ts');
await new Promise<void>((r) => (server.listening ? r() : server.once('listening', r)));
const base = `http://127.0.0.1:${(server.address() as any).port}`;
await pool.query('TRUNCATE desk_rows, desk_devices, desk_sessions, desk_users, desk_track RESTART IDENTITY CASCADE');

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
    pull: (since: number) => api('GET', `/sync/pull?since=${since}&limit=500&v=${SCHEMA_VERSION}`, undefined, tokens[role]),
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
// The sync clock is the time the change was recorded (outbox ts), so A edits first and B a moment later (B is newer).
A.d.run('UPDATE products SET name = ?, updated_at = ? WHERE id = ?', 'Milk X', Date.now() - 5000, P1);
await new Promise((r) => setTimeout(r, 5));
B.d.run('UPDATE products SET name = ?, updated_at = ? WHERE id = ?', 'Milk 500ml', Date.now(), P1);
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
// 7b. shop location: ops may save it once; moving it afterwards is admin only (the server keeps the saved one)
B.d.run('UPDATE retailers SET lat = 17.7466, lng = 83.3326, loc_acc = 6 WHERE id = ?', R);
await B.sync(); await A.sync();
assert.deepEqual({ ...A.q('SELECT lat, lng FROM retailers')[0] }, { lat: 17.7466, lng: 83.3326 }, 'ops saves a missing location');
B.d.run('UPDATE retailers SET lat = 17.9, lng = 83.9, area = ? WHERE id = ?', 'Zone 10', R);
await B.sync(); await A.sync(); await B.sync();
assert.deepEqual({ ...A.q('SELECT lat, lng, area FROM retailers')[0] }, { lat: 17.7466, lng: 83.3326, area: 'Zone 10' }, 'ops cannot move it');
assert.deepEqual({ ...B.q('SELECT lat, lng FROM retailers')[0] }, { lat: 17.7466, lng: 83.3326 }, 'ops phone is corrected back');
A.d.run('UPDATE retailers SET lat = 17.75, lng = 83.33 WHERE id = ?', R);
await A.sync(); await B.sync();
assert.deepEqual({ ...B.q('SELECT lat, lng FROM retailers')[0] }, { lat: 17.75, lng: 83.33 }, 'admin corrects it');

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
// 11. delivery: assignment, "delivered", unsold = return linked to the order line (all enforced by the server)
{
  const rider = (await api('GET', '/users', undefined, admin)).find((u: any) => u.username === 'rider');
  assert.deepEqual(await api('GET', '/users/delivery', undefined, tokens.ops), [{ id: rider.id, name: rider.name }]);
  await assert.rejects(api('GET', '/users/delivery', undefined, tokens.delivery), /403/);
  const O2 = B.id(), L2 = B.id();
  B.d.run('INSERT INTO orders(id, retailer_id, total, created_at) VALUES (?,?,?,?)', O2, R, 300, Date.now());
  B.d.run('INSERT INTO order_items(id, order_id, product_id, name, qty, price) VALUES (?,?,?,?,?,?)', L2, O2, P1, 'Milk', 10, 30);
  await B.sync(); await D.sync();
  const s0 = stock(B, P1);
  // not assigned to the rider yet: "delivered" is refused and rolled back on the phone
  D.d.run('INSERT INTO deliveries(id, order_id, user_id, at) VALUES (?,?,?,?)', D.id(), O2, rider.id, Date.now());
  assert.equal((await D.sync()).rejected, 1);
  assert.equal(D.q('SELECT COUNT(*) n FROM deliveries WHERE order_id = ?', O2)[0].n, 0);
  // ops assigns the order; the rider's phone gets it
  B.d.run('UPDATE orders SET assigned_to = ?, assigned_name = ? WHERE id = ?', rider.id, 'Rider', O2);
  await B.sync(); await D.sync();
  assert.equal(D.q('SELECT assigned_to FROM orders WHERE id = ?', O2)[0].assigned_to, rider.id);
  // shop kept 9 of 10: 1 unsold, sent with a wrong price (99) and a wrong user -> server stores the order's rate (30) and the real user
  const RET = D.id();
  D.d.run(`INSERT INTO returns(id, retailer_id, product_id, name, qty, price, reason, restock, created_at, order_id, item_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`, RET, R, P1, 'Milk', 1, 99, 'Unsold', 1, Date.now(), O2, L2);
  D.d.run('INSERT INTO deliveries(id, order_id, user_id, at) VALUES (?,?,?,?)', D.id(), O2, 12345, Date.now());
  assert.equal((await D.sync()).rejected, 0);
  await D.sync(); await B.sync();
  assert.equal(B.q('SELECT price FROM returns WHERE id = ?', RET)[0].price, 30, 'credit at the order rate');
  assert.equal(D.q('SELECT price FROM returns WHERE id = ?', RET)[0].price, 30, 'rider phone corrected too');
  assert.equal(B.q('SELECT user_id FROM deliveries WHERE order_id = ?', O2)[0].user_id, rider.id);
  assert.equal(stock(B, P1), s0 + 1, 'unsold is back in stock (derived)');
  // 10 more back from an order of 10 with 1 already back: refused
  D.d.run(`INSERT INTO returns(id, retailer_id, product_id, name, qty, price, reason, restock, created_at, order_id, item_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`, D.id(), R, P1, 'Milk', 10, 30, 'Returned good', 1, Date.now(), O2, L2);
  assert.equal((await D.sync()).rejected, 1);
  // a line that is not in that order: refused
  D.d.run(`INSERT INTO returns(id, retailer_id, product_id, name, qty, price, reason, restock, created_at, order_id, item_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`, D.id(), R, P1, 'Milk', 1, 30, 'Leaked', 0, Date.now(), O1, L2);
  assert.equal((await D.sync()).rejected, 1);
  assert.equal(D.q('SELECT COUNT(*) n FROM returns WHERE item_id = ?', L2)[0].n, 1, 'refused returns rolled back');
  // the exact remainder (9) is fine
  D.d.run(`INSERT INTO returns(id, retailer_id, product_id, name, qty, price, reason, restock, created_at, order_id, item_id)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`, D.id(), R, P1, 'Milk', 9, 30, 'Spoiled / expired', 0, Date.now(), O2, L2);
  assert.equal((await D.sync()).rejected, 0);
  // a 1.4.x phone (no v) is never sent deliveries rows (its sync would stop on an unknown table)
  const all = async (v: string) => { const out: any[] = []; for (let s = 0, more = true; more;) {
    const p = await api('GET', `/sync/pull?since=${s}&limit=1000${v}`, undefined, tokens.ops); out.push(...p.rows); s = p.seq; more = p.more; } return out; };
  const old = await all('');
  assert.ok(!old.some((r: any) => r.t === 'deliveries') && old.some((r: any) => r.t === 'returns'));
  assert.ok((await all('&v=2')).some((r: any) => r.t === 'deliveries'));
  // Transfers are held back from v6 phones. Only enabled riders can write their own cash moves.
  await api('POST', '/sync/push', { changes: [{ t: 'transfers', k: '77', ts: Date.now(), d: { id: 77, at: Date.now(), amount: 10, to_acct: 'GCMMF', note: '', by_name: '' } }] }, tokens.ops);
  assert.ok(!(await all('&v=6')).some((r: any) => r.t === 'transfers'));
  assert.ok((await all('&v=7')).some((r: any) => r.t === 'transfers'));
  const rej = await api('POST', '/sync/push', { changes: [{ t: 'transfers', k: '78', ts: Date.now(), d: { id: 78, at: Date.now(), amount: 10, to_acct: 'HDFC', note: '', by_name: '' } }] }, tokens.delivery);
  assert.equal(rej.rejected.length, 1);
  await api('POST', '/sync/push', { changes: [{ t: 'transfers', k: '77', ts: Date.now() + 1, d: null }] }, tokens.ops);
  const cashRider = await api('POST', '/users', { username: 'cashrider', password: 'secret1', role: 'delivery' }, admin);
  const cashToken = await login('cashrider');
  await assert.rejects(api('GET', '/cash/recipients', undefined, cashToken), /403/);
  const cashAt = Date.now(), cashKey = `cash_handover:${cashRider.id}`, cashPayment = D.id();
  const deposit = (id: number, to: string, amount: number, kind = 'deposit', note = 'Cash deposit', from = cashRider.name) => ({
    t: 'transfers', k: String(id), ts: cashAt, d: { id, at: cashAt, amount, kind, to_acct: to, from_acct: from, note, by_name: 'client' },
  });
  const push = (changes: unknown[], token = cashToken) => api('POST', '/sync/push', { changes }, token);
  await push([{ t: 'settings', k: cashKey, ts: cashAt, d: { k: cashKey, v: '1' } }], admin);
  assert.ok((await api('GET', '/cash/recipients', undefined, cashToken)).includes('opsy'));
  assert.ok(!(await api('GET', '/cash/recipients', undefined, cashToken)).includes(cashRider.name));
  await push([{ t: 'payments', k: String(cashPayment), ts: cashAt, d: { id: cashPayment, retailer_id: R, amount: 100, created_at: cashAt, mode: 'Cash' } }]);
  const handover = deposit(D.id(), 'opsy', 35, 'handover', '');
  const bankCash = deposit(D.id(), 'BOI', 25);
  const bankUpi = deposit(D.id(), 'Central Bank', 20, 'deposit', 'Bank transfer');
  assert.deepEqual((await push([handover, bankCash, bankUpi])).rejected, []);
  assert.deepEqual((await push([handover])).rejected, [], 'retrying a recorded transfer does not create another one');
  assert.equal((await push([deposit(D.id(), 'BOI', 21)])).rejected.length, 1, 'cannot give more than the remaining cash');
  assert.equal((await push([deposit(D.id(), 'BOI', 1, 'deposit', 'Cash deposit', 'opsy')])).rejected.length, 1, 'cannot move another user’s cash');
  assert.equal((await push([deposit(D.id(), 'unlisted recipient', 1, 'handover', '')])).rejected.length, 1);
  assert.equal((await push([{ ...handover, ts: cashAt + 1, d: null }])).rejected.length, 1, 'a rider cannot delete a cash entry');
  const cashRows = (await all('&v=7')).filter((r: any) => [handover.k, bankCash.k, bankUpi.k].includes(r.k) && r.t === 'transfers');
  assert.deepEqual(cashRows.map((r: any) => [r.d.by_name, r.d.to_acct, r.d.amount]), [['cashrider', 'opsy', 35], ['cashrider', 'BOI', 25], ['cashrider', 'Central Bank', 20]]);
  await push([handover, bankCash, bankUpi, { t: 'payments', k: String(cashPayment) }, { t: 'settings', k: cashKey }]
    .map(({ t, k }) => ({ t, k, ts: cashAt + 1, d: null })), admin);
  { // 1.46.42: a delivery login says how a saved payment was made only when the admin allowed it; nothing else of it
    const u = await api('POST', '/users', { username: 'marker', password: 'secret1', role: 'delivery' }, admin), tok = await login('marker');
    const at = Date.now(), old = D.id(), own = D.id(), key = `mark_old:${u.id}`, row = (id: number, x: object, ts: number) => ({ t: 'payments', k: String(id), ts, d: { id, retailer_id: R, amount: 70, created_at: at - 9 * 864e5, mode: 'UPI', note: '', upi_to: '', ...x } });
    const bad = async (c: any, m: string) => assert.equal((await push([c], tok)).rejected.length, 1, m), good = async (c: any) => assert.deepEqual((await push([c], tok)).rejected, []);
    assert.deepEqual((await push([row(old, {}, at)], admin)).rejected, []); await good(row(own, { mode: 'Cash' }, at)); await good(row(own, { mode: 'Cash' }, at)); // a retry
    await bad(row(old, { upi_to: 'BOI' }, at + 1), 'not allowed yet'); await bad({ t: 'settings', k: key, ts: at, d: { k: key, v: '1' } }, 'cannot allow itself');
    await push([{ t: 'settings', k: key, ts: at, d: { k: key, v: '1' } }], admin); await good(row(old, { upi_to: 'BOI', note: 'x' }, at + 2));
    const got = (await all('&v=10')).find((r: any) => r.t === 'payments' && r.k === String(old)).d; assert.deepEqual([got.upi_to, got.note, got.by_name === u.name], ['BOI', '', false], 'only how it was paid');
    await bad(row(old, { amount: 7 }, at + 3), 'never the amount'); await bad(row(own, { upi_to: 'BOI' }, at + 3), 'not off its own name');
    await push([{ t: 'payments', k: String(old) }, { t: 'payments', k: String(own) }, { t: 'settings', k: key }].map((x) => ({ ...x, ts: at + 9, d: null })), admin);
  }
  { // 25-Dec-2026: the stock point login sees and gives its own cash, only with the admin's tick
    const u = await api('POST', '/users', { username: 'cashstock', password: 'secret1', role: 'stock' }, admin), tok = await login('cashstock');
    const at = Date.now(), key = `cash_handover:${u.id}`, pay = D.id();
    const give = (amount: number, to = 'BOI', kind = 'deposit', note = 'Cash deposit', from = u.name) => { const id = D.id(); return { t: 'transfers', k: String(id), ts: at, d: { id, at, amount, kind, to_acct: to, from_acct: from, note, by_name: 'client' } }; };
    assert.deepEqual((await push([{ t: 'payments', k: String(pay), ts: at, d: { id: pay, retailer_id: R, amount: 80, created_at: at, mode: 'Cash', note: '' } }], tok)).rejected, []);
    assert.equal((await push([give(10)], tok)).rejected.length, 1, 'no tick: refused');
    await assert.rejects(api('GET', '/cash/recipients', undefined, tok), /403/);
    await push([{ t: 'settings', k: key, ts: at, d: { k: key, v: '1' } }], admin);
    assert.ok((await api('GET', '/cash/recipients', undefined, tok)).includes('opsy'));
    const a = give(50, 'opsy', 'handover', ''), b = give(30);
    assert.deepEqual((await push([a, b], tok)).rejected, []);
    assert.deepEqual((await push([a], tok)).rejected, [], 'a retry is not a second entry');
    assert.equal((await push([give(1)], tok)).rejected.length, 1, 'no more than the cash in hand');
    assert.equal((await push([give(1, 'BOI', 'deposit', 'Cash deposit', 'opsy')], tok)).rejected.length, 1, 'not another person\'s cash');
    assert.equal((await push([give(1, 'GCMMF', 'transfer', '')], tok)).rejected.length, 1);
    assert.equal((await push([{ ...a, ts: at + 1, d: null }], tok)).rejected.length, 1, 'cannot delete an entry');
    { // 1.46.39: UPI into this person's own account is theirs to send on; UPI into BOI is not
      const p1 = D.id(), p2 = D.id(), up = (id: number, amount: number, upi_to: string) => ({ t: 'payments', k: String(id), ts: at, d: { id, retailer_id: R, amount, created_at: at, mode: 'UPI', note: '', upi_to } });
      assert.deepEqual((await push([up(p1, 40, u.name), up(p2, 500, 'BOI')], admin)).rejected, []);
      const c1 = give(40, 'BOI', 'deposit', 'Bank transfer');
      assert.equal((await push([give(41)], tok)).rejected.length, 1, 'UPI to BOI is not in their hands'); assert.deepEqual((await push([c1], tok)).rejected, []);
      await push([c1, { t: 'payments', k: String(p1) }, { t: 'payments', k: String(p2) }].map(({ t, k }) => ({ t, k, ts: at + 1, d: null })), admin);
    }
    { // 1.46.60: BOI sent money to this person's account: theirs to send on; only the office enters it
      const bank = give(25, u.name, 'person', '', 'BOI'), on = give(25);
      assert.equal((await push([bank], tok)).rejected.length, 1, 'a stock login cannot enter money from the bank');
      assert.deepEqual((await push([bank], admin)).rejected, []); assert.equal((await push([give(26)], tok)).rejected.length, 1); assert.deepEqual((await push([on], tok)).rejected, []);
      await push([bank, on].map(({ t, k }) => ({ t, k, ts: at + 1, d: null })), admin);
    }
    { // 1.46.62: counted from a fresh date: what was typed for this person + entries since, not the older ones
      const k = new Date(at + 198e5).toISOString().slice(0, 10), set = (v: string | null, ts: number) => push([{ t: 'settings', k: 'cash_start', ts, d: v && { k: 'cash_start', v } }], admin);
      assert.equal((await push([{ t: 'settings', k: 'cash_start', ts: at, d: { k: 'cash_start', v: '{}' } }], tokens.ops)).rejected.length, 1, 'only an owner sets the start');
      await set(JSON.stringify({ k, open: { [u.name]: 60 } }), at); // 60 + 80 - 50 - 30 = 60
      const on = give(60); assert.equal((await push([give(61)], tok)).rejected.length, 1); assert.deepEqual((await push([on], tok)).rejected, []);
      await push([{ t: on.t, k: on.k, ts: at + 1, d: null }], admin); await set(null, at + 1);
    }
    await push([a, b, { t: 'payments', k: String(pay) }, { t: 'settings', k: key }].map(({ t, k }) => ({ t, k, ts: at + 1, d: null })), admin);
  }
  const editId = B.id(), editTime = Date.now(), billToEdit = B.id();
  await push([{ t: 'orders', k: String(billToEdit), ts: editTime, d: { id: billToEdit, retailer_id: R, created_at: editTime, total: 100 } }], tokens.ops);
  const orderEdit = { t: 'edits', k: String(editId), ts: Date.now(), d: {
    id: editId, what: 'order', ref: billToEdit, before: JSON.stringify({ at: editTime, lines: [] }),
    after: JSON.stringify({ at: editTime, lines: [] }), by_name: 'client',
  } };
  assert.deepEqual((await push([orderEdit], tokens.ops)).rejected, []);
  assert.equal((await all('&v=10')).find((r: any) => r.t === 'edits' && r.k === orderEdit.k).d.by_name, 'opsy');
  assert.equal((await push([{ ...orderEdit, ts: orderEdit.ts + 1, d: null }], tokens.ops)).rejected.length, 1);
  // ops delete a delivered bill with its delivery mark and return; a return with no bill stays admin only, and riders delete nothing
  const gone = B.id(), gd = B.id(), gr = B.id(), loose = B.id();
  await push([{ t: 'orders', k: String(gone), ts: editTime, d: { id: gone, retailer_id: R, created_at: editTime, total: 50 } },
    { t: 'deliveries', k: String(gd), ts: editTime, d: { id: gd, order_id: gone, user_id: 1, at: editTime } },
    { t: 'returns', k: String(gr), ts: editTime, d: { id: gr, retailer_id: R, order_id: gone, item_id: null, qty: 1, price: 5, created_at: editTime } },
    { t: 'returns', k: String(loose), ts: editTime, d: { id: loose, retailer_id: R, order_id: null, item_id: null, qty: 1, price: 5, created_at: editTime } }], admin);
  const drop = [['deliveries', gd], ['orders', gone], ['returns', gr]].map(([t, k]) => ({ t, k: String(k), ts: editTime + 1, d: null }));
  assert.equal((await push(drop, tokens.delivery)).rejected.length, 3);
  assert.deepEqual((await push(drop, tokens.ops)).rejected, []);
  assert.equal((await push([{ t: 'returns', k: String(loose), ts: editTime + 1, d: null }], tokens.ops)).rejected.length, 1);
  await push([{ t: 'returns', k: String(loose), ts: editTime + 1, d: null }], admin);
  const paymentEdit = B.id();
  assert.equal((await push([{ ...orderEdit, k: String(paymentEdit), d: { ...orderEdit.d, id: paymentEdit, what: 'payment' } }], tokens.ops)).rejected.length, 1);
  await push([{ t: 'orders', k: String(billToEdit), ts: orderEdit.ts + 1, d: null }, { ...orderEdit, ts: orderEdit.ts + 1, d: null }], admin);
  // 1.23.0 stock point login: shelf counts only; a product row from it changes nothing; no money tables
  await api('POST', '/users', { username: 'shelf', password: 'secret1', role: 'stock' }, admin);
  const st = await login('shelf'), now = Date.now();
  const pk = String(P1), before = (await pool.query("SELECT d FROM desk_rows WHERE t = 'products' AND k = $1", [pk])).rows[0].d;
  const r1 = await api('POST', '/sync/push', { changes: [
    { t: 'stock_moves', k: '881', ts: now, d: { id: 881, product_id: P1, kind: 'mcount', qty: -2, created_at: now, counted: 88, reason: '', saved_at: now } },
    { t: 'stock_moves', k: '882', ts: now, d: { id: 882, product_id: P1, kind: 'recv', qty: 50, created_at: now } },
    { t: 'products', k: pk, ts: now + 5, d: { id: P1, name: 'Hacked', price: 1, updated_at: now + 5 } },
    { t: 'products', k: '883', ts: now, d: { id: 883, name: 'New', price: 1, updated_at: now } },
    { t: 'payments', k: '884', ts: now, d: { id: 884, retailer_id: R, amount: 10, created_at: now } },
    { t: 'stock_moves', k: '881', ts: now + 9, d: null }] }, st);
  assert.deepEqual(r1.rejected.map((x: any) => x.k).sort(), ['881', '882', '883']); // recv, new product, delete (a new payment is a stock point sale's money: 1.26.2)
  const srv = async (t: string, k: string) => (await pool.query('SELECT d FROM desk_rows WHERE t = $1 AND k = $2', [t, k])).rows[0]?.d;
  assert.equal((await srv('stock_moves', '881')).counted, 88, 'count saved');
  assert.equal((await srv('products', pk)).name, before.name, 'name kept');
  assert.equal((await srv('products', pk)).price, before.price, 'price kept');
  // 1.26.2 sale at the stock point: new counter bills (lines may arrive before the bill), never a van bill, never editing an existing one
  const n2 = Date.now();
  const r2 = await api('POST', '/sync/push', { changes: [
    { t: 'order_items', k: '9902', ts: n2, d: { id: 9902, order_id: 9901, product_id: P1, name: 'x', unit: '', qty: 1, price: 5, cost: 0 } },
    { t: 'orders', k: '9901', ts: n2, d: { id: 9901, retailer_id: R, total: 5, note: '', created_at: n2, counter: 1, by_name: 'shelf' } },
    { t: 'orders', k: '9903', ts: n2, d: { id: 9903, retailer_id: R, total: 5, note: '', created_at: n2, counter: 0, by_name: 'shelf' } },
    { t: 'payments', k: '9904', ts: n2, d: { id: 9904, retailer_id: R, amount: 0, mode: 'Cash', note: '', created_at: n2 } }] }, st);
  assert.deepEqual(r2.rejected.map((x: any) => x.k).sort(), ['9903', '9904'], 'van bill and a zero payment refused');
  assert.ok(await srv('order_items', '9902'), 'the line of a counter bill is saved');
  const r3 = await api('POST', '/sync/push', { changes: [{ t: 'orders', k: '9901', ts: n2 + 9, d: { id: 9901, retailer_id: R, total: 1, note: '', created_at: n2, counter: 1, by_name: 'shelf' } },
    { t: 'payments', k: '884', ts: now + 9, d: { id: 884, retailer_id: R, amount: 99, created_at: now } }] }, st);
  assert.deepEqual(r3.rejected.map((x: any) => x.k).sort(), ['884', '9901'], 'an existing bill or payment cannot be changed');
  assert.equal((await srv('orders', '9901')).total, 5);
  // 1.43.5 a retail customer named at the counter: the stock login may add a NEW one (no route, no credit limit), never change a shop
  const n3 = Date.now();
  const r4 = await api('POST', '/sync/push', { changes: [
    { t: 'retailers', k: '9911', ts: n3, d: { id: 9911, name: 'Ramana', phone: '', area: 'Retail customer', code: '', opening_due: 500, credit_limit: 9999, route: 'North', route_days: 127, route_seq: 0, created_at: n3 } },
    { t: 'retailers', k: String(R), ts: n3 + 5, d: { id: R, name: 'Renamed', phone: '', area: '', code: '', opening_due: 0, credit_limit: 0, route: '', route_days: 127, route_seq: 0, created_at: n3 } }] }, st);
  assert.deepEqual(r4.rejected.map((x: any) => String(x.k)), [String(R)], 'an existing shop cannot be changed by the stock login');
  const nc = await srv('retailers', '9911');
  assert.deepEqual([nc.name, nc.route, nc.credit_limit, nc.opening_due], ['Ramana', '', 0, 0], 'a new counter customer: no route, no limit, no opening due');
  // 1.46.29 the stock point login gives a new order to somebody, and moves an open van bill; nothing else about a bill
  {
    const uid = async (u: string) => (await pool.query('SELECT id, name FROM desk_users WHERE username = $1', [u])).rows[0];
    await api('POST', '/users', { username: 'spare', name: 'Spare', password: 'secret1', role: 'delivery' }, admin);
    const w = await uid('spare'), me2 = await uid('shelf'), t0 = Date.now(), dk = new Date(t0 + 5.5 * 3600e3).toISOString().slice(0, 10), rate = Number((await srv('rates', `${R}:${P1}`))?.price ?? (await srv('products', pk)).price);
    const o = (id: number, x: any = {}) => ({ id, retailer_id: R, total: rate, note: 'New order', created_at: t0, counter: 0, assigned_to: w.id, assigned_name: 'anything', by_name: 'x', line: '', gst_no: '', ...x });
    const it = (id: number, order_id: number, price = rate) => ({ t: 'order_items', k: String(id), ts: t0, d: { id, order_id, product_id: P1, name: 'x', unit: '', qty: 1, price, cost: 0 } });
    const ord = (d: any, ts = t0) => ({ t: 'orders', k: String(d.id), ts, d }), rej = async (changes: any[]) => (await api('POST', '/sync/push', { changes }, st)).rejected.map((x: any) => x.k).sort();
    const rq = (day: string, n: number) => ({ t: 'requests', k: `${day}#${n}:${R}:${P1}`, ts: t0, d: { k: `${day}#${n}`, retailer_id: R, product_id: P1, qty: 1, updated_at: t0, by_name: 'x' } });
    assert.deepEqual(await rej([ord(o(9931)), it(9932, 9931), rq(dk, 7), ord(o(9933, { note: '' })), ord(o(9934, { assigned_to: me2.id })), ord(o(9935, { created_at: t0 - 2 * 86400e3 })), it(9936, 9931, rate + 1), rq('2020-01-01', 2)]),
      ['2020-01-01#2:' + R + ':' + P1, '9933', '9934', '9935', '9936'].sort(), 'only a new order for today, to somebody who delivers, at the shop rate');
    assert.deepEqual(await rej([ord(o(9951, { assigned_to: 0 })), it(9952, 9951)]), [], 'a new order with its rider chosen at loading'); assert.deepEqual([(await srv('orders', '9951')).assigned_to, (await srv('orders', '9951')).assigned_name], [0, '']);
    assert.deepEqual([(await srv('orders', '9931')).assigned_name, (await srv('orders', '9931')).by_name], ['Spare', me2.name]);
    // an ops van bill: who delivers may change, nothing else, and not once delivered; no lines can be added to it
    await api('POST', '/sync/push', { changes: [ord(o(9941, { note: '', assigned_to: 0, assigned_name: '' })), it(9942, 9941)] }, admin);
    const base = await srv('orders', '9941');
    assert.deepEqual(await rej([ord({ ...base, assigned_to: w.id, total: 0 }, t0 + 1)]), ['9941']); assert.deepEqual(await rej([it(9943, 9941)]), ['9943']);
    assert.deepEqual(await rej([ord({ ...base, assigned_to: w.id, assigned_name: 'Spare' }, t0 + 2)]), []); assert.equal((await srv('orders', '9941')).assigned_to, w.id);
    await api('POST', '/sync/push', { changes: [{ t: 'deliveries', k: '9944', ts: t0, d: { id: 9944, order_id: 9941, user_id: 1, at: t0 } }] }, admin);
    assert.deepEqual(await rej([ord({ ...base, assigned_to: (await uid('shelf')).id }, t0 + 3)]), ['9941']); assert.deepEqual(await rej([ord({ ...base, assigned_to: 1 }, t0 + 4)]), ['9941'], 'delivered: stays');
    assert.ok((await api('GET', '/users/deliverers', undefined, st)).some((x: any) => x.name === 'Spare')); await assert.rejects(api('GET', '/users/staff', undefined, st), /403/);
  }
  // 1.27.0 partner (investor) login: reads everything it needs (pull), writes nothing
  await api('POST', '/users', { username: 'investor', password: 'secret1', role: 'partner' }, admin);
  const inv = await login('investor');
  assert.ok((await api('GET', '/sync/pull?since=0&limit=50&v=8', undefined, inv)).rows.length > 0, 'a partner phone pulls the data');
  const ip = await api('POST', '/sync/push', { changes: [{ t: 'gcmmf', k: '2099-02-02', ts: Date.now(), d: { k: '2099-02-02', balance: 1, updated_at: 1, by_name: 'x' } }] }, inv);
  assert.equal(ip.rejected.length, 1, 'a partner cannot write');
  await assert.rejects(api('GET', '/bills', undefined, inv), /403/);
  // 1.42.0 checker login: pulls everything, writes nothing
  await api('POST', '/users', { username: 'checker', password: 'secret1', role: 'checker' }, admin);
  const chk = await login('checker');
  assert.ok((await api('GET', '/sync/pull?since=0&limit=50&v=8', undefined, chk)).rows.length > 0, 'a checker phone pulls the data');
  const cp = await api('POST', '/sync/push', { changes: [{ t: 'gcmmf', k: '2099-02-03', ts: Date.now(), d: { k: '2099-02-03', balance: 1, updated_at: 1, by_name: 'x' } }] }, chk);
  assert.equal(cp.rejected.length, 1, 'a checker cannot write');
  // bank screenshots reader: ops/admin only, images only (the AI call itself needs keys: not tested here)
  await assert.rejects(api('POST', '/bills/bank', { imgs: [] }, tokens.ops), /400/);
  await assert.rejects(api('POST', '/bills/bank', { imgs: [{ mime: 'application/pdf', data: 'AAAA' }] }, tokens.ops), /400/);
  await assert.rejects(api('POST', '/bills/bank', { imgs: [{ mime: 'image/png', data: 'AAAA' }] }, tokens.delivery), /403/);
  // live GPS: only delivery logins post; only ops/admin read; junk points dropped
  const t0 = Date.now();
  assert.deepEqual(await api('POST', '/track', { points: [{ at: t0 - 60e3, lat: 17.7, lng: 83.3, acc: 12 }, { at: t0, lat: 17.71, lng: 83.31 },
    { at: t0, lat: 0, lng: 0 }, { at: t0 + 864e5, lat: 17, lng: 83 }, { at: 'x', lat: 1, lng: 1 }] }, tokens.delivery), { saved: 2 });
  await assert.rejects(api('POST', '/track', { points: [{ at: t0, lat: 1, lng: 1 }] }, tokens.ops), /403/);
  await assert.rejects(api('GET', '/track/latest', undefined, tokens.delivery), /403/);
  const last = (await api('GET', '/track/latest', undefined, tokens.ops)).find((x: any) => x.user_id === rider.id);
  assert.equal(last.lat, 17.71); assert.equal(last.at, t0); assert.equal(last.today, 2);
  await A.sync();
}
// 11. admin "Start fresh": every phone empties; a phone with an unsent OLDER edit takes the server's version (stale) instead of keeping it
{
  const X = await phone('admin'), Y = await phone('ops');
  await X.sync(); await Y.sync();
  const pid = Y.q('SELECT id FROM products LIMIT 1')[0].id;
  Y.d.run('UPDATE products SET name = ?, updated_at = ? WHERE id = ?', 'edited before the clear', Date.now(), pid); // not pushed yet
  await new Promise((r) => setTimeout(r, 20));
  const cl = await api('POST', '/admin/clear', {}, tokens.admin);
  assert.ok(cl.cleared > 0);
  await X.sync(); await Y.sync(); await Y.sync();
  for (const P of [X, Y]) for (const t of ['products', 'retailers', 'orders', 'order_items', 'payments', 'standing'])
    assert.equal(P.q(`SELECT COUNT(*) n FROM ${t}`)[0].n, 0, `${t} cleared`);
  await assert.rejects(api('POST', '/admin/clear', {}, tokens.ops), /403/);
}
// a GST invoice number never goes: an older app (no gst_no) or a phone that had not pulled it keeps the server's (1.44.0)
{
  const R2 = A.id(), O9 = A.id(), t = Date.now();
  A.d.run('INSERT INTO retailers(id, name, created_at, gstin) VALUES (?,?,?,?)', R2, 'GST shop', t, '37AACCS3976N1ZN');
  A.d.run('INSERT INTO orders(id, retailer_id, total, created_at) VALUES (?,?,?,?)', O9, R2, 100, t);
  await A.sync(); await B.sync();
  A.d.run("UPDATE orders SET gst_no = 'UI/26-27/002' WHERE id = ?", O9); await A.sync();
  B.d.run("UPDATE orders SET note = 'x' WHERE id = ?", O9); await B.sync(); // B had not pulled the number
  await api('POST', '/sync/push', { changes: [{ t: 'retailers', k: String(R2), ts: Date.now() + 20, d: { id: R2, name: 'GST shop 2', created_at: t } }] }, tokens.ops); // older app
  const o = (await pool.query("SELECT d FROM desk_rows WHERE t = 'orders' AND k = $1", [String(O9)])).rows[0].d;
  const r = (await pool.query("SELECT d FROM desk_rows WHERE t = 'retailers' AND k = $1", [String(R2)])).rows[0].d;
  assert.deepEqual([o.gst_no, o.note, r.gstin, r.name], ['UI/26-27/002', 'x', '37AACCS3976N1ZN', 'GST shop 2']);
  await B.sync(); assert.equal(B.q('SELECT gst_no FROM orders WHERE id = ?', O9)[0].gst_no, 'UI/26-27/002');
}
// price / MRP set on purpose win over a later bill upload from a phone that had not pulled them (1.43.11, live 16-Dec butter)
{
  const PX = A.id(), t0 = Date.now();
  A.d.run('INSERT INTO products(id, name, price, mrp, cost, updated_at, price_at) VALUES (?,?,?,?,?,?,?)', PX, 'Butter 500', 283.96, 310, 274.68, t0, t0);
  await A.sync(); await B.sync();
  A.d.run('UPDATE products SET price = 297.7, mrp = 325, price_at = ?, updated_at = ? WHERE id = ?', t0 + 1, t0 + 1, PX); // admin raises the price
  await A.sync();
  B.d.run('UPDATE products SET cost = 287.97, updated_at = ? WHERE id = ?', t0 + 2, PX); // ops uploads the bill a moment later, not pulled yet
  await B.sync();
  const srv = (await pool.query("SELECT d FROM desk_rows WHERE t = 'products' AND k = $1", [String(PX)])).rows[0].d;
  assert.deepEqual([srv.price, srv.mrp, srv.cost], [297.7, 325, 287.97], 'bill keeps the new price, brings the new cost');
  assert.deepEqual({ ...B.q('SELECT price, mrp, cost FROM products WHERE id = ?', PX)[0] }, { price: 297.7, mrp: 325, cost: 287.97 }, 'the uploading phone gets the price back');
  await A.sync();
  assert.equal(A.q('SELECT cost FROM products WHERE id = ?', PX)[0].cost, 287.97);
  B.d.run('UPDATE products SET price = 300, price_at = ?, updated_at = ? WHERE id = ?', Date.now() + 5, Date.now() + 5, PX); // a later price set on purpose wins
  await B.sync(); await A.sync();
  assert.equal(A.q('SELECT price FROM products WHERE id = ?', PX)[0].price, 300);
  // an older app (no price_at in what it sends) keeps the server's price_at
  await api('POST', '/sync/push', { changes: [{ t: 'products', k: String(PX), ts: Date.now() + 10, d: { id: PX, name: 'Butter 500', price: 300, mrp: 325, cost: 290, updated_at: 1 } }] }, tokens.ops);
  const s2 = (await pool.query("SELECT d FROM desk_rows WHERE t = 'products' AND k = $1", [String(PX)])).rows[0].d;
  assert.ok(s2.price_at > t0 && s2.cost === 290);
}
// 12. bills from before 1.17.0 (no by_name) get the name of the login that sent them; bills that have one keep it
{
  const { initSync } = await import('../server/sync.mjs');
  const opsId = (await pool.query("SELECT id FROM desk_users WHERE username = 'opsy'")).rows[0].id;
  await pool.query(`INSERT INTO desk_rows(t, k, d, ts, deleted, seq, by_user) VALUES
    ('orders', 'old1', '{"id": 1, "retailer_id": 1, "total": 10}', 1, false, nextval('desk_row_seq'), $1),
    ('orders', 'new1', '{"id": 2, "retailer_id": 1, "total": 10, "by_name": "Ravi"}', 1, false, nextval('desk_row_seq'), $1)`, [opsId]);
  const seq0 = Number((await pool.query("SELECT seq FROM desk_rows WHERE k = 'old1'")).rows[0].seq);
  await initSync(pool); await initSync(pool); // runs on every start: second run changes nothing
  const rows = Object.fromEntries((await pool.query("SELECT k, d->>'by_name' b, seq FROM desk_rows WHERE k IN ('old1', 'new1')")).rows.map((r: any) => [r.k, r]));
  assert.equal(rows.old1.b, (await pool.query('SELECT name FROM desk_users WHERE id = $1', [opsId])).rows[0].name);
  assert.ok(Number(rows.old1.seq) > seq0, 'phones pull the name');
  assert.equal(rows.new1.b, 'Ravi');
}
console.log('sync ok');
await pool.query('TRUNCATE desk_rows, desk_devices, desk_sessions, desk_users, desk_track RESTART IDENTITY CASCADE');
process.exit(0);
