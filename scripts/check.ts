// Run: npm test  (Node 22+ strips the TS types)
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { createHash } from 'node:crypto';
import { whenText, billKind, billsToCome, balanceGapWhy } from '../src/logic.ts';
import { crateCount, parseProducts, parseRetailers, diffProducts, normalizePhone, due, ageingDays, orderText, mapHeaders, num, deleteBlock, sha256, isPin, stockDay, noMoves, type StockMoves, creditOver, onDay, daysText, routeToday, linesFrom, EVERY_DAY, DAY, upiLink, isVpa, reminderText, ageBuckets, splitModes, dayBookText, periodRange } from '../src/logic.ts';
{ // 1.46.46: crates GCMMF charges a deposit for: no paneer cartons, no loose 5 / 10 kg buckets; part of a crate = 1
  const w = [{ name: 'Test Milk 24x500 ml Pouch', per_crate: 24, qty: 48 }, { name: 'Paneer 15x200 gm Carton', per_crate: 15, qty: 30 }, { name: 'Dahi 10 Kg Bucket', per_crate: 1, qty: 4 }, { name: 'Dahi Bucket 6x1 Kg Crate', per_crate: 6, qty: 7 }];
  const got = crateCount(w); if (got !== 4) throw new Error('crateCount: expected 4, got ' + got);
}

// Price list with a title row above the header, the way GCMMF sheets often come.
const grid = [
  ['GCMMF PRICE LIST w.e.f 01-11-2026'],
  [],
  ['Sr', 'Material Code', 'Material Description', 'Pack', 'DB Price', 'MRP'],
  [1, '100123', 'Amul Gold Milk', '500 ml', 33.5, 36],
  [2, '100124', 'Amul Butter', '100 g', '₹ 56.00', '62'],
  [3, '', '', '', '', ''],
  [4, '100125', 'Amul Cheese Slice', '200 g', 'n/a', 140],
];
const p = parseProducts(grid);
assert.equal(p.error, undefined);
assert.equal(p.items.length, 2);
assert.equal(p.skipped, 1);
assert.deepEqual(p.items[1], { code: '100124', name: 'Amul Butter', category: 'Butter & ghee', unit: '100 g', price: 56, mrp: 62, stock: null });

// Round-trip through a real xlsx file, as the app does.
const wb = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(grid), 'P');
const buf = XLSX.write(wb, { type: 'base64', bookType: 'xlsx' });
const back = XLSX.utils.sheet_to_json<unknown[]>(XLSX.read(buf, { type: 'base64' }).Sheets.P, { header: 1, defval: '' });
assert.equal(parseProducts(back).items.length, 2);

// Exact header beats substring ("Name" must not grab "Shop Name"'s slot wrongly).
assert.deepEqual(mapHeaders(['Shop Name', 'Mobile No', 'Route'], { name: ['shopname', 'name'], phone: ['mobile'], area: ['route'] }),
  { name: 'Shop Name', phone: 'Mobile No', area: 'Route' });

// Partial re-import: only Butter changes, Gold unchanged, one new product.
const existing = [
  { id: 1, code: '100123', name: 'Amul Gold Milk', unit: '500 ml', price: 33.5, mrp: 36 },
  { id: 2, code: '100124', name: 'Amul Butter', unit: '100 g', price: 54, mrp: 60 },
  { id: 3, code: '', name: 'Amul Lassi', unit: '', price: 20, mrp: 25 },
];
const d = diffProducts(existing, [
  ...p.items,
  { code: '', name: 'AMUL  lassi', category: '', unit: '', price: 22, mrp: 0, stock: null }, // name match, mrp blank keeps old
  { code: '999', name: 'Amul Kool', category: '', unit: '', price: 25, mrp: 30, stock: null },
]);
assert.equal(d.unchanged, 1);
assert.deepEqual(d.changed.map((c) => [c.id, c.oldPrice, c.newPrice, c.newMrp]), [[2, 54, 56, 62], [3, 20, 22, 25]]);
assert.deepEqual(d.added.map((a) => a.name), ['Amul Kool']);

// Same name, two packs, no codes: both kept apart.
const taaza = [{ id: 1, code: '', name: 'Amul Taaza', unit: '500 ml', price: 27, mrp: 28 }, { id: 2, code: '', name: 'Amul Taaza', unit: '1 L', price: 53, mrp: 56 }];
const t2 = diffProducts(taaza, [
  { code: '', name: 'Amul Taaza', category: '', unit: '1 L', price: 54, mrp: 0, stock: null },
  { code: '', name: 'Amul Taaza', category: '', unit: '500 ml', price: 27, mrp: 0, stock: null },
  { code: '', name: 'Amul Taaza', category: '', unit: '', price: 99, mrp: 0, stock: null }, // ambiguous: not guessed onto either
]);
assert.deepEqual(t2.changed.map((c) => [c.id, c.newPrice]), [[2, 54]]);
assert.equal(t2.unchanged, 1);
assert.equal(t2.added.length, 1);
// a price list "per litre" for Taaza 2x6 L kept in packets of 6 L: x6, the pack stays (client 6-Dec-2026)
const six = diffProducts([{ id: 7, code: 'TONIP14', name: 'Amul Taaza 2x6 L Pouch', unit: '6 L', price: 312, mrp: 0, cost: 308.4, per_crate: 2 }],
  [{ code: 'TONIP14', name: 'Taaza 6L (per litre)', category: '', unit: '1 L', price: 53, mrp: 0, stock: null, cost: 51.4, perCrate: 12 }]);
assert.deepEqual(six.changed.map((c) => [c.newPrice, c.newCost, c.perCrate, c.newUnit]), [[318, 308.4, 2, undefined]]);

// Retailers
const r = parseRetailers([['Shop Name', 'Mobile', 'Area', 'Opening Balance'], ['Sri Lakshmi Stores', 9876543210, 'MVP Colony', '1,200'], ['Bad', 'abc', '', ''], ['', '', '', '']]);
assert.equal(r.items.length, 2);
assert.deepEqual(r.items[0], { code: '', name: 'Sri Lakshmi Stores', phone: '919876543210', area: 'MVP Colony', openingDue: 1200, route: '', routeSeq: 0, usual: '' });
assert.equal(r.items[1].phone, '');

assert.equal(normalizePhone('+91 98765-43210'), '919876543210');
assert.equal(normalizePhone('09876543210'), '919876543210');
assert.equal(normalizePhone('9876543210.0'), '919876543210');
assert.equal(normalizePhone('12345'), '');
assert.equal(num('Rs. 1,234.50'), 1234.5);

assert.equal(due(100, 250.5, 50), 300.5);
const day = 86400000;
assert.equal(ageingDays([{ total: 100, at: 0 }, { total: 100, at: 10 * day }], 0, 100, 15 * day), 5);
assert.equal(ageingDays([{ total: 100, at: 0 }], 0, 100, 15 * day), 0);
assert.ok(orderText('Shop', 'Biz', 7, '12 Nov', [{ name: 'Butter', unit: '100 g', qty: 3, price: 56 }], 500).includes('Order total: ₹168'));

console.log('all checks passed');

// Delete guard: history blocks hard delete; a mistaken, unused item can go.
assert.equal(deleteBlock('product', { orders: 0 }), null);
assert.match(deleteBlock('product', { orders: 2 })!, /2 past orders/);
assert.equal(deleteBlock('retailer', { orders: 0, payments: 0, openingDue: 0 }), null);
assert.match(deleteBlock('retailer', { orders: 0, payments: 1, openingDue: 0 })!, /1 payment/);
assert.ok(deleteBlock('retailer', { orders: 0, payments: 0, openingDue: 500 }));
assert.equal(sha256('abc'), createHash('sha256').update('abc').digest('hex'));
assert.equal(sha256('1234' + 'a'.repeat(80)), createHash('sha256').update('1234' + 'a'.repeat(80)).digest('hex')); // multi-block
assert.ok(isPin('1234') && !isPin('12a4') && !isPin('123'));

console.log('delete-guard + pin checks passed');

// Returns credit dues like payments.
assert.equal(due(100, 500, 200, 50.5), 349.5);

// Stock by day: opening + received + adjusted + returned - delivered - damaged = closing, worked back from stock now.
{
  const m = (o: Partial<StockMoves>): StockMoves => ({ ...noMoves(), ...o });
  // Now 70. Yesterday: received 100, delivered 60, damaged 2, 1 good return. Today (after): delivered 30, received 10.
  const y = stockDay(70, m({ recv: 100, out: 60, dmg: 2, ret: 1 }), m({ out: 30, recv: 10 }));
  assert.equal(y.closing, 90); // 70 + 30 - 10
  assert.equal(y.opening, 51); // 90 - (100 + 1 - 60 - 2)
  assert.equal(y.opening + y.recv + y.adj + y.ret - y.out - y.dmg, y.closing);
  assert.deepEqual(stockDay(5, noMoves(), noMoves()), { ...noMoves(), opening: 5, closing: 5 });
}
console.log('returns + stock checks passed');

// Credit limit: 0 = no limit; only the part over the limit is reported.
assert.equal(creditOver(9000, 5000, 0), 0);
assert.equal(creditOver(9000, 1000, 10000), 0); // exactly at the limit is fine
assert.equal(creditOver(9000, 1500.5, 10000), 500.5);
assert.equal(creditOver(-2000, 5000, 4000), 0); // advance covers it
console.log('credit-limit checks passed');

// Routes: weekday bitmask, visit order, standing order -> lines.
{
  const fri = new Date(2026, 10, 13, 9).getTime(); // Friday
  const MWF = (1 << 1) | (1 << 3) | (1 << 5);
  assert.ok(onDay(MWF, fri) && !onDay(MWF, fri + DAY) && onDay(EVERY_DAY, fri + DAY));
  assert.equal(daysText(MWF), 'Mon Wed Fri');
  assert.equal(daysText(EVERY_DAY), 'Every day');
  const rs = [
    { name: 'C shop', route: 'MVP', route_days: EVERY_DAY, route_seq: 0 },
    { name: 'B shop', route: 'MVP', route_days: MWF, route_seq: 2 },
    { name: 'A shop', route: 'MVP', route_days: EVERY_DAY, route_seq: 0 },
    { name: 'D shop', route: 'MVP', route_days: 1 << 2, route_seq: 1 }, // Tuesdays only
    { name: 'E shop', route: 'Gajuwaka', route_days: EVERY_DAY, route_seq: 1 },
  ];
  assert.deepEqual(routeToday(rs, 'MVP', fri).map((r) => r.name), ['B shop', 'A shop', 'C shop']);
  const ps = [{ id: 1, price: 30 }, { id: 2, price: 50 }];
  assert.deepEqual(linesFrom([{ product_id: 1, qty: 20 }, { product_id: 9, qty: 5 }, { product_id: 2, qty: 0 }, { product_id: null, qty: 3 }], ps),
    [{ product: ps[0], qty: 20 }]); // deleted product, zero qty and unlinked rows dropped
}
console.log('route + standing-order checks passed');

