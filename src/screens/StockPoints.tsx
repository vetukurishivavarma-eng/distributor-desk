import React, { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, useData, Pill, Grid } from '../ui';
import { dayStart, inr, MAIN_POINT, Point, packTag } from '../logic';
import { DayPicker } from './Reports';

const n = (x: number) => `${x}`;

/**
 * The main Uttamam stock point (godown) and each van (Ajay Van, Ganesh Auto, Murthy Auto...) side by side, with the total of all.
 * Goods leave the Uttamam stock point on the vans; whatever a shop does not keep comes back to the Uttamam stock point.
 */
export default function StockPoints({ navigation }: any) {
  const [day, setDay] = useState(db.workDay());
  const [open, setOpen] = useState<string | null>(null);
  const [d] = useData(() => ({ ...db.stockPointsDay(day), loc: db.pointLocation() }), [day]);
  const vans = d.points.filter((p) => p.name !== MAIN_POINT);
  const main = d.points.find((p) => p.name === MAIN_POINT)!;
  const g = d.godown;

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        <DayPicker day={day} setDay={setDay} />

        {/* all four together */}
        <View style={[s.card, { backgroundColor: C.blue, borderColor: C.blue, gap: 6 }]}>
          <Text style={[s.label, { color: '#BFD3E6' }]}>All stock points</Text>
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            <Big label="Sales" value={inr(d.total.sales)} />
            <Big label="Collected" value={inr(d.total.collected)} />
            <Big label="Dues" value={inr(d.total.dues)} />
          </View>
          <Text style={{ color: '#BFD3E6' }}>
            Packets: out {n(d.total.loaded)} · kept by shops {n(d.total.kept)} · back to Uttamam stock point {n(d.total.back)}{d.total.onVan ? ` · still on vans ${n(d.total.onVan)}` : ''}
          </Text>
        </View>

        {/* the godown */}
        <View style={[s.card, { gap: 6 }]}>
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            <View style={s.row}><Ionicons name="business-outline" size={20} color={C.blue} /><Text style={s.h2}>{MAIN_POINT}</Text></View>
            <Pill tone="blue" text={`${n(g.closing)} pkts now`} />
          </View>
          <Line k="Opening stock" v={n(g.opening)} />
          <Line k="+ Received (GCMMF bill)" v={n(g.received)} tone={C.green} />
          {g.adjusted ? <Line k={g.adjusted < 0 ? '− Stock corrections (admin)' : '+ Stock corrections (admin)'} v={n(Math.abs(g.adjusted))} tone={g.adjusted < 0 ? C.red : C.green} /> : null}
          {g.morning ? <Line k={g.morning < 0 ? `− ${db.returnStock()}: short` : `+ ${db.returnStock()}: extra`} v={n(Math.abs(g.morning))} tone={g.morning < 0 ? C.red : C.green} /> : null}
          <Line k="+ Came back from vans / shops (good)" v={n(g.back)} tone={C.green} />
          <Line k="− Went out (vans + counter)" v={n(g.out)} tone={C.red} />
          {g.damaged ? <Line k="− Damaged" v={n(g.damaged)} tone={C.red} /> : null}
          {g.counted ? <Line k={g.counted < 0 ? '− Short on shelf count' : '+ Extra on shelf count'} v={n(Math.abs(g.counted))} tone={g.counted < 0 ? C.red : C.green} /> : null}
          <Line k="= Closing stock" v={n(g.closing)} bold />
          {g.leaked ? <Line k="Leaked packets brought back (kept apart, not for sale)" v={n(g.leaked)} tone={C.red} /> : null}
          <Text style={s.sub}>Stock value at landing price: {inr(g.value)}</Text>
          {db.isAdmin() && <Pressable onPress={() => navigation.navigate('PickLocation', {})} hitSlop={6}>
            <Text style={{ color: C.blue, fontWeight: '700' }}>{d.loc ? 'Uttamam stock point location saved · correct ›' : 'Save Uttamam stock point location (vans start here) ›'}</Text>
          </Pressable>}
          {main.orders > 0 && <Text style={s.sub}>Direct / counter: {main.orders} order{main.orders === 1 ? '' : 's'} · {inr(main.sales)} · collected {inr(main.collected)}</Text>}
          <Pressable onPress={() => setOpen(open === MAIN_POINT ? null : MAIN_POINT)} hitSlop={6}>
            <Text style={{ color: C.blue, fontWeight: '700' }}>{open === MAIN_POINT ? 'Hide stock by product' : 'Stock by product ›'}</Text>
          </Pressable>
          {open === MAIN_POINT && (g.items.length ? g.items.map((x) => (
            <View key={x.name + x.unit} style={[s.row, { justifyContent: 'space-between', paddingVertical: 3 }]}>
              <Text style={[s.t, { flex: 1, fontSize: 14 }]} numberOfLines={1}>{x.name} <Text style={s.sub}>{packTag(x)}</Text></Text>
              <Text style={[s.t, s.num, { fontWeight: '700' }]}>{x.qty}</Text>
            </View>
          )) : <Text style={s.sub}>Nothing in stock.</Text>)}
          {open === MAIN_POINT && g.leakedItems.map((x) => (
            <View key={'L' + x.name + x.unit} style={[s.row, { justifyContent: 'space-between', paddingVertical: 3 }]}>
              <Text style={[s.t, { flex: 1, fontSize: 14 }]} numberOfLines={1}>{x.name} <Text style={s.sub}>{packTag(x)} · leaked</Text></Text>
              <Text style={[s.t, s.num, { fontWeight: '700', color: C.red }]}>{x.qty}</Text>
            </View>
          ))}
        </View>

        {/* the vans */}
        {vans.length === 0 && <Text style={s.sub}>No vans yet: give shops a route (Ajay Van, Ganesh Auto, Murthy Auto...) in their details or by importing the retailer list.</Text>}
        <Grid>{vans.map((p) => <Van key={p.name} p={p} open={open === p.name} toggle={() => setOpen(open === p.name ? null : p.name)}
          onRoute={() => navigation.navigate('Route', { route: p.name })} onMap={() => navigation.navigate('RoutePlan', { route: p.name })} />)}</Grid>
      </ScrollView>
    </SafeAreaView>
  );
}

