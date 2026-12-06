// Server bundle entry (scripts/build-ask.sh -> server/askcore.mjs): the app's own db.ts / tally logic on an in-memory copy of the
// LIVE server data (desk_rows), kept up to date before every question. The chatbot reads only this, never a phone's copy.
import * as db from './db';
import { applyRows, ServerRow } from './syncengine';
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
export { ask };
export type { Send };
