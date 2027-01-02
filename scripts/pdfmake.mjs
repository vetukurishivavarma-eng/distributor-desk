// A small PDF with text at given places, for the statement checks (made-up figures). pages: lists of [x, y, text].
export function makePdf(pages) {
  const esc = (t) => t.replace(/[\\()]/g, '\\$&'), objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  pages.forEach((p, i) => { const c = p.map(([x, y, t]) => `BT /F1 8 Tf ${x} ${y} Td (${esc(t)}) Tj ET`).join('\n');
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 792 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${c.length} >>\nstream\n${c}\nendstream`); });
  let out = '%PDF-1.4\n'; const at = objs.map((o, i) => { const n = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return n; }), x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}
const HEAD = [[34, 'SNO'], [71, 'TRAN DATE'], [157, 'INST NO'], [303, 'DESCRIPTION'], [482, 'DEBITS'], [558, 'CREDITS'], [666, 'BALANCE']];
/** Laid out like the bank's: rows = [date, text, debit, credit, balance], `per` rows a page, the heading on every page. */
export function bankPdf(rows, { ifsc = 'BKID0001234', acct = '000012345678', opening = '5,000.00 Dr.', printed = '04-01-2027', per = 3 } = {}) {
  const pages = [];
  for (let i = 0; i < rows.length; i += per) {
    const p = i ? [] : [[300, 800, 'Made Up Bank'], [500, 780, `A/C NO : ${acct}`], [500, 765, `IFSC CODE : ${ifsc}`], [34, 750, `Date : ${printed}`], [33, 489, `OPENING BALANCE: ${opening}`]], y = i ? 780 : 442;
    p.push(...HEAD.map(([x, t]) => [x, y, t]));
    rows.slice(i, i + per).forEach(([d, t, dr, cr, b], n) => { const yy = y - 24 * (n + 1), [a, more] = t.split('\n'); p.push([42, yy, String(i + n + 1)], [74, yy, d], [240, yy, a], [500, yy, dr], [580, yy, cr], [690, yy, b.replace(/ (Dr|Cr)\.$/, '')], [749, yy, b.slice(-3)]); if (more) p.push([240, yy - 9, more]); });
    pages.push(p);
  }
  return makePdf(pages);
}
