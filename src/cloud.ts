// Cloud copy of everything on the phone (Postgres via our small server) + bill reading.
// Config lives in its own table, outside the backup, so restoring never wipes the server address/key.
import { db, exportAll, restoreAll, subscribe } from './db';

db.execSync('CREATE TABLE IF NOT EXISTS cloud(k TEXT PRIMARY KEY, v TEXT NOT NULL)');
const get = (k: string) => db.getFirstSync<{ v: string }>('SELECT v FROM cloud WHERE k = ?', k)?.v ?? '';
const put = (k: string, v: string) => db.runSync('INSERT OR REPLACE INTO cloud(k, v) VALUES (?, ?)', k, v);

export const cloudConfig = () => ({ url: get('url'), key: get('key'), lastAt: Number(get('last_at')) || 0, lastErr: get('last_err') });
export function setCloudConfig(url: string, key: string) { put('url', url.trim().replace(/\/+$/, '')); put('key', key.trim()); }

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const { url, key } = cloudConfig();
  if (!url || !key) throw new Error('Set the cloud server address and access key in More first.');
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 120_000); // free server sleeps; first call can take ~50 s, a bill read ~30 s
  try {
    const res = await fetch(url + path, {
      method, signal: ac.signal,
      headers: { 'x-key': key, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error ?? `Server error ${res.status}`);
    return j as T;
  } catch (e: any) {
    throw new Error(e.name === 'AbortError' ? 'The server did not answer. Check internet and try again.' : e.message ?? String(e));
  } finally { clearTimeout(t); }
}

const hasData = () => db.getFirstSync<{ n: number }>('SELECT (SELECT COUNT(*) FROM products) + (SELECT COUNT(*) FROM retailers) n')!.n > 0;

let running: Promise<void> | null = null;
let again = false;
/** Upload the whole database. Never uploads an empty phone (server also keeps 60 older copies). */
export function backupNow(): Promise<void> {
  if (running) { again = true; return running; }
  running = (async () => {
    try {
      if (!hasData()) return;
      await call('PUT', '/backup', JSON.parse(exportAll()));
      put('last_at', String(Date.now())); put('last_err', '');
    } catch (e: any) { put('last_err', e.message); throw e; }
    finally { running = null; if (again) { again = false; backupNow().catch(() => {}); } }
  })();
  return running;
}

export async function restoreFromCloud() {
  const r = await call<{ at: string; data: unknown }>('GET', '/backup');
  restoreAll(JSON.stringify(r.data));
  return r.at;
}

// Auto backup 15 s after the last change, whenever the cloud is set up. Failures are kept for the More screen.
let timer: ReturnType<typeof setTimeout> | undefined;
subscribe(() => {
  if (!get('url') || !get('key')) return;
  clearTimeout(timer);
  timer = setTimeout(() => backupNow().catch(() => {}), 15_000);
});

// ---- bills ----
export type BillItem = { code: string; name: string; hsn?: string; batch?: string; mrp?: number; units_per_case: number; qty: number;
  qty_unit?: string; rate: number; amount: number; tax?: number; line_total?: number };
export type Invoice = { supplier: string; bill_no: string; bill_date: string; po_no?: string; items: BillItem[];
  items_sum: number; tax_sum: number; total: number };
export type Bill = { id: number; at: string; file_name: string; status: 'reading' | 'done' | 'failed'; error: string | null;
  summary: { invoices: Invoice[]; total: number; summary: string; warnings: string[]; engine?: string } | null };
export const bills = () => call<Bill[]>('GET', '/bills');
export const uploadBill = (name: string, pdf: string) => call<Bill>('POST', '/bills', { name, pdf });
export const retryBill = (id: number) => call('POST', `/bills/${id}/retry`);
export const deleteBill = (id: number) => call('DELETE', `/bills/${id}`);
