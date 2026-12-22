import assert from 'node:assert/strict';
import test from 'node:test';
import { STORE, closeStore, dayKey, initialRetail, paise, receive, recordReturn, recordSale, saleTotal, saveProduct, summary } from './retail.ts';

const at = Date.parse('2026-12-22T05:30:00Z');
const later = at + 864e5;
const defaults = { name: 'Taaza 500 ml', code: 'T500', mrp: '28.50', wdRate: '24.25' };

function ready() {
  const state = saveProduct(initialRetail(), STORE, at, defaults);
  return receive(state, STORE, at, state.products[0].id, '10');
}

test('counter bills charge MRP and calculate profit using the retailer WD rate in paise', () => {
  const state = ready();
  const sold = recordSale(state, STORE, at, { 1: 3 }, 'UPI', 'UTR001');
  const sale = sold.sales[0];
  assert.equal(saleTotal(sale), 8550);
  assert.deepEqual(summary(sold, STORE, dayKey(at)), { bills: 1, cash: 0, upi: 8550, margin: 1275, refunds: 0, net: 8550 });
  assert.equal(sold.products[0].stock, 7);
  const edited = saveProduct(sold, STORE, at, { ...defaults, id: 1, mrp: '30', wdRate: '27' });
  assert.equal(saleTotal(edited.sales[0]), 8550);
  assert.equal(summary(edited, STORE, dayKey(at)).margin, 1275);
  assert.equal(edited.sales[0].reference, 'UTR001');
});

test('good returns restore stock and damaged returns keep the cost of the lost packet', () => {
  const sold = recordSale(ready(), STORE, at, { 1: 3 }, 'Cash', '');
  const good = recordReturn(sold, STORE, later, sold.sales[0].id, 1, '1', true);
  const damaged = recordReturn(good, STORE, later, sold.sales[0].id, 1, '1', false);
  assert.equal(damaged.products[0].stock, 8);
  assert.deepEqual(summary(damaged, STORE, dayKey(later)), { bills: 0, cash: -5700, upi: 0, margin: -3275, refunds: 5700, net: -5700 });
  assert.throws(() => recordReturn(damaged, STORE, later, sold.sales[0].id, 1, '2', true), /exceeds/);
});

test('closing records the cash difference and locks same-day changes', () => {
  const sold = recordSale(ready(), STORE, at, { 1: 2 }, 'Cash', '');
  const closed = closeStore(sold, STORE, at, '100', '155');
  assert.deepEqual(closed.closes[0], { storeId: STORE, day: dayKey(at), opening: 10000, counted: 15500, expected: 15700, at });
  assert.throws(() => recordSale(closed, STORE, at, { 1: 1 }, 'Cash', ''), /closed/);
  assert.throws(() => receive(closed, STORE, at, 1, '1'), /closed/);
  assert.equal(recordSale(closed, STORE, later, { 1: 1 }, 'UPI', '').sales.length, 2);
});

test('stock, product codes and bills are scoped to a store', () => {
  const state = ready();
  const multi = { ...state, stores: [...state.stores, { id: 2, name: 'Second store' }] };
  const other = saveProduct(multi, 2, at, defaults);
  assert.throws(() => recordSale(other, 2, at, { 1: 1 }, 'Cash', ''), /unavailable/);
  assert.throws(() => recordSale(other, STORE, at, { 1: 11 }, 'Cash', ''), /Only 10/);
  assert.equal(summary(recordSale(other, STORE, at, { 1: 1 }, 'Cash', ''), 2, dayKey(at)).net, 0);
  assert.throws(() => paise('10.123'));
  assert.equal(paise('12.09'), 1209);
  assert.equal(dayKey(Date.parse('2026-12-22T18:45:00Z')), '2026-12-23');
});
