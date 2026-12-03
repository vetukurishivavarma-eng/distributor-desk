import React, { useState } from 'react';
import { Alert, FlatList, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, useData, ask } from '../ui';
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
  const fromStanding = async () => {
    if (!(await ask('Start from standing orders?', `Every shop due on ${dayLabel(day)} that has a standing order and no request yet gets its standing order as its request. Then change only the shops that asked for something different.`, 'Fill'))) return;
    try { const n = db.requestsFromStanding(day); Alert.alert('Done', `${n} shop${n === 1 ? '' : 's'} filled from standing orders.`); }
    catch (e: any) { Alert.alert('Not done', e.message); }
  };
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <FlatList data={d.shops} keyExtractor={(r) => String(r.id)} contentContainerStyle={{ padding: 16, gap: 8 }}
        ListHeaderComponent={<View style={{ gap: 10, marginBottom: 4 }}>
          <Text style={s.sub}>What shops ask for, for the delivery day. They add up into the GCMMF indent; each shop's bill that day starts from its request.</Text>
          <DeliveryDay day={day} setDay={setDay} />
          {db.isOps() && <Btn icon="add-circle" kind="butter" title="Add / change a shop's request" onPress={() => navigation.navigate('NewOrder', { request: day })} />}
          {db.isOps() && <Btn small kind="ghost" icon="repeat-outline" title="Start from standing orders" onPress={fromStanding} />}
          <Btn icon="document-text-outline" title={`GCMMF indent for ${dayLabel(day)} ›`} onPress={() => navigation.navigate('Indent', { day })} />
          <Text style={s.label}>{d.shops.length} shop{d.shops.length === 1 ? '' : 's'} asked</Text>
        </View>}
        ListEmptyComponent={<Text style={s.sub}>No requests for {dayLabel(day)} yet.</Text>}
        renderItem={({ item: r }) => (
          <Pressable onPress={() => navigation.navigate('NewOrder', { request: day, retailerId: r.id })} style={[s.card, s.row]}>
            <Ionicons name="storefront-outline" size={20} color={C.blue} />
            <View style={{ flex: 1 }}>
              <Text style={s.t} numberOfLines={1}>{r.name}</Text>
              <Text style={s.sub} numberOfLines={1}>{[r.route, r.area].filter(Boolean).join(' · ')}</Text>
            </View>
            <Text style={[s.sub, s.num]}>{r.items} item{r.items === 1 ? '' : 's'} · {Math.round(r.packets * 1000) / 1000} pkts</Text>
          </Pressable>
        )} />
    </SafeAreaView>
  );
}
