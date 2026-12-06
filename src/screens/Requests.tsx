import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, useData } from '../ui';
import { DAY, dayStart } from '../logic';
import { Chip } from './Retailers';

export const dayLabel = (ms: number) => new Date(ms).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
/** Today / Tomorrow / Day after chips for a delivery date (requests are taken the day before). */
export function DeliveryDay({ day, setDay }: { day: number; setDay: (d: number) => void }) {
  const t0 = dayStart(Date.now());
  return (
    <View style={[s.row, { gap: 8, flexWrap: 'wrap' }]}>
      {[['Today', t0], ['Tomorrow', t0 + DAY], ['Day after', t0 + 2 * DAY]].map(([l, ms]) => (
        <Chip key={l as string} on={day === ms} text={`${l} · ${dayLabel(ms as number)}`} onPress={() => setDay(ms as number)} />
      ))}
    </View>
  );
}

const hm = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

/**
 * Orders for a delivery day (client 6-Dec-2026). Taken the night before, after the closing count (order 1 per shop: its standing order
 * until changed). On the day they show again to change; a NEW order (morning exception, new shop) is added apart as order 2, 3... and
 * never changes order 1. All of a shop's orders add up into its bill that day and into the GCMMF indent.
 */
export default function Requests({ navigation, route }: any) {
  const [day, setDay] = useState<number>(route.params?.day ?? dayStart(Date.now()) + DAY);
  const [d] = useData(() => ({ rows: db.requestShops(day), conf: db.ordersConfirmed(day) }), [day]);
  const first = d.rows.filter((r) => r.n === 1), extra = d.rows.filter((r) => r.n > 1);
  const ops = db.isOps();
  const row = (r: (typeof d.rows)[number]) => (
    <Pressable key={`${r.id}-${r.n}`} onPress={() => navigation.navigate('NewOrder', { request: day, retailerId: r.id, order: r.n })} style={[s.card, s.row]}>
      <Ionicons name={r.n > 1 ? 'add-circle-outline' : 'storefront-outline'} size={20} color={r.n > 1 ? '#8A5A0B' : C.blue} />
      <View style={{ flex: 1 }}>
        <Text style={s.t} numberOfLines={1}>{r.name}{r.n > 1 ? `  · new order ${r.n - 1}` : ''}</Text>
        <Text style={s.sub} numberOfLines={1}>{r.n > 1 ? `added ${hm(r.at)}${r.by ? ` by ${r.by}` : ''}` : [r.route, r.area].filter(Boolean).join(' · ')}</Text>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        <Text style={[s.sub, s.num]}>{r.items} item{r.items === 1 ? '' : 's'} · {r.packets} pkts</Text>
        {r.n === 1 && <Text style={{ fontSize: 12, fontWeight: '700', color: r.asked ? '#8A5A0B' : C.sub }}>{r.asked ? 'changed' : 'standing order'}</Text>}
        {ops && r.n === 1 && <Text onPress={() => navigation.navigate('NewOrder', { request: day, retailerId: r.id, order: 'new' })} suppressHighlighting
          style={{ fontSize: 12, fontWeight: '700', color: C.blue, paddingTop: 4 }}>+ new order</Text>}
      </View>
    </Pressable>
  );
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 8 }}>
        <DeliveryDay day={day} setDay={setDay} />
        <Text style={s.sub}>Orders for {dayLabel(day)}: taken the night before (each shop starts from its standing order). Tap a shop to change its order. A new order on the day is kept apart and does not change the first one. Everything adds up into the shop's bill and the GCMMF indent.</Text>
        {ops && <Btn icon="logo-whatsapp" kind="wa" title="Paste the order from WhatsApp" onPress={() => navigation.navigate('PasteOrders', { day })} />}
        <Btn icon="document-text-outline" title={`GCMMF indent for ${dayLabel(day)} ›`} onPress={() => navigation.navigate('Indent', { day })} />
        <Text style={[s.h2, { marginTop: 6 }]}>Orders ({first.length} shop{first.length === 1 ? '' : 's'} · {first.filter((x) => x.asked).length} changed)</Text>
        {first.length ? first.map(row) : <Text style={s.sub}>No shop is due on {dayLabel(day)} with a standing order.</Text>}
        {ops && <Pressable onPress={() => navigation.navigate('NewOrder', { request: day })} hitSlop={8} style={{ paddingVertical: 8 }}>
          <Text style={{ color: C.blue, fontWeight: '700' }}>Another shop (not due that day) ›</Text>
        </Pressable>}
        <View style={[s.row, { marginTop: 10 }]}>
          <Text style={[s.h2, { flex: 1 }]}>New orders ({extra.length})</Text>
          {ops && <Btn small icon="add" title="Add a new order" onPress={() => navigation.navigate('NewOrder', { request: day, order: 'new' })} />}
        </View>
        <Text style={s.sub}>Morning exceptions and new orders for {dayLabel(day)}, kept apart from the orders above.</Text>
        {extra.length ? extra.map(row) : <Text style={s.sub}>No new orders.</Text>}

        <View style={[s.card, { gap: 8, marginTop: 10, borderColor: d.conf && !d.conf.changed ? '#BFE3C9' : '#F2D9A6', backgroundColor: d.conf && !d.conf.changed ? '#EEF8F1' : '#FFF6E5' }]}>
          <Text style={[s.h2, { color: d.conf && !d.conf.changed ? C.green : '#8A5A0B' }]}>
            {d.conf && !d.conf.changed ? `Confirmed ✓ ${hm(d.conf.at)}${d.conf.by ? ` by ${d.conf.by}` : ''}` : d.conf?.changed ? 'Changed after confirming: confirm again' : 'Not yet confirmed'}
          </Text>
          <Text style={s.sub}>When all the orders for {dayLabel(day)} are taken, confirm them: the Uttamam stock point then gets the packing list for the autos. Until then it shows "not yet confirmed".</Text>
          {ops && <Btn icon="checkmark-done" kind="primary" title={d.conf && !d.conf.changed ? `Confirm again for ${dayLabel(day)}` : `Confirm orders for ${dayLabel(day)}`}
            onPress={() => { try { db.confirmOrders(day); } catch (e: any) { Alert.alert('Not confirmed', e.message); } }} />}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
