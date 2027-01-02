// Login / roles test. Runs against any Postgres in DATABASE_URL (use a throwaway local one): node check-auth.mjs
import assert from 'node:assert/strict';
process.env.PORT = '0'; process.env.NO_RESUME = '1'; process.env.APP_KEY = 'legacy-key'; process.env.GEMINI_API_KEY = 'test'; process.env.AI_FAST = 'gemini:test'; process.env.AI_BACKUP = 'gemini:test2';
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
// the original bill file (1.46.2): ops / admin, not a rider
assert.equal((await call('GET', `/bills/${billId}/file`, null, O)).j.pdf, 'AA==');
assert.equal((await call('GET', `/bills/${billId}/file`, null, D)).s, 403);
assert.equal((await call('GET', '/bills/999999/file', null, O)).s, 404);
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
// delete a user: admin only; their data stays exactly as it is; they can never log in again; username reusable
{
  const v = (await call('POST', '/users', { username: 'temp1', password: 'temppass', role: 'delivery', name: 'Temp Rider' }, A)).j;
  const V = (await call('POST', '/auth/login', { username: 'temp1', password: 'temppass' })).j.token;
  const pushed = await call('POST', '/sync/push', { changes: [{ t: 'payments', k: '777', ts: Date.now(), d: { id: 777, retailer_id: 1, amount: 99, mode: 'Cash', note: '', created_at: Date.now() } }] }, V);
  assert.equal(pushed.s, 200);
  { // 1.46.39: where a UPI payment went survives a change from an older app that does not know the column
    const at = Date.now(), row = (d, tok = V) => call('POST', '/sync/push', { changes: [{ t: 'payments', k: '778', ts: Date.now() + (d.n ?? 0), d: { id: 778, retailer_id: 1, amount: 5, mode: 'UPI', note: '', created_at: at, ...d } }] }, tok);
    await row({ upi_to: 'BOI' }); assert.equal((await row({ amount: 6, n: 5 })).j.rejected.length, 1, 'a delivery login cannot change a saved amount'); await row({ amount: 6, n: 6 }, A);
    const r = (await pool.query("SELECT d FROM desk_rows WHERE t = 'payments' AND k = '778'")).rows[0].d; assert.deepEqual([r.amount, r.upi_to], [6, 'BOI']);
  }
  const before = (await pool.query("SELECT d, by_user FROM desk_rows WHERE t = 'payments' AND k = '777'")).rows[0];
  assert.equal(before.by_user, v.id);
  await call('POST', '/users', { username: 'opsdel', password: 'opspass2', role: 'ops' }, A);
  const OD = (await call('POST', '/auth/login', { username: 'opsdel', password: 'opspass2' })).j.token;
  assert.equal((await call('DELETE', `/users/${v.id}`, null, OD)).s, 403, 'ops cannot delete users');
  { // 1.46.4: ops may save collection rounds / godown riders / the Balances start, no other setting; a delivery login none
    const set = (tok, k, v) => call('POST', '/sync/push', { changes: [{ t: 'settings', k, ts: Date.now(), d: { k, v } }] }, tok);
    const ok = async (tok, k) => { const r = (await set(tok, k, '1')).j; return !(r.rejected ?? []).length; };
    assert.ok(await ok(OD, 'collect:11'), 'ops: collection round');
    assert.ok(await ok(OD, 'gcmmf_direct'), 'ops: godown riders');
    assert.ok(await ok(OD, 'book_from GCMMF'), 'ops: Balances start');
    assert.ok(!(await ok(OD, 'crate_rate')), 'ops: not the crate deposit');
    assert.ok(!(await ok(OD, 'collect:11x')), 'ops: not a look-alike key');
    assert.ok(!(await ok(V, 'collect:11')), 'delivery: no settings');
    { // 1.46.53: a scanned GCMMF bill that agrees with itself goes into stock, once; any doubt waits with the reason
      const { addToStock } = await import('./autostock.mjs'), n = Date.now(), ymd = (t) => new Date(t + 5.5 * 36e5).toISOString().slice(0, 10), dt = ymd(n - 864e5);
      const prod = (id, name, code, cost, per) => ({ t: 'products', k: String(id), ts: n, d: { id, name, code, unit: '500 ml', category: 'Milk', price: cost + 2, mrp: 0, low_at: 0, updated_at: n, per_crate: per, cost, price_at: n, hsn: '', gst: 0 } });
      await call('POST', '/sync/push', { changes: [prod(9101, 'Amul Test Gold 24x500 ml Pouch', 'TSTGOLD1', 30, 24), prod(9102, 'Amul Test Taaza 24x500 ml Pouch', 'TSTTAZ1', 25, 24)] }, A);
      const it = (name, code, qty, rate) => ({ name, code, qty, rate, units_per_case: 24, amount: qty * rate, qty_unit: 'CRT', tax: 0, hsn: '' });
      const bill = (no, x = {}) => ({ supplier: 'GCMMF (Amul)', bill_no: no, bill_date: dt, total: 2 * 720 + 3 * 600, crates_in_invoice: 5, crate_closing: 90, items: [it('Amul Test Gold 24x500 ml Pouch', 'TSTGOLD1', 2, 720), it('Amul Test Taaza 24x500 ml Pouch', 'TSTTAZ1', 3, 600)], ...x });
      const rows = async (no) => (await pool.query("SELECT d, by_user FROM desk_rows WHERE t = 'purchases' AND NOT deleted AND d->>'bill_no' = $1", [no])).rows, got = async () => (await pool.query("SELECT d->>'product_id' p, SUM((d->>'qty')::numeric)::int q FROM desk_rows WHERE t = 'stock_moves' AND NOT deleted AND d->>'kind' = 'recv' AND d->>'product_id' IN ('9101','9102') GROUP BY 1 ORDER BY 1")).rows.map((r) => r.q);
      const by = { id: 1, name: 'Owner' }, run = async (...b) => addToStock(pool, by, { invoices: b, warnings: [] });
      assert.deepEqual(await run(bill('990001')), { 990001: '' }); assert.deepEqual(await got(), [48, 72]);
      const p = await rows('990001'); assert.deepEqual([p.length, p[0].d.units, p[0].d.crates_sent, p[0].d.crate_closing, p[0].by_user], [1, 120, 5, 90, 1]);
      assert.deepEqual(await run(bill('990001')), { 990001: '' }); assert.equal((await rows('990001')).length, 1, 'read again: not added twice');
      const bad = { 990002: { total: 9999 }, 990003: { crates_in_invoice: 6 }, 990004: { crates_in_invoice: null }, 990005: { bill_date: ymd(n) }, 990006: { bill_date: '' }, 990007: { bill_date: ymd(n - 9 * 864e5) }, 990008: { other: true },
        990009: { items: [it('Amul Unknown 24x500 ml Pouch', 'NEWCODE9', 2, 720), it('Amul Test Taaza 24x500 ml Pouch', 'TSTTAZ1', 3, 600)] } };
      for (const [no, x] of Object.entries(bad)) { const r = await run(bill(no, x)); assert.ok(r[no], no + ' waits'); assert.equal((await rows(no)).length, 0, no); }
      const w = { invoices: [bill('990010')], warnings: ['a sum is wrong'] }; await addToStock(pool, by, w); assert.ok(w.auto['990010']); assert.deepEqual(await got(), [48, 72]);
      assert.deepEqual(await run(bill('990011'), bill('990012')), { 990011: '', 990012: '' }); assert.deepEqual(await got(), [144, 216], 'two bills one after the other, ids never clash');
    }
    { // 1.46.52: open another person's login: an admin any, ops the riders' only; it ends with the opener's own rights
      const mk = async (username, role) => (await call('POST', '/users', { username, password: 'openpass', role }, A)).j.id, inn = async (u) => (await call('POST', '/auth/login', { username: u, password: 'openpass' })).j.token;
      const rid = await mk('oprider', 'delivery'), sid = await mk('opstock', 'stock'), oid = await mk('opops', 'ops'), shop = await mk('opshop', 'retail'), OP = await inn('opops'), RR = await inn('oprider');
      const open = (id, tok) => call('POST', '/auth/open', { id }, tok), names = async (tok) => (await call('GET', '/auth/open', undefined, tok)).j;
      assert.ok((await names(A)).some((u) => u.id === sid) && (await names(OP)).every((u) => u.role === 'delivery') && !(await names(RR)).length);
      for (const [id, tok] of [[sid, OP], [oid, RR], [sid, RR], [shop, A]]) assert.equal((await open(id, tok)).s, 403);
      const r = await open(rid, OP); assert.equal(r.s, 200); const T = r.j.token; assert.equal((await call('GET', '/auth/me', undefined, T)).j.id, rid);
      assert.equal((await open(rid, T)).s, 403, 'not from an opened login'); assert.equal((await call('GET', '/users', undefined, T)).s, 403, 'only what the rider may do');
      const k = 'load 2027-01-01 ' + rid; assert.ok(!((await call('POST', '/sync/push', { changes: [{ t: 'days', k, ts: Date.now(), d: { k, closed_at: 1, by_name: 'x', summary: '{}' } }] }, T)).j.rejected ?? []).length);
      const st = (await open(sid, A)).j.token; assert.equal((await call('GET', '/auth/me', undefined, st)).j.role, 'stock');
      await call('POST', '/auth/logout', {}, st); assert.equal((await call('GET', '/auth/me', undefined, st)).s, 401); assert.equal((await call('GET', '/auth/me', undefined, A)).s, 200, 'the own login stays');
      await call('PATCH', '/users/' + oid, { role: 'checker' }, A); assert.equal((await call('GET', '/auth/me', undefined, T)).s, 401, 'ops no more: the opened login ends'); assert.equal((await call('GET', '/auth/me', undefined, RR)).s, 200);
    }
    { // 1.46.51: the day's shortage record: the stock point login may write it, a rider not
      await call('POST', '/users', { username: 'stkshort', password: 'stkpass2', role: 'stock' }, A); const SK = (await call('POST', '/auth/login', { username: 'stkshort', password: 'stkpass2' })).j.token;
      const put = async (tok, k) => !((await call('POST', '/sync/push', { changes: [{ t: 'days', k, ts: Date.now(), d: { k, closed_at: Date.now(), by_name: 'x', summary: '{}' } }] }, tok)).j.rejected ?? []).length;
      assert.ok(await put(SK, 'short 2027-01-01 0'), 'stock: shortage record'); assert.ok(!(await put(SK, '2027-01-01')), 'stock: not a day close'); assert.ok(!(await put(V, 'short 2027-01-01 0')), 'rider: no');
    }
    { // 1.46.50: ops may change a route's regular rider (a delivery login), not who runs the stock point
      const good = async (tok, k, w) => !((await set(tok, k, JSON.stringify(w))).j.rejected ?? []).length, me = { id: v.id, name: 'typed wrongly' };
      const saved = async () => (await pool.query("SELECT d, deleted FROM desk_rows WHERE t = 'settings' AND k = 'route_user:Hill Auto'")).rows[0];
      assert.ok(await good(OD, 'route_user:Hill Auto', me), 'ops: route rider');
      const w = JSON.parse((await saved()).d.v); assert.equal(w.id, v.id); assert.notEqual(w.name, 'typed wrongly', 'the login\'s own name is kept');
      assert.ok(!(await good(OD, 'route_user:Hill Auto', { id: 1, name: 'x' })), 'ops: only a delivery login');
      assert.ok(!(await good(OD, 'route_user:Hill Auto', { id: 99999, name: 'x' })), 'ops: only a login there is');
      assert.ok(!(await good(OD, 'point_user', me)), 'ops: not the stock point person');
      assert.ok(!(await good(V, 'route_user:Hill Auto', me)), 'delivery: not a route rider');
      const x = await call('POST', '/sync/push', { changes: [{ t: 'settings', k: 'route_user:Hill Auto', ts: Date.now() + 5, d: null }] }, OD);
      assert.ok(!(x.j.rejected ?? []).length && (await saved()).deleted, 'ops: no rider');
    }
  }
  assert.equal((await call('DELETE', `/users/${v.id}`, null, V)).s, 403, 'delivery cannot delete users');
  assert.equal((await call('DELETE', '/users/1', null, A)).s, 400, 'not yourself');
  assert.equal((await call('DELETE', `/users/${v.id}`, null, A)).s, 200);
  assert.equal((await call('DELETE', `/users/${v.id}`, null, A)).s, 404, 'already gone');
  assert.equal((await call('GET', '/auth/me', null, V)).s, 401, 'logged out everywhere');
  assert.equal((await call('POST', '/auth/login', { username: 'temp1', password: 'temppass' })).s, 401, 'cannot log in again');
  assert.ok(!(await call('GET', '/users', null, A)).j.some((u) => u.id === v.id), 'not in the list');
  const after = (await pool.query("SELECT d, by_user, deleted FROM desk_rows WHERE t = 'payments' AND k = '777'")).rows[0];
  assert.deepEqual(after, { ...before, deleted: false }, 'their entry untouched');
  assert.equal((await pool.query('SELECT name FROM desk_users WHERE id = $1', [v.id])).rows[0].name, 'Temp Rider', 'name kept for old entries');
  assert.equal((await call('POST', '/users', { username: 'temp1', password: 'another1', role: 'ops' }, A)).s, 200, 'username free again');
  assert.equal((await call('PATCH', `/users/${v.id}`, { name: 'x' }, A)).s, 404, 'a deleted user cannot be edited');
}

