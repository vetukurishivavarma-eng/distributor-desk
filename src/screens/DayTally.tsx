import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, useData } from '../ui';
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
export default function DayTally({ navigation }: any) {
  const [d] = useData(() => db.dayTally(db.workDay()));
  const f = d.flow, m = d.money, p = d.pl, P = d.pos, T = P.today, inv = d.inv;
  const go = (x: string, a?: object) => navigation.navigate(x, a);
  const ops = db.isOps();

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        <DateBar />

        <Big label={p.realised < 0 ? 'Realised loss today' : 'Realised profit today'} value={inr(p.realised)} bad={p.realised < 0}
          sub={`Book profit ${inr(p.book)} · stock ${signed(p.stockLoss)} · money ${signed(p.moneyDiff)} · expenses − ${inr(p.expenses)}`} />

        <Section n="1" icon="bus-outline" title="Orders, vans, delivery" onPress={() => go('StockPoints')}>
          <Row k="Shops ordered (last night)" v={`${f.ordered}${f.newOrders ? ` + ${f.newOrders} new` : ''}`} />
          <Row k={`Bills made (${f.bills})`} v={inr(f.billed)} />
          <Row k="Loaded on the vans" v={`${f.loaded} pkts`} />
          <Row k="Delivered" v={`${f.delivered} of ${f.vanBills} shops`} tone={f.vanBills && f.delivered < f.vanBills ? '#8A5A0B' : C.ink} />
          <Row k="Kept by shops" v={`${f.kept} pkts`} />
          <Row k="Back to the stock point (good)" v={`${Math.max(0, Math.round((f.back - f.leaked) * 1000) / 1000)} pkts`} />
          {f.leaked ? <Row k="Leaked packets brought back" v={`${f.leaked} pkts`} tone={C.red} /> : null}
        </Section>

        <Section n="2" icon="receipt-outline" title="Sale booked">
          <Row k="Bills made" v={inr(f.billed)} />
          <Row k="− Returns credited to shops (unsold, leaked)" v={inr(f.returnsValue)} tone={f.returnsValue ? C.red : C.ink} />
          <Row k="= Sale booked" v={inr(f.booked)} big />
          <Row k="   from the vans" v={inr(f.vanSales)} small />
          <Row k="   stock point sale" v={inr(f.pointSales)} small />
        </Section>

        <Section n="3" icon="cash-outline" title="Collection and where it went" onPress={() => go('BankCheck')}>
          <Row k="Collected today" v={inr(m.collected)} big />
          <Row k="   cash · UPI · bank" v={`${inr(m.cash)} · ${inr(m.upi)} · ${inr(m.other)}`} small />
          <Row k="Cash put in the bank" v={inr(m.deposited)} />
          <Row k="Cash collected, not yet in the bank" v={inr(m.cashLeft)} tone={m.cashLeft > 0 ? '#8A5A0B' : C.ink} />
          {m.out.map((o) => <Row key={o.acct} k={o.acct === 'GCMMF' ? 'Sent to GCMMF (next day bill)' : `Sent to ${o.acct}`} v={inr(o.amount)} />)}
          {!m.out.length && <Row k="Sent to GCMMF (next day bill)" v="Nothing entered" tone="#8A5A0B" />}
          <Row k="Still with shops · today's bills" v={inr(m.pendingToday)} tone={m.pendingToday > 0 ? '#8A5A0B' : C.ink} onPress={() => go('Dues', { tab: 'today' })} />
          <Row k="Still with shops · older dues" v={inr(m.pendingOld)} tone={m.pendingOld > 0 ? '#8A5A0B' : C.ink} onPress={() => go('Dues', { tab: 'prev' })} />
        </Section>

        <Section n="4" icon="git-compare-outline" title="Cash, bank and GCMMF: expected vs typed">
          <Check name="Cash in hand" prev={m.prev.cash ? { k: m.prev.cash.k, v: m.prev.cash.cash } : null}
            moves={[['+ cash collected', m.cash], ['− put in the bank', -m.deposited], ['− expenses paid in cash', -m.expCash]]} expect={m.expect.cash} typed={m.typed.cash} diff={m.diff.cash} />
          <Check name="Bank (all accounts)" prev={m.prev.bank ? { k: m.prev.bank.k, v: m.prev.bank.bank } : null}
            moves={[['+ cash put in', m.deposited], ['+ UPI / bank collections', m.upi + m.other], ['− sent out (GCMMF, HDFC…)', -m.sentOut], ['− expenses paid from bank', -m.expBank]]} expect={m.expect.bank} typed={m.typed.bank} diff={m.diff.bank} />
          <Check name="GCMMF balance" prev={m.prev.gcmmf ? { k: m.prev.gcmmf.k, v: m.prev.gcmmf.balance } : null}
            moves={[['+ sent to GCMMF', m.toGcmmf], ['− GCMMF bills of the day', -m.gcmmfBills]]} expect={m.expect.gcmmf} typed={m.typed.gcmmf} diff={m.diff.gcmmf} />
          <Text style={s.sub}>Expected = yesterday's typed figure + today's entries. A difference is money not accounted for: cash short, a payment or transfer not entered, an expense not entered.</Text>
          {ops && <Btn small kind="ghost" icon="create-outline" title="Type today's cash, bank, GCMMF balance" onPress={() => go('DayClose')} />}
          {ops && <Btn small kind="ghost" icon="receipt-outline" title="Add expenses (diesel, salary, rent, loading…)" onPress={() => go('Expenses')} />}
        </Section>

        <Section n="5" icon="trending-up-outline" title="Profit / loss (on the bills)" onPress={() => go('Reports', { tab: 'Profit' })}>
          <Row k="Sales (with landing price)" v={inr(p.sales)} />
          <Row k="− Landing cost (GCMMF price)" v={inr(p.cost)} />
          <Row k="= Gross margin" v={inr(p.gross)} />
          {p.returnsLoss ? <Row k="− Margin lost on returns / leaked" v={inr(p.returnsLoss)} tone={C.red} /> : null}
          {p.damageLoss ? <Row k="− Damaged at the stock point" v={inr(p.damageLoss)} tone={C.red} /> : null}
          <Row k={`= Book profit (${p.margin}% of sales)`} v={inr(p.book)} big tone={p.book < 0 ? C.red : C.green} />
          {p.uncosted > 0 && <Text style={[s.sub, { color: '#8A5A0B' }]}>{inr(p.uncosted)} of sales have no landing price, so they are not in the profit. Add the landing price in Products.</Text>}
        </Section>

        <Section n="6" icon="shield-checkmark-outline" title="Realised profit / loss">
          <Row k="Book profit" v={inr(p.book)} />
          {p.stock.map((x) => <Row key={x.reason} k={`${x.value < 0 ? '−' : '+'} ${/gcmmf/i.test(x.reason) ? x.reason : `Stock ${x.qty < 0 ? 'short' : 'extra'}: ${x.reason}`} (${Math.abs(x.qty)} pkts)`} v={inr(Math.abs(x.value))} tone={x.value < 0 ? C.red : C.green} />)}
          {!p.stock.length && <Row k="Stock mismatch" v="None" />}
          <Row k="Cash difference" v={p.cashDiff == null ? 'Not typed' : signed(p.cashDiff)} tone={tone(p.cashDiff)} />
          <Row k="Bank difference" v={p.bankDiff == null ? 'Not typed' : signed(p.bankDiff)} tone={tone(p.bankDiff)} />
          <Row k="GCMMF balance difference (credit / debit adjustments)" v={p.gcmmfDiff == null ? 'Not typed' : signed(p.gcmmfDiff)} tone={tone(p.gcmmfDiff)} />
          <Row k="− Expenses" v={inr(p.expenses)} tone={p.expenses ? C.red : C.ink} onPress={() => go('Expenses')} />
          {m.expTypes.length ? m.expTypes.map((x) => <Row key={x.type} k={`   ${x.type}`} v={inr(x.amount)} small />)
            : m.expNote ? <Row k={`   ${m.expNote}`} v="" small /> : null}
          <Row k={p.realised < 0 ? '= Realised loss' : '= Realised profit'} v={inr(p.realised)} big tone={p.realised < 0 ? C.red : C.green} />
          <Text style={s.sub}>What the day really earned: the book profit, less stock lost on the shelf (at landing price), plus / minus GCMMF van extra or short, less money that did not reach cash or bank, less expenses. A later adjustment by GCMMF shows on the day it is made.</Text>
        </Section>

        <Section n="7" icon="wallet-outline" title="The business at day end" onPress={() => go('DayClose')}>
          <Row k={`Cash in hand${T.from.cash && T.from.cash !== T.k ? ` (${dmy(T.from.cash)})` : ''}`} v={inr(T.cash)} />
          <Row k={`In bank${T.from.bank && T.from.bank !== T.k ? ` (${dmy(T.from.bank)})` : ''}`} v={inr(T.bank)} />
          <Row k={`GCMMF balance${T.from.gcmmf && T.from.gcmmf !== T.k ? ` (${dmy(T.from.gcmmf)})` : ''}`} v={inr(T.gcmmf)} />
          <Row k="Pending with shops" v={inr(T.dues)} />
          <Row k="Crates with GCMMF" v={inr(T.crates)} />
          <Row k="Stock (landing price)" v={inr(T.stock)} />
          <Row k="= Total in the business" v={inr(T.total)} big />
          <Row k="Yesterday" v={inr(P.prev.total)} />
          <Row k="Change today" v={signed(P.change)} tone={P.change < 0 ? C.red : C.green} />
          <Row k="Net profit (book − expenses)" v={signed(P.net)} />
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
      </ScrollView>
    </SafeAreaView>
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
function Check({ name, prev, moves, expect, typed, diff }: { name: string; prev: { k: string; v: number } | null; moves: [string, number][]; expect: number | null; typed: number | null; diff: number | null }) {
  return (
    <View style={{ gap: 3, paddingVertical: 6, borderTopWidth: 1, borderColor: C.line }}>
      <Text style={[s.t, { fontWeight: '800' }]}>{name}</Text>
      {prev ? <Row k={`Last typed (${dmy(prev.k)})`} v={inr(prev.v)} small /> : <Row k="Yesterday's figure" v="Not typed" small />}
      {moves.filter(([, v]) => v).map(([k, v]) => <Row key={k} k={`   ${k}`} v={inr(Math.abs(v))} small />)}
      <Row k="Expected now" v={expect == null ? '—' : inr(expect)} />
      <Row k="Typed today" v={typed == null ? 'Not typed' : inr(typed)} tone={typed == null ? '#8A5A0B' : C.ink} />
      <Row k={diff == null ? 'Difference' : diff < 0 ? 'Short' : diff > 0 ? 'More' : 'Matches'} v={diff == null ? '—' : diff ? inr(Math.abs(diff)) : '✓'} tone={tone(diff)} />
    </View>
  );
}
