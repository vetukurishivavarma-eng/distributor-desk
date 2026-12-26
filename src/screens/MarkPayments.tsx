import React, { useEffect, useState } from 'react';
import { Alert, FlatList, Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { cachedRiders, riders, type Rider } from '../cloud';
import { C, s, Search, ask, useData } from '../ui';
import { dayText, inr } from '../logic';
import { Chip } from './Retailers';
import PayChips from './PayChips';

/**
 * How each shop paid, from 1 December to today, on one page (1.46.41, client 26-Dec-2026: "I need to update from 1st to till date",
 * "mark all the entries"): one tap marks all of a shop's UPI payments that have no account; open the shop to change any single payment.
 */
export default function MarkPayments({ navigation }: any) {
  const [d] = useData(() => ({ shops: db.paymentsToMark(), old: db.canMarkOld(), ops: db.markAllowed('ops') }));
  const [people, setPeople] = useState<Rider[]>(cachedRiders());
  useEffect(() => { if (db.isAdmin()) riders().then(setPeople).catch(() => {}); }, []); // no internet: the names last seen
  const [all, setAll] = useState(false), [open, setOpen] = useState<number | null>(null), [q, setQ] = useState('');
  const todo = d.shops.filter((x) => x.open.length), ql = q.trim().toLowerCase(), sum = (xs: { amount: number }[]) => xs.reduce((a, p) => a + p.amount, 0);
  const left = todo.flatMap((x) => x.open), list = (all ? d.shops : todo).filter((x) => !ql || x.name.toLowerCase().includes(ql) || x.route.toLowerCase().includes(ql));
  const mark = async (x: db.MarkShop, w: db.PayWay) => {
    if (!(await ask(`${x.name}: all ${w.label}?`, `${x.open.length} UPI payment${x.open.length === 1 ? '' : 's'}, ${inr(sum(x.open))}, will be saved as ${w.label}. Payments already marked and cash stay as they are.`, 'Save'))) return;
    try { db.markPayments(x.open.map((p) => p.id), w); } catch (e: any) { Alert.alert('Not changed', e.message); }
  };
  const turn = async (who: 'ops' | number, name: string, on: boolean) => { if (on || await ask(`Let ${name} mark payments?`, `${name} can say how each payment from 1 Dec was made: cash, or UPI and to whom. Not the amount, shop or date. Every change is kept in the history.`, 'Allow')) db.setMarkAllowed(who, !on); };
  const one = (id: number, w: db.PayWay) => { try { db.markPayments([id], w); } catch (e: any) { Alert.alert('Not changed', e.message); } };
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <FlatList data={list} keyExtractor={(x) => String(x.id)} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 10 }}
        ListHeaderComponent={<View style={{ gap: 10 }}>
          <View style={[s.card, { gap: 4, backgroundColor: left.length ? C.butterSoft : C.greenSoft }]}>
            <Text style={s.h2}>{left.length ? `${left.length} UPI payment${left.length === 1 ? '' : 's'} left to mark` : 'Every UPI payment is marked ✓'}</Text>
            <Text style={s.sub}>{left.length ? `${inr(sum(left))} from ${todo.length} shop${todo.length === 1 ? '' : 's'}, 1 Dec to today. Tap the account the shop pays to. If it uses more than one, open the shop and mark each one.` : 'To correct one, tap "All shops" and open the shop.'}</Text>
            {!d.old && <Text style={[s.sub, { color: C.red }]}>Earlier days are frozen. Ask the admin to allow Ops on this page.</Text>}
          </View>
          {db.isAdmin() && <View style={[s.card, { gap: 6 }]}>
            <Text style={s.t}>Who else can mark payments from 1 Dec?</Text>
            <View style={[s.row, { gap: 8, flexWrap: 'wrap' }]}>
              <Chip on={d.ops} text={`${d.ops ? '✓ ' : ''}Ops`} onPress={() => turn('ops', 'Ops', d.ops)} />
              {people.map((p) => { const on = db.markAllowed(p.id); return <Chip key={p.id} on={on} text={`${on ? '✓ ' : ''}${p.name}`} onPress={() => turn(p.id, p.name, on)} />; })}
            </View>
            <Text style={s.sub}>They can change only how a payment was made, never the amount, shop or date. Tap again to stop.</Text>
          </View>}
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
                <Text style={[s.sub, { color: C.ink }]}>{x.how.map((h) => `${h.label} ${inr(h.amount)}`).join(' · ')}</Text>
              </View>
              <Ionicons name={open === x.id ? 'chevron-up' : 'chevron-down'} size={20} color={C.blue} />
            </Pressable>
            {x.open.length > 0 && <PayChips all value={null} onPick={(w) => mark(x, w)} />}
            {open === x.id && x.pays.map((p) => (
              <View key={p.id} style={{ gap: 6, borderTopWidth: 1, borderColor: C.line, paddingTop: 8 }}>
                <View style={s.row}><Text style={[s.t, { flex: 1, fontSize: 15 }]}>{dayText(p.at).slice(0, 5)}{p.mode === 'UPI' && !p.upi_to ? <Text style={{ color: C.red }}> · which account?</Text> : ''}</Text><Text style={[s.t, s.num, { fontWeight: '800' }]}>{inr(p.amount)}</Text></View>
                {p.mode === 'Cash' || p.mode === 'UPI' ? <PayChips value={{ mode: p.mode, to: p.upi_to }} onPick={(w) => one(p.id, w)} /> : <Text style={s.sub}>{p.mode}</Text>}
              </View>
            ))}
          </View>
        )} />
    </SafeAreaView>
  );
}
