import React, { useState } from 'react';
import { ScrollView, Text, View, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, useData } from '../ui';
import { DAY, dayStart } from '../logic';
import { fmtDate } from '../files';
import { Chip } from './Retailers';

const TABS = ['Stock'] as const;
type Tab = (typeof TABS)[number];

export default function Reports({ route }: any) {
  const [tab, setTab] = useState<Tab>(route.params?.tab ?? TABS[0]);
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <View style={{ paddingHorizontal: 16, paddingTop: 8 }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {TABS.map((t) => <Chip key={t} on={tab === t} text={t} onPress={() => setTab(t)} />)}
        </ScrollView>
      </View>
      {tab === 'Stock' && <Stock />}
    </SafeAreaView>
  );
}

/** ‹ 13 Nov 2026 › : steps a day at a time, never past today. */
export function DayPicker({ day, setDay }: { day: number; setDay: (d: number) => void }) {
  const today = dayStart(Date.now());
  // dayStart again after +/-DAY keeps midnight right across any DST shift
  return (
    <View style={[s.card, s.row, { justifyContent: 'space-between', paddingVertical: 8 }]}>
      <Pressable onPress={() => setDay(dayStart(day - DAY / 2))} hitSlop={10} accessibilityLabel="Previous day"><Ionicons name="chevron-back" size={24} color={C.blue} /></Pressable>
      <Text style={s.h2}>{day === today ? 'Today' : fmtDate(day)}</Text>
      <Pressable onPress={() => day < today && setDay(dayStart(day + DAY * 1.5))} hitSlop={10} accessibilityLabel="Next day"><Ionicons name="chevron-forward" size={24} color={day < today ? C.blue : C.line} /></Pressable>
    </View>
  );
}

function Stock() {
  const [day, setDay] = useState(dayStart(Date.now()));
  const [low, setLow] = useState(false);
  const [rows] = useData(() => db.stockReport(day), [day]);
  const list = rows.filter((r) => !low || r.closing <= r.p.low_at);
  const nLow = rows.filter((r) => r.closing <= r.p.low_at).length;
  return (
    <ScrollView contentContainerStyle={s.pad}>
      <DayPicker day={day} setDay={setDay} />
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <Text style={s.sub}>Opening + in - out - damaged = closing</Text>
        <Chip on={low} text={`Low (${nLow})`} onPress={() => setLow(!low)} />
      </View>
      {list.length === 0 && <Text style={s.sub}>No products.</Text>}
      {list.map((r) => {
        const isLow = r.closing <= r.p.low_at;
        const inn = r.recv + r.adj + r.ret;
        return (
          <View key={r.p.id} style={[s.card, { paddingVertical: 10, gap: 4, borderColor: isLow ? '#F0C9B8' : C.line }]}>
            <View style={s.row}>
              <Text style={[s.t, { flex: 1 }]} numberOfLines={1}>{r.p.name} <Text style={s.sub}>{r.p.unit}</Text></Text>
              <Text style={[s.t, s.num, { fontWeight: '800', color: isLow ? C.red : C.ink }]}>{r.closing}</Text>
            </View>
            <Text style={[s.sub, s.num]}>
              Open {r.opening} · In {inn}{r.adj ? ` (adj ${r.adj})` : ''}{r.ret ? ` (ret ${r.ret})` : ''} · Out {r.out}{r.dmg ? ` · Damaged ${r.dmg}` : ''}
              {isLow ? ` · low (≤ ${r.p.low_at})` : ''}
            </Text>
          </View>
        );
      })}
    </ScrollView>
  );
}
