import React, { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { cashRecipients, session } from '../cloud';
import { C, s, Btn, useData, ask } from '../ui';
import { inr } from '../logic';
import DateBar from './DateBar';
import { Chip } from './Retailers';
import PayChips from './PayChips';

const hm = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
const ownAmount = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
type How = 'deposit' | 'transfer' | 'handover' | 'gcmmf';
const HOW: { k: How; t: string; icon: any }[] = [
  { k: 'deposit', t: 'Cash deposit', icon: 'business-outline' },
  { k: 'transfer', t: 'UPI to bank', icon: 'phone-portrait-outline' },
  { k: 'handover', t: 'Handed over', icon: 'people-outline' },
  { k: 'gcmmf', t: 'Paid GCMMF from own account', icon: 'receipt-outline' }, // ops / admin only
];
const LINES: { k: keyof db.CashRow; t: string }[] = [
  { k: 'opening', t: 'In hand at start' },
  { k: 'collected', t: 'Cash collected' },
  { k: 'upi', t: 'UPI received' },
  { k: 'got', t: 'Got from others' },
  { k: 'gave', t: 'Handed over' },
  { k: 'banked', t: 'Bank / GCMMF' },
  { k: 'closing', t: 'In hand now' },
];

/**
 * Cash in hand (1.41.0, client 7-Dec-2026): one column per person (Deepika at the stock point, each route's rider). Cash collected from
 * the shops of a rider's route is with that rider; stock point sales are with Deepika. Then it is deposited in the bank, transferred to
 * the bank, or handed over to another person, until nobody holds any.
 */
export default function CashHand({ route, navigation }: any) {
  const [d] = useData(() => {
    const day = db.workDay(), ops = db.isOps(), own = db.canRecordOwnCash() ? session()?.user.name ?? '' : '';
    const ledger = ops || own ? db.cashLedger(day) : null;
    return { day, ops, own, lines: ops ? db.collectedByLine(day).filter((line) => line.cash || line.upi) : [],
      people: ledger?.people.filter((p) => ops || p.name === own) ?? [], everyone: ops ? ledger?.everyone ?? [] : [],
      moves: ledger?.moves.filter((t) => ops || t.from_acct === own || t.to_acct === own) ?? [],
      total: ledger?.total ?? 0, fromCollections: ops ? ledger?.fromCollections ?? 0 : 0, pays: ops ? db.paymentsOn(day) : own ? db.paymentsOn(day).filter((p) => p.by === own && /cash/i.test(p.mode)) : [] };
  });
  const [showPays, setShowPays] = useState(!!route?.params?.pays);
  const [from, setFrom] = useState<string>(route?.params?.from ?? ''); // the Money page opens this form already set
  const [how, setHow] = useState<How>(route?.params?.how ?? 'deposit');
  const [to, setTo] = useState('');
  const [amt, setAmt] = useState('');
  const [note, setNote] = useState('');
  const [via, setVia] = useState(''); // UPI to bank: whose UPI sent it ('' = the giver's own)
  const [recipients, setRecipients] = useState<string[]>([]);
  const names = d.everyone;
  const lines = LINES.filter((l) => l.k !== 'upi' || d.people.some((p) => p.upi)); // only when someone got UPI in their own account
  const giver = d.own || from, bank = d.ops && (db.BANKS as readonly string[]).includes(from); // bank -> a person's account
  const people = how === 'handover' || bank;
  const held = (n: string) => d.people.find((p) => p.name === n)?.closing ?? 0;
  const money = (amount: number) => d.own ? ownAmount.format(amount) : inr(amount);
  const loadRecipients = () => cashRecipients().then(setRecipients).catch((e: Error) => Alert.alert('Could not load users', e.message));
  useEffect(() => { if (d.own) loadRecipients(); else if (d.ops) cashRecipients().then(setRecipients).catch(() => {}); }, [d.own, d.ops]);
  const all = [...new Set([...names, ...(d.ops ? [...recipients, session()?.user.name ?? ''] : [])])].filter((n) => n && n !== db.CASH_OFFICE); // ops: every active user can be given money
  const upiNames = (d.own ? recipients : all).filter((n) => n !== giver);
  const pickFrom = (n: string) => { setFrom(n); const h = held(n); setAmt(h > 0 ? String(h) : ''); if (to === n) setTo(''); };
  const save = async () => {
    const a = Number(amt);
    if (d.ops && !bank && a > held(giver) + 0.004 && !(await ask('More than in hand', `${giver} has ${inr(held(giver))} in hand. Save ${inr(a)} anyway?`, 'Save'))) return;
    try {
      if (bank) db.addBankToPerson(from, to, a, note); else db.addCashMove(how, giver, to, a, [how === 'transfer' && via.trim() && via.trim() !== giver ? `UPI by ${via.trim()}` : '', note.trim()].filter(Boolean).join(' · '));
      setAmt(''); setNote(''); setTo(''); setVia('');
    } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const del = async (t: db.Transfer) => {
    if (!(await ask('Delete this entry?', `${t.from_acct} → ${t.to_acct}: ${inr(t.amount)}`, 'Delete'))) return;
    try { db.deleteTransfer(t.id); } catch (e: any) { Alert.alert('Not deleted', e.message); }
  };
  const cell = { width: 104, paddingVertical: 6, paddingHorizontal: 6 };
  if (!d.ops && !d.own) return <SafeAreaView style={s.screen}><Text style={s.pad}>Cash handovers are unavailable for this login.</Text></SafeAreaView>;
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <DateBar />
        {!d.own && <Text style={s.sub}>Cash is with the person who entered the payment. Enter each handover, cash deposit or UPI transfer to the bank.</Text>}
        {d.day < db.CASH_FROM ? <Text style={s.sub}>Cash in hand starts on 7 Dec 2026.</Text> : (
          <View style={[s.card, { padding: 0, overflow: 'hidden' }]}>
            <View style={{ flexDirection: 'row' }}>
              <View style={{ borderRightWidth: 1, borderColor: C.line }}>
                <View style={[cell, { width: 118, backgroundColor: C.blueSoft }]}><Text style={[s.label, { color: C.blue }]}>Person</Text></View>
                {lines.map((l) => <View key={l.k} style={[cell, { width: 118, borderTopWidth: 1, borderColor: C.line }]}><Text style={[s.sub, { color: C.ink, fontWeight: l.k === 'closing' ? '800' : '500' }]}>{l.t}</Text></View>)}
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator>
                {d.people.map((p) => (
                  <View key={p.name} style={{ borderRightWidth: 1, borderColor: C.line }}>
                    <View style={[cell, { backgroundColor: C.blueSoft }]}><Text style={[s.t, { fontWeight: '800', color: C.blue }]} numberOfLines={1}>{p.name}</Text></View>
                    {lines.map((l) => { const v = p[l.k] as number; const last = l.k === 'closing'; return (
                      <View key={l.k} style={[cell, { borderTopWidth: 1, borderColor: C.line, backgroundColor: last ? (v > 0.004 ? C.butterSoft : C.greenSoft) : undefined }]}>
                        <Text style={[s.num, { textAlign: 'right', fontWeight: last ? '800' : '600', color: last && v < -0.004 ? C.red : C.ink }]}>{Math.abs(v) < 0.005 ? '—' : `${l.k === 'gave' || l.k === 'banked' ? '− ' : ''}${money(v)}`}</Text>
                      </View>); })}
                  </View>
                ))}
              </ScrollView>
            </View>
            <View style={[s.row, { padding: 10, borderTopWidth: 1, borderColor: C.line }]}>
              <Text style={[s.t, { flex: 1, fontWeight: '700' }]}>{d.own ? 'Your cash in hand' : 'Cash with everyone'}</Text>
              <Text style={[s.h2, s.num, { color: C.ink }]}>{money(d.own ? held(d.own) : d.total)}</Text>
            </View>
            {d.lines.length > 0 && <Text style={[s.sub, { paddingHorizontal: 10, paddingBottom: 8 }]}>Collected today by business: {d.lines.map((l) => `${l.name}: cash ${inr(l.cash)}, UPI ${inr(l.upi)} (bank: ${l.bank})`).join(' · ')}. Deposit each business's cash in its own bank.</Text>}
            {d.fromCollections > 0 && <Text style={[s.sub, { paddingHorizontal: 10, paddingBottom: 8 }]}>Includes {inr(d.fromCollections)} deposited today on Collections vs bank (no person named): taken off whoever held that day's cash, the biggest holder first. To name the person, enter the deposit here under "Cash given".</Text>}
          </View>
        )}

        {d.ops && db.cashStart(d.day) && <Btn small kind="ghost" icon="time-outline" title="Entries before the start date" onPress={() => navigation.navigate('OldMoney')} />}
        {db.isAdmin() && <Btn small kind="ghost" icon="flag-outline" title={db.cashStart(d.day) ? `Counted from ${db.cashStart(d.day)!.k.split('-').reverse().join('-')}: change` : 'Start from a new date'} onPress={() => navigation.navigate('MoneyStart')} />}
        {d.day >= db.CASH_FROM && (
          <View style={[s.card, { gap: 8 }]}>
            <Text style={s.h2}>Cash given</Text>
            {d.ops && <>
              <Text style={s.label}>Who gives</Text>
              <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>{names.map((n) => <Chip key={n} on={from === n} text={`${n}${held(n) > 0.004 ? ` · ${inr(held(n))}` : ''}`} onPress={() => pickFrom(n)} />)}
                {db.BANKS.map((n) => <Chip key={n} on={from === n} text={`${n} (bank)`} onPress={() => { setFrom(n); setTo(''); setAmt(''); setVia(''); }} />)}</View>
            </>}
            {bank && <Text style={s.sub}>{from} sent money to a person's own account. It comes off {from} and stays with that person until they pay GCMMF.</Text>}
            {!bank && <Text style={s.label}>What happened</Text>}
            {!bank && <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>{HOW.filter((h) => d.ops || h.k !== 'gcmmf').map((h) => <Chip key={h.k} on={how === h.k} text={h.t} onPress={() => { setHow(h.k); setTo(''); }} />)}</View>}
            {!bank && how === 'gcmmf' && <Text style={s.sub}>{from || 'This person'} paid GCMMF from a personal account. It comes off the money with them and counts as paid to GCMMF. The BOI balance does not change.</Text>}
            {(bank || how !== 'gcmmf') && <Text style={s.label}>{bank ? 'Sent to (person)' : how === 'handover' ? 'Given to' : 'Into bank'}</Text>}
            {(bank || how !== 'gcmmf') && <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>
              {(bank ? all : how === 'handover' ? (d.own ? recipients : [...all.filter((n) => n !== from), ...(names.includes(db.CASH_OFFICE) || from === db.CASH_OFFICE ? [] : [db.CASH_OFFICE])]) : [...db.BANKS]).map((n) => <Chip key={n} on={to === n} text={n} onPress={() => setTo(n)} />)}
            </View>}
            {!bank && how === 'transfer' && !!giver && <>
              <Text style={s.label}>Sent from whose UPI</Text>
              <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>
                <Chip on={!via || via === giver} text={d.own ? 'My UPI' : giver} onPress={() => setVia('')} />
                {upiNames.map((n) => <Chip key={n} on={via === n} text={n} onPress={() => setVia(n)} />)}
              </View>
              <TextInput value={upiNames.includes(via) || via === giver ? '' : via} onChangeText={setVia} placeholder="Someone else: type the name"
                style={{ fontSize: 15, color: C.ink, borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 }} />
              {!!via.trim() && via.trim() !== giver && <Text style={s.sub}>{d.own ? 'You gave' : `${giver} gave`} the cash and {via.trim()} sent it to the bank. It comes off {d.own ? 'your cash' : `${giver}'s cash`}. Do not enter a handover for it as well.</Text>}
            </>}
            {how === 'handover' && !!d.own && !recipients.length && <Btn kind="ghost" title="Reload users" onPress={loadRecipients} />}
            {people && d.ops && <TextInput value={all.includes(to) || to === db.CASH_OFFICE ? '' : to} onChangeText={setTo} placeholder="Someone else: type the name"
              style={{ fontSize: 15, color: C.ink, borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 }} />}
            <View style={{ gap: 8 }}>
              <TextInput value={amt} onChangeText={(v) => setAmt(v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" placeholder="Amount ₹" selectTextOnFocus
                style={{ fontSize: 18, fontWeight: '800', color: C.ink, borderWidth: 1.5, borderColor: C.butter, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 }} />
              <TextInput value={note} onChangeText={setNote} placeholder="Note (optional)"
                style={{ fontSize: 15, color: C.ink, borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 }} />
            </View>
            <Btn icon="checkmark" title="Save" disabled={!giver || (!to.trim() && (bank || how !== 'gcmmf')) || !(Number(amt) > 0)} onPress={save} />
          </View>
        )}

        {!!d.own && d.pays.length > 0 && (
          <View style={[s.card, { gap: 6 }]}>
            <Text style={s.h2}>Cash you received today</Text>
            {([['Stock point sales', d.pays.filter((p) => p.note === 'Sale at stock point')], ['Collected from shops', d.pays.filter((p) => p.note !== 'Sale at stock point')]] as const).filter(([, l]) => l.length > 0).map(([t, l]) => (
              <View key={t} style={s.row}><Text style={[s.t, { flex: 1, fontWeight: '700' }]}>{t}</Text><Text style={[s.t, s.num, { fontWeight: '800', color: C.green }]}>{money(l.reduce((a, p) => a + p.amount, 0))}</Text></View>
            ))}
            {d.pays.map((p) => (
              <View key={p.id} style={[s.row, { borderTopWidth: 1, borderColor: C.line, paddingTop: 6 }]}>
                <Text style={[s.t, { flex: 1 }]} numberOfLines={1}>{p.shop} <Text style={s.sub}>{hm(p.at)}{p.note === 'Sale at stock point' ? ' · stock point sale' : ''}</Text></Text>
                <Text style={[s.t, s.num, { fontWeight: '800' }]}>{money(p.amount)}</Text>
              </View>
            ))}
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
              <View key={p.id} style={[s.row, { borderTopWidth: 1, borderColor: C.line, paddingTop: 6, gap: 6, flexWrap: 'wrap' }]}>
                <View style={{ flexGrow: 1, flexBasis: '100%' }}>
                  <Text style={s.t} numberOfLines={1}>{p.shop} <Text style={[s.num, { fontWeight: '800' }]}>{inr(p.amount)}</Text></Text>
                  <Text style={s.sub} numberOfLines={1}>{hm(p.at)}{p.route ? ` · ${p.route}` : ''}{p.by ? ` · by ${p.by}` : ''}{p.mode === 'UPI' && !p.upi_to ? ' · UPI: which account?' : ''}</Text>
                </View>
                {p.mode === 'Cash' || p.mode === 'UPI' ? <PayChips value={{ mode: p.mode, to: p.upi_to }} onPick={(w) => { try { db.markPayments([p.id], w); } catch (e: any) { Alert.alert('Not changed', e.message); } }} /> : <Text style={s.sub}>{p.mode}</Text>}
              </View>
            ))}
          </View>
        )}

        <Text style={s.h2}>Today's entries</Text>
        {!d.moves.length && <Text style={s.sub}>No cash given yet today.</Text>}
        {d.moves.map((t) => (
          <View key={t.id} style={[s.card, s.row, { paddingVertical: 8 }]}>
            <Ionicons name={t.kind === 'handover' ? 'people-outline' : 'business-outline'} size={20} color={C.blue} />
            <View style={{ flex: 1 }}>
              <Text style={s.t}><Text style={{ fontWeight: '700' }}>{t.from_acct}</Text> → <Text style={{ fontWeight: '700' }}>{t.to_acct}</Text></Text>
              <Text style={s.sub}>{hm(t.at)} · {t.kind === 'handover' ? 'Handed over' : t.kind === 'person' ? 'From the bank to a person' : t.note || 'To bank'}{(t.kind === 'handover' || t.kind === 'person') && t.note ? ` · ${t.note}` : ''}{t.by_name ? ` · by ${t.by_name}` : ''}</Text>
            </View>
            <Text style={[s.t, s.num, { fontWeight: '800' }]}>{money(t.amount)}</Text>
            {d.ops && <Pressable onPress={() => del(t)} hitSlop={8} accessibilityLabel="Delete entry"><Ionicons name="trash-outline" size={18} color={C.red} /></Pressable>}
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}
