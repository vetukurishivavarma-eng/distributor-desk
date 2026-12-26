import assert from 'node:assert/strict';
import test from 'node:test';
import { after, closeDay, count, dayKey, giveBack, initialRetail, ownProduct, paise, receive, reopen, sale, saleTotal, summary, trim, withList, type Item, type Retail } from './retail.ts';

const at = Date.parse('2026-12-22T05:30:00Z'), later = at + 864e5;
const milk: Item = { pid: 'd1', name: 'Test milk', code: 'T1', group: 'Milk', mrp: 2850, rate: 2425 }, ice: Item = { pid: 'd2', name: 'Test ice cream', code: 'T2', group: 'Ice cream', mrp: 5000, rate: 4000 };
const see = (s: Retail, list = [milk, ice]) => withList(s, list);
const ready = () => see(after(initialRetail(), [receive(see(initialRetail()), at, { d1: '10' })]));
const of = (s: Retail, pid = 'd1') => s.products.find((p) => p.pid === pid)!;

test('the whole list is there with no stock; packets received add up', () => {
  assert.deepEqual(see(initialRetail()).products.map((p) => [p.pid, p.stock]), [['d1', 0], ['d2', 0]]);
  assert.deepEqual([of(ready()).stock, of(ready(), 'd2').stock], [10, 0]);
  assert.throws(() => receive(ready(), at, { d1: '' }), /Type the packets/);
});
test('a new MRP, rate or name in Distributor Desk is used at once; old bills keep theirs', () => {
  const s = after(ready(), [sale(ready(), at, { d1: '1' }, 'Cash')]), now = see(s, [{ ...milk, name: 'Test milk new', mrp: 3000, rate: 2600 }]);
  assert.deepEqual([of(now).name, of(now).mrp, of(now).stock], ['Test milk new', 3000, 9]);
  assert.equal(saleTotal(now.sales[0]), 2850); assert.equal(summary(now, dayKey(at)).margin, 425);
  assert.equal(sale(now, at, { d1: '1' }, 'Cash').lines[0].mrp, 3000);
  assert.equal(of(see(s, []), 'd1').stock, 9, 'taken off the list: packets on the shelf can still be sold');
});
test('own products sit beside the list', () => {
  const s = see(initialRetail()), op = ownProduct(s, at, { name: 'Local kulfi', code: '', group: 'Ice cream', mrp: '20', rate: '15' }), x = see(after(s, [op]));
  assert.equal(x.products.length, 3); assert.equal(of(x, op.pid).group, 'Ice cream');
  assert.throws(() => ownProduct(s, at, { name: 'test MILK', code: '', group: '', mrp: '20', rate: '15' }), /already in the list from Distributor Desk/);
  assert.throws(() => ownProduct(s, at, { name: 'New', code: '', group: '', mrp: '0', rate: '15' }), /MRP/);
  assert.throws(() => sale(see(after(s, [receive(see(s, [{ ...milk, mrp: 0 }]), at, { d1: '1' })]), [{ ...milk, mrp: 0 }]), at, { d1: '1' }, 'Cash'), /add it in Distributor Desk/);
});
test('sales charge MRP; profit uses the retailer rate of that moment', () => {
  const s = after(ready(), [sale(ready(), at, { d1: '3' }, 'UPI', 'UTR001')]);
  assert.deepEqual(summary(s, dayKey(at)), { bills: 1, cash: 0, upi: 8550, margin: 1275, refunds: 0, net: 8550 });
  assert.equal(of(s).stock, 7);
  assert.throws(() => sale(s, at, { d1: '8' }, 'Cash'), /Only 7/); assert.throws(() => sale(s, at, {}, 'Cash'), /Type the packets/); assert.throws(() => sale(s, at, { d1: '1.5' }, 'Cash'), /whole/);
});
test('good returns go back to stock, damaged ones cost the packet', () => {
  const s = after(ready(), [sale(ready(), at, { d1: '3' }, 'Cash')]), id = s.sales[0].id;
  const good = after(s, [giveBack(s, later, id, 'd1', '1', true)]), bad = after(good, [giveBack(good, later, id, 'd1', '1', false)]);
  assert.equal(of(bad).stock, 8);
  assert.deepEqual(summary(bad, dayKey(later)), { bills: 0, cash: -5700, upi: 0, margin: -3275, refunds: 5700, net: -5700 });
  assert.throws(() => giveBack(bad, later, id, 'd1', '2', true), /more than/);
});
test('closing locks the day; opening it again unlocks', () => {
  const s = after(ready(), [sale(ready(), at, { d1: '2' }, 'Cash')]), c = after(s, [closeDay(s, at, '100', '155')]);
  assert.deepEqual(c.closes[0], { day: dayKey(at), opening: 10000, counted: 15500, expected: 15700, at });
  assert.throws(() => sale(c, at, { d1: '1' }, 'Cash'), /closed/); assert.throws(() => receive(c, at, { d1: '1' }), /closed/);
  assert.equal(sale(c, later, { d1: '1' }, 'Cash').lines.length, 1);
  assert.equal(after(c, [reopen(at)]).closes.length, 0);
});
test('two phones: entries made apart add up; a count keeps the other phone\'s sale', () => {
  const s = ready(), a = sale(s, at, { d1: '2' }, 'Cash'), b = sale(s, at, { d1: '3' }, 'UPI'), c = count(s, at, { d1: '9', d2: '4' }), x = after(s, [a, b, c]);
  assert.equal(of(x).stock, 4); assert.equal(of(x, 'd2').stock, 4); assert.deepEqual(x.sales.map((y) => y.no), [1, 2]);
  assert.equal(s.sales.length, 0, 'the given state is not changed');
  assert.equal(trim(x, at + 70 * 864e5).sales.length, 0); assert.equal(of(trim(x, at + 70 * 864e5)).stock, 4);
});
test('money and days', () => {
  assert.throws(() => paise('10.123')); assert.equal(paise('12.09'), 1209);
  assert.equal(dayKey(Date.parse('2026-12-22T18:45:00Z')), '2026-12-23');
});
