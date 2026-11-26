import React from 'react';
import { ScrollView, Text, View, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, useData, Stat, Btn, Pill } from '../ui';
import { dayStart, inr, MAIN_POINT } from '../logic';
import { fmtDate } from '../files';

export default function Home({ navigation }: any) {
  const [d] = useData(() => {
    const rs = db.retailers();
    return {
      biz: db.getBiz(), t: db.today(), recent: db.recent(8), products: db.productCount(), shops: rs.length,
      sp: db.isOps() ? db.stockPointsDay(dayStart(Date.now())) : null,
      assigned: db.isOps() ? db.dispatchOrders(dayStart(Date.now())).filter((o) => o.assigned_to > 0).length : 0,
      outstanding: rs.reduce((a, r) => a + Math.max(r.due, 0), 0),
      top: rs.filter((r) => r.due > 0).sort((a, b) => b.due - a.due).slice(0, 5),
    };
  });
  const hr = new Date().getHours();
  const hello = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      <ScrollView contentContainerStyle={s.pad}>
        <View style={{ marginTop: 4, marginBottom: 4 }}>
          <Text style={s.sub}>{hello}</Text>
          <Text style={s.h1} numberOfLines={1}>{d.biz.name}</Text>
        </View>

        <View style={[s.card, { backgroundColor: C.blue, borderColor: C.blue, gap: 4 }]}>
          <Text style={[s.label, { color: '#BFD3E6' }]}>Total to collect</Text>
          <Text style={[{ fontSize: 34, fontWeight: '800', color: '#fff' }, s.num]}>{inr(d.outstanding)}</Text>
          <Text style={{ color: '#BFD3E6' }}>{d.top.length ? `across ${d.shops} retailers` : 'Nothing pending. Nice.'}</Text>
        </View>

        {/* ops / admin: the day in the order it happens (bill -> orders -> vans -> deliveries -> money) */}
        {db.isOps() && d.sp && (() => {
          const T = d.sp.total, G = d.sp.godown;
          return (
            <View style={[s.card, { gap: 0, paddingVertical: 4 }]}>
              <Step n={1} icon="document-text-outline" title="Stock in: GCMMF bill" sub={G.received ? `${G.received} packets received today` : 'Add today\'s bill to stock'}
                done={G.received > 0} onPress={() => navigation.navigate('Bills')} />
              <Step n={2} icon="cart-outline" title="Orders" sub={d.t.orders ? `${d.t.orders} orders · ${inr(d.t.sales)}` : 'Standing orders by route, or a new order'}
                done={d.t.orders > 0} onPress={() => navigation.navigate('Route')} action={{ label: 'New', onPress: () => navigation.navigate('NewOrder', {}) }} />
              <Step n={3} icon="bus-outline" title="Dispatch to vans" sub={T.orders ? `${d.assigned} of ${T.orders} orders on a van` : 'After orders'}
                done={T.orders > 0 && d.assigned >= T.orders - (d.sp.points.find((p) => p.name === MAIN_POINT)?.orders ?? 0)} onPress={() => navigation.navigate('Dispatch')} />
              <Step n={4} icon="checkmark-done-outline" title="Deliveries & returns" sub={T.orders ? `${T.delivered}/${T.orders} delivered · ${T.back} packets back to stock point` : 'After dispatch'}
                done={T.orders > 0 && T.delivered === T.orders} onPress={() => navigation.navigate('StockPoints')} />
              <Step n={5} icon="wallet-outline" title="Collections" sub={`${inr(d.t.collected)} collected today · ${inr(d.outstanding)} to collect`}
                done={false} last onPress={() => navigation.navigate('Reports', { tab: 'Day book' })} />
            </View>
          );
        })()}

        {db.isOps() && d.sp && (
          <Pressable onPress={() => navigation.navigate('StockPoints')} style={[s.card, { gap: 6 }]} accessibilityRole="button">
            <View style={[s.row, { justifyContent: 'space-between' }]}>
              <Text style={s.h2}>Stock points</Text>
              <Text style={{ color: C.blue, fontWeight: '700' }}>Open ›</Text>
            </View>
            {d.sp.points.map((p) => (
              <View key={p.name} style={[s.row, { justifyContent: 'space-between', paddingVertical: 4, borderTopWidth: 1, borderTopColor: C.line }]}>
                <Text style={[s.t, { flex: 1 }]} numberOfLines={1}>{p.name}</Text>
                <Text style={[s.sub, s.num]}>{p.name === MAIN_POINT ? `${d.sp!.godown.closing} in stock` : `out ${p.loaded} · back ${p.back}`} · {inr(p.sales)}</Text>
              </View>
            ))}
            <View style={[s.row, { justifyContent: 'space-between', paddingTop: 4, borderTopWidth: 1, borderTopColor: C.line }]}>
              <Text style={[s.t, { fontWeight: '800' }]}>Total</Text>
              <Text style={[s.t, s.num, { fontWeight: '800' }]}>{inr(d.sp.total.sales)}</Text>
            </View>
          </Pressable>
        )}

        {db.isOps() && <View style={s.row}>
          <Stat icon="trending-up-outline" label="Profit today" value={inr(d.t.profit)} tone={d.t.profit < 0 ? C.red : C.green} />
          <Stat icon="alert-circle-outline" label="Low stock" value={String(d.t.lowStock)} tone={d.t.lowStock ? C.red : C.ink} />
        </View>}

        {db.isOps() && (d.products === 0 || d.shops === 0) && (
          <View style={[s.card, { backgroundColor: C.butterSoft, borderColor: '#F0D9A8', gap: 10 }]}>
            <Text style={s.h2}>Set up</Text>
            <Text style={s.sub}>Import your product lists and your retailer list from Excel. They are shared with everyone who logs in.</Text>
            {d.products === 0 && <Btn icon="pricetags-outline" title="1. Fresh milk & curd list" onPress={() => navigation.navigate('Import', { kind: 'products', group: 'fresh' })} />}
            {d.products === 0 && <Btn icon="pricetags-outline" kind="ghost" title="2. Packaged dairy price list" onPress={() => navigation.navigate('Import', { kind: 'products', group: 'dairy' })} />}
            {d.shops === 0 && <Btn icon="people-outline" kind={d.products ? 'primary' : 'ghost'} title="3. Retailer list" onPress={() => navigation.navigate('Import', { kind: 'retailers' })} />}
          </View>
        )}

        {/* delivery login */}
        {!db.isOps() && <>
          <View style={s.row}><Stat icon="wallet-outline" label="Collected today" value={inr(d.t.collected)} tone={C.green} /></View>
          <Btn icon="bicycle-outline" kind="butter" title="My deliveries" onPress={() => navigation.navigate('MyDeliveries')} />
          <Btn icon="map-outline" title="Today's route" onPress={() => navigation.navigate('Route')} />
        </>}

        {d.top.length > 0 && (
          <View style={[s.card, { gap: 2 }]}>
            <View style={[s.row, { justifyContent: 'space-between', marginBottom: 6 }]}>
              <Text style={s.h2}>Highest dues</Text>
              <Pressable onPress={() => navigation.navigate('Tabs', { screen: 'Retailers' })}><Text style={{ color: C.blue, fontWeight: '700' }}>See all</Text></Pressable>
            </View>
            {d.top.map((r) => (
              <Pressable key={r.id} onPress={() => navigation.navigate('Retailer', { id: r.id })}
                style={[s.row, { paddingVertical: 9, borderTopWidth: 1, borderTopColor: C.line }]}>
                <View style={{ flex: 1 }}>
                  <Text style={s.t} numberOfLines={1}>{r.name}</Text>
                  {r.area ? <Text style={s.sub}>{r.area}</Text> : null}
                </View>
                <Text style={[s.t, s.num, { color: C.red, fontWeight: '700' }]}>{inr(r.due)}</Text>
                <Ionicons name="chevron-forward" size={16} color={C.sub} />
              </Pressable>
            ))}
          </View>
        )}

        {d.recent.length > 0 && (
          <View style={[s.card, { gap: 2 }]}>
            <Text style={[s.h2, { marginBottom: 6 }]}>Recent activity</Text>
            {d.recent.map((a) => (
              <Pressable key={a.kind + a.id} onPress={() => navigation.navigate(a.kind === 'order' ? 'Order' : 'Retailer', { id: a.kind === 'order' ? a.id : a.retailer_id })}
                style={[s.row, { paddingVertical: 9, borderTopWidth: 1, borderTopColor: C.line }]}>
                <Ionicons name={a.kind === 'order' ? 'cube-outline' : 'cash-outline'} size={20} color={a.kind === 'order' ? C.blue : C.green} />
                <View style={{ flex: 1 }}>
                  <Text style={s.t} numberOfLines={1}>{a.shop}</Text>
                  <Text style={s.sub}>{a.kind === 'order' ? `Order #${a.id}` : 'Payment'} · {fmtDate(a.at)}</Text>
                </View>
                <Pill text={(a.kind === 'order' ? '' : '+ ') + inr(a.amount)} tone={a.kind === 'order' ? 'blue' : 'green'} />
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

/** One step of the day: number (or a tick when done), what it is, today's status, tap to open. */
function Step({ n, icon, title, sub, done, onPress, action, last }: { n: number; icon: keyof typeof Ionicons.glyphMap; title: string; sub: string; done: boolean;
  onPress: () => void; action?: { label: string; onPress: () => void }; last?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`Step ${n}: ${title}. ${sub}`}
      style={({ pressed }) => [s.row, { paddingVertical: 11, borderBottomWidth: last ? 0 : 1, borderBottomColor: C.line, opacity: pressed ? 0.7 : 1 }]}>
      <View style={{ width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: done ? C.greenSoft : C.blueSoft }}>
        {done ? <Ionicons name="checkmark" size={18} color={C.green} /> : <Text style={{ color: C.blue, fontWeight: '800' }}>{n}</Text>}
      </View>
      <View style={{ flex: 1 }}>
        <View style={s.row}><Ionicons name={icon} size={16} color={C.sub} /><Text style={[s.t, { fontWeight: '700' }]}>{title}</Text></View>
        <Text style={s.sub} numberOfLines={2}>{sub}</Text>
      </View>
      {action && <Btn small kind="butter" icon="add" title={action.label} onPress={action.onPress} />}
      <Ionicons name="chevron-forward" size={18} color={C.sub} />
    </Pressable>
  );
}
