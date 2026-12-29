// A scanned GCMMF bill goes into stock by itself (1.46.53, client 29-Dec-2026: "after GCMMF bill is scanned make it in stock"), on the server,
// the moment it is read: the bills are scanned before dawn, when nobody has the app open. Only a bill that passes every check
// (db.autoBill, the app's own rules in askcore.mjs); any other one waits for a person, with the reason.
import { liveCore } from './chat.mjs';
import * as sync from './sync.mjs';

let device = 0; // ids made here get their own number, like a phone
/** Adds the good bills of `summary`; writes what happened into summary.auto = { bill number: '' (in stock) or why not }. Never throws. */
export async function addToStock(pool, by, summary) {
  const auto = {};
  for (const inv of summary?.invoices ?? []) {
    try {
      const core = await liveCore(pool);
      device ||= (await sync.newDevice(pool, by)).n;
      const r = core.autoBill({ ...inv, warned: !!summary.warnings?.length }, device);
      if (!r.why) {
        const done = await sync.push(pool, { ...by, role: 'admin', opened_by: null }, { changes: r.changes });
        if (done.rejected.length || done.stale?.length) throw new Error('not everything was saved');
      }
      auto[inv.bill_no] = r.why;
    } catch (e) { console.error('bill to stock', inv.bill_no, e); auto[inv.bill_no] = 'The app could not add it by itself.'; }
  }
  summary.auto = auto;
  return auto;
}
