import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import * as cloud from '../cloud';
import { C, s, useData, Pill } from '../ui';
import { dayStart } from '../logic';
import MapBox from '../map/MapBox';
import { MapData, MapPin, MapRider } from '../map/html';

const COLORS = ['#1F4E79', '#7B3FA0', '#C0392B', '#16808A', '#8A5A0B', '#2E7350'];
const STALE = 10 * 60_000; // no point for 10 min while on duty: shown red
const REFRESH = 15_000;
const ago = (t: number) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ${m % 60} min ago`; };

/**
 * Live map inside the app (no Google Maps hand-off): every delivery login's position now, the road they took today, and the
 * shops already marked delivered (green dots). Refreshes every 15 s while open. With `spot` it just shows one place
 * (e.g. where an order was delivered).
 */
export default function LiveMap({ route }: any) {
  const spot: MapPin | undefined = route.params?.spot;
  const [trails, setTrails] = useState<cloud.RiderTrail[]>([]);
  const [err, setErr] = useState('');
  const [at, setAt] = useState(0);
  const [focus, setFocus] = useState<number | null>(route.params?.focus ?? null);
  const [fit, setFit] = useState(0);
  const day = dayStart(Date.now());

  useFocusEffect(useCallback(() => {
    if (spot) return;
    let live = true;
    const load = () => cloud.riderTrails(day).then((t) => { if (live) { setTrails(t); setErr(''); setAt(Date.now()); } })
      .catch((e) => live && setErr(e.message ?? 'No connection'));
    load();
    const t = setInterval(load, REFRESH);
    return () => { live = false; clearInterval(t); };
  }, [spot, day]));

  // who still has shops to visit today (a rider with none left is not "late", just done)
  const [d] = useData(() => {
    if (spot) return { shops: [] as MapPin[], open: new Set<number>() };
    const os = db.dispatchOrders(day);
    const shops = os.flatMap((o) => { const dl = db.deliveryOf(o.id); return dl?.lat != null && dl.lng != null ? [{ lat: dl.lat, lng: dl.lng, label: `${o.shop} · delivered` }] : []; });
    return { shops, open: new Set(os.filter((o) => !o.delivered_at && o.assigned_to > 0).map((o) => o.assigned_to)) };
  }, [spot, day]);

  const riders: MapRider[] = useMemo(() => trails.filter((t) => t.points.length).map((t, i) => {
    const last = t.points[t.points.length - 1];
    return { id: t.user_id, name: t.name, at: last[0], lat: last[1], lng: last[2], acc: last[3], color: COLORS[i % COLORS.length],
      // drop very rough fixes from the line (cell-tower guesses jump about)
      trail: t.points.filter((p) => p[3] == null || p[3] <= 100).map((p) => [p[1], p[2]] as [number, number]),
      stale: d.open.has(t.user_id) && Date.now() - last[0] > STALE };
  }), [trails, d.open]);

  const data: MapData = spot ? { riders: [], shops: [], spot } : { riders, shops: d.shops, focus, fit };

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <View style={{ flex: 1 }}><MapBox data={data} /></View>
      {spot ? (
        <View style={[s.pad, { backgroundColor: C.card, borderTopWidth: 1, borderColor: C.line }]}><Text style={s.t}>{spot.label}</Text></View>
      ) : (
        <ScrollView style={{ maxHeight: 230, backgroundColor: C.card, borderTopWidth: 1, borderColor: C.line }} contentContainerStyle={{ padding: 12, gap: 6 }}>
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            <Text style={s.sub}>{err ? `Not updated: ${err}` : at ? `Updated ${ago(at)} · every 15 s` : 'Loading…'}</Text>
            <Pressable onPress={() => { setFocus(null); setFit((n) => n + 1); }} hitSlop={8}><Text style={{ color: C.blue, fontWeight: '700' }}>Show all</Text></Pressable>
          </View>
          {!riders.length && !err && at > 0 && <Text style={s.sub}>No delivery login has shared location today. It starts by itself when a rider has orders to deliver and has allowed location.</Text>}
          {riders.map((r) => (
            <Pressable key={r.id} onPress={() => setFocus(r.id)} style={[s.row, { paddingVertical: 6, borderTopWidth: 1, borderColor: C.line }]} accessibilityRole="button" accessibilityLabel={`Show ${r.name} on the map`}>
              <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: r.stale ? C.red : r.color }} />
              <View style={{ flex: 1 }}>
                <Text style={[s.t, { fontWeight: '700' }]}>{r.name}</Text>
                <Text style={[s.sub, r.stale && { color: C.red }]}>Last seen {ago(r.at)}{r.acc ? ` · within ${Math.round(r.acc)} m` : ''}</Text>
              </View>
              {d.open.has(r.id) ? <Pill tone={r.stale ? 'red' : 'blue'} text={r.stale ? 'No signal' : 'On duty'} /> : <Pill tone="green" text="Done" />}
              <Ionicons name="locate-outline" size={20} color={focus === r.id ? C.blue : C.sub} />
            </Pressable>
          ))}
          {d.shops.length > 0 && <Text style={s.sub}>Green dots: {d.shops.length} shop{d.shops.length === 1 ? '' : 's'} delivered today.</Text>}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
