import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as LegacyFS from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import * as Print from 'expo-print';
import { Linking, Platform } from 'react-native';
import * as XLSX from 'xlsx';
import { Biz, Item, Order, Retailer, type GstInvoiceData } from './db';
import { gstInvoiceHtml } from './gstinvoice';
import { packTag, inr, waLink, upiLink, sheetFileProblem } from './logic';

const WEB = Platform.OS === 'web';

/** A picked file as base64 (phone: from the app's cache; website: the browser's blob URL). */
export async function readBase64(uri: string): Promise<string> {
  if (!WEB) return new File(uri).base64();
  const bytes = new Uint8Array(await (await fetch(uri)).arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Write a file for sharing. Phone: a file in the cache (shared with the share sheet). Website: a download link. */
const webNames = new Map<string, string>();
export function saveFile(name: string, data: string | Uint8Array, mime: string): string {
  if (WEB) {
    const url = URL.createObjectURL(new Blob([data as BlobPart], { type: mime }));
    webNames.set(url, name);
    return url;
  }
  const f = new File(Paths.cache, name);
  if (f.exists) f.delete();
  f.create(); f.write(data);
  return f.uri;
}

const SHEETS = ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel', 'text/csv', 'text/comma-separated-values', 'application/octet-stream'];
/** Pick an .xlsx/.xls/.csv and return the first sheet as a grid of rows. null = user cancelled. asText: a CSV's dates stay as written (05/12 = 5 Dec, never May). */
export async function pickSheet(asText = false): Promise<{ name: string; grid: unknown[][] } | null> {
  const res = await DocumentPicker.getDocumentAsync({
    type: SHEETS, copyToCacheDirectory: true,
  });
  if (res.canceled || !res.assets?.[0]) return null;
  const a = res.assets[0];
  return { name: a.name, grid: sheetGrid(a.name, await readBase64(a.uri), asText) };
}
function sheetGrid(name: string, b64: string, asText: boolean): unknown[][] {
  const problem = sheetFileProblem(b64);
  if (problem) throw new Error(problem);
  let wb: XLSX.WorkBook;
  try { wb = XLSX.read(b64, { type: 'base64', raw: asText }); }
  catch (e: any) { throw new Error(/password|encrypt/i.test(String(e?.message)) ? 'This file has a password. Save a copy without the password and pick that.' : `Could not read ${name}: ${e?.message ?? e}`); }
  // Use the sheet with the most rows: price lists sometimes have a cover sheet first.
  const sheets = wb.SheetNames.map((n) => XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, defval: '', raw: true }));
  return sheets.reduce((best, s) => (s.length > best.length ? s : best), [] as unknown[][]);
}
export type StatementFile = { name: string; grid?: unknown[][]; pdf?: string; imgs?: { mime: string; data: string }[] };
/** A statement as it came: the bank's PDF, Excel / CSV, or photos of the paper (PDF and photos are read by the server). */
export async function pickStatement(): Promise<StatementFile | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/jpeg', 'image/png', ...SHEETS], multiple: true, copyToCacheDirectory: true });
  if (res.canceled || !res.assets?.length) return null;
  const a = res.assets[0], all = await Promise.all(res.assets.map((x) => readBase64(x.uri))), mime = (b: string) => (b.startsWith('/9j/') ? 'image/jpeg' : b.startsWith('iVBOR') ? 'image/png' : '');
  if (all.every(mime)) { if (all.length > 4) throw new Error('Choose at most 4 photos at a time.'); return { name: all.length > 1 ? `${all.length} photos` : a.name, imgs: all.map((data) => ({ mime: mime(data), data })) }; }
  if (all.length > 1) throw new Error('Choose one file (or up to 4 photos of the same statement).');
  return all[0].startsWith('JVBER') ? { name: a.name, pdf: all[0] } : { name: a.name, grid: sheetGrid(a.name, all[0], true) };
}

export async function openWhatsApp(phone: string, text: string) {
  const url = waLink(phone, text);
  try { await Linking.openURL(url); } catch { throw new Error('WhatsApp is not installed on this phone.'); }
}

export async function shareFile(uri: string, mimeType: string, dialogTitle: string) {
  if (!uri) return; // website invoice: already in the print dialog
  if (WEB) { // website: download it
    const a = document.createElement('a');
    a.href = uri; a.download = webNames.get(uri) ?? 'download'; document.body.appendChild(a); a.click(); a.remove();
    return;
  }
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device.');
  await Sharing.shareAsync(uri, { mimeType, dialogTitle, UTI: mimeType === 'application/pdf' ? 'com.adobe.pdf' : undefined });
}

