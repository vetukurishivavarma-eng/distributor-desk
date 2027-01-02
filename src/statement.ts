// Statements uploaded each day (1.46.49, client 28-Dec-2026: "original balances of GCMMF, BOI, Central Bank should match the expected; if not,
// the respective entries should be made"): the GCMMF ledger and bank statements read from Excel / CSV, and matched with the app's entries.
// Pure: no database here. Amounts: + = into the account, − = out of it.
const DAY = 864e5, r2 = (n: number) => Math.round(n * 100) / 100;
const p2 = (n: number) => String(n).padStart(2, '0');
export type StLine = { i: number; k: string; amount: number; text: string; ref: string; bill: string; what: 'bill' | 'paid' | 'note' | 'bank' };
export type Statement = { kind: 'GCMMF' | 'bank'; from: string; to: string; lines: StLine[]; opening: number | null; closing: number | null; skipped: number;
  bank?: '' | 'BOI' | 'Central Bank' | 'other'; tail?: string }; // whose statement, as printed above the table: the bank (IFSC) and the last 4 figures of the account
export type AppEntry = { key: string; k: string; amount: number; label: string; note: string; bill: string; type: 'transfer' | 'expense' | 'adj' | 'bill'; id: number; payer?: string };

const MON = 'janfebmaraprmayjunjulaugsepoctnovdec';
/** Day of a statement line: an Excel date, 28/12/2026, 28-12-26, 28-Dec-2026, 2026-12-28 (day first, never month first). */
export function stDate(v: unknown): string | null {
  const ok = (y: number, m: number, d: number) => (m >= 1 && m <= 12 && d >= 1 && d <= new Date(y, m, 0).getDate() ? `${y}-${p2(m)}-${p2(d)}` : null);
  if (typeof v === 'number') { if (v < 40000 || v > 60000) return null; const t = new Date(Math.round((Math.floor(v) - 25569) * DAY)); return ok(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); }
  const s = String(v ?? '').trim(); let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return ok(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4}|\d{2})(?!\d)/);
  if (m) return ok(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  m = s.match(/^(\d{1,2})[/. -]?([a-z]{3})[a-z]*[/. ,-]*(\d{4}|\d{2})(?!\d)/i);
  const mo = m ? MON.indexOf(m[2].toLowerCase()) : -1;
  return m && mo >= 0 && mo % 3 === 0 ? ok(+m[3] < 100 ? 2000 + +m[3] : +m[3], mo / 3 + 1, +m[1]) : null;
}
/** "1,23,456.00 Dr", "(500)", "--", 12.5 -> number or null; Dr = minus only where the caller asks (a balance). */
export function stMoney(v: unknown, drMinus = false): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v ?? '').trim(), n = s.replace(/[₹,\s]|rs\.?|inr/gi, '').match(/^\(?([+-]?\d*\.?\d+)(-?)\)?/);
  if (!n) return null;
  let x = Number(n[1]); if (n[2] || /^\(.*\)$/.test(s)) x = -Math.abs(x);
  return drMinus && /\b(dr|debit)\b/i.test(s) ? -Math.abs(x) : x;
}
const cell = (r: unknown[], i: number) => (i < 0 ? '' : r[i]);
const head = (r: unknown[], re: RegExp, not?: RegExp) => r.findIndex((c) => re.test(String(c ?? '').trim()) && !(not && not.test(String(c ?? ''))));

