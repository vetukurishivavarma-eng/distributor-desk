import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, useData } from '../ui';
import { inr, groupOf, packTag } from '../logic';
import DateBar from './DateBar';

const r3 = (n: number) => Math.round(n * 1000) / 1000;
/** 40 packets with 12 a crate -> "3 cr + 4"; nothing to say for loose items. */
const crt = (n: number, per: number) => {
  if (!(per > 1) || n <= 0) return '';
  const c = Math.floor(r3(n / per)), l = r3(n - c * per);
  return `${c} cr${l ? ` + ${l}` : ''}`;
};
const ddmm = (k: string | null) => (k ? k.slice(8, 10) + '-' + k.slice(5, 7) : '');

/**
 * The dashboard (client 5-Dec-2026), for admin, ops, the investor and the Uttamam stock point: the day's money (sales, collected, pending
 * older + today, bank, cash in hand, GCMMF balance, crates) and the Uttamam stock point stock of every product.
 * Uttamam stock point = morning physical count - all routes - counter sales + returned + leaked packets (see db.stockPointBoard).
 */
export function Dashboard({ navigation }: { navigation: any }) {
  const [d] = useData(() => { const day = db.workDay(); return { day, m: db.dashMoney(day), b: db.stockPointBoard(day), pl: db.dayTally(day).pl }; });
  const m = d.m, today = db.dayKey(d.day);
  const bal = (v: number | null, k: string | null, money = true) => (v == null ? 'Not typed' : (money ? inr(v) : String(v)));
  const old = (k: string | null) => (k && k !== today ? `as on ${ddmm(k)}` : undefined);
  const fresh = d.b.rows.filter((x) => groupOf(x.category) === 'fresh' || x.total !== 0 || x.held !== 0);
  const money = !db.isStockUser(); // the Uttamam stock point login sees stock only, no money (client 6-Dec-2026)
  return (
    <View style={{ gap: 10 }}>
      {money && <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>
        <Tile label="Book profit today" value={inr(d.pl.book)} tone={d.pl.book < 0 ? C.red : C.green} onPress={() => navigation.navigate('DayTally')} />
        <Tile label="Realised profit today" value={inr(d.pl.realised)} tone={d.pl.realised < 0 ? C.red : C.green} onPress={() => navigation.navigate('DayTally')} />
        <Tile label="Sales" value={inr(m.sales)} />
        <Tile label="Collected" value={inr(m.collected)} tone={C.green} />
        <Tile label="Pending · old" value={inr(m.pendingOld)} tone={m.pendingOld > 0 ? '#8A5A0B' : C.ink} onPress={() => navigation.navigate('Dues', { tab: 'prev' })} />
        <Tile label="Pending · today" value={inr(m.pendingToday)} tone={m.pendingToday > 0 ? '#8A5A0B' : C.ink} onPress={() => navigation.navigate('Dues', { tab: 'today' })} />
        <Tile label="Bank balance" value={bal(m.bank, m.bankDay)} sub={old(m.bankDay)} />
        <Tile label="Cash in hand" value={bal(m.cash, m.cashDay)} sub={old(m.cashDay)} />
        <Tile label="GCMMF balance" value={bal(m.gcmmf, m.gcmmfDay)} sub={old(m.gcmmfDay)} />
        <Tile label="Crate balance" value={m.crates == null ? 'Not typed' : `${m.crates} crates`} sub={[old(m.cratesDay), m.shopCrates ? `${m.shopCrates} with shops` : ''].filter(Boolean).join(' · ') || undefined} />
      </View>}
      {money && (m.bank == null || m.cash == null || m.gcmmf == null) && <Text style={s.sub}>Bank, cash and GCMMF balance come from Close the day (Enter money).</Text>}

      <View style={[s.card, { gap: 6 }]}>
        <View style={s.row}>
          <Ionicons name="cube-outline" size={20} color={C.blue} />
          <Text style={[s.h2, { flex: 1 }]}>Uttamam stock point stock</Text>
          <Pressable onPress={() => navigation.navigate('StockPointStock')} hitSlop={8} accessibilityRole="button">
            <Text style={{ color: C.blue, fontWeight: '700' }}>Full table ›</Text>
          </Pressable>
        </View>
        {!d.b.checked && <Text style={[s.sub, { color: '#8A5A0B' }]}>Morning check not saved yet: opening + GCMMF bill is used for now.</Text>}
        <View style={[s.row, { borderBottomWidth: 1, borderColor: C.line, paddingBottom: 4 }]}>
          <Text style={[s.label, { flex: 1 }]}>Product</Text>
          <Text style={[s.label, { width: 92, textAlign: 'right' }]}>Uttamam stock point</Text>
        </View>
        {d.b.totals.held > 0 && <Pressable onPress={() => navigation.navigate('LeakedStock')} accessibilityRole="button"><Text style={{ color: C.red, fontWeight: '700' }}>{d.b.totals.held} leaked packets held (kept apart, not for sale) ›</Text></Pressable>}
        {fresh.length ? fresh.map((x) => (
          <View key={x.id} style={[s.row, { paddingVertical: 3 }]}>
            <Text style={[s.t, { flex: 1, fontSize: 14 }]} numberOfLines={2}>{x.name}{packTag(x) ? <Text style={s.sub}> {packTag(x)}</Text> : null}</Text>
            <View style={{ width: 92, alignItems: 'flex-end' }}>
              <Text style={[s.t, s.num, { fontWeight: '800', color: x.sellable < 0 ? C.red : C.ink }]}>{x.sellable}</Text>
              {crt(x.sellable, x.per_crate) ? <Text style={[s.sub, { fontSize: 11 }]}>{crt(x.sellable, x.per_crate)}</Text> : null}
              {x.held ? <Text style={[s.sub, { fontSize: 11, color: C.red }]}>+{x.held} leaked held</Text> : null}
            </View>
          </View>
        )) : <Text style={s.sub}>No stock yet.</Text>}
        <View style={[s.row, { borderTopWidth: 1, borderColor: C.line, paddingTop: 6 }]}>
          <Text style={[s.t, { flex: 1, fontWeight: '800' }]}>Total good {d.b.totals.held ? <Text style={[s.sub, { color: C.red }]}>(+{d.b.totals.held} leaked held = {d.b.totals.physical} physical)</Text> : null}</Text>
          <Text style={[s.t, s.num, { fontWeight: '800' }]}>{d.b.totals.sellable} pkts{money ? ` · ${inr(d.b.value)}` : ''}</Text>
        </View>
      </View>
    </View>
  );
}