/** Website: a tab opened at the tap itself (a tab opened after waiting for the server is blocked by browsers), filled by openPdf. */
export const pdfTab = (): Window | null => (WEB ? window.open('', '_blank') : null);
/** Show a PDF (base64): website = that tab (else a download); phone = the phone's PDF viewer (else the share sheet to pick an app). */
export async function openPdf(name: string, b64: string, tab: Window | null = null) {
  const file = (/\.pdf$/i.test(name) ? name : `${name || 'bill'}.pdf`).replace(/[^\w.-]+/g, '_');
  if (WEB) {
    const bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    if (tab && !tab.closed) { tab.location.href = url; return; }
    webNames.set(url, file); await shareFile(url, 'application/pdf', file);
    return;
  }
  const uri = `${LegacyFS.cacheDirectory}${file}`;
  await LegacyFS.writeAsStringAsync(uri, b64, { encoding: LegacyFS.EncodingType.Base64 });
  if (Platform.OS === 'android') {
    try { await IntentLauncher.startActivityAsync('android.intent.action.VIEW', { data: await LegacyFS.getContentUriAsync(uri), type: 'application/pdf', flags: 1 }); return; }
    catch { /* no PDF viewer: share sheet below */ }
  }
  await shareFile(uri, 'application/pdf', file);
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const fmtDate = (t: number) => new Date(t).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

/** Bills what the shop kept: lines carry `returned` (unsold / returned against this order), billed qty = qty - returned. */
export async function invoicePdf(biz: Biz, r: Retailer, o: Order, items: (Item & { returned?: number })[], balance: number) {
  const kept = (it: Item & { returned?: number }) => Math.round((it.qty - (it.returned ?? 0)) * 1000) / 1000;
  const rows = items.filter((it) => kept(it) > 0).map((it, i) => `<tr><td>${i + 1}</td><td>${esc(it.name)}<small>${esc(packTag(it))}${it.returned ? ` · ${it.qty} sent, ${it.returned} returned` : ''}</small></td>
    <td class=n>${kept(it)}</td><td class=n>${inr(it.price)}</td><td class=n>${inr(kept(it) * it.price)}</td></tr>`).join('');
  const billed = Math.round(items.reduce((a, it) => a + kept(it) * it.price, 0) * 100) / 100;
  const html = `<!doctype html><html><head><meta charset=utf-8><style>
    *{box-sizing:border-box} body{font-family:Helvetica,Arial,sans-serif;color:#1d2a30;margin:28px;font-size:12px}
    .top{display:flex;justify-content:space-between;border-bottom:3px solid #1f4e79;padding-bottom:14px}
    h1{margin:0;font-size:22px;color:#1f4e79} .muted{color:#66737a} h2{margin:0;font-size:15px;letter-spacing:2px;color:#b7791f}
    .to{margin:18px 0;padding:12px;background:#f7f2e7;border-radius:6px}
    table{width:100%;border-collapse:collapse} th{background:#1f4e79;color:#fff;text-align:left;padding:8px;font-size:11px}
    td{padding:8px;border-bottom:1px solid #e5e0d4;vertical-align:top} td small{display:block;color:#66737a}
    .n{text-align:right} .sum{margin-top:14px;margin-left:auto;width:260px} .sum div{display:flex;justify-content:space-between;padding:5px 0}
    .big{font-size:16px;font-weight:bold;border-top:2px solid #1f4e79;margin-top:4px;padding-top:8px!important}
    .due{color:#b4441c;font-weight:bold} footer{margin-top:40px;text-align:center;color:#66737a;font-size:11px}
  </style></head><body>
  <div class=top><div><h1>${esc(biz.name)}</h1><div class=muted>${esc(biz.address)}${biz.phone ? '<br>Ph: ' + esc(biz.phone) : ''}${biz.gstin ? '<br>GSTIN: ' + esc(biz.gstin) : ''}</div></div>
  <div style="text-align:right"><h2>INVOICE</h2><div>No. <b>${o.id}</b></div><div>${fmtDate(o.created_at)}</div></div></div>
  <div class=to><span class=muted>Bill to</span><br><b style="font-size:14px">${esc(r.name)}</b><br>${esc(r.area)}${r.phone ? ' · +' + esc(r.phone) : ''}</div>
  <table><tr><th>#</th><th>Item</th><th class=n>Qty</th><th class=n>Rate</th><th class=n>Amount</th></tr>${rows}</table>
  <div class=sum><div class=big><span>Invoice total</span><span>${inr(billed)}</span></div>
  <div class=due><span>Total balance due</span><span>${inr(balance)}</span></div></div>
  ${o.note ? `<p class=muted>Note: ${esc(o.note)}</p>` : ''}
  ${biz.upi ? `<div class=to style="margin-top:22px"><b>Pay by UPI:</b> ${esc(biz.upi)} <span class=muted>(GPay / PhonePe / Paytm)</span>
    <br><small class=muted style="word-break:break-all">${esc(upiLink(biz.upi, biz.name, balance, `Invoice ${o.id}`))}</small></div>` : ''}
  <footer>Thank you for your business.</footer></body></html>`;
  if (WEB) { await Print.printAsync({ html }); return ''; } // website: the browser's print dialog ("Save as PDF")
  const { uri } = await Print.printToFileAsync({ html, base64: false });
  // Give it a readable name so it shows up nicely in WhatsApp.
  const dest = new File(Paths.cache, `Invoice-${o.id}-${r.name.replace(/[^\w]+/g, '_').slice(0, 30)}.pdf`);
  if (dest.exists) dest.delete();
  new File(uri).move(dest);
  return dest.uri;
}

/** GST tax invoice PDF of a bill (db.gstInvoiceOf). */
export async function gstInvoicePdf(g: GstInvoiceData) {
  const html = gstInvoiceHtml(g);
  if (WEB) { await Print.printAsync({ html }); return ''; }
  const { uri } = await Print.printToFileAsync({ html, base64: false });
  const dest = new File(Paths.cache, `GST-Invoice-${g.no.replace(/[^\w-]+/g, '-')}-${g.shop.name.replace(/[^\w]+/g, '_').slice(0, 30)}.pdf`);
  if (dest.exists) dest.delete();
  new File(uri).move(dest);
  return dest.uri;
}

/** Build an .xlsx (one sheet per entry) with the same xlsx lib the importer uses, and open the share sheet. */
export async function shareXlsx(fileName: string, sheets: Record<string, Record<string, unknown>[]>, title: string) {
  const wb = XLSX.utils.book_new();
  for (const [n, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), n.slice(0, 31));
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  await shareFile(saveFile(fileName, new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })), mime), mime, title);
}

