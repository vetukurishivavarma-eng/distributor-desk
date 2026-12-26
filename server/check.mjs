// Runs against the real DATABASE_URL: backup round trip, auth, and the totals checker. `npm test` (needs .env).
import assert from 'node:assert/strict';
process.env.PORT = '0';
const { server, pool, checkTotals } = await import('./index.mjs');
await new Promise((r) => server.listening ? r() : server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;
// log in as a throwaway admin (created straight in the DB, removed at the end)
const { hashPassword } = await import('./auth.mjs');
await pool.query("INSERT INTO desk_users(username, name, role, pass) VALUES ('check-admin', 'check', 'admin', $1)", [hashPassword('check-pass-1')]);
const tok = (await (await fetch(base + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'check-admin', password: 'check-pass-1' }) })).json()).token;
const H = { authorization: `Bearer ${tok}`, 'content-type': 'application/json' };

assert.equal((await fetch(base + '/backup', { headers: { authorization: 'Bearer nope' } })).status, 401);
const snap = { app: 'distributor-desk', v: 1, at: Date.now(), data: { products: [{ id: 1, name: 'Taaza ₹ 500ml' }] } };
const put = await fetch(base + '/backup', { method: 'PUT', headers: H, body: JSON.stringify(snap) });
assert.equal(put.status, 200);
const got = await (await fetch(base + '/backup', { headers: H })).json();
assert.deepEqual(got.data, snap);
assert.equal((await fetch(base + '/backup', { method: 'PUT', headers: H, body: '{"app":"x"}' })).status, 400);
assert.equal((await fetch(base + '/bills', { method: 'POST', headers: H, body: JSON.stringify({ pdf: 'aGVsbG8=' }) })).status, 400);
await pool.query('DELETE FROM desk_snapshots WHERE id = $1', [got.id]);

// Real GCMMF bill (2 invoices, read by hand from the scan): must pass with no warnings.
const real = checkTotals(JSON.parse((await import('node:fs')).readFileSync(new URL('./bill-sample.json', import.meta.url), 'utf8')));
assert.deepEqual(real.warnings, []);
assert.equal(real.total, 91066 + 28059);
const bad = checkTotals({ invoices: [{ bill_no: '1', items: [{ name: 'A', qty: 2, rate: 10, amount: 25 }], total: 100 }] });
assert.equal(bad.warnings.length, 2);
assert.equal((await (await fetch(base + '/app/latest', { headers: H })).json()).version_code >= 0, true);

// ---- code-only bill reading (no AI): real OCR text of the GCMMF scan, grid lines erased ----
const { parseBills, parseLine, summarize, fixCode, money } = await import('./parse.mjs');
const truth = JSON.parse((await import('node:fs')).readFileSync(new URL('./bill-sample.json', import.meta.url), 'utf8'));
const pb = parseBills((await import('node:fs')).readFileSync(new URL('./ocr-sample.txt', import.meta.url), 'utf8'));
assert.equal(pb.ok, true, pb.problems.join('; '));
for (const ti of truth.invoices) {
  const g = pb.invoices.find((i) => i.bill_no === ti.bill_no);
  assert.equal(g.total, ti.total);
  for (const it of ti.items) {
    const x = g.items.find((x) => Math.abs(x.amount - it.amount) < 0.011);
    assert.ok(x, `line ${it.code} ${it.amount} missing`);
    for (const k of ['units_per_case', 'qty', 'rate', 'tax']) assert.ok(Math.abs(x[k] - it[k]) < 0.011, `${it.code} ${k} ${x[k]} != ${it[k]}`);
  }
}
assert.match(summarize(pb), /2 bills, total ₹1,19,125/);
assert.equal(fixCode('STDCPO1'), 'STDCP01'); assert.equal(fixCode('TONCPOZ'), 'TONCP02');
assert.equal(money('60762'), 607.62); assert.equal(money('727.20'), 727.2);
// A misread quantity must never get through: 55 crates where the bill says 5 (rate "repaired" to fit) fails the case count.
const bad55 = parseBills(['Bill No. / Date 1167154079/22.11.2026',
  '040390 - CUDCP113 - Amul Masti Curd Pouch 80x140 Gm Crate | 24.11.2026 10.00 80 607.62 55 CRT 3038.10 2.50 75.95 2.50 75.95 3190.00',
  'No.of Cases / Packs 5.000 / 0.000', 'Net Invoice 3190.00'].join('\n'));
