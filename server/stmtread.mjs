// Bank statements and the GCMMF ledger as PDF or scan -> a table with a heading row (1.46.63, client 2-Jan-2027: "I will give the scan or pdf").
// A PDF's own text is read by where it stands on the page: exact, free, nothing leaves the server. A scan is read by OCR the same way, then by the
// bill-reading AI. Whatever reads it, the running balance must prove every line (chain); the phone checks it again in src/statement.ts.
const MONEY = /^[(]?[₹\s]*[+-]?[\d,]*\.?\d+\s*(?:\(?\s*(?:dr|cr)\.?\s*\)?)?[)-]?$/i, DRCR = /^\(?(dr|cr)\.?\)?$/i;
const DATE = /^(\d{1,2}[/. -](?:\d{1,2}|[a-z]{3})[a-z]*[/. ,-]\s?(?:\d{4}|\d{2})|\d{4}-\d{2}-\d{2})(?!\d)/i;
export const num = (s) => { const t = String(s ?? '').replace(/[₹,\s]/g, ''), m = t.match(/-?\d*\.?\d+/); if (!m) return null; const v = Math.abs(Number(m[0])); return /^[(]?-|-$|dr/i.test(t) ? -v : v; };
const spaced = (s) => String(s).replace(/(\d)\s*\(?\s*(dr|cr)\b\.?\)?/gi, '$1 $2').trim();
const ROLES = [['post', /posting\s*date/i], ['doc', /document\s*n/i], ['date', /date/i], ['dr', /debit|withdraw|paid\s*out/i], ['cr', /credit|deposit|paid\s*in/i], ['bal', /balance/i],
  ['narr', /narration|particular|description|remark|details|^text/i], ['ref', /cheque|chq|\bref|utr|\binst|transaction\s*id|assignment/i], ['type', /^type/i], ['amt', /^amount/i]];

/** Heading of a page: column names printed on 1 to 3 lines close together. -> [{ role, x0, x1 }] and where it ends. */
function heading(items) {
  for (const a of items) if (/debit|withdraw/i.test(a.str)) {
    const near = items.filter((i) => Math.abs(i.y - a.y) <= 18 && !DATE.test(i.str) && !MONEY.test(i.str) && i.str.length < 30), cols = [];
    for (const i of [...near].sort((p, q) => p.x0 - q.x0)) { const c = cols.find((k) => i.x0 < k.x1 + 2 && i.x1 > k.x0 - 2); if (c) { c.x0 = Math.min(c.x0, i.x0); c.x1 = Math.max(c.x1, i.x1); c.t.push(i); } else cols.push({ x0: i.x0, x1: i.x1, t: [i] }); }
    const out = [], used = new Set();
    for (const c of cols) { const t = c.t.sort((p, q) => q.y - p.y || p.x0 - q.x0).map((i) => i.str.trim()).join(' '), r = ROLES.find(([k, re]) => !used.has(k) && re.test(t)); if (r) used.add(r[0]); out.push({ role: r?.[0] ?? '', x0: c.x0, x1: c.x1 }); }
    if ((used.has('date') || used.has('post')) && used.has('dr') && used.has('cr') && (used.has('bal') || used.has('doc'))) return { cols: out, bottom: Math.min(...near.filter((i) => cols.some((c) => c.t.includes(i))).map((i) => i.y)) };
  }
  return null;
}
/** pages: lists of { str, x0, x1, y } with y growing upwards -> rows for src/statement.ts, or null when there is no heading with the needed columns. */
export function gridOf(pages) {
  let H = null, opening = null, printed = '', above = []; const rows = [], ends = [];
  for (const raw of pages) {
    const items = raw.filter((i) => i.str.trim() && !/system generated|does not require|end of statement/i.test(i.str));
    const line = new Map(); for (const i of items) { const k = [...line.keys()].find((y) => Math.abs(y - i.y) <= 3) ?? i.y; line.set(k, [...(line.get(k) ?? []), i]); }
    for (const l of line.values()) { // what stands outside the table
      const t = spaced(l.sort((a, b) => a.x0 - b.x0).map((i) => i.str.trim()).join(' ')), o = t.match(/opening\s*(?:balance)?\s*:?\s*([\d,.]+\s*(?:dr|cr|debit|credit)?)/i), c = t.match(/closing\s*(?:balance)?\s*:?\s*([\d,.]+\s*(?:dr|cr|debit|credit)?)/i), d = t.match(/^(?:statement\s*)?(?:date|generated\s*on|printed\s*on)\s*:?\s*(\d{1,2}[/.-]\d{1,2}[/.-]\d{4})/i);
      if (o && num(o[1]) != null) opening ??= o[1]; if (c && num(c[1]) != null) ends.push(c[1]); if (d) printed ||= d[1];
    }
    const h = heading(items); if (h) { if (!H) above = [...line.entries()].filter(([y]) => y > h.bottom + 2).sort((a, b) => b[0] - a[0]).slice(0, 40).map(([, l]) => [l.sort((a, b) => a.x0 - b.x0).map((i) => i.str.trim()).join(' ')]); H = h; } if (!H) continue;
    const top = h ? h.bottom - 2 : Infinity, cols = H.cols, key = cols.some((c) => c.role === 'post') ? 'post' : 'date', body = items.filter((i) => i.y < top);
    const colOf = (i) => { // amounts go to the nearest money column, words to the narration they overlap
      const t = spaced(i.str), money = (MONEY.test(t) && /[.,]\d{2}\b|^\d{1,7}$|dr|cr/i.test(t)) || DRCR.test(t), mid = (i.x0 + i.x1) / 2, far = (c) => Math.max(0, c.x0 - i.x1, i.x0 - c.x1);
      const over = (c) => Math.min(i.x1, c.x1) - Math.max(i.x0, c.x0), ok = cols.filter((c) => (['dr', 'cr', 'bal', 'amt'].includes(c.role) ? money : true));
      return ok.sort((a, b) => far(a) - far(b) || over(b) - over(a) || Math.abs((a.x0 + a.x1) / 2 - mid) - Math.abs((b.x0 + b.x1) / 2 - mid))[0];
    };
    const placed = body.map((i) => ({ ...i, c: colOf(i) })).filter((i) => i.c);
    const marks = placed.filter((i) => i.c.role === key && DATE.test(i.str.trim())).sort((a, b) => b.y - a.y); if (!marks.length) continue;
    const first = marks[0].y, middle = placed.some((i) => i.c.role === 'narr' && i.y > first + 3 && i.y < first + 14); // long text printed around the date, or under it
    const out = marks.map((m) => ({ y: m.y, cells: cols.map(() => []) }));
    for (const i of placed) {
      const exact = out.find((r) => Math.abs(r.y - i.y) <= 3.5), word = ['narr', 'ref', ''].includes(i.c.role);
      const r = exact ?? (word ? (middle ? out.reduce((a, b) => (Math.abs(b.y - i.y) < Math.abs(a.y - i.y) ? b : a)) : [...out].reverse().find((x) => x.y > i.y)) : null);
      if (r && (exact || Math.abs(r.y - i.y) < 45)) r.cells[cols.indexOf(i.c)].push(i);
    }
    for (const r of out) rows.push(Object.fromEntries(cols.map((c, n) => [c.role || `c${n}`, r.cells[n].sort((a, b) => b.y - a.y || a.x0 - b.x0).map((i) => i.str.trim()).join(' ')])));
  }
  if (!H || !rows.length) return null;
  const closing = ends[ends.length - 1] ?? null;
  if (H.cols.some((c) => c.role === 'post') && H.cols.some((c) => c.role === 'doc')) return { kind: 'GCMMF', printed, opening, closing,
    grid: [['Document No', 'Type', 'Posting Date', 'Assignment', 'Debit', 'Credit', 'Text'], ...rows.map((r) => [r.doc, r.type, r.post, r.ref, r.dr, r.cr, r.narr]), ...(opening || closing ? [['Opening', opening ?? '', 'Closing', closing ?? '']] : [])] };
  return bank(rows.map((r) => [r.date, r.narr ?? '', r.ref ?? '', r.dr ?? '', r.cr ?? '', spaced(r.bal ?? '')]), opening, printed, above);
}
const bank = (rows, opening, printed, top = []) => ({ kind: 'bank', printed: printed ?? '', opening, closing: null, grid: [...top, ...(opening ? [['PRINTED OPENING', spaced(opening)]] : []), ['Date', 'Description', 'Reference', 'Debit', 'Credit', 'Balance'], ...rows] });
/** Every line agrees with the running balance (either way round), or the ledger's two balances with its lines. */
export function proved(t) {
  if (!t) return false;
  const g = t.grid, h = g.findIndex((r) => r.includes('Debit')), r2 = (v) => Math.round(v * 100) / 100, abs = (s) => Math.abs(num(s) ?? 0);
  if (t.kind === 'GCMMF') { const owe = (s) => (s == null ? null : /cr/i.test(s) ? -abs(s) : abs(s)), o = owe(t.opening), c = owe(t.closing), sum = g.slice(h + 1).filter((r) => r[0] !== 'Opening').reduce((a, r) => a + abs(r[4]) - abs(r[5]), 0); return o != null && c != null && Math.abs(o + sum - c) < 0.02; }
  const x = g.slice(h + 1).map((r) => ({ v: r2(abs(r[4]) - abs(r[3])), b: num(r[5]) })); if (!x.length || x.some((l) => l.b == null || !l.v)) return false;
  const fits = (up) => x.every((l, i) => !i || Math.abs(up ? l.b - x[i - 1].b - l.v : x[i - 1].b - l.b - x[i - 1].v) < 0.02);
  const o = num(spaced(t.opening ?? '')), from = (l) => o == null || Math.abs(o + l.v - l.b) < 0.02; // the oldest line, against the printed opening
  if (x.length === 1) return o != null && from(x[0]);
  return (fits(true) && from(x[0])) || (fits(false) && from(x[x.length - 1]));
}
export async function pdfItems(bytes, password) {
  const { getDocumentProxy } = await import('unpdf'); let pdf;
  try { pdf = await getDocumentProxy(new Uint8Array(bytes), password ? { password } : {}); }
  catch (e) { if (/password/i.test(`${e?.name} ${e?.message}`)) throw Object.assign(new Error(password ? 'That password does not open this PDF.' : 'This PDF has a password. Type it below, then choose the file again.'), { status: 422 }); throw Object.assign(new Error('This PDF could not be opened.'), { status: 400 }); }
  const pages = [];
  for (let n = 1; n <= Math.min(pdf.numPages, 60); n++) pages.push((await (await pdf.getPage(n)).getTextContent()).items.filter((i) => i.str?.trim()).map((i) => ({ str: i.str, x0: i.transform[4], x1: i.transform[4] + i.width, y: i.transform[5] })));
  return pages;
}
export const STMT_PROMPT = `Pages of an Indian bank account statement, or a GCMMF (Amul) dealer ledger. Copy every number exactly as printed. Output ONLY these text lines, no JSON, no commentary, no markdown:
ACCOUNT|<account number>|<IFSC code>   (empty if not printed)
OPENING|<opening balance with Dr or Cr, empty if not printed>
then one line per transaction row, in the printed order, leaving none out:
ROW|<date dd-mm-yyyy>|<description>|<cheque / UTR / reference number, empty if none>|<debit or withdrawal amount, empty if none>|<credit or deposit amount, empty if none>|<balance printed on that row, with Dr or Cr if printed>
For a GCMMF ledger use instead: LEDGER|<document no>|<type: two letters>|<posting date dd-mm-yyyy>|<assignment>|<debit>|<credit>|<text>, and at the end CLOSING|<closing balance with Debit or Credit>.`;
export function parseStmt(text) {
  const L = String(text).split('\n').map((l) => l.trim().split('|').map((c) => c.trim())), one = (k) => L.find((r) => r[0] === k)?.[1] || null, led = L.filter((r) => r[0] === 'LEDGER' && r.length >= 7), rows = L.filter((r) => r[0] === 'ROW' && r.length >= 7);
  const t = led.length ? { kind: 'GCMMF', printed: '', opening: one('OPENING'), closing: one('CLOSING'), grid: [['Document No', 'Type', 'Posting Date', 'Assignment', 'Debit', 'Credit', 'Text'], ...led.map((r) => [r[1], r[2], r[3], r[4], r[5], r[6], r[7] ?? '']), ['Opening', one('OPENING') ?? '', 'Closing', one('CLOSING') ?? '']] }
    : rows.length ? bank(rows.map((r) => [r[1], r[2], r[3], r[4], r[5], spaced(r[6])]), one('OPENING'), '', L.filter((r) => r[0] === 'ACCOUNT' && r[1]).slice(0, 1).map((r) => [`Account No: ${r[1]} ${r[2] ?? ''}`])) : null;
  const ok = proved(t);
  return { t, ok, problems: ok ? [] : ['the balances do not prove the lines'], invoices: [] };
}
