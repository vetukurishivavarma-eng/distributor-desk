import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import * as cloud from '../cloud';
import { C, s, useData, Btn, Pill, ask } from '../ui';
import { km, planStops, pointOf, LatLng } from '../logic';
import { watchHere, Fix } from '../gps';
import { openNav } from '../nav';
import MapBox from '../map/MapBox';
import { MapData } from '../map/html';
import { MarkSheet } from './Dispatch';

type Stop = { rid: number; name: string; area: string; lat: number; lng: number; order: db.DispatchOrder | null; done: boolean };
type Plan = { ids: number[]; legs: { km: number; min: number }[]; km: number; min: number; line: [number, number][]; road: boolean };

/** Ask the road router for the fastest order; without internet / router: nearest-next + 2-opt on straight lines (km x 1.3 as a road guess). */
async function plan(start: LatLng | null, stops: Stop[]): Promise<Plan> {
  if (!stops.length) return { ids: [], legs: [], km: 0, min: 0, line: [], road: false };
  const from = start ?? stops[0];
  try {
    const t = await cloud.roadTrip([[from.lat, from.lng], ...stops.map((x) => [x.lat, x.lng] as [number, number])]);
    return { ids: t.order.map((i) => stops[i].rid), legs: t.legs, km: t.km, min: t.min, line: t.line, road: true };
  } catch {
    const ord = planStops(start, stops);
    const pts = [...(start ? [start] : []), ...ord.map((i) => stops[i])];
    const legs = ord.map((i, k) => { const d = (k || start ? km(k ? stops[ord[k - 1]] : start!, stops[i]) : 0) * 1.3; return { km: Math.round(d * 10) / 10, min: Math.round(d * 3) }; });
    const total = legs.reduce((a, l) => a + l.km, 0);
    return { ids: ord.map((i) => stops[i].rid), legs, km: Math.round(total * 10) / 10, min: Math.round(total * 3), line: pts.map((p) => [p.lat, p.lng]), road: false };
  }
}

/**
 * Route map. Delivery login: my shops still to visit today, in the fastest order from where I am; "Navigate" opens turn-by-turn
 * directions to the next shop, "Delivered" marks it. Ops (params.route): that van's shops from the Uttamam stock point, and the
 * fastest order can be saved as the route's stop numbers.
 */
