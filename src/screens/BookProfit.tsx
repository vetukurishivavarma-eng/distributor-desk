import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import * as db from '../db';
import { C, s, Btn, useData } from '../ui';
import { inr } from '../logic';
import DateBar from './DateBar';

/**
 * 1.46.8 (client 20-Dec-2026: "When tapped book profit today it is showing something different, show exactly how we have arrived"):
 * the Dashboard's "Book profit today" tile, worked out line by line: the bills scanned into stock this day, then every product landed:
 * packets × (selling price − GCMMF landing price) = its profit; the total is the tile. From db.landedBook (the same figure as dayTally).
 */
export default function BookProfit({ navigation }: any) {
  const [d] = useData(() => { const day = db.workDay(); return { day, lb: db.landedBook(day, day + 864e5) }; });
  const lb = d.lb, billTotal = lb.bills.reduce((a, b) => a + b.total, 0);
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad}>
      <DateBar />
      <View style={[s.card, { gap: 4, alignItems: 'center' }]}>
        <Text style={s.label}>Expected profit</Text>
        <Text style={[s.h1, s.num, { fontSize: 30, color: lb.book < 0 ? C.red : C.green }]}>{inr(lb.book)}</Text>
        <Text style={[s.sub, { textAlign: 'center' }]}>Booked as soon as the stock is scanned in: every packet landed × (selling price − landing price). What is not sold yet comes off in the realised profit.</Text>
      </View>

      <View style={[s.card, { gap: 2 }]}>
        <Text style={s.h2}>1. Stock scanned in</Text>
        {lb.bills.length ? lb.bills.map((b) => <R key={b.bill_no} k={`Bill ${b.bill_no} · ${b.supplier || 'GCMMF'}`} sub={`${b.units} pkts`} v={inr(b.total)} />)
          : <Text style={s.sub}>No bill scanned on this day.</Text>}
        {lb.bills.length > 1 && <R k="Bills total" v={inr(billTotal)} bold />}
        <Text style={[s.sub, { marginTop: 4 }]}>{lb.packets} packets came into stock on this day{lb.bills.length ? '' : ' (added in Products)'}.</Text>
      </View>

      <View style={[s.card, { gap: 2 }]}>
        <Text style={s.h2}>2. Those packets at selling price and at landing price</Text>
        <R k="At selling price (price list)" v={inr(lb.sales)} />
        <R k="− At landing price (GCMMF)" v={`−${inr(lb.cost)}`} />
        <R k="= Expected profit" v={inr(lb.book)} bold tone={lb.book < 0 ? C.red : C.green} />
        {lb.bills.length > 0 && Math.abs(billTotal - lb.cost) >= 1 && <Text style={s.sub}>The bills say {inr(billTotal)}; the packets at the landing price in Products come to {inr(lb.cost)} (rounding, or a landing price that differs from the bill).</Text>}
        {lb.uncosted > 0 && <Text style={[s.sub, { color: '#8A5A0B' }]}>{inr(lb.uncosted)} of stock has no landing price, so it is not in the profit. Add the landing price in Products.</Text>}
      </View>

      <View style={[s.card, { gap: 2 }]}>
        <Text style={s.h2}>3. Product by product</Text>
        <Text style={s.sub}>packets × (selling price − landing price) = profit</Text>
        {lb.lines.map((l) => (
          <View key={l.name + l.unit} style={[s.row, { paddingVertical: 4, borderTopWidth: 1, borderColor: C.line }]}>
            <View style={{ flex: 1 }}>
              <Text style={[s.t, { fontSize: 14 }]} numberOfLines={2}>{l.name}</Text>
              <Text style={[s.sub, { fontSize: 12 }]}>{l.cost > 0 ? `${l.qty} × (₹${l.price} − ₹${l.cost}) = ${l.qty} × ₹${l.margin}` : `${l.qty} pkts · no landing price`}</Text>
            </View>
            <Text style={[s.t, s.num, { fontWeight: '700', color: l.profit < 0 ? C.red : C.ink }]}>{inr(l.profit)}</Text>
          </View>
        ))}
        <R k="Total = Expected profit" v={inr(lb.book)} bold tone={lb.book < 0 ? C.red : C.green} />
      </View>
      <Btn kind="ghost" icon="shield-checkmark-outline" title="From expected profit to realised profit ›" onPress={() => navigation.navigate('ProfitHow')} />
      <Btn kind="ghost" icon="calculator-outline" title="Full day tally (week, month) ›" onPress={() => navigation.navigate('DayTally')} />
    </ScrollView>
  );
}

function R({ k, sub, v, bold, tone }: { k: string; sub?: string; v: string; bold?: boolean; tone?: string }) {
  return (
    <View style={[s.row, { paddingTop: 4 }, bold ? { borderTopWidth: 1, borderColor: C.line, marginTop: 4 } : null]}>
      <View style={{ flex: 1 }}><Text style={[s.t, { fontWeight: bold ? '800' : '400', fontSize: 14 }]}>{k}</Text>{sub ? <Text style={[s.sub, { fontSize: 12 }]}>{sub}</Text> : null}</View>
      <Text style={[s.t, s.num, { fontWeight: bold ? '800' : '600', color: tone ?? C.ink }]}>{v}</Text>
    </View>
  );
}
