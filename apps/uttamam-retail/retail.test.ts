import assert from 'node:assert/strict';
import test from 'node:test';
import { acceptBill, after, billShort, cancelBack, closeDay, count, dayKey, draftIssues, drafts, giveBack, initialRetail, ownProduct, paise, receive, receiveBill, reopen, sale, saleTotal, sendBack, summary, trim, withList, type DeskBill, type Item, type ReadBill, type Retail } from './retail.ts';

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
test('a supplier bill: matched, checked, added once; the shop\'s choice is remembered', () => {
  const s = see(initialRetail()), ln = (name: string, qty: number, rate: number, x = {}) => ({ code: '', name, mrp: 0, units_per_case: 1, qty, qty_unit: 'PCS', rate, amount: qty * rate, tax: 0, ...x });
  const read = (no: string, items: ReturnType<typeof ln>[], warnings: string[] = []): ReadBill => ({ exact: true, warnings, invoices: [{ supplier: 'A distributor', bill_no: no, bill_date: '2026-12-22', total: items.reduce((a, i) => a + i.amount, 0), items }] });
  const [d] = drafts(s, read('10', [ln('Test milk', 20, 24.25), ln('Test ice cream', 6, 40)]));
  assert.deepEqual(d.rows.map((r) => [r.pid, r.qty]), [['d1', '20'], ['d2', '6']]); assert.deepEqual(draftIssues(s, d), []);
  const x = see(after(s, [receiveBill(s, at, d)])); assert.deepEqual([of(x).stock, of(x, 'd2').stock], [20, 6]);
  assert.throws(() => receiveBill(x, at, d), /already in stock/); assert.match(draftIssues(x, { ...d, no: '11' })[0].text, /already added/);
  const [o] = drafts(x, read('12', [ln('Milky thing', 2, 24)], ['Milky thing: 2 x 24 != 50'])); assert.equal(o.rows[0].pid, null);
  assert.throws(() => receiveBill(x, at, o), /Choose the product/); assert.match(draftIssues(x, o)[0].text, /is not/);
  o.rows[0].pid = 'd1'; const y = see(after(x, [receiveBill(x, at, o)])); assert.equal(of(y).stock, 22);
  assert.equal(drafts(y, read('13', [ln('MILKY THING.', 1, 24)]))[0].rows[0].pid, 'd1');
  const [w] = drafts(y, read('14', [ln('Test milk', 3, 40, { mrp: 60 }), ln('Test milk', 6.5, 24.25)])), t = draftIssues(y, w).map((i) => i.text).join('|');
  assert.match(t, /MRP on the bill 60/); assert.match(t, /in the list 24.25/); assert.match(t, /same product as line 1/); assert.match(t, /whole packets/);
  assert.equal(receiveBill(y, at, { ...w, rows: [w.rows[0], { ...w.rows[1], skip: true }] }).lines[0].qty, 3);
});
test('a bill from Distributor Desk: accepted once, never more than billed, fewer only when typed', () => {
  const s = see(initialRetail()), b: DeskBill = { id: '501', at, total: 72500, lines: [{ ...milk, qty: 20 }, { ...ice, qty: 6 }] };
  const x = see(after(s, [acceptBill(s, at, b, {})])); assert.deepEqual([of(x).stock, of(x, 'd2').stock], [20, 6]);
  assert.throws(() => acceptBill(x, at, b, {}), /already in stock/);
  const y = see(after(s, [acceptBill(s, at, b, { d1: '18', d2: '0' })])); assert.deepEqual([of(y).stock, of(y, 'd2').stock], [18, 0]); assert.equal(billShort(b, { d1: '18', d2: '0' }), 8);
  assert.throws(() => acceptBill(s, at, b, { d1: '21' }), /the bill says 20/); assert.throws(() => acceptBill(s, at, b, { d1: '' }), /whole quantity/); assert.throws(() => acceptBill(s, at, b, { d1: '0', d2: '0' }), /Nothing came/);
  assert.throws(() => acceptBill(after(s, [closeDay(s, at, '0', '0')]), at, b, {}), /closed/);
});
test('packets sent back: off the shelf at once; what the stock point did not count is the shop\'s again', () => {
  const s = ready(), b = sendBack(s, at, { d1: '6' }, 'Returned good'), x = see(after(s, [b])); assert.equal(of(x).stock, 4); assert.equal(x.sent[0].got, undefined);
  assert.throws(() => sendBack(x, at, { d1: '5' }, 'Leaked'), /Only 4 in stock/); assert.throws(() => sendBack(x, at, { d1: '' }, 'Leaked'), /Type the packets/);
  const t = { id: 't', at, type: 'taken' as const, ref: b.id, got: { d1: 5 } }, y = see(after(x, [t])); assert.equal(of(y).stock, 5); assert.equal(of(see(after(y, [{ ...t, id: 't2' }]))).stock, 5, 'once');
  assert.throws(() => cancelBack(y, at, b.id), /already accepted/); assert.equal(of(see(after(x, [cancelBack(x, at, b.id)]))).stock, 10);
  assert.equal(trim(x, at + 70 * 864e5).sent.length, 1, 'waiting ones are kept'); assert.equal(trim(y, at + 70 * 864e5).sent.length, 0);
  const own = after(s, [ownProduct(s, at, { name: 'Local kulfi', code: '', group: '', mrp: '20', rate: '15' })]), k = own.products.find((p) => p.pid.startsWith('own-'))!;
  assert.throws(() => sendBack(own, at, { [k.pid]: '1' }, 'Leaked'), /did not come from the stock point/);
});
test('money and days', () => {
  assert.throws(() => paise('10.123')); assert.equal(paise('12.09'), 1209);
  assert.equal(dayKey(Date.parse('2026-12-22T18:45:00Z')), '2026-12-23');
});
