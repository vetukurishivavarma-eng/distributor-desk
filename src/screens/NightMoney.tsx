import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { ask, Btn, C, s, useData } from '../ui';
import { dayText, inr } from '../logic';
import DateBar from './DateBar';
import { Chip } from './Retailers';

const num = (t: string) => (t.trim() ? Number(t.replace(/[, ]/g, '')) : NaN), rs = (v: number) => inr(Math.round(v)), dm = (d: number) => dayText(d).slice(0, 5);
const box = { width: 130, minHeight: 46, textAlign: 'right' as const, fontSize: 18, fontWeight: '800' as const, color: C.ink, backgroundColor: '#fff', borderWidth: 1.5, borderRadius: 10, borderColor: C.butter, paddingHorizontal: 10 };
const off = (v: number) => (Math.abs(v) < 1 ? 'Matches ✓' : `${rs(Math.abs(v))} ${v < 0 ? 'short' : 'extra'}`), tone = (v: number) => (Math.abs(v) < 1 ? C.green : C.red);

/** The office's money work of one night, in order: take riders' cash, pay GCMMF, count what is really there (db.nightMoney). */
export default function NightMoney({ navigation }: any) {
  const [d] = useData(() => { const day = db.workDay(); return db.isOps() ? { day, n: db.nightMoney(day), b: db.billTonight(day) } : null; });
  const [from, setFrom] = useState(''), [amt, setAmt] = useState<string | null>(null), [took, setTook] = useState(''), [cash, setCash] = useState<string | null>(null), [acct, setAcct] = useState<string | null>(null);
  if (!d) return <SafeAreaView style={s.screen}><Text style={[s.t, s.pad]}>Only the office uses this page.</Text></SafeAreaView>;
  const { n, b } = d, first = n.who.split(' ')[0], payer = from || n.who, due = b.pay != null && b.pay > 0 ? Math.ceil(b.pay) : 0;
  const run = (f: () => void, done: () => void) => { try { f(); done(); } catch (e: any) { Alert.alert('Not saved', e.message); } };
  const take = async (p: { name: string; amount: number }) => { if (await ask(`Got ${inr(p.amount)} from ${p.name}?`, `It comes off ${p.name} and is with ${n.who}.`, 'Yes, got it')) run(() => db.addCashMove('handover', p.name, n.who, p.amount), () => {}); };
  const payText = amt ?? (due ? String(due) : ''), pay = async () => {
    const v = num(payText); if (!(v > 0)) return Alert.alert('Type the amount', 'How much was paid to GCMMF.');
    if (!(await ask(`Paid ${inr(v)} to GCMMF?`, `From ${payer === 'BOI' ? 'BOI' : `${payer}'s account`}.${b.paid > 0 ? `\n\n${inr(b.paid)} is already entered as paid today. This one is added to it.` : ''}`, 'Yes, paid'))) return;
    run(() => (payer === 'BOI' ? db.addTransfer(v, 'GCMMF', '') : db.addCashMove('gcmmf', payer, '', v)), () => setAmt(null));
  };
  const bank = async () => { const v = num(took); if (!(v > 0)) return Alert.alert('Type the amount', 'How much came from BOI.');
    if (await ask(`BOI sent ${inr(v)} to ${n.who}?`, 'It comes off BOI.', 'Yes')) run(() => db.addBankToPerson('BOI', n.who, v), () => setTook('')); };
  const c = cash ?? (n.done ? String(n.done.cash) : ''), a = acct ?? (n.done ? String(n.done.acct) : ''), has = num(c) + num(a), diff = n.sum && Number.isFinite(has) ? Math.round((has - n.sum.should) * 100) / 100 : null;
  const save = async () => {
    if (!Number.isFinite(has)) return Alert.alert('Type both amounts', '0 if there is none.');
    if (!(await ask('Save this count?', `Cash ${inr(num(c))}\nIn the account ${inr(num(a))}\n= ${inr(has)}${diff != null ? `\n\n${off(diff)}` : ''}`, 'Save'))) return;
    run(() => db.saveNightCount(d.day, num(c), num(a)), () => { setCash(null); setAcct(null); });
  };
  const Line = ({ k, v, big, col }: { k: string; v: string; big?: boolean; col?: string }) => <View style={s.row}><Text style={[s.t, { flex: 1, fontWeight: big ? '800' : '500' }]}>{k}</Text><Text style={[s.t, s.num, { fontWeight: '800', fontSize: big ? 18 : 15, color: col ?? C.ink }]}>{v}</Text></View>;
  const Type = ({ k, label, v, set }: { k: string; label: string; v: string; set: (t: string) => void }) => <View style={s.row}><Text style={[s.t, { flex: 1, fontWeight: '700' }]}>{label}</Text>
    <TextInput value={v} onChangeText={set} keyboardType="decimal-pad" selectTextOnFocus placeholder="0" placeholderTextColor={C.sub} accessibilityLabel={k} style={box} /></View>;
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <DateBar />
        {n.others.length > 0 && <View style={[s.card, { gap: 8 }]}>
          <Text style={s.h2}>Take the cash from</Text>
          {n.others.map((p) => <View key={p.name} style={s.row}><Text style={[s.t, { flex: 1 }]}>{p.name} <Text style={{ fontWeight: '800' }}>{inr(p.amount)}</Text></Text><Btn small title="Got it" icon="checkmark" onPress={() => take(p)} /></View>)}
        </View>}
        <View style={[s.card, { gap: 8 }]}>
          <Text style={s.h2}>1. Pay GCMMF</Text>
          <Line k={`Bill tonight${b.bills ? '' : ' (about)'}`} v={b.total > 0 ? rs(b.total) : 'No orders yet'} />
          {b.credit > 0 && <Line k="Less empty crates" v={`− ${rs(b.credit)}`} />}
          {b.last != null && <Line k="GCMMF balance last night" v={`${b.last < 0 ? '−' : ''}${rs(Math.abs(b.last))}`} col={b.last < 0 ? C.red : undefined} />}
          {b.paid > 0 && <Line k="Paid today" v={rs(b.paid)} col={C.green} />}
          {b.pay != null ? <Line big k={b.pay > 0 ? 'Still to pay' : 'Paid'} v={b.pay > 0 ? rs(b.pay) : '✓'} col={b.pay > 0 ? C.red : C.green} />
            : b.missing > 0 ? <Text style={[s.sub, { color: C.red }]}>The balance here is below zero, so a payment of about {rs(b.missing)} is not entered. See the amount in the GCMMF app and type it below.</Text> : null}
          <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>{[n.who, 'BOI'].map((x) => <Chip key={x} on={payer === x} text={x === 'BOI' ? 'From BOI' : `From ${x}'s account`} onPress={() => setFrom(x)} />)}</View>
          {Type({ k: 'Amount paid to GCMMF', label: 'Amount paid', v: payText, set: setAmt })}
          <Btn icon="checkmark-circle" title="Paid" onPress={pay} />
        </View>
        <View style={[s.card, { gap: 8 }]}>
          <Text style={s.h2}>2. Count what is with {first}</Text>
          {n.sum ? <>
            <Line k={`Counted on ${dm(n.sum.from)}`} v={rs(n.sum.start)} />
            <Line k="+ From shops, cash and UPI" v={rs(n.sum.shops)} />
            {n.sum.got > 0 && <Line k="+ From riders and BOI" v={rs(n.sum.got)} />}
            {n.sum.banked > 0 && <Line k="− Paid to GCMMF or bank" v={rs(n.sum.banked)} />}
            {n.sum.spent > 0 && <Line k="− Expenses paid in cash" v={rs(n.sum.spent)} />}
            {n.sum.gave > 0 && <Line k="− Given to others" v={rs(n.sum.gave)} />}
            <Line big k="Should be" v={rs(n.sum.should)} />
          </> : <Text style={s.sub}>First count: the app starts from this. From the next night it shows short or extra.</Text>}
          {Type({ k: 'Cash in hand', label: 'Cash in hand', v: c, set: setCash })}
          {Type({ k: 'Business money in the account', label: 'Business money in the account', v: a, set: setAcct })}
          {diff != null && <Line big k="Tonight" v={off(diff)} col={tone(diff)} />}
          <Btn icon="save-outline" title={n.done ? 'Save the count again' : 'Save the count'} onPress={save} />
        </View>
        {n.nights.length > 0 && <View style={[s.card, { gap: 6 }]}><Text style={s.h2}>Each night</Text>{n.nights.map((x) => <Line key={x.day} k={`${dm(x.day)} · ${rs(x.has)}`} v={x.diff == null ? 'first count' : off(x.diff)} col={x.diff == null ? C.sub : tone(x.diff)} />)}</View>}
        <View style={[s.card, { gap: 8 }]}>
          <Text style={s.h2}>BOI sent money to {first}?</Text>
          {Type({ k: 'Amount from BOI', label: 'Amount', v: took, set: setTook })}
          <Btn small kind="ghost" icon="arrow-redo-outline" title="Save" onPress={bank} />
        </View>
        <Btn kind="ghost" icon="receipt-outline" title="An expense was paid" onPress={() => navigation.navigate('Expenses')} />
        <Btn kind="ghost" icon="cloud-upload-outline" title="Next day: match the original statement" onPress={() => navigation.navigate('StatementMatch')} />
        <Pressable onPress={() => navigation.navigate('Money')} accessibilityRole="button" style={[s.row, { justifyContent: 'center', paddingVertical: 8 }]}><Text style={{ color: C.blue, fontWeight: '700' }}>Something else: bank deposit, another person ›</Text></Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}
