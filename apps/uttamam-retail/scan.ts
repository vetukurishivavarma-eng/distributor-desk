// Paper bill -> camera scanner (finds the edges, several pages) -> one PDF, like src/scan.ts of Distributor Desk.
import DocumentScanner, { ResponseType } from 'react-native-document-scanner-plugin';
import { b64ToBytes, bytesToB64, jpegsToPdf } from '../../src/logic';

/** null = the scanner was closed. */
export async function scanBill(): Promise<{ pdf: string; bytes: number } | null> {
  let r;
  try { r = await DocumentScanner.scanDocument({ responseType: ResponseType.Base64, croppedImageQuality: 80, maxNumDocuments: 10 }); }
  catch (e: any) { throw new Error(`The scanner did not open. It needs Google Play services on the phone. (${e?.message ?? e})`); }
  const imgs = r?.scannedImages ?? [];
  if (r?.status === 'cancel' || !imgs.length) return null;
  const pdf = jpegsToPdf(imgs.map(b64ToBytes));
  return { pdf: bytesToB64(pdf), bytes: pdf.length };
}
