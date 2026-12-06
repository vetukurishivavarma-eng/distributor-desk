import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import DateBar from './DateBar';
import * as cloud from '../cloud';
import { C, s, useData, Btn, Pill, Sheet, Empty } from '../ui';
import { dayStart, loads, sumOf, LoadRow, packTag, pname } from '../logic';
import { Chip } from './Retailers';
import { Stepper } from './Order';
import * as track from '../track';

const ago = (t: number) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };

const POINT = '\u0000point';
const pkts = (rows: LoadRow[], k: 'loaded' | 'kept' | 'back') => `${sumOf(rows, k)} pkts`;

/**
 * Ops: today's orders go out with delivery logins. Assign one order or a whole route; each rider's phone shows only theirs
 * (shared data syncs by itself). What a shop did not keep comes back as an 'Unsold' return on that order and goes into stock,
 * so "Left in godown" is the live leftover: yesterday's closing + today's bill - what went out + what came back.
 */
export default function Dispatch({ navigation }: any) {
  const [d] = useData(() => ({ orders: db.dispatchOrders(db.workDay()).filter((o) => !o.counter), products: db.products(), leaked: db.stockPointBoard(db.workDay()).rows.filter((r) => r.leaked > 0) })); // Uttamam stock point sales never go on a van
  const [rs, setRs] = useState<cloud.Rider[]>(cloud.cachedRiders);
  const [route, setRoute] = useState('');
  const [pick, setPick] = useState<number[] | null>(null);
  const [spots, setSpots] = useState<cloud.RiderSpot[]>([]);
  const [team, setTeam] = useState<(cloud.Rider & { role: string })[]>([]);
  const [setFor, setSetFor] = useState<string | null>(null); // a route name, or POINT for the Uttamam stock point person
  const [rr] = useData(() => ({ routes: db.routeRiders(), point: db.pointPerson() }));
  const admin = db.isAdmin();
  useFocusEffect(useCallback(() => {
    cloud.riders().then(setRs).catch(() => {});
    if (db.isAdmin()) cloud.staff().then(setTeam).catch(() => {});
    const load = () => cloud.riderSpots().then(setSpots).catch(() => {});
    load();
    const t = setInterval(load, 60_000); // positions arrive every ~2 min
    return () => clearInterval(t);
  }, []));

  const L = useMemo(() => loads(d.orders), [d.orders]);
  const nameOf = (id: number) => rs.find((r) => r.id === id)?.name ?? d.orders.find((o) => o.assigned_to === id)?.assigned_name ?? 'Delivery';
  const routes = [...new Set(d.orders.map((o) => o.route || 'No route'))];
  const shown = d.orders.filter((o) => !route || (o.route || 'No route') === route);
  const openIds = shown.filter((o) => !o.delivered_at).map((o) => o.id);
  const people = [...new Set([...rs.map((r) => r.id), ...[...L.keys()].filter((k) => k > 0)])];
  const left = d.products.filter((p) => p.stock > 0);
  const assign = (ids: number[], id: number) => {
    try { db.assignOrders(ids, id, id ? nameOf(id) : ''); } catch (e: any) { Alert.alert('Could not assign', e.message); }
    setPick(null);
  };

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        <DateBar />
        <View style={[s.card, { gap: 8 }]}>
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            <Text style={s.h2}>Delivery</Text>
            {rs.length > 0 && <Btn small kind="ghost" icon="navigate-outline" title="Live map" onPress={() => navigation.navigate('LiveMap')} />}
          </View>
          {!rs.length && <Text style={s.sub}>No delivery logins yet (or no internet to load them). Admin adds them in More → Users with the role "delivery".</Text>}
          {[...people, ...(L.has(0) ? [0] : [])].map((pid) => {
            const rows = L.get(pid) ?? [];
            const os = d.orders.filter((o) => o.assigned_to === pid);
            const done = os.filter((o) => o.delivered_at).length;
            return (
              <View key={pid} style={{ paddingVertical: 8, borderTopWidth: 1, borderColor: C.line, gap: 2 }}>
                <View style={[s.row, { justifyContent: 'space-between' }]}>
                  <Text style={[s.t, { fontWeight: '700', color: pid ? C.ink : C.red }]}>{pid ? nameOf(pid) : 'Not assigned'}</Text>
                  {os.length > 0 && <Pill tone={done === os.length ? 'green' : 'blue'} text={`${done}/${os.length} delivered`} />}
                </View>
                <Text style={s.sub}>{os.length ? `Out: ${pkts(rows, 'loaded')}${done ? ` · kept ${pkts(rows, 'kept')} · ${pkts(rows, 'back')} back to Uttamam stock point` : ''}` : 'Nothing today'}</Text>
                {pid > 0 && (() => {
                  const sp = spots.find((x) => x.user_id === pid);
                  if (!sp) return <Text style={s.sub}>Location: not shared yet</Text>;
                  return (
                    <Pressable onPress={() => navigation.navigate('LiveMap', { focus: pid })} style={s.row} accessibilityRole="button">
                      <Text style={[s.sub, Date.now() - sp.at > 15 * 60000 && os.some((o) => !o.delivered_at) && { color: C.red }]}>Last seen {ago(sp.at)}</Text>
                      <Text style={{ color: C.blue, fontWeight: '700', fontSize: 13 }}>See on map ›</Text>
                    </Pressable>
                  );
                })()}
              </View>
            );
          })}
        </View>

        <View style={[s.card, { gap: 6 }]}>
          <Text style={s.h2}>Who takes which route</Text>
          <Text style={s.sub}>Bills made from the orders go straight to the rider of the shop's route. What is not loaded on the vans stays at the Uttamam stock point with its person and is sold there (Uttamam stock point sale, any time).</Text>
          {rr.routes.map(({ route: r, who }) => (
            <Pressable key={r} disabled={!admin} onPress={() => setSetFor(r)} style={[s.row, { paddingVertical: 6, borderTopWidth: 1, borderColor: C.line }]} accessibilityRole="button">
              <Text style={[s.t, { flex: 1, fontWeight: '600' }]}>{r}</Text>
              <Pill tone={who ? 'blue' : 'red'} text={who ? who.name : 'No rider'} />
              {admin && <Text style={{ color: C.blue, fontWeight: '700' }}>Change</Text>}
            </Pressable>
          ))}
          <Pressable disabled={!admin} onPress={() => setSetFor(POINT)} style={[s.row, { paddingVertical: 6, borderTopWidth: 1, borderColor: C.line }]} accessibilityRole="button">
            <Text style={[s.t, { flex: 1, fontWeight: '600' }]}>Uttamam stock point (what stays)</Text>
            <Pill tone={rr.point ? 'green' : 'red'} text={rr.point ? rr.point.name : 'No one'} />
            {admin && <Text style={{ color: C.blue, fontWeight: '700' }}>Change</Text>}
          </Pressable>
          {!admin && <Text style={s.sub}>An admin sets these.</Text>}
          {d.orders.some((o) => !o.delivered_at && db.routeRider(o.route) && db.routeRider(o.route)!.id !== o.assigned_to) && (
            <Btn small icon="git-branch-outline" title="Give open bills to their route's rider" onPress={() => {
              try { const n = db.assignByRoute(db.workDay()); Alert.alert('Done', `${n} bill${n === 1 ? '' : 's'} given to the route riders.`); } catch (e: any) { Alert.alert('Could not assign', e.message); }
            }} />
          )}
        </View>

        <View style={[s.card, { gap: 8 }]}>
          <Text style={s.h2}>Today's orders ({d.orders.length})</Text>
          {!d.orders.length && <Empty icon="cube-outline" title="No orders yet today" hint="Make them from Today's route (standing orders) or New order, then give them to delivery here." />}
          {routes.length > 1 && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              <Chip on={!route} text="All" onPress={() => setRoute('')} />
              {routes.map((r) => <Chip key={r} on={route === r} text={r} onPress={() => setRoute(r)} />)}
            </ScrollView>
          )}
          {openIds.length > 0 && <Btn small kind="ghost" icon="people-outline" title={`Give all ${openIds.length} open ${route ? `"${route}" ` : ''}orders to...`} onPress={() => setPick(openIds)} />}
          {shown.map((o) => {
            const sent = o.lines.reduce((a, l) => a + l.qty, 0), back = o.lines.reduce((a, l) => a + l.returned, 0);
            return (
              <Pressable key={o.id} onPress={() => (o.delivered_at ? navigation.navigate('Order', { id: o.id }) : setPick([o.id]))}
                style={{ paddingVertical: 8, borderTopWidth: 1, borderColor: C.line, gap: 2 }}>
                <View style={[s.row, { justifyContent: 'space-between' }]}>
                  <Text style={[s.t, { flex: 1, fontWeight: '600' }]} numberOfLines={1}>{o.shop}</Text>
                  {o.delivered_at ? <Pill tone={back ? 'butter' : 'green'} text={back ? `Kept ${sent - back}/${sent}` : 'Delivered'} />
                    : <Pill tone={o.assigned_to ? 'blue' : 'red'} text={o.assigned_to ? nameOf(o.assigned_to) : 'Not assigned'} />}
                </View>
                <Text style={s.sub} numberOfLines={2}>{o.lines.map((l) => `${pname(l)} × ${l.qty}`).join(', ')}</Text>
              </Pressable>
            );
          })}
        </View>

        <View style={[s.card, { gap: 6 }]}>
          <Text style={s.h2}>Left in Uttamam stock point now{rr.point ? ` · ${rr.point.name}` : ''}</Text>
          <Text style={s.sub}>What the Uttamam stock point has to sell now; unsold packets add back as riders mark deliveries.</Text>
          <Text style={s.sub}>Stock in the app right now: what went out on bills is off, what came back unsold is in. Updates as riders mark deliveries.</Text>
          {!left.length && <Text style={s.sub}>Nothing left.</Text>}
          {d.leaked.length > 0 && <Text style={[s.label, { color: C.red, marginTop: 4 }]}>Leaked packets brought back (kept apart, not for sale)</Text>}
          {d.leaked.map((p) => (
            <View key={'L' + p.id} style={[s.row, { justifyContent: 'space-between' }]}>
              <Text style={[s.t, { flex: 1, fontSize: 14 }]}>{p.name} <Text style={s.sub}>{packTag(p)}</Text></Text>
              <Text style={[s.t, s.num, { fontWeight: '700', color: C.red }]}>{p.leaked}</Text>
            </View>
          ))}
          {left.map((p) => (
            <View key={p.id} style={[s.row, { justifyContent: 'space-between' }]}>
              <Text style={[s.t, { flex: 1, fontSize: 14 }]}>{p.name} <Text style={s.sub}>{packTag(p)}</Text></Text>
              <Text style={[s.t, s.num, { fontWeight: '700' }]}>{p.stock}</Text>
            </View>
          ))}
        </View>
      </ScrollView>

      {setFor != null && (
        <Sheet visible onClose={() => setSetFor(null)} title={setFor === POINT ? 'Who runs the Uttamam stock point?' : `Who takes "${setFor}"?`}>
          {(setFor === POINT ? team.filter((u) => u.role === 'stock') : (team.length ? team.filter((u) => u.role === 'delivery') : rs)).map((u) => (
            <Btn key={u.id} kind="ghost" icon={setFor === POINT ? 'storefront-outline' : 'bicycle-outline'} title={u.name} onPress={() => {
              try { if (setFor === POINT) db.setPointPerson(u); else db.setRouteRider(setFor, u); } catch (e: any) { Alert.alert('Not saved', e.message); }
              setSetFor(null);
            }} />
          ))}
          {setFor === POINT && !team.some((u) => u.role === 'stock') && <Text style={s.sub}>No Uttamam stock point login yet (or no internet). Add one in More → Users with the role "stock".</Text>}
          <Btn kind="danger" icon="close-circle-outline" title="No one" onPress={() => { try { if (setFor === POINT) db.setPointPerson(null); else db.setRouteRider(setFor, null); } catch (e: any) { Alert.alert('Not saved', e.message); } setSetFor(null); }} />
        </Sheet>
      )}
      {pick && (
        <Sheet visible onClose={() => setPick(null)} title={pick.length === 1 ? 'Who delivers this order?' : `Give ${pick.length} orders to`}>
          {rs.map((r) => <Btn key={r.id} kind="ghost" icon="bicycle-outline" title={r.name} onPress={() => assign(pick, r.id)} />)}
          <Btn kind="danger" icon="close-circle-outline" title="Not assigned" onPress={() => assign(pick, 0)} />
        </Sheet>
      )}
    </SafeAreaView>
  );
}

