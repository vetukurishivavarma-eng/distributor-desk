// Website: SQLite (sql.js, WebAssembly) running in the page with the same synchronous calls the app uses on the phone
// (execSync / runSync / getAllSync / getFirstSync / withTransactionSync). The whole database is kept in IndexedDB, saved a moment
// after every change and when the tab is hidden, so unsent changes survive a reload. Syncing with the server is the same as on the phone.
import initSqlJs, { type Database, type SqlValue } from 'sql.js';

let SQL: Awaited<ReturnType<typeof initSqlJs>> | null = null;
let saved: Uint8Array | null = null;
const IDB = 'distributor-desk', STORE = 'db', KEY = 'desk2.db';

const idb = () => new Promise<IDBDatabase>((res, rej) => {
  const r = indexedDB.open(IDB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE);
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
async function load(): Promise<Uint8Array | null> {
  try {
    const d = await idb();
    return await new Promise((res) => { const q = d.transaction(STORE).objectStore(STORE).get(KEY); q.onsuccess = () => res(q.result ?? null); q.onerror = () => res(null); });
  } catch { return null; }
}
async function store(bytes: Uint8Array) {
  const d = await idb();
  await new Promise<void>((res, rej) => { const t = d.transaction(STORE, 'readwrite'); t.objectStore(STORE).put(bytes, KEY); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
}

/** Load the WebAssembly engine and the saved database before the app starts. */
export const ready: Promise<void> = (async () => {
  const base = (globalThis as any).location?.pathname?.startsWith('/web') ? '/web/' : '/';
  SQL = await initSqlJs({ locateFile: (f: string) => base + f });
  saved = await load();
})();

type Bind = SqlValue | boolean | undefined;
const args = (p: unknown[]): SqlValue[] => (p.length === 1 && Array.isArray(p[0]) ? p[0] : p).map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v)) as SqlValue[];

export type DB = ReturnType<typeof openDatabaseSync>;
export function openDatabaseSync(_name: string) {
  if (!SQL) throw new Error('Database engine not loaded yet');
  const raw: Database = saved ? new SQL.Database(saved) : new SQL.Database();
  let depth = 0, timer: ReturnType<typeof setTimeout> | undefined;
  const persist = () => {
    clearTimeout(timer);
    timer = setTimeout(save, 800);
  };
  const save = () => {
    clearTimeout(timer);
    if (depth) return persist(); // never in the middle of a transaction
    const bytes = raw.export();
    raw.run('PRAGMA foreign_keys = ON'); // export() reopens the database
    store(bytes).catch((e) => console.error('Could not save the local database', e));
  };
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save(); });
  if (typeof window !== 'undefined') window.addEventListener('pagehide', save);

  const rows = <T>(sql: string, p: unknown[]): T[] => {
    const st = raw.prepare(sql);
    try {
      st.bind(args(p));
      const out: T[] = [];
      while (st.step()) out.push(st.getAsObject() as T);
      return out;
    } finally { st.free(); }
  };
  const isWrite = (sql: string) => !/^\s*(select|pragma\s+table_info|with\b[\s\S]*\bselect)\b/i.test(sql);
  return {
    execSync(sql: string) { raw.exec(sql); if (isWrite(sql)) persist(); },
    runSync(sql: string, ...p: Bind[]) {
      raw.run(sql, args(p));
      const meta = raw.exec('SELECT last_insert_rowid() id, changes() n')[0]?.values[0] ?? [0, 0];
      persist();
      return { lastInsertRowId: Number(meta[0]), changes: Number(meta[1]) };
    },
    getAllSync<T>(sql: string, ...p: Bind[]): T[] { return rows<T>(sql, p); },
    getFirstSync<T>(sql: string, ...p: Bind[]): T | null { return rows<T>(sql, p)[0] ?? null; },
    withTransactionSync(fn: () => void) {
      raw.exec('BEGIN'); depth++;
      try { fn(); depth--; raw.exec('COMMIT'); persist(); } catch (e) { depth--; raw.exec('ROLLBACK'); throw e; }
    },
  };
}
