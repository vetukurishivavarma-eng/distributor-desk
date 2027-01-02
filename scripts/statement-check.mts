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
// 1.46.63: the same statements as PDF: read by place on the page, and only used when the running balance proves every line
const { gridOf, pdfItems, proved, parseStmt } = await import('../server/stmtread.mjs' as string), { bankPdf, makePdf } = await import('./pdfmake.mjs' as string);
const ROWS = [['01-01-2027', 'Charges:NEFT/00001', '5.90', '0.00', '5005.90 Dr.'], ['01-01-2027', 'NEFT/AXNPN00001/UTIB/PHONEPE', '0.00', '1,250.00', '3755.90 Dr.'], ['02-01-2027', 'NEFT/0002/GCMMF\nLTD ANAND', '4000.00', '0.00', '7755.90 Dr.'],
  ['02-01-2027', 'BY CASH-SELF', '0.00', '9000.00', '1244.10 Cr.'], ['03-01-2027', 'UPI/0003/CR/MADEUP', '0.00', '0.50', '1244.60 Cr.']];
const pdf = async (b: Buffer, pw = '') => gridOf(await pdfItems(b, pw));
{ const t = await pdf(bankPdf(ROWS)), st = readStatement(t.grid);
  assert.deepEqual([proved(t), t.printed, st.bank, st.tail, st.opening, st.closing, st.from, st.to, st.skipped], [true, '04-01-2027', 'BOI', '5678', -5000, 1244.6, '2027-01-01', '2027-01-03', 0]);
  assert.deepEqual(st.lines.map((l) => l.amount), [-5.9, 1250, -4000, 9000, 0.5]); assert.match(st.lines[2].text, /GCMMF LTD ANAND/, 'a long line goes on under itself');
  const t2 = await pdf(bankPdf([...ROWS].reverse(), { opening: '', ifsc: 'CBIN0281234' })), s2 = readStatement(t2.grid); assert.deepEqual([proved(t2), s2.opening, s2.closing, s2.bank], [true, -5000, 1244.6, 'Central Bank'], 'newest first');
  assert.equal(readStatement((await pdf(bankPdf(ROWS, { ifsc: 'UBIN0801234' }))).grid).bank, 'other');
  assert.equal(proved(await pdf(bankPdf(ROWS.filter((_, i) => i !== 1)))), false, 'a missing line is noticed'); assert.equal(proved(await pdf(bankPdf(ROWS.map((r, i) => (i === 3 ? [r[0], r[1], '0.00', '9010.00', r[4]] : r))))), false, 'a wrong figure is noticed'); }
{ const W = [30, 70, 160, 210, 300, 420, 520, 620], at = (y: number, c: string[]) => c.map((t, i) => [W[i], y, t]).filter((x) => x[2]);
  const led = (end: string) => makePdf([[...at(700, ['SR', 'Document No', 'Type', 'Posting Date', 'Assignment', 'Debit Amount', 'Credit Amount', 'Text']), ...at(680, ['1', '0090000001', 'RV', '01/01/2027', '1166000001', '8000.00', '--', '']), ...at(660, ['2', '1400000001', 'DZ', '01/01/2027', 'UPI', '--', '6500.00', 'Upi']), [70, 640, 'Opening'], [160, 640, '6000.00 Debit'], [420, 640, 'Closing'], [520, 640, end]]]);
  const t = await pdf(led('7500.00 Debit')), st = readStatement(t.grid); assert.deepEqual([t.kind, proved(t), st.kind, st.opening, st.closing, st.lines.map((l) => [l.what, l.amount, l.bill])], ['GCMMF', true, 'GCMMF', 6000, 7500, [['bill', -8000, '1166000001'], ['paid', 6500, '']]]);
  assert.equal(proved(await pdf(led('7600.00 Debit'))), false); }
assert.equal(gridOf(await pdfItems(makePdf([[[50, 700, 'Tax invoice']]]))), null);
{ const A = (x: string) => `ACCOUNT|000012345678|BKID0001234\nOPENING|500.00 Dr\nROW|01-01-2027|CASH|||${x}|500.00 Cr\nROW|02-01-2027|SMS CHRG||10.00||490.00 Cr`; // what the AI copies from a scan
  const r = parseStmt(A('1000.00')), st = readStatement(r.t.grid); assert.deepEqual([r.ok, st.bank, st.tail, st.opening, st.closing], [true, 'BOI', '5678', -500, 490]); assert.equal(parseStmt(A('100.00')).ok, false, 'the first row is checked with the opening'); assert.equal(parseStmt('hello').ok, false); }
{ // an entry made from yesterday's statement never stands in for the same amount today
  const l = [{ i: 0, k: '2027-01-03', amount: 500, text: 'x', ref: '', bill: '', what: 'bank' as const }], a = [e(1, '2027-01-02', 500, { note: 'BOI statement y' })];
  assert.equal(matchStatement(l, a, '2027-01-03', '2027-01-03', 'BOI statement').missing.length, 1); assert.equal(matchStatement(l, a, '2027-01-03', '2027-01-03').missing.length, 0);
}
console.log('statement ok');
