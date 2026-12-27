import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import * as db from '../db';
import { C, s, Btn, useData } from '../ui';
import { inr } from '../logic';
import DateBar from './DateBar';

/**
 * 1.45.0 (client 18-Dec-2026: "If I press realised profit tile it should give how I got that profit in a simple manner"): the day's
 * realised profit as a short ladder in plain words (1.46.7: book profit on the stock landed → not sold yet → shop rates; 1.46.9: → not
 * collected yet = profit on the money collected) → stock
 * differences (by reason) → money differences → expenses → realised. Then the products the margin came from. Figures from dayTally.
 */
const sign = (v: number) => (v < 0 ? `−${inr(-v)}` : `+${inr(v)}`);

export default function ProfitHow({ navigation }: any) {
  const [d] = useData(() => {
    const day = db.workDay(), t = db.dayTally(day, true);
    return { day, pl: t.pl, exp: t.money.expTypes, top: db.profit(day, day + 864e5).products };
  });
  const pl = d.pl, moneyOk = pl.cashDiff != null || pl.bankDiff != null || pl.gcmmfDiff != null;
  let step = 0; const nx = () => ++step; // steps numbered in the order shown
  const good = d.top.filter((p) => p.profit > 0).slice(0, 5), bad = d.top.filter((p) => p.profit < 0).slice(-3).reverse();
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad}>
      <DateBar />
      <View style={[s.card, { gap: 4, alignItems: 'center' }]}>
        <Text style={s.label}>Realised profit</Text>
        <Text style={[s.h1, s.num, { fontSize: 30, color: pl.realised < 0 ? C.red : C.green }]}>{inr(pl.realised)}</Text>
        <Text style={[s.sub, { textAlign: 'center' }]}>Profit on paid bills, including advances applied this day, adjusted for stock differences, money differences{pl.urgent ? ', extra paid for urgent stock' : ''} and expenses.</Text>
      </View>

      <View style={[s.card, { gap: 2 }]}>
        <Step n={nx()} text="Stock landed" sub="scanned purchase bills at the price you sell at" v={inr(pl.landed.sales)} />
        <Step n={nx()} text="That stock cost you" sub="at the GCMMF landing price" v={`−${inr(pl.landed.cost)}`} />
        <Total text="Expected profit" v={pl.book} />
        <Step n={nx()} text={pl.unsoldQty >= 0 ? 'Not sold yet' : 'Earlier stock sold'} sub={pl.unsoldQty >= 0 ? `${pl.unsoldQty} pkts landed but not billed: their margin comes when they are sold` : `${-pl.unsoldQty} pkts more billed than landed: margin of stock landed before`} v={sign(pl.unsold)} tone={pl.unsold < 0 ? C.red : undefined} />
        {pl.unsoldItems.filter((i) => Math.abs(i.value) >= 1).slice(0, 5).map((i) => <Small key={i.name + i.unit} text={`${i.name}: ${i.inn} in, ${i.out} billed`} v={sign(-i.value)} />)}
        <Step n={nx()} text="Shop rates and returns" sub={`shops' own rates, returns${pl.damageLoss > 0 ? ', damage' : ''} vs the list price`} v={sign(pl.rates)} tone={pl.rates < 0 ? C.red : undefined} />
        <Total text="Profit on the bills" v={pl.sold} />
        <Step n={nx()} text={pl.uncollected <= 0 ? 'Not collected yet' : 'Collected from earlier bills'} sub={`Collected this day ${inr(pl.collectedPaid)}. Profit on paid bills ${inr(pl.collected)}. Payments clear the oldest bills in their own business first. Advances count when billed.`} v={sign(pl.uncollected)} tone={pl.uncollected < 0 ? C.red : undefined} />
        {pl.collectedShops.filter((x) => Math.abs(x.profit) >= 1).slice(0, 5).map((x) => <Small key={x.id} text={`${x.name}: paid this day ${inr(x.paid)}`} v={sign(x.profit)} />)}
        <Total text="Profit on money collected" v={pl.collected} />
        <Step n={nx()} text="Stock differences" sub={pl.stock.length ? 'packets counted more (+) or less (−) than the app, at landing price' : 'shelf counts matched the app'} v={sign(pl.stockLoss)} tone={pl.stockLoss < 0 ? C.red : undefined} />
        {pl.stock.map((x) => <Small key={x.reason} text={`${x.reason}: ${x.qty > 0 ? '+' : ''}${x.qty} pkts`} v={sign(x.value)} />)}
        {pl.stockWait.qty > 0 && <Small text={`Waits for night count: +${pl.stockWait.qty} pkts`} v={sign(pl.stockWait.value)} />}
        <Step n={nx()} text="Money differences" sub={moneyOk ? 'cash, bank and GCMMF typed vs what the entries say' : 'not checked: cash, bank and GCMMF must be typed at Close the day, this day and the day before'} v={sign(pl.moneyDiff)} tone={pl.moneyDiff < 0 ? C.red : undefined} />
        {pl.cashDiff != null && Math.abs(pl.cashDiff) >= 0.01 && <Small text="Cash" v={sign(pl.cashDiff)} />}
        {pl.bankDiff != null && Math.abs(pl.bankDiff) >= 0.01 && <Small text="Bank" v={sign(pl.bankDiff)} />}
        {pl.gcmmfDiff != null && Math.abs(pl.gcmmfDiff) >= 0.01 && <Small text="GCMMF" v={sign(pl.gcmmfDiff)} />}
        {!!pl.urgent && <Step n={nx()} text={pl.urgent > 0 ? 'Extra paid for urgent stock' : 'Saved on urgent stock'} sub="bought from another distributor, compared with the GCMMF price" v={sign(-pl.urgent)} tone={pl.urgent > 0 ? C.red : undefined} />}
        {pl.urgentItems.map((x) => <Small key={x.name} text={`${x.name}: ${x.qty} pkts`} v={sign(-x.value)} />)}
        <Step n={nx()} text="Expenses" sub={d.exp.length ? 'diesel, salary, rent, loading…' : 'none entered for this day'} v={`−${inr(pl.expenses)}`} />
        {d.exp.map((x) => <Small key={x.type} text={x.type} v={`−${inr(x.amount)}`} />)}
        <Total text="Realised profit" v={pl.realised} big />
      </View>
      {pl.landed.uncosted > 0 && <Text style={[s.sub, { color: '#8A5A0B' }]}>{inr(pl.landed.uncosted)} of stock landed is left out: those products have no landing price yet (Products).</Text>}
      {pl.uncosted > 0 && <Text style={[s.sub, { color: '#8A5A0B' }]}>{inr(pl.uncosted)} of sales are left out: those products have no landing price yet (Products).</Text>}

      {good.length > 0 && <View style={[s.card, { gap: 4 }]}>
        <Text style={s.h2}>Where the margin came from</Text>
        {good.map((p) => <Small key={p.key} text={`${p.name} · ${p.qty} pkts`} v={inr(p.profit)} />)}
        {bad.map((p) => <Small key={p.key} text={`${p.name} · ${p.qty} pkts (loss)`} v={inr(p.profit)} tone={C.red} />)}
      </View>}
      <Btn kind="ghost" icon="calculator-outline" title="Full day tally (week, month) ›" onPress={() => navigation.navigate('DayTally')} />
    </ScrollView>
  );
}