// UPI deep link + reminder text.
{
  const l = upiLink('9876543210@ybl', 'Sri Sai Agencies', 1250.5, 'Dues Lakshmi & Co');
  assert.equal(l, 'upi://pay?pa=9876543210%40ybl&pn=Sri%20Sai%20Agencies&am=1250.50&cu=INR&tn=Dues%20Lakshmi%20%26%20Co');
  assert.ok(!upiLink('a@ybl', 'X', 0, 'n').includes('am='));
  assert.ok(isVpa('sai.agencies@okhdfcbank') && isVpa('9876543210@ybl') && !isVpa('9876543210') && !isVpa('a b@ybl'));
  const t = reminderText('Shop', 'Biz', 500, undefined, 'biz@ybl');
  assert.ok(t.includes('*biz@ybl*') && t.includes('upi://pay?pa=biz%40ybl') && !t.includes('\n\n\n'));
  assert.ok(!reminderText('Shop', 'Biz', 500).includes('UPI'));
}

// Ageing buckets: FIFO, opening balance = 30+, sum = due.
{
  const now = 100 * DAY;
  const os = [{ total: 300, at: now - 40 * DAY }, { total: 200, at: now - 20 * DAY }, { total: 100, at: now - 10 * DAY }, { total: 50, at: now - 2 * DAY }];
  assert.deepEqual(ageBuckets(os, 0, 0, now), [50, 100, 200, 300]);
  assert.deepEqual(ageBuckets(os, 0, 350, now), [50, 100, 150, 0]); // 300 + 50 of the 200 paid off
  assert.deepEqual(ageBuckets(os, 1000, 900, now), [50, 100, 200, 400]); // opening 100 still unpaid -> 30+
  assert.deepEqual(ageBuckets(os, -100, 0, now), [50, 100, 200, 200]); // advance clears the oldest
  assert.deepEqual(ageBuckets(os, 0, 9999, now), [0, 0, 0, 0]);
  assert.deepEqual(ageBuckets([{ total: 10, at: now - 7.9 * DAY }, { total: 20, at: now - 8 * DAY }, { total: 40, at: now - 30.5 * DAY }, { total: 80, at: now - 31 * DAY }], 0, 0, now), [10, 20, 40, 80]);
}
console.log('upi + ageing checks passed');

// Day book: cash / UPI / other split and the shareable text.
{
  const modes = [{ mode: 'Cash', t: 1200.5 }, { mode: 'UPI', t: 800 }, { mode: 'Cheque', t: 500 }, { mode: 'Bank', t: 100 }];
  assert.deepEqual(splitModes(modes), { cash: 1200.5, upi: 800, other: 600, total: 2600.5 });
  const txt = dayBookText('Biz', '13 Nov', { orders: 12, sales: 15000, modes, returns: 0, damaged: 56, crates: { given: 40, taken: 35 } });
  assert.ok(txt.includes('Cash in hand (expected): ₹1,200.50') && txt.includes('Godown damage: ₹56') && !txt.includes('Returns') && !txt.includes('\n\n\n'));
  assert.ok(txt.endsWith('Crates: 40 given, 35 back'));
}

// Report periods are [from, to) local-day ranges.
{
  const now = new Date(2026, 0, 15, 14, 30).getTime(); // 15 Jan 2026
  assert.deepEqual(periodRange('Today', now), [new Date(2026, 0, 15).getTime(), new Date(2026, 0, 16).getTime()]);
  assert.deepEqual(periodRange('7 days', now), [new Date(2026, 0, 9).getTime(), new Date(2026, 0, 16).getTime()]);
  assert.deepEqual(periodRange('This month', now), [new Date(2026, 0, 1).getTime(), new Date(2026, 1, 1).getTime()]);
  assert.deepEqual(periodRange('Last month', now), [new Date(2025, 11, 1).getTime(), new Date(2026, 0, 1).getTime()]); // across the year
}

// Sales export: the xlsx the app writes (type 'array') reads back with the same lib.
{
  const wb2 = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb2, XLSX.utils.json_to_sheet([{ Product: 'Amul Gold', Qty: 20, 'Value (Rs)': 670 }]), 'Products');
  const bytes = new Uint8Array(XLSX.write(wb2, { type: 'array', bookType: 'xlsx' }));
  assert.deepEqual(XLSX.utils.sheet_to_json(XLSX.read(bytes, { type: 'array' }).Sheets.Products), [{ Product: 'Amul Gold', Qty: 20, 'Value (Rs)': 670 }]);
}
console.log('day-book + sales report checks passed');

