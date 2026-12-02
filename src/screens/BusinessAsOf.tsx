import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, Field, Sheet, useData } from '../ui';
import { inr, parseDay, dayText } from '../logic';
import DateBar from './DateBar';

const dmy = (k: string) => k.split('-').reverse().join('-');
const toKey = (text: string) => { const t = parseDay(text, Date.now()); return t ? db.dayKey(t) : null; };

/**
 * Partners' check, as on the working date: should be in business = opening stock + crates + partners' top-ups + cumulative profit;
 * less crates held = what should be in cash, pending, GCMMF balance and stock. Compared with what is there (cash typed, shop dues,
 * GCMMF balance typed, stock at landing price). Expenses and interest (outside the profit) shown below. Admin only.
 */
export default function BusinessAsOf({ navigation }: any) {
  const [d] = useData(() => { const day = db.workDay(); return { day, b: db.businessAsOf(day), setup: db.bizSetup(), tops: db.topups() }; });
  const [setup, setSetup] = useState(false);
  const [top, setTop] = useState(false);
  const x = d.b;

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        <DateBar />
        {!x ? (
          <View style={[s.card, { gap: 8 }]}>
            <Text style={s.h2}>Set up the business check</Text>
            <Text style={s.sub}>Start date, opening stock + crates on that day, profit confirmed so far, monthly expenses and investment.</Text>
            <Btn icon="settings-outline" title="Set up" onPress={() => setSetup(true)} />
          </View>
        ) : <>
          <Section icon="briefcase-outline" title={`Should be in business · ${x.days} days`}>
            <Row k={`Opening stock + crates (${dmy(x.setup.start)})`} v={inr(x.setup.opening)} />
            <Row k="+ Partners' top-ups" v={inr(x.topups)} onPress={() => setTop(true)} />
            {x.setup.confirmedTo ? <Row k={`+ Profit confirmed to ${dmy(x.setup.confirmedTo)}`} v={inr(x.setup.confirmedProfit)} /> : null}
            {x.appDays > 0 && <Row k={`+ Profit from bills in the app (${x.appDays} day${x.appDays === 1 ? '' : 's'})`} v={inr(x.appProfit)} />}
            {x.missingDays > 0 && <Row k={`+ Estimate: ${x.missingDays} day${x.missingDays === 1 ? '' : 's'} with no bills × ${inr(x.avgProfit)}`} v={`≈ ${inr(x.estimate)}`} tone="#8A5A0B" />}
            <Row k="= Cumulative profit" v={`${x.exact ? '' : '≈ '}${inr(x.profit)}`} />
            <Row k="= Should be in business" v={`${x.exact ? '' : '≈ '}${inr(x.should)}`} big />
            <Row k={x.crates ? `− Crates held (${x.crates.closing} × ${inr(x.rate)}, ${dmy(x.crates.k)})` : '− Crates held (no crate balance yet)'} v={inr((x.crates?.closing ?? 0) * x.rate)} />
            <Row k="= Should be in cash, pending, GCMMF balance and stock" v={`${x.exact ? '' : '≈ '}${inr(x.balance)}`} big />
            {!x.exact && <Text style={[s.sub, { color: '#8A5A0B' }]}>Estimated: once the bills of those days are in the app, the profit becomes exact.</Text>}
          </Section>

          <Section icon="wallet-outline" title="What is there">
            <Row k={`Cash in hand${x.cash ? ` (${dmy(x.cash.k)})` : ' (not entered)'}`} v={inr(x.cash?.cash ?? 0)} tone={x.cash ? C.ink : C.red} />
            <Row k="Pending from shops (dues)" v={inr(x.pending)} />
            <Row k={`GCMMF balance${x.gcmmf ? ` (${dmy(x.gcmmf.k)})` : ' (not entered)'}`} v={inr(x.gcmmf?.balance ?? 0)} tone={x.gcmmf ? C.ink : C.red} />
            <Row k="Stock (landing price)" v={inr(x.stock)} />
            <Row k="= Total" v={inr(x.actual)} big />
            <Row k={x.gap < 0 ? 'Short of what should be there' : 'More than what should be there'} v={inr(Math.abs(x.gap))} big tone={x.gap < 0 ? C.red : C.green} />
            <Text style={s.sub}>Cash in hand and GCMMF balance are typed on the GCMMF screen after closing the day; the latest entry is used.</Text>
            <Btn small kind="ghost" icon="business-outline" title="Enter cash / GCMMF balance" onPress={() => navigation.navigate('GcmmfAccount')} />
          </Section>

          <Section icon="receipt-outline" title="Outside the report: expenses and interest">
            <Row k={`Expenses (${inr(x.setup.expensePerMonth)} a month × ${x.days}/30)`} v={inr(x.expenses)} />
            <Row k={`Interest (${inr(x.setup.investment)} at ${inr(x.setup.interestPerLakh)} per lakh a month)`} v={inr(x.interest)} />
            <Row k="Total" v={inr(x.expenses + x.interest)} />
            <Row k="After expenses and interest" v={`${x.exact ? '' : '≈ '}${inr(x.afterCosts)}`} big />
            <Text style={s.sub}>From "should be in business". Interest on money held by a partner is not included.</Text>
          </Section>

          <View style={s.row}>
            <Btn small kind="ghost" icon="people-outline" title="Top-ups" onPress={() => setTop(true)} style={{ flex: 1 }} />
            <Btn small kind="ghost" icon="settings-outline" title="Set-up figures" onPress={() => setSetup(true)} style={{ flex: 1 }} />
          </View>
        </>}
      </ScrollView>
      {setup && <SetupSheet b={d.setup} onClose={() => setSetup(false)} />}
      {top && <TopupSheet tops={d.tops} onClose={() => setTop(false)} />}
    </SafeAreaView>
  );
}

