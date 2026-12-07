import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, useData, Pill } from '../ui';
import { packTag } from '../logic';

const hm = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

/**
 * One product's orders for a day, shop by shop (1.38.6, client 7-Dec-2026: "where can we see the Taaza orders placed by all
 * retailers"). Opened from Home "Today's orders vs stock". By route; a shop's new orders under its order 1; a new order with the same
 * quantity as order 1 is marked (maybe saved twice). Tap an order to open it (change or delete it).
 */
export default function ProductOrders({ navigation, route }: any) {
  const day: number = route.params?.day ?? db.workDay(), pid: number = route.params?.id;
  const [d] = useData(() => ({ p: db.products().find((x) => x.id === pid), o: db.productOrders(day, pid), vs: db.ordersVsStock(day).list.find((x) => x.id === pid) }), [day, pid]);
  if (!d.p) return null;
  const date = new Date(day).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        <View style={[s.card, { gap: 4 }]}>
          <Text style={s.h2}>{d.p.name}{packTag(d.p) ? <Text style={s.sub}> {packTag(d.p)}</Text> : null}</Text>
          <Text style={s.sub}>{date} orders · {d.o.shops} shop{d.o.shops === 1 ? '' : 's'}</Text>
          <Text style={[s.t, { fontSize: 22, fontWeight: '800' }]}>{d.o.qty} ordered</Text>
          {d.vs && <Text style={s.sub}>{d.vs.billed ? `billed ${d.vs.billed} · to bill ${d.vs.toBill} · ` : ''}in stock {d.vs.stock}{d.vs.short > 0 ? '' : ' · enough'}</Text>}
          {d.vs && d.vs.short > 0 && <Text style={{ color: C.red, fontWeight: '800' }}>{d.vs.short} short</Text>}
        </View>
        {d.o.same.length > 0 && (
          <View style={[s.card, { gap: 4, backgroundColor: C.butterSoft, borderColor: '#F0D9A8' }]}>
            <Text style={[s.t, { fontWeight: '800' }]}>Check: {d.o.same.length} new order{d.o.same.length === 1 ? '' : 's'} with the same quantity as order 1 ({d.o.sameQty} packets)</Text>
            <Text style={s.sub}>Maybe saved twice: {d.o.same.map((x) => x.name).join(', ')}. If so, tap the order marked below and delete it.</Text>
          </View>
        )}
        {d.o.routes.map((r) => (
          <View key={r.route} style={[s.card, { gap: 2 }]}>
            <View style={[s.row, { justifyContent: 'space-between', paddingBottom: 4 }]}>
              <Text style={[s.h2, { flex: 1 }]}>{r.route}</Text>
              <Text style={s.sub}>{r.shops} shop{r.shops === 1 ? '' : 's'}  </Text>
              <Text style={[s.t, s.num, { fontWeight: '800' }]}>{r.qty}</Text>
            </View>
            {r.list.map((x) => (
              <Pressable key={`${x.id}-${x.n}`} onPress={() => navigation.navigate('NewOrder', { request: day, retailerId: x.id, order: x.n })} accessibilityRole="button"
                style={[s.row, { gap: 8, paddingVertical: 6, borderTopWidth: 1, borderColor: C.line, paddingLeft: x.n > 1 ? 16 : 0 }]}>
                {x.n > 1 && <Ionicons name="return-down-forward" size={16} color="#8A5A0B" />}
                <View style={{ flex: 1 }}>
                  <Text style={[s.t, { fontSize: 14, fontWeight: x.n > 1 ? '400' : '700' }]} numberOfLines={1}>{x.n > 1 ? `New order ${x.n - 1}` : x.name}</Text>
                  {(x.n > 1 || x.area) ? <Text style={s.sub} numberOfLines={1}>{x.n > 1 ? `added ${hm(x.at)}${x.by ? ` by ${x.by}` : ''}` : x.area}</Text> : null}
                  {(x.same || x.billed) && <View style={[s.row, { gap: 6, marginTop: 2 }]}>
                    {x.same && <Pill tone="butter" text="Same as order 1" />}
                    {x.billed && x.n === 1 && <Pill tone="green" text="Billed" />}
                  </View>}
                </View>
                <Text style={[s.t, s.num, { fontWeight: '800', fontSize: 16 }]}>{x.qty}</Text>
              </Pressable>
            ))}
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}
