import React, { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, useData, Grid } from '../ui';
import { Chip } from './Retailers';
import { inr } from '../logic';
import DateBar from './DateBar';

const dmy = (k: string) => k.split('-').reverse().join('-').slice(0, 5);
const signed = (v: number) => (v < 0 ? '− ' : '+ ') + inr(Math.abs(v));
const tone = (v: number | null) => (v == null ? C.sub : Math.abs(v) < 1 ? C.green : v < 0 ? C.red : C.green);

/**
 * Day tally (client 6-Dec-2026): the day in the order it happens, ending in what was really earned and where the money is.
 * orders -> vans -> delivered & returns -> sale booked -> collected -> where it went -> cash / bank / GCMMF check -> book profit ->
 * realised profit -> the business today -> investment and returns. See db.dayTally.
 */
type Mode = 'Day' | 'Week' | 'Month';
/** The week (Monday to Sunday) or month containing the working date, moved by `off` weeks / months. */
function range(mode: Mode, off: number) {
  const w = new Date(db.workDay());
  if (mode === 'Month') { const a = new Date(w.getFullYear(), w.getMonth() + off, 1); return { from: a.getTime(), to: new Date(a.getFullYear(), a.getMonth() + 1, 1).getTime() }; }
  const mon = new Date(w.getFullYear(), w.getMonth(), w.getDate() - ((w.getDay() + 6) % 7) + off * 7);
  return { from: mon.getTime(), to: new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 7).getTime() };
}
const fmt = (t: number, y = false) => new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(y ? { year: 'numeric' } : {}) });

export default function DayTally({ navigation }: any) {
  const [mode, setMode] = useState<Mode>('Day');
  const [off, setOff] = useState(0);
  const pick = (x: Mode) => { setMode(x); setOff(0); };
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        <View style={[s.row, { gap: 8 }]}>
          {(['Day', 'Week', 'Month'] as Mode[]).map((x) => <Chip key={x} on={mode === x} text={x} onPress={() => pick(x)} />)}
        </View>
        {mode === 'Day' ? <DayBody navigation={navigation} /> : <PeriodBody navigation={navigation} mode={mode} off={off} setOff={setOff} />}
      </ScrollView>
    </SafeAreaView>
  );
}

