import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import * as cloud from '../cloud';
import { C, s, useData, Pill } from '../ui';
import { dayStart, followedPlan, trailKm } from '../logic';
import MapBox from '../map/MapBox';
import { MapData, MapPin, MapRider } from '../map/html';

const COLORS = ['#1F4E79', '#7B3FA0', '#C0392B', '#16808A', '#8A5A0B', '#2E7350'];
const STALE = 10 * 60_000; // no point for 10 min while on duty: shown red
const REFRESH = 30_000; // riders send points about every minute: no use asking more often
const ago = (t: number) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ${m % 60} min ago`; };

/**
 * Live map inside the app (no Google Maps hand-off): every delivery login's position now, the road they took today, and the
 * shops already marked delivered (green dots). Refreshes every 30 s while open. With `spot` it just shows one place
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
    if (spot) return { shops: [] as MapPin[], open: new Set<number>(), plan: new Map<number, { rid: number; lat: number; lng: number }[]>(), actual: new Map<number, number[]>(), point: null };
    const os = db.dispatchOrders(day);
    const rs = new Map(db.retailers().map((r) => [r.id, r]));
    const shops = os.flatMap((o) => { const dl = db.deliveryOf(o.id); return dl?.lat != null && dl.lng != null ? [{ lat: dl.lat, lng: dl.lng, label: `${o.shop} · delivered` }] : []; });
    // per rider: the shops they have today (with a saved location) and the order they actually delivered them in
    const plan = new Map<number, { rid: number; lat: number; lng: number }[]>(), actual = new Map<number, number[]>();
    for (const o of os) {
      if (!o.assigned_to) continue;
      const r = rs.get(o.retailer_id);
      if (r?.lat != null && r.lng != null && !(plan.get(o.assigned_to) ?? []).some((x) => x.rid === r.id))
        plan.set(o.assigned_to, [...(plan.get(o.assigned_to) ?? []), { rid: r.id, lat: r.lat, lng: r.lng }]);
    }
    for (const o of [...os].filter((o) => o.delivered_at && o.assigned_to).sort((a, b) => a.delivered_at! - b.delivered_at!))
      actual.set(o.assigned_to, [...(actual.get(o.assigned_to) ?? []), o.retailer_id]);
    return { shops, open: new Set(os.filter((o) => !o.delivered_at && o.assigned_to > 0).map((o) => o.assigned_to)), plan, actual, point: db.pointLocation() };
  }, [spot, day]);

  // the fastest road route through each rider's shops (from the Uttamam stock point), asked once per set of shops
  const [plans, setPlans] = useState<Record<number, cloud.Trip & { ids: number[] }>>({});
  const asked = useRef(new Set<string>());
  useEffect(() => {
    for (const [uid, stops] of d.plan) {
      const t = trails.find((x) => x.user_id === uid);
      const start = d.point ?? (t?.points[0] ? { lat: t.points[0][1], lng: t.points[0][2] } : null);
      if (!start || !stops.length) continue;
      const k = `${uid}:${start.lat},${start.lng}:${stops.map((x) => x.rid).join(',')}`;
      if (asked.current.has(k)) continue;
      asked.current.add(k);
      cloud.roadTrip([[start.lat, start.lng], ...stops.map((x) => [x.lat, x.lng] as [number, number])])
        .then((tr) => setPlans((m) => ({ ...m, [uid]: { ...tr, ids: tr.order.map((i) => stops[i].rid) } })))
        .catch(() => asked.current.delete(k));
    }
  }, [d.plan, d.point, trails]);

  const riders: (MapRider & { driven: number; plannedKm: number | null; inOrder: { same: number; of: number } | null; plannedLine: [number, number][] })[] = useMemo(() => trails.filter((t) => t.points.length).map((t, i) => {
    const last = t.points[t.points.length - 1];
    const good = t.points.filter((p) => p[3] == null || p[3] <= 100).map((p) => ({ lat: p[1], lng: p[2] }));
    const pl = plans[t.user_id], f = pl ? followedPlan(pl.ids, d.actual.get(t.user_id) ?? []) : null;
    return { id: t.user_id, name: t.name, at: last[0], lat: last[1], lng: last[2], acc: last[3], color: COLORS[i % COLORS.length],
      driven: trailKm(good), plannedKm: pl?.km ?? null, inOrder: f, plannedLine: pl?.line ?? [],
      // drop very rough fixes from the line (cell-tower guesses jump about)
      trail: t.points.filter((p) => p[3] == null || p[3] <= 100).map((p) => [p[1], p[2]] as [number, number]),
      stale: d.open.has(t.user_id) && Date.now() - last[0] > STALE };
  }), [trails, d.open, d.actual, plans]);

  const data: MapData = spot ? { riders: [], shops: [], spot } : { riders, shops: d.shops, focus, fit,
    // planned fastest route, dashed, next to the solid line actually driven (only the focused rider's, or everyone's)
    planned: riders.filter((r) => r.plannedLine.length > 1 && (focus == null || focus === r.id)).map((r) => ({ color: r.color, line: r.plannedLine })) };

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <View style={{ flex: 1 }}><MapBox data={data} /></View>
      {spot ? (
        <View style={[s.pad, { backgroundColor: C.card, borderTopWidth: 1, borderColor: C.line }]}><Text style={s.t}>{spot.label}</Text></View>
      ) : (
        <ScrollView style={{ maxHeight: 300, backgroundColor: C.card, borderTopWidth: 1, borderColor: C.line }} contentContainerStyle={{ padding: 12, gap: 6 }}>
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            <Text style={s.sub}>{err ? `Not updated: ${err}` : at ? `Updated ${ago(at)} · every 30 s` : 'Loading…'}</Text>
            <Pressable onPress={() => { setFocus(null); setFit((n) => n + 1); }} hitSlop={8}><Text style={{ color: C.blue, fontWeight: '700' }}>Show all</Text></Pressable>
          </View>
          {!riders.length && !err && at > 0 && <Text style={s.sub}>No delivery login has shared location today. It starts by itself when a rider has orders to deliver and has allowed location.</Text>}
          {riders.map((r) => (
            <Pressable key={r.id} onPress={() => setFocus(r.id)} style={[s.row, { paddingVertical: 6, borderTopWidth: 1, borderColor: C.line }]} accessibilityRole="button" accessibilityLabel={`Show ${r.name} on the map`}>
              <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: r.stale ? C.red : r.color }} />
              <View style={{ flex: 1 }}>
                <Text style={[s.t, { fontWeight: '700' }]}>{r.name}</Text>
                <Text style={[s.sub, r.stale && { color: C.red }]}>Last seen {ago(r.at)}{r.acc ? ` · within ${Math.round(r.acc)} m` : ''}</Text>
                <Text style={s.sub}>Driven {r.driven} km{r.plannedKm != null ? ` · fastest route ${r.plannedKm} km` : ''}
                  {r.inOrder && r.inOrder.of ? <Text style={{ color: r.inOrder.same === r.inOrder.of ? C.green : '#8A5A0B', fontWeight: '700' }}>{` · ${r.inOrder.same}/${r.inOrder.of} shops in planned order`}</Text> : null}</Text>
              </View>
              {d.open.has(r.id) ? <Pill tone={r.stale ? 'red' : 'blue'} text={r.stale ? 'No signal' : 'On duty'} /> : <Pill tone="green" text="Done" />}
              <Ionicons name="locate-outline" size={20} color={focus === r.id ? C.blue : C.sub} />
            </Pressable>
          ))}
          {d.shops.length > 0 && <Text style={s.sub}>Green dots: {d.shops.length} shop{d.shops.length === 1 ? '' : 's'} delivered today. Dashed line: fastest route planned; solid: where they drove.</Text>}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}
