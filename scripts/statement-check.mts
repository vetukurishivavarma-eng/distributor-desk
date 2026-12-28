// Statements uploaded each day (1.46.49): reading the GCMMF ledger and bank sheets, and matching them. Made-up figures.
import assert from 'node:assert/strict';
import { readStatement, matchStatement, stDate, stMoney, type AppEntry } from '../src/statement.ts';
assert.deepEqual([stDate('05/12/2026'), stDate('5-Dec-26'), stDate('28 Dec 2026'), stDate('2026-12-01 10:22'), stDate(46362), stDate('31/02/2026'), stDate('Total')], ['2026-12-05', '2026-12-05', '2026-12-28', '2026-12-01', '2026-12-06', null, null]);
assert.deepEqual([stMoney('1,23,456.50'), stMoney('--'), stMoney('500.00 Dr', true), stMoney('500.00 Cr', true), stMoney('(75)'), stMoney('12.00-')], [123456.5, null, -500, 500, -75, -12]);
const H = ['SR', 'Document No', 'Type', 'Posting Date', 'Assignment', 'Debit Amount', 'Credit Amount', 'Text'];
const g = readStatement([H, ['1', '0090000001', 'RV', '28/12/2026', '1166000001', '8000.00', '--'], ['2', '0090000002', 'RV', '28/12/2026', '1167000001', '2000.00', '--'],
  ['3', '1400000001', 'DZ', '28/12/2026', 'UPI', '--', '4000.00', 'Upi'], ['4', '1400000002', 'DZ', '28/12/2026', '', '--', '1000.00', ''], ['5', '1600000001', 'DG', '28/12/2026', '', '--', '700.00', 'Scheme'], ['opening', '6000.00 Debit', 'closing', '10300.00 Debit.']]);
assert.deepEqual([g.kind, g.opening, g.closing, g.lines.map((l) => [l.what, l.amount])], ['GCMMF', 6000, 10300, [['bill', -8000], ['bill', -2000], ['paid', 4000], ['paid', 1000], ['note', 700]]]);
assert.throws(() => readStatement([H, ['1', '1400000001', 'DZ', '28/12/2026', '', '--', '4000.00', ''], ['opening', '6000 Debit', 'closing', '5000 Debit']]), /do not add up/);
const e = (id: number, k: string, amount: number, x: Partial<AppEntry> = {}): AppEntry => ({ key: `t${id}`, id, k, amount, label: '', note: '', bill: '', type: 'transfer', ...x });
{ // one entry typed as the sum of two; a bill by its number with another amount; the rest is missing or extra
  const m = matchStatement(g.lines, [e(1, '2026-12-28', 5000), e(2, '2026-12-28', -8100, { type: 'bill', bill: '1166000001' }), e(3, '2026-12-28', -9.5)], g.from, g.to);
  assert.deepEqual(m.missing.map((l) => l.amount), [-2000, 700]); assert.deepEqual(m.extra.map((x) => x.id), [3]); assert.equal(m.differs.length, 1); assert.equal(m.pairs.find((p) => p.apps[0].id === 1)!.lines.length, 2);
}
{ // a bank, newest first, with an overdrawn balance
  const st = readStatement([['Account statement'], [], ['Txn Date', 'Narration', 'Cheque No', 'Withdrawal', 'Deposit', 'Balance'], ['28-12-2026', 'SMS CHRG', '', '20.00', '', '480.00 Cr'], ['28-12-2026', 'UPI/GCMMF/99', '', '1,500.00', '', '500.00 Cr'], ['27-12-2026', 'CASH DEP', '', '', '3,000.00', '2,000.00 Cr'], ['', 'Total', '', '', '', '']]);
  assert.deepEqual([st.opening, st.closing, st.from, st.to, st.lines.map((l) => l.amount)], [-1000, 480, '2026-12-27', '2026-12-28', [3000, -1500, -20]]);
  const m = matchStatement(st.lines, [e(1, '2026-12-28', 3000), e(2, '2026-12-26', 3000), e(3, '2026-12-24', -20)], st.from, st.to);
  assert.equal(m.pairs[0].apps[0].k <= '2026-12-28', true); assert.deepEqual(m.missing.map((l) => l.amount), [-1500, -20]);
}
{ const st = readStatement([['Date', 'Particulars', 'Amount', 'Dr/Cr', 'Balance'], ['01/12/2026', 'a', '100', 'CR', '100'], ['02/12/2026', 'b', '40', 'DR', '60']]); assert.deepEqual([st.lines.map((l) => l.amount), st.opening, st.closing], [[100, -40], 0, 60]); }
assert.throws(() => readStatement([['hello']]), /not a GCMMF ledger or a bank statement/);
console.log('statement ok');
