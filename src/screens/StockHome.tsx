import React, { useState } from 'react';
import { ScrollView, Text, View, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, useData, Search, Pill } from '../ui';
import { DAY, packTag, pname } from '../logic';
import DateBar from './DateBar';
import { Dashboard } from './Dashboard';
import FinalCountGap from './FinalCountGap';
import WrongDayCount from './WrongDayCount';
import { Step } from './Home';
import { RetailSales } from './StockPointDay';
import AutoPack from './AutoPack';

const when = (t: number) => new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/**
 * Home of the Uttamam stock point login: count the shelf (morning check and final count), see where the shelf did not match the system (to check
 * on the shelf), every product's stock in the system next to its last physical count, and sales at the Uttamam stock point (1.26.2).
 */
export default function StockHome({ navigation }: any) {
  const [d] = useData(() => {
    const day = db.workDay();
    return { biz: db.getBiz(), day, products: db.products(), last: db.lastCounts(), off: db.stockMismatch(day),
      counts: db.shelfCountsOn(day), mcounts: db.shelfCountsOn(day, true), below: db.belowZero(db.dayEnd()),
      st: db.stockPointStatement(day), board: db.stockPointBoard(day), pack: db.autoPackLists(day) };
  });
  const [q, setQ] = useState('');
  const [onlyOff, setOnlyOff] = useState(false);
  const go = (screen: string, params?: object) => navigation.navigate(screen, params);
  const offIds = new Set(d.off.map((m) => m.product_id));
  const ql = q.trim().toLowerCase();
  const list = d.products.filter((p) => (!ql || `${pname(p)} ${p.code}`.toLowerCase().includes(ql)) && (!onlyOff || offIds.has(p.id)));
  const mOff = d.off.filter((m) => m.kind === 'mcount').length, fOff = d.off.filter((m) => m.kind === 'count').length;

  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <Text style={[s.h1, { fontSize: 24 }]} numberOfLines={1}>{d.biz.name}</Text>
        <Text style={s.sub}>Uttamam stock point</Text>
        <DateBar />
        <FinalCountGap day={d.day - DAY} />
        <WrongDayCount />

        {/* the Uttamam stock point's five jobs, in the order of the day (client 6-Dec-2026) */}
        <Step n={1} icon="sunny-outline" title="Morning stock check" done={d.mcounts.length > 0}
          sub={d.mcounts.length ? `${d.mcounts.length} counted${mOff ? ` · ${mOff} did not match` : ' · all match'}` : 'After the GCMMF bill: count what is on the shelf'}
          onPress={() => go('ShelfStock', { morning: true })} />
        <AutoPack lists={d.pack} />
        <Step n={2} icon="storefront-outline" title="Uttamam stock point sale" done={d.st.retail.length > 0}
          sub={d.st.retail.length ? `${d.st.retail.length} sale${d.st.retail.length === 1 ? '' : 's'} today · ₹${Math.round(d.st.sales).toLocaleString('en-IN')} · tap to sell` : 'Sell to a shop or customer from the Uttamam stock point, any time'}
          onPress={() => go('StockSale')} />
        <RetailSales x={d.st} navigation={navigation} />
        <Step n={3} icon="cube-outline" title="Uttamam stock point stock" done={false}
          sub={`${d.board.totals.sellable} good packets${d.board.totals.held ? ` + ${d.board.totals.held} leaked held = ${d.board.totals.physical} physical` : ''} · every product`}
          onPress={() => go('StockPointStock')} />
        <Step n={4} icon="file-tray-full-outline" title="Final stock on shelf" done={d.counts.length > 0}
          sub={d.counts.length ? `${d.counts.length} counted${fOff ? ` · ${fOff} did not match` : ' · all match'}` : 'After the vans are back: count the shelf'}
          onPress={() => go('ShelfStock')} />
        <Step n={5} icon="water-outline" title="Leaked packets held" done={d.board.totals.held === 0}
          sub={d.board.totals.held ? `${d.board.totals.held} kept apart (not for sale) · in the physical stock until replaced by GCMMF or destroyed` : 'None held · leaked packets from shops or the shelf show here'}
          onPress={() => go('LeakedStock')} />

        <Dashboard navigation={navigation} />

        {d.below.length > 0 && (
          <View style={[s.card, { backgroundColor: C.redSoft, borderColor: '#F0C9B8', gap: 6 }]} accessibilityRole="alert">
            <View style={s.row}><Ionicons name="warning" size={22} color={C.red} /><Text style={[s.h2, { flex: 1, color: C.red }]}>{d.below.length} below zero in the system</Text></View>
            <Text style={[s.sub, { color: C.ink }]}>Count these on the shelf and tell the office (a GCMMF bill may be missing).</Text>
            {d.below.slice(0, 6).map((p) => <Text key={p.id} style={s.t}>{p.name} <Text style={s.sub}>{packTag(p)}</Text>: <Text style={{ color: C.red, fontWeight: '800' }}>{p.stock}</Text></Text>)}
          </View>
        )}

        {d.off.length > 0 && (
          <View style={[s.card, { gap: 6, borderColor: '#E8C77A', backgroundColor: '#FFF8E6' }]}>
            <Text style={s.h2}>Did not match today: check on the shelf</Text>
            <Text style={s.sub}>System = what the app expected; Shelf = what was counted. Check these again offline. If the count was wrong, count that product again (the new count replaces it); if it was right, tell the office why (leak, not traceable…).</Text>
            {d.off.map((m) => {
              const sys = m.counted != null ? Math.round((m.counted - m.diff) * 1000) / 1000 : null;
              return (
                <View key={m.id} style={[s.row, { borderTopWidth: 1, borderColor: '#F0DFB0', paddingTop: 6 }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.t, { fontSize: 15 }]}>{m.name} <Text style={s.sub}>{packTag(m)}</Text></Text>
                    <Text style={s.sub}>{m.kind === 'mcount' ? 'Morning check' : 'Final count'}{sys != null ? ` · System ${sys} · Shelf ${m.counted}` : ''}{m.reason ? ` · ${m.reason}` : ''}</Text>
                  </View>
                  <Text style={[s.t, s.num, { fontWeight: '800', color: m.diff < 0 ? C.red : C.green }]}>{m.diff > 0 ? '+' : ''}{m.diff}</Text>
                </View>
              );
            })}
          </View>
        )}

        <Text style={s.label}>Stock: system vs last count</Text>
        <Search value={q} onChangeText={setQ} placeholder="Search products" />
        {d.off.length > 0 && <Pressable onPress={() => setOnlyOff(!onlyOff)} hitSlop={6}><Text style={{ color: C.blue, fontWeight: '700' }}>{onlyOff ? 'Show all products' : 'Show only products that did not match'}</Text></Pressable>}
        {list.map((p) => {
          const lc = d.last.get(p.id), gap = lc ? Math.round((p.stock - lc.counted) * 1000) / 1000 : 0;
          return (
            <Pressable key={p.id} onPress={() => navigation.navigate('StockHistory', { id: p.id, name: p.name })} style={[s.card, s.row, { paddingVertical: 10 }]}>
              <View style={{ flex: 1 }}>
                <Text style={[s.t, { fontSize: 15 }]} numberOfLines={2}>{p.name} <Text style={s.sub}>{packTag(p)}</Text></Text>
                <Text style={s.sub}>{lc ? `Last count ${lc.counted} · ${lc.kind === 'mcount' ? 'morning' : 'final'} · ${when(lc.at)}` : 'Not counted yet'}{lc && gap ? ` · moved ${gap > 0 ? '+' : ''}${gap} since (bills, sales)` : ''}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={[s.label, { fontSize: 11 }]}>SYSTEM</Text>
                <Text style={[s.t, s.num, { fontWeight: '800', fontSize: 18, color: p.stock < 0 ? C.red : C.ink }]}>{p.stock}</Text>
              </View>
              {offIds.has(p.id) && <Pill tone="butter" text="check" />}
              <Ionicons name="chevron-forward" size={16} color={C.sub} />
            </Pressable>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}
