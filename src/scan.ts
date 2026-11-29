// Scan a paper bill with the camera (Google ML Kit document scanner: finds the page edges, crops, straightens,
// several pages in one go), then pack the pages into one PDF so the server reads it like any uploaded PDF bill.
import DocumentScanner, { ResponseType } from 'react-native-document-scanner-plugin';
import { jpegsToPdf, b64ToBytes, bytesToB64 } from './logic';


/** null = the user closed the scanner. */
export async function scanBill(): Promise<{ name: string; pdf: string; pages: number; bytes: number } | null> {
  let r;
  try {
    r = await DocumentScanner.scanDocument({ responseType: ResponseType.Base64, croppedImageQuality: 80, maxNumDocuments: 10 });
  } catch (e: any) {
    throw new Error(`The scanner did not open. It needs Google Play services on the phone. (${e?.message ?? e})`);
  }
  const imgs = r?.scannedImages ?? [];
  if (r?.status === 'cancel' || !imgs.length) return null;
  const pdf = jpegsToPdf(imgs.map(b64ToBytes));
  const d = new Date(), p = (n: number) => String(n).padStart(2, '0');
  const name = `Scan ${p(d.getDate())}-${p(d.getMonth() + 1)}-${d.getFullYear()} ${p(d.getHours())}${p(d.getMinutes())}.pdf`;
  return { name, pdf: bytesToB64(pdf), pages: imgs.length, bytes: pdf.length };
}
