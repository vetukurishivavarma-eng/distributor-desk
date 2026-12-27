import React, { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import * as db from '../db';
import { C, s, Btn, useData } from '../ui';
import { packTag } from '../logic';
import DateBar from './DateBar';

const say = (n: number | null) => (n == null ? 'not yet' : n > 0 ? `${n} short` : n < 0 ? `${-n} more` : 'OK ✓');
const tone = (n: number | null) => (n == null ? C.sub : n > 0 ? C.red : n < 0 ? '#8A5A0B' : C.green);

/** Who is short (27-Dec-2026): GCMMF -> godown rider -> stock point -> riders, each hand-over checked per product. Look only. */
export default function ShortTrail() {
  const [d] = useData(() => db.shortTrail(db.workDay()));
  const [all, setAll] = useState(false);
  const rows = all ? d.rows : d.rows.filter((r) => r.off);
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad}>
      <DateBar />
      <View style={[s.card, { gap: 6 }]}>
        <Text style={s.h2}>Who is short</Text>
        <View style={s.row}><Text style={[s.t, { flex: 1 }]}>GCMMF against its bill</Text>
          <Text style={[s.t, { fontWeight: '700' }]}>{d.gcmmf.extra || d.gcmmf.short ? [d.gcmmf.extra ? `${d.gcmmf.extra} extra` : '', d.gcmmf.short ? `${d.gcmmf.short} short` : ''].filter(Boolean).join(' · ') : d.gcmmf.typed ? 'as billed' : 'not typed yet'}</Text></View>
        {d.people.map((p) => (
          <View key={p.who} style={s.row}><Text style={[s.t, { flex: 1 }]}>{p.who}</Text>
            <Text style={[s.t, { fontWeight: '700', color: p.short ? C.red : p.more ? '#8A5A0B' : p.waiting ? C.sub : C.green }]}>
              {[p.short ? `${p.short} short` : '', p.more ? `${p.more} more` : ''].filter(Boolean).join(' · ') || (p.waiting ? 'not counted yet' : 'OK ✓')}</Text></View>))}
        <Text style={s.sub}>"More" usually means a load, bill or count was typed wrong.</Text>
      </View>
      {!rows.length && <Text style={s.sub}>{d.rows.length ? 'No shortage found so far.' : 'Nothing to check for this day.'}</Text>}
      {rows.map((r) => (
        <View key={r.id} style={[s.card, { gap: 6 }]}>
          <Text style={[s.t, { fontWeight: '800' }]}>{r.name} <Text style={s.sub}>{packTag(r)}</Text></Text>
          {r.bill > 0 && <Text style={s.sub}>GCMMF bill {r.bill}{r.sent ? (r.sent > 0 ? ` + ${r.sent} extra` : ` − ${-r.sent} short`) : ''}</Text>}
          {r.steps.map((x) => (
            <View key={x.kind + x.who} style={s.row}>
              <View style={{ flex: 1 }}><Text style={s.t}>{x.who}</Text><Text style={s.sub}>{x.text}</Text></View>
              <Text style={[s.t, { fontWeight: '800', color: tone(x.short) }]}>{say(x.short)}</Text>
            </View>))}
        </View>))}
      {d.rows.length > 0 && <Btn small kind="ghost" title={all ? 'Show only shortages' : `Show all ${d.rows.length} products`} onPress={() => setAll(!all)} />}
    </ScrollView>
  );
}
