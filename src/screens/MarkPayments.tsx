import React, { useState } from 'react';
import { Alert, FlatList, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, Search, ask, useData } from '../ui';
import { dayText, inr } from '../logic';
import { Chip } from './Retailers';

/**
 * How each shop paid, from 1 December to today, on one page (1.46.41, client 26-Dec-2026: "I need to update from 1st to till date",
 * "mark all the entries"): one tap marks all of a shop's UPI payments that have no account; open the shop to change any single payment.
 */
export default function MarkPayments({ navigation }: any) {
  const [d] = useData(() => ({ shops: db.paymentsToMark(), ways: db.payWays() }));
  const [all, setAll] = useState(false), [open, setOpen] = useState<number | null>(null), [q, setQ] = useState('');
  const upi = d.ways.slice(1), todo = d.shops.filter((x) => x.open.length), ql = q.trim().toLowerCase(), sum = (xs: { amount: number }[]) => xs.reduce((a, p) => a + p.amount, 0);
  const left = todo.flatMap((x) => x.open), list = (all ? d.shops : todo).filter((x) => !ql || x.name.toLowerCase().includes(ql) || x.route.toLowerCase().includes(ql));
  const mark = async (x: db.MarkShop, w: db.PayWay) => {
    if (!(await ask(`${x.name}: all ${w.label}?`, `${x.open.length} UPI payment${x.open.length === 1 ? '' : 's'}, ${inr(sum(x.open))}, will be saved as ${w.label}. Payments already marked and cash stay as they are.`, 'Save'))) return;
    try { db.markPayments(x.open.map((p) => p.id), w); } catch (e: any) { Alert.alert('Not changed', e.message); }
  };
  const one = (id: number, w: db.PayWay) => { try { db.markPayments([id], w); } catch (e: any) { Alert.alert('Not changed', e.message); } };
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <FlatList data={list} keyExtractor={(x) => String(x.id)} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 10 }}
        ListHeaderComponent={<View style={{ gap: 10 }}>
          <View style={[s.card, { gap: 4, backgroundColor: left.length ? C.butterSoft : C.greenSoft }]}>
            <Text style={s.h2}>{left.length ? `${left.length} UPI payment${left.length === 1 ? '' : 's'} left to mark` : 'Every UPI payment is marked ✓'}</Text>
            <Text style={s.sub}>{left.length ? `${inr(sum(left))} from ${todo.length} shop${todo.length === 1 ? '' : 's'}, 1 Dec to today. Tap the account the shop pays to. If it uses both, open the shop and mark each one.` : 'To correct one, tap "All shops" and open the shop.'}</Text>
            {!db.isAdmin() && <Text style={[s.sub, { color: C.red }]}>Earlier days are frozen: use the admin login to mark them.</Text>}
          </View>
          <View style={[s.row, { gap: 8 }]}>
            <Chip on={!all} text={`To mark (${todo.length})`} onPress={() => setAll(false)} />
            <Chip on={all} text={`All shops (${d.shops.length})`} onPress={() => setAll(true)} />
          </View>
          <Search value={q} onChangeText={setQ} placeholder="Search shop or route" />
        </View>}
        ListEmptyComponent={<Text style={s.sub}>{ql ? 'No shop matches.' : 'Nothing left to mark.'}</Text>}
        renderItem={({ item: x }) => (
          <View style={[s.card, { gap: 8 }]}>
            <Pressable onPress={() => setOpen(open === x.id ? null : x.id)} accessibilityRole="button" accessibilityLabel={`Open ${x.name}`} style={s.row}>
              <View style={{ flex: 1 }}>
                <Text style={[s.t, { fontWeight: '800' }]} numberOfLines={1}>{x.name}</Text>
                <Text style={s.sub}>{x.route}{x.open.length ? ` · ${x.open.length} to mark, ${inr(sum(x.open))}` : ''} · {x.pays.length} payment{x.pays.length === 1 ? '' : 's'} in all</Text>
              </View>
              <Ionicons name={open === x.id ? 'chevron-up' : 'chevron-down'} size={20} color={C.blue} />
            </Pressable>
            {x.open.length > 0 && <View style={{ gap: 6 }}>{upi.map((w) => <Btn key={w.label} small kind="ghost" title={`All ${w.label}`} onPress={() => mark(x, w)} />)}</View>}
            {open === x.id && x.pays.map((p) => (
              <View key={p.id} style={{ gap: 6, borderTopWidth: 1, borderColor: C.line, paddingTop: 8 }}>
                <View style={s.row}><Text style={[s.t, { flex: 1, fontSize: 15 }]}>{dayText(p.at).slice(0, 5)}{p.mode === 'UPI' && !p.upi_to ? <Text style={{ color: C.red }}> · which account?</Text> : ''}</Text><Text style={[s.t, s.num, { fontWeight: '800' }]}>{inr(p.amount)}</Text></View>
                {p.mode === 'Cash' || p.mode === 'UPI' ? <View style={[s.row, { flexWrap: 'wrap', gap: 6 }]}>{d.ways.map((w) => <Chip key={w.label} on={db.payText(p) === w.label} text={w.label} onPress={() => one(p.id, w)} />)}</View> : <Text style={s.sub}>{p.mode}</Text>}
              </View>
            ))}
          </View>
        )} />
    </SafeAreaView>
  );
}
