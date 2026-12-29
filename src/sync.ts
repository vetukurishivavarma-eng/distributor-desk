// Wires the sync engine to this phone. LIVE (1.36.0, client: "data should be from the live server, not a phone's copy synced later"):
// - a change made here is sent at once (0.3 s after the last tap of a burst);
// - while the app is on screen it keeps one "wait" request open to the server (/sync/wait); the moment anyone saves, the server answers
//   and this phone pulls, so every login sees everyone's entries within about a second;
// - a full round every minute as a safety net; nothing runs in the background (a delivery phone's location service keeps the app alive).
// When it cannot reach the server, or entries are waiting to go up, liveState() says so and the app shows a warning bar (LiveBar).
import { AppState } from 'react-native';
import { notifyChanged, subscribe, syncSql } from './db';
import { getState, setState, syncOnce, Transport } from './syncengine';
import { call, onSession, openLoginNow, session, refreshMe, signOut } from './cloud';
import { SCHEMA_VERSION } from './schema';

const transport: Transport = {
  push: (changes) => call('POST', '/sync/push', { changes }),
  pull: (since) => call('GET', `/sync/pull?since=${since}&limit=500&v=${SCHEMA_VERSION}`),
};

let running: Promise<void> | null = null;
let listeners = new Set<() => void>();
export const onSyncStatus = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const syncStatus = () => ({ lastAt: Number(getState(syncSql, 'last_at')) || 0, lastErr: getState(syncSql, 'last_err') ?? '', busy: !!running });
let online = true, liveSince = 0;
const unsent = () => syncSql.first<{ n: number; t: number | null }>('SELECT COUNT(*) n, MIN(ts) t FROM outbox') ?? { n: 0, t: null };
/** For the warning bar: is this phone connected to the live server, and is anything typed here not on the server yet? */
export function liveState() {
  const u = unsent(), st = syncStatus();
  return { online, unsent: u.n, oldestUnsent: u.t ?? 0, lastAt: st.lastAt, busy: st.busy, since: liveSince };
}
const setOnline = (v: boolean) => { if (v !== online) { online = v; liveSince = Date.now(); ping(); } };
const ping = () => listeners.forEach((f) => f());

/** One push + pull round. Safe to call any time; calls made during a round share it. */
export function syncNow(): Promise<void> {
  if (running) return running;
  if (!session()) return Promise.resolve();
  running = (async () => {
    try {
      const r = await syncOnce(syncSql, transport);
      setState(syncSql, 'last_at', String(Date.now())); setState(syncSql, 'last_err', ''); setOnline(true);
      if (r.pulled > 0) notifyChanged();
      refreshMe().catch(() => { /* next round */ }); // what this login may do (admin switches)
    } catch (e: any) { setState(syncSql, 'last_err', e?.message ?? String(e)); setOnline(false); throw e; }
    finally { running = null; ping(); }
  })();
  ping();
  return running;
}

/** Start live syncing; returns a stop function. Call again after a new login. */
export function startSync() {
  let t: ReturnType<typeof setTimeout> | undefined, stopped = false;
  const go = () => { syncNow().catch(() => { /* offline or server asleep: retried; the warning bar and More show it */ }); };
  go();
  const every = setInterval(() => { if (AppState.currentState === 'active') go(); }, 60_000); // safety net
  const sub = AppState.addEventListener('change', (st) => { if (st === 'active') go(); });
  // a change made here goes up straight away (a burst of taps is sent together)
  const unsub = subscribe(() => { if (!unsent().n) return; clearTimeout(t); t = setTimeout(() => { if (running) running.finally(go); else go(); }, 300); });
  // live: wait for anyone's change, then pull it
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  (async () => {
    let fails = 0;
    while (!stopped) {
      if (AppState.currentState !== 'active' || !session()) { await sleep(1500); continue; }
      try {
        const cur = Number(getState(syncSql, 'cursor') ?? 0);
        const r = await call<{ seq: number }>('GET', `/sync/wait?since=${cur}`);
        fails = 0; setOnline(true);
        if (!stopped && r.seq > Number(getState(syncSql, 'cursor') ?? 0)) await (running ?? syncNow()).catch(() => {});
      } catch {
        fails++; if (fails >= 2) setOnline(false);
        await sleep(Math.min(15_000, 2_000 * fails));
      }
    }
  })();
  return () => { stopped = true; clearInterval(every); sub.remove(); unsub(); clearTimeout(t); };
}

/** Everything typed under this login must reach the server before the login changes: the server names each entry after the login that sends it. */
async function sendAll() {
  for (let i = 0; i < 3; i++) { if (running) await running.catch(() => {}); await syncNow(); if (!unsent().n) return; }
  throw new Error('Some entries are still going to the server. Wait a moment and try again.');
}
export async function openLogin(id: number) { await sendAll(); await openLoginNow(id); }
export async function backToOwn() { await sendAll(); await signOut(); }