// ---- bill lines -> products (real GCMMF bill lines) ----
{
  const { matchLine, billUnits } = await import('../src/logic.ts');
  const prods = [
    { id: 1, code: 'S001', name: 'Gold Milk', unit: '500 ml' },
    { id: 2, code: '', name: 'Gold Milk', unit: '1 L' },
    { id: 3, code: 'S002', name: 'Taaza Toned Milk', unit: '500 ml' },
    { id: 4, code: 'CUDCP99', name: 'Masti Curd', unit: '450 g' },
    { id: 5, code: '', name: 'Gold Special Milk', unit: '500 ml' },
  ];
  const L = (code: string, name: string, upc = 24, qty = 2) => ({ code, name, units_per_case: upc, qty, rate: 1, amount: 1 });
  assert.equal(matchLine(L('CUDCP99', 'Amul Masti Curd Pouch 24x450 Gm Crate'), prods)?.id, 4); // by code
  assert.equal(matchLine(L('FCLCP01', 'Amul Gold 24x500 ml Pouch'), prods)?.id, undefined); // "milk" not on the line: ask
  const prods2 = prods.map((p) => ({ ...p, name: p.name.replace(' Milk', '') }));
  assert.equal(matchLine(L('FCLCP01', 'Amul Gold 24x500 ml Pouch'), prods2)?.id, 1);
  assert.equal(matchLine(L('FCLCP02', 'Amul Gold 12x1 L Pouch', 12), prods2)?.id, 2); // size picks 1 L
  assert.equal(matchLine(L('FCLCP22', 'Amul Gold Special 24x500 ml Pouch'), prods2)?.id, 5); // more words wins
  assert.equal(matchLine(L('X', 'Amul Masti Dahi 5 Kg Bucket', 1), prods2), null);
  assert.equal(billUnits(L('', '', 24, 22)), 528);
  assert.equal(billUnits({ ...L('', '', 1, 3) }), 3);
  // GCMMF changes the material code of the same item (CUDCP96 -> CUDDP96): same bill name = same product, the new code becomes an alias
  const { codesOf, hasCode, addCode, isGcmmfCode, packTag, pname } = await import('../src/logic.ts');
  const real = [
    { id: 10, code: 'CUDCP96 / CUDDP96', name: 'Amul Masti Dahi Pouch 12x1 Kg Crate', unit: '1 kg' },
    { id: 11, code: 'CUDCP99', name: 'Amul Masti Curd Pouch 24x450 Gm Crate', unit: '450 g' },
    { id: 12, code: 'CUDCP127', name: 'Amul Masti Dahi Bucket 6x1 Kg Crate', unit: '1 kg' },
  ];
  assert.equal(matchLine(L('CUDDP96', 'Amul Masti Curd Pouch 24x450 Gm Crate'), real)?.id, 10); // alias code wins over a misread name
  assert.equal(matchLine(L('CUDEP127', 'Amul Masti Dahi Bucket 6x1 Kg Crate', 6), real)?.id, 12); // new code, same bill name
  assert.equal(matchLine(L('CUDEP99', 'Amul Masti Curd Pouch 24x450 gm crate'), real)?.id, 11);
  assert.deepEqual(codesOf('CUDCP96 / CUDDP96'), ['CUDCP96', 'CUDDP96']);
  assert.ok(hasCode(real[0], 'cuddp96') && !hasCode(real[0], 'CUDCP9'));
  assert.equal(addCode('CUDCP127', 'CUDEP127'), 'CUDCP127 / CUDEP127');
  assert.equal(addCode('CUDCP127 / CUDEP127', 'cudep127'), 'CUDCP127 / CUDEP127');
  assert.ok(isGcmmfCode('CUDCP96 / CUDDP96') && !isGcmmfCode('S001') && !isGcmmfCode(''));
  assert.equal(pname({ name: 'Amul Taaza 24x500 ml Pouch', unit: '500 ml' }), 'Amul Taaza 24x500 ml Pouch'); // size already in the name
  assert.equal(pname({ name: 'Gold Milk', unit: '1 L' }), 'Gold Milk 1 L');
  assert.equal(packTag({ name: 'Amul Masti Dahi 10 Kg Bucket', unit: '10 kg' }), '');
  assert.equal(packTag({ name: 'Amul Taaza 2x6 L Pouch', unit: '1 L' }), '1 L'); // sold by the litre: say so
  console.log('bill matching checks passed');
}
{ // 26-Dec-2026: the 500 ml line read with the 1 L code, and the check of a scanned bill
  const { matchLine, billCheck, billVsStock } = await import('../src/logic.ts');
  const P = [{ id: 1, code: 'FCLCP01', name: 'Amul Gold 24x500 ml Pouch', unit: '500 ml', mrp: 36, cost: 33.13 }, { id: 2, code: 'FCLCP02', name: 'Amul Gold 12x1 L Pouch', unit: '1 L', mrp: 72, cost: 66.17 }];
  const l = (code: string, name: string, qty: number, per: number, rate: number, mrp: number) => ({ code, name, qty, units_per_case: per, rate, amount: Math.round(qty * rate * 100) / 100, mrp, qty_unit: 'CRT' });
  const half = l('FCLCP02', 'Amul Gold 24x500 ml Pouch', 2, 24, 795, 36), litre = l('FCLCP02', 'Amul Gold 12x1 L Pouch', 3, 12, 794.04, 72), bill = { items: [half, litre], total: 3972.12 };
  assert.deepEqual(bill.items.map((x) => matchLine(x, P)?.id), [1, 2], 'a wrong code does not beat name, MRP and price');
  assert.equal(matchLine(l('FCLCP02', 'Amul Gold 24x500 ml Pouch', 1, 12, 794.04, 72), P)?.id, 2, 'a misread name does not beat code, MRP and price');
  const at = (ids: number[], b = bill, crates: number | null = 5) => billCheck(b, ids.map((i) => P[i - 1]), P, crates).issues.map((x) => `${x.line}:${x.text}`);
  assert.deepEqual(at([1, 2]), ['0:code FCLCP02 is the code of Amul Gold 12x1 L Pouch'], 'right product, still asked to look');
  assert.equal(at([2, 2]).length, 4, 'the wrong product: pack, MRP, price and two lines on one product');
  const good = { ...bill, items: [{ ...half, code: 'FCLCP01' }, litre] };
  assert.deepEqual(at([1, 2], good), []); assert.deepEqual(at([1, 2], good, 6), ['-1:lines add up to 5 crates, the bill says 6']);
  assert.deepEqual(at([1, 2], { ...good, total: 4972.12 }), ['-1:lines add up to 3972.12, the bill total is 4972.12']);
  assert.deepEqual(at([1, 2], { ...good, items: [{ ...good.items[0], units_per_case: 12 }, litre] })[0], '0:name says 24 in a case, read as 12');
  assert.match(at([1, 2], { ...good, items: [{ ...good.items[0], qty: 20 }, litre] })[0], /0:20 × 795 is not 1590/);
  const S = (a: number, b: number) => [{ product_id: 1, name: P[0].name, qty: a }, { product_id: 2, name: P[1].name, qty: b }];
  assert.deepEqual(billVsStock(bill, S(48, 36), P), { diffs: [], packets: 84 });
  assert.deepEqual(billVsStock(bill, S(0, 84), P).diffs.map((d) => [d.bill, d.stock]), [[48, 0], [36, 84]]);
  // "500gms" on another supplier's bill went into Butter 10x10 g: the size is read, and without a sure product the app asks
  const B = [{ id: 5, code: 'BTRCP02', name: 'Amul Butter 30x500 Gm CP', unit: '500 g', mrp: 325, cost: 288 }, { id: 6, code: 'BTRCP17', name: 'Amul Butter 100x10x10 g', unit: '10 g', mrp: 690, cost: 599 }];
  const g = { code: '', name: 'Butter 500gms 325/-', qty: 60, units_per_case: 1, rate: 303, amount: 17000 };
  assert.equal(matchLine(g, B), null);
  const o = (p: (typeof B)[0] | 'new') => billCheck({ items: [g], total: 0, other: true }, [p], B, null).issues.map((x) => x.text);
  assert.deepEqual(o(B[0]), []); assert.deepEqual(o('new').length, 1); assert.deepEqual(o(B[1]), ['pack on the bill 500g, product 10g', 'price 283.33 a packet, last time 599']);
  const M = { id: 7, code: 'BMKCP01', name: 'Amul Spiced Buttermilk 60x200 MI Pouch', unit: '200 ml' };
  assert.deepEqual(billCheck({ items: [{ ...l('BMKCP01', M.name, 1, 60, 600, 0) }], total: 600 }, [M], [M], 1).issues, [], 'the very same name: no alarm every day');
  { // what "Add to stock" will do, shown before saving
    const { stockPlan } = await import('../src/logic.ts'), A = { id: 1, name: 'Butter 500 g', stock: 5 };
    const r = stockPlan([{ product: A, line: '1', units: 60 }, { product: A, line: '2', units: 10 }, { product: null, newName: 'New', line: '3', units: 4 }, { product: null, line: '4', units: 9 }, { product: A, line: '5', units: 0 }]);
    assert.deepEqual(r.items.map((x) => [x.name, x.isNew, x.before, x.add, x.after]), [['Butter 500 g', false, 5, 70, 75], ['New', true, 0, 4, 4]], 'two lines, one product: one row');
    assert.deepEqual([r.skipped, r.packets], [['4', '5'], 74]);
  }
  console.log('scanned bill checks passed');
}
{
  const { productFromLine, matchLine } = await import('../src/logic.ts');
  const p = productFromLine({ hsn: '040120', code: 'STDCP01', name: 'Amul Shakti 24x500 ml Pouch', units_per_case: 24, qty: 4, rate: 727.2, amount: 2908.8, mrp: 33 });
  assert.deepEqual(p, { name: 'Amul Shakti 24x500 ml Pouch', code: 'STDCP01', unit: '500 ml', category: 'Milk', price: 30.3, mrp: 33 });
  // Metro's bill: Fresh Cream is the GCMMF carton already in the list, and never a "milk" product
  const other = (name: string, hsn = '') => ({ hsn, code: '', name, units_per_case: 1, qty: 24, rate: 226.2, amount: 5428.69 });
  const creams = [{ id: 1, code: 'AFCCP01', name: 'Amul Fresh Cream 12x1 Ltr TP', unit: '1 L' }, { id: 2, code: 'AFCCP03', name: 'Amul Fresh Cream 32X250 mL TP', unit: '250 ml' }, { id: 3, code: 'AWCCP01', name: 'Amul Whipping Cream 12 x 1 Ltr', unit: '1 L' }];
  assert.equal(matchLine(other('AMUL FRESH CREAM 1L'), creams)?.id, 1); assert.equal(matchLine(other('AMUL FRESH CREAM 250ML'), creams)?.id, 2);
  const cat = (name: string, hsn = '') => productFromLine(other(name, hsn)).category;
  assert.deepEqual([cat('AMUL FRESH CREAM 1L'), cat('AMUL FRESH CREAM 1L', '040150'), cat('AMUL BUTTER 500G', '0405'), cat('AMUL CHEESE SLICES 200G'), cat('AMUL GHEE 1L')],
    ['Dairy · Milk & cream', 'Dairy · Milk & cream', 'Dairy · Butter', 'Dairy · Cheese', 'Dairy · Ghee']);
  assert.deepEqual([cat('Amul Taaza Milk 500 ml', '0401'), cat('Amul Masti Buttermilk 200 ml'), cat('Amul Fresh Paneer 45 x 200 g', '0406')], ['Milk', 'Curd & buttermilk', 'Paneer & cheese']);
  assert.equal(productFromLine({ code: 'CUDBP45', name: 'Amul Masti Dahi 5 Kg Bucket', units_per_case: 1, qty: 1, rate: 352.15, amount: 352.15 }).unit, '5 kg');
  assert.equal(productFromLine({ hsn: '040390', code: 'X', name: 'Amul Gold 12x1 L Pouch', units_per_case: 12, qty: 1, rate: 794.04, amount: 794.04 }).unit, '1 L');
  console.log('new-product-from-bill checks passed');
}
{
  const { loads, sumOf } = await import('../src/logic.ts');
  const L = loads([
    { assigned_to: 5, delivered_at: null, lines: [{ product_id: 7, name: 'Gold', unit: '500 ml', qty: 10, returned: 0 }] },
    { assigned_to: 5, delivered_at: 9, lines: [{ product_id: 7, name: 'Gold', unit: '500 ml', qty: 10, returned: 1 }, { product_id: 8, name: 'Curd', unit: '1 kg', qty: 2, returned: 0 }] },
    { assigned_to: 0, delivered_at: null, lines: [{ product_id: 8, name: 'Curd', unit: '1 kg', qty: 3, returned: 0 }] },
  ]);
  assert.deepEqual(L.get(5)!.map((r) => [r.name, r.loaded, r.kept, r.back]), [['Curd', 2, 2, 0], ['Gold', 20, 9, 1]]);
  assert.equal(sumOf(L.get(5)!, 'loaded'), 22); assert.equal(sumOf(L.get(0)!, 'loaded'), 3);
  console.log('dispatch load checks passed');
}
// ---- profit: landing price -> rate to shops ----
{
  const { landingCost, profitReport } = await import('../src/logic.ts');
  // real GCMMF curd line: 5 crates x 24, amount 2400 + 5% GST 120 -> 21 per packet
  assert.equal(landingCost({ code: 'C', name: 'Dahi 400g', units_per_case: 24, qty: 5, rate: 480, amount: 2400, tax: 120 }), 21);
  assert.equal(landingCost({ code: 'M', name: 'Taaza', units_per_case: 24, qty: 10, rate: 600, amount: 6000 }), 25); // milk: no GST
  assert.equal(landingCost({ code: 'M', name: 'x', units_per_case: 24, qty: 0, rate: 0, amount: 0 }), 0);
  const L = (o: Partial<import('../src/logic.ts').SaleLine>) => ({ product_id: 1, name: 'Taaza', unit: '500 ml', retailer_id: 1, shop: 'Ram', qty: 10, price: 27, cost: 25, ...o });
  const R = (o: Partial<import('../src/logic.ts').ReturnLine>) => ({ product_id: 1, name: 'Taaza', unit: '500 ml', retailer_id: 1, shop: 'Ram', qty: 1, price: 27, cost: 25, restock: 0, ...o });
  const r = profitReport(
    [L({}), L({ retailer_id: 2, shop: 'Sita', qty: 20, price: 26 }), L({ name: 'Curd', unit: '400 g', qty: 5, price: 24, cost: 21 }), L({ name: 'Old', qty: 3, price: 30, cost: 0 })],
    [R({ restock: 1, qty: 2 }), R({ qty: 1 }), R({ retailer_id: null, shop: null, qty: 4 }), R({ cost: 0, restock: 1 })]);
  // sales costed: 270 + 520 + 120 = 910; cost 250 + 500 + 105 = 855; gross 55
  assert.equal(r.sales, 910); assert.equal(r.cost, 855); assert.equal(r.gross, 55);
  // returns: restocked 2 x (27-25)=4, thrown 1 x 27 = 27 -> 31; godown damage 4 x 25 = 100
  assert.equal(r.returnsLoss, 31); assert.equal(r.damageLoss, 100);
  assert.equal(r.profit, 55 - 31 - 100);
  assert.equal(r.uncosted, 90); assert.equal(r.uncostedLines, 1); assert.equal(r.uncostedReturns, 1);
  assert.equal(r.products.find((x) => x.name === 'Curd')!.profit, 15);
  assert.equal(r.shops.find((x) => x.name === 'Sita')!.profit, 20);
  assert.equal(r.shops.find((x) => x.name === 'Ram')!.profit, 20 + 15 - 31);
  assert.equal(profitReport([], []).margin, 0);
  console.log('profit checks passed');
}

// ---- unreadable spreadsheet files: the client's real Intune-encrypted files ----
{
  const { sheetFileProblem } = await import('../src/logic.ts');
  assert.match(sheetFileProblem(Buffer.from('\0MSMAMARPCRYPT\0\0\x10\0\0\x01').toString('base64'))!, /Intune/);
  assert.equal(sheetFileProblem(Buffer.from('PK\x03\x04 normal xlsx').toString('base64')), null);
  console.log('file problem checks passed');
}

