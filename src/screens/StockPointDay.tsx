import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, useData } from '../ui';
import { inr } from '../logic';
import DateBar from './DateBar';
import { Section, Row } from './DayClose';

const time = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

/** The Uttamam stock point's own day: its stock (in, to vans, back, sold here, closing) and its retail sales. Stock login, ops and admin. */
export default function StockPointDay({ navigation }: any) {
  const [d] = useData(() => { const day = db.workDay(); return { day, x: db.stockPointStatement(day), held: db.leakedList(day), back: db.gcmmfBack(day, day + 86400e3) }; });
  const held = Math.round(d.held.reduce((a, x) => a + x.held, 0) * 1000) / 1000;
  const x = d.x, g = x.g;
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        <DateBar />
        <Section icon="cube-outline" title="Stock at the Uttamam stock point (packets)">
          <Row k="Opening (last night's closing)" v={`${g.opening}`} />
          <Row k="+ GCMMF bill received" v={`${g.received}`} tone={C.green} />
          {g.morning ? <Row k={g.morning < 0 ? '− Morning check: short' : '+ Morning check: extra'} v={`${Math.abs(g.morning)}`} tone={g.morning < 0 ? C.red : C.green} /> : null}
          {d.back ? <Row k="+ Good packets from GCMMF (leaked replaced)" v={`${d.back}`} tone={C.green} /> : null}
          {Math.abs(g.adjusted - d.back) > 1e-9 ? <Row k={g.adjusted - d.back < 0 ? '− Corrections (admin)' : '+ Corrections (admin)'} v={`${Math.round(Math.abs(g.adjusted - d.back) * 1000) / 1000}`} /> : null}
          <Row k="− Given to vans (shop bills)" v={`${x.toVans}`} tone={C.red} />
          <Row k="+ Back from vans / returns (good)" v={`${g.back}`} tone={C.green} />
          <Row k="− Sold here (retail)" v={`${x.retailQty}`} tone={C.red} />
          {g.damaged ? <Row k="− Damaged" v={`${g.damaged}`} tone={C.red} /> : null}
          {g.counted ? <Row k={g.counted < 0 ? '− Closing count: short' : '+ Closing count: extra'} v={`${Math.abs(g.counted)}`} tone={g.counted < 0 ? C.red : C.green} /> : null}
          <Row k="= Closing stock" v={`${g.closing}`} big />
          {g.leaked ? <Row k="Leaked packets brought back today" v={`${g.leaked}`} tone={C.red} /> : null}
          {g.leakedItems.map((x) => <Row key={x.name + x.unit} k={`   ${x.name} ${x.unit} · leaked`} v={`${x.qty}`} tone={C.red} />)}
          <Row k="+ Leaked packets held (kept apart, not for sale)" v={`${held}`} tone={held ? C.red : C.ink} />
          <Row k="= Physical stock (good + leaked held)" v={`${Math.round((g.closing + held) * 1000) / 1000}`} big />
          {held > 0 && <Btn small kind="ghost" icon="water-outline" title={`Leaked packets held (${held}): sent to GCMMF / destroyed ›`} onPress={() => navigation.navigate('LeakedStock')} />}
          <Text style={s.sub}>A morning check or closing count is the stock of good packets: the shelf count is taken as correct. Leaked packets stay in the physical stock until sent to GCMMF or destroyed; good packets GCMMF gives back go into the good stock that day.</Text>
        </Section>
        <RetailSales x={x} navigation={navigation} />
      </ScrollView>
    </SafeAreaView>
  );
}

/** Retail sales made at the Uttamam stock point on the working date (also on the Uttamam stock point login's Home). */
export function RetailSales({ x, navigation }: { x: ReturnType<typeof db.stockPointStatement>; navigation: any }) {
  return (
    <Section icon="storefront-outline" title="Retail sales here">
      <Row k={`${x.retail.length} sale${x.retail.length === 1 ? '' : 's'}`} v={inr(x.sales)} big />
      <Row k="Cash received" v={inr(x.cash)} tone={C.green} />
      <Row k="UPI received" v={inr(x.upi)} tone={C.green} />
      <Row k="On credit (shop dues)" v={inr(x.credit)} tone={x.credit ? '#8A5A0B' : undefined} />
      {x.retail.map((r) => (
        <View key={r.id} style={[s.row, { borderTopWidth: 1, borderColor: C.line, paddingTop: 6 }]}>
          <View style={{ flex: 1 }}>
            <Text style={s.t}>{r.shop}</Text>
            <Text style={s.sub}>{time(r.at)} · {r.qty} packets{r.by_name ? ` · ${r.by_name}` : ''}</Text>
          </View>
          <Text style={[s.t, s.num, { fontWeight: '700' }]}>{inr(r.total)}</Text>
        </View>
      ))}
      {db.canStock() && db.isWorkToday() && <Btn icon="add-circle" kind="butter" title="New sale at Uttamam stock point" onPress={() => navigation.navigate('StockSale')} />}
    </Section>
  );
}
