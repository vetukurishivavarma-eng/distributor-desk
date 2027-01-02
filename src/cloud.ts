import { Platform } from 'react-native';
// Server connection: login session, users, supplier-bill reading. (Shared data sync itself is in sync.ts.)
// The login lives in its own table, outside the backup, so restoring never logs you out.
import { db, deviceNo, setDevice, setEditor, setRole } from './db';

db.execSync('CREATE TABLE IF NOT EXISTS cloud(k TEXT PRIMARY KEY, v TEXT NOT NULL)');
const get = (k: string) => db.getFirstSync<{ v: string }>('SELECT v FROM cloud WHERE k = ?', k)?.v ?? '';
const put = (k: string, v: string) => db.runSync('INSERT OR REPLACE INTO cloud(k, v) VALUES (?, ?)', k, v);

// The website is served by the server itself (/web): talk to whichever server the page came from.
export const SERVER_URL = Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : 'https://distributor-desk-2maq.onrender.com';
export type Role = 'admin' | 'ops' | 'delivery' | 'stock' | 'partner' | 'checker' | 'retail';
export type User = { id: number; username: string; name: string; role: Role; can_bills?: boolean; can_receive_bills?: boolean };
export type AppUser = User & { active: boolean };

// The login session lives on the phone only (token + who). Logging out or a 401 clears it.
export const session = (): { token: string; user: User } | null => {
  const token = get('token'), user = get('user');
  try { return token && user ? { token, user: JSON.parse(user) } : null; } catch { return null; }
};
const listeners = new Set<() => void>();
export const onSession = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
const setSession = (s: { token: string; user: User } | null) => {
  put('token', s?.token ?? ''); put('user', s ? JSON.stringify(s.user) : ''); setRole(s?.user.role ?? null, s?.user.id ?? 0, !!s?.user.can_receive_bills); setEditor(s?.user.name || (s?.user as any)?.username || '');
  listeners.forEach((f) => f());
};
setRole(session()?.user.role ?? null, session()?.user.id ?? 0, !!session()?.user.can_receive_bills); setEditor(session()?.user.name || (session()?.user as any)?.username || '');
// Old versions kept a server address and access key here; they are not used any more.
db.runSync("DELETE FROM cloud WHERE k IN ('url', 'key')");

export async function call<T>(method: string, path: string, body?: unknown, auth = true): Promise<T> {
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
    if (res.status === 401 && auth && session()?.token === tok) endSession(); // expired, or the admin switched this user off
    if (!res.ok) throw new Error(j.error ?? `Server error ${res.status}`);
    return j as T;
  } catch (e: any) {
    throw new Error(e.name === 'AbortError' ? 'The server did not answer. Check internet and try again.' : e.message ?? String(e));
  } finally { clearTimeout(t); }
}

