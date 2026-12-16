// GST tax invoice HTML (1.44.0). Pure (no Expo / React Native imports) so the Node tests can check it.
import type { GstInvoiceData } from './db';
import { inWords } from './logic';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const fmtDate = (t: number) => new Date(t).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

/** The tax-invoice HTML (Tally layout the client sent, 16-Dec-2026): seller / buyer with GSTIN, HSN, GST rate, rate incl. of tax, CGST / SGST
 * (or IGST) per rate, amounts in words. Pure: also used by the tests. */
export function gstInvoiceHtml(g: GstInvoiceData) {
  const f = (x: number) => x.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const br = (t: string) => esc(t).replace(/\n/g, '<br>');
  const b = g.biz, r = g.shop, qty = g.lines.reduce((a, l) => a + l.qty, 0);
  const pad = Math.max(40, 300 - g.lines.length * 18);
  const taxRows = g.interstate ? `<tr class=nb><td></td><td class=n><b>IGST</b></td><td></td><td></td><td></td><td></td><td></td><td class=n><b>${f(g.igst)}</b></td></tr>`
    : `<tr class=nb><td></td><td class=n><b>CGST<br>SGST</b></td><td></td><td></td><td></td><td></td><td></td><td class=n><b>${f(g.cgst)}<br>${f(g.sgst)}</b></td></tr>`;
  const slabHead = g.interstate ? '<th rowspan=2>Taxable Value</th><th colspan=2>IGST</th><th rowspan=2>Total Tax Amount</th></tr><tr><th>Rate</th><th>Amount</th>'
    : '<th rowspan=2>Taxable Value</th><th colspan=2>CGST</th><th colspan=2>SGST/UTGST</th><th rowspan=2>Total Tax Amount</th></tr><tr><th>Rate</th><th>Amount</th><th>Rate</th><th>Amount</th>';
  const slabRows = g.slabs.map((x) => g.interstate
    ? `<tr><td class=n>${f(x.taxable)}</td><td class=n>${x.gst}%</td><td class=n>${f(x.igst)}</td><td class=n>${f(x.igst)}</td></tr>`
    : `<tr><td class=n>${f(x.taxable)}</td><td class=n>${x.gst / 2}%</td><td class=n>${f(x.cgst)}</td><td class=n>${x.gst / 2}%</td><td class=n>${f(x.sgst)}</td><td class=n>${f(x.cgst + x.sgst)}</td></tr>`).join('');
  const slabTotal = g.interstate ? `<tr><td class=n><b>Total: ${f(g.taxable)}</b></td><td></td><td class=n><b>${f(g.igst)}</b></td><td class=n><b>${f(g.tax)}</b></td></tr>`
    : `<tr><td class=n><b>Total: ${f(g.taxable)}</b></td><td></td><td class=n><b>${f(g.cgst)}</b></td><td></td><td class=n><b>${f(g.sgst)}</b></td><td class=n><b>${f(g.tax)}</b></td></tr>`;
  return `<!doctype html><html><head><meta charset=utf-8><style>
*{box-sizing:border-box} body{font-family:Arial,Helvetica,sans-serif;font-size:11px;color:#000;margin:24px} h1{text-align:center;font-size:15px;margin:0 0 6px}
table{border-collapse:collapse;width:100%} td,th{border:1px solid #000;padding:3px 5px;vertical-align:top} th{font-weight:normal;font-size:10px}
.n{text-align:right} .c{text-align:center} .nb td{border-top:0;border-bottom:0}
</style></head><body><h1>Tax Invoice</h1>
<table><tr><td rowspan=2 style="width:52%"><b>${esc(b.name)}</b><br>${br(b.address)}<br>GSTIN/UIN: ${esc(b.gstin)}<br>State Name : ${esc(g.sellerStateName)}, Code : ${esc(g.sellerState)}${b.phone ? '<br>Phone: ' + esc(b.phone) : ''}</td>
<td>Invoice No.<br><b>${esc(g.no)}</b></td><td>Dated<br><b>${fmtDate(g.order.created_at)}</b></td></tr>
<tr><td>Reference No. &amp; Date.<br>Bill ${g.order.id}</td><td>Other References<br>${esc(r.route || '')}</td></tr>
<tr><td colspan=3>Buyer (Bill to)<br><b>${esc(r.name)}</b><br>${br([r.area, r.route].filter(Boolean).join(', '))}${r.phone ? '<br>Ph: ' + esc(r.phone.replace(/^91/, '')) : ''}
<br>GSTIN/UIN : ${esc(r.gstin || 'Unregistered')}<br>State Name : ${esc(g.buyerStateName)}, Code : ${esc(g.buyerState)}</td></tr></table>
<table style="border-top:0"><tr><th style="width:4%">Sl No.</th><th>Description of Goods</th><th style="width:9%">HSN/SAC</th><th style="width:6%">GST Rate</th><th style="width:10%">Quantity</th><th style="width:11%">Rate<br>(Incl. of Tax)</th><th style="width:5%">per</th><th style="width:13%">Amount</th></tr>
${g.lines.map((l, i) => `<tr class=nb><td class=c>${i + 1}</td><td><b>${esc(l.name)}</b></td><td>${esc(l.hsn)}</td><td class=n>${l.gst} %</td><td class=n><b>${l.qty} ${l.unit}</b></td><td class=n>${f(l.rate)}</td><td>${l.unit}</td><td class=n><b>${f(l.taxable)}</b></td></tr>`).join('')}
<tr class=nb><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td class=n style="border-top:1px solid #000">${f(g.taxable)}</td></tr>
${taxRows}${g.round ? `<tr class=nb><td></td><td class=n><b>Rounded Off</b></td><td></td><td></td><td></td><td></td><td></td><td class=n><b>${g.round < 0 ? '(-)' : ''}${f(Math.abs(g.round))}</b></td></tr>` : ''}
<tr class=nb style="height:${pad}px"><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>
<tr><td></td><td class=n>Total</td><td></td><td></td><td class=n><b>${qty} pc</b></td><td></td><td></td><td class=n><b style="font-size:13px">&#8377; ${f(g.total)}</b></td></tr>
<tr><td colspan=8>Amount Chargeable (in words)<span style="float:right">E. &amp; O.E</span><br><b>INR ${inWords(g.total)} Only</b></td></tr></table>
<table style="border-top:0"><tr>${slabHead}</tr>${slabRows}${slabTotal}
<tr><td colspan=${g.interstate ? 4 : 6}>Tax Amount (in words) : <b>INR ${inWords(g.tax)} Only</b></td></tr></table>
<table style="border-top:0"><tr><td style="width:55%"><u>Declaration</u><br>We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.</td>
<td class=n style="height:80px"><b>for ${esc(b.name)}</b><br><br><br><br>Authorised Signatory</td></tr></table>
<p class=c>This is a Computer Generated Invoice</p></body></html>`;
}

