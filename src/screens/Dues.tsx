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
 *  - Older dues: what shops still owe from before this day (payments clear the oldest dues first).
 */
export default function Dues({ navigation, route }: any) {
  const [tab, setTab] = useState<'today' | 'prev'>(route.params?.tab ?? 'today');
  const [d] = useData(() => {
    const day = db.workDay(), all = db.duesSplitByShop(day);
    if (!db.isDelivery()) return { day, rows: all };
    const mine = db.myShops(day); // a delivery login: only the shops on the orders given to it
    return { day, rows: all.filter((r) => mine.has(r.id)) };
  });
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
          </View>
          <View style={[s.card, { gap: 2 }]}>
            <Text style={s.label}>{tab === 'today' ? "This day's bills still to collect" : 'Owed from before this day'}</Text>
            <Text style={[{ fontSize: 26, fontWeight: '800', color: total ? C.red : C.green }, s.num]}>{inr(total)}</Text>
            <Text style={s.sub}>{rows.length} shop{rows.length === 1 ? '' : 's'}{tab === 'prev' ? ' · payments clear the oldest dues first' : ''}</Text>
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