function Van({ p, open, toggle, onRoute, onMap }: { p: Point; open: boolean; toggle: () => void; onRoute: () => void; onMap: () => void }) {
  const done = p.orders > 0 && p.delivered === p.orders;
  return (
    <View style={[s.card, { gap: 6 }]}>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <View style={s.row}><Ionicons name="bus-outline" size={20} color={C.blue} /><Text style={s.h2}>{p.name}</Text></View>
        <Pill tone={!p.orders ? 'blue' : done ? 'green' : 'butter'} text={p.orders ? `${p.delivered}/${p.orders} delivered` : 'No orders'} />
      </View>
      <Text style={s.sub}>{p.shops} shop{p.shops === 1 ? '' : 's'}{p.back ? ` · what came back (good or leaked) is in ${MAIN_POINT}` : ''}</Text>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <Small label="Out" value={n(p.loaded)} /><Small label="Kept" value={n(p.kept)} /><Small label="To Uttamam stock point" value={n(p.back)} /><Small label="On van" value={n(p.onVan)} warn={p.onVan > 0 && done} />
      </View>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <Small label="Sales" value={inr(p.sales)} /><Small label="Collected" value={inr(p.collected)} /><Small label="Dues" value={inr(p.dues)} />
      </View>
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <Pressable onPress={toggle} hitSlop={6}><Text style={{ color: C.blue, fontWeight: '700' }}>{open ? 'Hide products' : 'By product ›'}</Text></Pressable>
        <Pressable onPress={onMap} hitSlop={6}><Text style={{ color: C.blue, fontWeight: '700' }}>Route map ›</Text></Pressable>
        <Pressable onPress={onRoute} hitSlop={6}><Text style={{ color: C.blue, fontWeight: '700' }}>Shops ›</Text></Pressable>
      </View>
      {open && (p.rows.length ? p.rows.map((r) => (
        <View key={r.key} style={[s.row, { paddingVertical: 3 }]}>
          <Text style={[s.t, { flex: 1, fontSize: 14 }]} numberOfLines={1}>{r.name} <Text style={s.sub}>{packTag(r)}</Text></Text>
          <Text style={[s.sub, s.num]}>out {r.loaded} · kept {r.kept}{r.back ? ` · ${r.back} to Uttamam stock point` : ''}</Text>
        </View>
      )) : <Text style={s.sub}>Nothing went out on this van.</Text>)}
    </View>
  );
}

const Big = ({ label, value }: { label: string; value: string }) => (
  <View><Text style={{ color: '#BFD3E6', fontSize: 12 }}>{label}</Text><Text style={[{ color: '#fff', fontSize: 19, fontWeight: '800' }, s.num]}>{value}</Text></View>
);
const Small = ({ label, value, warn }: { label: string; value: string; warn?: boolean }) => (
  <View style={{ minWidth: 64 }}><Text style={s.sub}>{label}</Text><Text style={[s.t, s.num, { fontWeight: '700', color: warn ? C.red : C.ink }]}>{value}</Text></View>
);
const Line = ({ k, v, tone, bold }: { k: string; v: string; tone?: string; bold?: boolean }) => (
  <View style={[s.row, { justifyContent: 'space-between' }]}>
    <Text style={[s.t, bold && { fontWeight: '800' }]}>{k}</Text><Text style={[s.t, s.num, { fontWeight: bold ? '800' : '600', color: tone ?? C.ink }]}>{v}</Text>
  </View>
);
