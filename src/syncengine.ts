// Sync engine: push the dirty rows (outbox), pull what changed on the server, apply it. No Expo imports: the phone and the Node tests
// plug in their own SQLite (Sql) and server connection (Transport).
import { SPECS, RECOMPUTE_STOCK_SQL, Spec, deriveCounts, SCHEMA_VERSION } from './schema';

export interface Sql {
  all<T = any>(sql: string, ...p: any[]): T[];
  first<T = any>(sql: string, ...p: any[]): T | undefined;
  run(sql: string, ...p: any[]): void;
  exec(sql: string): void;
  tx(fn: () => void): void;
}
export type Change = { t: string; k: string; ts: number; d: Record<string, any> | null };
export type ServerRow = { t: string; k: string; d: Record<string, any> | null; ts: number; seq: number };
export interface Transport {
  push(changes: Change[]): Promise<{ rejected: (Change & { cur: ServerRow | null })[]; stale?: ServerRow[] }>;
  pull(since: number): Promise<{ rows: ServerRow[]; seq: number; more: boolean }>;
}

const spec = (t: string): Spec => { const s = SPECS.find((x) => x.t === t); if (!s) throw new Error('Unknown table ' + t); return s; };
/** WHERE for a row key string ('12' or '3:7' or a settings name). */
function where(s: Spec, k: string): { sql: string; p: any[] } {
  const parts = s.keys.length === 1 ? [k] : k.split(':');
  return { sql: s.keys.map((c) => `${c} = ?`).join(' AND '), p: parts.map((v, i) => (s.keys[i] === 'k' ? v : Number(v))) };
}

export const getState = (d: Sql, k: string) => d.first<{ v: string }>('SELECT v FROM sync_state WHERE k = ?', k)?.v;
export const setState = (d: Sql, k: string, v: string) => d.run('INSERT OR REPLACE INTO sync_state(k, v) VALUES (?, ?)', k, v);

const BATCH = 200;

/** Apply server rows locally. Rows with unsent local edits are skipped (they win and go up on the next push) unless `force`. */
export function applyRows(d: Sql, rows: ServerRow[], force = false): number {
  if (!rows.length) return 0;
  let n = 0;
  d.exec('PRAGMA foreign_keys = OFF'); // parents may arrive after children inside one pull; ids are global so it all resolves
  d.run('UPDATE syncflag SET on_ = 1');
  try {
    d.tx(() => {
      for (const r of rows) {
        const s = spec(r.t);
        if (!force && d.first('SELECT 1 FROM outbox WHERE t = ? AND k = ?', r.t, r.k)) continue;
        const w = where(s, r.k);
        if (r.d === null) {
          for (const [ct, cc] of s.children ?? []) d.run(`DELETE FROM ${ct} WHERE ${cc} = ?`, w.p[0]);
          d.run(`DELETE FROM ${r.t} WHERE ${w.sql}`, ...w.p);
        } else {
          const cols = s.cols.filter((c) => c in r.d!);
          const rest = cols.filter((c) => !s.keys.includes(c));
          d.run(`INSERT INTO ${r.t}(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})
            ON CONFLICT(${s.keys.join(',')}) DO ${rest.length ? 'UPDATE SET ' + rest.map((c) => `${c} = excluded.${c}`).join(', ') : 'NOTHING'}`,
            ...cols.map((c) => r.d![c]));
        }
        n++;
      }
      deriveCounts(d); // counts = what was counted, whatever order the rows arrived in
      d.run(RECOMPUTE_STOCK_SQL);
    });
  } finally {
    d.run('UPDATE syncflag SET on_ = 0');
    d.exec('PRAGMA foreign_keys = ON');
  }
  return n;
}

/** Everything not sent yet, as changes for the server. */
export const outboxChanges = (d: Sql): Change[] => rowsOf(d, d.all('SELECT t, k, ts FROM outbox ORDER BY ts'));
const rowsOf = (d: Sql, dirty: { t: string; k: string; ts: number }[]): Change[] => dirty.map((o) => {
  const s = spec(o.t), w = where(s, o.k);
  return { t: o.t, k: o.k, ts: o.ts, d: d.first<Record<string, any>>(`SELECT ${s.cols.join(', ')} FROM ${o.t} WHERE ${w.sql}`, ...w.p) ?? null };
});

/** Send every dirty row. A row that no longer exists locally is sent as a delete. */
export async function pushAll(d: Sql, tr: Transport): Promise<{ pushed: number; rejected: number }> {
  let pushed = 0, rejected = 0;
  for (;;) {
    const dirty = d.all<{ t: string; k: string; ts: number }>('SELECT t, k, ts FROM outbox ORDER BY ts LIMIT ?', BATCH);
    if (!dirty.length) break;
    const changes = rowsOf(d, dirty);
    const res = await tr.push(changes);
    for (const o of dirty) d.run('DELETE FROM outbox WHERE t = ? AND k = ? AND ts = ?', o.t, o.k, o.ts); // a row edited again meanwhile stays dirty
    pushed += changes.length - res.rejected.length; rejected += res.rejected.length;
    // The server refused (role): put its version back so this phone does not drift.
    applyRows(d, res.rejected.map((r) => r.cur ?? { t: r.t, k: r.k, d: null, ts: 0, seq: 0 }), true);
    // Our edit was older than the server's row (e.g. a correction or 'start fresh' happened meanwhile): take the server's version.
    applyRows(d, (res.stale ?? []).filter((r) => !d.first('SELECT 1 FROM outbox WHERE t = ? AND k = ?', r.t, r.k)), true);
    if (dirty.length < BATCH) break;
  }
  return { pushed, rejected };
}

export async function pullAll(d: Sql, tr: Transport): Promise<number> {
  let n = 0;
  // a phone that moved to a newer schema re-reads everything once: rows of a new table (e.g. expenses, 9) saved before it upgraded
  // were hidden from its pulls, and its cursor is already past them
  const sv = Number(getState(d, 'schema_v') ?? 0);
  if (sv < SCHEMA_VERSION) { if (getState(d, 'cursor') != null) setState(d, 'cursor', '0'); setState(d, 'schema_v', String(SCHEMA_VERSION)); }
  for (;;) {
    const since = Number(getState(d, 'cursor') ?? 0);
    const r = await tr.pull(since);
    n += applyRows(d, r.rows);
    if (r.seq > since) setState(d, 'cursor', String(r.seq));
    if (!r.more) break;
  }
  return n;
}

/** Push first (so our edits reach the server), then pull. */
export async function syncOnce(d: Sql, tr: Transport) {
  const p = await pushAll(d, tr);
  const pulled = await pullAll(d, tr);
  return { ...p, pulled };
}
