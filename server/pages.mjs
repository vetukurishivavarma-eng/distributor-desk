// Scanned bill PDF -> upright JPEG pages for image models. Adapted from Order Desk's OCR (amul-distribution-app).
// Scans often arrive sideways: free models then misread most lines (tested: 15/15 upright vs 4/15 sideways),
// so the orientation is picked by which rotation Tesseract reads with the best confidence.
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const MAX_PAGES = 4;
const SCALE = 2.2; // ~1850 px wide: small table digits stay readable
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

/** @returns {Promise<{ pages: string[], angle: number }>} base64 JPEGs, upright */
export async function uprightPages(pdfBytes) {
  const { getDocumentProxy, renderPageAsImage } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(pdfBytes));
  const n = Math.min(pdf.numPages, MAX_PAGES);
  // ponytail: angle picked on page 1 and used for every page (a scanner app rotates a whole batch the same way).
  const small = await renderPageAsImage(new Uint8Array(pdfBytes), 1, { canvasImport, scale: 1 });
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng', 1, { langPath: langPath(), cachePath: path.join(os.tmpdir(), 'tessdata') });
  let angle = 0;
  try {
    let best = -1;
    for (const a of [0, 90, 270, 180]) {
      const r = await worker.recognize(await rotated(small, a));
      if (r.data.confidence > best) { best = r.data.confidence; angle = a; }
      if (a === 0 && r.data.confidence >= GOOD_CONFIDENCE) break;
    }
  } finally { await worker.terminate(); }
  const pages = [];
  for (let i = 1; i <= n; i++) {
    const png = await renderPageAsImage(new Uint8Array(pdfBytes), i, { canvasImport, scale: SCALE });
    pages.push((await rotated(png, angle, 'image/jpeg')).toString('base64'));
  }
  return { pages, angle };
}