assert.equal(bad55.ok, false);
// Amount and line total both misread the same way: the printed net amount catches it.
assert.equal(parseBills(['Bill No. / Date 1166103563/22.11.2026',
  '040120 - STDCP01 - Amul Shakti 24x500 ml Pouch 20.11.2026 33.00 24 727.20 4 CRT 2900.80 0.00 2900.80',
  'No.of Cases / Packs 4.000 / 0.000', 'Net Invoice 2908.80'].join('\n')).ok, false);
assert.equal(parseLine('no item here'), null);
// crate figures printed on each invoice (the sample scan shows the milk bill's closing balance and the curd bill's crates sent)
assert.equal(pb.invoices[0].crate_closing, 275); assert.equal(pb.invoices[1].crates_in_invoice, 40);
const pr = (await import('./parse.mjs')).parseRows('BILL|1166103563|22.11.2026|91066|122/0\nCRATES|104|243\n040120 - STDCP01 - Amul Shakti|33|24|4|CRT|727.20|2908.80|0\nBILL|1167154079|22.11.2026|3038.10|5/0\nCRATES|32|\n040390 - CUDCP113 - Curd|10|80|5|CRT|607.62|3038.10|151.91');
// 26-Dec-2026: bill 1166106439, Gold 12x1 L 35 CRT read as 75: amount / rate gives the quantity back, and the bill proves
{ const rows = ['040120 - STDCP01 - Amul Shakti 24x500 ml|33|24|3|CRT|727.20|2181.60|0', '040140 - FCLCP22 - Amul Gold Special 24x500 ml|37|24|2|CRT|799.20|1598.40|0',
    '040140 - FCLCP23 - Amul Gold Special 12x1 L|74|12|1|CRT|798.24|798.24|0', '040140 - FCLCP01 - Amul Gold 24x500 ml|36|24|20|CRT|795.00|15900.00|0',
    '040140 - FCLCP02 - Amul Gold 12x1 L|72|12|75|CRT|794.04|27791.40|0', '040120 - TONCP02 - Amul Taaza 24x500 ml|30|24|32|CRT|652.20|20870.40|0',
    '040120 - TONCP03 - Amul Taaza 12x1 L|59|12|4|CRT|640.20|2560.80|0', '040120 - TONIP14 - Amul Taaza 2x6 L|321|2|3|CRT|616.80|1850.40|0',
    '040120 - TONCP46 - Amul Taaza 60x180 ml|10|60|4|CRT|519.97|2079.89|0'];
  const g = (await import('./parse.mjs')).parseRows(`BILL|1166106439|25.12.2026|75631|104/0\nCRATES|104|377\n${rows.join('\n')}`);
  const gold = g.invoices[0].items.find((i) => i.code === 'FCLCP02');
  assert.equal(gold.qty, 35, 'Gold 1 L back to 35 crates');
  assert.ok(g.ok, g.problems.join('; ')); }
// 1.46.2: crates sent come from the CRT lines (this short sample has 4 and 5 CRT)
assert.deepEqual(pr.invoices.map((i) => [i.crates_in_invoice, i.crate_closing]), [[4, 243], [5, undefined]]);
{ const { crateSense } = await import('./parse.mjs');
  const inv = (sent, close, items) => crateSense({ bill_no: 'x', crates_in_invoice: sent, crate_closing: close, items });
  const crt = (n) => [{ qty: n, qty_unit: 'CRT' }, { qty: 1, qty_unit: 'CAR' }];
  const cc = (i) => [i.crates_in_invoice, i.crate_closing];
  assert.deepEqual(cc(inv(370, undefined, crt(102))), [102, 370]); // 1166105755: shifted one box left
  assert.deepEqual(cc(inv(328, 347.706, crt(24))), [24, 328]); // 1167156155: closing was the gross weight
  assert.deepEqual(cc(inv(6000004, 10, crt(94))), [94, 10]); // the crate account number in the sent box
  assert.deepEqual(cc(inv(102, 370, crt(102))), [102, 370]); // read right: unchanged
  assert.deepEqual(cc(inv(20, undefined, crt(28))), [28, undefined]); // small misread: not a closing
  assert.deepEqual(cc(inv(0, 0, [{ qty: 7, qty_unit: 'CAR' }])), [0, undefined]); // dairy cartons: GCMMF prints no crates
}
{ const { fixBillYear } = await import('./parse.mjs'); const on = Date.UTC(2026, 11, 18);
  assert.equal(fixBillYear({ bill_date: '2025-12-17' }, on).bill_date, '2026-12-17');
  assert.equal(fixBillYear({ bill_date: '2026-12-17' }, on).bill_date, '2026-12-17');
  assert.equal(fixBillYear({ bill_date: '2026-12-31' }, Date.UTC(2027, 0, 2)).bill_date, '2026-12-31'); // across new year: kept
  assert.equal(fixBillYear({ bill_date: '2027-12-30' }, Date.UTC(2027, 0, 2)).bill_date, '2026-12-30');
}
const { parseCrateLines } = await import('./index.mjs');
assert.deepEqual(parseCrateLines('Here:\nCRATES|1166104370|104|200\n**CRATES | 1167154964 | 32 |  **\nCRATES|12|1|2'),
  { '1166104370': { sent: 104, closing: 200 }, '1167154964': { sent: 32, closing: null } });
