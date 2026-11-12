import React, { useState } from 'react';
import { ScrollView, Text, View, Pressable, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, useData } from '../ui';
import { DAY, dayStart, inr, AGE_BUCKETS, reminderText } from '../logic';
import { fmtDate, openWhatsApp } from '../files';
import { Chip } from './Retailers';

const TABS = ['Dues ageing', 'Stock', 'Crates'] as const;
type Tab = (typeof TABS)[number];

export default function Reports({ route, navigation }: any) {
  const [tab, setTab] = useState<Tab>(route.params?.tab ?? TABS[0]);
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <View style={{ paddingHorizontal: 16, paddingTop: 8 }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {TABS.map((t) => <Chip key={t} on={tab === t} text={t} onPress={() => setTab(t)} />)}
        </ScrollView>
      </View>
      {tab === 'Dues ageing' && <Ageing nav={navigation} />}
      {tab === 'Stock' && <Stock />}
      {tab === 'Crates' && <Crates nav={navigation} />}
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

function Crates({ nav }: { nav: any }) {
  const [rs] = useData(() => db.retailers().filter((r) => r.crates !== 0).sort((a, b) => b.crates - a.crates));
  const [t] = useData(() => db.cratesBetween(dayStart(Date.now()), Date.now() + DAY));
  const total = rs.reduce((a, r) => a + r.crates, 0);
  return (
    <ScrollView contentContainerStyle={s.pad}>
      <View style={[s.card, { gap: 4 }]}>
        <Text style={s.label}>Crates out with shops</Text>
        <Text style={[s.h1, s.num]}>{total}</Text>
        <Text style={s.sub}>Today: {t.given} given, {t.taken} taken back</Text>
      </View>
      {rs.length === 0 && <Text style={s.sub}>No crates out. Record crates on an order or from a retailer's page.</Text>}
      {rs.map((r) => (
        <Pressable key={r.id} onPress={() => nav.navigate('Retailer', { id: r.id })} style={[s.card, s.row, { paddingVertical: 10 }]}>
          <View style={{ flex: 1 }}><Text style={s.t} numberOfLines={1}>{r.name}</Text>{r.area ? <Text style={s.sub}>{r.area}</Text> : null}</View>
          <Text style={[s.t, s.num, { fontWeight: '800', color: r.crates > 0 ? '#8A5A0B' : C.green }]}>{r.crates}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const AGE_TONE = [C.green, '#8A5A0B', C.red, C.red];

function Ageing({ nav }: { nav: any }) {
  const [rows] = useData(() => db.ageing());
  const tot = [0, 1, 2, 3].map((i) => rows.reduce((a, x) => a + x.b[i], 0));
  const remind = async (r: db.RetailerRow) => {
    if (!r.phone) return Alert.alert('No WhatsApp number', `Add a mobile number for ${r.name} first.`);
    const biz = db.getBiz(), last = db.lastPaymentOf(r.id);
    try { await openWhatsApp(r.phone, reminderText(r.name, biz.name, r.due, last ? { amount: last.amount, date: fmtDate(last.created_at) } : undefined, biz.upi)); }
    catch (e: any) { Alert.alert('WhatsApp', e.message); }
  };
  return (
    <ScrollView contentContainerStyle={s.pad}>
      <View style={[s.row, { gap: 6 }]}>
        {AGE_BUCKETS.map((b, i) => (
          <View key={b} style={[s.card, { flex: 1, padding: 9, gap: 2 }]}>
            <Text style={[s.label, { fontSize: 10 }]}>{b}</Text>
            <Text style={[{ fontSize: 14, fontWeight: '800', color: AGE_TONE[i] }, s.num]} numberOfLines={1} adjustsFontSizeToFit>{inr(tot[i])}</Text>
          </View>
        ))}
      </View>
      <Text style={s.sub}>Riskiest first. Payments clear the oldest bills first; unpaid opening balance counts as 30+.</Text>
      {rows.length === 0 && <Text style={s.sub}>No dues. Nothing to chase.</Text>}
      {rows.map(({ r, b }) => (
        <Pressable key={r.id} onPress={() => nav.navigate('Retailer', { id: r.id })} style={[s.card, s.row, { paddingVertical: 10 }]}>
          <View style={{ flex: 1, gap: 3 }}>
            <View style={s.row}>
              <Text style={[s.t, { flex: 1 }]} numberOfLines={1}>{r.name}</Text>
              <Text style={[s.t, s.num, { fontWeight: '800', color: C.red }]}>{inr(r.due)}</Text>
            </View>
            <Text style={[s.sub, s.num]} numberOfLines={1}>
              {b.map((v, i) => v ? <Text key={i} style={{ color: AGE_TONE[i] }}>{AGE_BUCKETS[i].replace(' days', '')}d {inr(v)}   </Text> : null)}
            </Text>
          </View>
          <Pressable onPress={() => remind(r)} hitSlop={8} accessibilityLabel={'WhatsApp reminder to ' + r.name}
            style={{ padding: 9, borderRadius: 10, backgroundColor: '#1E8E4E' }}><Ionicons name="logo-whatsapp" size={20} color="#fff" /></Pressable>
        </Pressable>
      ))}
    </ScrollView>
  );
}
