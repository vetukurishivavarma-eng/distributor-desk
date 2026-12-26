import React, { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, Field, Sheet, useData, Grid } from '../ui';
import { inr, parseDay, dayText } from '../logic';
import DateBar from './DateBar';
import { Dashboard } from './Dashboard';
import { Chip } from './Retailers';
import * as cloud from '../cloud';

const dmy = (k: string) => k.split('-').reverse().join('-');
const toKey = (text: string) => { const t = parseDay(text, Date.now()); return t ? db.dayKey(t) : null; };

/**
 * Partners' check, as on the working date: should be in business = opening stock + crates + partners' top-ups + cumulative profit;
 * less crates held = what should be in cash, pending, GCMMF balance and stock. Compared with what is there (cash typed, shop dues,
 * GCMMF balance typed, stock at landing price). Expenses and interest (outside the profit) shown below. Admin only.
 */
export default function BusinessAsOf({ navigation, route }: any) {
  const [d] = useData(() => { const day = db.workDay(); return { day, b: db.businessAsOf(day), setup: db.bizSetup(), tops: db.topups(), days: db.moneyDays(day, 7), biz: db.getBiz().name }; });
  const admin = db.isAdmin(), partner = db.isPartner();
  const [setup, setSetup] = useState(false);
  const [top, setTop] = useState(!!route?.params?.topups && db.isAdmin()); // from the Dashboard's Adjustments card (1.43.6)
  const x = d.b;

  return (
    <SafeAreaView style={s.screen} edges={partner ? ['top'] : ['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        {partner && <><Text style={[s.h1, { fontSize: 24 }]} numberOfLines={1}>{d.biz}</Text><Text style={s.sub}>Business as on date · totals</Text></>}
        <DateBar />
        {partner && <Dashboard navigation={navigation} />}
        <Btn kind="ghost" icon="calculator-outline" title="Day tally: profit, loss and where the money is" onPress={() => navigation.navigate('DayTally')} />
        {!x ? (
          <View style={[s.card, { gap: 8 }]}>
            <Text style={s.h2}>{admin ? 'Set up the business check' : 'Not set up yet'}</Text>
            <Text style={s.sub}>{admin ? 'Start date, opening stock + crates on that day, profit confirmed so far, monthly expenses and investment.' : 'The admin sets up the starting figures first.'}</Text>
            {admin && <Btn icon="settings-outline" title="Set up" onPress={() => setSetup(true)} />}
          </View>
        ) : <>
          <Grid>
          <Section icon="briefcase-outline" title={`Should be in business · ${x.days} days`}>
            <Row k={`Opening stock + crates (${dmy(x.setup.start)})`} v={inr(x.setup.opening)} />
            <Row k="+ Own money put in (adjustments)" v={inr(x.topups)} onPress={admin ? () => setTop(true) : undefined} />
            {x.setup.confirmedTo ? <Row k={`+ Profit confirmed to ${dmy(x.setup.confirmedTo)}`} v={inr(x.setup.confirmedProfit)} /> : null}
            {x.appDays > 0 && <Row k={`+ Profit from bills in the app (${x.appDays} day${x.appDays === 1 ? '' : 's'})`} v={inr(x.appProfit)} />}
            {!!x.urgent && <Text style={s.sub}>{x.urgent > 0 ? `After ${inr(x.urgent)} extra paid` : `With ${inr(-x.urgent)} saved`} on urgent stock from other distributors.</Text>}
            {x.missingDays > 0 && <Row k={`+ Estimate: ${x.missingDays} day${x.missingDays === 1 ? '' : 's'} with no bills × ${inr(x.avgProfit)}`} v={`≈ ${inr(x.estimate)}`} tone="#8A5A0B" />}
            <Row k="= Cumulative profit" v={`${x.exact ? '' : '≈ '}${inr(x.profit)}`} />
            <Row k="= Should be in business" v={`${x.exact ? '' : '≈ '}${inr(x.should)}`} big />
            <Row k={x.crates ? `− Crates held (${x.crates.closing} × ${inr(x.rate)}, ${dmy(x.crates.k)})` : '− Crates held (no crate balance yet)'} v={inr((x.crates?.closing ?? 0) * x.rate)} />
            <Row k="= Should be in cash, pending, GCMMF balance and stock" v={`${x.exact ? '' : '≈ '}${inr(x.balance)}`} big />
            {!x.exact && <Text style={[s.sub, { color: '#8A5A0B' }]}>Estimated: once the bills of those days are in the app, the profit becomes exact.</Text>}
          </Section>

          <Section icon="wallet-outline" title="What is there">
            <Row k={`Cash in hand${x.cash ? ` (${dmy(x.cash.k)})` : ' (not entered)'}`} v={inr(x.cash?.cash ?? 0)} tone={x.cash ? C.ink : C.red} />
            <Row k={`In bank, all accounts${x.bank ? ` (${dmy(x.bank.k)})` : ' (not entered)'}`} v={inr(x.bank?.bank ?? 0)} tone={x.bank ? C.ink : C.red} />
            <Row k="Pending from shops (dues)" v={inr(x.pending)} />
            <Row k={`GCMMF balance${x.gcmmf ? ` (${dmy(x.gcmmf.k)})` : ' (not entered)'}`} v={inr(x.gcmmf?.balance ?? 0)} tone={x.gcmmf ? C.ink : C.red} />
            <Row k="Stock (landing price)" v={inr(x.stock)} />
            {x.owedSuppliers ? <Row k="− Owed to other suppliers" v={inr(x.owedSuppliers)} tone={C.red} /> : null}
            <Row k="= Total" v={inr(x.actual)} big />
            <Row k={x.gap < 0 ? 'Short of what should be there' : 'More than what should be there'} v={inr(Math.abs(x.gap))} big tone={x.gap < 0 ? C.red : C.green} />
            <Text style={s.sub}>Cash, bank and GCMMF balance are typed at Close the day; the latest entry is used. Crates are on the other side (taken off "should be").</Text>
            {db.isOps() && <Btn small kind="ghost" icon="create-outline" title="Enter cash, bank, GCMMF balance" onPress={() => navigation.navigate('DayClose')} />}
          </Section>

          <Section icon="receipt-outline" title="Outside the report: expenses and interest">
            {x.estDays > 0 && <Row k={`Expenses estimate (${inr(x.setup.expensePerMonth)} a month × ${x.estDays}/30)`} v={inr(x.expEst)} />}
            {x.expFirst && <Row k={`Expenses entered day by day (from ${dmy(x.expFirst)})`} v={inr(x.expTyped)} />}
            <Row k={`Interest (${inr(x.setup.investment)} at ${inr(x.setup.interestPerLakh)} per lakh a month)`} v={inr(x.interest)} />
            <Row k="Total" v={inr(x.expenses + x.interest)} />
            <Row k="After expenses and interest" v={`${x.exact ? '' : '≈ '}${inr(x.afterCosts)}`} big />
            <Text style={s.sub}>From "should be in business". Interest on money held by a partner is not included.</Text>
          </Section>
          </Grid>


          {admin && <View style={s.row}>
            <Btn small kind="ghost" icon="people-outline" title="Top-ups" onPress={() => setTop(true)} style={{ flex: 1 }} />
            <Btn small kind="ghost" icon="settings-outline" title="Set-up figures" onPress={() => setSetup(true)} style={{ flex: 1 }} />
          </View>}
        </>}
        <Section icon="calendar-outline" title="Day by day">
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            {['Date', 'Net profit', 'In business', 'Not expl.'].map((h, i) => <Text key={h} style={[s.label, { flex: i ? 1.2 : 0.8, textAlign: i ? 'right' : 'left' }]}>{h}</Text>)}
          </View>
          {d.days.map((r) => (
            <View key={r.k} style={[s.row, { justifyContent: 'space-between', borderTopWidth: 1, borderColor: C.line, paddingVertical: 4 }]}>
              <Text style={[s.t, { flex: 0.8, fontSize: 14 }]}>{dmy(r.k).slice(0, 5)}</Text>
              <Text style={[s.t, s.num, { flex: 1.2, fontSize: 14, textAlign: 'right', color: r.net < 0 ? C.red : C.green }]}>{inr(r.net)}</Text>
              <Text style={[s.t, s.num, { flex: 1.2, fontSize: 14, textAlign: 'right' }]}>{inr(r.total)}</Text>
              <Text style={[s.t, s.num, { flex: 1.2, fontSize: 14, textAlign: 'right', color: r.unexplained == null ? C.sub : Math.abs(r.unexplained) < 1 ? C.green : C.red }]}>{r.unexplained == null ? '—' : inr(r.unexplained)}</Text>
            </View>
          ))}
          <Text style={s.sub}>Net profit = profit on sales − expenses paid. In business = cash + bank + GCMMF balance + shop dues + crates + stock at day end; it carries forward to the next day. Not explained = the change in the money not covered by the net profit (— until cash, bank and GCMMF balance are typed for both days).</Text>
        </Section>
      </ScrollView>
      {setup && <SetupSheet b={d.setup} onClose={() => setSetup(false)} />}
      {top && <TopupSheet tops={d.tops} onClose={() => setTop(false)} />}
    </SafeAreaView>
  );
}

function SetupSheet({ b, onClose }: { b: db.BizSetup; onClose: () => void }) {
  const kd = (k: string) => (k ? dmy(k) : '');
  const [f, setF] = useState({ start: kd(b.start), opening: b.opening ? String(b.opening) : '', confirmedTo: kd(b.confirmedTo),
    confirmedProfit: b.confirmedProfit ? String(b.confirmedProfit) : '', expensePerMonth: b.expensePerMonth ? String(b.expensePerMonth) : '',
    investment: b.investment ? String(b.investment) : '', interestPerLakh: String(b.interestPerLakh) });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const save = () => {
    const start = toKey(f.start), conf = f.confirmedTo.trim() ? toKey(f.confirmedTo) : '';
    if (!start) return Alert.alert('Start date', 'Type it like 20-10-2026.');
    if (conf === null) return Alert.alert('Confirmed up to', 'Type it like 26-11-2026, or leave it empty.');
    const n = (t: string) => Number(t.replace(/,/g, '')) || 0;
    try {
      db.setBizSetup({ start, opening: n(f.opening), confirmedTo: conf, confirmedProfit: n(f.confirmedProfit), expensePerMonth: n(f.expensePerMonth),
        investment: n(f.investment), interestPerLakh: n(f.interestPerLakh) });
      onClose();
    } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  return (
    <Sheet visible onClose={onClose} title="Business check: set-up">
      <ScrollView style={{ maxHeight: 460 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>
        <Field label="Start date (dd-mm-yyyy)" value={f.start} onChangeText={set('start')} placeholder="20-10-2026" />
        <Field label="Opening stock + crates on that day (₹)" value={f.opening} onChangeText={set('opening')} keyboardType="decimal-pad" />
        <Field label="Profit confirmed up to (date, before the app)" value={f.confirmedTo} onChangeText={set('confirmedTo')} placeholder="26-11-2026" />
        <Field label="Cumulative profit to that date (₹)" value={f.confirmedProfit} onChangeText={set('confirmedProfit')} keyboardType="decimal-pad" />
        <Field label="Expenses a month, incl. vehicle rent (₹)" value={f.expensePerMonth} onChangeText={set('expensePerMonth')} keyboardType="decimal-pad" />
        <Field label="Investment for interest (₹)" value={f.investment} onChangeText={set('investment')} keyboardType="decimal-pad" />
        <Field label="Interest: ₹ per lakh a month" value={f.interestPerLakh} onChangeText={set('interestPerLakh')} keyboardType="decimal-pad" />
        <Text style={s.sub}>After the confirmed date, profit comes from the bills in the app; days with no bills are estimated at the average daily profit.</Text>
      </ScrollView>
      <Btn icon="checkmark-circle" title="Save" onPress={save} />
    </Sheet>
  );
}

function TopupSheet({ tops, onClose }: { tops: db.Topup[]; onClose: () => void }) {
  const me = db.editorName();
  const [date, setDate] = useState(dayText(Date.now())), [amt, setAmt] = useState(''), [who, setWho] = useState(me), [note, setNote] = useState('');
  const [owners, setOwners] = useState<string[]>([]), [naming, setNaming] = useState<db.Topup | null>(null);
  // 1.43.6 (client 10-Dec-2026: adjustments "done by me or Bhaskara raju"): the owner logins to choose from, plus names already used
  useEffect(() => { cloud.users().then((us) => setOwners(us.filter((u) => u.active && (u.role === 'admin' || u.role === 'partner')).map((u) => u.name))).catch(() => {}); }, []);
  const names = [...new Set([me, ...owners, ...tops.map((t) => t.partner.trim())].filter(Boolean))];
  const add = () => {
    const t = parseDay(date, Date.now());
    if (!t) return Alert.alert('Date', 'Type it like 20-10-2026.');
    if (!who.trim()) return Alert.alert('Who put it in?', 'Choose or type the name.');
    try { db.addTopup(t, Number(amt.replace(/,/g, '')), who, note); setAmt(''); setNote(''); } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const total = tops.reduce((a, x) => a + x.amount, 0);
  return (
    <Sheet visible onClose={onClose} title={`Own money put in · ${inr(total)}`}>
      <ScrollView style={{ maxHeight: 220 }}>
        {!tops.length && <Text style={s.sub}>None yet. Add each amount an owner put in (minus for money taken out). An older total can go in as one entry.</Text>}
        {tops.map((x) => (
          <Pressable key={x.id} onPress={() => setNaming(x)} onLongPress={() => Alert.alert('Delete this entry?', `${inr(x.amount)} on ${dayText(x.at)}`, [{ text: 'Keep', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => db.deleteTopup(x.id) }])}
            style={[s.row, { paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }]}>
            <View style={{ flex: 1 }}><Text style={[s.t, !x.partner && { color: '#8A5A0B' }]}>{x.partner || 'Not named (tap to set)'}</Text><Text style={s.sub}>{dayText(x.at)}{x.note ? ` · ${x.note}` : ''}</Text></View>
            <Text style={[s.t, s.num, { fontWeight: '700', color: x.amount < 0 ? C.red : C.ink }]}>{inr(x.amount)}</Text>
          </Pressable>
        ))}
      </ScrollView>
      {naming ? <>
        <Text style={s.label}>Who put in {inr(naming.amount)} on {dayText(naming.at)}?</Text>
        <View style={[s.row, { flexWrap: 'wrap', gap: 6 }]}>
          {names.map((n) => <Chip key={n} text={n} on={naming.partner === n} onPress={() => { db.setTopupPartner(naming.id, n); setNaming(null); }} />)}
          <Chip text="Cancel" on={false} onPress={() => setNaming(null)} />
        </View>
      </> : <>
        <View style={s.row}>
          <View style={{ flex: 1 }}><Field label="Date" value={date} onChangeText={setDate} /></View>
          <View style={{ flex: 1 }}><Field label="Amount (₹)" value={amt} onChangeText={setAmt} keyboardType="numbers-and-punctuation" /></View>
        </View>
        <Text style={s.label}>Who put it in</Text>
        <View style={[s.row, { flexWrap: 'wrap', gap: 6 }]}>{names.map((n) => <Chip key={n} text={n} on={who === n} onPress={() => setWho(n)} />)}</View>
        <View style={s.row}>
          <View style={{ flex: 1 }}><Field label="Or type a name" value={who} onChangeText={setWho} /></View>
          <View style={{ flex: 1 }}><Field label="Note" value={note} onChangeText={setNote} /></View>
        </View>
        <Btn icon="add-circle" title="Add" disabled={!amt.trim()} onPress={add} />
        {tops.length > 0 && <Text style={s.sub}>Tap an entry to set who put it in; long-press to delete it.</Text>}
      </>}
    </Sheet>
  );
}

function Section({ icon, title, children }: { icon: keyof typeof Ionicons.glyphMap; title: string; children: React.ReactNode }) {
  return (
    <View style={[s.card, { gap: 6 }]}>
      <View style={s.row}><Ionicons name={icon} size={20} color={C.blue} /><Text style={[s.h2, { flex: 1 }]}>{title}</Text></View>
      {children}
    </View>
  );
}
const Row = ({ k, v, tone, big, onPress }: { k: string; v: string; tone?: string; big?: boolean; onPress?: () => void }) => (
  <Pressable onPress={onPress} disabled={!onPress} style={[s.row, { justifyContent: 'space-between', alignItems: 'flex-start' }]}>
    <Text style={[s.t, { flex: 1, fontSize: 15 }, big && { fontWeight: '800' }, onPress && { color: C.blue }]}>{k}</Text>
    <Text style={[s.t, s.num, { fontWeight: big ? '800' : '600', color: tone ?? C.ink }]}>{v}</Text>
  </Pressable>
);