/** Read a sheet: the GCMMF ledger (SR, Document No, Type, Posting Date, Assignment, Debit, Credit, Text) or a bank statement. */
export function readStatement(grid: unknown[][]): Statement {
  for (let h = 0; h < Math.min(grid.length, 60); h++) {
    const r = grid[h] ?? [];
    const doc = head(r, /^document\s*no/i), post = head(r, /^posting\s*date/i);
    if (doc >= 0 && post >= 0) return readLedger(grid, h, doc, post);
    const date = head(r, /^(txn|tran\w*|trn|value|post\w*)?[\s.]*date/i), narr = head(r, /narration|particular|description|remark|details/i);
    const dr = head(r, /debit|withdraw|^dr\b|paid\s*out/i, /credit|type/i), cr = head(r, /credit|deposit|^cr\b|paid\s*in/i, /debit|type/i);
    const amt = head(r, /amount/i, /balance/i), type = head(r, /^(dr\s*\/?\s*cr|cr\s*\/?\s*dr|type|txn\s*type|debit\s*\/\s*credit|credit\s*\/\s*debit)/i), bal = head(r, /balance/i);
    if (date >= 0 && ((dr >= 0 && cr >= 0) || (amt >= 0 && type >= 0))) return { ...whose(grid.slice(0, h)), ...readBank(grid, h, { date, narr, dr, cr, amt, type, bal, ref: head(r, /cheque|chq|ref|utr|instrument/i) }) };
  }
  throw new Error('This file is not a GCMMF ledger or a bank statement I can read: it needs a heading row with Date, Debit / Withdrawal, Credit / Deposit and Balance. Use the PDF or Excel file from the bank.');
}
/** Which bank and account the lines printed above the table name ('' = not printed). */
export function whose(top: unknown[][]): { bank: NonNullable<Statement['bank']>; tail: string } {
  const t = top.map((r) => r.map((c) => String(c ?? '')).join(' ')).join('\n'), ifsc = t.match(/\b([A-Z]{4})0[A-Z0-9]{6}\b/)?.[1];
  const no = t.match(/(?:a\/?c|account)\s*(?:no|number|num)?\.?\s*[:\-]?\s*([\dxX*]{5,16}\d{4})\b/i)?.[1];
  return { bank: !ifsc ? '' : ifsc === 'BKID' ? 'BOI' : ifsc === 'CBIN' ? 'Central Bank' : 'other', tail: no ? no.slice(-4) : '' };
}
function readLedger(grid: unknown[][], h: number, doc: number, post: number): Statement {
  const H = grid[h], type = head(H, /^type/i), as = head(H, /^assignment/i), dr = head(H, /^debit/i), cr = head(H, /^credit/i), tx = head(H, /^text/i);
  const lines: StLine[] = []; let opening: number | null = null, closing: number | null = null, skipped = 0;
  for (const r of grid.slice(h + 1)) {
    const o = r.findIndex((c) => /^opening/i.test(String(c ?? ''))), c = r.findIndex((x) => /^closing/i.test(String(x ?? '')));
    if (o >= 0 || c >= 0) { // "6000.00 Debit" = owed to GCMMF
      const owed = (i: number) => { const v = i < 0 ? null : stMoney(r[i + 1]); return v == null ? null : /credit/i.test(String(r[i + 1])) ? -Math.abs(v) : v; };
      opening = owed(o) ?? opening; closing = owed(c) ?? closing; continue;
    }
    const k = stDate(r[post]), d = stMoney(cell(r, dr)) ?? 0, c2 = stMoney(cell(r, cr)) ?? 0;
    if (!k || !(d || c2)) { if (r.some((x) => String(x ?? '').trim())) skipped++; continue; }
    const t = String(cell(r, type)).trim().toUpperCase(), a = String(cell(r, as) ?? '').trim();
    lines.push({ i: lines.length, k, amount: r2(c2 - d), ref: String(r[doc]).trim(), bill: /^\d{8,}$/.test(a) ? a : '', text: String(cell(r, tx) ?? '').trim() || (/upi/i.test(a) ? 'UPI' : ''), what: t === 'RV' ? 'bill' : t === 'DZ' ? 'paid' : 'note' });
  }
  return finish('GCMMF', lines, opening, closing, skipped);
}
function readBank(grid: unknown[][], h: number, c: Record<'date' | 'narr' | 'dr' | 'cr' | 'amt' | 'type' | 'bal' | 'ref', number>): Statement {
  const lines: StLine[] = [], bals: (number | null)[] = []; let skipped = 0;
  for (const r of grid.slice(h + 1)) {
    const k = stDate(r[c.date]); let v = 0;
    if (c.dr >= 0 && c.cr >= 0) v = Math.abs(stMoney(cell(r, c.cr)) ?? 0) - Math.abs(stMoney(cell(r, c.dr)) ?? 0);
    else { const a = Math.abs(stMoney(r[c.amt]) ?? 0); v = /^(d|w)/i.test(String(r[c.type] ?? '').trim()) ? -a : a; }
    if (!k || !v) { if (k) skipped++; continue; }
    lines.push({ i: lines.length, k, amount: r2(v), text: String(cell(r, c.narr) ?? '').replace(/\s+/g, ' ').trim(), ref: String(cell(r, c.ref) ?? '').trim(), bill: '', what: 'bank' });
    bals.push(c.bal < 0 ? null : stMoney(r[c.bal], true));
  }
  if (!lines.length) return finish('bank', lines, null, null, skipped);
  // oldest first or newest first: by the dates, and within one day by which way the balance runs
  const n = lines.length, up = bals.filter((b, i) => i && b != null && bals[i - 1] != null && Math.abs(b - bals[i - 1]! - lines[i].amount) < 0.02).length;
  const down = bals.filter((b, i) => i && b != null && bals[i - 1] != null && Math.abs(bals[i - 1]! - b - lines[i - 1].amount) < 0.02).length;
  if (lines[0].k > lines[n - 1].k || (lines[0].k === lines[n - 1].k && down > up)) { lines.reverse(); bals.reverse(); lines.forEach((l, i) => { l.i = i; }); }
  return finish('bank', lines, bals[0] == null ? null : r2(bals[0] - lines[0].amount), bals[n - 1], skipped);
}
function finish(kind: Statement['kind'], lines: StLine[], opening: number | null, closing: number | null, skipped: number): Statement {
  if (!lines.length) throw new Error('No entries found in this file.');
  const ks = lines.map((l) => l.k).sort();
  // owed after = owed before + bills − paid; a bank: balance after = before + in − out. A file that does not add up is not used.
  const sum = r2(lines.reduce((a, l) => a + l.amount, 0)), end = opening == null ? null : r2(kind === 'GCMMF' ? opening - sum : opening + sum);
  if (end != null && closing != null && Math.abs(end - closing) > 1) throw new Error(`The entries in this file do not add up to its closing balance (${end} against ${closing}). Download it again: a line may be missing.`);
  return { kind, from: ks[0], to: ks[ks.length - 1], lines, opening, closing, skipped };
}

