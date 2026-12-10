import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, useData } from '../ui';
import { inr } from '../logic';
import DateBar from './DateBar';
import { Tile } from './Dashboard';
import { Chip } from './Retailers';
import * as cloud from '../cloud';

const dmy = (k: string) => `${k.slice(8, 10)}-${k.slice(5, 7)}-${k.slice(0, 4)}`;

/**
 * 1.43.8 (client 10-Dec-2026: "Give dashboard separately for badam milk"; counted in bottles, started 8-Dec): Uttamam Badam milk on its
 * own: the day's bottles, sales, profit, money collected, dues, stock and what is owed to Uttamam, and the totals since it started.
 */
export default function BadamDash({ navigation }: any) {
  const [d] = useData(() => { const day = db.workDay(); return { day, b: db.badamDash(day), see: db.canSeeBadam(), viewers: db.badamViewers() }; });
  if (!d.see) return <SafeAreaView style={s.screen} edges={['bottom']}><View style={s.pad}><Text style={s.sub}>Only the logins chosen by the owner can see the Badam milk dashboard.</Text></View></SafeAreaView>;
  const b = d.b, t = b.today, all = b.total, go = (r: string, p?: object) => navigation.navigate(r, p);
  const Line = ({ k, v, sub, bold, tone }: { k: string; v: string; sub?: string; bold?: boolean; tone?: string }) => (
    <View style={[s.row, { paddingVertical: 2 }]}>
      <Text style={[s.t, { flex: 1, fontSize: 14, fontWeight: bold ? '800' : '400' }]}>{k}{sub ? <Text style={[s.sub, { fontSize: 11 }]}>  {sub}</Text> : null}</Text>
      <Text style={[s.t, s.num, { fontWeight: bold ? '800' : '600', color: tone ?? C.ink }]}>{v}</Text>
    </View>
  );
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        <DateBar />
        {!b.products ? (
          <View style={[s.card, { gap: 6 }]}>
            <Text style={s.h2}>No Badam milk product yet</Text>
            <Text style={s.sub}>Add it at Products → Add, with the "Badam milk (from Uttamam, own bills)" chip.</Text>
          </View>
        ) : <>
          <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>
            <Tile label="Bottles sold today" value={String(t.bottles)} sub={`${t.bills} bill${t.bills === 1 ? '' : 's'}${t.returned ? ` · ${t.returned} returned` : ''}`} />
            <Tile label="Sales today" value={inr(t.sales)} />
            <Tile label="Profit today" value={inr(t.profit)} tone={t.profit < 0 ? C.red : C.green} sub={`sales − cost ${inr(t.cost)}`} />
            <Tile label="Collected today" value={inr(t.collected)} tone={C.green} sub={`cash ${inr(t.cash)} · UPI ${inr(t.upi)} (Central Bank)`} />
            <Tile label="Received from Uttamam" value={`${t.received} bottles`} sub={t.received ? `${inr(t.receivedValue)} at cost` : 'today'} onPress={() => go('Products')} />
            <Tile label="Paid to Uttamam today" value={inr(t.paidUttamam)} onPress={() => go('BankCheck')} />
            <Tile label="Bottles on hand" value={String(b.bottlesOnHand)} sub={`${inr(b.stockValue)} at cost`} />
            <Tile label="Still with shops" value={inr(b.dues)} tone={b.dues > 0 ? '#8A5A0B' : C.ink} sub={`${b.shops.length} shop${b.shops.length === 1 ? '' : 's'}`} />
            <Tile label="Owed to Uttamam" value={inr(b.owedUttamam)} tone={b.owedUttamam > 0 ? '#8A5A0B' : C.ink} sub="received at cost − paid" />
          </View>

          <View style={[s.card, { gap: 4 }]}>
            <View style={s.row}><Ionicons name="stats-chart-outline" size={20} color={C.blue} /><Text style={[s.h2, { flex: 1 }]}>Since {dmy(b.since)}</Text></View>
            <Line k="Bottles received" v={String(all.received)} sub={inr(all.receivedValue)} />
            <Line k="Bottles sold" v={String(all.bottles)} sub={`${all.bills} bills${all.returned ? `, ${all.returned} returned` : ''}`} />
            <Line k="Sales" v={inr(all.sales)} />
            <Line k="− Cost of bottles sold" v={inr(all.cost)} />
            <Line k="= Profit" v={inr(all.profit)} bold tone={all.profit < 0 ? C.red : C.green} />
            <View style={{ borderTopWidth: 1, borderColor: C.line, marginVertical: 4 }} />
            <Line k="Collected" v={inr(all.collected)} sub={`cash ${inr(all.cash)} · UPI ${inr(all.upi)}`} />
            <Line k="Still with shops" v={inr(b.dues)} />
            <Line k="Paid to Uttamam" v={inr(all.paidUttamam)} />
            <Line k="Owed to Uttamam" v={inr(b.owedUttamam)} bold />
          </View>

          <View style={[s.card, { gap: 4 }]}>
            <View style={s.row}><Ionicons name="cube-outline" size={20} color={C.blue} /><Text style={[s.h2, { flex: 1 }]}>Stock</Text></View>
            {b.stock.map((x) => <Line key={x.id} k={x.name} sub={`cost ₹${x.cost} · shops ₹${x.price} · MRP ₹${x.mrp}`} v={`${x.bottles} · ${inr(x.value)}`} />)}
          </View>

          <View style={[s.card, { gap: 4 }]}>
            <View style={s.row}><Ionicons name="storefront-outline" size={20} color={C.blue} /><Text style={[s.h2, { flex: 1 }]}>Badam dues by shop</Text></View>
            {!b.shops.length && <Text style={s.sub}>No Badam milk dues.</Text>}
            {b.shops.map((x) => (
              <Pressable key={x.id} onPress={() => go('Retailer', { id: x.id })} style={[s.row, { paddingVertical: 4 }]}>
                <Text style={[s.t, { flex: 1, fontSize: 14 }]} numberOfLines={1}>{x.name}{x.route ? <Text style={s.sub}>  {x.route}</Text> : null}</Text>
                <Text style={[s.t, s.num, { fontWeight: '700', color: x.due < 0 ? C.green : '#8A5A0B' }]}>{x.due < 0 ? `advance ${inr(-x.due)}` : inr(x.due)}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={s.sub}>Bottles come in with Products → + Received. Payments to Uttamam: Collections vs bank transfers → Add bank → out → Uttamam. A shop's Badam payment: choose "Badam milk" when taking the payment.</Text>
          <Btn kind="ghost" icon="add-circle-outline" title="Pay Uttamam (bank → out)" onPress={() => go('BankCheck')} />
          {db.isAdmin() && <Viewers chosen={d.viewers} />}
        </>}
      </ScrollView>
    </SafeAreaView>
  );
}

/** Owner: who may see this dashboard (1.43.8). */
function Viewers({ chosen }: { chosen: { id: number; name: string }[] }) {
  const [us, setUs] = useState<{ id: number; name: string; role: string }[]>([]);
  useEffect(() => { cloud.users().then((x) => setUs(x.filter((u) => u.active && u.role !== 'delivery' && u.role !== 'stock'))).catch(() => {}); }, []);
  const on = new Set(chosen.map((x) => x.id));
  const toggle = (u: { id: number; name: string }) => {
    const base = chosen.length ? chosen : us.filter((x) => x.role === 'admin');
    const next = base.some((x) => x.id === u.id) ? base.filter((x) => x.id !== u.id) : [...base, { id: u.id, name: u.name }];
    if (!next.some((x) => x.id === db.myId())) next.push({ id: db.myId(), name: us.find((x) => x.id === db.myId())?.name ?? '' }); // never lock yourself out
    db.setBadamViewers(next);
  };
  return (
    <View style={[s.card, { gap: 6 }]}>
      <Text style={s.h2}>Who can see this</Text>
      <Text style={s.sub}>{chosen.length ? chosen.map((x) => x.name).join(', ') : 'Owner logins only'}. Tap a name to add or remove.</Text>
      <View style={[s.row, { flexWrap: 'wrap', gap: 6 }]}>{us.map((u) => <Chip key={u.id} text={u.name} on={chosen.length ? on.has(u.id) : u.role === 'admin'} onPress={() => toggle(u)} />)}</View>
      {!us.length && <Text style={s.sub}>Needs internet to list the logins.</Text>}
    </View>
  );
}
