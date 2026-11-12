import React, { useState } from 'react';
import { ScrollView, Text, View, Pressable, Alert, Linking } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, useData, Btn, Sheet, Field, Pill } from '../ui';
import { inr, reminderText } from '../logic';
import { fmtDate, openWhatsApp } from '../files';
import { Chip, RetailerForm } from './Retailers';

const MODES = ['Cash', 'UPI', 'Cheque', 'Bank'];

export default function Retailer({ navigation, route }: any) {
  const id: number = route.params.id;
  const [d] = useData(() => {
    const r = db.retailer(id);
    return r ? { r, orders: db.ordersOf(id), pays: db.paymentsOf(id), age: db.ageOf(r), biz: db.getBiz() } : null;
  }, [id]);
  const [pay, setPay] = useState(false);
  const [amt, setAmt] = useState('');
  const [mode, setMode] = useState('Cash');
  const [note, setNote] = useState('');
  const [edit, setEdit] = useState<db.Retailer | null>(null);

  if (!d) return <View style={s.screen} />;
  const { r, orders, pays, age, biz } = d;
  const ledger = [
    ...orders.map((o) => ({ k: 'o' + o.id, kind: 'order' as const, id: o.id, amount: o.total, at: o.created_at, sub: `Order #${o.id}` })),
    ...pays.map((p) => ({ k: 'p' + p.id, kind: 'pay' as const, id: p.id, amount: p.amount, at: p.created_at, sub: p.mode + (p.note ? ' · ' + p.note : '') })),
  ].sort((a, b) => b.at - a.at);

  const wa = async (text: string) => {
    if (!r.phone) return Alert.alert('No WhatsApp number', 'Add a mobile number for this retailer first.', [{ text: 'OK' }, { text: 'Edit', onPress: () => setEdit(r) }]);
    try { await openWhatsApp(r.phone, text); } catch (e: any) { Alert.alert('WhatsApp', e.message); }
  };
  const remind = () => {
    const last = pays[0];
    wa(reminderText(r.name, biz.name, r.due, last && { amount: last.amount, date: fmtDate(last.created_at) }));
  };
  const savePay = () => {
    const a = Number(amt);
    if (!(a > 0)) return Alert.alert('Enter the amount received');
    db.addPayment(r.id, a, mode, note.trim());
    setPay(false); setAmt(''); setNote('');
    const left = r.due - a;
    Alert.alert('Payment recorded', `${inr(a)} received. Balance now ${inr(left)}.`, [
      { text: 'Done' },
      { text: 'Send receipt', onPress: () => wa(`Dear ${r.name},\n\nReceived *${inr(a)}* (${mode}) on ${fmtDate(Date.now())}. Thank you!\nBalance due: *${inr(left)}*\n\n— ${biz.name}`) },
    ]);
  };
  const removePay = (pid: number, amount: number) => Alert.alert('Delete this payment?', `${inr(amount)} will be added back to the due.`, [
    { text: 'Keep', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => db.deletePayment(pid) },
  ]);

  const tone = r.due > 0 ? C.red : C.green;
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        <View style={s.card}>
          <View style={s.row}>
            <View style={{ flex: 1 }}>
              <Text style={[s.h1, { fontSize: 22 }]}>{r.name}</Text>
              <Text style={s.sub}>{[r.area, r.phone ? '+' + r.phone : 'No phone'].filter(Boolean).join(' · ')}</Text>
            </View>
            <Pressable onPress={() => setEdit(r)} hitSlop={10} accessibilityLabel="Edit retailer"><Ionicons name="create-outline" size={22} color={C.blue} /></Pressable>
          </View>
          <View style={{ marginTop: 14 }}>
            <Text style={s.label}>{r.due >= 0 ? 'Balance due' : 'Advance'}</Text>
            <Text style={[{ fontSize: 34, fontWeight: '800', color: tone }, s.num]}>{inr(Math.abs(r.due))}</Text>
            <View style={[s.row, { flexWrap: 'wrap', marginTop: 4 }]}>
              {r.due > 0 && age > 0 && <Pill tone={age > 15 ? 'red' : 'butter'} text={age === Infinity ? 'Opening balance unpaid' : `Oldest unpaid: ${age} days`} />}
              <Text style={s.sub}>Billed {inr(r.ordered)} · Paid {inr(r.paid)}{r.opening_due ? ` · Opening ${inr(r.opening_due)}` : ''}</Text>
            </View>
          </View>
        </View>

        <View style={s.row}>
          <Btn style={{ flex: 1 }} icon="cart-outline" title="New order" onPress={() => navigation.navigate('NewOrder', { retailerId: r.id })} />
          <Btn style={{ flex: 1 }} kind="butter" icon="cash-outline" title="Payment" onPress={() => { setAmt(r.due > 0 ? String(r.due) : ''); setPay(true); }} />
        </View>
        <View style={s.row}>
          <Btn style={{ flex: 1 }} kind="wa" icon="logo-whatsapp" title="Remind" disabled={r.due <= 0} onPress={remind} />
          <Btn style={{ flex: 1 }} kind="ghost" icon="call-outline" title="Call" disabled={!r.phone} onPress={() => Linking.openURL('tel:+' + r.phone)} />
        </View>

        <Text style={[s.label, { marginTop: 6 }]}>Ledger</Text>
        {ledger.length === 0 && <Text style={s.sub}>No orders or payments yet.</Text>}
        {ledger.map((e) => (
          <Pressable key={e.k} style={[s.card, s.row, { paddingVertical: 11 }]}
            onPress={() => e.kind === 'order' ? navigation.navigate('Order', { id: e.id }) : null}
            onLongPress={() => e.kind === 'pay' ? removePay(e.id, e.amount) : null}>
            <Ionicons name={e.kind === 'order' ? 'cube-outline' : 'cash-outline'} size={20} color={e.kind === 'order' ? C.blue : C.green} />
            <View style={{ flex: 1 }}><Text style={s.t}>{e.sub}</Text><Text style={s.sub}>{fmtDate(e.at)}</Text></View>
            <Text style={[s.t, s.num, { fontWeight: '700', color: e.kind === 'order' ? C.ink : C.green }]}>{e.kind === 'order' ? '' : '− '}{inr(e.amount)}</Text>
          </Pressable>
        ))}
        {pays.length > 0 && <Text style={[s.sub, { textAlign: 'center' }]}>Long-press a payment to delete it.</Text>}
      </ScrollView>

      <Sheet visible={pay} onClose={() => setPay(false)} title={`Payment from ${r.name}`}>
        <Field label="Amount received ₹" value={amt} onChangeText={setAmt} keyboardType="decimal-pad" autoFocus selectTextOnFocus />
        <View style={[s.row, { flexWrap: 'wrap' }]}>{MODES.map((m) => <Chip key={m} on={mode === m} text={m} onPress={() => setMode(m)} />)}</View>
        <Field label="Note" value={note} onChangeText={setNote} placeholder="Cheque no., UPI ref…" />
        <Btn icon="checkmark" title="Save payment" onPress={savePay} />
      </Sheet>
      <RetailerForm value={edit} onClose={() => setEdit(null)} onDeleted={() => navigation.goBack()} />
    </SafeAreaView>
  );
}
