import React, { useState } from 'react';
import { FlatList, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, useData } from '../ui';
import { dayText, inr } from '../logic';
import { Chip } from './Retailers';

const neg = (v: number) => `${v < 0 ? '−' : ''}${inr(Math.abs(v))}`;
/** Look only: the money entries from before the start date (db.oldMoney). They no longer count in the three tiles. */
export default function OldMoney() {
  const [who, setWho] = useState(''), [d] = useData(() => (db.isOps() ? { m: db.oldMoney(db.workDay(), who), names: [...db.BANKS, 'GCMMF', ...db.bankPeople()] } : null), [who]);
  const m = d?.m;
  if (!m) return <SafeAreaView style={s.screen}><Text style={[s.t, s.pad]}>No start date is set, so every entry still counts.</Text></SafeAreaView>;
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <FlatList data={m.rows} keyExtractor={(_, i) => String(i)} contentContainerStyle={{ padding: 16, gap: 8 }}
        ListHeaderComponent={<View style={{ gap: 10 }}>
          <Text style={s.t}>Everything entered before {m.start.split('-').reverse().join('-')}. Only to look at: it is not counted in the three tiles.</Text>
          {m.people.length > 0 && <View style={[s.card, { gap: 4 }]}>
            <View style={s.row}><Text style={[s.label, { flex: 1 }]}>Night of {dayText(m.eve).slice(0, 5)}</Text><Text style={[s.label, { width: 92, textAlign: 'right' }]}>By entries</Text><Text style={[s.label, { width: 92, textAlign: 'right' }]}>Typed</Text></View>
            {m.people.map((p) => <View key={p.name} style={s.row}><Text style={[s.t, { flex: 1 }]}>{p.name}</Text>
              <Text style={[s.t, s.num, { width: 92, textAlign: 'right', color: p.amount < 0 ? C.red : C.ink }]}>{neg(p.amount)}</Text><Text style={[s.t, s.num, { width: 92, textAlign: 'right', fontWeight: '800' }]}>{neg(p.typed)}</Text></View>)}
          </View>}
          <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}><Chip on={!who} text="All" onPress={() => setWho('')} />{d!.names.map((n) => <Chip key={n} on={who === n} text={n} onPress={() => setWho(n)} />)}</View>
          <Text style={s.label}>{m.rows.length} entr{m.rows.length === 1 ? 'y' : 'ies'}, newest first</Text>
        </View>}
        ListEmptyComponent={<Text style={s.sub}>No older entry.</Text>}
        renderItem={({ item: x }) => <View style={[s.card, s.row, { gap: 8, paddingVertical: 10 }]}>
          <Text style={[s.sub, s.num, { width: 54 }]}>{dayText(x.at).slice(0, 5)}</Text>
          <View style={{ flex: 1 }}><Text style={[s.t, { fontSize: 15 }]}>{x.text}</Text>{x.note ? <Text style={[s.sub, { fontSize: 12 }]}>{x.note}</Text> : null}</View>
          <Text style={[s.t, s.num, { fontWeight: '800' }]}>{inr(x.amount)}</Text></View>} />
    </SafeAreaView>
  );
}
