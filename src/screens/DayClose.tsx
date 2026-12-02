import React from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, useData } from '../ui';
import { DAY, inr, MAIN_POINT, round2, splitModes } from '../logic';
import DateBar from './DateBar';
import FinalCountGap from './FinalCountGap';

/** Everything that matters for closing one day, computed live from that day's entries. */
function daySummary(day: number) {
  const book = db.dayBook(day), sp = db.stockPointsDay(day), pr = db.profit(day, day + DAY);
  const m = splitModes(book.modes);
  const collected = round2(book.modes.reduce((a, x) => a + x.t, 0));
  return {
    orders: book.orders, sales: book.sales, returns: book.returns, damaged: book.damaged, collected, cash: m.cash, upi: m.upi, bank: m.other,
    shortWhy: db.shortByReason(day), profit: pr.profit, duesEnd: db.duesAsOf(day + DAY), stock: sp.godown, shelf: db.shelfCountsOn(day).length, points: sp.points.filter((p) => p.name !== MAIN_POINT || p.orders > 0),
  };
}
type Summary = ReturnType<typeof daySummary>;

/** Like closing the books in Tally: check the day's stock and money, then close it. A closed day is locked (admin can still fix/reopen). */
export default function DayClose({ navigation }: any) {
  const go = () => navigation.navigate('ShelfStock');
  const [d] = useData(() => { const day = db.workDay(); return { day, s: daySummary(day), closed: db.dayClosed(day) }; });
  const x = d.s, g = x.stock;
  const snap: Partial<Summary> | null = d.closed ? (() => { try { return JSON.parse(d.closed!.summary); } catch { return null; } })() : null;
  const changed = !!snap && (snap.sales !== x.sales || snap.collected !== x.collected);
  const close = () => Alert.alert('Close this day?', `Sales ${inr(x.sales)}, collected ${inr(x.collected)} (cash ${inr(x.cash)}). After closing, only an admin can change this day.`, [
    { text: 'Not yet', style: 'cancel' },
    { text: 'Close day', onPress: () => { try { const { stock, points, ...rest } = x; db.closeDay(d.day, { ...rest, closing: stock.closing, stockValue: stock.value, counted: stock.counted }); } catch (e: any) { Alert.alert('Not closed', e.message); } } },
  ]);
  const reopen = () => Alert.alert('Reopen this day?', 'Ops and delivery logins can then add or change entries on it again.', [
    { text: 'Keep closed', style: 'cancel' }, { text: 'Reopen', onPress: () => { try { db.reopenDay(d.day); } catch (e: any) { Alert.alert('Not reopened', e.message); } } },
  ]);

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        <DateBar />
        <FinalCountGap day={d.day} label="closing" />

        <Section icon="cube-outline" title="Stock (packets)">
          <Row k="Opening stock" v={`${g.opening}`} />
          <Row k="+ GCMMF bill (purchase)" v={`${g.received}`} tone={C.green} />
          {g.adjusted ? <Row k={g.adjusted < 0 ? '− Stock corrections (admin)' : '+ Stock corrections (admin)'} v={`${Math.abs(g.adjusted)}`} tone={g.adjusted < 0 ? C.red : C.green} /> : null}
          {g.morning ? <Row k={g.morning < 0 ? '− Morning check: short on shelf' : '+ Morning check: extra on shelf'} v={`${Math.abs(g.morning)}`} tone={g.morning < 0 ? C.red : C.green} /> : null}
          <Row k="+ Came back (unsold / returns)" v={`${g.back}`} tone={C.green} />
          <Row k="− Sold / sent out" v={`${g.out}`} tone={C.red} />
          {g.damaged ? <Row k="− Damaged" v={`${g.damaged}`} tone={C.red} /> : null}
          {g.counted ? <Row k={g.counted < 0 ? '− Short on shelf count' : '+ Extra on shelf count'} v={`${Math.abs(g.counted)}`} tone={g.counted < 0 ? C.red : C.green} /> : null}
          {x.shortWhy.length > 0 && <Text style={[s.sub, { color: C.red }]}>Short on shelf: {x.shortWhy.map((r) => `${r.reason} ${r.qty}`).join(' · ')}</Text>}
          <Row k="= Closing stock" v={`${g.closing}`} big />
          {g.countValue < 0 ? <Text style={[s.sub, { color: C.red }]}>Shelf count short by {inr(-g.countValue)} at landing price.</Text> : null}
          <Text style={s.sub}>Closing stock value (landing price): {inr(g.value)}</Text>
          {!x.shelf && <Text style={[s.sub, { color: '#8A5A0B' }]} onPress={go}>Shelf not counted today. Count it first: Final stock on shelf ›</Text>}
        </Section>

        <Section icon="cash-outline" title="Money">
          <Row k={`Sales (${x.orders} bill${x.orders === 1 ? "" : "s"})`} v={inr(x.sales)} />
          {x.returns ? <Row k="− Returns credited" v={inr(x.returns)} tone={C.red} /> : null}
          <Row k="Collected: Cash" v={inr(x.cash)} tone={C.green} />
          <Row k="Collected: UPI" v={inr(x.upi)} tone={C.green} />
          {x.bank ? <Row k="Collected: Cheque / bank" v={inr(x.bank)} tone={C.green} /> : null}
          <Row k="Total collected" v={inr(x.collected)} big />
          <Row k="Cash to hand over" v={inr(x.cash)} big />
          <Row k="All dues at end of day" v={inr(x.duesEnd)} tone={C.red} />
          <Row k="Profit (costed sales)" v={inr(x.profit)} tone={x.profit < 0 ? C.red : C.green} />
        </Section>

        {x.points.length > 0 && (
          <Section icon="bus-outline" title="Stock point &amp; vans">
            {x.points.map((p) => (
              <View key={p.name} style={{ paddingVertical: 6, borderTopWidth: 1, borderTopColor: C.line }}>
                <Row k={p.name} v={inr(p.sales)} big />
                <Text style={s.sub}>out {p.loaded} · kept {p.kept} · back {p.back}{p.onVan ? ` · still on van ${p.onVan}` : ''} · {p.delivered}/{p.orders} delivered · collected {inr(p.collected)}</Text>
              </View>
            ))}
          </Section>
        )}

        <Btn kind="ghost" icon="business-outline" title="GCMMF balance & crates ›" onPress={() => navigation.navigate('GcmmfAccount')} />
        {d.closed ? (
          <View style={[s.card, { backgroundColor: C.greenSoft, borderColor: '#BFE0CB', gap: 6 }]}>
            <View style={s.row}><Ionicons name="lock-closed" size={20} color={C.green} /><Text style={[s.h2, { color: C.green }]}>Day closed</Text></View>
            <Text style={s.t}>by {d.closed.by_name || 'admin'} on {new Date(d.closed.closed_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</Text>
            {changed && <Text style={{ color: C.red, fontWeight: '700' }}>Changed after closing (admin correction): at closing sales were {inr(snap!.sales ?? 0)}, collected {inr(snap!.collected ?? 0)}.</Text>}
            {db.isAdmin() && <Btn kind="ghost" icon="lock-open-outline" title="Reopen this day (admin)" onPress={reopen} />}
          </View>
        ) : db.isOps() ? (
          <Btn icon="lock-closed-outline" title="Close this day" onPress={close} />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

export function Section({ icon, title, children }: { icon: keyof typeof Ionicons.glyphMap; title: string; children: React.ReactNode }) {
  return (
    <View style={[s.card, { gap: 6 }]}>
      <View style={s.row}><Ionicons name={icon} size={20} color={C.blue} /><Text style={s.h2}>{title}</Text></View>
      {children}
    </View>
  );
}
export const Row = ({ k, v, tone, big }: { k: string; v: string; tone?: string; big?: boolean }) => (
  <View style={[s.row, { justifyContent: 'space-between' }]}>
    <Text style={[s.t, big && { fontWeight: '800' }]}>{k}</Text>
    <Text style={[s.t, s.num, { fontWeight: big ? '800' : '600', color: tone ?? C.ink }]}>{v}</Text>
  </View>
);
