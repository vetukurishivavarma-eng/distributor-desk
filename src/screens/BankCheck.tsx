import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as db from '../db';
import { C, s, Btn, Field, Pill, Sheet, ask, useData } from '../ui';
import { inr } from '../logic';
import { fmtDate } from '../files';
import DateBar from './DateBar';
import { Chip } from './Retailers';
import { Section, Row } from './DayClose';

/**
 * Collections vs bank. Shops pay into the collection account (Bank of India); from there money is transferred to GCMMF and HDFC.
 * For the working date: what was collected from shops against what was transferred out; the gap is money not sent on yet.
 */
export default function BankCheck() {
  const [d] = useData(() => { const day = db.workDay(); return { day, b: db.bankDay(day) }; });
  const [open, setOpen] = useState(false);
  const [amt, setAmt] = useState(''), [to, setTo] = useState<string>('GCMMF'), [other, setOther] = useState(''), [note, setNote] = useState('');
  const b = d.b;
  const dest = to === 'Other' ? other : to;

  const add = () => {
    try { db.addTransfer(Number(amt), dest, note); setOpen(false); setAmt(''); setNote(''); setOther(''); }
    catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const remove = async (t: db.Transfer) => {
    if (!(await ask('Delete this transfer?', `${inr(t.amount)} to ${t.to_acct}${t.note ? ` · ${t.note}` : ''}`, 'Delete'))) return;
    try { db.deleteTransfer(t.id); } catch (e: any) { Alert.alert('Not deleted', e.message); }
  };
  const byAcct = db.TRANSFER_TO.map((a) => [a, b.list.filter((t) => t.to_acct === a).reduce((x, t) => x + t.amount, 0)] as const);
  const otherSent = b.list.filter((t) => !(db.TRANSFER_TO as readonly string[]).includes(t.to_acct)).reduce((x, t) => x + t.amount, 0);

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <DateBar />
      <Text style={s.sub}>Shops pay into Bank of India. Enter every transfer out of it (to GCMMF, HDFC) with its UTR. Collected and transferred should match.</Text>

      <Section icon="wallet-outline" title="Collected from shops">
        {b.modes.length ? b.modes.map((m) => <Row key={m.mode} k={m.mode} v={inr(m.t)} />) : <Text style={s.sub}>No payments entered on this day.</Text>}
        <Row k="Total collected" v={inr(b.collected)} big />
      </Section>

      <Section icon="swap-horizontal-outline" title="Transferred from Bank of India">
        {byAcct.filter(([, v]) => v).map(([a, v]) => <Row key={a} k={'To ' + a} v={inr(v)} />)}
        {otherSent ? <Row k="To other" v={inr(otherSent)} /> : null}
        <Row k="Total transferred" v={inr(b.sent)} big />
        {b.list.map((t) => (
          <Pressable key={t.id} onLongPress={() => remove(t)} style={[s.row, { paddingVertical: 7, borderTopWidth: 1, borderTopColor: C.line }]}>
            <Ionicons name="arrow-forward-circle-outline" size={18} color={C.blue} />
            <View style={{ flex: 1 }}>
              <Text style={s.t}>To {t.to_acct}{t.note ? ` · ${t.note}` : ''}</Text>
              <Text style={s.sub}>{new Date(t.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}{t.by_name ? ` · ${t.by_name}` : ''}</Text>
            </View>
            <Text style={[s.t, s.num, { fontWeight: '700' }]}>{inr(t.amount)}</Text>
          </Pressable>
        ))}
        {b.list.length > 0 && <Text style={s.sub}>Long-press a transfer to delete it (only while the day is open).</Text>}
        <Btn icon="add-circle" kind="butter" title="Add transfer" onPress={() => setOpen(true)} />
      </Section>

      <View style={[s.card, { gap: 6, borderColor: b.diff ? C.red : C.green, borderWidth: 2 }]}>
        <View style={[s.row, { justifyContent: 'space-between' }]}>
          <Text style={s.h2}>Difference this day</Text>
          {b.diff === 0 ? <Pill tone="green" text="Matches" /> : <Pill tone="red" text={inr(Math.abs(b.diff))} />}
        </View>
        <Text style={[s.t, { color: b.diff ? C.red : C.green }]}>
          {b.diff > 0 ? `${inr(b.diff)} collected but not transferred yet.` : b.diff < 0 ? `${inr(-b.diff)} more transferred than collected this day (money from an earlier day?).` : 'Everything collected was transferred.'}
        </Text>
        {b.carried != null && (
          <Text style={s.sub}>Since {fmtDate(b.since!)} (first transfer entered): {b.carried > 0 ? `${inr(b.carried)} collected, not yet transferred` : b.carried < 0 ? `${inr(-b.carried)} more transferred than collected` : 'all collections transferred'}.</Text>
        )}
      </View>

      <Sheet visible={open} onClose={() => setOpen(false)} title="Transfer from Bank of India">
        <Field label="Amount (₹)" value={amt} onChangeText={(t) => setAmt(t.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" autoFocus />
        <Text style={s.label}>Sent to</Text>
        <View style={[s.row, { flexWrap: 'wrap' }]}>{[...db.TRANSFER_TO, 'Other'].map((a) => <Chip key={a} on={to === a} text={a} onPress={() => setTo(a)} />)}</View>
        {to === 'Other' && <Field label="Account" value={other} onChangeText={setOther} placeholder="e.g. SBI current account" />}
        <Field label="UTR / note" value={note} onChangeText={setNote} placeholder="UTR or reference no." />
        <Btn icon="checkmark" title="Save transfer" disabled={!(Number(amt) > 0) || !dest.trim()} onPress={add} />
      </Sheet>
    </ScrollView>
  );
}