// ---- the client's own sheet layouts (synthetic rows, same headers and quirks) ----
{
  const { parseRetailers, parseProducts } = await import('../src/logic.ts');
  const rg = [
    ['Uttamam Infra – Retailers list as on 25-11-2026'], ['Usual order = latest route list received ... retailer ... Quantities in packets'], [],
    ['S.No', 'Route', 'Retailer', 'Usual order', 'Order value (₹, current prices)', 'Order list date', 'Pending (₹) as on 21-11', 'Remarks'],
    [1, 'Ajay Van', 'Amul Parlour X', 'Taaza 60, Curd 450g 24', 5329.24, '21-11', '', ''],
    [2, 'Ajay Van', 'Raju Shop', 'Gold 1L 360', 24228, '21-11', 4228, ''],   // "Shop" in a data row must not be taken for the header
    [3, 'Murthy Auto', 'Tea Town', 'Taaza 6L (crt) 3', 1872, '21-11', 1873, ''],
    [4, 'Not sure', 'Skykane', '', '', '', 4043, 'Match to confirm'],
    ['', '', 'TOTAL', '', '127,490.39', '', '41,694.00', ''],
  ];
  const r = parseRetailers(rg);
  assert.equal(r.items.length, 4, 'TOTAL row skipped');
  assert.deepEqual(r.items.map((x) => [x.name, x.route, x.routeSeq, x.openingDue]),
    [['Amul Parlour X', 'Ajay Van', 1, 0], ['Raju Shop', 'Ajay Van', 2, 4228], ['Tea Town', 'Murthy Auto', 1, 1873], ['Skykane', '', 0, 4043]]);
  assert.equal(r.items[0].usual, 'Taaza 60, Curd 450g 24');
  const pg = [
    ['Uttamam Infra – Product list'], ['Cost = GCMMF basic rate per crate ÷ units'],
    ['S.No', 'GCMMF code', 'Product', 'Units per crate', 'GCMMF basic rate per crate (₹)', 'GST %', 'Cost per unit (₹)', 'Our sale price (₹)', 'Margin per unit (₹)', 'Margin %', 'MRP (₹)', 'Remarks'],
    [1, 'CUDCP118', 'Masti Dahi pouch 120g (small curd)', 90, 683.57, 5, '7.97', 8.5, '0.53', '6.6%', 10, 'New'],
    [9, 'FPRCP07', 'Fresh paneer 200g (15/carton)', 15, 1266.3, 0, '84.42', 89.2, '4.78', '5.7%', 105, ''],
  ];
  const p = parseProducts(pg);
  assert.deepEqual(p.items[0], { code: 'CUDCP118', name: 'Masti Dahi pouch 120g (small curd)', category: 'Curd & buttermilk', unit: '120 g',
    price: 8.5, mrp: 10, stock: null, cost: 7.97, perCrate: 90 }); // NOT the per-crate rate, NOT "Units per crate" as the pack
  assert.equal(p.items[1].category, 'Paneer & cheese');
  console.log('client sheet layout checks passed');
}

// ---- usual order -> standing order ----
{
  const { parseUsual, matchUsual, usualToStanding } = await import('../src/logic.ts');
  const P = [
    { id: 1, name: 'Masti Dahi pouch 120g (small curd)', unit: '120 g', category: 'Curd & buttermilk', per_crate: 90 },
    { id: 2, name: 'Masti Dahi pouch 140g (small curd, old)', unit: '140 g', category: 'Curd & buttermilk' },
    { id: 3, name: 'Masti Dahi pouch 450g', unit: '450 g', category: 'Curd & buttermilk' },
    { id: 4, name: 'Masti Dahi pouch 1kg', unit: '1 kg', category: 'Curd & buttermilk' },
    { id: 5, name: 'Masti Dahi bucket 1kg', unit: '1 kg', category: 'Curd & buttermilk' },
    { id: 7, name: 'Masti Dahi bucket 10kg', unit: '10 kg', category: 'Curd & buttermilk' },
    { id: 9, name: 'Fresh paneer 200g (15/carton)', unit: '200 g', category: 'Paneer & cheese' },
    { id: 20, name: 'Amul Taaza 500ml', unit: '500 ml', category: 'Milk' }, { id: 21, name: 'Amul Taaza 1L', unit: '1 L', category: 'Milk' },
    { id: 22, name: 'Amul Taaza 6L', unit: '6 L', category: 'Milk', per_crate: 2 },
    { id: 23, name: 'Amul Gold 500ml', unit: '500 ml', category: 'Milk' }, { id: 24, name: 'Amul Gold 1L', unit: '1 L', category: 'Milk' },
    { id: 25, name: 'Amul Gold Special 500ml', unit: '500 ml', category: 'Milk' }, { id: 26, name: 'Amul Taaza 200ml', unit: '200 ml', category: 'Milk' },
  ];
  assert.deepEqual(parseUsual('Taaza 60, Gold 1L 12, Taaza 6L (crt) 3'), [
    { label: 'Taaza', qty: 60, crates: false }, { label: 'Gold 1L', qty: 12, crates: false }, { label: 'Taaza 6L (crt)', qty: 3, crates: true }]);
  const id = (l: string) => matchUsual(l, P)?.id ?? null;
  assert.equal(id('Curd 450g'), 3); assert.equal(id('Curd 1kg'), 4, 'pouch beats bucket'); assert.equal(id('Curd 1kg bucket'), 5);
  assert.equal(id('Curd 10kg bucket'), 7); assert.equal(id('Small curd'), 1, 'smallest current pouch, not the old one');
  assert.equal(id('Paneer'), 9); assert.equal(id('Taaza'), 20, '500 ml by default'); assert.equal(id('Taaza 1L'), 21);
  assert.equal(id('Gold'), 23, 'plain Gold, not Gold Special'); assert.equal(id('Gold Spl'), 25); assert.equal(id('Gold Spl 1L'), null);
  assert.equal(id('Small milk'), null, 'no product is called milk here: not guessed'); assert.equal(id('Shakti'), null);
  assert.equal(matchUsual('Small milk', [...P, { id: 30, name: 'Spiced buttermilk 200ml', unit: '200 ml', category: 'Curd & buttermilk' }]), null, '"milk" is not "buttermilk"');
  assert.equal(matchUsual('Small milk', [...P, { id: 31, name: 'Amul Taaza Toned Milk 200ml', unit: '200 ml', category: 'Milk' }])?.id, 31);
  const s = usualToStanding('Taaza 60, Gold 36, Curd 450g 24, Taaza 6L (crt) 3, Shakti 12, Taaza 10', P);
  assert.deepEqual(s.lines, [{ productId: 20, qty: 70 }, { productId: 23, qty: 36 }, { productId: 3, qty: 24 }, { productId: 22, qty: 6 }]);
  assert.deepEqual(s.unmatched, ['Shakti']);
  console.log('usual order checks passed');
}

// ---- typed dates + stock points ----
{
  const { parseDay, dayText, stockPoints, pointOf, MAIN_POINT } = await import('../src/logic.ts');
  const keep = new Date(2026, 10, 26, 7, 30).getTime();
  assert.equal(new Date(parseDay('16-11-2026', keep)!).getDate(), 16);
  assert.equal(new Date(parseDay('16/11/26', keep)!).getHours(), 7, 'keeps the time of day');
  assert.equal(parseDay('31-02-2026', keep), null); assert.equal(parseDay('yesterday', keep), null);
  assert.equal(dayText(parseDay('5-1-2027', keep)!), '05-01-2027');
  assert.equal(pointOf(''), MAIN_POINT); assert.equal(pointOf('Stock point'), MAIN_POINT); assert.equal(pointOf(' Ajay Van '), 'Ajay Van');
  const L = (qty: number, returned = 0) => ({ product_id: 1, name: 'Taaza', unit: '500 ml', qty, returned });
  const sp = stockPoints(
    [{ route: 'Ajay Van', total: 280, delivered_at: 1, lines: [L(10, 2)] }, { route: 'Ajay Van', total: 140, delivered_at: null, lines: [L(5)] },
     { route: 'Murthy Auto', total: 56, delivered_at: 1, lines: [L(2)] }, { route: '', total: 28, delivered_at: null, lines: [L(1)] }],
    [{ route: 'Ajay Van', due: 100 }, { route: 'Ajay Van', due: -5 }, { route: 'Murthy Auto', due: 0 }, { route: '', due: 40 }],
    [{ route: 'Ajay Van', amount: 200 }, { route: '', amount: 28 }]);
  assert.deepEqual(sp.points.map((p) => p.name), [MAIN_POINT, 'Ajay Van', 'Murthy Auto'], 'stock point first');
  const ajay = sp.points[1];
  assert.deepEqual([ajay.loaded, ajay.kept, ajay.back, ajay.onVan, ajay.sales, ajay.collected, ajay.dues, ajay.delivered], [15, 8, 2, 5, 420, 200, 100, 1]);
  const main = sp.points[0];
  assert.deepEqual([main.loaded, main.kept, main.onVan, main.dues], [1, 1, 0, 40], 'counter sales are kept at once');
  assert.deepEqual([sp.total.loaded, sp.total.kept, sp.total.back, sp.total.onVan, sp.total.sales, sp.total.collected], [18, 11, 2, 5, 504, 228]);
  // a van shop that came to the stock point to buy: counted at the stock point (kept at once), not on its van
  const sp2 = stockPoints([{ route: 'Ajay Van', counter: 1, total: 56, delivered_at: null, lines: [L(2)] }, { route: 'Ajay Van', total: 28, delivered_at: null, lines: [L(1)] }],
    [{ route: 'Ajay Van', due: 0 }], []);
  assert.deepEqual([sp2.points[0].orders, sp2.points[0].kept, sp2.points[0].sales], [1, 2, 56], 'stock point sale');
  assert.deepEqual([sp2.points[1].orders, sp2.points[1].loaded, sp2.points[1].onVan], [1, 1, 1], 'van keeps only its own bill');
  console.log('stock point + date checks passed');
}

