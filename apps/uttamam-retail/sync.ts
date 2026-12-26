// The phone's copy of the shop, and talking to the server. A new entry is saved on the phone first and sent as soon as there is internet.
import { Platform } from 'react-native';
import { after, initialRetail, trim, type DeskBill, type Op, type Retail } from './retail';
import { read, write } from './storage';

const SERVER = Platform.OS === 'web' ? window.location.origin : 'https://distributor-desk-2maq.onrender.com';
type User = { name: string; role: string };
type Saved = { token: string; user: User | null; seq: number; base: Retail; pending: Op[]; bills: DeskBill[]; billsFrom: number; shop: string; at: number };
type Answer = { ops: Op[]; seq: number; more: boolean; rejected: { id: string; why: string }[]; shop: { name: string } | null; billsFrom: number; bills: DeskBill[]; user: User };
export type View = { user: User | null; loggedIn: boolean; state: Retail; pending: Set<string>; bills: DeskBill[]; billsFrom: number; shop: string; at: number; online: boolean | null; problem: string };

const fresh = (): Saved => ({ token: '', user: null, seq: 0, base: initialRetail(), pending: [], bills: [], billsFrom: 0, shop: '', at: 0 });
const load = (): Saved => { const raw = read(); return raw ? { ...fresh(), ...JSON.parse(raw) } : fresh(); }; // unreadable: the app stops here rather than start empty over it
let me = load(), online: boolean | null = null, problem = '';
const make = (): View => ({ user: me.user, loggedIn: !!me.token, state: after(me.base, me.pending), pending: new Set(me.pending.map((o) => o.id)), bills: me.bills, billsFrom: me.billsFrom, shop: me.shop, at: me.at, online, problem });
let view = make();
const listeners = new Set<() => void>();
export const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const current = () => view;
const show = () => { view = make(); listeners.forEach((f) => f()); };
/** Saved on the phone first; if that fails nothing changes and the person is told. */
const keep = (next: Saved) => { write(JSON.stringify(next)); me = next; show(); };

async function post<T>(path: string, body: unknown, token = ''): Promise<T> {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), 90_000); // the server may be asleep: up to a minute
  try {
    const r = await fetch(SERVER + path, { method: 'POST', signal: ac.signal, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error ?? `Server error ${r.status}`), { status: r.status });
    return j as T;
  } finally { clearTimeout(t); }
}

export async function signIn(username: string, password: string) {
  let r: { token: string; user: User };
  try { r = await post('/auth/login', { username, password, app: 'uttamam-retail' }); }
  catch (e: any) { throw new Error(e.status ? e.message : 'No answer from the server. Check the internet and try again.'); }
  problem = ''; keep({ ...me, token: r.token, user: { name: r.user.name, role: r.user.role } });
  void sync();
}
export function signOut() {
  if (me.pending.length) throw new Error(`${me.pending.length} entries are not sent yet. Connect to the internet first, then log out.`);
  const token = me.token;
  keep(fresh()); void post('/auth/logout', {}, token).catch(() => {});
}
export function add(op: Op) { keep({ ...me, pending: [...me.pending, op] }); void sync(); }
export const clearProblem = () => { problem = ''; show(); };

let running: Promise<void> | null = null, again = false;
/** Send what is waiting and fetch what is new. One at a time; asked meanwhile = once more afterwards. */
export function sync(): Promise<void> {
  if (running) { again = true; return running; }
  running = (async () => {
    for (let more = true; (more || again) && me.token;) {
      again = false;
      const token = me.token, sent = me.pending.slice(0, 200);
      const r = await post<Answer>('/retail-api/sync', { since: me.seq, ops: sent }, token);
      if (me.token !== token) return; // logged out meanwhile
      const gone = new Set([...r.ops.map((o) => o.id), ...r.rejected.map((x) => x.id)]), pending = me.pending.filter((o) => !gone.has(o.id));
      if (r.rejected.length) problem = r.rejected.map((x) => x.why).join(' ');
      online = true;
      more = r.more || (pending.length > 0 && pending.length < me.pending.length);
      const base = r.ops.length ? trim(after(me.base, r.ops)) : me.base;
      keep({ ...me, base, seq: r.seq, pending, bills: r.bills, billsFrom: r.billsFrom, shop: r.shop?.name ?? '', user: r.user, at: Date.now() });
    }
  })().catch((e: any) => {
    online = !!e.status;
    if (e.status === 401 || e.status === 403) { problem = 'Please log in again. Nothing is lost.'; me = { ...me, token: '' }; write(JSON.stringify(me)); }
    else if (e.status) problem = e.message;
    show();
  }).finally(() => { running = null; });
  return running;
}
