import assert from 'node:assert/strict';
import test from 'node:test';
import { after, closeDay, count, dayKey, differences, editProduct, giveBack, initialRetail, paise, reopen, sale, saleTotal, summary, takeBill, trim, type DeskBill } from './retail.ts';

const at = Date.parse('2026-12-22T05:30:00Z'), later = at + 864e5;
const bill: DeskBill = { id: 7, at, total: 242.5, lines: [{ pid: 'd1', name: 'Test milk', code: 'T1', mrp: 2850, rate: 2425, qty: 10 }] };
const ready = () => after(initialRetail(), [takeBill(initialRetail(), at, bill, {})]);

test('a stock point bill fills the stock at the billed rate, once only', () => {
  const s = ready();
  assert.deepEqual(s.products, [{ id: 'd1', name: 'Test milk', code: 'T1', mrp: 2850, rate: 2425, stock: 10 }]);
  assert.throws(() => takeBill(s, at, bill, {}), /already/);
  assert.equal(after(s, [takeBill(initialRetail(), at, bill, {})]).products[0].stock, 10, 'the same bill from a second phone adds nothing');
  assert.deepEqual(differences(s, [bill], 0), []);
});
test('packets short, a bill changed later and a cancelled bill are shown', () => {
  const s = after(initialRetail(), [takeBill(initialRetail(), at, bill, { d1: '8' })]);
  assert.equal(s.products[0].stock, 8);
  assert.match(differences(s, [bill], 0)[0].text, /billed 10, you received 8/);
  assert.deepEqual(differences(s, [{ ...bill, lines: [{ ...bill.lines[0], qty: 8 }] }], 0), [], 'bill corrected: agrees');
  assert.match(differences(s, [], 0)[0].text, /cancelled/);
});
test('sales charge MRP; profit uses the rate on that bill', () => {
  const op = sale(ready(), at, { d1: '3' }, 'UPI', 'UTR001'), s = after(ready(), [op]);
  assert.equal(saleTotal(s.sales[0]), 8550);
  assert.deepEqual(summary(s, dayKey(at)), { bills: 1, cash: 0, upi: 8550, margin: 1275, refunds: 0, net: 8550 });
  assert.equal(s.products[0].stock, 7);
  const e = after(s, [editProduct(s, at, { id: 'd1', name: 'Test milk', code: 'T1', mrp: '30', rate: '27' })]);
  assert.equal(summary(e, dayKey(at)).margin, 1275);
  assert.throws(() => sale(s, at, { d1: '8' }, 'Cash'), /Only 7/);
  assert.throws(() => sale(s, at, {}, 'Cash'), /Type the packets/);
  assert.throws(() => sale(s, at, { d1: '1.5' }, 'Cash'), /whole/);
});
test('good returns go back to stock, damaged ones cost the packet', () => {
  const s = after(ready(), [sale(ready(), at, { d1: '3' }, 'Cash')]), id = s.sales[0].id;
  const good = after(s, [giveBack(s, later, id, 'd1', '1', true)]), bad = after(good, [giveBack(good, later, id, 'd1', '1', false)]);
  assert.equal(bad.products[0].stock, 8);
  assert.deepEqual(summary(bad, dayKey(later)), { bills: 0, cash: -5700, upi: 0, margin: -3275, refunds: 5700, net: -5700 });
  assert.throws(() => giveBack(bad, later, id, 'd1', '2', true), /more than/);
});
test('closing locks the day; opening it again unlocks', () => {
  const s = after(ready(), [sale(ready(), at, { d1: '2' }, 'Cash')]), c = after(s, [closeDay(s, at, '100', '155')]);
  assert.deepEqual(c.closes[0], { day: dayKey(at), opening: 10000, counted: 15500, expected: 15700, at });
  assert.throws(() => sale(c, at, { d1: '1' }, 'Cash'), /closed/);
  assert.equal(sale(c, later, { d1: '1' }, 'Cash').lines.length, 1);
  assert.equal(after(c, [reopen(at)]).closes.length, 0);
});
test('two phones: entries made apart add up; a count keeps the other phone\'s sale', () => {
  const s = ready(), a = sale(s, at, { d1: '2' }, 'Cash'), b = sale(s, at, { d1: '3' }, 'UPI'), c = count(s, at, 'd1', '9');
  const x = after(s, [a, b, c]);
  assert.equal(x.products[0].stock, 4); assert.deepEqual(x.sales.map((y) => y.no), [1, 2]);
  assert.equal(s.sales.length, 0, 'the given state is not changed');
  assert.equal(trim(x, at + 70 * 864e5).sales.length, 0); assert.equal(trim(x, at + 70 * 864e5).products[0].stock, 4);
});
test('money and days', () => {
  assert.throws(() => paise('10.123')); assert.equal(paise('12.09'), 1209);
  assert.equal(dayKey(Date.parse('2026-12-22T18:45:00Z')), '2026-12-23');
});
