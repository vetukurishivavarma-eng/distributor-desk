// GCMMF tax invoice text (from the PDF's text layer or OCR) -> structured bill, with no AI.
// Every line proves itself: qty x rate must equal amount, and items + GST must equal the printed net amount.
// If anything does not prove out, parseBills returns ok:false and the caller falls back to an AI model.

const HSN_LINE = /(?<!\d)0\d{5}\s*[-_~]\s*[A-Z][A-Z0-9#$]{3,9}\b/;
const BILL = /(\d{10})\s*\/\s*(\d{2})[.\-/]?(\d{2})[.\-/]?(\d{4})/;

/** OCR digit fixes inside a material code: 5-letter prefix, then the number part (STDCPO1 -> STDCP01, TONCPOZ -> TONCP02). */
export function fixCode(raw) {
  const c = raw.toUpperCase();
  if (c.length < 6) return c;
  return c.slice(0, 5) + c.slice(5).replace(/[OQD]/g, '0').replace(/[IL|!]/g, '1').replace(/Z/g, '2').replace(/[S$]/g, '5').replace(/B/g, '8').replace(/#/g, '4');
}

/** "727.20" -> 727.2; "60762" -> 607.62 (OCR dropped the decimal point: money always has 2 decimals). */
export function money(tok) {
  const t = String(tok).replace(/[^0-9.]/g, '').replace(/\.(?=.*\.)/g, '');
  if (!t) return NaN;
  if (t.includes('.')) return +t;
  return t.length >= 3 ? +(t.slice(0, -2) + '.' + t.slice(-2)) : +t;
}
const intOf = (tok) => +String(tok).replace(/[SsO]/g, (ch) => (ch === 'O' ? '0' : '5')).replace(/[Il|!]/g, '1').replace(/\D/g, '');

// Printed with 3 decimals ("122.000"); OCR may drop the point ("4000" = 4.000).
const q3 = (t) => (t.includes(".") ? +t : t.length >= 4 ? +t / 1000 : +t);
/** Cost per packet (rate / units per case) must sit between 50% and 100% of MRP: catches rows whose numbers got swapped. */
export const costOk = (it) => !(it.mrp > 0) || ((r) => r >= 0.5 && r <= 1.0)(it.rate / (it.units_per_case || 1) / it.mrp);
const near = (a, b, tol = 0.05) => Math.abs(a - b) <= tol;
const r2 = (n) => Math.round(n * 100) / 100;
const NUM = /[0-9][0-9.,]*/g;

/** One item line -> item, or null when it does not prove out. */
export function parseLine(line) {
  const m = line.match(/(?<!\d)(0\d{5})\s*[-_~]\s*([A-Z][A-Z0-9#$]{3,9})\s*[-_~]?\s*(.+?)\s*[|\]}_~©]*\s*[_~ ]*(\d{2})[.,]?(\d{2})[.,]?(\d{4})[.,\]]?(.*)$/i);
  if (!m) return null;
  const [, hsn, rawCode, rawName, , , , rest] = m;
  const q = rest.match(/(?:^|\s)([0-9SsOIl]{1,4})\s*[.,:]?\s*(CRT|CAR|CRr|EA|CS|PC|BOX)(?![a-km-z])/i); // "4CARl": OCR glues a stray l
  if (!q) return null;
  const before = rest.slice(0, q.index).match(NUM) ?? [];
  const after = rest.slice(q.index + q[0].length).match(NUM) ?? [];
  if (before.length < 3 || after.length < 1) return null;
  const [mrpT, upcT, rateT] = before.slice(-3);
  const qty = intOf(q[1]), units_per_case = intOf(upcT);
  let rate = money(rateT);
  const amountOcr = money(after[0]);
  // GST lines: amount, CGST %, CGST amt, SGST %, SGST amt, line total. No-GST lines: amount, 0.00, [line total].
  const gst = after.length >= 5 && [2.5, 6, 9].some((p) => near(money(after[1]), p, 0.01)) ? money(after[1]) * 2 / 100 : 0;
  const halves = gst ? [money(after[2]), money(after[4])] : [];
  const totalOcr = money(after[after.length - 1]);
  // Amount = the value at least two independent clues agree on (a single misread digit cannot get through).
  // Printed amount first, then printed line total, then qty x rate (rate is rounded to paise, so allow qty x 0.005).
  const clues = [amountOcr, r2(totalOcr / (1 + gst)), r2(qty * rate)].filter((x) => x > 0);
  const tolAmt = 0.03 + qty * 0.006;
  const amount = clues.find((x) => clues.filter((y) => near(x, y, tolAmt)).length >= 2);
  const tol = () => tolAmt;
  if (!(qty > 0 && units_per_case > 0 && amount > 0)) return null;
  // Rate misread but amount confirmed twice: derive it. Only trusted when the bill's printed case count confirms qty (below).
  const repaired = !near(qty * rate, amount, tol(amount));
  if (repaired) rate = r2(amount / qty);
  let tax = 0;
  if (gst) {
    const want = r2(amount * gst / 2);
    const good = halves.filter((h) => near(h, want, 0.02));
    if (!good.length) return null;
    tax = r2(good[0] * 2);
  }
  const name = rawName.replace(/[|\]}_~©]+/g, ' ').replace(/\s+/g, ' ').replace(/\bAmol\b/i, 'Amul').trim();
  return { hsn, code: fixCode(rawCode), name, mrp: money(mrpT), units_per_case, qty, qty_unit: q[2].toUpperCase().replace('CRR', 'CRT'), rate, amount, tax, ...(repaired && { repaired }) };
}

/** Whole text -> { ok, invoices, problems }. ok only when every item line parsed and every invoice total matches. */
export function parseBills(text) {
  const invoices = [], problems = [];
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    const b = line.match(BILL);
    if (b && /bill/i.test(line)) {
      if (!cur || cur.bill_no !== b[1]) {
        cur = { supplier: 'GCMMF (Amul)', bill_no: b[1], bill_date: `${b[4]}-${b[3]}-${b[2]}`, items: [], total: 0, crates_in_invoice: 0 };
        invoices.push(cur);
      }
      continue;
    }
    if (!cur) continue;
    const net = line.match(/Net\s*Invoice\D*?([\d,]+\.\d{2})/i);
    if (net) cur.total = +net[1].replace(/,/g, '');
    const cp = line.match(/No\.?\s*of\s*Cases\s*\/\s*Packs\D*([\d.]+)\s*\/\s*([\d.]+)/i);
    if (cp) { cur.cases = q3(cp[1]); cur.packs = q3(cp[2]); }
    const cr = line.match(/Crate in Current Invoice\s*([\d.]+)/i);
    if (cr && +cr[1] < 100000) cur.crates_in_invoice = +cr[1];
    const cb = line.match(/Closing Crate Balance\s*([\d.]+)/i); // crates of ours GCMMF counts as still out with us after this bill
    if (cb) cur.crate_closing = +cb[1];
    if (HSN_LINE.test(line)) {
      const it = parseLine(line);
      if (it && !costOk(it)) problems.push(`${it.code}: cost vs MRP not plausible`);
      if (it) cur.items.push(it); else problems.push(`could not read: ${line.trim().slice(0, 80)}`);
    }
  }
  prove(invoices, problems);
  return { ok: invoices.length > 0 && problems.length === 0, invoices, problems };
}

/** The same checks for every source (text, OCR, AI): lines + GST = printed net, cases/packs = printed counts. */
export function prove(invoices, problems = []) {
  for (const inv of invoices) {
    crateSense(inv);
    const sum = inv.items.reduce((a, i) => a + i.amount + i.tax, 0);
    if (!inv.items.length) problems.push(`bill ${inv.bill_no}: no lines`);
    else if (!inv.total) problems.push(`bill ${inv.bill_no}: net amount not found`);
    else if (!near(sum, inv.total, 2)) problems.push(`bill ${inv.bill_no}: lines ${sum.toFixed(2)} != net ${inv.total}`);
    // Quantities: the bill prints total cases (crates/cartons) and loose packs; ours must add up to them.
    const cases = inv.items.filter((i) => /CRT|CAR|CS|BOX/.test(i.qty_unit)).reduce((a, i) => a + i.qty, 0);
    const packs = inv.items.filter((i) => !/CRT|CAR|CS|BOX/.test(i.qty_unit)).reduce((a, i) => a + i.qty, 0);
    if (inv.cases != null) { if (cases !== inv.cases || packs !== inv.packs) problems.push(`bill ${inv.bill_no}: ${cases}/${packs} cases/packs != printed ${inv.cases}/${inv.packs}`); }
    else if (inv.items.some((i) => i.repaired)) problems.push(`bill ${inv.bill_no}: a rate was repaired but the case count is not readable`);
    for (const i of inv.items) delete i.repaired;
  }
  return problems;
}

/** Compact AI answer ("BILL|no|date|net|cases/packs" then "code - description|mrp|unit/case|qty|unit|rate|amount|tax" rows)
 * -> { ok, invoices, problems }. Read from the right so models that split HSN/code into extra columns still parse. */
export function parseRows(text) {
  const invoices = [], problems = [];
  let cur = null;
  const n = (s) => Number(String(s ?? '').replace(/[,₹\s]/g, ''));
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const f = raw.split('|').map((s) => s.trim().replace(/^[*`]+|[*`]+$/g, ''));
    if (f.length < 3) continue;
    if (/^CRATES/i.test(f[0])) { // CRATES|<crate in current invoice>|<closing crate balance>
      // 1.45.0: the bill also prints "Crate Account 6000004" (GCMMF's crate account NUMBER, not a count): a crate figure that big is
      // that number read in the wrong box, so it is left out (bills 1166105210 / 1166105315 had crates sent 6000004)
      if (cur) { const a = n(f[1]), b = n(f[2]); if (Number.isFinite(a) && a < 100000) cur.crates_in_invoice = a; if (Number.isFinite(b) && f[2] !== '' && b < 100000) cur.crate_closing = b; }
      continue;
    }
    if (/^BILL/i.test(f[0])) {
      const rest = f.slice(1).join('|');
      const no = rest.match(/\d{10}/)?.[0], d = rest.match(/(\d{2})[.\-/](\d{2})[.\-/](\d{4})/);
      if (!no) continue;
      const after = f.slice(1).filter((x) => !/\d{10}/.test(x) && !/\d{2}[.\-/]\d{2}[.\-/]\d{4}/.test(x));
      const cp = after.find((x) => /^\d+(\.\d+)?\s*\/\s*\d+(\.\d+)?$/.test(x));
      cur = invoices.find((i) => i.bill_no === no);
      if (!cur) {
        cur = { supplier: 'GCMMF (Amul)', bill_no: no, bill_date: d ? `${d[3]}-${d[2]}-${d[1]}` : '', items: [], total: n(after.find((x) => x !== cp && n(x) > 0)) || 0 };
        if (cp) { const [c, pk] = cp.split('/').map(n); cur.cases = c; cur.packs = pk; }
        invoices.push(cur);
      }
      continue;
    }
    if (!cur || f.length < 8) continue;
    const [mrp, upc, qty, unit, rate, amount, tax] = f.slice(-7);
    const left = f.slice(0, -7).join(' - ');
    const code = left.match(/\b[A-Z]{4,6}\d{1,4}\b/)?.[0];
    if (!code || !(n(qty) > 0)) continue;
    const hsn = left.match(/\b0\d{5}\b/)?.[0] ?? '';
    const name = left.replace(/\b0\d{5}\b/, '').replace(code, '').replace(/^[\s\-|]+|[\s\-|]+$/g, '').replace(/\s*-\s*-\s*/g, ' - ').trim();
    const it = { hsn, code, name, mrp: n(mrp), units_per_case: n(upc), qty: n(qty), qty_unit: unit.toUpperCase(), rate: n(rate), amount: n(amount), tax: n(tax) || 0 };
    // 26-Dec-2026: a faint crate count on a scan was read wrong (35 CRT as 75) while the rate and amount agreed on 35,
    // so a quantity that breaks qty x rate = amount, where amount / rate is a whole number, is the misread figure
    if (!near(it.qty * it.rate, it.amount, 0.03 + it.qty * 0.006) && it.rate > 0) {
      const q = Math.round(it.amount / it.rate);
      if (q > 0 && near(q * it.rate, it.amount, 0.03 + q * 0.006)) { it.repaired = `quantity ${it.qty} read, ${q} from amount / rate`; it.qty = q; }
    }
    if (!near(it.qty * it.rate, it.amount, 0.03 + it.qty * 0.006)) problems.push(`${code}: ${it.qty} x ${it.rate} != ${it.amount}`);
    else if (it.tax && ![0.05, 0.12, 0.18].some((g) => near(it.tax, it.amount * g, Math.max(0.05, it.amount * 0.002)))) problems.push(`${code}: GST ${it.tax} is not 5/12/18% of ${it.amount}`);
    if (!costOk(it)) problems.push(`${code}: cost per packet ${(it.rate / (it.units_per_case || 1)).toFixed(2)} vs MRP ${it.mrp} is not plausible`);
    cur.items.push(it);
  }
  prove(invoices, problems);
  return { ok: invoices.length > 0 && problems.length === 0, invoices, problems };
}

/** 1.46.2: GCMMF's "Crate in Current Invoice" always equals the CRT count on the bill's lines (every bill read right so far), and
 * "Closing Crate Balance" is a whole number of crates. Readers have shifted the figures one box left (bill 1166105755: crates
 * sent 370 = the closing; 1167156155: closing 347.706 = the gross weight in KG) or taken the Crate Account number 6000004.
 * So: the sent figure comes from the lines; a misread sent figure that looks like a closing becomes the closing when that is
 * missing or not a whole number; a closing that is a weight or an account number is dropped; a bill with no crates
 * (dairy cartons only) carries no closing, as GCMMF prints none there. */
export function crateSense(inv) {
  const { crt } = lineCrates(inv);
  const whole = (v) => Number.isInteger(v) && v >= 0 && v < 100000;
  const read = inv.crates_in_invoice, close = inv.crate_closing;
  if (crt === 0) { delete inv.crate_closing; inv.crates_in_invoice = 0; return inv; }
  if (!whole(close)) delete inv.crate_closing;
  if (read != null && read !== crt && whole(read) && read >= 150 && inv.crate_closing == null) inv.crate_closing = read; // closings run 190-410
  inv.crates_in_invoice = crt;
  return inv;
}

/** 1.46.2: bills are uploaded within days of their date; a reader that got the year wrong (1167156452 read as 17-12-2025 on
 * 18-12-2026) gets the year that puts the date closest to the upload. */
export function fixBillYear(inv, now = Date.now()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(inv.bill_date || '');
  if (!m) return inv;
  const y0 = new Date(now).getUTCFullYear(), at = (y) => Date.UTC(y, +m[2] - 1, +m[3]);
  const best = [y0 - 1, y0, y0 + 1].sort((a, b) => Math.abs(at(a) - now) - Math.abs(at(b) - now))[0];
  if (best !== +m[1] && Math.abs(at(+m[1]) - now) > 120 * 864e5) inv.bill_date = `${best}-${m[2]}-${m[3]}`;
  return inv;
}

/**
 * 1.46.11: another supplier's invoice, read by the AI with PROMPT_OTHER ("SUPPLIER|name", "BILL|no|date|total", then
 * "ITEM|description|mrp|per case|qty|unit|rate|amount|tax") -> { ok, invoices, problems }. Proved when every row is qty x rate =
 * amount and the rows + GST come to the bill total (printed rounded). The bill number is kept as "<supplier>/<no>" so two suppliers'
 * bill 101 are not taken as the same bill. No crates (GCMMF only).
 */
const CASES = /^(CS|CASES?|CRTS?|CRATES?|BOX(ES)?|BX|CTNS?|CARTONS?|CAR|TRAYS?|OUTERS?|DOZ(EN)?)\.?$/i;
export function parseOther(text) {
  const invoices = [], problems = [];
  let cur = null, supplier = '';
  const n = (x) => Number(String(x ?? '').replace(/[,₹\s]/g, '').replace(/^rs\.?/i, ''));
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const f = raw.split('|').map((x) => x.trim().replace(/^[*`]+|[*`]+$/g, ''));
    if (/^SUPPLIER$/i.test(f[0] ?? '')) { supplier = (f[1] ?? '').replace(/\s+/g, ' ').trim().slice(0, 60); continue; }
    if (/^BILL$/i.test(f[0] ?? '') && f.length >= 3) {
      const no = (f[1] ?? '').replace(/^(no\.?|bill\s*no\.?|invoice\s*no\.?)\s*:?\s*/i, '').trim();
      if (!no) continue;
      const d = (f[2] ?? '').match(/(\d{1,2})[.\-/](\d{1,2})[.\-/](\d{2,4})/);
      const yr = d ? (d[3].length === 2 ? '20' + d[3] : d[3]) : '';
      const who = supplier || 'Other supplier';
      cur = { supplier: who, bill_no: `${who.split(' ').slice(0, 3).join(' ')}/${no}`.slice(0, 80), bill_date: d ? `${yr}-${d[2].padStart(2, '0')}-${d[1].padStart(2, '0')}` : '', items: [], total: n(f[3]) || 0, other: true };
      invoices.push(cur); continue;
    }
    if (!cur || !/^ITEM$/i.test(f[0] ?? '') || f.length < 9) continue;
    const [name, mrp, upc, qty, unit, rate, amount, tax] = f.slice(1, 9);
    if (!name || !(n(qty) > 0)) continue;
    const it = { hsn: '', code: '', name: name.replace(/\s+/g, ' '), mrp: n(mrp) || 0, units_per_case: n(upc) > 0 ? n(upc) : 1, qty: n(qty), qty_unit: String(unit || '').toUpperCase(),
      rate: n(rate) || 0, amount: n(amount) || 0, tax: n(tax) || 0 };
    // 21-Dec-2026: "24 PCS" of 1 L cream read as 24 x 24 = 576 packets at Rs 9.90. Quantity in pieces = packets: never times a pack size.
    // a pack size only when the bill counts in cases / boxes / crates (a blank unit is pieces: the 21-Dec re-scan had no unit and no rate)
    if (it.units_per_case > 1 && (!CASES.test(it.qty_unit) || (it.mrp > 0 && it.rate >= it.mrp * 0.5 && it.rate <= it.mrp * 1.2))) it.units_per_case = 1;
    if (!(it.amount > 0)) problems.push(`${it.name}: no amount`);
    // the rate may be printed with GST in it, the amount without (Tally style)
    else if (it.rate && !near(it.qty * it.rate, it.amount, 0.05 + it.amount * 0.01) && !near(it.qty * it.rate, it.amount + it.tax, 0.05 + it.amount * 0.01)) problems.push(`${it.name}: ${it.qty} x ${it.rate} != ${it.amount}`);
    cur.items.push(it);
  }
  for (const inv of invoices) {
    if (!inv.items.length) problems.push(`Bill ${inv.bill_no}: no item rows`);
    const sum = inv.items.reduce((a, i) => a + i.amount + i.tax, 0);
    if (!(inv.total > 0)) inv.total = r2(sum);
    else if (!near(sum, inv.total, Math.max(2, inv.total * 0.005))) problems.push(`Bill ${inv.bill_no}: items + GST ${r2(sum)} != total ${inv.total}`);
  }
  return { ok: invoices.length > 0 && problems.length === 0, invoices, problems };
}