// Stock point users receive bills only when separately authorised by an admin.
{
  const stock = (await call('POST', '/users', { username: 'stock1', password: 'stockpass', role: 'stock', can_bills: true }, A)).j;
  const S = (await call('POST', '/auth/login', { username: 'stock1', password: 'stockpass' })).j.token;
  const id = 551001;
  const product = { id, name: 'Milk', code: 'M', cost: 25, stock: 0, price: 30, mrp: 32 };
  const move = { id, product_id: id, kind: 'recv', qty: 12, created_at: Date.now(), counted: null, reason: 'Other supplier receipt' };
  const receipt = { id, bill_no: 'STOCK-RECEIPT-1', supplier: 'Metro', units: 12, total: 300, created_at: move.created_at };
  const push = async (token, rows) => {
    const result = await call('POST', '/sync/push', { changes: rows.map(([t, d]) => ({ t, d, k: String(id), ts: Date.now() })) }, token);
    assert.equal(result.s, 200);
    return result.j.rejected;
  };
  const incoming = [['purchases', receipt], ['stock_moves', move]];
  assert.deepEqual(await push(A, [['products', product]]), []);
  assert.equal((await push(S, incoming)).length, 2, 'upload permission alone is insufficient');
  assert.equal((await call('PATCH', `/users/${stock.id}`, { can_receive_bills: true }, S)).s, 403);
  assert.equal((await call('PATCH', `/users/${stock.id}`, { can_receive_bills: true }, A)).j.can_receive_bills, true);
  assert.equal((await call('GET', '/auth/me', null, S)).j.can_receive_bills, true);
  assert.deepEqual(await push(S, [['products', { ...product, cost: 26, price: 1 }], ...incoming]), []);
  const saved = (await pool.query("SELECT d FROM desk_rows WHERE t='products' AND k=$1", [String(id)])).rows[0].d;
  assert.equal(saved.price, 30, 'receiving can update cost but cannot change selling price');
  assert.equal(saved.cost, 26);
  const savedMove = (await pool.query("SELECT d FROM desk_rows WHERE t='stock_moves' AND k=$1", [String(id)])).rows[0].d;
  assert.equal(savedMove.reason, move.reason);
  assert.equal((await push(S, [['purchases', { ...receipt, units: 99 }], ['stock_moves', { ...move, qty: 99 }]])).length, 2);
  assert.equal((await call('PATCH', `/users/${stock.id}`, { can_receive_bills: false }, A)).s, 200);
  assert.equal((await push(S, [['purchases', receipt], ['stock_moves', { ...move, qty: 13 }]])).length, 2, 'revocation applies to existing sessions');
}

