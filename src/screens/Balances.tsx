import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import * as db from '../db';
import { C, s, Btn, Field, useData } from '../ui';
import { inr } from '../logic';
import DateBar from './DateBar';
import { Chip } from './Retailers';
import { Section, Row } from './DayClose';
import { confirmGcmmfBalance } from '../gcmmf';

/**
 * 1.45.0 (client 17-Dec-2026): BOI, Central Bank and GCMMF, each EXPECTED (start statement + every entry the app knows) against the
 * STATEMENT (the balance typed from the bank / GCMMF). A difference is something that happened without the app knowing (bank
 * charges, interest, a GCMMF debit or credit note…): record it with its reason and expected moves; the statement stays as typed.
 */
const ddmmyy = (k: string) => k.split('-').reverse().join('-');
const NAME: Record<db.BookAcct, string> = { BOI: 'BOI', 'Central Bank': 'Central Bank', GCMMF: 'GCMMF (WD 1034045)' };

export default function Balances({ route, navigation }: any) {
  const [d, reload] = useData(() => { const day = db.workDay(); return { day, book: db.balanceBook(day), adj: db.bookAdjustments() }; });
  const [open, setOpen] = useState<db.BookAcct | null>(route?.params?.acct ?? null);
  const ops = db.isOps();
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <DateBar />
      <Text style={s.sub}>Expected = the statement it starts from + every entry in the app since. Type the statement balance from the bank or GCMMF: a difference means an entry the app does not know. Record it with its reason; the statement stays as typed.</Text>
      {ops && <Btn icon="cloud-upload-outline" title="Upload a statement and match it" onPress={() => navigation.navigate('StatementMatch', { acct: open ?? undefined })} />}
      {ops && db.cashStart(d.day) && <Btn small kind="ghost" icon="time-outline" title="Entries before the start date" onPress={() => navigation.navigate('OldMoney')} />}
      {d.book.map((b) => <Account key={b.acct} b={b} day={d.day} adj={d.adj.filter((a) => a.acct === b.acct)} ops={ops} open={open === b.acct}
        onOpen={() => setOpen(open === b.acct ? null : b.acct)} reload={reload} />)}
    </ScrollView>
  );
}

