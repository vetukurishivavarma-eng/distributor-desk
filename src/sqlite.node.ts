// Server (Node): the same small API as expo-sqlite / sql.js, on node:sqlite in memory. Used only by the server bundle
// (scripts/build-ask.sh resolves './sqlite' to this file), where the app's own logic runs on a live copy of the server data.
import { DatabaseSync } from 'node:sqlite';
export type DB = ReturnType<typeof openDatabaseSync>;
export const openDatabaseSync = (_name: string) => {
  const db = new DatabaseSync(':memory:');
  const flat = (p: any[]) => p.flat() as any[];
  return {
    execSync: (s: string) => db.exec(s),
    runSync: (s: string, ...p: any[]) => { const r = db.prepare(s).run(...flat(p)); return { lastInsertRowId: Number(r.lastInsertRowid), changes: Number(r.changes) }; },
    getAllSync: <T,>(s: string, ...p: any[]) => db.prepare(s).all(...flat(p)) as T[],
    getFirstSync: <T,>(s: string, ...p: any[]) => (db.prepare(s).get(...flat(p)) ?? null) as T | null,
    withTransactionSync: (fn: () => void) => { db.exec('BEGIN'); try { fn(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; } },
  };
};
export const ready = Promise.resolve();