// ---- fresh list with section rows + GCMMF packaged dairy list ----
{
  const { parseProducts, groupOf, matchUsual } = await import('../src/logic.ts');
  const fresh = [['Uttamam Infra – Amul price list as on 26-11-2026'], ['GCMMF rates ...'],
    ['S.No', 'GCMMF code', 'Product', 'Units per crate', 'GCMMF rate per crate (₹)', 'GST %', 'Cost per unit (₹)', 'Our sale price per unit (₹)', 'Our sale price per crate (₹)', 'Margin per unit (₹)', 'Margin per crate (₹)', 'Margin %', 'MRP (₹)', 'Remarks'],
    ['MILK'], [1, 'TONCP02', 'Taaza 500ml', 24, 652.2, 0, 27.175, 28.25, 678, 1.075, 25.8, 0.04, 30, ''],
    [3, 'TONIP14', 'Taaza 6L (per litre)', 12, 616.8, 0, 51.4, 52, 624, 0.6, 7.2, 0.01, '321 per 6L', '₹624 per crate'],
    ['CURD & BUTTERMILK'], [12, 'CUDCP99', 'Curd 450g', 24, 654.4, 5, 28.63, 30.66, 735.84, 2.03, 48.72, 0.07, 35, ''],
    ['PANEER'], [18, 'FPRCP07', 'Paneer 200g (15 per carton)', 15, 1266.3, 0, 84.42, 89.2, 1338, 4.78, 71.7, 0.05, 105, '']];
  const f = parseProducts(fresh, 'fresh');
  assert.equal(f.skipped, 0);
  assert.deepEqual(f.items.map((p) => [p.code, p.category, p.unit, p.price, p.cost, p.perCrate]), [
    ['TONCP02', 'Milk', '500 ml', 28.25, 27.18, 24], ['TONIP14', 'Milk', '1 L', 52, 51.4, 12],
    ['CUDCP99', 'Curd & buttermilk', '450 g', 30.66, 28.63, 24], ['FPRCP07', 'Paneer', '200 g', 89.2, 84.42, 15]]);
  assert.ok(f.items.every((p) => groupOf(p.category) === 'fresh'));
  const dairy = [['Material', 'Description', 'Quantity per CRT/CAR', 'MRP', 'Ret Margin Rs', 'Retailer Price', 'Ret Margin%', 'Tax on Ret Margin Rs', 'WD Margin Rs', 'WD Margin %', 'Tax on WD Margin %', 'Base Pr Before Tax/LDP', 'Price to WD', 'GST Rs', 'GST %'],
    ['ABCCP01', 'Amul Butter Cake Classic 24x150 Gm      ', 24, 80, 16, 64, 20, 0.8, 4, 5, 0.2, 56.95, 59.8, 2.85, 5],
    ['ICCCP01', 'Amul Vanilla Cone 24x110ml', 24, 40, 8, 32, 20, 0, 2, 5, 0, 28, 30, 1.5, 5],
    ['GHECP01', 'Amul Ghee 20x1 Ltr Pouch', 20, 650, 30, 620, 5, 0, 10, 2, 0, 580, 600, 20, 5]];
  const dd = parseProducts(dairy, 'dairy');
  assert.deepEqual(dd.items.map((p) => [p.code, p.category, p.price, p.cost, p.perCrate, p.mrp, p.stock]), [
    ['ABCCP01', 'Dairy · Bakery & snacks', 64, 59.8, 24, 80, null], ['ICCCP01', 'Dairy · Ice cream', 32, 30, 24, 40, null], ['GHECP01', 'Dairy · Ghee', 620, 600, 20, 650, null]]);
  assert.ok(dd.items.every((p) => groupOf(p.category) === 'dairy'));
  // Taaza 6L is sold per litre but the usual order says "Taaza 6L (crt)": still the same product
  const P = f.items.map((p, i) => ({ id: i + 1, name: p.name, unit: p.unit, category: p.category, per_crate: p.perCrate }));
  assert.equal(matchUsual('Taaza 6L (crt)', P)?.name, 'Taaza 6L (per litre)');
  assert.equal(matchUsual('Taaza', P)?.name, 'Taaza 500ml');
  console.log('fresh + packaged dairy list checks passed');
}

// Scanned pages -> PDF: JPEG size from the SOF marker, one page per photo, xref offsets point at each object.
{
  const { jpegSize, jpegsToPdf, b64ToBytes, bytesToB64 } = await import('../src/logic.ts');
  // SOI, APP0 (len 16), SOF0: 8-bit, h 1700, w 1200, 3 channels
  const jpg = (h: number, w: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, ...new Array(14).fill(0), 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, ...new Array(9).fill(0), 0xff, 0xd9]);
  assert.deepEqual(jpegSize(jpg(1700, 1200)), { w: 1200, h: 1700, ch: 3 });
  assert.equal(jpegSize(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), null);
  const pdf = jpegsToPdf([jpg(1700, 1200), jpg(1200, 1700)]);
  const txt = new TextDecoder('latin1').decode(pdf);
  assert.ok(txt.startsWith('%PDF-1.4') && txt.trimEnd().endsWith('%%EOF'));
  assert.match(txt, /\/Count 2 /);
  assert.match(txt, /\/MediaBox \[0 0 595 843\]/);
  assert.match(txt, /\/MediaBox \[0 0 595 420\]/);
  const xref = Number(txt.match(/startxref\n(\d+)/)![1]);
  assert.ok(txt.slice(xref).startsWith('xref'));
  const offs = [...txt.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  assert.equal(offs.length, 8);
  offs.forEach((o, i) => assert.ok(txt.slice(o).startsWith(`${i + 1} 0 obj`)));
  assert.throws(() => jpegsToPdf([]), /No pages/);
  assert.deepEqual([...b64ToBytes(bytesToB64(jpg(5, 6)))], [...jpg(5, 6)]);
  assert.deepEqual([...b64ToBytes(bytesToB64(jpg(5, 6)).replace(/(.{8})/g, '$1\n'))], [...jpg(5, 6)]); // Android base64 has line breaks
  console.log('scan -> PDF checks passed');
}

// ---- final stock on shelf: shelf count in the day's stock, the Excel template and reading it back ----
{
  const { stockDay, noMoves, shelfTemplate, parseShelfSheet, SHELF_COL } = await import('../src/logic.ts');
  // 100 open + 20 in - 50 out, counted 65 on the shelf (5 short): closing = the count
  const d = stockDay(65, { ...noMoves(), recv: 20, out: 50, cnt: -5 }, noMoves());
  assert.deepEqual([d.opening, d.closing], [100, 65]);
  // morning check 3 short on a 100 opening: opening on shelf 97, closing follows
  const m = stockDay(67, { ...noMoves(), mcnt: -3, out: 30 }, noMoves());
  assert.deepEqual([m.opening, m.opening + m.mcnt, m.closing], [100, 97, 67]);
  const ps = [
    { id: 11, code: 'T5', name: 'Taaza', unit: '500 ml', category: 'Milk', stock: 40 },
    { id: 12, code: '', name: 'Curd', unit: '400 g', category: 'Curd', stock: 10 },
    { id: 13, code: '', name: 'Curd', unit: '1 kg', category: 'Curd', stock: 3 },
    { id: 14, code: 'IC1', name: 'Kesar Kulfi', unit: '60 ml', category: 'Dairy · Ice cream', stock: 0 },
  ];
  const t = shelfTemplate(ps);
  assert.deepEqual(Object.keys(t[0]), ['ID', 'Code', 'Product', 'Pack', 'Group', 'Stock in app', SHELF_COL]);
  assert.equal(t[3].Group, 'Packaged dairy');
  // the template as it comes back from Excel (a header row, the user filled some rows)
  const rt = (rows: (typeof t)) => [Object.keys(rows[0]), ...rows.map((r) => Object.values(r))];
  const filled = t.map((r) => ({ ...r }));
  filled[0][SHELF_COL] = 38 as any; filled[1][SHELF_COL] = '0' as any; filled[2][SHELF_COL] = '' as any; filled[3][SHELF_COL] = 'abc' as any;
  const r = parseShelfSheet(rt(filled), ps);
  assert.equal(r.error, null);
  assert.deepEqual(r.lines, [{ id: 11, qty: 38 }, { id: 12, qty: 0 }], 'blank = not counted, 0 = counted as zero');
  assert.equal(r.blank, 1); assert.equal(r.unmatched.length, 1); assert.match(r.unmatched[0], /not a number/);
  // re-typed by hand without the ID column: code, then name + pack
  const hand = [['Shelf count 30-11'], ['Code', 'Product', 'Pack', 'Final stock'], ['T5', '', '', 41], ['', 'curd', '1 KG', 2], ['', 'Curd', '', 5], ['', 'Ghee', '1 L', 3]];
  const h = parseShelfSheet(hand, ps);
  assert.deepEqual(h.lines, [{ id: 11, qty: 41 }, { id: 13, qty: 2 }]);
  assert.deepEqual(h.unmatched, ['Curd', 'Ghee 1 L'], 'a name with two packs needs the pack');
  assert.match(parseShelfSheet([['Code', 'Product']], ps).error!, /column/);
  // a real .xlsx round trip through the same lib the app uses
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(filled), 'Shelf stock');
  const back = XLSX.read(XLSX.write(wb, { type: 'base64', bookType: 'xlsx' }), { type: 'base64' });
  const grid = XLSX.utils.sheet_to_json<unknown[]>(back.Sheets['Shelf stock'], { header: 1, defval: '', raw: true });
  assert.deepEqual(parseShelfSheet(grid, ps).lines, [{ id: 11, qty: 38 }, { id: 12, qty: 0 }]);
  console.log('shelf stock checks passed');
}

// ---- shop locations: distances, fastest order fallback, following the plan, navigation link ----
{
  const { km, planStops, followedPlan, trailKm, pathKm, navUrl } = await import('../src/logic.ts');
  assert.ok(Math.abs(km({ lat: 17.7215, lng: 83.3050 }, { lat: 17.7466, lng: 83.3326 }) - 4.04) < 0.02, 'haversine');
  // stops on a line east of the start, given shuffled: nearest-next + 2-opt visits them west to east
  const S = { lat: 17.70, lng: 83.20 };
  const stops = [0.05, 0.01, 0.04, 0.02, 0.03].map((d) => ({ lat: 17.70, lng: 83.20 + d }));
  assert.deepEqual(planStops(S, stops), [1, 3, 4, 2, 0]);
  // 2-opt fixes a nearest-next trap: start in the middle, then the route should not zig-zag
  const zig = [{ lat: 0, lng: 1 }, { lat: 0, lng: -1.1 }, { lat: 0, lng: 2 }, { lat: 0, lng: -2 }];
  const o = planStops({ lat: 0, lng: 0 }, zig);
  const len = (ord: number[]) => pathKm([{ lat: 0, lng: 0 }, ...ord.map((i) => zig[i])]);
  assert.ok(len(o) <= len([0, 1, 2, 3]) && len(o) <= len([0, 2, 1, 3]) + 1e-9, 'no worse than the obvious orders');
  assert.deepEqual(planStops(null, [{ lat: 1, lng: 1 }]), [0]);
  assert.deepEqual(followedPlan([5, 6, 7, 8], [5, 7, 6]), { same: 1, of: 3 });
  assert.deepEqual(followedPlan([5, 6, 7, 8], [5, 6, 8]), { same: 3, of: 3 }, 'skipping an undelivered shop is still in order');
  // standing still with GPS jitter adds nothing; driving 1 km east adds ~1 km
  const jitter = Array.from({ length: 50 }, (_, i) => ({ lat: 17.7 + (i % 2) * 0.00005, lng: 83.3 }));
  assert.equal(trailKm(jitter), 0);
  const drive = Array.from({ length: 21 }, (_, i) => ({ lat: 17.7, lng: 83.3 + i * 0.000473 }));
  assert.ok(Math.abs(trailKm(drive) - 1) < 0.1);
  assert.equal(navUrl({ lat: 17.7, lng: 83.3 }, true), 'google.navigation:q=17.7,83.3&mode=d');
  assert.match(navUrl({ lat: 17.7, lng: 83.3 }, false), /maps\/dir\/\?api=1&destination=17.7,83.3&travelmode=driving/);
  console.log('route + location checks passed');
}