function DayBody({ navigation }: any) {
  const [d] = useData(() => db.dayTally(db.workDay()));
  const f = d.flow, m = d.money, p = d.pl, P = d.pos, T = P.today, inv = d.inv;
  const go = (x: string, a?: object) => navigation.navigate(x, a);
  const ops = db.isOps();

  return (
      <>
        <DateBar />

        <Big label={p.realised < 0 ? 'Realised loss today' : 'Realised profit today'} value={inr(Math.abs(p.realised))} bad={p.realised < 0}
          sub={`Expected profit ${inr(p.book)} · unsold ${signed(p.unsold)} · rates ${signed(p.rates)} · not collected ${signed(p.uncollected)} · stock ${signed(p.stockLoss)} · money ${signed(p.moneyDiff)} · expenses − ${inr(p.expenses)}`} />

        <Grid>
        <Section n="1" icon="bus-outline" title="Orders, vans, delivery" onPress={() => go('StockPoints')}>
          <Row k="Shops ordered (last night)" v={`${f.ordered}${f.newOrders ? ` + ${f.newOrders} new` : ''}`} />
          <Row k={`Bills made (${f.bills})`} v={inr(f.billed)} />
          <Row k="Loaded on the vans" v={`${f.loaded} pkts`} />
          <Row k="Delivered" v={`${f.delivered} of ${f.vanBills} shops`} tone={f.vanBills && f.delivered < f.vanBills ? '#8A5A0B' : C.ink} />
          <Row k="Kept by shops" v={`${f.kept} pkts`} />
          <Row k="Back to the Uttamam stock point (good)" v={`${Math.max(0, Math.round((f.back - f.leaked) * 1000) / 1000)} pkts`} />
          {f.leaked ? <Row k="Leaked packets brought back" v={`${f.leaked} pkts`} tone={C.red} /> : null}
        </Section>

        <Section n="2" icon="receipt-outline" title="Sale booked">
          <Row k="Bills made" v={inr(f.billed)} />
          <Row k="− Returns credited to shops (unsold, leaked)" v={inr(f.returnsValue)} tone={f.returnsValue ? C.red : C.ink} />
          <Row k="= Sale booked" v={inr(f.booked)} big />
          <Row k="   from the vans" v={inr(f.vanSales)} small />
          <Row k="   Uttamam stock point sale" v={inr(f.pointSales)} small />
        </Section>

        <Section n="3" icon="cash-outline" title="Collection and where it went" onPress={() => go('BankCheck')}>
          <Row k="Collected today" v={inr(m.collected)} big />
          <Row k="   cash · UPI · bank" v={`${inr(m.cash)} · ${inr(m.upi)} · ${inr(m.other)}`} small />
          <Row k="Cash put in the bank" v={inr(m.deposited)} />
          <Row k="Collected, not yet in the bank" v={inr(m.cashLeft)} tone={m.cashLeft > 0 ? '#8A5A0B' : C.ink} />
          {m.out.map((o) => <Row key={o.acct} k={o.acct === 'GCMMF' ? 'Sent to GCMMF (next day bill)' : `Sent to ${o.acct}`} v={inr(o.amount)} />)}
          {!m.out.length && <Row k="Sent to GCMMF (next day bill)" v="Nothing entered" tone="#8A5A0B" />}
          <Row k="Still with shops · today's bills" v={inr(m.pendingToday)} tone={m.pendingToday > 0 ? '#8A5A0B' : C.ink} onPress={() => go('Dues', { tab: 'today' })} />
          <Row k="Still with shops · older dues" v={inr(m.pendingOld)} tone={m.pendingOld > 0 ? '#8A5A0B' : C.ink} onPress={() => go('Dues', { tab: 'prev' })} />
        </Section>

        <Section n="4" icon="git-compare-outline" title="Cash, bank and GCMMF: expected vs typed">
          <Check name="Cash in hand" stale={m.stale?.cash} prev={m.prev.cash ? { k: m.prev.cash.k, v: m.prev.cash.cash } : null}
            moves={[['+ cash collected', m.cash], ['− cash put in the bank', -(m.depCash ?? m.deposited)], ['− expenses paid in cash', -m.expCash]]} expect={m.expect.cash} typed={m.typed.cash} diff={m.diff.cash} />
          <Check name="Bank (all accounts)" stale={m.stale?.bank} prev={m.prev.bank ? { k: m.prev.bank.k, v: m.prev.bank.bank } : null}
            moves={[['+ deposited (cash or UPI)', m.deposited], ['− sent out (GCMMF, HDFC…)', -m.sentOut], ['− expenses paid from bank', -m.expBank]]} expect={m.expect.bank} typed={m.typed.bank} diff={m.diff.bank} />
          <Check name="GCMMF balance" stale={m.stale?.gcmmf} prev={m.prev.gcmmf ? { k: m.prev.gcmmf.k, v: m.prev.gcmmf.balance } : null}
            moves={[['+ sent to GCMMF', m.toGcmmf], ['− GCMMF bill made tonight (next day\'s supply)', -m.gcmmfBills], [(m.gcmmfCrates ?? 0) >= 0 ? '+ empty crates credited' : '− crates debited', m.gcmmfCrates ?? 0], ['± differences recorded (Balances)', m.gcmmfAdj ?? 0]]} expect={m.expect.gcmmf} typed={m.typed.gcmmf} diff={m.diff.gcmmf} />
          {m.billPending && m.typed.gcmmf != null && <Text style={[s.sub, { color: '#8A5A0B' }]}>GCMMF is checked once tonight's bill (next day's supply) is uploaded: GCMMF's screen already takes the order off, the app gets the bill tomorrow.</Text>}
          <Text style={s.sub}>Expected = yesterday's typed figure + today's entries. A difference is money not accounted for: cash short, a payment or transfer not entered, an expense not entered.</Text>
          {ops && <Btn small kind="ghost" icon="create-outline" title="Type today's cash, bank, GCMMF balance" onPress={() => go('DayClose')} />}
          {ops && <Btn small kind="ghost" icon="receipt-outline" title="Add expenses (diesel, salary, rent, loading…)" onPress={() => go('Expenses')} />}
        </Section>

        <Section n="5" icon="trending-up-outline" title="Expected profit (on stock landed)" onPress={() => go('Reports', { tab: 'Profit' })}>
          <Row k="Stock landed (scanned bills) at selling price" v={inr(p.landed.sales)} />
          <Row k="− Landing cost (GCMMF price)" v={inr(p.landed.cost)} />
          <Row k="= Expected profit" v={inr(p.book)} big tone={p.book < 0 ? C.red : C.green} />
          {p.landed.uncosted > 0 && <Text style={[s.sub, { color: '#8A5A0B' }]}>{inr(p.landed.uncosted)} of the stock landed has no landing price, so it is not in the profit. Add the landing price in Products.</Text>}
          <Text style={[s.label, { marginTop: 6 }]}>On the bills to shops</Text>
          <Row k="Sales" v={inr(p.sales)} small />
          <Row k="− Landing cost" v={inr(p.cost)} small />
          {p.returnsLoss ? <Row k="− Margin lost on returns / leaked" v={inr(p.returnsLoss)} small /> : null}
          {p.damageLoss ? <Row k="− Damaged at the Uttamam stock point" v={inr(p.damageLoss)} small /> : null}
          <Row k={`= Profit on the bills (${p.margin}% of sales)`} v={inr(p.sold)} small />
          {p.uncosted > 0 && <Text style={[s.sub, { color: '#8A5A0B' }]}>{inr(p.uncosted)} of sales have no landing price, so they are not in the profit. Add the landing price in Products.</Text>}
        </Section>

        <Section n="6" icon="shield-checkmark-outline" title="Realised profit / loss">
          <Row k="Expected profit (stock landed)" v={inr(p.book)} />
          <Row k={`${p.unsold <= 0 ? '−' : '+'} ${p.unsoldQty >= 0 ? `Unsold stock (${Math.abs(p.unsoldQty)} pkts not billed)` : `Earlier stock sold (${Math.abs(p.unsoldQty)} pkts)`}`} v={inr(Math.abs(p.unsold))} tone={p.unsold < 0 ? C.red : p.unsold > 0 ? C.green : C.ink} />
          {p.unsoldItems.filter((i) => Math.abs(i.value) >= 1).slice(0, 8).map((i) => <Row key={i.name + i.unit} k={`   ${i.name} ${i.inn} in · ${i.out} billed`} v={signed(-i.value)} small />)}
          <Row k={`${p.rates < 0 ? '−' : '+'} Shop rates, returns, damage (vs list price)`} v={inr(Math.abs(p.rates))} tone={p.rates < 0 ? C.red : C.ink} />
          <Row k="= Profit on the bills" v={inr(p.sold)} />
          <Row k={`${p.uncollected <= 0 ? '− Not collected yet' : '+ Collected from earlier bills'} (${inr(p.collectedPaid)} collected)`} v={inr(Math.abs(p.uncollected))} tone={p.uncollected < 0 ? C.red : C.ink} />
          <Row k="= Profit on money collected" v={inr(p.collected)} />
          {p.stock.map((x) => <React.Fragment key={x.reason}>
            <Row k={`${x.value < 0 ? '−' : '+'} ${/gcmmf/i.test(x.reason) ? x.reason : `Stock ${x.qty < 0 ? 'short' : 'extra'}: ${x.reason}`} (${Math.abs(x.qty)} pkts)`} v={inr(Math.abs(x.value))} tone={x.value < 0 ? C.red : C.green} />
            {p.stockItems.filter((i) => i.reason === x.reason).map((i) => <Row key={i.name + i.kind} k={`   ${i.name} ${i.diff > 0 ? '+' : '−'}${Math.abs(i.diff)} · ${i.kind === 'mcount' ? db.returnStock() : 'closing count'}`} v={inr(Math.abs(i.value))} small />)}
          </React.Fragment>)}
          {!p.stock.length && <Row k="Stock mismatch" v="None" />}
          {p.stockWait.qty > 0 && <Row k={`Waits for night count: +${p.stockWait.qty} pkts`} v={signed(p.stockWait.value)} />}
          <Row k="Cash difference" v={p.cashDiff == null ? 'Not typed' : signed(p.cashDiff)} tone={tone(p.cashDiff)} />
          <Row k="Bank difference" v={p.bankDiff == null ? 'Not typed' : signed(p.bankDiff)} tone={tone(p.bankDiff)} />
          <Row k="GCMMF balance difference (credit / debit adjustments)" v={p.gcmmfDiff == null ? 'Not typed' : signed(p.gcmmfDiff)} tone={tone(p.gcmmfDiff)} />
          {!!p.urgent && <Row k={`${p.urgent > 0 ? '− Extra paid' : '+ Saved'} on urgent stock (vs GCMMF price)`} v={inr(Math.abs(p.urgent))} tone={p.urgent > 0 ? C.red : C.green} />}
          {p.urgentItems.map((x) => <Row key={x.name} k={`   ${x.name} · ${x.qty} pkts`} v={signed(-x.value)} small />)}
          <Row k="− Expenses" v={inr(p.expenses)} tone={p.expenses ? C.red : C.ink} onPress={() => go('Expenses')} />
          {m.expTypes.length ? m.expTypes.map((x) => <Row key={x.type} k={`   ${x.type}`} v={inr(x.amount)} small />)
            : m.expNote ? <Row k={`   ${m.expNote}`} v="" small /> : null}
          <Row k={p.realised < 0 ? '= Realised loss' : '= Realised profit'} v={inr(Math.abs(p.realised))} big tone={p.realised < 0 ? C.red : C.green} />
          <Text style={s.sub}>What the day really earned: the expected profit, less stock lost on the shelf (at landing price), plus / minus GCMMF van extra or short, less money that did not reach cash or bank, less expenses. A later adjustment by GCMMF shows on the day it is made.</Text>
        </Section>

        <Section n="7" icon="wallet-outline" title="The business at day end" onPress={() => go('DayClose')}>
          <Row k={`Cash in hand${T.from.cash && T.from.cash !== T.k ? ` (${dmy(T.from.cash)})` : ''}`} v={inr(T.cash)} />
          <Row k={`In bank${T.from.bank && T.from.bank !== T.k ? ` (${dmy(T.from.bank)})` : ''}`} v={inr(T.bank)} />
          <Row k={`GCMMF balance${T.from.gcmmf && T.from.gcmmf !== T.k ? ` (${dmy(T.from.gcmmf)})` : ''}`} v={inr(T.gcmmf)} />
          <Row k="Pending with shops" v={inr(T.dues)} />
          <Row k="Crates with GCMMF" v={inr(T.crates)} />
          <Row k="Stock (landing price)" v={inr(T.stock)} />
          {T.suppliers ? <Row k="− Owed to other suppliers" v={inr(-T.suppliers)} tone={C.red} /> : null}
          <Row k="= Total in the business" v={inr(T.total)} big />
          <Row k="Yesterday" v={inr(P.prev.total)} />
          <Row k="Change today" v={signed(P.change)} tone={P.change < 0 ? C.red : C.green} />
          <Row k={`Net profit (on the bills − expenses${p.urgent ? ' − extra on urgent stock' : ''})`} v={signed(P.net)} />
          {P.topups ? <Row k="Partners' top-ups" v={signed(P.topups)} /> : null}
          <Row k="Difference (not explained)" v={P.checked ? signed(P.unexplained) : 'Type cash, bank, GCMMF for both days'} big={P.checked} tone={P.checked ? tone(P.unexplained) : C.sub} />
        </Section>

        <Section n="8" icon="briefcase-outline" title="Investment and returns" onPress={() => go('BusinessAsOf')}>
          {!inv ? <Text style={s.sub}>{db.isAdmin() ? 'Set up the start date, opening stock and investment in Business as on date to see your returns.' : 'The admin sets up the starting figures in Business as on date.'}</Text> : <>
            <Row k="Amount invested (opening + partners' top-ups)" v={inr(inv.invested ?? 0)} />
            <Row k={`Profit to date (${inv.days} days)`} v={`${inv.exact ? '' : '≈ '}${inr(inv.profitToDate)}`} />
            <Row k="− Expenses to date" v={inr(inv.expenses)} tone={C.red} />
            <Row k="− Interest on investment" v={inr(inv.interest)} tone={C.red} />
            <Row k="= Net return" v={`${inv.exact ? '' : '≈ '}${inr(inv.afterCosts)}`} big tone={inv.afterCosts < 0 ? C.red : C.green} />
            {inv.roi != null && <Row k="Return on investment" v={`${inv.roi}% · ${inr(inv.perMonth)} a month`} tone={inv.roi < 0 ? C.red : C.green} />}
            <Row k="Should be in the business" v={inr(inv.should)} />
            <Row k="Is there (cash, bank, GCMMF, shops, stock)" v={inr(inv.actual)} />
            <Row k={inv.gap < 0 ? 'Short' : 'More'} v={inr(Math.abs(inv.gap))} big tone={Math.abs(inv.gap) < 1 ? C.green : inv.gap < 0 ? C.red : C.green} />
          </>}
        </Section>
        </Grid>
      </>
  );
}

