// Scanned bill PDF -> text without AI (text layer or OCR), and upright JPEG pages for the AI fallback.
// Scans often arrive sideways: the angle is picked by which rotation Tesseract reads with the best confidence
// (adapted from Order Desk's OCR). Table grid lines wreck OCR of GCMMF bills, so they are erased before reading.
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const MAX_PAGES = 4;
const AI_SCALE = 2.2; // ~1850 px wide, enough for vision models
const OCR_UPSCALE = +(process.env.OCR_UPSCALE || 1.6); // AI_SCALE render smoothed up x1.6: reads far better than a sharp 3.5x render (tested)
const GOOD_CONFIDENCE = 60;
const langPath = () => path.join(path.dirname(createRequire(import.meta.url).resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int');
const canvasImport = () => import('@napi-rs/canvas');

async function rotated(png, degrees, type = 'image/png') {
  const { createCanvas, loadImage } = await canvasImport();
  const img = await loadImage(Buffer.from(png));
  const side = degrees === 90 || degrees === 270;
  const c = createCanvas(side ? img.height : img.width, side ? img.width : img.height);
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((degrees * Math.PI) / 180);
  ctx.drawImage(img, -img.width / 2, -img.height / 2);
  return type === 'image/jpeg' ? c.toBuffer('image/jpeg', 85) : c.toBuffer('image/png');
}

/** Ink = darker than the local 41 px mean by 15; then erase horizontal runs >= 80 px and vertical runs >= 60 px (grid lines). */
export function cleanGrid(gray, w, h, win = 41, C = 15, hRun = 80, vRun = 60) {
  const W1 = w + 1, sum = new Float64Array(W1 * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) { row += gray[y * w + x]; sum[(y + 1) * W1 + x + 1] = sum[y * W1 + x + 1] + row; }
  }
  const r = win >> 1, ink = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const mean = (sum[y1 * W1 + x1] - sum[y0 * W1 + x1] - sum[y1 * W1 + x0] + sum[y0 * W1 + x0]) / ((y1 - y0) * (x1 - x0));
      ink[y * w + x] = gray[y * w + x] <= mean - C ? 1 : 0;
    }
  }
  const line = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w;) {
    if (!ink[y * w + x]) { x++; continue; }
    let e = x; while (e < w && ink[y * w + e]) e++;
    if (e - x >= hRun) line.fill(1, y * w + x, y * w + e);
    x = e;
  }
  for (let x = 0; x < w; x++) for (let y = 0; y < h;) {
    if (!ink[y * w + x]) { y++; continue; }
    let e = y; while (e < h && ink[e * w + x]) e++;
    if (e - y >= vRun) for (let k = y; k < e; k++) line[k * w + x] = 1;
    y = e;
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < out.length; i++) out[i] = ink[i] && !line[i] ? 0 : 255;
  return out;
}

async function cleanedPng(png, up = OCR_UPSCALE) {
  const { createCanvas, loadImage } = await canvasImport();
  const src = await loadImage(Buffer.from(png));
  const img = { width: Math.round(src.width * up), height: Math.round(src.height * up) };
  const c = createCanvas(img.width, img.height), ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, img.width, img.height);
  const d = ctx.getImageData(0, 0, img.width, img.height);
  const gray = new Uint8Array(img.width * img.height);
  for (let i = 0; i < gray.length; i++) gray[i] = (d.data[i * 4] * 299 + d.data[i * 4 + 1] * 587 + d.data[i * 4 + 2] * 114) / 1000;
  const out = cleanGrid(gray, img.width, img.height);
  for (let i = 0; i < out.length; i++) { d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = out[i]; d.data[i * 4 + 3] = 255; }
  ctx.putImageData(d, 0, 0);
  return c.toBuffer('image/png');
}

/** Text layer of a digital PDF ('' for a scan). Free and instant. */
export async function pdfText(pdfBytes) {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const { text } = await extractText(await getDocumentProxy(new Uint8Array(pdfBytes)), { mergePages: true });
  return text ?? '';
}

/** Scan -> { text, angle }: pick orientation, erase the table grid, OCR every page. */
export async function ocrPdf(pdfBytes) {
  const { getDocumentProxy, renderPageAsImage } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(pdfBytes));
  const n = Math.min(pdf.numPages, MAX_PAGES);
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng', 1, { langPath: langPath(), cachePath: path.join(os.tmpdir(), 'tessdata') });
  try {
    // ponytail: angle picked on page 1 and used for every page (a scanner app rotates a whole batch the same way).
    const small = await renderPageAsImage(new Uint8Array(pdfBytes), 1, { canvasImport, scale: 1 });
    let angle = 0, best = -1;
    for (const a of [0, 90, 270, 180]) {
      const r = await worker.recognize(await rotated(small, a));
      if (r.data.confidence > best) { best = r.data.confidence; angle = a; }
      if (a === 0 && r.data.confidence >= GOOD_CONFIDENCE) break;
    }
    await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
    let text = '';
    for (let i = 1; i <= n; i++) {
      const png = await renderPageAsImage(new Uint8Array(pdfBytes), i, { canvasImport, scale: AI_SCALE });
      text += (await worker.recognize(await cleanedPng(await rotated(png, angle)))).data.text + '\n';
    }
    return { text, angle };
  } finally { await worker.terminate(); }
}

/** Upright base64 JPEG pages for vision models (only needed when code could not prove the bill). */
export async function uprightPages(pdfBytes, angle) {
  const { getDocumentProxy, renderPageAsImage } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(pdfBytes));
  const pages = [];
  for (let i = 1; i <= Math.min(pdf.numPages, MAX_PAGES); i++) {
    const png = await renderPageAsImage(new Uint8Array(pdfBytes), i, { canvasImport, scale: AI_SCALE });
    pages.push((await rotated(png, angle, 'image/jpeg')).toString('base64'));
  }
  return pages;
}

/** Pages rendered once for vision models; at(angle) gives upright-candidate JPEGs (base64). Orientation is not guessed:
 * the caller tries 0 / 270 / 90 in parallel and keeps the answer that proves out (a stripe heuristic was tried and failed). */
export async function pagesForAi(pdfBytes) {
  const { getDocumentProxy, renderPageAsImage } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(pdfBytes));
  const pngs = [];
  for (let i = 1; i <= Math.min(pdf.numPages, MAX_PAGES); i++) pngs.push(await renderPageAsImage(new Uint8Array(pdfBytes), i, { canvasImport, scale: AI_SCALE }));
  const cache = new Map();
  const at = (a) => { if (!cache.has(a)) cache.set(a, Promise.all(pngs.map(async (p) => (await rotated(p, a, 'image/jpeg')).toString('base64')))); return cache.get(a); };
  return { at };
}
