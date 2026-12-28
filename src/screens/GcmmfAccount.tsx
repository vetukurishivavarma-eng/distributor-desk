import React, { useEffect, useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import * as cloud from '../cloud';
import { C, s, Btn, Field, useData } from '../ui';
import { whenText, inr, dayCrates } from '../logic';
import DateBar from './DateBar';
import PurchaseEdit from './PurchaseEdit';
import { GcmmfDay, asOn } from './GcmmfDay';
import { confirmGcmmfBalance } from '../gcmmf';

const dmy = (k: string) => k.split('-').reverse().join('-');
const num = (t: string) => (t.trim() === '' ? null : Number(t));

/**
 * GCMMF account after closing the day: the GCMMF balance as on that date (typed by ops/admin) and the crate account worked out only
 * from numbers printed on the GCMMF bills: crates credited today = previous day's closing balance + crates sent today - today's
 * ONE closing balance (milk and curd bills print the same account: taken once, from the latest bill). Typed crate figures win over the bills' ones (for a misread or missing bill).
 */
export default function GcmmfAccount({ navigation }: any) {
  const [d] = useData(() => {
    const day = db.workDay(), k = db.dayKey(day);
    const acc = db.crateAccount();
    const from = db.daysBefore(day, 9), past = Array.from({ length: 10 }, (_, i) => db.gcmmfDay(from + i * 864e5)).filter((x) => x.closing != null || x.typed != null).reverse();
    return { day, k, g: past.find((x) => x.k === k) ?? db.gcmmfDay(day), past, row: db.gcmmfRow(day), sent: db.sentToGcmmf(day), bills: db.purchasesOn(day), prevBal: db.gcmmfBalanceAsOf(day - 1), acc,
      today: acc.days.find((x) => x.k === k) ?? null, rate: db.crateRate() };
  });
  const [bal, setBal] = useState(''), [sent, setSent] = useState(''), [close, setClose] = useState(''), [cash, setCash] = useState('');
  useEffect(() => {
    setBal(d.row?.balance != null ? String(d.row.balance) : '');
    setCash(d.row?.cash != null ? String(d.row.cash) : '');
    setSent(d.row?.crates_sent != null ? String(d.row.crates_sent) : '');
    setClose(d.row?.crate_closing != null ? String(d.row.crate_closing) : '');
  }, [d.k, d.row?.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps
  const fromBills = dayCrates(d.bills); // crates sent added; ONE closing balance (the latest bill's)
  const t = d.today, A = d.acc;
  // bills added to stock before 1.18.0 have no crate figures: take them from the bill files on the server
  const missing = d.bills.filter((b) => b.crates_sent == null || b.crate_closing == null);
  const [fetching, setFetching] = useState(''), [fetchMsg, setFetchMsg] = useState('');
  const [editing, setEditing] = useState<number | null>(null); // admin: a GCMMF bill in stock being changed
  const apply = (list: { bill_no: string; crates_in_invoice?: number | null; crate_closing?: number | null }[]) => {
    let n = 0;
    for (const i of list) if (missing.some((m) => m.bill_no === i.bill_no) && (i.crates_in_invoice != null || i.crate_closing != null)) {
      db.setPurchaseCrates(i.bill_no, i.crates_in_invoice ?? null, i.crate_closing ?? null); n++;
    }
    return n;
  };
  const fetchCrates = async () => {
    setFetchMsg('');
    try {
      setFetching('Looking at the bills…');
      const files = (await cloud.bills()).filter((b) => b.status === 'done' && b.summary?.invoices.some((i) => missing.some((m) => m.bill_no === i.bill_no)));
      if (!files.length) return setFetchMsg('These bills are not on the server any more: type the crate figures below.');
      apply(files.flatMap((f) => f.summary!.invoices));
      let k = 0;
      for (const f of files) {
        const left = db.purchasesOn(d.day).filter((b) => (b.crates_sent == null || b.crate_closing == null) && f.summary!.invoices.some((i) => i.bill_no === b.bill_no));
        if (!left.length) continue;
        setFetching(`Reading crates from bill file ${++k} of ${files.length} (up to a minute)…`);
        apply((await cloud.billCrates(f.id)).invoices);
      }
      const still = db.purchasesOn(d.day).filter((b) => b.crates_sent == null || b.crate_closing == null).length;
      setFetchMsg(still ? `${still} bill${still === 1 ? '' : 's'} still without crate figures (not readable on the scan): type them below from the paper.` : 'Crate figures filled in from the bills.');
    } catch (e: any) { setFetchMsg(`Could not fetch: ${e.message}`); } finally { setFetching(''); }
  };
  const save = async () => {
    try {
      const x = { balance: num(bal), crates_sent: num(sent), crate_closing: num(close), cash: num(cash) };
      if ([x.balance, x.crates_sent, x.crate_closing, x.cash].some((v) => v != null && !Number.isFinite(v))) return Alert.alert('Check the numbers', 'Only numbers, please.');
      if (!(await confirmGcmmfBalance(d.day, x.balance))) return;
      db.saveGcmmf(d.day, x);
      Alert.alert('Saved', `GCMMF account for ${dmy(d.k)} saved.`);
    } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const recent = [...A.days].reverse().slice(0, 30);

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <DateBar />

        <View style={[s.card, { gap: 8 }]}>
          <View style={s.row}><Ionicons name="business-outline" size={20} color={C.blue} /><Text style={s.h2}>GCMMF balance as on {asOn(d.k)}</Text></View>
          <GcmmfDay g={d.g} />
          <Text style={s.sub}>To type below: Available Amt in the GCMMF app after tonight's bill, before the empty crates of the next morning are credited. The app works it out from the bills and payments each night: type it only to correct.{d.prevBal && d.prevBal.k !== d.k ? ` Last entered: ${inr(d.prevBal.balance)} on ${dmy(d.prevBal.k)}.` : ''}</Text>
          {d.sent > 0 && <Text style={s.sub}>Transferred to GCMMF this day (Collections vs bank): {inr(d.sent)}</Text>}
          <Field label="GCMMF balance (₹)" value={bal} onChangeText={(v) => setBal(v.replace(/[^0-9.-]/g, ''))} keyboardType="numbers-and-punctuation" placeholder="e.g. 125000" editable={db.isOps()} />
          <Field label="Cash in hand at day end (₹)" value={cash} onChangeText={(v) => setCash(v.replace(/[^0-9.-]/g, ''))} keyboardType="numbers-and-punctuation" placeholder="counted cash with the business" editable={db.isOps()} />
        </View>

        {d.past.length > 0 && <View style={[s.card, { gap: 4 }]}>
          <Text style={s.h2}>Worked out and typed, day by day</Text>
          <Text style={s.sub}>Each date = that night, after the bill.</Text>
          <View style={[s.row, { justifyContent: 'space-between' }]}>{['Date', 'Worked out', 'Typed', 'Different'].map((h) => <Text key={h} style={[s.label, { flex: h === 'Date' ? 0.6 : 1, textAlign: h === 'Date' ? 'left' : 'right' }]}>{h}</Text>)}</View>
          {d.past.map((x) => { const off = x.diff != null && Math.abs(x.diff) >= 1; return (
            <View key={x.k} style={{ borderTopWidth: 1, borderColor: C.line, paddingVertical: 3 }}>
              <View style={[s.row, { justifyContent: 'space-between' }]}>
                <Text style={[s.t, { flex: 0.6, fontSize: 13 }]}>{dmy(x.k).slice(0, 5)}</Text>
                {[x.closing == null ? '—' : inr(x.closing), x.typed == null ? '—' : inr(x.typed), x.diff == null ? '—' : off ? `${x.diff > 0 ? '+' : '−'}${inr(Math.abs(x.diff))}` : '✓'].map((v, i) => (
                  <Text key={i} style={[s.t, s.num, { flex: 1, fontSize: 13, textAlign: 'right' }, i === 2 && { fontWeight: '700', color: off ? C.red : C.green }]}>{v}</Text>))}
              </View>
              {off && <Text style={[s.sub, { color: C.red }]}>Typed {whenText(x.when.typed!)}{x.when.by ? ` by ${x.when.by}` : ''}. Looks like {x.why}.</Text>}
            </View>); })}
          <Text style={s.sub}>A typed balance is used from its day on. If it was a mistake, choose that date above and type the right one.</Text>
          <Btn small kind="ghost" icon="scale-outline" title="Record a GCMMF charge or credit note" onPress={() => navigation.navigate('Balances', { acct: 'GCMMF' })} />
        </View>}

        <View style={[s.card, { gap: 6 }]}>
          <View style={s.row}><Ionicons name="file-tray-stacked-outline" size={20} color={C.blue} /><Text style={s.h2}>Crates with GCMMF</Text></View>
          <Text style={s.sub}>GCMMF bills added on {dmy(d.k)}:</Text>
          {d.bills.length > 0 ? d.bills.map((b) => (
            <View key={b.bill_no} style={[s.row, { gap: 6 }]}>
              <Text style={[s.sub, s.num, { flex: 1 }]}>Bill {b.bill_no}: sent {b.crates_sent ?? '?'} · closing balance {b.crate_closing ?? '?'}</Text>
              {db.isAdmin() && b.id != null && <Btn small kind="ghost" icon="create-outline" title="Edit / delete" onPress={() => setEditing(b.id!)} />}
            </View>
          )) : <Text style={s.sub}>No GCMMF bill with this supply date in stock.</Text>}
          {missing.length > 0 && db.isOps() && <Btn small kind="butter" icon="download-outline" busy={!!fetching} title="Get crate figures from the bills" onPress={fetchCrates} />}
          {fetching ? <Text style={s.sub}>{fetching}</Text> : fetchMsg ? <Text style={[s.sub, { color: /still|not|Could/.test(fetchMsg) ? '#8A5A0B' : C.green }]}>{fetchMsg}</Text> : null}
          <Row k="Previous day's closing balance" v={t?.prev != null ? `${t.prev}` : '—'} />
          <Row k="+ Crates sent today" v={t?.sent != null ? `${t.sent}` : '—'} />
          <Row k="− Today's closing balance" v={t?.closing != null ? `${t.closing}` : '—'} />
          <Row k="= Crates credited today" v={t?.credited != null ? `${t.credited}` : '—'} big tone={t?.credited != null && t.credited < 0 ? C.red : C.green} />
          {t?.zero && <Text style={[s.sub, { color: '#8A5A0B' }]}>Zero credited: the balance rose by exactly the crates sent, so no empties were credited today.</Text>}
          {t?.credited != null && t.credited < 0 && <Text style={[s.sub, { color: C.red }]}>Below zero: check the crate figures against the bills.</Text>}
          {t?.prev == null && t?.closing != null && <Text style={s.sub}>First day with a crate balance: nothing to compare with yet.</Text>}
          {t?.prev != null && t.closing != null && t.sent == null && <Text style={[s.sub, { color: '#8A5A0B' }]}>Crates sent today not known: get them from the bills or type them below to see crates credited.</Text>}
          {t?.closing != null && <Row k={`Crates held (${t.closing} × ${inr(d.rate)})`} v={inr(t.closing * d.rate)} />}
          <Text style={[s.label, { marginTop: 6 }]}>Correct the crate figures (only if the bill was misread or missing)</Text>
          <View style={s.row}>
            <View style={{ flex: 1 }}><Field label={`Crates sent${fromBills.sent != null ? ` (bills: ${fromBills.sent})` : ''}`} value={sent} onChangeText={(v) => setSent(v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" placeholder="from bills" editable={db.isOps()} /></View>
            <View style={{ flex: 1 }}><Field label={`Closing balance${fromBills.closing != null ? ` (bills: ${fromBills.closing})` : ''}`} value={close} onChangeText={(v) => setClose(v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" placeholder="from bills" editable={db.isOps()} /></View>
          </View>
        </View>

        {db.isOps() && <Btn icon="checkmark-circle" title="Save GCMMF account" onPress={save} />}
        {db.isAdmin() && <Btn kind="ghost" icon="briefcase-outline" title="Business as on date ›" onPress={() => navigation.navigate('BusinessAsOf')} />}

        <View style={[s.card, { gap: 6 }]}>
          <View style={s.row}><Ionicons name="stats-chart-outline" size={20} color={C.blue} /><Text style={s.h2}>Crate averages</Text></View>
          <Row k={`Average sent (${A.totalSent} ÷ ${A.sentDays} days)`} v={`${Math.round(A.avgSent)} a day`} />
          <Row k={`Average credited (÷ ${A.creditDays} days)`} v={`${Math.round(A.avgCredited)} a day`} />
          <Row k="Average held (mean closing balance)" v={`${Math.round(A.avgHeld)}`} />
          <Row k="Days with zero credited" v={`${A.zeroDays}`} />
          <Text style={s.sub}>Credited days leave out the first day (no earlier balance). This shows what GCMMF has credited to us, not where crates physically are (shops, godown, vans): only a physical count checks that.</Text>
        </View>

        {recent.length > 0 && (
          <View style={[s.card, { gap: 4 }]}>
            <Text style={s.h2}>Day by day</Text>
            <View style={[s.row, { justifyContent: 'space-between' }]}>
              {['Date', 'Sent', 'Closing', 'Credited'].map((h) => <Text key={h} style={[s.label, { flex: 1, textAlign: h === 'Date' ? 'left' : 'right' }]}>{h}</Text>)}
            </View>
            {recent.map((x) => (
              <View key={x.k} style={[s.row, { justifyContent: 'space-between', paddingVertical: 3, borderTopWidth: 1, borderColor: C.line }]}>
                <Text style={[s.t, { flex: 1, fontSize: 14 }]}>{dmy(x.k).slice(0, 5)}</Text>
                <Text style={[s.t, s.num, { flex: 1, fontSize: 14, textAlign: 'right' }]}>{x.sent ?? '—'}</Text>
                <Text style={[s.t, s.num, { flex: 1, fontSize: 14, textAlign: 'right' }]}>{x.closing ?? '—'}</Text>
                <Text style={[s.t, s.num, { flex: 1, fontSize: 14, textAlign: 'right', fontWeight: '700', color: x.zero ? '#8A5A0B' : x.credited != null && x.credited < 0 ? C.red : C.ink }]}>{x.credited ?? '—'}</Text>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
      {editing != null && <PurchaseEdit id={editing} onClose={() => setEditing(null)} />}
    </SafeAreaView>
  );
}

const Row = ({ k, v, tone, big }: { k: string; v: string; tone?: string; big?: boolean }) => (
  <View style={[s.row, { justifyContent: 'space-between' }]}>
    <Text style={[s.t, { flex: 1 }, big && { fontWeight: '800' }]}>{k}</Text>
    <Text style={[s.t, s.num, { fontWeight: big ? '800' : '600', color: tone ?? C.ink }]}>{v}</Text>
  </View>
);