// ---- Home: previous dues pending vs today's bills to collect ----
{
  const { splitDues } = await import('../src/logic.ts');
  assert.deepEqual(splitDues([
    { start: 1000, billed: 500, end: 1500 },  // old 1000 unpaid + 500 billed today
    { start: 1000, billed: 0, end: 700 },   // paid 300 against old dues, nothing new
    { start: 1000, billed: 500, end: 1200 },  // billed 500, paid 300: the day's bill first -> old 1000 + today 200
    { start: 0, billed: 400, end: 400 },      // new shop today
    { start: -200, billed: 500, end: 300 },   // had an advance, billed 500: owes 300, all of it today's
    { start: 800, billed: 0, end: -50 },    // paid everything and more
  ]), { prev: 2700, today: 1400 });
  const { splitDue } = await import('../src/logic.ts');
  assert.deepEqual(splitDue({ start: 5000, billed: 600, end: 5000 }), { prev: 5000, today: 0 }, "today's bill paid: only the old dues are left");
  assert.deepEqual(splitDue({ start: 5000, billed: 600, end: 4600 }), { prev: 4600, today: 0 }, 'more than the bill: the rest off the old dues');
  assert.deepEqual(splitDue({ start: 5000, billed: 600, end: 600 }), { prev: 0, today: 600 }, 'exactly the old dues paid');
  assert.deepEqual(splitDue({ start: -100, billed: 600, end: 300 }), { prev: 0, today: 300 }, 'an advance and a part payment');
  console.log('dues split checks passed');
}

// ---- GCMMF crates: credited = previous closing + sent - closing (client's example, 26-11 supply) ----
{
  const { crateDays } = await import('../src/logic.ts');
  const c = crateDays([
    { k: '2026-11-26', sent: 104 + 32, closing: 243 },
    { k: '2026-11-25', sent: 130, closing: 380 },     // first day: no earlier balance -> nothing credited
    { k: '2026-11-27', sent: 140, closing: 383 },     // closing rose by exactly the crates sent -> zero credited
    { k: '2026-11-28', sent: null, closing: null },   // no bill: skipped, chain continues from 27th
    { k: '2026-11-29', sent: 100, closing: 300 },
  ]);
  assert.deepEqual(c.days.map((d) => [d.k, d.prev, d.credited, d.zero]), [
    ['2026-11-25', null, null, false], ['2026-11-26', 380, 273, false], ['2026-11-27', 243, 0, true],
    ['2026-11-28', 383, null, false], ['2026-11-29', 383, 183, false]]);
  assert.equal(c.totalSent, 506); assert.equal(c.avgSent, 126.5);      // 506 / 4 days with bills
  assert.equal(c.avgCredited, 152);                                      // (273 + 0 + 183) / 3 days with an earlier balance
  assert.equal(c.avgHeld, 326.5);                                        // mean of 380, 243, 383, 300
  assert.equal(c.zeroDays, 1);
  // closing known but crates sent unknown: nothing credited is claimed
  assert.equal(crateDays([{ k: '2026-12-01', sent: 136, closing: 243 }, { k: '2026-12-02', sent: null, closing: 243 }]).days[1].credited, null);
  console.log('crate account checks passed');
}

// ---- Business as on date: the partners' check (client's figures, 20-10 to 26-11 confirmed, estimate to 2-12) ----
{
  const { businessCheck } = await import('../src/logic.ts');
  const base = { opening: 170603.44, topups: 29922, confirmedProfit: 137816.63, confirmedDays: 38, appProfit: 0, appDays: 0,
    cratesHeld: 243 * 150, expensePerMonth: 46500, investment: 823337, interestPerLakh: 1000 };
  const conf = businessCheck({ ...base, days: 38, missingDays: 0 });
  assert.deepEqual([conf.should, conf.balance, conf.exact], [338342.07, 301892.07, true]);
  const est = businessCheck({ ...base, days: 44, missingDays: 6 });
  assert.equal(Math.round(est.avgProfit), 3627); assert.equal(Math.round(est.estimate), 21761);
  assert.equal(Math.round(est.profit), 159577); assert.equal(Math.round(est.should), 360103); assert.equal(Math.round(est.balance), 323653);
  assert.equal(est.expenses, 68200); assert.equal(Math.round(est.interest), 12076); assert.equal(Math.round(est.afterCosts), 279827);
  assert.equal(est.exact, false);
  // bills entered in the app replace the estimate day by day
  const app = businessCheck({ ...base, days: 44, appProfit: 22000, appDays: 6, missingDays: 0 });
  assert.equal(app.profit, 159816.63); assert.equal(app.estimate, 0);
  console.log('business check passed');
}

// ---- crates per SUPPLY date: one closing balance per day, never added up ----
{
  const { dayCrates, billDateKey } = await import('../src/logic.ts');
  assert.equal(billDateKey('2026-12-01'), '2026-12-01'); assert.equal(billDateKey('1.12.2026'), '2026-12-01'); assert.equal(billDateKey(''), null);
  const day = dayCrates([
    { bill_no: '1166104366', crates_sent: 102, crate_closing: 202 },  // milk, first bill
    { bill_no: '1166104370', crates_sent: 20, crate_closing: 210 },   // milk, later bill: its closing is the milk balance
    { bill_no: '1167154964', crates_sent: 32, crate_closing: 40 },    // curd
    { bill_no: '1167154969', crates_sent: 5, crate_closing: null },   // curd, balance not printed: earlier curd balance stands
  ]);
  assert.deepEqual(day, { sent: 159, closing: 210 }); // one balance: the latest milk bill's (no entry times: the larger)
  // 4-Dec-2026: milk + curd bill both print the same running balance 348 (201 + 147): taken once, not 696
  assert.deepEqual(dayCrates([{ bill_no: '1166104659', crates_sent: 111, crate_closing: 348, created_at: 1 }, { bill_no: '1167155256', crates_sent: 36, crate_closing: 348, created_at: 2 }]), { sent: 147, closing: 348 });
  // different balances: the bill added last carries the day's balance
  assert.deepEqual(dayCrates([{ bill_no: '1166000002', crates_sent: 10, crate_closing: 300, created_at: 5 }, { bill_no: '1167000001', crates_sent: 5, crate_closing: 290, created_at: 1 }]).closing, 300);
  assert.deepEqual(dayCrates([{ bill_no: '1166', crates_sent: null, crate_closing: null }]), { sent: null, closing: null });
  console.log('crates per supply date checks passed');
}

// ---- bank messages from the WhatsApp group ----
{
  const { parseBankText, parseBankAi, sameTransfer, dayStart } = await import('../src/logic.ts');
  const now = new Date(2026, 11, 3, 15).getTime();
  // an exported chat (Android): header lines, a two-line message, a non-money message, a credit
  const chat = [
    '03/12/2026, 10:15 - Pujitha: Rs.50,000.00 debited from A/c XX1234 on 03-12-26 to GCMMF ANAND. UTR No BKIDN26337123456',
    '03/12/2026, 10:16 - Pujitha: Transferred to HDFC current a/c',
    'INR 12000 IMPS Ref 633712345678',
    '03/12/2026, 10:20 - Ravi: ok madam',
    '02/12/2026, 18:05 - Pujitha: Your A/c XX1234 is credited with Rs 3,450 by UPI from SRI LAKSHMI STORES',
  ].join('\n');
  const t = parseBankText(chat, now);
  assert.equal(t.length, 3);
  assert.deepEqual([t[0].dir, t[0].amount, t[0].to, t[0].utr, dayStart(t[0].at!)], ['out', 50000, 'GCMMF', 'BKIDN26337123456', new Date(2026, 11, 3).getTime()]);
  assert.deepEqual([t[1].dir, t[1].amount, t[1].to, t[1].utr], ['out', 12000, 'HDFC', '633712345678']);
  assert.deepEqual([t[2].dir, t[2].amount, dayStart(t[2].at!)], ['in', 3450, new Date(2026, 11, 2).getTime()]);
  // copied messages (iPhone style header) and a bare pasted SMS with its own date
  const ios = parseBankText('[03/12/26, 9:05:11 AM] Pujitha: ₹ 25,500 sent to Gujarat Co-op Milk Mktg Fed, UTR: 334455667788', now);
  assert.deepEqual([ios.length, ios[0].to, ios[0].amount, ios[0].utr], [1, 'GCMMF', 25500, '334455667788']);
  const sms = parseBankText('Rs 8,000.50 debited from your A/c XX99 on 01Dec26 towards NEFT to HDFC BANK. Ref no N335261234', now);
  assert.deepEqual([sms[0].amount, sms[0].to, sms[0].utr, dayStart(sms[0].at!)], [8000.5, 'HDFC', 'N335261234', new Date(2026, 11, 1).getTime()]);
  assert.equal(parseBankText('ok madam\nsend tomorrow', now).length, 0);
  // screenshots: the AI's TXN lines
  const ai = parseBankAi('TXN|03-12-2026|DEBIT|1,00,000.00|GCMMF ANAND|UTR 4455\nnoise\nTXN|03-12-2026|CREDIT|500|Ram Stores|', now);
  assert.deepEqual(ai.map((x) => [x.dir, x.amount, x.to, x.utr]), [['out', 100000, 'GCMMF', 'UTR4455'], ['in', 500, '', '']]);
  // already entered: same UTR, or same amount the same day
  const e = { at: new Date(2026, 11, 3, 11).getTime(), amount: 50000, note: 'UTR BKIDN26337123456' };
  assert.ok(sameTransfer(t[0], e)); assert.ok(!sameTransfer(t[1], e));
  assert.ok(sameTransfer({ at: t[0].at, amount: 50000, utr: '' }, { ...e, note: '' }));
  // a bank alert email (subject + body as the server keeps it): one transaction, the email date when the text has none
  const { parseBankMail } = await import('../src/logic.ts');
  const mail = parseBankMail('Transaction Alert\nDear Customer,\n\nYour A/c XX1234 is debited for Rs.50,000.00 on 03-12-2026\n\nNEFT to GCMMF ANAND, UTR: BKIDN26337123456\nAvl Bal Rs 1,23,456.00', 0, now)!;
  assert.deepEqual([mail.dir, mail.amount, mail.to, mail.utr, dayStart(mail.at!)], ['out', 50000, 'GCMMF', 'BKIDN26337123456', new Date(2026, 11, 3).getTime()]);
  const noDate = parseBankMail('Rs 12,000 transferred to HDFC BANK a/c', new Date(2026, 11, 2, 18).getTime(), now)!;
  assert.deepEqual([noDate.to, dayStart(noDate.at!)], ['HDFC', new Date(2026, 11, 2).getTime()]);
  assert.equal(parseBankMail('Your statement for November is ready', 1, now), null);
  console.log('bank message checks passed');
}