// summary: crates (CRT) and cartons (CAR) apart, as GCMMF's "Crate in Current Invoice" counts only crates (client: 102, not 105)
// (summarize is imported at the top)
assert.match(summarize({ invoices: [{ bill_no: '1166104366', bill_date: '2026-12-01', total: 77854, items: [{ qty: 102, qty_unit: 'CRT' }, { qty: 3, qty_unit: 'CAR' }] }] }), /102 crates \+ 3 cartons/);
{ // 1.46.11 another supplier's bill: read by the AI with PROMPT_OTHER, proved by the sums; bill no. kept with the supplier's name
  const { parseOther, summarize } = await import('./parse.mjs');
  const r = parseOther('SUPPLIER|Sri Vijaya Dairy Products\nBILL|INV-101|19.12.2026|1,890.00\nITEM|Amul Butter 100 g|60|1|30|PCS|50|1500|75\nITEM|Cheese slices 200g|130|1|3|PCS|100|300|15');
  assert.ok(r.ok, r.problems.join('; '));
  assert.deepEqual([r.invoices[0].bill_no, r.invoices[0].supplier, r.invoices[0].bill_date, r.invoices[0].total, r.invoices[0].other], ['Sri Vijaya Dairy/INV-101', 'Sri Vijaya Dairy Products', '2026-12-19', 1890, true]);
  assert.deepEqual(r.invoices[0].items.map((i) => [i.name, i.qty, i.units_per_case, i.rate, i.amount, i.tax]), [['Amul Butter 100 g', 30, 1, 50, 1500, 75], ['Cheese slices 200g', 3, 1, 100, 300, 15]]);
  assert.ok(/Sri Vijaya Dairy Products bill INV-101/.test(summarize({ invoices: r.invoices })), 'summary names the supplier, no crates');
  const bad = parseOther('SUPPLIER|X\nBILL|7|01.12.2026|999\nITEM|Ghee 1 L|600|1|2|PCS|500|1000|50');
  assert.ok(!bad.ok && bad.problems.some((p) => /!= total/.test(p)), 'sums not matching the total: not proved');
  // 21-Dec-2026: 24 PCS of 1 L cream read with a pack size of 24 became 576 packets at Rs 9.90: pieces are packets
  const cr = parseOther('SUPPLIER|Metro Cash and Carry India Ltd.\nBILL|TORD10426906587|20.12.2026|5700.13\nITEM|AMUL FRESH CREAM 1L||24|24|PCS|226.2|5428.69|271.44');
  assert.equal(cr.invoices[0].items[0].units_per_case, 1, 'PCS: one packet each');
  const cr2 = parseOther('SUPPLIER|X Dairy\nBILL|9|20.12.2026|500\nITEM|Cream 1 L|250|24|2|BOX|240|480|20');
  assert.equal(cr2.invoices[0].items[0].units_per_case, 1, 'rate close to the MRP: priced per packet, not per box');
  const blank = parseOther('SUPPLIER|Reliance Cash and Carry Limited\nBILL|TORD10426906587|20.12.2026|5700.13\nITEM|AMUL FRESH CREAM 1L||24|24|||5700.13|0');
  assert.equal(blank.invoices[0].items[0].units_per_case, 1, 'no unit printed: pieces');
  const box = parseOther('SUPPLIER|X Dairy\nBILL|10|20.12.2026|1000\nITEM|Butter 100 g|60|20|1|BOX|1000|1000|0');
  assert.equal(box.invoices[0].items[0].units_per_case, 20, 'a real box of 20 stays 20');
}
console.log('code bill parser checks passed');

await pool.query("DELETE FROM desk_users WHERE username = 'check-admin'");
server.close(); await pool.end();
console.log('cloud checks passed');
