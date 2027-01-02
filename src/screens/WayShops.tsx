import React, { useState } from 'react';
import { FlatList, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Search, useData } from '../ui';
import { dayText, inr } from '../logic';
import { Chip } from './Retailers';

/**
 * The shops behind a line of Collection (1.46.42, client 26-Dec-2026: "I see the shops paid by cash, UPI to BOI, but unable to open the
 * shop names"): pick cash / UPI to whom, this day or since 7 Dec; a shop opens its own page with every payment.
 */
export default function WayShops({ navigation, route }: any) {
  const [d] = useData(() => { const day = db.workDay(); return { day, pays: db.trailPays(day, db.CASH_FROM), start: db.cashFrom(day) }; });
  const dm = (x: number) => dayText(x).slice(0, 5);
  const [way, setWay] = useState<string>(route?.params?.way ?? ''), [q, setQ] = useState('');
  // nothing that day: all since 7 Dec. The shops' payments always go back to then, also when cash and banks are counted from a later date (client 2-Jan-2027)
  const [since, setSince] = useState<number>(() => (d.pays.some((p) => p.at >= d.day && (!way || p.way === way)) ? 0 : db.CASH_FROM)), whole = since > 0;
  const span = d.pays.filter((p) => p.at >= (since || d.day)), sum = (xs: { amount: number }[]) => Math.round(xs.reduce((a, p) => a + p.amount, 0));
  const ways = db.trailWays(d.pays), shops = new Map<number, { id: number; name: string; route: string; pays: typeof d.pays }>();
  for (const p of span) if (!way || p.way === way) { const x = shops.get(p.shopId) ?? { id: p.shopId, name: p.shop || 'Deleted shop', route: p.route, pays: [] }; x.pays.push(p); shops.set(p.shopId, x); }
  const ql = q.trim().toLowerCase(), list = [...shops.values()].filter((x) => !ql || `${x.name} ${x.route}`.toLowerCase().includes(ql)).sort((a, b) => sum(b.pays) - sum(a.pays) || a.name.localeCompare(b.name));
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <FlatList data={list} keyExtractor={(x) => String(x.id)} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 8 }}
        ListHeaderComponent={<View style={{ gap: 10 }}>
          <View style={[s.row, { gap: 8 }]}><Chip on={!whole} text={`On ${dm(d.day)}`} onPress={() => setSince(0)} />{d.start > db.CASH_FROM && <Chip on={since === d.start} text={`Since ${dm(d.start)}`} onPress={() => setSince(d.start)} />}<Chip on={since === db.CASH_FROM} text={`Since ${dm(db.CASH_FROM)}`} onPress={() => setSince(db.CASH_FROM)} /></View>
          <View style={[s.row, { gap: 8, flexWrap: 'wrap' }]}>
            <Chip on={!way} text="All" onPress={() => setWay('')} />
            {ways.map((w) => <Chip key={w} on={way === w} text={w} onPress={() => setWay(w)} />)}
          </View>
          <View style={[s.card, { gap: 2 }]}>
            <Text style={s.h2}>{list.length} shop{list.length === 1 ? '' : 's'} · {inr(sum(list.flatMap((x) => x.pays)))}</Text>
            <Text style={s.sub}>{way || 'Cash and UPI'}, {whole ? `${dm(since)} to ${dm(d.day)}` : `on ${dm(d.day)}`}. Tap a shop to open it.</Text>
          </View>
          <Search value={q} onChangeText={setQ} placeholder="Search shop or route" />
        </View>}
        ListEmptyComponent={<Text style={s.sub}>{ql ? 'No shop matches.' : 'No shop paid this way.'}</Text>}
        renderItem={({ item: x }) => (
          <Pressable disabled={!x.pays[0].shop} onPress={() => navigation.navigate('Retailer', { id: x.id })} accessibilityRole="button" accessibilityLabel={`Open ${x.name}`} style={[s.card, s.row, { gap: 8, paddingVertical: 10 }]}>
            <View style={{ flex: 1 }}>
              <Text style={[s.t, { fontSize: 15, fontWeight: '700' }]} numberOfLines={2}>{x.name}</Text>
              <Text style={s.sub}>{x.pays.length === 1 ? dm(x.pays[0].at) : `${x.pays.length} payments, last ${dm(x.pays[x.pays.length - 1].at)}`}</Text>
              {!way && <Text style={[s.sub, { color: C.ink }]}>{db.trailWays(x.pays).map((w) => `${w} ${inr(sum(x.pays.filter((p) => p.way === w)))}`).join(' · ')}</Text>}
            </View>
            <Text style={[s.num, { fontWeight: '800', color: C.ink }]}>{inr(sum(x.pays))}</Text>
            <Ionicons name="chevron-forward" size={16} color={C.sub} />
          </Pressable>
        )} />
    </SafeAreaView>
  );
}