function SetupSheet({ b, onClose }: { b: db.BizSetup; onClose: () => void }) {
  const kd = (k: string) => (k ? dmy(k) : '');
  const [f, setF] = useState({ start: kd(b.start), opening: b.opening ? String(b.opening) : '', confirmedTo: kd(b.confirmedTo),
    confirmedProfit: b.confirmedProfit ? String(b.confirmedProfit) : '', expensePerMonth: b.expensePerMonth ? String(b.expensePerMonth) : '',
    investment: b.investment ? String(b.investment) : '', interestPerLakh: String(b.interestPerLakh) });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const save = () => {
    const start = toKey(f.start), conf = f.confirmedTo.trim() ? toKey(f.confirmedTo) : '';
    if (!start) return Alert.alert('Start date', 'Type it like 20-10-2026.');
    if (conf === null) return Alert.alert('Confirmed up to', 'Type it like 26-11-2026, or leave it empty.');
    const n = (t: string) => Number(t.replace(/,/g, '')) || 0;
    try {
      db.setBizSetup({ start, opening: n(f.opening), confirmedTo: conf, confirmedProfit: n(f.confirmedProfit), expensePerMonth: n(f.expensePerMonth),
        investment: n(f.investment), interestPerLakh: n(f.interestPerLakh) });
      onClose();
    } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  return (
    <Sheet visible onClose={onClose} title="Business check: set-up">
      <ScrollView style={{ maxHeight: 460 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>
        <Field label="Start date (dd-mm-yyyy)" value={f.start} onChangeText={set('start')} placeholder="20-10-2026" />
        <Field label="Opening stock + crates on that day (₹)" value={f.opening} onChangeText={set('opening')} keyboardType="decimal-pad" />
        <Field label="Profit confirmed up to (date, before the app)" value={f.confirmedTo} onChangeText={set('confirmedTo')} placeholder="26-11-2026" />
        <Field label="Cumulative profit to that date (₹)" value={f.confirmedProfit} onChangeText={set('confirmedProfit')} keyboardType="decimal-pad" />
        <Field label="Expenses a month, incl. vehicle rent (₹)" value={f.expensePerMonth} onChangeText={set('expensePerMonth')} keyboardType="decimal-pad" />
        <Field label="Investment for interest (₹)" value={f.investment} onChangeText={set('investment')} keyboardType="decimal-pad" />
        <Field label="Interest: ₹ per lakh a month" value={f.interestPerLakh} onChangeText={set('interestPerLakh')} keyboardType="decimal-pad" />
        <Text style={s.sub}>After the confirmed date, profit comes from the bills in the app; days with no bills are estimated at the average daily profit.</Text>
      </ScrollView>
      <Btn icon="checkmark-circle" title="Save" onPress={save} />
    </Sheet>
  );
}

function TopupSheet({ tops, onClose }: { tops: db.Topup[]; onClose: () => void }) {
  const [date, setDate] = useState(dayText(Date.now())), [amt, setAmt] = useState(''), [who, setWho] = useState(''), [note, setNote] = useState('');
  const add = () => {
    const t = parseDay(date, Date.now());
    if (!t) return Alert.alert('Date', 'Type it like 20-10-2026.');
    try { db.addTopup(t, Number(amt.replace(/,/g, '')), who, note); setAmt(''); setNote(''); } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const total = tops.reduce((a, x) => a + x.amount, 0);
  return (
    <Sheet visible onClose={onClose} title={`Partners' top-ups · ${inr(total)}`}>
      <ScrollView style={{ maxHeight: 220 }}>
        {!tops.length && <Text style={s.sub}>None yet. Add each amount a partner put in (minus for money taken out). An older total can go in as one entry.</Text>}
        {tops.map((x) => (
          <Pressable key={x.id} onLongPress={() => Alert.alert('Delete this top-up?', `${inr(x.amount)} on ${dayText(x.at)}`, [{ text: 'Keep', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => db.deleteTopup(x.id) }])}
            style={[s.row, { paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }]}>
            <View style={{ flex: 1 }}><Text style={s.t}>{x.partner || 'Partner'}</Text><Text style={s.sub}>{dayText(x.at)}{x.note ? ` · ${x.note}` : ''}</Text></View>
            <Text style={[s.t, s.num, { fontWeight: '700', color: x.amount < 0 ? C.red : C.ink }]}>{inr(x.amount)}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <View style={s.row}>
        <View style={{ flex: 1 }}><Field label="Date" value={date} onChangeText={setDate} /></View>
        <View style={{ flex: 1 }}><Field label="Amount (₹)" value={amt} onChangeText={setAmt} keyboardType="numbers-and-punctuation" /></View>
      </View>
      <View style={s.row}>
        <View style={{ flex: 1 }}><Field label="Partner" value={who} onChangeText={setWho} /></View>
        <View style={{ flex: 1 }}><Field label="Note" value={note} onChangeText={setNote} /></View>
      </View>
      <Btn icon="add-circle" title="Add top-up" disabled={!amt.trim()} onPress={add} />
      {tops.length > 0 && <Text style={s.sub}>Long-press an entry to delete it.</Text>}
    </Sheet>
  );
}

function Section({ icon, title, children }: { icon: keyof typeof Ionicons.glyphMap; title: string; children: React.ReactNode }) {
  return (
    <View style={[s.card, { gap: 6 }]}>
      <View style={s.row}><Ionicons name={icon} size={20} color={C.blue} /><Text style={[s.h2, { flex: 1 }]}>{title}</Text></View>
      {children}
    </View>
  );
}
const Row = ({ k, v, tone, big, onPress }: { k: string; v: string; tone?: string; big?: boolean; onPress?: () => void }) => (
  <Pressable onPress={onPress} disabled={!onPress} style={[s.row, { justifyContent: 'space-between', alignItems: 'flex-start' }]}>
    <Text style={[s.t, { flex: 1, fontSize: 15 }, big && { fontWeight: '800' }, onPress && { color: C.blue }]}>{k}</Text>
    <Text style={[s.t, s.num, { fontWeight: big ? '800' : '600', color: tone ?? C.ink }]}>{v}</Text>
  </Pressable>
);
