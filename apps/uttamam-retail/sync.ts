// The phone's copy of the shop, and talking to the server. A new entry is saved on the phone first and sent as soon as there is internet.
import { Platform } from 'react-native';
import { pname } from '../../src/logic';
import { after, initialRetail, trim, withList, type DeskBill, type Item, type Op, type ReadBill, type Retail } from './retail';
import { read, write } from './storage';

const SERVER = Platform.OS === 'web' ? window.location.origin : 'https://distributor-desk-2maq.onrender.com';
type User = { name: string; role: string };
type Saved = { token: string; user: User | null; seq: number; base: Retail; pending: Op[]; list: Item[]; listV: string; at: number; desk: DeskBill[]; v: number };
type Answer = { ops: Op[]; seq: number; more: boolean; rejected: { id: string; why: string }[]; listV: string; list?: (Item & { unit: string })[]; user: User; fromDesk?: (Omit<DeskBill, 'lines'> & { lines: (DeskBill['lines'][number] & { unit: string })[] })[] };
export type View = { user: User | null; loggedIn: boolean; state: Retail; pending: Set<string>; at: number; online: boolean | null; problem: string; desk: DeskBill[] };

const fresh = (): Saved => ({ token: '', user: null, seq: 0, base: initialRetail(), pending: [], list: [], listV: '', at: 0, desk: [], v: 2 });
const load = (): Saved => { const raw = read(); if (!raw) return fresh(); const old = { ...fresh(), v: 1, ...JSON.parse(raw) } as Saved;
  return old.v === 2 ? old : { ...old, v: 2, seq: 0, base: initialRetail() }; }; // an older app may have passed over entries it did not know: all fetched again; what is not sent stays; // unreadable: the app stops here rather than start empty over it
let me = load(), online: boolean | null = null, problem = '';
const make = (): View => ({ user: me.user, loggedIn: !!me.token, state: withList(after(me.base, me.pending), me.list), pending: new Set(me.pending.map((o) => o.id)), at: me.at, online, problem,
  desk: me.desk.filter((b) => !me.pending.some((o) => o.type === 'receive' && o.bill?.desk === b.id)) });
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
/** Reads a supplier's bill (PDF, base64) on the server: a moment for a Distributor Desk PDF, up to about two minutes for a photo. */
export async function readBill(pdf: string): Promise<ReadBill> {
  try {
    const { id } = await post<{ id: string }>('/retail-api/bill', { pdf }, me.token);
    for (let i = 0; i < 90; i++) {
      await new Promise((r) => setTimeout(r, i < 5 ? 700 : 3000));
      const j = await post<{ done: boolean; bill: ReadBill | null; error: string }>('/retail-api/bill', { id }, me.token);
      if (j.error) throw Object.assign(new Error(j.error), { status: 1 });
      if (j.done && j.bill) return j.bill;
    }
  } catch (e: any) { throw new Error(e.status ? e.message : 'No answer from the server. Reading a bill needs internet.'); }
  throw new Error('Reading took too long. Try again.');
}
export const clearProblem = () => { problem = ''; show(); };

let running: Promise<void> | null = null, again = false;
/** Send what is waiting and fetch what is new. One at a time; asked meanwhile = once more afterwards. */
export function sync(): Promise<void> {
  if (running) { again = true; return running; }
  running = (async () => {
    for (let more = true; (more || again) && me.token;) {
      again = false;
      const token = me.token, sent = me.pending.slice(0, 200);
      const r = await post<Answer>('/retail-api/sync', { since: me.seq, ops: sent, listV: me.listV }, token);
      if (me.token !== token) return; // logged out meanwhile
      const gone = new Set([...r.ops.map((o) => o.id), ...r.rejected.map((x) => x.id)]), pending = me.pending.filter((o) => !gone.has(o.id));
      if (r.rejected.length) problem = r.rejected.map((x) => x.why).join(' ');
      online = true;
      more = r.more || (pending.length > 0 && pending.length < me.pending.length);
      const base = r.ops.length ? trim(after(me.base, r.ops)) : me.base;
      keep({ ...me, base, seq: r.seq, pending, list: r.list?.map(({ unit, ...i }) => ({ ...i, name: pname({ name: i.name, unit }) })) ?? me.list, // the pack is part of the name here
        desk: r.fromDesk?.map((b) => ({ ...b, lines: b.lines.map(({ unit, ...i }) => ({ ...i, name: pname({ name: i.name, unit }) })) })) ?? me.desk,
        listV: r.listV, user: r.user, at: Date.now() });
    }
  })().catch((e: any) => {
    online = !!e.status;
    if (e.status === 401 || e.status === 403) { problem = 'Please log in again. Nothing is lost.'; me = { ...me, token: '' }; write(JSON.stringify(me)); }
    else if (e.status) problem = e.message;
    show();
  }).finally(() => { running = null; });
  return running;
}
