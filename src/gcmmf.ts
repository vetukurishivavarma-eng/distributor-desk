// A typed GCMMF balance against the one the app works out (1.46.49): used by every screen where it can be typed.
import * as db from './db';
import { inr } from './logic';
import { ask } from './ui';

/** Different from what the app works out for that day: show both and ask, before saving. */
export async function confirmGcmmfBalance(day: number, v: number | null) {
  if (v == null || v === db.gcmmfRow(day)?.balance) return true;
  const g = db.gcmmfTypedGap(day, v);
  if (!g) return true;
  return ask('Check the GCMMF balance', `Date: ${new Date(day).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}, night\nTyped: ${inr(v)}\nWorked out by the app: ${inr(g.worked)}\nDifference: ${g.diff > 0 ? '+' : '−'}${inr(Math.abs(g.diff))}\n\nLooks like ${g.why}.\n\nThe typed figure is used from this day on. Save it only if it is the Available Amt in the GCMMF app after tonight's bill.`, 'Save the typed figure');
}