{ // 1.46.63: a statement as PDF or photo: ops and admin only; a scan is used only when its balances agree
  const { bankPdf, makePdf } = await import('../scripts/pdfmake.mjs'), real = globalThis.fetch, O2 = (await call('POST', '/auth/login', { username: 'owner', password: 'secret1' })).j.token, send = (x, tok = O2) => call('POST', '/bills/statement', x, tok), b64 = (b) => b.toString('base64');
  const rows = [['01-01-2027', 'NEFT/AXNPN1/UTIB/PHONEPE', '0.00', '100.00', '4900.00 Dr.'], ['01-01-2027', 'SMS CHRG', '10.00', '0.00', '4910.00 Dr.'], ['02-01-2027', 'CASH', '0.00', '5000.00', '90.00 Cr.'], ['02-01-2027', 'CASH', '0.00', '10.00', '100.00 Cr.']];
  let asked = 0, answer = ''; globalThis.fetch = (u, o) => { if (!/googleapis/.test(String(u))) return real(u, o); asked++; return Promise.resolve(new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: answer }] } }] }))); };
  const a = await send({ pdf: b64(bankPdf(rows)) }); assert.deepEqual([a.s, a.j.scan, a.j.printed, asked], [200, false, '04-01-2027', 0], 'a real PDF never goes to the AI');
  await call('POST', '/users', { username: 'rider9', password: 'ridepass', role: 'delivery' }, O2); const D2 = (await call('POST', '/auth/login', { username: 'rider9', password: 'ridepass' })).j.token; assert.equal((await send({ pdf: b64(bankPdf(rows)) }, D2)).s, 403); assert.equal((await send({ pdf: 'aGVsbG8=' })).s, 400); assert.equal((await send({})).s, 400);
  const gap = await send({ pdf: b64(bankPdf(rows.filter((_, i) => i !== 1))) }); assert.equal(gap.s, 422); assert.match(gap.j.error, /do not agree/);
  const imgs = [{ mime: 'image/jpeg', data: 'AAAA' }]; answer = 'OPENING|500.00\nROW|01-01-2027|CASH|||100.00|600.00\nROW|01-01-2027|X||50.00||550.00';
  const scan = await send({ imgs }); assert.deepEqual([scan.s, scan.j.scan, scan.j.grid.length], [200, true, 4]);
  answer = answer.replace('100.00', '700.00'); assert.equal((await send({ imgs })).s, 422, 'a figure read wrong is not used');
  assert.equal((await send({ pdf: b64(makePdf([[], [], [], [], []])) })).s, 422, 'five scanned pages at once'); globalThis.fetch = real;
}

// logout
assert.equal((await call('POST', '/auth/logout', null, A)).s, 200);
assert.equal((await call('GET', '/auth/me', null, A)).s, 401);
assert.equal((await call('GET', '/auth/nothing', null, A)).s, 401);
console.log('auth ok');
await pool.query('TRUNCATE desk_sessions, desk_users RESTART IDENTITY CASCADE');
process.exit(0);
