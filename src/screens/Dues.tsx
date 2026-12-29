import React, { useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, useData } from '../ui';
import { inr } from '../logic';
import DateBar from './DateBar';
import { Chip } from './Retailers';

/**
 * Dues by shop for the working date, apart from Home (Home shows only the day's own figures):
 *  - This day: the day's bills still unpaid.
 *  - Older dues: what shops still owe from before this day (the day's payments clear the day's bill first, then these).
 *  - Milk / dairy (1.46.6): everything still owed at the end of the day, milk apart from dairy (db.duesMilkDairy).
 */
export default function Dues({ navigation, route }: any) {
  const [tab, setTab] = useState<'today' | 'prev' | 'kind'>(route.params?.tab ?? 'today');
  const [d] = useData(() => {
    const day = db.workDay(), all = db.duesSplitByShop(day), md = db.duesMilkDairy(day);
    if (!db.isDelivery()) return { day, rows: all, md: md.shops };
    const mine = db.myShops(day); // a delivery login: only the shops on the orders given to it
    return { day, rows: all.filter((r) => mine.has(r.id)), md: md.shops.filter((r) => mine.has(r.id)) };
  });
  if (tab === 'kind') return <MilkDairy navigation={navigation} rows={d.md} setTab={setTab} />;
  const rows = d.rows.filter((r) => (tab === 'today' ? r.today : r.prev) > 0).sort((a, b) => (tab === 'today' ? b.today - a.today : b.prev - a.prev));
  const total = rows.reduce((a, r) => a + (tab === 'today' ? r.today : r.prev), 0);
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <FlatList data={rows} keyExtractor={(r) => String(r.id)} contentContainerStyle={{ padding: 16, gap: 8 }}
        ListHeaderComponent={<View style={{ gap: 10, marginBottom: 4 }}>
          <DateBar />
          <View style={[s.row, { gap: 8 }]}>
            <Chip on={tab === 'today'} text="This day's bills" onPress={() => setTab('today')} />
            <Chip on={tab === 'prev'} text="Older dues" onPress={() => setTab('prev')} />
            <Chip on={false} text="Milk / dairy" onPress={() => setTab('kind')} />
          </View>
          <View style={[s.card, { gap: 2 }]}>
            <Text style={s.label}>{tab === 'today' ? "This day's bills still to collect" : 'Owed from before this day'}</Text>
            <Text style={[{ fontSize: 26, fontWeight: '800', color: total ? C.red : C.green }, s.num]}>{inr(total)}</Text>
            <Text style={s.sub}>{rows.length} shop{rows.length === 1 ? '' : 's'}{tab === 'prev' ? ' · money paid this day clears this day\'s bill first' : ''}</Text>
          </View>
          {tab === 'prev' && db.isOps() && <Btn small kind="ghost" icon="create-outline" title="Set a shop's previous due (from before the app)" onPress={() => navigation.navigate('PrevDues')} />}
        </View>}
        ListEmptyComponent={<Text style={s.sub}>{tab === 'today' ? "Nothing left to collect from this day's bills." : 'No older dues.'}</Text>}
        renderItem={({ item: r }) => (
          <Pressable onPress={() => navigation.navigate('Retailer', { id: r.id })} style={[s.card, s.row]}>
            <View style={{ flex: 1 }}>
              <Text style={s.t} numberOfLines={1}>{r.name}</Text>
              <Text style={s.sub} numberOfLines={1}>{[r.area, r.route].filter(Boolean).join(' · ')}</Text>
            </View>
            <Text style={[s.t, s.num, { fontWeight: '800', color: C.red }]}>{inr(tab === 'today' ? r.today : r.prev)}</Text>
          </Pressable>
        )} />
    </SafeAreaView>
  );
}

type MD = { id: number; name: string; area: string; route: string; due: number; milk: number; dairy: number };
/** Pending dues, milk apart from dairy: totals, then each shop (dairy owers first). */
function MilkDairy({ navigation, rows, setTab }: { navigation: any; rows: MD[]; setTab: (t: 'today' | 'prev' | 'kind') => void }) {
  const [only, setOnly] = useState<'all' | 'dairy'>('all');
  const milk = rows.reduce((a, r) => a + r.milk, 0), dairy = rows.reduce((a, r) => a + r.dairy, 0);
  const list = only === 'dairy' ? rows.filter((r) => r.dairy > 0) : rows;
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <FlatList data={list} keyExtractor={(r) => String(r.id)} contentContainerStyle={{ padding: 16, gap: 8 }}
        ListHeaderComponent={<View style={{ gap: 10, marginBottom: 4 }}>
          <DateBar />
          <View style={[s.row, { gap: 8, flexWrap: 'wrap' }]}>
            <Chip on={false} text="This day's bills" onPress={() => setTab('today')} />
            <Chip on={false} text="Older dues" onPress={() => setTab('prev')} />
            <Chip on text="Milk / dairy" onPress={() => setTab('kind')} />
          </View>
          <View style={[s.row, { gap: 8 }]}>
            <View style={[s.card, { flex: 1, gap: 2 }]}>
              <Text style={s.label}>Milk pending</Text>
              <Text style={[{ fontSize: 22, fontWeight: '800', color: milk ? C.red : C.green }, s.num]}>{inr(milk)}</Text>
              <Text style={s.sub}>{rows.filter((r) => r.milk > 0).length} shops</Text>
            </View>
            <View style={[s.card, { flex: 1, gap: 2 }]}>
              <Text style={s.label}>Dairy pending</Text>
              <Text style={[{ fontSize: 22, fontWeight: '800', color: dairy ? C.red : C.green }, s.num]}>{inr(dairy)}</Text>
              <Text style={s.sub}>{rows.filter((r) => r.dairy > 0).length} shops</Text>
            </View>
          </View>
          <Text style={s.sub}>Total {inr(milk + dairy)} · payments clear the oldest bills first, so what is owed is the newest bills. Dairy = butter, cheese, cream and other "Dairy ·" products; curd, buttermilk and paneer count as milk. A previous due counts as milk.</Text>
          <View style={[s.row, { gap: 8 }]}>
            <Chip on={only === 'all'} text="All shops" onPress={() => setOnly('all')} />
            <Chip on={only === 'dairy'} text="Owing for dairy" onPress={() => setOnly('dairy')} />
          </View>
        </View>}
        ListEmptyComponent={<Text style={s.sub}>{only === 'dairy' ? 'No shop owes for dairy.' : 'No dues.'}</Text>}
        renderItem={({ item: r }) => (
          <Pressable onPress={() => navigation.navigate('Retailer', { id: r.id })} style={[s.card, s.row]}>
            <View style={{ flex: 1 }}>
              <Text style={s.t} numberOfLines={1}>{r.name}</Text>
              <Text style={s.sub} numberOfLines={1}>{[r.milk > 0 ? `Milk ${inr(r.milk)}` : '', r.dairy > 0 ? `Dairy ${inr(r.dairy)}` : ''].filter(Boolean).join(' · ') || r.route}</Text>
            </View>
            <Text style={[s.t, s.num, { fontWeight: '800', color: C.red }]}>{inr(r.due)}</Text>
          </Pressable>
        )} />
    </SafeAreaView>
  );
}