/** One sheet laid out row by row (title rows, sections...), with sensible column widths. */
export async function shareSheetRows(fileName: string, sheetName: string, rows: unknown[][], title: string, widths: number[] = []) {
  const wb = XLSX.utils.book_new(), ws = XLSX.utils.aoa_to_sheet(rows);
  if (widths.length) ws['!cols'] = widths.map((wch) => ({ wch }));
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  await shareFile(saveFile(fileName, new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' })), mime), mime, title);
}

export async function writeBackup(json: string) {
  return saveFile(`desk-backup-${new Date().toISOString().slice(0, 10)}.json`, json, 'application/json');
}

export async function pickBackup(): Promise<string | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'application/octet-stream', '*/*'], copyToCacheDirectory: true });
  if (res.canceled || !res.assets?.[0]) return null;
  return WEB ? (await fetch(res.assets[0].uri)).text() : new File(res.assets[0].uri).text();
}

export { fmtDate };

// ---- WhatsApp group files for Collections vs bank ----
/** UTF-8 bytes to text (no TextDecoder needed on the phone). */
function utf8(b: ArrayLike<number>): string {
  let s = '';
  for (let i = 0; i < b.length;) {
    const c = b[i++];
    const cp = c < 0x80 ? c : c < 0xe0 ? ((c & 0x1f) << 6) | (b[i++] & 0x3f) : c < 0xf0 ? ((c & 0x0f) << 12) | ((b[i++] & 0x3f) << 6) | (b[i++] & 0x3f)
      : ((c & 0x07) << 18) | ((b[i++] & 0x3f) << 12) | ((b[i++] & 0x3f) << 6) | (b[i++] & 0x3f);
    s += String.fromCodePoint(cp);
  }
  return s;
}
/** WhatsApp "Export chat" file: the .txt, or the .zip it sometimes comes in (the chat's .txt is read from inside). */
export async function pickChat(): Promise<{ name: string; text: string } | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: ['text/plain', 'application/zip', 'application/x-zip-compressed', 'application/octet-stream'], copyToCacheDirectory: true });
  const a = res.assets?.[0];
  if (res.canceled || !a) return null;
  const b64 = await readBase64(a.uri);
  if (b64.startsWith('UEsD')) { // "PK": a zip
    const z = XLSX.CFB.read(b64, { type: 'base64' });
    const i = z.FullPaths.findIndex((p: string) => /\.txt$/i.test(p));
    if (i < 0) throw new Error('No chat .txt inside this zip.');
    return { name: a.name, text: utf8(z.FileIndex[i].content as ArrayLike<number>) };
  }
  const bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { name: a.name, text: utf8(bytes) };
}
/** Screenshots (up to 8) as base64 for the server's reader. */
export async function pickShots(): Promise<{ mime: string; data: string }[] | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: ['image/jpeg', 'image/png', 'image/webp'], multiple: true, copyToCacheDirectory: true });
  if (res.canceled || !res.assets?.length) return null;
  if (res.assets.length > 8) throw new Error('Pick at most 8 screenshots at a time.');
  return Promise.all(res.assets.map(async (a) => {
    const mime = a.mimeType ?? (/\.png$/i.test(a.name) ? 'image/png' : 'image/jpeg');
    if (!/^image\/(jpeg|png|webp)$/.test(mime)) throw new Error(`${a.name}: only JPEG / PNG screenshots.`);
    return { mime, data: await readBase64(a.uri) };
  }));
}