// ---- GCMMF indent: whole crates, message ----
{ // 1.46.59: the daily report for WhatsApp: the staff text never carries profit, balances or who holds money
  const { dailyReportText, shortName } = await import('../src/logic.ts');
  assert.equal(shortName({ name: 'Amul Test Curd Pouch 24x450 Gm Crate', unit: '450 g' }), 'Test Curd Pouch 24x450 Gm'); assert.equal(shortName({ name: 'Test Milk', unit: '500 ml' }), 'Test Milk 500 ml');
  const d = { day: new Date(2027, 0, 1).getTime(), final: true, bills: 50, sales: 105000.4, collected: 98000, cash: 40000, upi: 58000, other: 0, due: 190000,
    people: [{ who: 'Rider A', counted: 9, waiting: 0, lines: [{ name: 'Gold 24x500 ml Pouch', short: 2 }, { name: 'Curd', short: -5 }] }, { who: 'Rider B', counted: 4, waiting: 0, lines: [] }, { who: 'Rider C', counted: 0, waiting: 3, lines: [] }, { who: 'Rider D', counted: 2, waiting: 1, lines: [] }],
    gcmmf: { typed: true, extra: 12, short: 24 }, staffCheck: ['1 bill not marked delivered'],
    own: { ways: [{ label: 'Cash', amount: 40000 }, { label: 'UPI to BOI', amount: 58000 }], billProfit: 4321, expected: 4567, realised: -1234, expenses: 0, boi: -777, central: 888, gcmmf: null, gcmmfFinal: false, paidGcmmf: 0, held: 6666, holders: [{ name: 'Holder Z', amount: 6666 }], gap: 5555, check: ['BOI is below zero'] } };
  const st = dailyReportText('staff', d), ow = dailyReportText('owners', d);
  for (const x of ['Sales: *₹1,05,000* (50 bills)', '• Cash: ₹40,000', '*Rider A*:', '• Curd: 5 excess\n• Gold 24x500 ml Pouch: 2 short', '*Rider B*: OK ✅', '*Rider C*: not counted yet', '*Rider D*: OK so far, 1 product not counted', 'GCMMF sent: 24 short, 12 extra', '• 1 bill not marked delivered']) { assert.ok(st.includes(x), x); if (x !== '• Cash: ₹40,000') assert.ok(ow.includes(x), x); }
  for (const x of [/profit/i, /realised/i, /holder/i, /BOI/, /central/i, /gap/i, /expenses/i, /4,321|4,567|1,234|777|888|6,666|5,555/]) assert.ok(!x.test(st), `staff text shows ${x}`);
  for (const x of ["On the day's bills: *₹4,321*", 'Realised: −₹1,234', 'Expenses: none entered', 'BOI: −₹777', 'GCMMF: not known', '• Holder Z: ₹6,666', 'money not found: *₹5,555*', '• BOI is below zero']) assert.ok(ow.includes(x), x);
  assert.ok(!st.includes('⚠️')); assert.ok(dailyReportText('staff', { ...d, final: false }).includes('Final count not saved')); assert.ok(dailyReportText('staff', { ...d, staffCheck: [] }).includes('Nothing pending'));
}
{
  const { indentQty, indentText } = await import('../src/logic.ts');
  assert.deepEqual(indentQty(30, 24), { packets: 48, crates: 2 }, '30 packets asked = 2 crates of 24');
  assert.deepEqual(indentQty(48, 24), { packets: 48, crates: 2 });
  assert.deepEqual(indentQty(7, 0), { packets: 7, crates: 0 }, 'per crate unknown: packets');
  assert.deepEqual(indentQty(0, 24), { packets: 0, crates: 0 });
  const rows = [{ name: 'Amul Fresh Paneer 15x200 gm Carton', unit: '200 g', category: 'Paneer', per_crate: 15, qty: 30 }, { name: 'Curd', unit: '450 g', category: 'Curd & buttermilk', per_crate: 24, qty: 48 },
    { name: 'Amul Gold 24x500 ml Pouch', unit: '500 ml', category: 'Milk', per_crate: 24, qty: 504, code: 'FCLCP01' }, { name: 'Bhakti', unit: '500 ml', category: 'Milk', per_crate: 0, qty: 15 }, { name: 'None', unit: '', category: 'Milk', per_crate: 12, qty: 0 }];
  assert.equal(indentText({ name: 'TEST AGENCY', no: '123' }, new Date(2026, 11, 27).getTime(), rows), `*MILK ORDER 27-12-2026*
---------------------------
👤 *AMD Name:* TEST AGENCY
🆔 *Retailer No:* 123
---------------------------
*Items Ordered:*
▪️ Amul Gold 24x500 ml Pouch: 21
▪️ Bhakti 500 ml: 15 pkts
▪️ Curd 450 g: 2
▪️ Amul Fresh Paneer 15x200 gm Carton: 2`);
  assert.ok(!indentText({ name: 'A', no: '' }, 0, rows).includes('Retailer No'));
  console.log('indent checks passed');
}

// ---- product names = GCMMF bill names ----
{
  const { billNameChanges } = await import('../src/logic.ts');
  const ps = [{ id: 1, code: 'TONCP02', name: 'Taaza', unit: '500 ml' }, { id: 2, code: '', name: 'Curd', unit: '400 g' }, { id: 3, code: 'FCLCP01', name: 'Amul Gold 24x500 ml Pouch', unit: '500 ml' }];
  const L = (code: string, name: string) => ({ code, name, units_per_case: 24, qty: 1, rate: 1, amount: 1 });
  const ch = billNameChanges(ps, [L('TONCP02', 'Amul Taaza 24x500 ml Pouch'), L('TONCP02', 'Amul Taaza old name'), L('FCLCP01', 'Amul Gold 24x500 ml Pouch')]);
  assert.deepEqual(ch.map((c) => [c.id, c.old, c.name]), [[1, 'Taaza 500 ml', 'Amul Taaza 24x500 ml Pouch']], 'newest bill wins; same name skipped');
  // the closest line wins: plain "Gold" is Amul Gold, not Amul Gold Special (even when Special comes first on the bill)
  const g = billNameChanges([{ id: 9, code: '', name: 'Gold', unit: '500 ml' }], [L('FCLCP22', 'Amul Gold Special 24x500 ml Pouch'), L('FCLCP01', 'Amul Gold 24x500 ml Pouch')]);
  assert.deepEqual(g.map((c) => [c.name, c.code]), [['Amul Gold 24x500 ml Pouch', 'FCLCP01']]);
  // once "Gold" carries FCLCP01, the Gold Special line (FCLCP22) is not word-matched to it any more
  const { matchLine } = await import('../src/logic.ts');
  assert.equal(matchLine(L('FCLCP22', 'Amul Gold Special 24x500 ml Pouch'), [{ id: 9, code: 'FCLCP01', name: 'Amul Gold 24x500 ml Pouch', unit: '500 ml' }]), null);
  console.log('bill name checks passed');
}

// ---- shops' WhatsApp orders (client's own messages) ----
{
  const { parseOrderMessages, matchOrderItem, sizeKey } = await import('../src/logic.ts');
  assert.equal(sizeKey('Gold 1 Lit'), 'ml1000'); assert.equal(sizeKey('Amul Taaza 2x6 L Pouch'), 'ml6000'); assert.equal(sizeKey('Curd 1kg Bucket'), 'g1000');
  assert.equal(sizeKey('Amul Masti Curd Pouch 80x140Gm Crate'), 'g140');
  const msg = `[04/12, 6:23 pm] Mavayyaa: JI📦 MILK ORDER 2-12-2026*
---------------------------
👤 *AMD Name:* UTTAMAM INFRA
S🆔 *Retailer No:* 
1034045
---------------------------
*Items Ordered:*
▪️ Shakti 500ml: 3
▪️ Gold Special 500ml: 2
      Gold spl. 1L.     1
▪️ Gold 500ml:  21
▪️ Gold 1 Lit:  7
▪️ Taaza 500ml:  34
      Taaza 1L.    1
▪️ Taaza 6 Lit: 3
▪️ Taaza 180ml: 4
▪️ Curd 140g: 4
▪️ Curd 450g: 18
▪️ Curd 1kg Pouch:  6
▪️ Curd 1kg Bucket: 2
      Curd 10kg bucket. 4
      Paneer 200g.      3
[04/12, 6:23 pm] Mavayyaa: Gold 1L.  20 crt

 Taaza 500ml.  1 crt

Gold 500ml.     2 crt

 Taaza 500ml.  1crt
 Gold 500ml.   1 crt
 Shakti  500ml. 1 crt this is how i get indent.`;
  const o = parseOrderMessages(msg);
  assert.equal(o.length, 2);
  assert.equal(o[0].retailerNo, '1034045'); assert.equal(new Date(o[0].date!).getDate(), 2);
  assert.deepEqual(o[0].lines.map((l) => [l.name, l.qty, l.crates]), [
    ['Shakti 500ml', 3, false], ['Gold Special 500ml', 2, false], ['Gold spl. 1L', 1, false], ['Gold 500ml', 21, false], ['Gold 1 Lit', 7, false],
    ['Taaza 500ml', 34, false], ['Taaza 1L', 1, false], ['Taaza 6 Lit', 3, false], ['Taaza 180ml', 4, false], ['Curd 140g', 4, false],
    ['Curd 450g', 18, false], ['Curd 1kg Pouch', 6, false], ['Curd 1kg Bucket', 2, false], ['Curd 10kg bucket', 4, false], ['Paneer 200g', 3, false]]);
  assert.deepEqual(o[1].lines.map((l) => [l.name, l.qty, l.crates]), [['Gold 1L', 20, true], ['Taaza 500ml', 1, true], ['Gold 500ml', 2, true],
    ['Taaza 500ml', 1, true], ['Gold 500ml', 1, true], ['Shakti  500ml', 1, true]]);
  // matching to the client's products (their own names and GCMMF bill names)
  const ps = [
    { id: 1, name: 'Shakti 500ml', unit: '500 ml' }, { id: 2, name: 'Amul Gold Special 24x500 ml Pouch', unit: '500 ml' }, { id: 3, name: 'Gold Spl 1L', unit: '1 L' },
    { id: 4, name: 'Amul Gold 24x500 ml Pouch', unit: '500 ml' }, { id: 5, name: 'Gold 1L', unit: '1 L' }, { id: 6, name: 'Taaza 500ml', unit: '500 ml' },
    { id: 7, name: 'Taaza 1L', unit: '1 L' }, { id: 8, name: 'Taaza 6L (per litre)', unit: '1 L' }, { id: 9, name: 'Taaza 180ml (small milk)', unit: '180 ml' },
    { id: 10, name: 'Curd 140g', unit: '140 g' }, { id: 11, name: 'Curd 450g', unit: '450 g' }, { id: 12, name: 'Curd 1kg packet', unit: '1 kg' },
    { id: 13, name: 'Curd 1kg bucket', unit: '1 kg' }, { id: 14, name: 'Amul Masti Dahi 10 Kg Bucket', unit: '10 kg' }, { id: 15, name: 'Amul Fresh Paneer 15x200 gm Carton', unit: '200 g' },
  ];
  assert.deepEqual(o[0].lines.map((l) => matchOrderItem(l.name, ps)?.id ?? null), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  assert.deepEqual(o[1].lines.map((l) => matchOrderItem(l.name, ps)?.id ?? null), [5, 6, 4, 6, 4, 1]);
  console.log('whatsapp order checks passed');
}

{ // app.json and the Android build must carry the same version: the in-app updater falls back to app.json (1.23.0 asked to update forever)
  const fs = await import('node:fs');
  const aj = JSON.parse(String(fs.readFileSync('app.json', 'utf8'))).expo;
  const gp = 'android/app/build.gradle';
  if (fs.existsSync(gp)) {
    const g = String(fs.readFileSync(gp, 'utf8'));
    assert.equal(Number(/versionCode (\d+)/.exec(g)![1]), aj.android.versionCode, 'app.json versionCode = build.gradle versionCode');
    assert.equal(/versionName "([^"]+)"/.exec(g)![1], aj.version, 'app.json version = build.gradle versionName');
  }
  console.log('version checks passed');
}

