import React, { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import * as db from '../db';
import { C, s, Btn, Field, ask, useData } from '../ui';
import { inr } from '../logic';
import { readStatement, stDate, type Statement } from '../statement';
import { pickStatement, type StatementFile } from '../files';
import { scanBill } from '../scan';
import { readStatementFile } from '../cloud';
import { Chip } from './Retailers';
import { Section, Row } from './DayClose';

const ddmm = (k: string) => k.slice(8, 10) + '-' + k.slice(5, 7);
const money = (n: number) => `${n < 0 ? '− ' : ''}${inr(Math.abs(n))}`;
const signed = (n: number) => `${n > 0 ? '+' : '−'} ${inr(Math.abs(n))}`;

/**
 * Upload the day's statement (1.46.49, client 28-Dec-2026): the GCMMF ledger, BOI or Central Bank, as PDF, Excel / CSV or a scan (1.46.63). What
 * the paper shows beyond doubt goes in by itself (db.statementAuto), the rest is asked; nothing a person typed is changed. Shows the original
 * balance against the expected one, every line that is not in the app (to be entered here), and app entries that are not on the statement.
 */
export default function StatementMatch({ route }: any) {
  const [bank, setBank] = useState<db.BookAcct>(route?.params?.acct && route.params.acct !== 'GCMMF' ? route.params.acct : 'BOI');
  const [file, setFile] = useState<{ name: string; st: Statement; scan: boolean } | null>(null), [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState<db.StatementAuto | null>(null), [pass, setPass] = useState<string | null>(null);
  const [as, setAs] = useState<Record<number, string>>({}), [payer, setPayer] = useState<Record<number, string>>({}), [bal, setBal] = useState<string | null>(null);
  const whose = (st?: Statement): db.BookAcct => (st?.kind === 'GCMMF' ? 'GCMMF' : st?.bank === 'BOI' || st?.bank === 'Central Bank' ? st.bank : bank), acct = whose(file?.st);
  const [d] = useData(() => (file ? { m: db.statementMatch(acct, file.st), b: db.statementBalance(acct, file.st) } : null), [file, acct]);
  const opts = useMemo(() => ({ payers: db.statementPayers(), senders: db.statementSenders(), uses: db.statementUses() }), [file]);
  const pick = async (from: () => Promise<StatementFile | null>) => {
    setBusy(true);
    try {
      const f = await from(); if (!f) return;
      const r = f.grid ? { grid: f.grid, printed: '', scan: false } : await readStatementFile({ pdf: f.pdf, imgs: f.imgs, password: pass || undefined });
      const st = readStatement(r.grid), a = whose(st), own = db.statementOwner(a, st), ends = st.tail ? ` ending ${st.tail}` : '';
      if (own === 'other') {
        if (st.bank === 'other' || !db.isAdmin()) throw new Error(`This is not our ${a} account: the statement is of an account${ends}${st.bank === 'other' ? ' in another bank' : ''}. Nothing was entered.`);
        if (!(await ask(`Is the account${ends} our ${a} account now?`, 'Until now another account was used. Nothing is entered if you say no.', 'Yes, use it'))) return;
      } else if (own === 'ask' && !(await ask(`Is this our ${a} account${ends}?`, `${ddmm(st.from)} to ${ddmm(st.to)}, ${st.lines.length} entries. The sure ones go in by themselves.`, 'Yes, it is ours'))) return;
      if (db.isOps()) { if (own !== 'ok') db.keepStatementOwner(a, st); setAuto(db.statementAuto(a, st, { scan: r.scan, printed: stDate(r.printed) ?? '' })); } else setAuto(null);
      setFile({ name: f.name, st, scan: r.scan }); setAs({}); setPayer({}); setBal(null); setPass(null);
    } catch (e: any) { if (/password/i.test(e.message) && !/Save a copy/.test(e.message)) setPass((x) => x ?? ''); Alert.alert('Could not read the file', e.message); } finally { setBusy(false); }
  };
  const camera = async (): Promise<StatementFile | null> => { const x = await scanBill(); return x && { name: x.name, pdf: x.pdf }; };
  const st = file?.st, m = d?.m, b = d?.b;
  const chosen = (l: Statement['lines'][number]) => as[l.i] ?? db.statementGuess(acct, l);
  const toEnter = (m?.missing ?? []).filter((l) => l.what !== 'bill'), ready = toEnter.filter((l) => l.what === 'note' || chosen(l));
  const enter = async () => {
    if (!(await ask(`Enter ${ready.length} ${ready.length === 1 ? 'entry' : 'entries'}?`, ready.slice(0, 12).map((l) => `${ddmm(l.k)}  ${signed(l.amount)}  ${l.what === 'note' ? l.text || 'credit / debit note' : chosen(l)}`).join('\n') + (ready.length > 12 ? `\n… and ${ready.length - 12} more` : ''), 'Enter'))) return;
    let n = 0; const bad: string[] = [];
    for (const l of ready) try { db.enterStatementLine(acct, l, chosen(l)); n++; } catch (e: any) { bad.push(`${ddmm(l.k)} ${inr(Math.abs(l.amount))}: ${e.message}`); }
    Alert.alert(bad.length ? 'Not all entered' : 'Entered', [`${n} of ${ready.length} done.`, ...bad.slice(0, 6)].join('\n'));
  };
  const unnamed = acct === 'GCMMF' ? (m?.pairs ?? []).flatMap((p) => p.apps).filter((a) => a.type === 'transfer' && !a.payer) : [];
  const namePayers = async () => {
    const xs = unnamed.filter((a) => payer[a.id]);
    if (!(await ask(`Save who paid for ${xs.length}?`, xs.slice(0, 12).map((a) => `${ddmm(a.k)}  ${inr(a.amount)}  ${payer[a.id]}`).join('\n') + '\n\nThe money comes off that account or person.', 'Save'))) return;
    try { xs.forEach((a) => db.nameGcmmfPayer(a.id, payer[a.id])); } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const remove = async (a: NonNullable<typeof m>['extra'][number]) => {
    if (!(await ask('Delete this entry?', `${ddmm(a.k)} ${signed(a.amount)} · ${a.label}\n\nIt is in the app but not on the statement.`, 'Delete'))) return;
    try { db.deleteTransfer(a.id); } catch (e: any) { Alert.alert('Not deleted', e.message); }
  };
  const shown = bal ?? (b?.amount != null ? String(b.amount) : ''), val = shown.trim() ? Number(shown.replace(/,/g, '')) : NaN;
  const diff = Number.isFinite(val) && b?.expected != null ? Math.round((val - b.expected) * 100) / 100 : null, ok = diff != null && Math.abs(diff) < 1;
  const save = () => { try { db.saveStatementBalance(acct, st!, val); Alert.alert('Saved', `${acct}: original balance ${inr(val)} for ${ddmm(st!.to)}.`); } catch (e: any) { Alert.alert('Not saved', e.message); } };
  const start = async () => {
    if (!(await ask(`Start ${acct} from this statement?`, `The expected balance starts from ${inr(st!.opening!)} (before ${ddmm(st!.from)}). Differences before that date are no longer counted.`, 'Start here'))) return;
    try { db.startFromStatement(acct, st!); } catch (e: any) { Alert.alert('Not changed', e.message); }
  };
  const Pick = ({ list, on, set }: { list: readonly string[]; on: string; set: (v: string) => void }) => (
    <View style={[s.row, { flexWrap: 'wrap', gap: 6 }]}>{list.map((x) => <Chip key={x} on={on === x} text={x} onPress={() => set(on === x ? '' : x)} />)}</View>);
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <Section icon="cloud-upload-outline" title="Upload a statement">
        <Text style={s.sub}>The bank statement or the GCMMF ledger. What is sure goes in by itself, and you are asked about the rest. Nothing already typed is changed.</Text>
        <View style={[s.row, { gap: 8 }]}>{db.BANKS.map((x) => <Chip key={x} on={acct === x} text={x} onPress={() => { if (file && file.st.kind !== 'GCMMF' && x !== acct) { setFile(null); setAuto(null); } setBank(x); setAs({}); setBal(null); }} />)}</View>
        {pass != null && <Field label="Password of the PDF" value={pass} onChangeText={setPass} secureTextEntry autoCapitalize="none" placeholder="used once, not saved" />}
        <Btn icon="document-attach-outline" title={file ? 'Choose another file' : 'Choose the PDF, Excel or photos'} busy={busy} onPress={() => pick(pickStatement)} />
        <Btn kind="ghost" icon="camera-outline" title="Scan the paper" disabled={busy} onPress={() => pick(camera)} />
        {busy && <Text style={s.sub}>Reading… a PDF takes a few seconds, a scan up to 2 minutes.</Text>}
      </Section>
      {st && m && b && <>
        {auto && (auto.done.length > 0 || auto.kept != null) && <View style={[s.card, { gap: 6, borderWidth: 2, borderColor: C.green }]}>
          <Text style={s.h2}>✓ Done by itself</Text>
          {auto.done.map((x) => <Row key={x.line.i} k={`${ddmm(x.line.k)} · ${x.how === 'payer named' ? `GCMMF payment: paid from ${acct}` : x.as === db.SHOPS_UPI ? 'Shops paid by PhonePe' : x.as === 'GCMMF' ? 'Paid to GCMMF' : x.as}`} v={signed(x.line.amount)} />)}
          {auto.kept != null && <Row k={`Original balance of ${ddmm(st.to)} saved`} v={money(auto.kept)} />}
        </View>}
        <View style={[s.card, { gap: 5, borderWidth: 2, borderColor: ok && !m.missing.length && !m.extra.length ? C.green : diff == null ? C.line : C.red }]}>
          <Text style={s.h2}>{acct} · {st.from === st.to ? ddmm(st.to) : `${ddmm(st.from)} to ${ddmm(st.to)}`}</Text>
          {st.kind === 'GCMMF' && st.closing != null && <Text style={s.sub}>Ledger closing: {inr(Math.abs(st.closing))} {st.closing > 0 ? 'to pay (before the deposit and crates)' : 'in your favour'}</Text>}
          {b.waitBill ? <Text style={[s.t, { color: '#8A5A0B', fontWeight: '700' }]}>The original balance needs the bills of {ddmm(st.to)} night (their crates). Scan them, then open this again.</Text> : <>
            <Row k={`Original on ${ddmm(st.to)}`} v={Number.isFinite(val) ? money(val) : 'type it below'} big />
            <Row k="Expected in the app" v={b.expected == null ? 'not started' : money(b.expected)} />
            {diff != null && <Row k={ok ? 'Matches' : 'Different by'} v={ok ? '✓' : signed(diff)} big tone={ok ? C.green : C.red} />}
          </>}
          {b.before != null && Math.abs(b.before) >= 1 && <><Text style={[s.sub, { color: '#8A5A0B' }]}>{signed(b.before)} of this is from before {ddmm(st.from)}: upload the earlier statement, or start from this one.</Text>
            {db.isOps() && <Btn small kind="ghost" icon="flag-outline" title={`Start ${acct} from this statement`} onPress={start} />}</>}
          <Text style={s.sub}>{st.lines.length} entries read, {st.lines.length - m.missing.length} found in the app{st.skipped ? `, ${st.skipped} rows without an amount left out` : ''}.</Text>
        </View>
        {m.missing.length > 0 && <Section icon="alert-circle-outline" title={toEnter.length ? `Please answer (${toEnter.length})` : `Bills to scan (${m.missing.length})`}>
          {m.missing.map((l) => (
            <View key={l.i} style={{ borderTopWidth: 1, borderColor: C.line, paddingVertical: 8, gap: 6 }}>
              <View style={s.row}><Text style={[s.t, { flex: 1, fontWeight: '700' }]}>{ddmm(l.k)} · {l.what === 'bill' ? `Bill ${l.bill}` : l.what === 'paid' ? 'Paid to GCMMF' : l.what === 'note' ? 'GCMMF credit / debit' : l.amount > 0 ? 'Came in' : 'Went out'}</Text>
                <Text style={[s.t, s.num, { fontWeight: '800', color: l.amount < 0 ? C.red : C.green }]}>{signed(l.amount)}</Text></View>
              {(l.text || l.ref) ? <Text style={s.sub} numberOfLines={2}>{[l.text, l.ref].filter(Boolean).join(' · ')}</Text> : null}
              {l.what === 'bill' ? <Text style={[s.sub, { color: '#8A5A0B' }]}>Scan this bill and add it to stock (the morning after).</Text>
                : l.what === 'note' ? <Text style={s.sub}>Will be entered as a GCMMF {l.amount > 0 ? 'credit' : 'debit'} note.</Text>
                : <><Text style={s.label}>{acct === 'GCMMF' ? 'Whose account paid?' : l.amount > 0 ? 'Who sent it?' : 'What was it for?'}</Text>
                  <Pick list={acct === 'GCMMF' ? opts.payers : l.amount > 0 ? opts.senders : opts.uses} on={chosen(l)} set={(v) => setAs((x) => ({ ...x, [l.i]: v }))} /></>}
            </View>))}
          {db.isOps() && toEnter.length > 0 && <Btn icon="checkmark-circle" title={ready.length ? `Enter ${ready.length} of ${toEnter.length}` : 'Choose above, then enter'} disabled={!ready.length} onPress={enter} />}
        </Section>}
        {m.differs.length > 0 && <Section icon="git-compare-outline" title="Bill amount different">
          {m.differs.map((x) => <Row key={x.line.i} k={`${ddmm(x.line.k)} · Bill ${x.line.bill}: ledger ${inr(Math.abs(x.line.amount))}`} v={`app ${inr(Math.abs(x.app.amount))}`} tone={C.red} />)}
          <Text style={s.sub}>Correct the bill in GCMMF account › Edit (admin), on the day it was added.</Text>
        </Section>}
        {m.extra.length > 0 && <Section icon="help-circle-outline" title={`In the app, not on the statement (${m.extra.length})`}>
          {m.extra.map((a) => (
            <View key={a.key} style={[s.row, { borderTopWidth: 1, borderColor: C.line, paddingVertical: 7 }]}>
              <View style={{ flex: 1 }}><Text style={s.t}>{ddmm(a.k)} · {a.label}</Text>{a.note ? <Text style={s.sub} numberOfLines={1}>{a.note}</Text> : null}</View>
              <Text style={[s.t, s.num, { fontWeight: '700' }]}>{signed(a.amount)}</Text>
              {a.type === 'transfer' && db.isOps() && <Pressable onPress={() => remove(a)} accessibilityLabel="Delete" style={{ padding: 8 }}><Text style={{ color: C.red, fontWeight: '700' }}>Delete</Text></Pressable>}
            </View>))}
          <Text style={s.sub}>Somebody typed these, so the app leaves them as they are. A wrong amount, a wrong date, or money that has not reached yet. Delete only what is wrong.</Text>
        </Section>}
        {unnamed.length > 0 && <Section icon="person-outline" title={`Payer not named (${unnamed.length})`}>
          {unnamed.map((a) => (
            <View key={a.key} style={{ borderTopWidth: 1, borderColor: C.line, paddingVertical: 8, gap: 6 }}>
              <Row k={`${ddmm(a.k)} · Paid to GCMMF`} v={inr(a.amount)} />
              <Pick list={opts.payers} on={payer[a.id] ?? ''} set={(v) => setPayer((x) => ({ ...x, [a.id]: v }))} />
            </View>))}
          {db.isOps() && <Btn icon="checkmark-circle" title="Save who paid" disabled={!unnamed.some((a) => payer[a.id])} onPress={namePayers} />}
        </Section>}
        {db.isOps() && !b.waitBill && auto?.kept == null && <Section icon="save-outline" title="Keep the original balance">
          <Field label={`${acct} balance on ${ddmm(st.to)} (₹)`} value={shown} onChangeText={(v) => setBal(v.replace(/[^0-9.,-]/g, ''))} keyboardType="numbers-and-punctuation" placeholder={acct === 'GCMMF' ? 'Available Amt in the GCMMF app' : 'closing balance on the statement'} />
          <Text style={s.sub}>{file!.scan ? 'Read from a scan: check it is the last balance on the paper. ' : ''}{ok ? 'It matches: save it.' : 'Best saved after the missing entries are in. If you save it now, the dashboard keeps showing the difference.'}{acct !== 'GCMMF' ? ' Overdrawn: type it with a minus.' : ''}</Text>
          <Btn icon="checkmark-circle" title="Save the original balance" disabled={!Number.isFinite(val)} onPress={save} />
        </Section>}
      </>}
    </ScrollView>
  );
}
