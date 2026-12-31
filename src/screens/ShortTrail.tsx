import React, { useCallback, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { Pressable, ScrollView, Text, View } from 'react-native';
import * as db from '../db';
import { C, s, Btn, useData } from '../ui';
import { packTag } from '../logic';
import DateBar from './DateBar';

const OVER = '#B45F06';
// a rider's login hides money everywhere else; the own shortage in ₹ is meant to be seen (client 29-Dec-2026)
const inr = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const say = (n: number | null) => (n == null ? 'not counted' : n > 0 ? `${n} short` : n < 0 ? `${-n} excess` : 'OK ✓');
const tone = (n: number | null) => (n == null ? C.sub : n > 0 ? C.red : n < 0 ? OVER : C.green);
const ddmm = (t: number) => { const d = new Date(t); return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
/** + ₹ = excess, − ₹ = loss. */
export const netText = (v: number) => (Math.abs(v) < 0.5 ? '₹0' : `${v < 0 ? '−' : '+'}${inr(Math.abs(v))}`);
export const netTone = (v: number) => (Math.abs(v) < 0.5 ? C.green : v < 0 ? C.red : OVER);

/** One person's day in words and colours: short red, excess orange, OK green, not counted grey. */
export function ShortValue({ p }: { p: { short: number; more: number; loss: number; gain: number; waiting: number } }) {
  return (
    <View style={{ alignItems: 'flex-end' }}>
      {p.short > 0 && <Text style={[s.num, { fontWeight: '800', color: C.red }]}>{p.short} short · {inr(p.loss)}</Text>}
      {p.more > 0 && <Text style={[s.num, { fontWeight: '800', color: OVER }]}>{p.more} excess · {inr(p.gain)}</Text>}
      {!p.short && !p.more && !p.waiting && <Text style={{ fontWeight: '800', color: C.green }}>OK ✓</Text>}
      {p.waiting > 0 && <Text style={[s.sub, { fontSize: 12 }]}>{p.short || p.more ? `${p.waiting} products not counted` : 'Not counted yet'}</Text>}
    </View>);
}

/** The shops behind one rider's figure for one product: billed this day, and the time before. Different ones first. */
function Shops({ day, uid, pid, navigation }: { day: number; uid: number; pid: number; navigation: any }) {
  const [list] = useData(() => db.shortShops(day, uid, pid), [day, uid, pid]);
  const col = { width: 62, textAlign: 'right' as const }, sum = (f: (x: db.ShortShop) => number) => Math.round(list.reduce((a, x) => a + f(x), 0) * 1000) / 1000;
  return (
    <View style={{ backgroundColor: '#F6F1E6', borderRadius: 10, padding: 10, gap: 0 }}>
      <View style={[s.row, { paddingBottom: 4 }]}><Text style={[s.label, { flex: 1 }]}>Shop</Text><Text style={[s.label, col]}>{ddmm(day)}</Text><Text style={[s.label, col]}>Before</Text></View>
      {!list.length && <Text style={s.sub}>No shop was billed this product.</Text>}
      {list.map((x) => (
        <Pressable key={x.shop} onPress={() => navigation.navigate('Retailer', { id: x.shop })} accessibilityRole="button" style={[s.row, { paddingVertical: 7, borderTopWidth: 1, borderColor: C.line }]}>
          <View style={{ flex: 1 }}><Text style={[s.t, { fontSize: 15 }]} numberOfLines={2}>{x.name}</Text>
            {(x.back > 0 || x.van > 0 || (x.open && x.qty > 0) || !x.qty) && <Text style={[s.sub, { fontSize: 12 }]}>{[!x.qty ? 'no bill with this rider' : '', x.van ? `${x.van} extra from the van` : '', x.back ? `gave back ${x.back}` : '', x.open && x.qty > 0 ? 'not marked delivered' : ''].filter(Boolean).join(' · ')}</Text>}</View>
          <Text style={[s.num, col, { fontWeight: '800', color: x.qty !== x.last ? OVER : C.ink }]}>{x.qty}</Text>
          <Text style={[s.num, col, { color: C.sub }]}>{x.last ?? '–'}</Text>
        </Pressable>))}
      <View style={[s.row, { paddingTop: 7, borderTopWidth: 1, borderColor: C.line }]}><Text style={[s.t, { flex: 1, fontWeight: '800' }]}>Total</Text><Text style={[s.num, col, { fontWeight: '800' }]}>{sum((x) => x.qty)}</Text><Text style={[s.num, col, { color: C.sub }]}>{sum((x) => x.last ?? 0)}</Text></View>
      <Text style={[s.sub, { fontSize: 12, paddingTop: 6 }]}>Orange = not the same as the time before. Ask those shops first how many came. If every shop is right, the load or what came back was typed wrong.</Text>
    </View>);
}

/**
 * Shortage and excess (27 / 29-Dec-2026): GCMMF -> godown rider -> stock point -> riders, each hand-over checked, per person; then the month
 * from 1 January with the balance carried forward day by day. A rider's login shows only that rider.
 */
export default function ShortTrail({ navigation }: any) {
  const [d] = useData(() => { const day = db.workDay(), t = db.shortTrail(day); return { day, t, now: db.shortPeople(day, t), month: db.shortMonth(day) }; });
  const [open, setOpen] = useState<number | null>(null);
  const [mopen, setMopen] = useState<number | null>(null);
  const [shops, setShops] = useState(''); // 'rider|product' whose shops are shown
  const [byProduct, setByProduct] = useState(false);
  // the day looked at is written down again when it differs from its record; earlier days without a record are filled
  useFocusEffect(useCallback(() => { try { if (db.workDay() >= db.SHORT_FROM || db.isWorkToday()) db.recordShort(db.workDay()); db.recordShortDays(3); } catch { /* look only */ } }, []));
  const mine = db.isDelivery(), people = d.now.people.filter((p) => db.seesShort(p.uid)), month = d.month.people.filter((p) => db.seesShort(p.uid));
  const count = (kind: string) => (kind === 'rider' ? navigation.navigate('VanBack') : navigation.navigate('ShelfStock', kind === 'godown' ? { morning: true } : undefined));
  const finalDue = d.t.rows.some((r) => r.steps.some((x) => x.kind === 'shelf' && x.short == null && x.text.includes('final count not done')));
  const g = d.now.gcmmf, rows = d.t.rows.filter((r) => r.off);
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad}>
      <DateBar />
      <View style={[s.card, { gap: 0 }]}>
        <Text style={[s.h2, { paddingBottom: 6 }]}>{mine ? 'My shortage and excess' : 'Shortage and excess'} · {ddmm(d.day)}</Text>
        {!mine && <View style={[s.row, { paddingVertical: 9, borderTopWidth: 1, borderColor: C.line }]}>
          <View style={{ flex: 1 }}><Text style={[s.t, { fontWeight: '700' }]}>GCMMF</Text><Text style={s.sub}>Sent against its bill</Text></View>
          <Text style={{ fontWeight: '800', color: g.short ? C.red : g.extra ? OVER : g.typed ? C.green : C.sub }}>
            {[g.short ? `${g.short} short` : '', g.extra ? `${g.extra} extra` : ''].filter(Boolean).join(' · ') || (g.typed ? 'As billed ✓' : 'Not typed yet')}</Text></View>}
        {!people.length && <Text style={s.sub}>{mine ? 'Nothing to check for you on this day.' : 'Nothing to check for this day.'}</Text>}
        {people.map((p) => (
          <View key={p.uid} style={{ borderTopWidth: 1, borderColor: C.line, paddingVertical: 9, gap: 6 }}>
            <Pressable onPress={() => setOpen(open === p.uid ? null : p.uid)} accessibilityRole="button" style={s.row}>
              <View style={{ flex: 1 }}><Text style={[s.t, { fontWeight: '700' }]}>{p.who}</Text>
                <Text style={s.sub}>{p.kind === 'godown' ? 'GCMMF sent − own shops − given to the stock point' : p.kind === 'shelf' ? 'Should be on the shelf − counted' : 'Loaded − shops − brought back'}</Text></View>
              <ShortValue p={p} />
            </Pressable>
            {p.waiting > 0 && !mine && db.canStock() && (p.kind !== 'shelf' || finalDue) && <Btn small kind="ghost" icon="create-outline" onPress={() => count(p.kind)}
              title={p.kind === 'godown' ? `Type ${db.returnStock()}` : p.kind === 'shelf' ? 'Type the final stock' : `Count what ${p.who.split(' ')[0]} brought back`} />}
            {open === p.uid && d.t.rows.flatMap((r) => r.steps.filter((x) => x.uid === p.uid && x.short !== 0).map((x) => (
              <View key={r.id + x.kind} style={{ gap: 6 }}>
                <Pressable disabled={!x.uid} onPress={() => setShops(shops === `${x.uid}|${r.id}` ? '' : `${x.uid}|${r.id}`)} accessibilityRole={x.uid ? 'button' : undefined} style={[s.row, { paddingVertical: 4 }]}>
                  <View style={{ flex: 1 }}><Text style={s.t}>{r.name}</Text><Text style={[s.sub, { fontSize: 12 }]}>{x.text}</Text>
                    {!!x.uid && <Text style={{ color: C.blue, fontWeight: '700', fontSize: 13 }}>{shops === `${x.uid}|${r.id}` ? 'Hide the shops' : 'See the shops ›'}</Text>}</View>
                  <Text style={{ fontWeight: '800', color: tone(x.short) }}>{say(x.short)}</Text></Pressable>
                {!!x.uid && shops === `${x.uid}|${r.id}` && <Shops day={d.day} uid={x.uid} pid={r.id} navigation={navigation} />}
              </View>)))}
          </View>))}
        <Text style={[s.sub, { fontSize: 12, paddingTop: 6 }]}>Tap a name for its products, then a product for its shops. ₹ at the shop rate. Excess usually means a load, bill or count was typed wrong: count again the same day.</Text>
      </View>

      <View style={[s.card, { gap: 0 }]}>
        <Text style={[s.h2, { paddingBottom: 6 }]}>{new Date(Math.max(d.day, db.SHORT_FROM)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}: carried forward</Text>
        {!d.month.started ? <Text style={s.sub}>Recording starts on 1 January 2027. From then each day is added here till the month end.</Text> : <>
          {!month.length && <Text style={s.sub}>Nothing recorded this month yet.</Text>}
          {month.map((p) => (
            <View key={p.uid} style={{ borderTopWidth: 1, borderColor: C.line, paddingVertical: 9, gap: 4 }}>
              <Pressable onPress={() => setMopen(mopen === p.uid ? null : p.uid)} accessibilityRole="button" style={s.row}>
                <View style={{ flex: 1 }}><Text style={[s.t, { fontWeight: '700' }]}>{p.who}</Text>
                  <Text style={s.sub}>{[`${p.short} short ${inr(p.loss)}`, `${p.more} excess ${inr(p.gain)}`, p.notCounted ? `${p.notCounted} day${p.notCounted > 1 ? 's' : ''} not fully counted` : ''].filter(Boolean).join(' · ')}</Text></View>
                <View style={{ alignItems: 'flex-end' }}><Text style={[s.num, { fontSize: 17, fontWeight: '800', color: netTone(p.balance) }]}>{netText(p.balance)}</Text>
                  <Text style={[s.sub, { fontSize: 12 }]}>{p.balance <= -0.5 ? 'loss' : p.balance >= 0.5 ? 'excess' : 'even'}</Text></View>
              </Pressable>
              {mopen === p.uid && <>
                <View style={s.row}>{['Date', 'Short', 'Excess', 'Day', 'Carried'].map((h, i) => <Text key={h} style={[s.label, { flex: i > 2 ? 1.3 : 1, textAlign: i ? 'right' : 'left' }]}>{h}</Text>)}</View>
                {p.days.map((x) => <View key={x.day} style={s.row}>
                  <Text style={[s.sub, { flex: 1 }]}>{ddmm(x.day)}{x.waiting ? ' *' : ''}</Text>
                  <Text style={[s.num, { flex: 1, textAlign: 'right', color: x.short ? C.red : C.sub }]}>{x.short || '–'}</Text>
                  <Text style={[s.num, { flex: 1, textAlign: 'right', color: x.more ? OVER : C.sub }]}>{x.more || '–'}</Text>
                  <Text style={[s.num, { flex: 1.3, textAlign: 'right', color: netTone(x.net) }]}>{netText(x.net)}</Text>
                  <Text style={[s.num, { flex: 1.3, textAlign: 'right', fontWeight: '700', color: netTone(x.balance) }]}>{netText(x.balance)}</Text></View>)}
                {p.notCounted > 0 && <Text style={[s.sub, { fontSize: 12 }]}>* something was not counted that day</Text>}
              </>}
            </View>))}
          {d.month.missing > 0 && !mine && <Text style={[s.sub, { fontSize: 12 }]}>{d.month.missing} day{d.month.missing > 1 ? 's have' : ' has'} no record (no work that day, or not worked out yet).</Text>}
        </>}
      </View>

      {!mine && d.t.rows.length > 0 && <Btn small kind="ghost" title={byProduct ? 'Hide the products' : `See it product by product (${rows.length} not matching)`} onPress={() => setByProduct(!byProduct)} />}
      {!mine && byProduct && rows.map((r) => (
        <View key={r.id} style={[s.card, { gap: 6 }]}>
          <Text style={[s.t, { fontWeight: '800' }]}>{r.name} <Text style={s.sub}>{packTag(r)}</Text></Text>
          {r.bill > 0 && <Text style={s.sub}>GCMMF bill {r.bill}{r.sent ? (r.sent > 0 ? ` + ${r.sent} extra` : ` − ${-r.sent} short`) : ''}</Text>}
          {r.steps.map((x) => (
            <View key={x.kind + x.who} style={s.row}>
              <View style={{ flex: 1 }}><Text style={s.t}>{x.who}</Text><Text style={s.sub}>{x.text}</Text></View>
              <Text style={[s.t, { fontWeight: '800', color: tone(x.short) }]}>{say(x.short)}</Text>
            </View>))}
        </View>))}
    </ScrollView>
  );
}

/** Home and dashboard: today's record in a few words (cheap: only what was written down), tap for the page. A rider sees only the own line. */
export function ShortCard({ navigation }: any) {
  const [d] = useData(() => { const day = db.workDay(); return { r: db.shortRecorded(day), m: db.shortMonth(day) }; });
  useFocusEffect(useCallback(() => { try { db.recordShortDays(); } catch { /* look only */ } }, []));
  const mine = db.isDelivery(), ps = (d.r?.people ?? []).filter((p) => db.seesShort(p.uid)), my = d.m.people.find((p) => db.seesShort(p.uid));
  return (
    <Pressable onPress={() => navigation.navigate('ShortTrail')} accessibilityRole="button" style={[s.card, { gap: 4 }]}>
      <View style={s.row}><Text style={[s.t, { flex: 1, fontWeight: '800' }]}>{mine ? 'My shortage and excess' : 'Shortage and excess'}</Text><Text style={{ color: C.blue, fontWeight: '700' }}>Open</Text></View>
      {!ps.length && <Text style={s.sub}>{mine ? 'Not counted yet for this day.' : 'No count saved for this day yet.'}</Text>}
      {ps.map((p) => <View key={p.uid} style={s.row}><Text style={[s.t, { flex: 1 }]}>{mine ? 'This day' : p.who}</Text><ShortValue p={p} /></View>)}
      {mine && my && <View style={s.row}><Text style={[s.t, { flex: 1 }]}>This month, carried forward</Text><Text style={[s.num, { fontWeight: '800', color: netTone(my.balance) }]}>{netText(my.balance)}</Text></View>}
    </Pressable>);
}