const gapDays = (a: string, b: string) => Math.abs(Math.round((Date.parse(a) - Date.parse(b)) / DAY));
/** Items of `xs` (2 to 4) that add up to `v`. */
function group<T extends { amount: number }>(xs: T[], v: number): T[] | null {
  const pool = xs.filter((x) => Math.sign(x.amount) === Math.sign(v) && Math.abs(x.amount) < Math.abs(v)).slice(0, 14);
  const go = (i: number, left: number, got: T[]): T[] | null => {
    if (got.length >= 2 && Math.abs(left) < 0.01) return got;
    if (got.length === 4) return null;
    for (let j = i; j < pool.length; j++) { const g = go(j + 1, left - pool[j].amount, [...got, pool[j]]); if (g) return g; }
    return null;
  };
  return go(0, v, []);
}
export type Match = { pairs: { lines: StLine[]; apps: AppEntry[] }[]; missing: StLine[]; extra: AppEntry[]; differs: { line: StLine; app: AppEntry }[] };
/** Statement lines against the app's entries: by bill number, by reference in the note, same day, a day or two apart, then one entry typed as a sum.
 * src: what the entries made from this same statement begin with: those stand on their own day, so they never stand in for another day's line. */
export function matchStatement(lines: StLine[], apps: AppEntry[], from: string, to: string, src = ''): Match {
  const L = new Set(lines), A = new Set(apps), pairs: Match['pairs'] = [], differs: Match['differs'] = [];
  const take = (ls: StLine[], as: AppEntry[]) => { ls.forEach((l) => L.delete(l)); as.forEach((a) => A.delete(a)); pairs.push({ lines: ls, apps: as }); };
  for (const l of lines) if (l.bill) { const a = [...A].find((x) => x.bill === l.bill); if (a) { if (Math.abs(a.amount - l.amount) >= 1) differs.push({ line: l, app: a }); take([l], [a]); } }
  for (const l of [...L]) if (l.ref.length >= 6) { const a = [...A].find((x) => x.type !== 'bill' && x.note.includes(l.ref) && Math.abs(x.amount - l.amount) < 0.01); if (a) take([l], [a]); }
  const pass = (days: number) => { for (const l of [...L]) if (L.has(l)) {
    const a = [...A].filter((x) => (x.type === 'bill') === (l.what === 'bill') && gapDays(x.k, l.k) <= (src && x.note.startsWith(src) ? 0 : days) && Math.abs(x.amount - l.amount) < (l.what === 'bill' ? 1 : 0.01)).sort((x, y) => gapDays(x.k, l.k) - gapDays(y.k, l.k))[0];
    if (a) take([l], [a]); } };
  pass(0);
  for (const a of [...A]) if (a.type !== 'bill') { const g = group([...L].filter((l) => l.what !== 'bill' && l.k === a.k), a.amount); if (g) take(g, [a]); }
  for (const l of [...L]) if (l.what !== 'bill') { const g = group([...A].filter((a) => a.type !== 'bill' && a.k === l.k), l.amount); if (g) take([l], g); }
  pass(1); pass(2);
  return { pairs, differs, missing: [...L], extra: [...A].filter((a) => a.k >= from && a.k <= to) };
}