function Step({ n, text, sub, v, tone }: { n: number; text: string; sub: string; v: string; tone?: string }) {
  return (
    <View style={[s.row, { alignItems: 'flex-start', paddingTop: 8 }]}>
      <Text style={[s.t, { width: 22, fontWeight: '800', color: C.blue }]}>{n}</Text>
      <View style={{ flex: 1 }}><Text style={[s.t, { fontWeight: '700' }]}>{text}</Text><Text style={[s.sub, { fontSize: 12 }]}>{sub}</Text></View>
      <Text style={[s.t, s.num, { fontWeight: '700', color: tone ?? C.ink }]}>{v}</Text>
    </View>
  );
}
function Small({ text, v, tone }: { text: string; v: string; tone?: string }) {
  return (
    <View style={[s.row, { paddingLeft: 22 }]}>
      <Text style={[s.sub, { flex: 1 }]} numberOfLines={2}>{text}</Text>
      <Text style={[s.sub, s.num, { color: tone ?? C.sub }]}>{v}</Text>
    </View>
  );
}
function Total({ text, v, big }: { text: string; v: number; big?: boolean }) {
  return (
    <View style={[s.row, { borderTopWidth: 1, borderColor: C.line, paddingTop: 6, marginTop: 6 }]}>
      <Text style={[s.t, { flex: 1, fontWeight: '800', fontSize: big ? 17 : 15 }]}>= {text}</Text>
      <Text style={[s.t, s.num, { fontWeight: '800', fontSize: big ? 17 : 15, color: v < 0 ? C.red : big ? C.green : C.ink }]}>{inr(v)}</Text>
    </View>
  );
}
