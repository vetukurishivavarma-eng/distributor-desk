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
 * Collections vs bank. Shops pay into the collection account (Bank of India); from there money is transferred to GCMMF and HDFC.
 * For the working date: what was collected from shops against what was transferred out; the gap is money not sent on yet.
 */
export default function BankCheck({ navigation }: any) {
  const [d] = useData(() => { const day = db.workDay(); return { day, b: db.bankDay(day) }; });
  const [open, setOpen] = useState(false);
  const [amt, setAmt] = useState(''), [to, setTo] = useState<string>('GCMMF'), [other, setOther] = useState(''), [note, setNote] = useState('');
  const b = d.b;
  const dest = to === 'Other' ? other : to;
  const [mail, setMail] = useState<{ n: number; on: boolean } | null>(null); // bank alert emails waiting on the server
  useFocusEffect(useCallback(() => {
    if (!db.isOps()) return;
    let live = true;
    bankMails().then((r) => live && setMail({ n: r.mails.length, on: r.configured })).catch(() => {});
    return () => { live = false; };
  }, []));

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
      <Text style={s.sub}>Shops pay into Bank of India. Bring in the transfers out of it (to GCMMF, HDFC) from the WhatsApp group. Collected and transferred should match.</Text>
      {mail?.on && <Btn icon="mail-unread-outline" kind={mail.n ? 'butter' : 'ghost'} onPress={() => navigation.navigate('BankImport', { mail: true })}
        title={mail.n ? `${mail.n} new bank email${mail.n === 1 ? '' : 's'}: review` : 'Check bank emails'} />}
      {db.isOps() && <Btn icon="logo-whatsapp" kind="ghost" title="Read transfers from WhatsApp" onPress={() => navigation.navigate('BankImport')} />}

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
        <Btn icon="add-circle" kind="ghost" title="Type a transfer by hand" onPress={() => setOpen(true)} />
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

type Found = BankTxn & { on: boolean; dest: string; dup: boolean; mailId?: string };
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

  const show = (list: BankTxn[], from: string, mailIds?: string[]) => {
    const have = db.allTransfers(), seen: BankTxn[] = [];
    setRows(list.map((t, i) => {
      const dup = have.some((x) => sameTransfer(t, x)) || seen.some((x) => sameTransfer(t, { at: x.at ?? 0, amount: x.amount, note: x.utr ? 'UTR ' + x.utr : '' }));
      seen.push(t);
      return { ...t, dest: t.to, dup, on: t.dir === 'out' && !dup, mailId: mailIds?.[i] };
    }));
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
      show(ok.map((x) => x.t), `${r.mails.length} new bank email${r.mails.length === 1 ? '' : 's'}`, ok.map((x) => x.m.id));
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
  const missing = chosen.some((r) => !r.dest);
  const save = async () => {
    const bad: string[] = [], done: string[] = [];
    let n = 0;
    for (const r of chosen) {
      try { db.addTransfer(r.amount, r.dest, r.utr ? 'UTR ' + r.utr : r.mailId ? 'From bank email' : 'From WhatsApp', r.at ?? db.stamp()); n++; if (r.mailId) done.push(r.mailId); }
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
      <Text style={s.sub}>Bring in the Bank of India transfers: from the bank's alert emails (automatic), or from the WhatsApp group. Nothing is saved until you tick and tap Add.</Text>
      <Btn icon="mail-outline" kind="butter" title="Bank emails (Bank of India alerts)" busy={busy === 'mail'} onPress={fromMail} />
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
                  <Text style={s.sub}>{r.at ? fmtDate(r.at) : 'No date: goes on the working date'}{r.utr ? ` · UTR ${r.utr}` : ''}</Text>
                </View>
                {r.dup ? <Pill tone="green" text="Already added" /> : r.dir === 'in' ? <Pill tone="butter" text="Money in" /> : r.dir === '?' ? <Pill tone="butter" text="In or out?" /> : <Pill text="Money out" />}
              </Pressable>
              <Text style={s.sub} numberOfLines={2}>{r.text}</Text>
              {r.on && <View style={[s.row, { flexWrap: 'wrap' }]}>
                <Text style={[s.sub, !r.dest && { color: C.red }]}>Sent to:</Text>
                {[...db.TRANSFER_TO, 'Other'].map((a) => <Chip key={a} on={r.dest === a} text={a} onPress={() => set(i, { dest: a })} />)}
              </View>}
              {r.on && r.dir === 'in' && <Text style={[s.sub, { color: '#8A5A0B' }]}>This looks like money coming in (a shop paying), not a transfer out.</Text>}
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
