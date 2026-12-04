import React, { useState } from 'react';
import { Alert, FlatList, Pressable, Text, View } from 'react-native';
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

/**
 * Shops' requests for a delivery day, taken the day before (by phone / WhatsApp). They add up into the GCMMF indent, and each shop's
 * bill that day starts from its request.
 */
export default function Requests({ navigation, route }: any) {
  const [day, setDay] = useState<number>(route.params?.day ?? dayStart(Date.now()) + DAY);
  const [d] = useData(() => ({ shops: db.requestShops(day) }), [day]);
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <FlatList data={d.shops} keyExtractor={(r) => String(r.id)} contentContainerStyle={{ padding: 16, gap: 8 }}
        ListHeaderComponent={<View style={{ gap: 10, marginBottom: 4 }}>
          <Text style={s.sub}>Every shop due that day, with its standing order. A shop asked for something different? Tap it and change it. It all adds up into the GCMMF indent; each shop's bill that day starts from it.</Text>
          <DeliveryDay day={day} setDay={setDay} />
          {db.isOps() && <Btn icon="logo-whatsapp" kind="wa" title="Paste the order from WhatsApp" onPress={() => navigation.navigate('PasteOrders', { day })} />}
          <Btn icon="document-text-outline" title={`GCMMF indent for ${dayLabel(day)} ›`} onPress={() => navigation.navigate('Indent', { day })} />
          <Text style={s.label}>{d.shops.length} shop{d.shops.length === 1 ? '' : 's'} · {d.shops.filter((x) => x.asked).length} changed</Text>
        </View>}
        ListEmptyComponent={<Text style={s.sub}>No shop is due on {dayLabel(day)} with a standing order.</Text>}
        ListFooterComponent={db.isOps() ? <Pressable onPress={() => navigation.navigate('NewOrder', { request: day })} hitSlop={8} style={{ paddingVertical: 12 }}>
          <Text style={{ color: C.blue, fontWeight: '700' }}>Another shop (not due that day) ›</Text>
        </Pressable> : null}
        renderItem={({ item: r }) => (
          <Pressable onPress={() => navigation.navigate('NewOrder', { request: day, retailerId: r.id })} style={[s.card, s.row]}>
            <Ionicons name="storefront-outline" size={20} color={C.blue} />
            <View style={{ flex: 1 }}>
              <Text style={s.t} numberOfLines={1}>{r.name}</Text>
              <Text style={s.sub} numberOfLines={1}>{[r.route, r.area].filter(Boolean).join(' · ')}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={[s.sub, s.num]}>{r.items} item{r.items === 1 ? '' : 's'} · {r.packets} pkts</Text>
              <Text style={{ fontSize: 12, fontWeight: '700', color: r.asked ? '#8A5A0B' : C.sub }}>{r.asked ? 'changed' : 'standing order'}</Text>
            </View>
          </Pressable>
        )} />
    </SafeAreaView>
  );
}
