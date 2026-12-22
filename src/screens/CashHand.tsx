import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, useData, ask } from '../ui';
import { inr } from '../logic';
import DateBar from './DateBar';
import { Chip } from './Retailers';

const hm = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
type How = 'deposit' | 'transfer' | 'handover';
const HOW: { k: How; t: string; icon: any }[] = [
  { k: 'deposit', t: 'Deposited in bank', icon: 'business-outline' },
  { k: 'transfer', t: 'Transferred to bank', icon: 'phone-portrait-outline' },
  { k: 'handover', t: 'Handed over', icon: 'people-outline' },
];
const LINES: { k: keyof db.CashRow; t: string }[] = [
  { k: 'opening', t: 'In hand at start' },
  { k: 'collected', t: 'Cash collected' },
  { k: 'got', t: 'Got from others' },
  { k: 'gave', t: 'Handed over' },
  { k: 'banked', t: 'To bank' },
  { k: 'closing', t: 'In hand now' },
];

/**
 * Cash in hand (1.41.0, client 7-Dec-2026): one column per person (Deepika at the stock point, each route's rider). Cash collected from
 * the shops of a rider's route is with that rider; stock point sales are with Deepika. Then it is deposited in the bank, transferred to
 * the bank, or handed over to another person, until nobody holds any.
 */