/** Delivery login: my orders, in route order. Mark each shop delivered; less than loaded = unsold, back into stock. */
export function MyDeliveries({ navigation }: any) {
  const me = cloud.session()?.user;
  const [d] = useData(() => ({ orders: me ? db.dispatchOrders(db.workDay(), me.id) : [] }), [me?.id]);
  const [open, setOpen] = useState<db.DispatchOrder | null>(null);
  const [loc, setLoc] = useState<track.TrackState | null>(null);
  const pending = d.orders.some((o) => !o.delivered_at);
  useEffect(() => { track.syncTracking().then(() => track.trackState()).then(setLoc); }, [pending]);
  const turnOn = async () => {
    const ok = await track.askPermission();
    setLoc(await track.trackState());
    if (!ok) Alert.alert('Location needed', 'In the next screen choose "Allow all the time" for location, so the office can see where deliveries are while your phone is in your pocket.',
      [{ text: 'Later' }, { text: 'Open settings', onPress: () => Linking.openSettings() }]);
  };
  const rows = loads(d.orders).get(me?.id ?? -1) ?? [];
  const done = d.orders.filter((o) => o.delivered_at).length;
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        {pending && loc === 'needs-permission' && (
          <View style={[s.card, { gap: 8, backgroundColor: C.butterSoft, borderColor: '#F0D9A8' }]}>
            <Text style={s.h2}>Share your location</Text>
            <Text style={s.sub}>While you have deliveries today (5 am – 9 pm) the office sees where you are, about every minute. It stops by itself when all shops are done.</Text>
            <Btn icon="navigate-outline" title="Turn on location sharing" onPress={turnOn} />
          </View>
        )}
        {pending && loc === 'on' && <Pill tone="green" text="Sharing location with the office until all shops are done" />}
        {pending && <Btn icon="navigate" kind="butter" title="Route & navigation" onPress={() => navigation.navigate('RoutePlan')} style={{ paddingVertical: 16 }} />}
        {!d.orders.length ? <Empty icon="bicycle-outline" title="Nothing to deliver yet" hint="When the office gives you orders they show here (they sync by themselves; pull in More → Sync now if you are in a hurry)." /> : <>
          <View style={[s.card, { gap: 6 }]}>
            <View style={[s.row, { justifyContent: 'space-between' }]}>
              <Text style={s.h2}>My load</Text>
              <Pill tone={done === d.orders.length ? 'green' : 'blue'} text={`${done}/${d.orders.length} shops done`} />
            </View>
            {rows.map((r) => (
              <View key={r.key} style={[s.row, { justifyContent: 'space-between' }]}>
                <Text style={[s.t, { flex: 1, fontSize: 14 }]}>{r.name} <Text style={s.sub}>{packTag(r)}</Text></Text>
                <Text style={[s.sub, s.num]}>{r.loaded} loaded</Text>
                {r.back > 0 && <Text style={[s.num, { color: C.red, fontWeight: '700', fontSize: 13 }]}>  {r.back} to Uttamam stock point</Text>}
              </View>
            ))}
            {done === d.orders.length && <Text style={[s.t, { color: C.green, fontWeight: '700' }]}>All done. Hand over {pkts(rows, 'back')} (unsold and leaked) at the Uttamam stock point.</Text>}
          </View>
          {d.orders.map((o) => {
            const back = o.lines.reduce((a, l) => a + l.returned, 0);
            return (
              <Pressable key={o.id} onPress={() => (o.delivered_at ? navigation.navigate('Order', { id: o.id }) : setOpen(o))} style={[s.card, { gap: 4 }]}>
                <View style={[s.row, { justifyContent: 'space-between' }]}>
                  <Text style={[s.h2, { flex: 1 }]} numberOfLines={1}>{o.shop}</Text>
                  {o.delivered_at ? <Pill tone={back ? 'butter' : 'green'} text={back ? `Delivered, ${back} back` : 'Delivered'} /> : <Pill text="To deliver" />}
                </View>
                <Text style={s.sub}>{[o.area, o.route].filter(Boolean).join(' · ')}</Text>
                <Text style={[s.t, { fontSize: 14 }]}>{o.lines.map((l) => `${pname(l)} × ${l.qty}`).join(', ')}</Text>
              </Pressable>
            );
          })}
        </>}
      </ScrollView>
      {open && me && <MarkSheet o={open} userId={me.id} onClose={() => setOpen(null)} />}
    </SafeAreaView>
  );
}