// ---- accounts ----
/** May upload GCMMF bills: ops / admin, or a login the admin switched on for it (e.g. a van driver: upload only, no "Add to stock"). */
export const canUploadBills = () => { const u = session()?.user; return !!u && (u.role === 'admin' || u.role === 'ops' || !!u.can_bills || (u.role === 'stock' && !!u.can_receive_bills)); };
/** The login's details again from the server (an admin may have changed what it can do since it logged in). */
export async function refreshMe() {
  const s = session();
  if (!s) return;
  const u = await call<User>('GET', '/auth/me');
  if (session()?.token !== s.token) return; // another login was opened meanwhile
  if (u && (u.role !== s.user.role || !!u.can_bills !== !!s.user.can_bills || !!u.can_receive_bills !== !!s.user.can_receive_bills || u.name !== s.user.name)) setSession({ token: s.token, user: { ...s.user, ...u } });
}
export const needsSetup = async () => (await call<{ needsSetup: boolean }>('GET', '/auth/status', undefined, false)).needsSetup;
export async function signIn(setup: boolean, username: string, password: string, name?: string) {
  put('own', '');
  const r = await call<{ token: string; user: User }>('POST', setup ? '/auth/setup' : '/auth/login', { username, password, name }, false);
  setSession(r);
  // Every phone install has a device number: row ids it creates are device * 1e9 + counter, so two phones never clash.
  if (!deviceNo()) {
    try { setDevice((await call<{ n: number }>('POST', '/sync/device')).n); }
    catch (e) { setSession(null); throw new Error('Logged in, but this phone could not be registered with the server. ' + (e as Error).message); }
  }
}
export async function signOut() { try { await call('POST', '/auth/logout'); } catch { /* offline: still log out here */ } endSession(); }
// ---- another person's login opened from one's own (1.46.52): the own login waits here and comes back when the opened one ends ----
/** The own login while another one is open, else null. */
export const ownLogin = (): { token: string; user: User } | null => { try { return JSON.parse(get('own') || 'null'); } catch { return null; } };
function endSession() { const own = ownLogin(); put('own', ''); setSession(own); }
export type Openable = { id: number; username: string; name: string; role: Role };
export const openable = () => call<Openable[]>('GET', '/auth/open');
/** Only through sync.openLogin, which sends everything typed here first. */
export async function openLoginNow(id: number) {
  const own = session(); if (!own || ownLogin()) throw new Error('Go back to your own login first.');
  const r = await call<{ token: string; user: User }>('POST', '/auth/open', { id });
  put('own', JSON.stringify(own)); setSession(r);
}
export const users = () => call<AppUser[]>('GET', '/users');
/** Admin: delete all shared business data on every phone (server backs up first; logins + business details stay). */
export const clearAll = () => call<{ cleared: number; bills: number; undo: number }>('POST', '/admin/clear');
export const addUser = (u: { username: string; password: string; name: string; role: Role; can_bills?: boolean; can_receive_bills?: boolean }) => call<AppUser>('POST', '/users', u);
export const updateUser = (id: number, u: Partial<{ role: Role; active: boolean; password: string; name: string; can_bills: boolean; can_receive_bills: boolean }>) => call<AppUser>('PATCH', `/users/${id}`, u);
/** Admin: remove a login for good. Everything that person entered stays, with their name. */
export const deleteUser = (id: number) => call<{ ok: true }>('DELETE', `/users/${id}`);

// ---- bills ----
export type BillItem = { code: string; name: string; hsn?: string; batch?: string; mrp?: number; units_per_case: number; qty: number;
  qty_unit?: string; rate: number; amount: number; tax?: number; line_total?: number };
export type Invoice = { supplier: string; bill_no: string; bill_date: string; po_no?: string; items: BillItem[];
  items_sum: number; tax_sum: number; total: number; crates_in_invoice?: number; crate_closing?: number; other?: boolean };
export type Bill = { id: number; at: string; file_name: string; status: 'reading' | 'done' | 'failed'; error: string | null; other?: boolean;
  summary: { invoices: Invoice[]; total: number; summary: string; warnings: string[]; engine?: string; auto?: Record<string, string> } | null }; // auto: put into stock by the server: '' = done, else why not