/** Week / month: every day added up (db.periodTally). */
function PeriodBody({ navigation, mode, off, setOff }: { navigation: any; mode: Mode; off: number; setOff: (n: number) => void }) {
  const r = range(mode, off);
  const [d] = useData(() => db.periodTally(r.from, r.to), [r.from, r.to]);
  const f = d.flow, m = d.money, p = d.pl, P = d.pos, inv = d.inv;
  const go = (x: string, a?: object) => navigation.navigate(x, a);
  const future = r.from > db.workDay();
  const title = mode === 'Month' ? new Date(r.from).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) : `${fmt(r.from)} – ${fmt(r.to - 864e5, true)}`;
  const nextOk = range(mode, off + 1).from <= db.workDay();
  const word = mode === 'Week' ? 'this week' : 'this month';
  const ck = (n: number) => `${n} of ${d.n} day${d.n === 1 ? '' : 's'} checked`;
  return (
    <>
      <View style={[s.card, s.row, { backgroundColor: C.blueSoft, borderColor: C.blueSoft }]}>
        <Pressable onPress={() => setOff(off - 1)} hitSlop={10} accessibilityLabel={`Previous ${mode.toLowerCase()}`}><Ionicons name="chevron-back" size={24} color={C.blue} /></Pressable>
        <View style={{ flex: 1, alignItems: 'center' }}>
          <Text style={[s.h2, { color: C.blue }]}>{title}</Text>
          <Text style={s.sub}>{d.n ? `${d.n} day${d.n === 1 ? '' : 's'}${off === 0 ? ' so far' : ''}` : future ? 'Not started yet' : 'No days'}</Text>
        </View>
        <Pressable onPress={() => nextOk && setOff(off + 1)} disabled={!nextOk} hitSlop={10} accessibilityLabel={`Next ${mode.toLowerCase()}`}><Ionicons name="chevron-forward" size={24} color={nextOk ? C.blue : C.line} /></Pressable>
      </View>

      <Big label={p.realised < 0 ? `Realised loss ${word}` : `Realised profit ${word}`} value={inr(Math.abs(p.realised))} bad={p.realised < 0}
        sub={`Expected profit ${inr(p.book)} · unsold ${signed(p.unsold)} · rates ${signed(p.rates)} · not collected ${signed(p.uncollected)} · stock ${signed(p.stockLoss)} · money ${signed(p.moneyDiff)} · expenses − ${inr(p.expenses)}`} />

      <Grid>
        <Section n="1" icon="bus-outline" title="Orders, vans, delivery">
          <Row k="Shop orders" v={`${f.ordered}${f.newOrders ? ` + ${f.newOrders} new` : ''}`} />
          <Row k={`Bills made (${f.bills})`} v={inr(f.billed)} />
          <Row k="Loaded on the vans" v={`${f.loaded} pkts`} />
          <Row k="Delivered" v={`${f.delivered} of ${f.vanBills} van bills`} />
          <Row k="Kept by shops" v={`${f.kept} pkts`} />
          <Row k="Back to the Uttamam stock point (good)" v={`${Math.max(0, Math.round((f.back - f.leaked) * 1000) / 1000)} pkts`} />
          {f.leaked ? <Row k="Leaked packets brought back" v={`${f.leaked} pkts`} tone={C.red} /> : null}
        </Section>

        <Section n="2" icon="receipt-outline" title="Sale booked">
          <Row k="Bills made" v={inr(f.billed)} />
          <Row k="− Returns credited to shops" v={inr(f.returnsValue)} tone={f.returnsValue ? C.red : C.ink} />
          <Row k="= Sale booked" v={inr(f.booked)} big />
          <Row k="   from the vans" v={inr(f.vanSales)} small />
          <Row k="   Uttamam stock point sale" v={inr(f.pointSales)} small />
          {d.n > 0 && <Row k="   a day on average" v={inr(f.booked / d.n)} small />}
        </Section>

        <Section n="3" icon="cash-outline" title="Collection and where it went">
          <Row k="Collected" v={inr(m.collected)} big />
          <Row k="   cash · UPI · bank" v={`${inr(m.cash)} · ${inr(m.upi)} · ${inr(m.other)}`} small />
          <Row k="Cash put in the bank" v={inr(m.deposited)} />
          <Row k="Collected, not put in the bank" v={inr(m.cashLeft)} tone={m.cashLeft > 0 ? '#8A5A0B' : C.ink} />
          {m.out.map((o) => <Row key={o.acct} k={o.acct === 'GCMMF' ? 'Sent to GCMMF (bills)' : `Sent to ${o.acct}`} v={inr(o.amount)} />)}
          <Row k="GCMMF bill made tonight" v={inr(m.gcmmfBills)} />
          <Row k="Pending with shops at the start" v={inr(m.duesStart)} />
          <Row k="Pending with shops at the end" v={inr(m.duesEnd)} tone={m.duesEnd > m.duesStart ? C.red : C.green} />
          <Row k={m.duesEnd > m.duesStart ? 'Pending went up by' : 'Pending came down by'} v={inr(Math.abs(m.duesEnd - m.duesStart))} small />
        </Section>

        <Section n="4" icon="git-compare-outline" title="Cash, bank and GCMMF differences">
          <Row k="Cash short / more" v={signed(m.diff.cash)} tone={tone(m.checked.cash ? m.diff.cash : null)} />
          <Row k={`   ${ck(m.checked.cash)}`} v="" small />
          <Row k="Bank short / more" v={signed(m.diff.bank)} tone={tone(m.checked.bank ? m.diff.bank : null)} />
          <Row k={`   ${ck(m.checked.bank)}`} v="" small />
          <Row k="GCMMF balance short / more" v={signed(m.diff.gcmmf)} tone={tone(m.checked.gcmmf ? m.diff.gcmmf : null)} />
          <Row k={`   ${ck(m.checked.gcmmf)}`} v="" small />
          <Text style={s.sub}>Each day's typed figure against what was expected from the day before. A day counts only when it and the day before were typed.</Text>
        </Section>

        <Section n="5" icon="trending-up-outline" title="Expected profit (on stock landed)">
          <Row k="Stock landed at selling price" v={inr(p.landed.sales)} />
          <Row k="− Landing cost" v={inr(p.landed.cost)} />
          <Row k="= Expected profit" v={inr(p.book)} big tone={p.book < 0 ? C.red : C.green} />
          {p.landed.uncosted > 0 && <Text style={[s.sub, { color: '#8A5A0B' }]}>{inr(p.landed.uncosted)} of the stock landed has no landing price: not in the profit.</Text>}
          <Text style={[s.label, { marginTop: 6 }]}>On the bills to shops</Text>
          <Row k="Sales" v={inr(p.sales)} small />
          <Row k="− Landing cost" v={inr(p.cost)} small />
          {p.returnsLoss ? <Row k="− Margin lost on returns / leaked" v={inr(p.returnsLoss)} small /> : null}
          {p.damageLoss ? <Row k="− Damaged" v={inr(p.damageLoss)} small /> : null}
          <Row k={`= Profit on the bills (${p.margin}% of sales)`} v={inr(p.sold)} small />
          {p.uncosted > 0 && <Text style={[s.sub, { color: '#8A5A0B' }]}>{inr(p.uncosted)} of sales have no landing price: not in the profit.</Text>}
        </Section>

        <Section n="6" icon="shield-checkmark-outline" title="Realised profit / loss">
          <Row k="Expected profit (stock landed)" v={inr(p.book)} />
          <Row k={`${p.unsold <= 0 ? '−' : '+'} Unsold stock (${p.unsoldQty} pkts)`} v={inr(Math.abs(p.unsold))} tone={p.unsold < 0 ? C.red : C.ink} />
          <Row k={`${p.rates < 0 ? '−' : '+'} Shop rates, returns, damage (vs list price)`} v={inr(Math.abs(p.rates))} tone={p.rates < 0 ? C.red : C.ink} />
          <Row k={`${p.uncollected <= 0 ? '− Not collected yet' : '+ Collected from earlier bills'} (${inr(p.collectedPaid)} collected)`} v={inr(Math.abs(p.uncollected))} tone={p.uncollected < 0 ? C.red : C.ink} />
          {p.stock.map((x) => <Row key={x.reason} k={`${x.value < 0 ? '−' : '+'} ${/gcmmf/i.test(x.reason) ? x.reason : `Stock ${x.qty < 0 ? 'short' : 'extra'}: ${x.reason}`} (${Math.abs(x.qty)} pkts)`} v={inr(Math.abs(x.value))} tone={x.value < 0 ? C.red : C.green} />)}
          {!p.stock.length && <Row k="Stock mismatch" v="None" />}
          {p.stockWait.qty > 0 && <Row k={`Waits for night count: +${p.stockWait.qty} pkts`} v={signed(p.stockWait.value)} />}
          <Row k="Cash, bank, GCMMF differences" v={signed(p.moneyDiff)} tone={tone(p.moneyDiff)} />
          {!!p.urgent && <Row k={`${p.urgent > 0 ? '− Extra paid' : '+ Saved'} on urgent stock (vs GCMMF price)`} v={inr(Math.abs(p.urgent))} tone={p.urgent > 0 ? C.red : C.green} />}
          {p.urgentItems.map((x) => <Row key={x.name} k={`   ${x.name} · ${x.qty} pkts`} v={signed(-x.value)} small />)}
          <Row k="− Expenses" v={inr(p.expenses)} tone={p.expenses ? C.red : C.ink} onPress={() => go('Expenses')} />
          {m.expTypes.map((x) => <Row key={x.type} k={`   ${x.type}`} v={`${inr(x.amount)} · ${p.expenses ? Math.round((x.amount / p.expenses) * 100) : 0}%`} small />)}
          <Row k={p.realised < 0 ? '= Realised loss' : '= Realised profit'} v={inr(Math.abs(p.realised))} big tone={p.realised < 0 ? C.red : C.green} />
          {d.n > 0 && <Row k="   a day on average" v={inr(p.realised / d.n)} small />}
        </Section>

        <Section n="7" icon="wallet-outline" title="The business: start vs end">
          {!P ? <Text style={s.sub}>No days yet.</Text> : <>
            <Row k={`At the start (${fmt(d.from)})`} v={inr(P.start.total)} />
            <Row k={`At the end (${fmt(d.last)})`} v={inr(P.end.total)} />
            <Row k="   cash · bank · GCMMF" v={`${inr(P.end.cash)} · ${inr(P.end.bank)} · ${inr(P.end.gcmmf)}`} small />
            <Row k="   shops · crates · stock" v={`${inr(P.end.dues)} · ${inr(P.end.crates)} · ${inr(P.end.stock)}`} small />
            <Row k="Change" v={signed(P.change)} tone={P.change < 0 ? C.red : C.green} />
            <Row k={`Net profit (on the bills − expenses${p.urgent ? ' − extra on urgent stock' : ''})`} v={signed(P.net)} />
            {P.topups ? <Row k="Partners' top-ups" v={signed(P.topups)} /> : null}
            <Row k="Difference (not explained)" v={P.checked ? signed(P.unexplained) : 'Type cash, bank, GCMMF at both ends'} big={P.checked} tone={P.checked ? tone(P.unexplained) : C.sub} />
          </>}
        </Section>

        <Section n="8" icon="briefcase-outline" title="Investment and returns" onPress={() => go('BusinessAsOf')}>
          {!inv ? <Text style={s.sub}>Set up Business as on date (admin) to see the returns on the investment.</Text> : <>
            <Row k="Amount invested" v={inr(inv.invested ?? 0)} />
            <Row k="Net return to date (after expenses, interest)" v={`${inv.exact ? '' : '≈ '}${inr(inv.afterCosts)}`} big tone={inv.afterCosts < 0 ? C.red : C.green} />
            {inv.roi != null && <Row k="Return on investment" v={`${inv.roi}% · ${inr(inv.perMonth)} a month`} tone={inv.roi < 0 ? C.red : C.green} />}
            <Row k={`Realised ${word}`} v={inr(p.realised)} tone={p.realised < 0 ? C.red : C.green} />
          </>}
        </Section>
      </Grid>

      <View style={[s.card, { gap: 4 }]}>
        <Text style={s.h2}>Day by day</Text>
        <View style={s.row}>
          {['Date', 'Sale', 'Collected', 'Expected profit', 'Expenses', 'Realised'].map((h, i) => <Text key={h} style={[s.label, { flex: i ? 1 : 0.7, textAlign: i ? 'right' : 'left', fontSize: 11 }]}>{h}</Text>)}
        </View>
        {d.list.map((x) => (
          <View key={x.k} style={[s.row, { borderTopWidth: 1, borderColor: C.line, paddingVertical: 4 }]}>
            <Text style={[s.t, { flex: 0.7, fontSize: 13 }]}>{dmy(x.k)}</Text>
            {[x.booked, x.collected, x.book, x.expenses].map((v, i) => <Text key={i} style={[s.num, { flex: 1, textAlign: 'right', fontSize: 13, color: C.ink }]} numberOfLines={1}>{inr(v)}</Text>)}
            <Text style={[s.num, { flex: 1, textAlign: 'right', fontSize: 13, fontWeight: '700', color: x.realised < 0 ? C.red : C.green }]} numberOfLines={1}>{inr(x.realised)}{x.checked ? '' : '*'}</Text>
          </View>
        ))}
        {!d.list.length && <Text style={s.sub}>No days yet.</Text>}
        <Text style={s.sub}>* cash not typed that day (or the day before): no cash check in the realised figure.</Text>
      </View>
    </>
  );
}

