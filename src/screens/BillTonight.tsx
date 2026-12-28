import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import * as db from '../db';
import { C, s, Btn, useData } from '../ui';
import { inr, packTag } from '../logic';

const ddmm = (k: string) => k.slice(8, 10) + '-' + k.slice(5, 7);
const rs = (n: number) => inr(Math.round(n));
const Line = ({ t, v, tone, big }: { t: string; v: string; tone?: string; big?: boolean }) => (
  <View style={[s.row, big && { borderTopWidth: 1, borderColor: C.line, paddingTop: 6 }]}><Text style={[s.t, { flex: 1 }, big && { fontWeight: '800' }]}>{t}</Text>
    <Text style={[s.t, s.num, { fontWeight: '800', color: tone ?? C.ink }, big && { fontSize: 20 }]}>{v}</Text></View>
);
/** GCMMF bill tonight (27-Dec-2026, client: press the tile, see the bill, not the typing page): what has to be paid and how it is made up. Look only. */
export default function BillTonight({ navigation }: any) {
  const [d] = useData(() => { const day = db.workDay(); return { day, ...db.billCover(day) }; });
  const b = d.b, total = d.bill, next = d.day + 86400e3;
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad}>
      <View style={[s.card, { gap: 6 }]}>
        <Text style={s.sub}>For {ddmm(b.supply)} supply</Text>
        <Text style={{ fontSize: 30, fontWeight: '900', color: b.bills ? C.ink : '#8A5A0B' }}>{total > 0 ? `${b.bills ? '' : '≈ '}${b.bills ? inr(total) : rs(total)}` : 'No orders yet'}</Text>
        <Text style={s.t}>{b.bills ? 'From the GCMMF bill uploaded.' : b.indented ? 'Expected: saved indent at your last GCMMF prices. Final when the bill is scanned in the morning.' : total > 0 ? "Expected: from the shops' orders so far. The indent is not saved yet." : 'Shows once orders or the indent are saved.'}</Text>
        {b.toCome.length > 0 && <Text style={[s.t, { color: C.red, fontWeight: '700' }]}>Only {b.bills} bill is in. The {b.toCome.join(' and ')} bill is not added yet: scan it too. What is left to pay shows after that.</Text>}
        {total > 0 && <>
          <Line t="Products" v={rs(b.goods)} />
          <Line t={`Crates ${b.crates} × ₹${b.rate}`} v={rs(b.deposit)} />
        </>}
        {total > 0 && b.last != null && <>
          {b.empties > 0 && <Line t={`Empty crates credited: ${b.empties} × ₹${b.rate}${b.exact ? '' : ' (as last time, exact with the bill)'}`} v={`− ${rs(b.credit)}`} />}
          {b.missing > 0 ? <><Text style={[s.t, { color: C.red, fontWeight: '700' }]}>About {rs(b.missing)} paid to GCMMF is not entered in the app. Enter those payments, then the amount to pay shows here.</Text>
            {db.isOps() && <Btn icon="add-circle" kind="ghost" title="Enter payments (Add bank → out transfer)" onPress={() => navigation.navigate('BankCheck')} />}</> : <>
            <Line t="Left with GCMMF after the last bill" v={`− ${inr(b.last)}`} />
            {b.paid > 0 && <Line t="Paid to GCMMF today" v={`− ${inr(b.paid)}`} />}
            {b.pay != null && <Line big t={b.pay > 0 ? 'To pay GCMMF tonight' : 'Paid. Left with GCMMF'} v={rs(Math.abs(b.pay))} tone={b.pay > 0 ? C.red : C.green} />}
          </>}
        </>}
        {b.uncosted > 0 && <Text style={[s.sub, { color: C.red }]}>{b.uncosted} product{b.uncosted > 1 ? 's have' : ' has'} no GCMMF price yet: not in this total.</Text>}
      </View>
      {total > 0 && <View style={[s.card, { gap: 6 }]}>
        <Text style={s.h2}>This day's collection against the bill</Text>
        <Line t="Collected from shops (cash + UPI)" v={rs(d.collected)} />
        <Line t="GCMMF bill tonight" v={`− ${rs(total)}`} />
        <Line big t={d.diff < 0 ? 'Short' : 'Excess'} v={rs(Math.abs(d.diff))} tone={d.diff < 0 ? C.red : C.green} />
        <Line t="Paid to GCMMF this day" v={b.paid > 0 ? inr(b.paid) : 'none entered'} />
      </View>}
      {total > 0 && <View style={[s.card, { gap: 6 }]}>
        <Text style={s.h2}>All the money against the bill</Text>
        <Line t="In BOI" v={d.bank == null ? 'not typed' : rs(d.bank)} />
        <Line t="With people (cash + their UPI)" v={rs(d.people)} />
        <Line t={d.gcmmf != null && d.gcmmf < 0 ? 'Earlier GCMMF bills still to pay' : 'Balance with GCMMF'} v={d.gcmmf == null ? 'not typed' : `${d.gcmmf < 0 ? '− ' : ''}${rs(Math.abs(d.gcmmf))}`} />
        <Line t="GCMMF bill tonight" v={`− ${rs(total)}`} />
        {d.left != null && <Line big t={d.left < 0 ? 'Short' : 'Excess after paying'} v={rs(Math.abs(d.left))} tone={d.left < 0 ? C.red : C.green} />}
        {d.gcmmf != null && d.gcmmf < 0 && <Text style={[s.sub, { color: '#8A5A0B' }]}>{d.last ? `Last GCMMF payment entered: ${ddmm(db.dayKey(d.last))}.` : 'No GCMMF payment is entered.'} If you paid after that, enter it first, or this figure is wrong.</Text>}
      </View>}
      {b.list.length > 0 && <View style={[s.card, { gap: 6 }]}>{b.list.map((x) => (
        <View key={x.no} style={s.row}><Text style={[s.t, { flex: 1 }]}>Bill {x.no}</Text><Text style={[s.t, s.num, { fontWeight: '800' }]}>{inr(x.total)}</Text></View>))}</View>}
      {b.lines.length > 0 && <View style={[s.card, { gap: 8 }]}>{b.lines.map((r) => (
        <View key={r.id} style={s.row}>
          <View style={{ flex: 1 }}><Text style={s.t}>{r.name} <Text style={s.sub}>{packTag(r)}</Text></Text>
            <Text style={s.sub}>{r.per > 1 && r.qty % r.per === 0 ? `${r.qty / r.per} crate${r.qty === r.per ? '' : 's'} · ` : ''}{r.qty} pkts{r.rate > 0 ? ` × ${inr(r.rate)}` : ''}</Text></View>
          <Text style={[s.t, s.num, { fontWeight: '800' }]}>{r.rate > 0 ? rs(r.amount) : 'no price'}</Text>
        </View>))}</View>}
      {!b.bills && db.isOps() && <Btn kind="ghost" icon="create-outline" title="Change the indent" onPress={() => navigation.navigate('Requests', { day: next, tab: 'indent' })} />}
      <Btn kind="ghost" icon="receipt-outline" title="GCMMF account" onPress={() => navigation.navigate('GcmmfAccount')} />
    </ScrollView>
  );
}
