// Wires the sync engine to this phone: runs it after login, when the app comes to the front, every 3 minutes WHILE the app is on screen
// (never in the background: a delivery phone's location service keeps the app alive all day), and a few seconds after any local change.
import { AppState } from 'react-native';
import { notifyChanged, subscribe, syncSql } from './db';
import { getState, setState, syncOnce, Transport } from './syncengine';
import { call, onSession, session, refreshMe } from './cloud';
import { SCHEMA_VERSION } from './schema';

const transport: Transport = {
  push: (changes) => call('POST', '/sync/push', { changes }),
  pull: (since) => call('GET', `/sync/pull?since=${since}&limit=500&v=${SCHEMA_VERSION}`),
};

let running: Promise<void> | null = null;
let listeners = new Set<() => void>();
export const onSyncStatus = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const syncStatus = () => ({ lastAt: Number(getState(syncSql, 'last_at')) || 0, lastErr: getState(syncSql, 'last_err') ?? '', busy: !!running });
const ping = () => listeners.forEach((f) => f());

/** One push + pull round. Safe to call any time; calls made during a round share it. */
export function syncNow(): Promise<void> {
  if (running) return running;
  if (!session()) return Promise.resolve();
  running = (async () => {
    try {
      const r = await syncOnce(syncSql, transport);
      setState(syncSql, 'last_at', String(Date.now())); setState(syncSql, 'last_err', '');
      if (r.pulled > 0) notifyChanged();
      refreshMe().catch(() => { /* next round */ }); // what this login may do (admin switches)
    } catch (e: any) { setState(syncSql, 'last_err', e?.message ?? String(e)); throw e; }
    finally { running = null; ping(); }
  })();
  ping();
  return running;
}

/** Start background syncing; returns a stop function. Call again after a new login. */
export function startSync() {
  let t: ReturnType<typeof setTimeout> | undefined;
  const go = () => { syncNow().catch(() => { /* offline or server asleep: the next round retries; the error shows in More */ }); };
  go();
  const every = setInterval(() => { if (AppState.currentState === 'active') go(); }, 180_000); // battery: not every minute, not in the background
  const sub = AppState.addEventListener('change', (st) => { if (st === 'active') go(); });
  const unsub = subscribe(() => { if (running) return; clearTimeout(t); t = setTimeout(go, 3_000); });
  return () => { clearInterval(every); sub.remove(); unsub(); clearTimeout(t); };
}
