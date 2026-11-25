import React from 'react';
import { ScrollView, Text, View, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, useData, Stat, Btn, Pill } from '../ui';
import { inr } from '../logic';
import { fmtDate } from '../files';

export default function Home({ navigation }: any) {
  const [d] = useData(() => {
    const rs = db.retailers();
    return {
      biz: db.getBiz(), t: db.today(), recent: db.recent(8), products: db.productCount(), shops: rs.length,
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

        <View style={s.row}>
          {db.isOps() && <Stat icon="cart-outline" label={`Sales today · ${d.t.orders}`} value={inr(d.t.sales)} />}
          <Stat icon="wallet-outline" label="Collected" value={inr(d.t.collected)} tone={C.green} />
        </View>
        {db.isOps() && <View style={s.row}>
          <Stat icon="trending-up-outline" label="Profit today" value={inr(d.t.profit)} tone={d.t.profit < 0 ? C.red : C.green} />
          <Stat icon="alert-circle-outline" label="Low stock" value={String(d.t.lowStock)} tone={d.t.lowStock ? C.red : C.ink} />
        </View>}

        {db.isOps() && (d.products === 0 || d.shops === 0) && (
          <View style={[s.card, { backgroundColor: C.butterSoft, borderColor: '#F0D9A8', gap: 10 }]}>
            <Text style={s.h2}>Set up in two steps</Text>
            <Text style={s.sub}>Import your GCMMF price list and your retailer list from Excel. They are shared with everyone who logs in.</Text>
            {d.products === 0 && <Btn icon="pricetags-outline" title="1. Import price list" onPress={() => navigation.navigate('Import', { kind: 'products' })} />}
            {d.shops === 0 && <Btn icon="people-outline" kind={d.products ? 'primary' : 'ghost'} title="2. Import retailers" onPress={() => navigation.navigate('Import', { kind: 'retailers' })} />}
          </View>
        )}

        {db.isOps() && <Btn icon="add-circle" kind="butter" title="New order" onPress={() => navigation.navigate('NewOrder', {})} />}
        {!db.isOps() && <Btn icon="bicycle-outline" kind="butter" title="My deliveries" onPress={() => navigation.navigate('MyDeliveries')} />}
        <View style={s.row}>
          <Btn style={{ flex: 1 }} icon="map-outline" title="Today's route" onPress={() => navigation.navigate('Route')} />
          {db.isOps() && <Btn style={{ flex: 1 }} kind="ghost" icon="bar-chart-outline" title="Reports" onPress={() => navigation.navigate('Reports')} />}
        </View>
        {db.isOps() && <View style={s.row}>
          <Btn style={{ flex: 1 }} kind="ghost" icon="document-text-outline" title="Bills" onPress={() => navigation.navigate('Bills')} />
          <Btn style={{ flex: 1 }} kind="ghost" icon="bicycle-outline" title="Dispatch" onPress={() => navigation.navigate('Dispatch')} />
        </View>}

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