function Tile({ label, value, sub, tone = C.ink, onPress }: { label: string; value: string; sub?: string; tone?: string; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={[s.card, { flexBasis: '47%', flexGrow: 1, paddingVertical: 10, gap: 2 }]} accessibilityLabel={`${label}: ${value}`}>
      <Text style={[s.label, { fontSize: 12 }]}>{label}</Text>
      <Text style={[{ fontSize: 18, fontWeight: '800', color: value === 'Not typed' ? C.sub : tone }, s.num]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      {sub ? <Text style={[s.sub, { fontSize: 11 }]}>{sub}</Text> : null}
    </Pressable>
  );
}

const COLS = [
  ['opening', 'Opening'], ['morning', 'Morning count'], ['routes', '− Routes'], ['counter', '− Uttamam stock point sale'], ['returned', '+ Returned'], ['fromGcmmf', '+ From GCMMF (leaked replaced)'],
  ['sellable', '= Good stock (for sale)'], ['held', '+ Leaked held'], ['physical', '= Physical stock'], ['closing', 'Closing → next day opening'],
] as const;

/** Every product, how its Uttamam stock point stock is made, and the closing that becomes the next day's opening. */
export default function StockPointStock() {
  const [d] = useData(() => { const day = db.workDay(); return { day, b: db.stockPointBoard(day) }; });
  const W = 74;
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        <DateBar />
        <Text style={s.sub}>Good stock = morning physical count − all routes − Uttamam stock point sales + returned + good packets GCMMF gave back for leaked ones. Leaked packets held stay in the physical stock (kept apart, not for sale) until sent to GCMMF or destroyed: physical stock = good + leaked held. Closing (good packets) is the final shelf count when saved, else the good stock; it is the next day's opening.</Text>
        <ScrollView horizontal>
          <View>
            <View style={[s.row, { gap: 0, borderBottomWidth: 1, borderColor: C.line, paddingBottom: 6, alignItems: 'flex-end' }]}>
              <Text style={[s.label, { width: 150 }]}>Product</Text>
              {COLS.map(([k, t]) => <Text key={k} style={[s.label, { width: W, textAlign: 'right', fontSize: 11 }]}>{t}</Text>)}
            </View>
            {d.b.rows.map((x) => (
              <View key={x.id} style={[s.row, { gap: 0, paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }]}>
                <Text style={[s.t, { width: 150, fontSize: 13 }]} numberOfLines={3}>{x.name}{packTag(x) ? ` ${packTag(x)}` : ''}</Text>
                {COLS.map(([k]) => (
                  <View key={k} style={{ width: W, alignItems: 'flex-end' }}>
                    <Text style={[s.num, { fontSize: 14, fontWeight: k === 'physical' || k === 'closing' ? '800' : '500', color: k === 'held' && x[k] ? C.red : (x[k] as number) < 0 ? C.red : C.ink }]}>{x[k]}</Text>
                    {k === 'morning' && !x.checked ? <Text style={[s.sub, { fontSize: 10 }]}>not checked</Text> : null}
                    {k === 'closing' && x.finalCounted ? <Text style={[s.sub, { fontSize: 10, color: C.green }]}>counted</Text> : null}
                  </View>
                ))}
              </View>
            ))}
            <View style={[s.row, { gap: 0, paddingVertical: 8 }]}>
              <Text style={[s.t, { width: 150, fontWeight: '800' }]}>Total</Text>
              {COLS.map(([k]) => <Text key={k} style={[s.num, { width: W, textAlign: 'right', fontWeight: '800' }]}>{d.b.totals[k]}</Text>)}
            </View>
          </View>
        </ScrollView>
        {!db.isStockUser() && <Text style={s.sub}>Stock value (landing price, without leaked): {inr(d.b.value)}</Text>}
      </ScrollView>
    </SafeAreaView>
  );
}