function Account({ b, day, adj, ops, open, onOpen, reload }: { b: db.BookLine; day: number; adj: db.BookAdj[]; ops: boolean; open: boolean; onOpen: () => void; reload: () => void }) {
  const [stmt, setStmt] = useState(''), [amt, setAmt] = useState(''), [sign, setSign] = useState<1 | -1>(-1), [reason, setReason] = useState(''), [note, setNote] = useState('');
  const k = db.dayKey(day), typedToday = b.statement?.k === k;
  const off = b.diff != null && Math.abs(b.diff) >= 1;
  const saveStmt = async () => {
    const v = Number(stmt.replace(/,/g, ''));
    if (!stmt.trim() || !Number.isFinite(v)) return Alert.alert('Type the balance', 'The balance on the statement at the end of this day (minus if overdrawn / we owe GCMMF).');
    if (b.acct === 'GCMMF' && !(await confirmGcmmfBalance(day, v))) return;
    try { db.saveStatement(b.acct, day, v); setStmt(''); reload(); } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const startHere = () => Alert.alert(`Start ${b.acct} from ${ddmmyy(k)}?`, 'Expected starts again from the statement typed on this day. Entries and differences before it are no longer counted.', [
    { text: 'Back', style: 'cancel' }, { text: 'Start here', onPress: () => { try { db.setBookFrom(b.acct, day); reload(); } catch (e: any) { Alert.alert('Not changed', e.message); } } }]);
  const record = () => {
    const v = Number(amt.replace(/,/g, ''));
    if (!(v > 0)) return Alert.alert('Type the amount', 'How much came in (+) or went out (−) without an entry in the app.');
    try { db.addBookAdjustment(b.acct, day, sign * v, reason, note); setAmt(''); setReason(''); setNote(''); reload(); } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const fill = () => { if (b.diff == null) return; setAmt(String(Math.abs(b.diff))); setSign(b.diff > 0 ? 1 : -1); };
  const del = (a: db.BookAdj) => Alert.alert('Delete this difference?', `${a.reason} ${inr(a.amount)} on ${ddmmyy(a.k)}`, [{ text: 'Keep', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => { try { db.deleteBookAdjustment(a.key); reload(); } catch (e: any) { Alert.alert('Not deleted', e.message); } } }]);
  return (
    <Section icon={b.acct === 'GCMMF' ? 'business-outline' : 'card-outline'} title={NAME[b.acct]}>
      <Pressable onPress={onOpen} accessibilityRole="button" style={{ gap: 4 }}>
        <Row k="Expected now" v={b.expected == null ? 'No statement yet' : inr(b.expected)} big tone={(b.expected ?? 0) < 0 ? C.red : C.ink} />
        {b.statement && <Row k={`Statement ${ddmmyy(b.statement.k)}`} v={inr(b.statement.amount)} />}
        {b.diff != null && <Row k={off ? `Differs on ${ddmmyy(b.statement!.k)} (statement − expected)` : `Matches on ${ddmmyy(b.statement!.k)}`} v={off ? `${b.diff > 0 ? '+' : '−'}${inr(Math.abs(b.diff))}` : '✓'} tone={off ? C.red : C.green} />}
        <Text style={{ color: C.blue, fontWeight: '700' }}>{open ? 'Hide ‹' : 'Details, statement, differences ›'}</Text>
      </Pressable>
      {open && <>
        {b.start && b.since && <>
          <Text style={[s.label, { marginTop: 6 }]}>How expected is made</Text>
          <Row k={`Start: statement ${ddmmyy(b.start.k)}`} v={inr(b.start.amount)} />
          <Row k={b.acct === 'GCMMF' ? '+ Paid to GCMMF since' : '+ Collections into the bank since'} v={inr(b.since.inn)} />
          <Row k={b.acct === 'GCMMF' ? '− GCMMF bills since' : '− Transfers out and expenses since'} v={inr(b.since.out)} />
          {b.acct === 'GCMMF' && <Row k="± Crates (held at start − held now) × deposit" v={inr(b.since.crates)} />}
          {Math.abs(b.since.adj) >= 0.005 && <Row k="± Differences recorded" v={inr(b.since.adj)} />}
          <Row k="= Expected" v={inr(b.expected!)} big />
        </>}
        {ops && <>
          <Text style={[s.label, { marginTop: 8 }]}>Statement balance at the end of {ddmmyy(k)}{typedToday ? ` (typed: ${inr(b.statement!.amount)})` : ''}</Text>
          <Field value={stmt} onChangeText={setStmt} keyboardType="numbers-and-punctuation" placeholder={b.acct === 'GCMMF' ? 'From the GCMMF portal / Credit Info; minus if we owe' : 'From the bank statement / app'} />
          <Btn small icon="save-outline" title="Save statement balance" onPress={saveStmt} />
          {typedToday && b.start?.k !== k && <Btn small kind="ghost" icon="flag-outline" title="Start expected again from this statement" onPress={startHere} />}
          <Text style={[s.label, { marginTop: 8 }]}>Record a difference on {ddmmyy(k)}</Text>
          {off && <Text onPress={fill} suppressHighlighting style={{ color: C.blue, fontWeight: '700' }}>Use the difference {b.diff! > 0 ? '+' : '−'}{inr(Math.abs(b.diff!))} ›</Text>}
          <View style={[s.row, { gap: 8 }]}>
            <Chip on={sign === 1} text="+ Came in" onPress={() => setSign(1)} />
            <Chip on={sign === -1} text="− Went out" onPress={() => setSign(-1)} />
          </View>
          <Field value={amt} onChangeText={setAmt} keyboardType="decimal-pad" placeholder="Amount ₹" />
          <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>{db.BOOK_REASONS.map((r) => <Chip key={r} on={reason === r} text={r} onPress={() => setReason(r)} />)}</View>
          <Field value={note} onChangeText={setNote} placeholder="Note (statement line, ref no.)" />
          <Btn small kind="butter" icon="create-outline" title="Record the difference" onPress={record} />
        </>}
        <Text style={[s.label, { marginTop: 8 }]}>Differences recorded</Text>
        {adj.length ? [...adj].reverse().map((a) => (
          <Pressable key={a.key} onLongPress={ops ? () => del(a) : undefined} style={[s.row, { justifyContent: 'space-between' }]}>
            <Text style={[s.t, { flex: 1 }]}>{ddmmyy(a.k)} · {a.reason}{a.note ? ` · ${a.note}` : ''} <Text style={s.sub}>{a.by}</Text></Text>
            <Text style={[s.t, s.num, { fontWeight: '700', color: a.amount < 0 ? C.red : C.green }]}>{a.amount > 0 ? '+' : '−'}{inr(Math.abs(a.amount))}</Text>
          </Pressable>)) : <Text style={s.sub}>None yet.</Text>}
        {ops && adj.length > 0 && <Text style={s.sub}>Long-press a difference to delete it (only while its day is open).</Text>}
      </>}
    </Section>
  );
}