export const bills = () => call<Bill[]>('GET', '/bills');
/** Bank screenshots from the WhatsApp group -> the AI's TXN lines (logic.parseBankAi). */
/** A bank statement or GCMMF ledger as PDF or photos -> its table, only when the balances prove it. */
export const readStatementFile = (x: { pdf?: string; imgs?: { mime: string; data: string }[]; password?: string }) => call<{ grid: unknown[][]; printed: string; scan: boolean }>('POST', '/bills/statement', x);
export const readBankShots = (imgs: { mime: string; data: string }[]) => call<{ text: string }>('POST', '/bills/bank', { imgs });
/** Bank of India alert emails the server read (not handled yet). check = look in the mailbox now. */
export type BankMail = { id: string; at: number; sender: string; subject: string; body: string };
export const bankMails = (check = false) => call<{ configured: boolean; error: string; mails: BankMail[] }>('GET', '/bank/mail' + (check ? '?check=1' : ''));
export const markBankMails = (ids: string[], status: 'done' | 'ignored') => call<{ updated: number }>('POST', '/bank/mail/done', { ids, status });
export const uploadBill = (name: string, pdf: string, other = false) => call<Bill>('POST', '/bills', { name, pdf, other });
export const retryBill = (id: number) => call('POST', `/bills/${id}/retry`);
/** Read just the crate figures of a stored bill again (bills read before 1.18.0 have none); they are kept in its summary. */
export const billCrates = (id: number) => call<{ invoices: { bill_no: string; crates_in_invoice: number | null; crate_closing: number | null }[] }>('POST', `/bills/${id}/crates`);
export const deleteBill = (id: number) => call('DELETE', `/bills/${id}`);
/** The original bill as uploaded / scanned (a PDF, base64). */
export const billFile = (id: number) => call<{ name: string; pdf: string }>('GET', `/bills/${id}/file`);

// ---- delivery logins for assigning orders (ops/admin); cached so Dispatch works offline ----
export type Rider = { id: number; name: string };
export const cachedRiders = (): Rider[] => { try { return JSON.parse(get('riders') || '[]'); } catch { return []; } };
export async function riders(): Promise<Rider[]> {
  const r = await call<Rider[]>('GET', '/users/delivery');
  put('riders', JSON.stringify(r));
  return r;
}

/** Everyone who can take a new order to a shop: riders, ops, admin (kept for offline; before the first answer: the riders known). */
export type Deliverer = Rider & { role: string };
export const cachedDeliverers = (): Deliverer[] => { try { const l = JSON.parse(get('deliverers') || '[]'); if (l.length) return l; } catch { /* old copy */ } return cachedRiders().map((r) => ({ ...r, role: 'delivery' })); };
export async function deliverers(): Promise<Deliverer[]> {
  const r = await call<Deliverer[]>('GET', '/users/deliverers');
  put('deliverers', JSON.stringify(r));
  return r;
}

// ---- live GPS of delivery logins (ops/admin) ----
/** Delivery and stock point logins (for who has which route / who runs the stock point). */
// admin chatbot (Ask): answered on the server from the live database (the server looks the data up and calls the free model)
export type AskStep = { tool: string; args: string; rows?: number; error?: string };
export const aiAsk = (question: string, history: { q: string; a: string }[]) =>
  call<{ answer: string; steps: AskStep[]; model?: string; asOf: number; at: number }>('POST', '/ai/ask', { question, history });
export const staff = () => call<(Rider & { role: string })[]>('GET', '/users/staff');
/** Packets the Uttamam Retail app sent back, not accepted yet. */
export type ShopReturn = { id: string; at: number; by: string; why: string; lines: { pid: string; name: string; qty: number }[] };
export const shopReturns = () => call<ShopReturn[]>('GET', '/shop-returns');
export const acceptShopReturn = (id: string, got: Record<string, number>) => call<{ packets: number; value: number }>('POST', '/shop-returns', { id, got });
export const cashRecipients = () => call<string[]>('GET', '/cash/recipients');
export type RiderSpot = { user_id: number; name: string; at: number; lat: number; lng: number; acc: number | null; today: number };
export const riderSpots = () => call<RiderSpot[]>('GET', '/track/latest');
/** Today's GPS trail of every delivery login: points are [at, lat, lng, accuracy m]. `from` = start of the day on this phone. */
export type RiderTrail = { user_id: number; name: string; points: [number, number, number, number | null][] };
export const riderTrails = (from: number) => call<RiderTrail[]>('GET', `/track/today?from=${from}`);
/** Fastest road order of the stops after points[0] (the start). `order` indexes the stops; `line` is the road to draw. */
export type Trip = { order: number[]; legs: { km: number; min: number }[]; km: number; min: number; line: [number, number][] };
export const roadTrip = (points: [number, number][]) => call<Trip>('POST', '/route/trip', { points });
