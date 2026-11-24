// Cloud copy of everything on the phone (Postgres via our small server) + bill reading.
// The login lives in its own table, outside the backup, so restoring never logs you out.
import { db, exportAll, restoreAll, setRole, subscribe } from './db';

db.execSync('CREATE TABLE IF NOT EXISTS cloud(k TEXT PRIMARY KEY, v TEXT NOT NULL)');
const get = (k: string) => db.getFirstSync<{ v: string }>('SELECT v FROM cloud WHERE k = ?', k)?.v ?? '';
const put = (k: string, v: string) => db.runSync('INSERT OR REPLACE INTO cloud(k, v) VALUES (?, ?)', k, v);

export const SERVER_URL = 'https://distributor-desk-cloud.onrender.com';
export type Role = 'admin' | 'ops' | 'delivery';
export type User = { id: number; username: string; name: string; role: Role };
export type AppUser = User & { active: boolean };

// The login session lives on the phone only (token + who). Logging out or a 401 clears it.
export const session = (): { token: string; user: User } | null => {
  const token = get('token'), user = get('user');
  try { return token && user ? { token, user: JSON.parse(user) } : null; } catch { return null; }
};
export const cloudConfig = () => ({ url: SERVER_URL, lastAt: Number(get('last_at')) || 0, lastErr: get('last_err') });
const listeners = new Set<() => void>();
export const onSession = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
const setSession = (s: { token: string; user: User } | null) => {
  put('token', s?.token ?? ''); put('user', s ? JSON.stringify(s.user) : ''); setRole(s?.user.role ?? null);
  listeners.forEach((f) => f());
};
setRole(session()?.user.role ?? null);
// Old versions kept a server address and access key here; they are not used any more.
db.runSync("DELETE FROM cloud WHERE k IN ('url', 'key')");

async function call<T>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
  const tok = session()?.token;
  if (auth && !tok) throw new Error('Please log in first.');
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 120_000); // free server sleeps; first call can take ~50 s, a bill read ~30 s
  try {
    const res = await fetch(SERVER_URL + path, {
      method, signal: ac.signal,
      headers: { 'content-type': 'application/json', ...(auth && tok ? { authorization: `Bearer ${tok}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const j = await res.json().catch(() => ({}));
    if (res.status === 401 && auth) setSession(null); // expired, or the admin switched this user off
    if (!res.ok) throw new Error(j.error ?? `Server error ${res.status}`);
    return j as T;
  } catch (e: any) {
    throw new Error(e.name === 'AbortError' ? 'The server did not answer. Check internet and try again.' : e.message ?? String(e));
  } finally { clearTimeout(t); }
}

// ---- accounts ----
export const needsSetup = async () => (await call<{ needsSetup: boolean }>('GET', '/auth/status', undefined, false)).needsSetup;
export async function signIn(setup: boolean, username: string, password: string, name?: string) {
  const r = await call<{ token: string; user: User }>('POST', setup ? '/auth/setup' : '/auth/login', { username, password, name }, false);
  setSession(r);
}
export async function signOut() { try { await call('POST', '/auth/logout'); } catch { /* offline: still log out here */ } setSession(null); }
export const users = () => call<AppUser[]>('GET', '/users');
export const addUser = (u: { username: string; password: string; name: string; role: Role }) => call<AppUser>('POST', '/users', u);
export const updateUser = (id: number, u: Partial<{ role: Role; active: boolean; password: string; name: string }>) => call<AppUser>('PATCH', `/users/${id}`, u);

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
  if (session()?.user.role !== 'admin') return; // until shared sync arrives only the admin phone backs up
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