function Big({ label, value, sub, bad }: { label: string; value: string; sub: string; bad: boolean }) {
  return (
    <View style={[s.card, { backgroundColor: bad ? C.red : C.green, borderColor: bad ? C.red : C.green, gap: 2 }]}>
      <Text style={{ color: '#fff', fontSize: 13, fontWeight: '700' }}>{label}</Text>
      <Text style={[{ color: '#fff', fontSize: 28, fontWeight: '800' }, s.num]}>{value}</Text>
      <Text style={{ color: '#fff', fontSize: 12 }}>{sub}</Text>
    </View>
  );
}
function Section({ n, icon, title, children, onPress }: { n: string; icon: keyof typeof Ionicons.glyphMap; title: string; children: React.ReactNode; onPress?: () => void }) {
  return (
    <View style={[s.card, { gap: 5 }]}>
      <View style={s.row}>
        <Text style={{ color: C.blue, fontWeight: '800', fontSize: 15 }}>{n}</Text>
        <Ionicons name={icon} size={19} color={C.blue} />
        <Text style={[s.h2, { flex: 1 }]}>{title}</Text>
        {onPress && <Pressable onPress={onPress} hitSlop={8} accessibilityRole="button"><Text style={{ color: C.blue, fontWeight: '700' }}>Open ›</Text></Pressable>}
      </View>
      {children}
    </View>
  );
}
function Row({ k, v, tone: t, big, small, onPress }: { k: string; v: string; tone?: string; big?: boolean; small?: boolean; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={[s.row, { justifyContent: 'space-between', alignItems: 'flex-start' }, big && { borderTopWidth: 1, borderColor: C.line, paddingTop: 4 }]}>
      <Text style={[s.t, { flex: 1, fontSize: small ? 13 : 15, color: small ? C.sub : onPress ? C.blue : C.ink }, big && { fontWeight: '800' }]}>{k}</Text>
      <Text style={[s.t, s.num, { fontSize: small ? 13 : 15, fontWeight: big ? '800' : '600', color: t ?? (small ? C.sub : C.ink) }]}>{v}</Text>
    </Pressable>
  );
}
function Check({ name, prev, moves, expect, typed, diff, stale }: { name: string; prev: { k: string; v: number } | null; moves: [string, number][]; expect: number | null; typed: number | null; diff: number | null; stale?: boolean }) {
  return (
    <View style={{ gap: 3, paddingVertical: 6, borderTopWidth: 1, borderColor: C.line }}>
      <Text style={[s.t, { fontWeight: '800' }]}>{name}</Text>
      {prev ? <Row k={`Last typed (${dmy(prev.k)})`} v={inr(prev.v)} small /> : <Row k="Yesterday's figure" v="Not typed" small />}
      {stale && <Text style={[s.sub, { color: '#8A5A0B' }]}>Yesterday's figure was not typed, so this day is not checked here (and does not count in the profit). The Balances screen checks it across the days since {prev ? dmy(prev.k) : 'then'}.</Text>}
      {!stale && moves.filter(([, v]) => v).map(([k, v]) => <Row key={k} k={`   ${k}`} v={inr(Math.abs(v))} small />)}
      <Row k="Expected now" v={expect == null ? '—' : inr(expect)} />
      <Row k="Typed today" v={typed == null ? 'Not typed' : inr(typed)} tone={typed == null ? '#8A5A0B' : C.ink} />
      <Row k={diff == null ? 'Difference' : diff < 0 ? 'Short' : diff > 0 ? 'More' : 'Matches'} v={diff == null ? '—' : diff ? inr(Math.abs(diff)) : '✓'} tone={tone(diff)} />
    </View>
  );
}
