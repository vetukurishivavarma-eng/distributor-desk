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
    if (cr) cur.crates_in_invoice = +cr[1];
    if (HSN_LINE.test(line)) {
      const it = parseLine(line);
      if (it) cur.items.push(it); else problems.push(`could not read: ${line.trim().slice(0, 80)}`);
    }
  }
  for (const inv of invoices) {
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
  return { ok: invoices.length > 0 && problems.length === 0, invoices, problems };
}

/** Plain-English summary written by code (never by AI, so it costs nothing and never invents anything). */
export function summarize(b) {
  const inr = (n) => '₹' + Math.round(n).toLocaleString('en-IN');
  const fmtDate = (d) => d && /^\d{4}-\d\d-\d\d$/.test(d) ? d.split('-').reverse().join('-') : d || '';
  const parts = b.invoices.map((inv) => {
    const tax = inv.items.reduce((a, i) => a + (i.tax || 0), 0);
    const units = inv.items.reduce((a, i) => a + (i.qty || 0) * (i.units_per_case || 1), 0);
    const crates = inv.items.filter((i) => /CRT|CAR/i.test(i.qty_unit || '')).reduce((a, i) => a + (i.qty || 0), 0);
    return `Bill ${inv.bill_no} (${fmtDate(inv.bill_date)}): ${inv.items.length} items, ${crates} crates, ${units.toLocaleString('en-IN')} packets, ${inr(inv.total)}${tax ? ` incl. GST ${inr(tax)}` : ', no GST'}.`;
  });
  const total = b.invoices.reduce((a, i) => a + (+i.total || 0), 0);
  return `${b.invoices.length} bill${b.invoices.length === 1 ? '' : 's'}, total ${inr(total)}. ` + parts.join(' ');
}