export default function RoutePlan({ navigation, route }: any) {
  const me = cloud.session()?.user;
  const routeName: string | undefined = route.params?.route;
  const rider = !routeName;
  const [d] = useData(() => {
    const day = db.workDay();
    const rs = new Map(db.retailers().map((r) => [r.id, r]));
    const os = rider ? (me ? db.dispatchOrders(day, me.id) : []) : db.dispatchOrders(day).filter((o) => !o.counter && pointOf(o.route) === routeName);
    // ops with no bills on this route today: plan all of the route's shops (to set stop numbers)
    const shops = os.length ? [...new Set(os.map((o) => o.retailer_id))] : [...rs.values()].filter((r) => pointOf(r.route) === routeName).map((r) => r.id);
    const stops: Stop[] = [], missing: string[] = [];
    for (const id of shops) {
      const r = rs.get(id)!;
      const o = os.find((x) => x.retailer_id === id) ?? null;
      if (r.lat == null || r.lng == null) { missing.push(r.name); continue; }
      stops.push({ rid: id, name: r.name, area: r.area, lat: r.lat, lng: r.lng, order: o, done: !!o?.delivered_at });
    }
    return { stops, missing, point: db.pointLocation(), hasOrders: os.length > 0 };
  }, [rider, routeName, me?.id]);
  const [fix, setFix] = useState<Fix | null>(null);
  const [gpsErr, setGpsErr] = useState('');
  useEffect(() => (rider ? watchHere(setFix, setGpsErr, false) : undefined), [rider]); // battery: not every second while driving
  const [p, setP] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const [mark, setMark] = useState<db.DispatchOrder | null>(null);
  const [fit, setFit] = useState(0);

  const todo = useMemo(() => d.stops.filter((x) => !rider || !x.done), [d.stops, rider]);
  const key = todo.map((x) => x.rid).join(',');
  const fixRef = useRef(fix); fixRef.current = fix;
  const replan = async () => {
    const start = rider ? (fixRef.current ?? d.point) : d.point;
    setBusy(true);
    try { setP(await plan(start, todo)); setFit((n) => n + 1); } finally { setBusy(false); }
  };
  // plan once the rider's position is known (or at once for ops), and again after each delivery
  const ready = !rider || !!fix || !!gpsErr;
  useEffect(() => { if (ready) replan(); }, [key, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  const byId = new Map(d.stops.map((x) => [x.rid, x]));
  const ordered = (p?.ids ?? []).map((id) => byId.get(id)!).filter(Boolean);
  const next = ordered[0];
  const data: MapData = {
    line: p?.line ?? [],
    stops: [
      ...ordered.map((x, i) => ({ lat: x.lat, lng: x.lng, n: i + 1, label: x.name, next: rider && i === 0 })),
      ...(rider ? d.stops.filter((x) => x.done).map((x) => ({ lat: x.lat, lng: x.lng, n: '✓', label: `${x.name} · delivered`, done: true })) : []),
    ],
    me: fix ? { lat: fix.lat, lng: fix.lng, acc: fix.acc } : null,
    shops: !rider && d.point ? [{ ...d.point, label: 'Uttamam stock point' }] : [],
    fit,
  };
  const saveSeq = async () => {
    if (!(await ask('Save stop numbers?', `Stops 1 to ${ordered.length} of ${routeName} will follow this fastest order. Shops without a location keep their place after them.`, 'Save'))) return;
    try {
      const rest = db.retailers().filter((r) => pointOf(r.route) === routeName && !p!.ids.includes(r.id)).sort((a, b) => a.route_seq - b.route_seq).map((r) => r.id);
      db.setRouteOrder([...p!.ids, ...rest]);
      Alert.alert('Saved', 'Stop numbers updated. Today\'s route and the van list follow this order.');
    } catch (e: any) { Alert.alert('Not saved', e.message); }
  };

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <View style={{ flex: 1 }}><MapBox data={data} onEvent={(e) => { if (e.type === 'stop' && typeof e.n === 'number' && ordered[e.n - 1]) openNav(ordered[e.n - 1]); }} /></View>
      <ScrollView style={{ maxHeight: '48%', backgroundColor: C.card, borderTopWidth: 1, borderColor: C.line }} contentContainerStyle={{ padding: 14, gap: 8 }}>
        <View style={[s.row, { justifyContent: 'space-between' }]}>
          <Text style={[s.sub, { flex: 1 }]}>
            {busy ? 'Finding the fastest route…' : !p ? (rider && !fix ? 'Finding where you are…' : '') : ordered.length
              ? `${ordered.length} stop${ordered.length === 1 ? '' : 's'} · ${p.km} km · about ${p.min} min${p.road ? ' by road' : ' (straight-line guess, no internet)'}`
              : rider ? 'All shops with a location are done.' : 'No shops with a saved location on this route.'}
          </Text>
          <Pressable onPress={replan} hitSlop={8} accessibilityRole="button"><Text style={{ color: C.blue, fontWeight: '700' }}>Re-plan</Text></Pressable>
        </View>
        {rider && gpsErr ? <Text style={[s.sub, { color: C.red }]}>{gpsErr} Planned from the Uttamam stock point instead.</Text> : null}
        {!rider && !d.point && <Text style={[s.sub, { color: '#8A5A0B' }]}>Uttamam stock point location not saved: the route starts at the first shop. Admin can save it in Stock points.</Text>}

        {rider && next && (
          <View style={[s.card, { gap: 8, borderColor: C.butter, backgroundColor: C.butterSoft }]}>
            <Text style={s.label}>Next shop</Text>
            <Text style={s.h2} numberOfLines={1}>{next.name}</Text>
            <Text style={s.sub}>{[next.area, p?.legs[0] ? `${p.legs[0].km} km · ${p.legs[0].min} min` : ''].filter(Boolean).join(' · ')}</Text>
            <View style={s.row}>
              <Btn icon="navigate" title="Navigate" onPress={() => openNav(next)} style={{ flex: 1.3 }} />
              {next.order && <Btn kind="ghost" icon="checkmark-done" title="Delivered" onPress={() => setMark(next.order)} style={{ flex: 1 }} />}
            </View>
          </View>
        )}
        {!rider && ordered.length > 1 && db.isOps() && <Btn small kind="ghost" icon="list-outline" title="Save this order as stop numbers" onPress={saveSeq} />}

        {ordered.map((x, i) => (
          <Pressable key={x.rid} onPress={() => openNav(x)} style={[s.row, { paddingVertical: 7, borderTopWidth: 1, borderColor: C.line }]} accessibilityRole="button" accessibilityLabel={`Navigate to ${x.name}`}>
            <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: rider && i === 0 ? C.butter : C.blue, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: rider && i === 0 ? C.ink : '#fff', fontWeight: '800' }}>{i + 1}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.t} numberOfLines={1}>{x.name}</Text>
              <Text style={s.sub}>{[x.area, p?.legs[i] ? `+${p.legs[i].km} km` : ''].filter(Boolean).join(' · ')}</Text>
            </View>
            <Ionicons name="navigate-outline" size={20} color={C.blue} />
          </Pressable>
        ))}
        {rider && d.stops.some((x) => x.done) && <Pill tone="green" text={`${d.stops.filter((x) => x.done).length} delivered`} />}
        {d.missing.length > 0 && <Text style={[s.sub, { color: '#8A5A0B' }]}>No location saved ({d.missing.length}): {d.missing.join(', ')}. {rider ? 'Ask the office.' : 'Save it on the shop\'s page when you are there.'}</Text>}
      </ScrollView>
      {mark && me && <MarkSheet o={mark} userId={me.id} onClose={() => setMark(null)} />}
    </SafeAreaView>
  );
}