/** A bill PDF made by Distributor Desk itself (src/files.ts invoicePdf, src/gstinvoice.ts), read from its text: exact, no AI.
 *  Same answer as parseOther; ok only when every line and the total prove out, else the AI reads it. */
export function parseDesk(text) {
  const t = String(text ?? ''), flat = t.replace(/\s+/g, ' '), num = (x) => Number(String(x).replace(/,/g, '')), M = '([\\d,]+(?:\\.\\d+)?)', R = `(?:₹|Rs\\.?)? ?${M}`;
  const no = { ok: false, invoices: [], problems: ['not a Distributor Desk bill'] }, date = flat.match(/\b(\d{2}) ([A-Z][a-z]{2})[a-z]* (\d{4})\b/), mon = date ? 'JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(date[2]) / 3 + 1 : 0;
  const items = [], gst = /This is a Computer Generated Invoice/.test(flat);
  let id, total, supplier, count = null;
  const from = flat.search(gst ? /per Amount 1 / : /# Item Qty Rate Amount/), to = flat.search(gst ? /Total [\d,.]+ pc/ : /Invoice total/);
  if (from < 0 || to < from) return no;
  const rows = flat.slice(from + (gst ? 10 : 22), to);
  if (gst) {
    id = flat.match(/Reference No\. & Date\. Bill (\d+)/)?.[1]; supplier = t.match(/Tax Invoice\s*\n\s*(.+)/)?.[1];
    const tot = flat.slice(to).match(new RegExp(`^Total ${M} pc ${R}`)); total = tot && num(tot[2]); count = tot && num(tot[1]);
    let at = 1;
    for (const m of rows.matchAll(new RegExp(`(\\d+) (\\S.*?) (?:(\\d{4,8}) )?(\\d+(?:\\.\\d+)?) % ${M} pc ${M} pc ${M}(?= |$)`, 'g'))) {
      if (num(m[1]) !== at++) return no;
      items.push({ hsn: m[3] ?? '', name: m[2], qty: num(m[5]), rate: num(m[6]), amount: num(m[7]), tax: r2(num(m[7]) * num(m[4]) / 100) });
    }
  } else {
    id = flat.match(/No\. (\d+)/)?.[1]; supplier = t.match(/^\s*(\S.*)/)?.[1];
    const tot = flat.slice(to).match(new RegExp(`^Invoice total ${R}`)); total = tot && num(tot[1]);
    let at = 1;
    for (const m of rows.replace(/· [\d.]+ sent, [\d.]+ returned /g, '').matchAll(new RegExp(`(?<= |^)(\\d+) (\\S.*?) (\\d+(?:\\.\\d+)?) (?:₹|Rs\\.?) ?${M} (?:₹|Rs\\.?) ?${M}(?= |$)`, 'g'))) {
      if (num(m[1]) !== at++) return no;
      items.push({ hsn: '', name: m[2], qty: num(m[3]), rate: num(m[4]), amount: num(m[5]), tax: 0 });
    }
  }
  const sum = items.reduce((a, i) => a + i.amount + i.tax, 0);
  const proved = id && total > 0 && items.length && items.every((i) => i.qty > 0 && near(i.qty * i.rate, i.amount + i.tax, 0.02 + i.qty * 0.006)) && near(sum, total, gst ? 1 : 0.02 + items.length * 0.005)
    && (count == null || near(items.reduce((a, i) => a + i.qty, 0), count, 0.001));
  if (!proved) return no;
  return { ok: true, problems: [], invoices: [{ supplier: supplier.trim().slice(0, 60), bill_no: id, bill_date: mon >= 1 ? `${date[3]}-${String(mon).padStart(2, '0')}-${date[1]}` : '', total, other: true,
    items: items.map((i) => ({ code: '', mrp: 0, units_per_case: 1, qty_unit: 'PCS', ...i })) }] };
}

/** Crates (CRT) and cartons (CAR) on an invoice's lines. */
export const lineCrates = (inv) => ({
  crt: inv.items.filter((i) => /CRT/i.test(i.qty_unit || '')).reduce((a, i) => a + (i.qty || 0), 0),
  car: inv.items.filter((i) => /CAR/i.test(i.qty_unit || '')).reduce((a, i) => a + (i.qty || 0), 0),
});
/** Plain-English summary written by code (never by AI, so it costs nothing and never invents anything). */
export function summarize(b) {
  const inr = (n) => '₹' + Math.round(n).toLocaleString('en-IN');
  const fmtDate = (d) => d && /^\d{4}-\d\d-\d\d$/.test(d) ? d.split('-').reverse().join('-') : d || '';
  const parts = b.invoices.map((inv) => {
    const tax = inv.items.reduce((a, i) => a + (i.tax || 0), 0);
    const units = inv.items.reduce((a, i) => a + (i.qty || 0) * (i.units_per_case || 1), 0);
    // CRT = crates (GCMMF's "Crate in Current Invoice" counts only these); CAR = cartons (paneer etc.), not crates
    const { crt, car } = lineCrates(inv);
    if (inv.other) return `${inv.supplier} bill ${inv.bill_no.split('/').slice(1).join('/') || inv.bill_no} (${fmtDate(inv.bill_date)}): ${inv.items.length} items, ${units.toLocaleString('en-IN')} packets, ${inr(inv.total)}${tax ? ` incl. GST ${inr(tax)}` : ', no GST'}.`;
    return `Bill ${inv.bill_no} (${fmtDate(inv.bill_date)}): ${inv.items.length} items, ${crt} crates${car ? ` + ${car} cartons` : ''}, ${units.toLocaleString('en-IN')} packets, ${inr(inv.total)}${tax ? ` incl. GST ${inr(tax)}` : ', no GST'}.`;
  });
  const total = b.invoices.reduce((a, i) => a + (+i.total || 0), 0);
  return `${b.invoices.length} bill${b.invoices.length === 1 ? '' : 's'}, total ${inr(total)}. ` + parts.join(' ');
}
