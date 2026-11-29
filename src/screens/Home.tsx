import React from 'react';
import { ScrollView, Text, View, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, useData, Btn } from '../ui';
import { inr, MAIN_POINT } from '../logic';
import DateBar from './DateBar';

/**
 * The day, in the order it happens (like a day in Tally): GCMMF bill -> orders -> vans -> deliveries -> money -> close the day.
 * Everything is for the WORKING date shown at the top. Big buttons, few words.
 */
export default function Home({ navigation }: any) {
  const [d] = useData(() => {
    const day = db.workDay(), book = db.dayBook(day), rs = db.retailers();
    const ops = db.isOps(), sp = ops ? db.stockPointsDay(day) : null;
    return {
      biz: db.getBiz(), day, book, ops, sp, closed: !!db.dayClosed(day),
      collected: book.modes.reduce((a, m) => a + m.t, 0),
      outstanding: rs.reduce((a, r) => a + Math.max(r.due, 0), 0),
      assigned: ops ? db.dispatchOrders(day).filter((o) => o.assigned_to > 0).length : 0,
      products: db.productCount(), shops: rs.length,
    };
  });
  const go = (screen: string, params?: object) => navigation.navigate(screen, params);
  const T = d.sp?.total, G = d.sp?.godown;
  const direct = d.sp?.points.find((p) => p.name === MAIN_POINT)?.orders ?? 0;

  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      <ScrollView contentContainerStyle={s.pad}>
        <Text style={[s.h1, { fontSize: 24 }]} numberOfLines={1}>{d.biz.name}</Text>
        <DateBar />

        <View style={s.row}>
          {d.ops && <Big label="Sales" value={inr(d.book.sales)} />}
          <Big label="Collected" value={inr(d.collected)} tone={C.green} />
          <Big label="To collect" value={inr(d.outstanding)} tone={d.outstanding > 0 ? C.red : C.ink} onPress={() => go('Tabs', { screen: 'Retailers' })} />
        </View>

        {d.ops && (d.products === 0 || d.shops === 0) && (
          <View style={[s.card, { backgroundColor: C.butterSoft, borderColor: '#F0D9A8', gap: 10 }]}>
            <Text style={s.h2}>First: load your lists</Text>
            {d.products === 0 && <Btn icon="pricetags-outline" title="1. Fresh milk & curd list" onPress={() => go('Import', { kind: 'products', group: 'fresh' })} />}
            {d.products === 0 && <Btn icon="pricetags-outline" kind="ghost" title="2. Packaged dairy price list" onPress={() => go('Import', { kind: 'products', group: 'dairy' })} />}
            {d.shops === 0 && <Btn icon="people-outline" kind={d.products ? 'primary' : 'ghost'} title="3. Retailer list" onPress={() => go('Import', { kind: 'retailers' })} />}
          </View>
        )}

        {d.ops && T && G ? (
          <>
            <Step n={1} icon="document-text-outline" title="GCMMF bill (purchase)" done={G.received > 0}
              sub={G.received ? `${G.received} packets received` : 'Scan or upload the bill, add it to stock'} onPress={() => go('Bills')} />
            <Step n={2} icon="cart-outline" title="Sales to shops" done={d.book.orders > 0}
              sub={d.book.orders ? `${d.book.orders} bills · ${inr(d.book.sales)}` : 'Standing orders by route, or a new bill'} onPress={() => go('Route')} />
            <Btn icon="add-circle" kind="butter" title="New bill for a shop" onPress={() => go('NewOrder', {})} style={{ paddingVertical: 16 }} />
            <View style={s.row}>
              <Btn small kind="ghost" icon="time-outline" title="Previous day bill" onPress={() => go('NewOrder', { prevDay: true })} style={{ flex: 1 }} />
              <Btn small kind="ghost" icon="wallet-outline" title="Previous dues" onPress={() => go('PrevDues')} style={{ flex: 1 }} />
            </View>
            <Step n={3} icon="bus-outline" title="Load the vans" done={T.orders > 0 && d.assigned >= T.orders - direct}
              sub={T.orders ? `${d.assigned} of ${T.orders - direct} van bills given to a driver` : 'After the bills'} onPress={() => go('Dispatch')} />
            <Step n={4} icon="checkmark-done-outline" title="Deliveries & returns" done={T.orders > 0 && T.delivered === T.orders}
              sub={T.orders ? `${T.delivered}/${T.orders} delivered · ${T.back} packets back` : 'After loading'} onPress={() => go('StockPoints')} />
            <Step n={5} icon="wallet-outline" title="Collections" done={false}
              sub={`${inr(d.collected)} collected · ${inr(d.outstanding)} still to collect`} onPress={() => go('Reports', { tab: 'Day book' })} />
            <Step n={6} icon={d.closed ? 'lock-closed' : 'lock-closed-outline'} title="Close the day" done={d.closed}
              sub={d.closed ? 'Closed. Tap to see the day.' : 'Check stock and cash, then close'} onPress={() => go('DayClose')} />
          </>
        ) : null}

        {!d.ops && <>
          <Btn icon="bicycle-outline" kind="butter" title="My deliveries" onPress={() => go('MyDeliveries')} style={{ paddingVertical: 18 }} />
          <Btn icon="map-outline" title="Today's route" onPress={() => go('Route')} style={{ paddingVertical: 18 }} />
        </>}
      </ScrollView>
    </SafeAreaView>
  );
}

function Big({ label, value, tone = C.ink, onPress }: { label: string; value: string; tone?: string; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={[s.card, { flex: 1, paddingVertical: 12, gap: 2 }]}>
      <Text style={[s.label, { fontSize: 12 }]}>{label}</Text>
      <Text style={[{ fontSize: 19, fontWeight: '800', color: tone }, s.num]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
    </Pressable>
  );
}

/** One step of the day: a big tappable card with its number (a tick when done), what it is, and where it stands. */
function Step({ n, icon, title, sub, done, onPress }: { n: number; icon: keyof typeof Ionicons.glyphMap; title: string; sub: string; done: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`Step ${n}: ${title}. ${sub}`}
      style={({ pressed }) => [s.card, s.row, { paddingVertical: 16, gap: 14, opacity: pressed ? 0.75 : 1, borderColor: done ? '#BFE0CB' : C.line }]}>
      <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: done ? C.greenSoft : C.blueSoft }}>
        {done ? <Ionicons name="checkmark" size={24} color={C.green} /> : <Text style={{ color: C.blue, fontWeight: '800', fontSize: 18 }}>{n}</Text>}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={s.row}><Ionicons name={icon} size={20} color={C.ink} /><Text style={{ fontSize: 18, fontWeight: '800', color: C.ink }}>{title}</Text></View>
        <Text style={[s.sub, { fontSize: 15 }]} numberOfLines={2}>{sub}</Text>
      </View>
      <Ionicons name="chevron-forward" size={22} color={C.sub} />
    </Pressable>
  );
}