export function MarkSheet({ o, userId, onClose }: { o: db.DispatchOrder; userId: number; onClose: () => void }) {
  const [kept, setKept] = useState<Record<number, number>>(() => Object.fromEntries(o.lines.map((l) => [l.id, l.left])));
  const back = o.lines.reduce((a, l) => a + l.left - kept[l.id], 0);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const pos = await track.stampPosition(); // proof of delivery; null if no permission / no fix
    try { db.markDelivered(o.id, kept, userId, pos); onClose(); } catch (e: any) { Alert.alert('Could not save', e.message); } finally { setBusy(false); }
  };
  return (
    <Sheet visible onClose={onClose} title={o.shop}>
      <Text style={s.sub}>Set how many the shop kept. The rest is unsold: bring it back, it goes into stock and the shop is not charged for it.</Text>
      <ScrollView style={{ maxHeight: 340 }}>
        {o.lines.filter((l) => l.left > 0).map((l) => (
          <View key={l.id} style={[s.row, { paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }]}>
            <View style={{ flex: 1 }}>
              <Text style={s.t}>{l.name} <Text style={s.sub}>{packTag(l)}</Text></Text>
              <Text style={s.sub}>Loaded {l.left}{l.left - kept[l.id] ? ` · ${l.left - kept[l.id]} back` : ''}</Text>
            </View>
            <Stepper label={l.name} value={kept[l.id]} onMinus={() => setKept({ ...kept, [l.id]: Math.max(0, kept[l.id] - 1) })}
              onPlus={() => setKept({ ...kept, [l.id]: Math.min(l.left, kept[l.id] + 1) })} />
          </View>
        ))}
      </ScrollView>
      <Btn icon="checkmark-done" kind={back ? 'butter' : 'primary'} busy={busy} title={back ? `Delivered (${back} back as unsold)` : 'Delivered all'} onPress={save} />
    </Sheet>
  );
}