export default function CashHand() {
  const [d] = useData(() => ({ day: db.workDay(), lines: db.collectedByLine(db.workDay()).filter((line) => line.cash || line.upi), L: db.cashLedger(db.workDay()), ops: db.isOps(), pays: db.paymentsOn(db.workDay()) }));
  const [showPays, setShowPays] = useState(false);
  const [from, setFrom] = useState('');
  const [how, setHow] = useState<How>('deposit');
  const [to, setTo] = useState('');
  const [amt, setAmt] = useState('');
  const [note, setNote] = useState('');
  const names = d.L.everyone; // every person who can give / get cash (columns show only those with cash today)
  const held = (n: string) => d.L.people.find((p) => p.name === n)?.closing ?? 0;
  const pickFrom = (n: string) => { setFrom(n); const h = held(n); setAmt(h > 0 ? String(h) : ''); if (to === n) setTo(''); };
  const save = async () => {
    const a = Number(amt);
    if (from && a > held(from) + 0.004 && !(await ask('More than in hand', `${from} has ${inr(held(from))} in hand. Save ${inr(a)} anyway?`, 'Save'))) return;
    try {
      db.addCashMove(how, from, to, a, note);
      setAmt(''); setNote(''); setTo('');
    } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const del = async (t: db.Transfer) => {
    if (!(await ask('Delete this entry?', `${t.from_acct} → ${t.to_acct}: ${inr(t.amount)}`, 'Delete'))) return;
    try { db.deleteTransfer(t.id); } catch (e: any) { Alert.alert('Not deleted', e.message); }
  };
  const cell = { width: 104, paddingVertical: 6, paddingHorizontal: 6 };
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <DateBar />
        <Text style={s.sub}>Cash is with the person who entered the payment. Enter each hand-over (to Prasad, Shyam…), bank deposit or UPI transfer to the bank, until nobody holds cash.</Text>
        {d.day < db.CASH_FROM ? <Text style={s.sub}>Cash in hand starts on 7 Dec 2026.</Text> : (
          <View style={[s.card, { padding: 0, overflow: 'hidden' }]}>
            <View style={{ flexDirection: 'row' }}>
              <View style={{ borderRightWidth: 1, borderColor: C.line }}>
                <View style={[cell, { width: 118, backgroundColor: C.blueSoft }]}><Text style={[s.label, { color: C.blue }]}>Person</Text></View>
                {LINES.map((l) => <View key={l.k} style={[cell, { width: 118, borderTopWidth: 1, borderColor: C.line }]}><Text style={[s.sub, { color: C.ink, fontWeight: l.k === 'closing' ? '800' : '500' }]}>{l.t}</Text></View>)}
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator>
                {d.L.people.map((p) => (
                  <View key={p.name} style={{ borderRightWidth: 1, borderColor: C.line }}>
                    <View style={[cell, { backgroundColor: C.blueSoft }]}><Text style={[s.t, { fontWeight: '800', color: C.blue }]} numberOfLines={1}>{p.name}</Text></View>
                    {LINES.map((l) => { const v = p[l.k] as number; const last = l.k === 'closing'; return (
                      <View key={l.k} style={[cell, { borderTopWidth: 1, borderColor: C.line, backgroundColor: last ? (v > 0.004 ? C.butterSoft : C.greenSoft) : undefined }]}>
                        <Text style={[s.num, { textAlign: 'right', fontWeight: last ? '800' : '600', color: last && v < -0.004 ? C.red : C.ink }]}>{Math.abs(v) < 0.005 ? '—' : `${l.k === 'gave' || l.k === 'banked' ? '− ' : ''}${inr(v)}`}</Text>
                      </View>); })}
                  </View>
                ))}
              </ScrollView>
            </View>
            <View style={[s.row, { padding: 10, borderTopWidth: 1, borderColor: C.line }]}>
              <Text style={[s.t, { flex: 1, fontWeight: '700' }]}>Cash with everyone</Text>
              <Text style={[s.h2, s.num, { color: d.L.total > 0.004 ? '#8A5A0B' : C.green }]}>{inr(d.L.total)}</Text>
            </View>
            {d.lines.length > 0 && <Text style={[s.sub, { paddingHorizontal: 10, paddingBottom: 8 }]}>Collected today by business: {d.lines.map((l) => `${l.name}: cash ${inr(l.cash)}, UPI ${inr(l.upi)} (bank: ${l.bank})`).join(' · ')}. Deposit each business's cash in its own bank.</Text>}
            {d.L.fromCollections > 0 && <Text style={[s.sub, { paddingHorizontal: 10, paddingBottom: 8 }]}>Includes {inr(d.L.fromCollections)} deposited today on Collections vs bank (no person named): taken off whoever held that day's cash, the biggest holder first. To name the person, enter the deposit here under "Cash given".</Text>}
          </View>
        )}

        {d.ops && d.day >= db.CASH_FROM && (
          <View style={[s.card, { gap: 8 }]}>
            <Text style={s.h2}>Cash given</Text>
            <Text style={s.label}>Who gives</Text>
            <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>{names.map((n) => <Chip key={n} on={from === n} text={`${n}${held(n) > 0.004 ? ` · ${inr(held(n))}` : ''}`} onPress={() => pickFrom(n)} />)}</View>
            <Text style={s.label}>What happened</Text>
            <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>{HOW.map((h) => <Chip key={h.k} on={how === h.k} text={h.t} onPress={() => { setHow(h.k); setTo(''); }} />)}</View>
            <Text style={s.label}>{how === 'handover' ? 'Given to' : 'Into bank'}</Text>
            <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>
              {(how === 'handover' ? [...names.filter((n) => n !== from && n !== db.CASH_OFFICE), ...(names.includes(db.CASH_OFFICE) || from === db.CASH_OFFICE ? [] : [db.CASH_OFFICE])] : [...db.BANKS]).map((n) => <Chip key={n} on={to === n} text={n} onPress={() => setTo(n)} />)}
            </View>
            {how === 'handover' && <TextInput value={names.includes(to) || to === db.CASH_OFFICE ? '' : to} onChangeText={setTo} placeholder="Someone else: type the name (e.g. Mallina prasad)"
              style={{ fontSize: 15, color: C.ink, borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 }} />}
            <View style={{ gap: 8 }}>
              <TextInput value={amt} onChangeText={(v) => setAmt(v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" placeholder="Amount ₹" selectTextOnFocus
                style={{ fontSize: 18, fontWeight: '800', color: C.ink, borderWidth: 1.5, borderColor: C.butter, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 }} />
              <TextInput value={note} onChangeText={setNote} placeholder="Note (optional)"
                style={{ fontSize: 15, color: C.ink, borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 }} />
            </View>
            <Btn icon="checkmark" title="Save" disabled={!from || !to || !(Number(amt) > 0)} onPress={save} />
          </View>
        )}

        {d.ops && d.pays.length > 0 && (
          <View style={[s.card, { gap: 6 }]}>
            <Pressable onPress={() => setShowPays(!showPays)} style={s.row} accessibilityRole="button">
              <View style={{ flex: 1 }}>
                <Text style={s.h2}>Payments today: Cash or UPI?</Text>
                <Text style={s.sub}>{d.pays.filter((p) => p.mode === 'Cash').length} cash {inr(d.pays.filter((p) => p.mode === 'Cash').reduce((a, p) => a + p.amount, 0))} · {d.pays.filter((p) => p.mode === 'UPI').length} UPI {inr(d.pays.filter((p) => p.mode === 'UPI').reduce((a, p) => a + p.amount, 0))} · tap to check and change</Text>
              </View>
              <Ionicons name={showPays ? 'chevron-up' : 'chevron-down'} size={20} color={C.blue} />
            </Pressable>
            {showPays && d.pays.map((p) => (
              <View key={p.id} style={[s.row, { borderTopWidth: 1, borderColor: C.line, paddingTop: 6, gap: 6 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={s.t} numberOfLines={1}>{p.shop} <Text style={[s.num, { fontWeight: '800' }]}>{inr(p.amount)}</Text></Text>
                  <Text style={s.sub} numberOfLines={1}>{hm(p.at)}{p.route ? ` · ${p.route}` : ''}{p.by ? ` · by ${p.by}` : ''}</Text>
                </View>
                {p.mode === 'Cash' || p.mode === 'UPI' ? (['Cash', 'UPI'] as const).map((m) => (
                  <Pressable key={m} onPress={() => { try { db.setPaymentMode(p.id, m); } catch (e: any) { Alert.alert('Not changed', e.message); } }} accessibilityRole="radio" accessibilityState={{ selected: p.mode === m }}
                    style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 99, borderWidth: 1, borderColor: p.mode === m ? C.blue : C.line, backgroundColor: p.mode === m ? C.blue : '#fff' }}>
                    <Text style={{ fontWeight: '700', color: p.mode === m ? '#fff' : C.ink }}>{m}</Text>
                  </Pressable>)) : <Text style={s.sub}>{p.mode}</Text>}
              </View>
            ))}
          </View>
        )}

        <Text style={s.h2}>Today's entries</Text>
        {!d.L.moves.length && <Text style={s.sub}>No cash given yet today.</Text>}
        {d.L.moves.map((t) => (
          <View key={t.id} style={[s.card, s.row, { paddingVertical: 8 }]}>
            <Ionicons name={t.kind === 'handover' ? 'people-outline' : 'business-outline'} size={20} color={C.blue} />
            <View style={{ flex: 1 }}>
              <Text style={s.t}><Text style={{ fontWeight: '700' }}>{t.from_acct}</Text> → <Text style={{ fontWeight: '700' }}>{t.to_acct}</Text></Text>
              <Text style={s.sub}>{hm(t.at)} · {t.kind === 'handover' ? 'Handed over' : t.note || 'To bank'}{t.kind === 'handover' && t.note ? ` · ${t.note}` : ''}{t.by_name ? ` · by ${t.by_name}` : ''}</Text>
            </View>
            <Text style={[s.t, s.num, { fontWeight: '800' }]}>{inr(t.amount)}</Text>
            {d.ops && <Pressable onPress={() => del(t)} hitSlop={8} accessibilityLabel="Delete entry"><Ionicons name="trash-outline" size={18} color={C.red} /></Pressable>}
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}
