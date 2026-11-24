// Login / roles test. Runs against any Postgres in DATABASE_URL (use a throwaway local one): node check-auth.mjs
import assert from 'node:assert/strict';
process.env.PORT = '0'; process.env.NO_RESUME = '1'; process.env.APP_KEY = 'legacy-key';
const { server, pool } = await import('./index.mjs');
await new Promise((r) => server.listening ? r() : server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;
const call = async (m, p, body, tok, extra = {}) => {
  const r = await fetch(base + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}), ...extra }, body: body ? JSON.stringify(body) : undefined });
  return { s: r.status, j: await r.json().catch(() => ({})) };
};
await pool.query('TRUNCATE desk_sessions, desk_users RESTART IDENTITY CASCADE');

assert.equal((await call('GET', '/auth/status')).j.needsSetup, true);
assert.equal((await call('GET', '/backup')).s, 401);
assert.equal((await call('POST', '/auth/setup', { username: 'a', password: 'secret1' })).s, 400);          // bad username
assert.equal((await call('POST', '/auth/setup', { username: 'owner', password: '123' })).s, 400);          // short password
const adm = await call('POST', '/auth/setup', { username: 'Owner', password: 'secret1', name: 'Owner' });
assert.equal(adm.s, 200); assert.equal(adm.j.user.role, 'admin'); assert.equal(adm.j.user.username, 'owner');
assert.equal((await call('POST', '/auth/setup', { username: 'extra2', password: 'secret1' })).s, 409);          // setup closes
assert.equal((await call('GET', '/auth/status')).j.needsSetup, false);
const A = adm.j.token;
assert.equal((await call('GET', '/auth/me', null, A)).j.username, 'owner');
assert.equal((await pool.query("SELECT pass FROM desk_users")).rows[0].pass.includes('secret1'), false);   // hashed

// admin adds ops + delivery
const ops = (await call('POST', '/users', { username: 'ops1', password: 'opspass', role: 'ops', name: 'Ops' }, A)).j;
const dl = (await call('POST', '/users', { username: 'rider1', password: 'ridepass', role: 'delivery' }, A)).j;
assert.equal(ops.role, 'ops'); assert.equal(dl.role, 'delivery');
assert.equal((await call('POST', '/users', { username: 'ops1', password: 'opspass', role: 'ops' }, A)).s, 409); // duplicate
assert.equal((await call('POST', '/users', { username: 'zz', password: 'opspass', role: 'boss' }, A)).s, 400);

const O = (await call('POST', '/auth/login', { username: 'ops1', password: 'opspass' })).j.token;
const D = (await call('POST', '/auth/login', { username: 'rider1', password: 'ridepass' })).j.token;
// role gates
assert.equal((await call('GET', '/users', null, O)).s, 403);
assert.equal((await call('GET', '/bills', null, O)).s, 200);
assert.equal((await call('GET', '/bills', null, D)).s, 403);
assert.equal((await call('GET', '/backup', null, O)).s, 403);
assert.equal((await call('GET', '/app/latest', null, D)).s, 200);
assert.equal((await call('GET', '/users', null, A)).j.length, 3);
// legacy key: update routes only
assert.equal((await call('GET', '/app/latest', null, null, { 'x-key': 'legacy-key' })).s, 200);
assert.equal((await call('GET', '/bills', null, null, { 'x-key': 'legacy-key' })).s, 401);
assert.equal((await call('GET', '/backup', null, null, { 'x-key': 'legacy-key' })).s, 401);
// deleting an uploaded bill: admin only
const billId = (await pool.query("INSERT INTO desk_bills(file_name, pdf, status) VALUES ('t.pdf', '\\x00', 'failed') RETURNING id")).rows[0].id;
assert.equal((await call('DELETE', `/bills/${billId}`, null, O)).s, 403);
assert.equal((await call('DELETE', `/bills/${billId}`, null, A)).s, 200);
assert.equal((await call('DELETE', `/bills/${billId}`, null, A)).s, 404);
// wrong login
assert.equal((await call('POST', '/auth/login', { username: 'ops1', password: 'nope' })).s, 401);
assert.equal((await call('POST', '/auth/login', { username: 'ghost', password: 'nope' })).s, 401);
// throttle: 8 wrong tries then locked, even with the right password
for (let i = 0; i < 8; i++) await call('POST', '/auth/login', { username: 'rider1', password: 'bad' + i });
assert.equal((await call('POST', '/auth/login', { username: 'rider1', password: 'ridepass' })).s, 429);
// deactivate ends sessions; last admin is protected
assert.equal((await call('PATCH', `/users/${ops.id}`, { active: false }, A)).j.active, false);
assert.equal((await call('GET', '/auth/me', null, O)).s, 401);
assert.equal((await call('POST', '/auth/login', { username: 'ops1', password: 'opspass' })).s, 401);
assert.equal((await call('PATCH', '/users/1', { role: 'ops' }, A)).s, 400);
assert.equal((await call('PATCH', '/users/1', { active: false }, A)).s, 400);
// password reset kills old sessions
assert.equal((await call('PATCH', `/users/${dl.id}`, { password: 'newpass1' }, A)).s, 200);
assert.equal((await call('GET', '/auth/me', null, D)).s, 401);
// logout
assert.equal((await call('POST', '/auth/logout', null, A)).s, 200);
assert.equal((await call('GET', '/auth/me', null, A)).s, 401);
assert.equal((await call('GET', '/auth/nothing', null, A)).s, 401);
console.log('auth ok');
await pool.query('TRUNCATE desk_sessions, desk_users RESTART IDENTITY CASCADE');
process.exit(0);
