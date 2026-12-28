import React from 'react';
import { Text, View } from 'react-native';
import type * as db from '../db';
import { C, s } from '../ui';
import { inr, whenText } from '../logic';
import { syncStatus } from '../sync';

const ddmm = (k: string) => k.slice(8, 10) + '-' + k.slice(5, 7);
const nextK = (k: string, n: number) => { const t = new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10) + n); return `${String(t.getDate()).padStart(2, '0')}-${String(t.getMonth() + 1).padStart(2, '0')}`; };
/** "28-12, 9:34 pm" for today: when this phone last had the server's figures; a day before: its end. */
export const asOn = (k: string) => { const t = new Date(), now = syncStatus().lastAt || Date.now(), today = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; return k === today ? whenText(now) : `end of ${ddmm(k)}`; };
const money = (n: number) => `${n < 0 ? '− ' : ''}${inr(Math.abs(n))}`;
const Line = ({ t, v, tone, big }: { t: string; v: string; tone?: string; big?: boolean }) => (
  <View style={[s.row, big && { borderTopWidth: 1, borderColor: C.line, paddingTop: 5 }]}><Text style={[s.t, { flex: 1, fontSize: 14 }, big && { fontWeight: '800' }]}>{t}</Text>
    <Text style={[s.t, s.num, { fontSize: 14, fontWeight: '700', color: tone ?? C.ink }, big && { fontSize: 18, fontWeight: '800' }]}>{v}</Text></View>
);
const Warn = ({ t }: { t: string }) => <Text style={[s.sub, { color: '#8A5A0B', fontWeight: '700' }]}>{t}</Text>;

/** One day's GCMMF balance: opening + paid − tonight's bill = balance after the bill, and the balance typed when it is different. */
export function GcmmfDay({ g }: { g: ReturnType<typeof db.gcmmfDay> }) {
  if (g.opening == null) return <Text style={s.t}>No GCMMF balance typed yet. Type it once from the GCMMF app; after that it is worked out from the bills.</Text>;
  const w = g.when, off = g.diff != null && Math.abs(g.diff) >= 1;
  return (
    <>
      <Line t={`Opening (${nextK(g.k, -1)} night, after the bill)`} v={money(g.opening)} />
      <Line t={`+ Paid on ${ddmm(g.k)}${w.paid ? ` (last ${whenText(w.paid).split(', ')[1]})` : ''}`} v={inr(g.paid)} />
      <Line t={g.bills ? `− Bill${g.bills > 1 ? `s (${g.bills})` : ''} of ${ddmm(g.k)} night, scanned ${whenText(w.bill!)}` : `− Bill of ${ddmm(g.k)} night`} v={g.bills ? inr(g.goods) : `scan on ${nextK(g.k, 1)} morning`} tone={g.bills ? undefined : '#8A5A0B'} />
      {g.bills > 0 && g.cratesKnown && <Line t={`${g.crates < 0 ? '−' : '+'} Crates: ${g.sent} came, ${g.empties} went back`} v={inr(Math.abs(g.crates))} />}
      {Math.abs(g.adj) >= 0.005 && <Line t="± Differences recorded" v={money(g.adj)} />}
      {g.closing != null ? <Line big t={`Balance on ${ddmm(g.k)} night`} v={money(g.closing)} tone={g.closing < 0 ? C.red : C.green} />
        : g.expected != null ? <Line big t={g.expected < -0.5 ? `Expected on ${ddmm(g.k)} night: to pay` : `Expected on ${ddmm(g.k)} night`} v={`≈ ${inr(Math.abs(Math.round(g.expected)))}`} tone="#8A5A0B" />
        : <Line big t={`Balance on ${ddmm(g.k)} night`} v="when the bill is in" tone={C.sub} />}
      {g.closing == null && g.expected != null && <Text style={s.sub}>From the orders or indent, with crates. Final when the bill is scanned in the morning.</Text>}
      {g.toCome.length > 0 && <Warn t={`Only ${g.bills} bill is in. The ${g.toCome.join(' and ')} bill is not added yet: scan it too.`} />}
      {g.late.length > 0 && <Warn t={`Last night's ${g.late.join(' and ')} bill is not added to stock yet: scan it. The opening is not right until then.`} />}
      {g.bills > 0 && !g.toCome.length && !g.cratesKnown && <Warn t="The crate balance was not read from the bill: type it when adding the bill to stock." />}
      {g.typed != null && (off ? <>
        <Line t={`Original, typed ${whenText(w.typed!)}${w.by ? ` by ${w.by}` : ''}`} v={money(g.typed)} tone={C.red} />
        <Line t="Original is different by" v={`${g.diff! > 0 ? '+' : '−'} ${inr(Math.abs(g.diff!))}`} tone={C.red} />
        <Text style={[s.sub, { color: C.red }]}>Looks like {g.why}. Upload the GCMMF ledger to find it, or correct the figure typed.</Text>
      </> : <Text style={s.sub}>Original, typed {whenText(w.typed!)}{w.by ? ` by ${w.by}` : ''}: {money(g.typed)}{g.diff != null ? ' · matched ✓' : '. Checked when the bill is scanned in the morning.'}</Text>)}
      {g.from && g.from !== g.k && <Text style={[s.sub, { fontSize: 11 }]}>Worked out from the balance of {ddmm(g.from)} night</Text>}
    </>
  );
}
