// Runs against the real DATABASE_URL: backup round trip, auth, and the totals checker. `npm test` (needs .env).
import assert from 'node:assert/strict';
process.env.PORT = '0';
const { server, pool, checkTotals } = await import('./index.mjs');
await new Promise((r) => server.listening ? r() : server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;
const H = { 'x-key': process.env.APP_KEY, 'content-type': 'application/json' };

assert.equal((await fetch(base + '/backup', { headers: { 'x-key': 'nope' } })).status, 401);
const snap = { app: 'distributor-desk', v: 1, at: Date.now(), data: { products: [{ id: 1, name: 'Taaza ₹ 500ml' }] } };
const put = await fetch(base + '/backup', { method: 'PUT', headers: H, body: JSON.stringify(snap) });
assert.equal(put.status, 200);
const got = await (await fetch(base + '/backup', { headers: H })).json();
assert.deepEqual(got.data, snap);
assert.equal((await fetch(base + '/backup', { method: 'PUT', headers: H, body: '{"app":"x"}' })).status, 400);
assert.equal((await fetch(base + '/bills', { method: 'POST', headers: H, body: JSON.stringify({ pdf: 'aGVsbG8=' }) })).status, 400);
await pool.query('DELETE FROM desk_snapshots WHERE id = $1', [got.id]);

const ok = checkTotals({ items: [{ name: 'A', qty: 2, rate: 10, amount: 20 }], tax: 1, total: 21, warnings: [] });
assert.deepEqual(ok.warnings, []);
const bad = checkTotals({ items: [{ name: 'A', qty: 2, rate: 10, amount: 25 }], tax: 0, total: 100, warnings: [] });
assert.equal(bad.warnings.length, 2);

server.close(); await pool.end();
console.log('cloud checks passed');
