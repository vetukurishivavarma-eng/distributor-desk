import React, { useCallback, useEffect, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as db from '../db';
import { C, s, Btn, Field, Pill, Sheet, ask, useData } from '../ui';
import { inr, parseBankText, parseBankAi, parseBankMail, sameTransfer, BankTxn } from '../logic';
import { fmtDate, pickChat, pickShots } from '../files';
import { readBankShots, bankMails, markBankMails } from '../cloud';
import DateBar from './DateBar';
import { Chip } from './Retailers';
import { Section, Row } from './DayClose';

/**
 * Collections vs bank, for the working date. Two kinds of entries:
 *  - Collection -> bank: money collected from shops (cash) put into BOI / Central Bank (deposits).
 *  - Bank -> out: transfers from BOI / Central Bank to GCMMF, HDFC, an expense (saved in Expenses, paid from that bank) or anything else.
 * Shows what was collected against what was deposited and what was transferred out; the gaps are money not moved on yet.
 */
export default function BankCheck({ navigation, route }: any) {
  const [d] = useData(() => { const day = db.workDay(); return { day, b: db.bankDay(day) }; });
  const [form, setForm] = useState<null | 'out' | 'deposit'>(route?.params?.form ?? null);
  const [amt, setAmt] = useState(''), [to, setTo] = useState<string>('GCMMF'), [other, setOther] = useState(''), [note, setNote] = useState('');
  const [from, setFrom] = useState<string>('BOI'), [bank, setBank] = useState<string>('BOI');
  const b = d.b, [sender, setSender] = useState(''); // who the money came from
  const [etype, setEtype] = useState<string>('Diesel'), [ename, setEname] = useState('');
  const isExp = form === 'out' && to === 'Expense', expName = etype === 'Any other' ? ename.trim() : etype;
  const dest = to === 'Other' ? other : to, toPerson = db.bankPeople().includes(dest.trim()); // BOI -> a person's own account
  const [mail, setMail] = useState<{ n: number; on: boolean } | null>(null); // bank alert emails waiting on the server
  useFocusEffect(useCallback(() => {
    if (!db.isOps()) return;
    let live = true;
    bankMails().then((r) => live && setMail({ n: r.mails.length, on: r.configured })).catch(() => {});
    return () => { live = false; };
  }, []));

  const add = () => {
    try {
      if (form === 'deposit') db.addTransfer(Number(amt), bank, note, db.stamp(), 'Collection', 'deposit', sender);
      else if (isExp) { if (!expName) throw new Error('Name the expense.'); db.addExpense(d.day, expName, Number(amt), note, from); }
      else if (toPerson) db.addBankToPerson(from, dest, Number(amt), note);
      else db.addTransfer(Number(amt), dest, note, db.stamp(), from, 'out');
      setForm(null); setAmt(''); setNote(''); setSender(''); setOther('');
    } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const remove = async (t: db.Transfer) => {
    const what = t.kind === 'deposit' ? `${inr(t.amount)} collection into ${t.to_acct}` : `${inr(t.amount)} from ${db.payerOf(t)} to ${t.to_acct}`;
    if (!(await ask('Delete this entry?', `${what}${t.note ? ` · ${t.note}` : ''}`, 'Delete'))) return;
    try { db.deleteTransfer(t.id); } catch (e: any) { Alert.alert('Not deleted', e.message); }
  };
  const byAcct = db.TRANSFER_TO.map((a) => [a, b.list.filter((t) => t.to_acct === a).reduce((x, t) => x + t.amount, 0)] as const);
  const otherSent = b.list.filter((t) => !(db.TRANSFER_TO as readonly string[]).includes(t.to_acct) && t.kind !== 'person').reduce((x, t) => x + t.amount, 0);
  const time = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  const Entry = ({ t, text, icon }: { t: db.Transfer; text: string; icon: keyof typeof Ionicons.glyphMap }) => (
    <Pressable onLongPress={() => remove(t)} style={[s.row, { paddingVertical: 7, borderTopWidth: 1, borderTopColor: C.line }]}>
      <Ionicons name={icon} size={18} color={C.blue} />
      <View style={{ flex: 1 }}>
        <Text style={s.t}>{text}{t.note ? ` · ${t.note}` : ''}</Text>
        <Text style={s.sub}>{time(t.at)}{t.by_name ? ` · ${t.by_name}` : ''}</Text>
      </View>
      <Text style={[s.t, s.num, { fontWeight: '700' }]}>{inr(t.amount)}</Text>
    </Pressable>
  );

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <DateBar />
      <Text style={s.sub}>Collections go into BOI / Central Bank; from there money is transferred to GCMMF, HDFC. Bring the bank alerts in from the emails or the WhatsApp group.</Text>
      {mail?.on && <Btn icon="mail-unread-outline" kind={mail.n ? 'butter' : 'ghost'} onPress={() => navigation.navigate('BankImport', { mail: true })}
        title={mail.n ? `${mail.n} new bank email${mail.n === 1 ? '' : 's'}: review` : 'Check bank emails'} />}
      {db.isOps() && <Btn icon="logo-whatsapp" kind="ghost" title="Read transfers from WhatsApp" onPress={() => navigation.navigate('BankImport')} />}

      <Section icon="wallet-outline" title="Collected from shops">
        {b.modes.length ? b.modes.map((m) => <Row key={m.mode} k={m.mode} v={inr(m.t)} />) : <Text style={s.sub}>No payments entered on this day.</Text>}
        <Row k="Total collected" v={inr(b.collected)} big />
      </Section>

      <Section icon="arrow-down-circle-outline" title="Collection → bank (BOI / Central Bank)">
        {db.BANKS.map((k) => { const v = b.deposits.filter((t) => t.to_acct === k).reduce((x, t) => x + t.amount, 0); return v ? <Row key={k} k={'Into ' + k} v={inr(v)} /> : null; })}
        <Row k="Collected (cash + UPI)" v={inr(b.cash)} />
        <Row k="Deposited into the banks" v={inr(b.deposited)} />
        <Row k={b.cashLeft >= 0 ? 'Not in the bank yet' : 'Deposited more than collected'} v={inr(Math.abs(b.cashLeft))} big tone={b.cashLeft ? C.red : C.green} />
        {b.depCarried != null && <Text style={s.sub}>Since {fmtDate(b.depSince!)} (first deposit entered): {b.depCarried > 0 ? `${inr(b.depCarried)} collected, not yet in the bank` : b.depCarried < 0 ? `${inr(-b.depCarried)} more deposited than collected` : 'everything collected is in the bank'}.</Text>}
        {b.deposits.map((t) => <Entry key={t.id} t={t} icon="arrow-down-circle-outline" text={`Into ${t.to_acct}`} />)}
        {db.isOps() && <Btn icon="add-circle" kind="ghost" title="Add collection → bank" onPress={() => setForm('deposit')} />}
      </Section>

      <Section icon="swap-horizontal-outline" title="Bank → out (from BOI / Central Bank)">
        {byAcct.filter(([, v]) => v).map(([a, v]) => <Row key={a} k={'To ' + a} v={inr(v)} />)}
        {b.toPeople ? <Row k="To people's own accounts" v={inr(b.toPeople)} /> : null}
        {otherSent ? <Row k="To other" v={inr(otherSent)} /> : null}
        {db.BANKS.map((k) => { const v = b.exp.filter((x) => db.expBankOf(x.paid_from) === k).reduce((a, x) => a + x.amount, 0); return v ? <Row key={'e' + k} k={'Expenses from ' + k} v={inr(v)} /> : null; })}
        <Row k="Total out of the banks" v={inr(b.sent + b.toPeople + b.expOut)} big />
        {b.list.map((t) => <Entry key={t.id} t={t} icon="arrow-forward-circle-outline" text={`From ${db.payerOf(t)} to ${t.to_acct}`} />)}
        {b.exp.map((x) => (
          <View key={'x' + x.id} style={[s.row, { paddingVertical: 7, borderTopWidth: 1, borderTopColor: C.line }]}>
            <Ionicons name="receipt-outline" size={18} color={C.blue} />
            <View style={{ flex: 1 }}>
              <Text style={s.t}>{`From ${db.expBankOf(x.paid_from)}: ${x.type}`}{x.note ? ` · ${x.note}` : ''}</Text>
              <Text style={s.sub}>{time(x.at)}{x.by_name ? ` · ${x.by_name}` : ''} · expense (delete it in Expenses)</Text>
            </View>
            <Text style={[s.t, s.num, { fontWeight: '700' }]}>{inr(x.amount)}</Text>
          </View>
        ))}
        {(b.list.length + b.deposits.length) > 0 && <Text style={s.sub}>Long-press an entry to delete it (only while the day is open).</Text>}
        {db.isOps() && <Btn icon="add-circle" kind="ghost" title="Add bank → out transfer" onPress={() => setForm('out')} />}
      </Section>

      <View style={[s.card, { gap: 6, borderColor: b.diff ? C.red : C.green, borderWidth: 2 }]}>
        <View style={[s.row, { justifyContent: 'space-between' }]}>
          <Text style={s.h2}>Collected vs transferred out</Text>
          {b.diff === 0 ? <Pill tone="green" text="Matches" /> : <Pill tone="red" text={inr(Math.abs(b.diff))} />}
        </View>
        <Text style={[s.t, { color: b.diff ? C.red : C.green }]}>
          {b.diff > 0 ? `${inr(b.diff)} collected but not transferred out yet.` : b.diff < 0 ? `${inr(-b.diff)} more transferred than collected this day (money from an earlier day?).` : 'Everything collected was transferred out.'}
        </Text>
        {b.carried != null && (
          <Text style={s.sub}>Since {fmtDate(b.since!)} (first transfer entered): {b.carried > 0 ? `${inr(b.carried)} collected, not yet transferred` : b.carried < 0 ? `${inr(-b.carried)} more transferred than collected` : 'all collections transferred'}.</Text>
        )}
      </View>

      <Sheet visible={!!form} onClose={() => setForm(null)} title={form === 'deposit' ? 'Collection → bank' : 'Bank → out transfer'}>
        <Field label="Amount (₹)" value={amt} onChangeText={(t) => setAmt(t.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" autoFocus />
        {form === 'deposit' ? <>
          <Text style={s.label}>Deposited into</Text>
          <View style={[s.row, { flexWrap: 'wrap' }]}>{db.BANKS.map((a) => <Chip key={a} on={bank === a} text={a} onPress={() => setBank(a)} />)}</View>
          <Text style={[s.label, { color: sender ? C.sub : C.red }]}>Who sent it? (tap one)</Text>
          <View style={[s.row, { flexWrap: 'wrap' }]}>{[db.SHOPS_UPI, ...db.cashPeople()].map((n) => <Chip key={n} on={sender === n} text={n} onPress={() => setSender(n)} />)}</View>
        </> : <>
          <Text style={s.label}>From</Text>
          <View style={[s.row, { flexWrap: 'wrap' }]}>{db.BANKS.map((a) => <Chip key={a} on={from === a} text={a} onPress={() => setFrom(a)} />)}</View>
          <Text style={s.label}>Sent to</Text>
          <View style={[s.row, { flexWrap: 'wrap' }]}>{[...db.TRANSFER_TO, ...db.otherSuppliers(), 'Expense', 'Other'].map((a) => <Chip key={a} on={to === a} text={a} onPress={() => setTo(a)} />)}</View>
          <Text style={s.label}>Or to a person's own account</Text>
          <View style={[s.row, { flexWrap: 'wrap' }]}>{db.bankPeople().map((a) => <Chip key={a} on={to === a} text={a} onPress={() => setTo(a)} />)}</View>
          {toPerson && <Text style={s.sub}>It comes off {from} and stays with {dest.trim()} until they pay GCMMF. Enter that payment in Cash in hand: "Paid GCMMF from own account".</Text>}
          {to === 'Other' && <Field label="Paid to (account / person / what for)" value={other} onChangeText={setOther} placeholder="e.g. SBI current account, loan EMI, partner" />}
          {isExp && <>
            <Text style={s.label}>Expense</Text>
            <View style={[s.row, { flexWrap: 'wrap' }]}>{db.EXPENSE_TYPES.map((a) => <Chip key={a} on={etype === a} text={a} onPress={() => setEtype(a)} />)}</View>
            {etype === 'Any other' && <Field label="Expense name" value={ename} onChangeText={setEname} placeholder="e.g. Bank charges, Stationery" />}
            <Text style={s.sub}>Saved as an expense paid from {from}: it counts in the day's expenses and profit, and comes off {from}'s balance.</Text>
          </>}
        </>}
        <Field label="UTR / note" value={note} onChangeText={setNote} placeholder="UTR or reference no." />
        <Btn icon="checkmark" title="Save" disabled={!(Number(amt) > 0) || (form === 'deposit' && !sender) || (form === 'out' && !isExp && !dest.trim()) || (isExp && !expName)} onPress={add} />
      </Sheet>
    </ScrollView>
  );
}

type Found = BankTxn & { on: boolean; dest: string; dup: boolean; mailId?: string; kind: 'out' | 'deposit'; bank: string };
/** Which of our banks an alert is from: Central Bank if its sender / text says so, else Bank of India. */
const bankOf = (s: string) => (/central\s*bank|centralbank|\bcbi\b/i.test(s) ? 'Central Bank' : 'BOI');
/**
 * Read the bank messages Pujitha posts in the WhatsApp group: paste copied messages, open an exported chat (.txt / .zip), or pick
 * screenshots (read by the server's AI). Every transaction is listed to confirm; money going out is ticked, money coming in is not.
 */
export function BankImport({ navigation, route }: any) {
  const [paste, setPaste] = useState<string | null>(null); // null = paste box closed
  const [busy, setBusy] = useState('');
  const [rows, setRows] = useState<Found[] | null>(null);
  const [src, setSrc] = useState('');
  const [noAmount, setNoAmount] = useState<string[]>([]); // bank emails with no amount in them

  const show = (list: BankTxn[], from: string, mailIds?: string[], banks?: string[]) => {
    const have = db.allTransfers(), seen: BankTxn[] = [];
    const rows: Found[] = list.map((t, i) => {
      const dup = have.some((x) => sameTransfer(t, x)) || seen.some((x) => sameTransfer(t, { at: x.at ?? 0, amount: x.amount, note: x.utr ? 'UTR ' + x.utr : '' }));
      seen.push(t);
      // money out of our bank = a transfer out; money in = maybe a collection deposited (not ticked: it may be a shop paying by UPI)
      return { ...t, dest: t.to, dup, on: t.dir === 'out' && !dup, mailId: mailIds?.[i], kind: t.dir === 'in' ? 'deposit' : 'out', bank: banks?.[i] ?? bankOf(t.text) };
    });
    rows.sort((a, b) => (b.at ?? -Infinity) - (a.at ?? -Infinity)); // newest first
    setRows(rows);
    setSrc(from); setPaste(null);
  };
  const fromMail = async () => {
    setBusy('mail');
    try {
      const r = await bankMails(true);
      if (!r.configured) return Alert.alert('Bank emails are not set up', 'The server has no mailbox to read yet (BANK_IMAP_USER / BANK_IMAP_PASS on Render).');
      if (r.error && !r.mails.length) return Alert.alert('Could not read the mailbox', r.error);
      const found = r.mails.map((m) => ({ m, t: parseBankMail(m.body, m.at) }));
      const ok = found.filter((x) => x.t) as { m: typeof r.mails[number]; t: BankTxn }[];
      setNoAmount(found.filter((x) => !x.t).map((x) => x.m.id));
      show(ok.map((x) => x.t), `${r.mails.length} new bank email${r.mails.length === 1 ? '' : 's'}`, ok.map((x) => x.m.id), ok.map((x) => bankOf(`${x.m.sender ?? ''} ${x.m.body}`)));
    } catch (e: any) { Alert.alert('Could not check the bank emails', e.message ?? String(e)); } finally { setBusy(''); }
  };
  useEffect(() => { if (route.params?.mail) fromMail(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const fromChat = async () => {
    setBusy('chat');
    try { const c = await pickChat(); if (c) show(parseBankText(c.text), c.name); }
    catch (e: any) { Alert.alert('Could not read the chat', e.message ?? String(e)); } finally { setBusy(''); }
  };
  const fromShots = async () => {
    try {
      const imgs = await pickShots();
      if (!imgs) return;
      setBusy('shots');
      const r = await readBankShots(imgs);
      show(parseBankAi(r.text), `${imgs.length} screenshot${imgs.length === 1 ? '' : 's'}`);
    } catch (e: any) { Alert.alert('Could not read the screenshots', e.message ?? String(e)); } finally { setBusy(''); }
  };
  const set = (i: number, p: Partial<Found>) => setRows((r) => r!.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const chosen = (rows ?? []).filter((r) => r.on);
  const missing = chosen.some((r) => r.kind === 'out' && !r.dest);
  const save = async () => {
    const bad: string[] = [], done: string[] = [];
    let n = 0;
    for (const r of chosen) {
      try {
        db.addTransfer(r.amount, r.kind === 'deposit' ? r.bank : r.dest, r.utr ? 'UTR ' + r.utr : r.mailId ? `From ${r.bank} email` : 'From WhatsApp', r.at ?? db.stamp(), r.bank, r.kind);
        n++; if (r.mailId) done.push(r.mailId);
      }
      catch (e: any) { bad.push(`${inr(r.amount)}: ${e.message}`); }
    }
    // bank emails: added = done; looked at and left unticked (or no amount) = ignored, so they stop showing. Failed ones stay new.
    const skipped = [...(rows ?? []).filter((r) => !r.on && r.mailId).map((r) => r.mailId!), ...noAmount];
    try {
      if (done.length) await markBankMails(done, 'done');
      if (skipped.length) await markBankMails(skipped, 'ignored');
      setNoAmount([]);
    } catch (e: any) { bad.push(`Bank emails not marked as handled (${e.message}): they will show again; the duplicates will be flagged.`); }
    Alert.alert(`${n} transfer${n === 1 ? '' : 's'} added`, bad.length ? 'Not added:\n' + bad.join('\n') : 'Collections vs bank is updated.');
    if (!bad.length) navigation.goBack();
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <Text style={s.sub}>Bring in the BOI / Central Bank alerts: from the banks' alert emails (automatic), or from the WhatsApp group. Newest first. Nothing is saved until you tick and tap Add.</Text>
      <Btn icon="mail-outline" kind="butter" title="Bank emails (BOI / Central Bank alerts)" busy={busy === 'mail'} onPress={fromMail} />
      <Btn icon="clipboard-outline" kind={paste != null ? 'primary' : 'ghost'} title="Paste messages" onPress={() => setPaste(paste == null ? '' : null)} />
      {paste != null && <>
        <Text style={s.sub}>In WhatsApp: long-press the messages, tap Copy, then paste here.</Text>
        <Field value={paste} onChangeText={setPaste} multiline placeholder="Paste the bank messages" style={{ minHeight: 120, textAlignVertical: 'top' }} />
        <Btn icon="search-outline" title="Read the messages" disabled={!paste.trim()} onPress={() => show(parseBankText(paste), 'the pasted messages')} />
      </>}
      <Btn icon="chatbubbles-outline" kind="ghost" title="Exported chat (.txt / .zip)" busy={busy === 'chat'} onPress={fromChat} />
      <Text style={s.sub}>WhatsApp → the group → ⋮ → More → Export chat → Without media; save it, then pick it here.</Text>
      <Btn icon="images-outline" kind="ghost" title="Screenshots (read by AI)" busy={busy === 'shots'} onPress={fromShots} />
      {busy === 'shots' && <Text style={s.sub}>Reading the screenshots: up to a minute (longer if the server was asleep).</Text>}

      {rows && (
        <View style={{ gap: 8 }}>
          <Text style={s.h2}>{rows.length ? `${rows.length} found in ${src}` : `No amounts found in ${src}`}</Text>
          {rows.map((r, i) => (
            <View key={i} style={[s.card, { gap: 6, opacity: r.on ? 1 : 0.65, borderColor: r.on && !r.dest ? C.red : C.line }]}>
              <Pressable onPress={() => set(i, { on: !r.on })} style={s.row} accessibilityRole="checkbox" accessibilityState={{ checked: r.on }}>
                <Ionicons name={r.on ? 'checkbox' : 'square-outline'} size={24} color={r.on ? C.blue : C.sub} />
                <View style={{ flex: 1 }}>
                  <Text style={[s.h2, s.num]}>{inr(r.amount)}</Text>
                  <Text style={s.sub}>{r.bank} · {r.at ? fmtDate(r.at) : 'No date: goes on the working date'}{r.utr ? ` · UTR ${r.utr}` : ''}</Text>
                </View>
                {r.dup ? <Pill tone="green" text="Already added" /> : r.dir === 'in' ? <Pill tone="butter" text="Money in" /> : r.dir === '?' ? <Pill tone="butter" text="In or out?" /> : <Pill text="Money out" />}
              </Pressable>
              <Text style={s.sub} numberOfLines={2}>{r.text}</Text>
              {r.on && <View style={[s.row, { flexWrap: 'wrap' }]}>
                <Chip on={r.kind === 'out'} text="Bank → out" onPress={() => set(i, { kind: 'out' })} />
                <Chip on={r.kind === 'deposit'} text="Collection → bank" onPress={() => set(i, { kind: 'deposit' })} />
              </View>}
              {r.on && <View style={[s.row, { flexWrap: 'wrap' }]}>
                <Text style={s.sub}>{r.kind === 'deposit' ? 'Into:' : 'From:'}</Text>
                {db.BANKS.map((a) => <Chip key={a} on={r.bank === a} text={a} onPress={() => set(i, { bank: a })} />)}
              </View>}
              {r.on && r.kind === 'out' && <View style={[s.row, { flexWrap: 'wrap' }]}>
                <Text style={[s.sub, !r.dest && { color: C.red }]}>Sent to:</Text>
                {[...db.TRANSFER_TO, ...db.otherSuppliers(), 'Other'].map((a) => <Chip key={a} on={r.dest === a} text={a} onPress={() => set(i, { dest: a })} />)}
              </View>}
              {r.on && r.dir === 'in' && r.kind === 'out' && <Text style={[s.sub, { color: '#8A5A0B' }]}>This looks like money coming in, not a transfer out.</Text>}
              {r.on && r.kind === 'deposit' && <Text style={s.sub}>Only if this is collection cash put into the bank (a shop paying by UPI is already counted as collected).</Text>}
            </View>
          ))}
          {noAmount.length > 0 && <Text style={s.sub}>{noAmount.length} bank email{noAmount.length === 1 ? '' : 's'} had no amount (not a transaction): left out.</Text>}
          {rows.length > 0 && <Btn icon="checkmark-done" title={`Add ${chosen.length} transfer${chosen.length === 1 ? '' : 's'}`} disabled={!chosen.length || missing} onPress={save} />}
          {rows.length > 0 && !chosen.length && rows.some((r) => r.mailId) && <Btn kind="ghost" icon="eye-off-outline" title="Nothing to add: mark these emails as seen" onPress={save} />}
          {missing && <Text style={[s.sub, { color: C.red }]}>Pick where each ticked transfer went.</Text>}
        </View>
      )}
    </ScrollView>
  );
}
