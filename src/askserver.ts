// Server bundle entry (scripts/build-ask.sh -> server/askcore.mjs): the app's own db.ts / tally logic on an in-memory copy of the
// LIVE server data (desk_rows), kept up to date before every question. The chatbot reads only this, never a phone's copy.
import * as db from './db';
import { applyRows, outboxChanges, Change, ServerRow } from './syncengine';
import { ask, Send } from './assistant';
import { SPECS } from './schema';

export const TABLES = SPECS.map((x) => x.t);

db.setRole('admin');
let cursor = 0;
/** Apply rows newer than the cursor (deletes included). Returns the new cursor. */
export function apply(rows: ServerRow[]) {
  if (!rows.length) return cursor;
  applyRows(db.syncSql, rows, true);
  cursor = Math.max(cursor, ...rows.map((r) => r.seq));
  db.notifyChanged();
  return cursor;
}
export const at = () => cursor;
/** db.autoBill on this copy, handed back as changes for sync.push; the copy itself is put back and gets them from the database like a phone. */
export function autoBill(inv: Parameters<typeof db.autoBill>[0], device: number): { why: string; changes: Change[] } {
  const sql = db.syncSql, cols = SPECS.find((x) => x.t === 'products')!.cols.join(', ');
  const before = new Map(sql.all<Record<string, any>>(`SELECT ${cols} FROM products`).map((p) => [String(p.id), p]));
  db.setDevice(device); db.setRole('admin'); db.setWorkDay(Date.now());
  sql.run('DELETE FROM outbox');
  let why = '', changes: Change[] = [];
  try { why = db.autoBill(inv); if (!why) changes = outboxChanges(sql); }
  finally {
    const undo = sql.all<{ t: string; k: string }>('SELECT t, k FROM outbox');
    sql.run('DELETE FROM outbox');
    applyRows(sql, undo.map((x) => ({ t: x.t, k: x.k, d: x.t === 'products' ? before.get(x.k) ?? null : null, ts: 0, seq: 0 })), true);
    db.notifyChanged();
  }
  return { why, changes };
}
export { ask };
export type { Send };
