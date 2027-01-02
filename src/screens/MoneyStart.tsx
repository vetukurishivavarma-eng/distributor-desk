import React, { useState } from 'react';
import { Alert, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { ask, Btn, C, s, useData } from '../ui';
import { DAY, inr } from '../logic';
import DateBar from './DateBar';

const box = { width: 130, minHeight: 44, textAlign: 'right' as const, fontSize: 16, fontWeight: '700' as const, color: C.ink, backgroundColor: '#fff', borderWidth: 1.5, borderRadius: 10, borderColor: C.butter, paddingHorizontal: 10 };
const num = (t: string) => Number(t.replace(/[, ]/g, '').replace('−', '-'));

/** Admin: cash with people, banks and GCMMF counted from the chosen day (db.saveMoneyStart). What each held the night before is typed once. */
export default function MoneyStart({ navigation }: any) {
  const [d] = useData(() => {
    const now = db.cashStart(db.workDay()), day = now?.day ?? new Date(new Date(db.workDay()).setDate(1)).setHours(0, 0, 0, 0), eve = db.daysBefore(day + DAY / 2, 1), k = db.dayKey(eve);
    const was = db.cashLedger(eve).people, names = [...new Set([...db.cashPeople(), ...Object.keys(now?.open ?? {})])].filter((n) => n !== db.CASH_OFFICE);
    const orig = (a: db.BookAcct) => db.statementsOf(a).find((x) => x.k === k)?.amount ?? null;
    return { now, day, k, people: names.map((n) => ({ n, was: was.find((p) => p.name === n)?.closing ?? 0, open: now?.open[n] })), banks: db.BANKS.map((b) => ({ b, v: orig(b) })), gcmmf: orig('GCMMF') };
  });
  const [e, setE] = useState<Record<string, string>>({});
  const nice = (k: string) => k.split('-').reverse().join('-');
  const val = (key: string, v: number | null | undefined) => e[key] ?? (v == null ? '' : String(v));
  const save = async () => {
    const open: Record<string, number> = {}, banks: Record<string, number> = {};
    for (const p of d.people) open[p.n] = num(val(`p ${p.n}`, p.open)) || 0;
    for (const b of d.banks) { const t = val(`b ${b.b}`, b.v); if (t.trim()) banks[b.b] = num(t); }
    if (Object.values(banks).some((v) => !Number.isFinite(v)) || Object.entries(e).some(([, t]) => t.trim() && !Number.isFinite(num(t)))) return Alert.alert('Check the amounts', 'Type numbers only, with − in front if the bank is overdrawn.');
    const held = Object.entries(open).filter(([, v]) => v).map(([n, v]) => `${n}: ${inr(v)}`);
    if (!(await ask(`Count from ${nice(db.dayKey(d.day))}?`, `On the night of ${nice(d.k)}\n${held.join('\n') || 'Nobody held money'}\n${Object.entries(banks).map(([b, v]) => `${b}: ${v < 0 ? '−' : ''}${inr(Math.abs(v))}`).join('\n')}\n\nNo old entry is changed. Earlier days show as before.`, 'Save'))) return;
    try { db.saveMoneyStart(d.day, open, banks); navigation.goBack(); } catch (x: any) { Alert.alert('Not saved', x.message); }
  };
  const line = (key: string, name: string, v: number | null | undefined, sub: string) => (
    <View key={key} style={[s.row, { gap: 8 }]}><View style={{ flex: 1 }}><Text style={[s.t, { fontWeight: '700' }]}>{name}</Text><Text style={s.sub}>{sub}</Text></View>
      <TextInput value={val(key, v)} onChangeText={(t) => setE((m) => ({ ...m, [key]: t }))} keyboardType="numbers-and-punctuation" placeholder="0" placeholderTextColor={C.sub} accessibilityLabel={name} style={box} /></View>);
  if (!db.isAdmin()) return <SafeAreaView style={s.screen}><Text style={[s.t, s.pad]}>Only an owner login can set the start date.</Text></SafeAreaView>;
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        {!d.now && <DateBar />}
        <Text style={s.t}>Counting starts on <Text style={{ fontWeight: '800' }}>{nice(db.dayKey(d.day))}</Text>. Type what was there on the night of {nice(d.k)}.</Text>
        <View style={[s.card, { gap: 10 }]}><Text style={s.h2}>Cash with people</Text>{d.people.map((p) => line(`p ${p.n}`, p.n, p.open, `app says ${p.was < 0 ? '−' : ''}${inr(Math.abs(p.was))}`))}</View>
        <View style={[s.card, { gap: 10 }]}><Text style={s.h2}>Original bank balances</Text>{d.banks.map((b) => line(`b ${b.b}`, b.b, b.v, 'type − in front if overdrawn'))}</View>
        <View style={[s.card, s.row]}><Text style={[s.t, { flex: 1, fontWeight: '700' }]}>GCMMF</Text><Text style={[s.t, s.num, { fontWeight: '800' }]}>{d.gcmmf == null ? 'Not typed for that night' : inr(d.gcmmf)}</Text></View>
        <Btn icon="checkmark" title="Save" onPress={save} />
      </ScrollView>
    </SafeAreaView>
  );
}
