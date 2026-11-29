// Website: no ML Kit. Take photos with the phone/laptop camera (or pick photos), shrink them to JPEG in a canvas,
// and pack them into one PDF, the same as the app's scanner.
import { jpegsToPdf, b64ToBytes, bytesToB64 } from './logic';

const MAX = 2400; // longest side in pixels: plenty for reading a bill, keeps the upload small

function pickPhotos(): Promise<File[]> {
  return new Promise((ok) => {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*'; inp.multiple = true;
    inp.setAttribute('capture', 'environment'); // phones open the back camera
    inp.onchange = () => ok(Array.from(inp.files ?? []));
    inp.addEventListener('cancel', () => ok([]));
    inp.click();
  });
}

async function toJpeg(f: File): Promise<Uint8Array> {
  const img = await createImageBitmap(f);
  const k = Math.min(1, MAX / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  const g = c.getContext('2d')!;
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  return b64ToBytes(c.toDataURL('image/jpeg', 0.8).split(',')[1]);
}

export async function scanBill(): Promise<{ name: string; pdf: string; pages: number; bytes: number } | null> {
  const files = (await pickPhotos()).slice(0, 10);
  if (!files.length) return null;
  const pdf = jpegsToPdf(await Promise.all(files.map(toJpeg)));
  const d = new Date(), p = (n: number) => String(n).padStart(2, '0');
  return { name: `Photos ${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()} ${p(d.getHours())}${p(d.getMinutes())}.pdf`, pdf: bytesToB64(pdf), pages: files.length, bytes: pdf.length };
}