{ // 1.24.0 the client's price list layout (Uttamam_Price_List_04-12-2026.xlsx): names as on the GCMMF bill, rename by code, round trip
  const { priceListSheet } = await import('../src/logic.ts');
  const H = ['S.No', 'GCMMF code', 'Product (as on GCMMF bill)', 'Units per crate', 'GCMMF rate per crate (₹)', 'GST %', 'Cost per unit (₹)', 'Our sale price per unit (₹)',
    'Our sale price per crate (₹)', 'Margin per unit (₹)', 'Margin per crate (₹)', 'Margin %', 'MRP (₹)', 'Remarks', 'Short name used on route lists'];
  const g = [['Uttamam Infra – Amul price list as on 04-12-2026'], ['GCMMF rates from the latest bills'], [], H, ['MILK'],
    [1, 'TONCP02', 'Amul Taaza 24x500 ml Pouch', 24, 652.2, 0, 27.175, 28.25, 678, 1.075, 25.8, 0.0395, 30, '', 'Taaza 500ml'],
    [3, 'TONIP14', 'Amul Taaza 2x6 L Pouch', 12, 616.8, 0, 51.4, 52, 624, 0.6, 7.2, 0.0116, '321 per 6L', '₹624 per crate', 'Taaza 6L (per litre)'],
    ['CURD & BUTTERMILK'], [11, 'CUDCP99', 'Amul Masti Curd Pouch 24x450 Gm Crate', 24, 654.4, 5, 28.63, 30.66, 735.84, 2.03, 48.72, 0.07, 35, '', 'Curd 450g']];
  const p = parseProducts(g);
  assert.deepEqual(p.items.map((i) => [i.code, i.name, i.unit, i.category, i.price, i.cost, i.perCrate, i.mrp]), [
    ['TONCP02', 'Amul Taaza 24x500 ml Pouch', '500 ml', 'Milk', 28.25, 27.18, 24, 30],
    ['TONIP14', 'Amul Taaza 2x6 L Pouch', '1 L', 'Milk', 52, 51.4, 12, 0], // per litre (said in the short name)
    ['CUDCP99', 'Amul Masti Curd Pouch 24x450 Gm Crate', '450 g', 'Curd & buttermilk', 30.66, 28.63, 24, 35]]);
  // the app's old short names are renamed to the bill names when the GCMMF code matches; the same price still counts as a change
  const d = diffProducts([
    { id: 1, code: 'TONCP02', name: 'Taaza 500ml', unit: '500 ml', price: 28.25, mrp: 30, cost: 27.18, per_crate: 24 },
    { id: 2, code: 'TONIP14', name: 'Taaza 6L (per litre)', unit: '1 L', price: 52, mrp: 0, cost: 51.4, per_crate: 12 },
    { id: 3, code: '', name: 'Amul Masti Curd Pouch 24x450 Gm Crate', unit: '450 g', price: 30, mrp: 35, cost: 28.63, per_crate: 24 }], p.items);
  assert.deepEqual(d.changed.map((c) => [c.id, c.newName ?? null, c.newUnit ?? null, c.newPrice]), [
    [1, 'Amul Taaza 24x500 ml Pouch', null, 28.25], [2, 'Amul Taaza 2x6 L Pouch', null, 52], [3, null, null, 30.66]]);
  assert.equal(d.added.length, 0);
  // download -> upload gives the same products back
  const ps = p.items.map((i) => ({ code: i.code, name: i.name, unit: i.unit, category: i.category, price: i.price, mrp: i.mrp, cost: i.cost!, per_crate: i.perCrate! }));
  const back = parseProducts(priceListSheet('Uttamam Infra', '04-12-2026', ps));
  assert.deepEqual(back.items.map((i) => [i.code, i.name, i.unit, i.category, i.price, i.cost, i.perCrate, i.mrp]), p.items.map((i) => [i.code, i.name, i.unit, i.category, i.price, i.cost, i.perCrate, i.mrp]));
  // old products without codes (typed by hand) are found by the short name column or by pack + words, renamed and given the code
  const g2 = [...g.slice(0, 7), ['', 'FCLCP01', 'Amul Gold 24x500 ml Pouch', 24, 795, 0, 33.125, 34.25, 822, 1.125, 27, 0.03, 36, '', 'Gold 500ml'],
    ['', 'FCLCP22', 'Amul Gold Special 24x500 ml Pouch', 24, 799.2, 0, 33.3, 34.5, 828, 1.2, 28.8, 0.036, 37, '', 'Gold Special 500ml']];
  const p2 = parseProducts(g2);
  assert.equal(p2.items[1].alias, 'Taaza 6L (per litre)');
  const d2 = diffProducts([
    { id: 11, code: '', name: 'Gold', unit: '500 ml', price: 34, mrp: 36, cost: 33, per_crate: 24 },
    { id: 12, code: '', name: 'Taaza 6L (per litre)', unit: '1 L', price: 52, mrp: 0, cost: 51.4, per_crate: 12 },
    { id: 13, code: '', name: 'Taaza', unit: '500 ml', price: 28, mrp: 30, cost: 27, per_crate: 24 },
    { id: 14, code: '', name: 'Curd', unit: '400 g', price: 20, mrp: 22, cost: 18, per_crate: 20 }], p2.items);
  assert.deepEqual(d2.changed.map((c) => [c.id, c.newName ?? null, c.newCode ?? null]).sort(), [
    [11, 'Amul Gold 24x500 ml Pouch', 'FCLCP01'], [12, 'Amul Taaza 2x6 L Pouch', 'TONIP14'], [13, 'Amul Taaza 24x500 ml Pouch', 'TONCP02']]);
  assert.deepEqual(d2.added.map((x) => x.code), ['FCLCP22']); // Gold Special is new; Curd 400 g is not in the sheet: untouched
  console.log('price list layout checks passed');
}

// 1.42.1 (client 8-Dec-2026: "paneer in milk and curd is different to dairy"): a packaged dairy row never takes over a milk & curd product
{
  const ex = [{ id: 21, code: 'PANCP01', name: 'Amul Fresh Paneer 15x200 gm Carton', unit: '', price: 95, mrp: 100, per_crate: 15, category: 'Paneer' }];
  const dd = diffProducts(ex, [{ code: 'PANCP01', name: 'Amul Fresh Paneer 15x200 gm Carton', category: 'Dairy · Paneer', unit: '', price: 99, mrp: 105, stock: null }]);
  assert.equal(dd.changed.length, 0, 'the fresh paneer is not changed by the dairy list');
  assert.deepEqual(dd.added.map((x) => x.category), ['Dairy · Paneer'], 'the dairy paneer is its own product');
  const same = diffProducts(ex, [{ code: 'PANCP01', name: 'Amul Fresh Paneer 15x200 gm Carton', category: 'Paneer', unit: '', price: 99, mrp: 105, stock: null }]);
  assert.equal(same.changed.length, 1, 'the milk & curd list still updates it');
  console.log('paneer group checks passed');
}
{ assert.equal(whenText(new Date(2026, 11, 28, 21, 4).getTime()), '28-12, 9:04 pm'); assert.equal(whenText(new Date(2026, 11, 28, 0, 5).getTime()), '28-12, 12:05 am'); }
{ // 1.46.49: which GCMMF bill is still to come, and what a wrong typed balance looks like
  assert.equal(billKind(['Amul Gold 500 ml', 'Amul Taaza', 'Fresh Paneer']), 'milk'); assert.equal(billKind(['Masti Dahi Pouch', 'Curd 450 g', 'Butter Milk']), 'curd');
  const both: ('milk' | 'curd')[][] = [['milk', 'curd'], ['curd', 'milk'], ['milk', 'curd'], ['milk']];
  assert.deepEqual(billsToCome(both, ['milk']), ['curd']); assert.deepEqual(billsToCome(both, ['milk', 'curd']), []); assert.deepEqual(billsToCome([['milk'], ['milk'], ['milk', 'curd']], ['milk']), [], 'curd does not come every day');
  assert.match(balanceGapWhy(19200, 150, []), /128 crates.*before GCMMF added/); assert.match(balanceGapWhy(-2000, 150, [{ no: 'A1', total: 2000 }]), /bill A1/); assert.match(balanceGapWhy(77.5, 150, []), /typing mistake/);
}
