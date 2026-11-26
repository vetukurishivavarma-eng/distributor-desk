// Backups / restore / APK upload / admin page. Runs against a THROWAWAY Postgres: DATABASE_URL=postgres://... node check-admin.mjs
import assert from 'node:assert/strict';
process.env.PORT = '0'; process.env.NO_RESUME = '1'; process.env.PUBLISH_KEY = 'k'.repeat(40);
const { server, pool } = await import('./index.mjs');
const admin = await import('./admin.mjs');
await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
const base = `http://127.0.0.1:${server.address().port}`;
await pool.query('TRUNCATE desk_rows, desk_devices, desk_sessions, desk_users, desk_backups RESTART IDENTITY CASCADE; DELETE FROM desk_app;');
const call = async (m, p, body, tok, headers = {}) => {
  const r = await fetch(base + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}), ...headers },
    body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body) });
  return { s: r.status, j: await r.json().catch(() => null), r };
};
const A = (await call('POST', '/auth/setup', { username: 'boss', password: 'secret1' })).j.token;
await call('POST', '/users', { username: 'opsy', password: 'secret1', role: 'ops' }, A);
const O = (await call('POST', '/auth/login', { username: 'opsy', password: 'secret1' })).j.token;
const push = (tok, changes) => call('POST', '/sync/push', { changes }, tok);
// what a phone ends up with after pulling everything from 0 (latest per key, deletes removed)
async function state() {
  const m = new Map(); let since = 0;
  for (;;) { const r = (await call('GET', `/sync/pull?since=${since}&limit=500`, undefined, A)).j; for (const x of r.rows) m.set(x.t + '/' + x.k, x.d); since = r.seq; if (!r.more) break; }
  return Object.fromEntries([...m].filter(([, d]) => d !== null).sort());
}

// page is served with a strict CSP; API under /admin/ is admin-only
const page = await fetch(base + '/admin');
assert.equal(page.status, 200); assert.match(await page.text(), /Distributor Desk admin/);
assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
assert.equal((await fetch(base + '/admin.js')).status, 200);
assert.equal((await call('GET', '/admin/backups')).s, 401);
assert.equal((await call('GET', '/admin/backups', undefined, O)).s, 403);
assert.equal((await call('POST', '/admin/backups/1/restore', undefined, O)).s, 403);
assert.equal((await call('POST', '/admin/app', Buffer.from('PK'), O)).s, 403);

// data -> backup -> more changes -> restore -> exactly the backed-up data
const now = Date.now();
await push(A, [{ t: 'products', k: '1', ts: now, d: { id: 1, name: 'Milk', price: 25 } }, { t: 'retailers', k: '2', ts: now, d: { id: 2, name: 'Shop' } },
  { t: 'payments', k: '3', ts: now, d: { id: 3, retailer_id: 2, amount: 100 } }]);
const good = await state();
const b1 = (await call('POST', '/admin/backups', undefined, A)).j;
assert.equal(b1.rows, 3); assert.equal(b1.kind, 'manual');
await push(A, [{ t: 'products', k: '1', ts: now + 10, d: { id: 1, name: 'Milk', price: 99 } }, { t: 'payments', k: '3', ts: now + 10, d: null },
  { t: 'payments', k: '4', ts: now + 10, d: { id: 4, retailer_id: 2, amount: 7 } }]);
assert.notDeepEqual(await state(), good);
const r = (await call('POST', `/admin/backups/${b1.id}/restore`, undefined, A)).j;
assert.deepEqual(await state(), good, 'every phone pulling now ends with the backed-up data');
assert.equal(r.removed, 1); // payment 4
const list = (await call('GET', '/admin/backups', undefined, A)).j;
assert.ok(list.some((b) => b.id === r.undo && b.kind === 'before restore'));
// a phone's OLD edit still waiting to be pushed cannot undo the restore (restore stamps rows with a fresh time)
await push(O, [{ t: 'products', k: '1', ts: Date.now() - 5000, d: { id: 1, name: 'Milk', price: 55 } }]);
assert.equal((await state())['products/1'].price, 25);
// undo the restore
await call('POST', `/admin/backups/${r.undo}/restore`, undefined, A);
const undone = await state();
assert.equal(undone['products/1'].price, 99); assert.equal(undone['payments/4'].amount, 7); assert.equal(undone['payments/3'], undefined);
assert.equal((await call('POST', '/admin/backups/9999/restore', undefined, A)).s, 404);

// daily backup: taken once, not again within a day
admin.maybeDailyBackup(pool, true);
await new Promise((res) => setTimeout(res, 1500));
assert.equal((await pool.query("SELECT count(*)::int n FROM desk_backups WHERE kind = 'daily'")).rows[0].n, 1);
admin.maybeDailyBackup(pool, true); // newest daily is fresh: none taken
await new Promise((res) => setTimeout(res, 500));
assert.equal((await pool.query("SELECT count(*)::int n FROM desk_backups WHERE kind = 'daily'")).rows[0].n, 1);
// only the newest 30 are kept
for (let i = 0; i < 32; i++) await admin.backupNow(pool, 'manual');
assert.equal((await pool.query('SELECT count(*)::int n FROM desk_backups')).rows[0].n, 30);

// APK upload: admin only, must look like an APK, version code must go up, download is byte-identical
const fake = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(2000, 7), Buffer.from('AndroidManifest.xml'), Buffer.alloc(500, 1)]);
const up = (buf, v, c) => call('POST', '/admin/app', buf, A, { 'content-type': 'application/vnd.android.package-archive', 'x-version': v, 'x-version-code': c });
assert.equal((await up(Buffer.from('hello'.repeat(300)), '1.4.1', '8')).s, 400);
assert.equal((await up(fake, 'one', '8')).s, 400);
assert.equal((await up(fake, '1.4.1', '8')).s, 200);
assert.equal((await up(fake, '1.4.0', '7')).s, 400, 'no downgrade');
assert.equal((await up(fake, '1.4.1', '8')).s, 400, 'no same code');
const latest = (await call('GET', '/app/latest', undefined, O)).j;
assert.equal(latest.version_code, 8); assert.equal(latest.version, '1.4.1');
const dl = Buffer.from(await (await fetch(base + '/app/apk', { headers: { authorization: `Bearer ${O}` } })).arrayBuffer());
assert.ok(dl.equals(fake));
// the build machine's publish key: may upload, nothing else
const PK = process.env.PUBLISH_KEY;
const pub = (buf, v, c, key) => call('POST', '/admin/app', buf, undefined, { 'content-type': 'application/vnd.android.package-archive', 'x-version': v, 'x-version-code': c, 'x-publish-key': key });
assert.equal((await pub(fake, '1.4.2', '9', 'x'.repeat(PK.length))).s, 401);
assert.equal((await pub(fake, '1.4.2', '9', PK)).s, 200);
assert.equal((await call('GET', '/admin/backups', undefined, undefined, { 'x-publish-key': PK })).s, 401, 'publish key opens nothing else');
assert.equal((await call('GET', '/sync/pull?since=0', undefined, undefined, { 'x-publish-key': PK })).s, 401);
assert.equal((await call('POST', '/admin/clear', undefined, O)).s, 403, 'only admin clears');
console.log('admin ok');
await pool.query('TRUNCATE desk_rows, desk_devices, desk_sessions, desk_users, desk_backups RESTART IDENTITY CASCADE; DELETE FROM desk_app;');
process.exit(0);
