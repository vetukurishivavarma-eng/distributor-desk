import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Linking, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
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
  const [d] = useData(() => ({ orders: db.dispatchOrders(db.workDay()).filter((o) => !o.counter), products: db.products(), leaked: db.stockPointBoard(db.workDay()).rows.filter((r) => r.leaked > 0), checks: db.loadChecks(db.workDay()) })); // Uttamam stock point sales never go on a van
  const [rs, setRs] = useState<cloud.Rider[]>(cloud.cachedRiders);
  const [all, setAll] = useState<cloud.Deliverer[]>(cloud.cachedDeliverers); // anyone who can deliver: riders, ops, admin
  const [route, setRoute] = useState('');
  const [pick, setPick] = useState<number[] | null>(null);
  const [spots, setSpots] = useState<cloud.RiderSpot[]>([]);
  const [team, setTeam] = useState<(cloud.Rider & { role: string })[]>([]);
  const [setFor, setSetFor] = useState<string | null>(null); // a route name, or POINT for the Uttamam stock point person
  const [rr] = useData(() => ({ routes: db.routeRiders(), point: db.pointPerson() }));
  const admin = db.isAdmin();
  useFocusEffect(useCallback(() => {
    cloud.riders().then(setRs).catch(() => {});
    cloud.deliverers().then(setAll).catch(() => {});
    if (db.isAdmin()) cloud.staff().then(setTeam).catch(() => {});
    const load = () => cloud.riderSpots().then(setSpots).catch(() => {});
    load();
    const t = setInterval(load, 60_000); // positions arrive every ~2 min
    return () => clearInterval(t);
  }, []));

  const L = useMemo(() => loads(d.orders), [d.orders]);
  const nameOf = (id: number) => (rs.find((r) => r.id === id) ?? all.find((r) => r.id === id))?.name ?? d.orders.find((o) => o.assigned_to === id)?.assigned_name ?? 'Delivery';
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
        <LoadChecks list={d.checks} />
        <Btn small kind="ghost" icon="bicycle-outline" title="Load to riders (type the packets loaded) ›" onPress={() => navigation.navigate('GiveLoad')} />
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
          <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 8 }}><WhoList list={all} onPick={(w) => assign(pick, w.id)} /></ScrollView>
          <Btn kind="danger" icon="close-circle-outline" title="Not assigned" onPress={() => assign(pick, 0)} />
        </Sheet>
      )}
    </SafeAreaView>
  );
}

type VanExtra = { p: db.Product; qty: number };
function vanExtras(stock?: ReturnType<typeof db.riderVanStock>): VanExtra[] {
  const available = stock ? new Map(stock.lines.map((line) => [line.key, line.available])) : db.myVanExtra();
  return db.activeProducts().flatMap((p) => {
    const qty = available.get(`p${p.id}`);
    return qty ? [{ p, qty }] : [];
  });
}

/** Delivery login: my orders, in route order. Mark each shop delivered; less than loaded = unsold, back into stock. */
/** Riders, then ops and admin: who delivers it. */
export function WhoList({ list, onPick }: { list: cloud.Deliverer[]; onPick: (w: cloud.Deliverer) => void }) {
  return <>{list.map((r) => <Btn key={r.id} kind="ghost" icon={r.role === 'delivery' ? 'bicycle-outline' : 'person-outline'} title={r.role === 'delivery' ? r.name : `${r.name} (${r.role})`} onPress={() => onPick(r)} />)}</>;
}

/**
 * Orders to load (25-Dec-2026: "we shall choose the rider when it got loaded in stock point, after the order has been given by ops, admin or
 * Deepika"): bills with nobody chosen yet. Tick what goes together, choose the rider, then type the packets loaded.
 */
export function OrdersToLoad({ navigation }: any) {
  const [os] = useData(() => (db.isWorkToday() && db.canStock() ? db.ordersToLoad(db.workDay()) : []));
  const [all, setAll] = useState<cloud.Deliverer[]>(cloud.cachedDeliverers);
  const [on, setOn] = useState<number[]>([]);
  const [pick, setPick] = useState(false);
  const has = os.length > 0;
  useEffect(() => { if (has) cloud.deliverers().then(setAll).catch(() => {}); }, [has]);
  if (!has) return null;
  const chosen = os.filter((o) => on.includes(o.id)), ids = (chosen.length ? chosen : os.length === 1 ? os : []).map((o) => o.id);
  const give = (w: cloud.Deliverer) => {
    setPick(false);
    try { db.assignOrders(ids, w.id, w.name); setOn([]); navigation.navigate('GiveLoad', { uid: w.id }); } catch (e: any) { Alert.alert('Could not save', e.message); }
  };
  return (
    <View style={[s.card, { gap: 4, backgroundColor: C.redSoft, borderColor: '#F0C9B8' }]}>
      <Text style={[s.h2, { color: C.red }]}>Orders to load: {os.length}</Text>
      <Text style={[s.sub, { color: C.ink }]}>Tick what goes together, choose the rider, then type the packets loaded.</Text>
      {os.map((o) => { const t = ids.includes(o.id); return (
        <Pressable key={o.id} onPress={() => setOn(on.includes(o.id) ? on.filter((x) => x !== o.id) : [...on, o.id])} accessibilityRole="checkbox" accessibilityState={{ checked: t }} style={[s.row, { paddingVertical: 8, borderTopWidth: 1, borderColor: C.line }]}>
          <Ionicons name={t ? 'checkbox' : 'square-outline'} size={24} color={C.blue} />
          <View style={{ flex: 1 }}>
            <Text style={[s.t, { fontWeight: '700' }]}>{o.shop}</Text>
            <Text style={[s.sub, { color: C.ink }]}>{o.lines.map((l) => `${pname(l)} × ${l.qty}`).join(', ')}</Text>
          </View>
        </Pressable>); })}
      <Btn icon="bicycle-outline" title={ids.length ? `Choose the rider (${ids.length})` : 'Tick the orders to load'} disabled={!ids.length} onPress={() => setPick(true)} />
      {pick && <Sheet visible onClose={() => setPick(false)} title="Who takes it?">
        <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 8 }}>
          <WhoList list={all} onPick={give} />
          {!all.length && <Text style={s.sub}>No names yet: needs internet once.</Text>}
        </ScrollView>
      </Sheet>}
    </View>
  );
}

/** Stock point (Deepika): today's van bills not delivered yet, and who has them; tap one to give it to somebody else. */
export function OpenBills() {
  const [os] = useData(() => (db.isWorkToday() ? db.dispatchOrders(db.workDay()).filter((o) => !o.counter && !o.delivered_at && o.assigned_to > 0) : []));
  const [all, setAll] = useState<cloud.Deliverer[]>(cloud.cachedDeliverers);
  const [show, setShow] = useState(false);
  const [pick, setPick] = useState<db.DispatchOrder | null>(null);
  useEffect(() => { cloud.deliverers().then(setAll).catch(() => {}); }, []);
  if (!os.length) return null;
  return (
    <View style={[s.card, { gap: 4 }]}>
      <Pressable onPress={() => setShow(!show)} accessibilityRole="button" style={s.row}>
        <View style={{ flex: 1 }}><Text style={s.h2}>Orders not delivered yet: {os.length}</Text><Text style={s.sub}>See who has each one, or give it to somebody else</Text></View>
        <Ionicons name={show ? 'chevron-up' : 'chevron-down'} size={20} color={C.blue} />
      </Pressable>
      {show && os.map((o) => (
        <Pressable key={o.id} onPress={() => setPick(o)} accessibilityRole="button" style={{ paddingVertical: 8, borderTopWidth: 1, borderColor: C.line, gap: 2 }}>
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            <Text style={[s.t, { flex: 1, fontWeight: '600' }]} numberOfLines={1}>{o.shop}</Text>
            <Pill tone={o.assigned_to ? 'blue' : 'red'} text={o.assigned_to ? o.assigned_name || 'Delivery' : 'Not assigned'} />
          </View>
          <Text style={s.sub} numberOfLines={2}>{o.lines.map((l) => `${pname(l)} × ${l.qty}`).join(', ')}</Text>
        </Pressable>
      ))}
      {pick && <Sheet visible onClose={() => setPick(null)} title={`Who delivers to ${pick.shop}?`}>
        <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 8 }}>
          <WhoList list={all} onPick={(w) => { try { db.assignOrders([pick.id], w.id, w.name); } catch (e: any) { Alert.alert('Could not change', e.message); } setPick(null); }} />
        </ScrollView>
      </Sheet>}
    </View>
  );
}

export function MyDeliveries({ navigation }: any) {
  const me = cloud.session()?.user;
  const [d] = useData(() => {
    const day = db.workDay();
    const orders = me ? db.dispatchOrders(day, me.id) : [];
    const rl = me ? db.riderLoad(day, me.id) : { given: null, direct: false, rows: [] };
    const stock = me ? db.riderVanStock(day, me.id) : null;
    const extras = stock ? vanExtras(stock) : [];
    return { orders, rl, extras, stock, ask: me ? db.riderOrders(day, me.id) : [], ordConf: db.ordersConfirmed(day), shops: db.retailers(),
      conf: me && rl.rows.length ? db.loadConfirm(day, me.id, rl.rows.map((r) => ({ key: r.key, loaded: r.loaded }))) : null };
  }, [me?.id]);
  const [edit, setEdit] = useState<Record<string, string> | null>(null);
  const [sell, setSell] = useState(false);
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
  const lrows = d.rl.rows as LoadRow[];
  const physicalLoad = d.rl.given?.typed === true;
  const loadTitle = physicalLoad ? 'Physical load given' : 'Load as per order';
  const billRows = new Map(rows.map((row) => [row.key, row]));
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
        <NotMarked shops={[...new Set(d.orders.filter((o) => !o.delivered_at).map((o) => o.shop))]} />
        {!d.orders.length && lrows.length > 0 && (
          <View style={[s.card, { gap: 6 }]}>
            <Text style={s.h2}>{loadTitle}</Text>
            {physicalLoad && d.rl.given && <Text style={[s.sub, { fontWeight: '700' }]}>Recorded by {d.rl.given.by || 'the stock point'} at {new Date(d.rl.given.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</Text>}
            {lrows.map((r) => <View key={r.key} style={s.row}><Text style={[s.t, { flex: 1, fontSize: 14 }]}>{r.name} <Text style={s.sub}>{packTag(r)}</Text></Text><Text style={[s.sub, s.num]}>{r.loaded} {physicalLoad ? 'given' : 'planned'}</Text></View>)}
            <LoadCheck rows={lrows} conf={d.conf} edit={edit} setEdit={setEdit} direct={d.rl.direct} />
          </View>
        )}
        {d.stock && (d.stock.handedBack || d.stock.lines.length > 0) && (
          <View style={[s.card, { gap: 6 }]}>
            <View style={[s.row, { justifyContent: 'space-between' }]}>
              <Text style={s.h2}>Stock on your van</Text>
              <Pill tone={d.stock.handedBack ? 'green' : 'blue'} text={d.stock.handedBack ? 'Handed back' : `${d.stock.total} packets`} />
            </View>
            {!d.stock.handedBack && <Text style={s.sub}>Estimated balance after deliveries and returns.</Text>}
            {d.stock.lines.map((line) => (
              <View key={line.key} style={[s.row, { paddingVertical: 4 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[s.t, { fontSize: 14 }]}>{line.name} <Text style={s.sub}>{packTag(line)}</Text></Text>
                  {!!line.pending && <Text style={s.sub}>{line.pending} on pending deliveries</Text>}
                  {!!line.unsellable && <Text style={[s.sub, { color: C.red }]}>{line.unsellable} damaged or leaked</Text>}
                </View>
                <Text style={[s.t, s.num]}>{line.good} good</Text>
              </View>
            ))}
          </View>
        )}
        {d.extras.length > 0 && (
          <View style={[s.card, { gap: 6, borderColor: '#BFD7EE' }]}>
            <Text style={s.h2}>Extra on your van</Text>
            {d.extras.map((x) => <View key={x.p.id} style={s.row}><Text style={[s.t, { flex: 1, fontSize: 14 }]}>{x.p.name} <Text style={s.sub}>{packTag(x.p)}</Text></Text><Text style={[s.t, s.num, { fontWeight: '800', color: C.blue }]}>{x.qty}</Text></View>)}
            <Text style={s.sub}>A shop on your list wants more: tap the shop and add it there. Another shop: sell it here.</Text>
            <Btn small icon="add-circle-outline" title="Sell extra to a shop" onPress={() => setSell(true)} />
          </View>
        )}
        {d.ask.length > 0 && (
          <View style={[s.card, { gap: 8, borderColor: '#F0D9A8' }]}>
            <View style={[s.row, { justifyContent: 'space-between' }]}>
              <Text style={[s.h2, { flex: 1 }]}>Orders: bill not made yet</Text>
              <Pill tone="butter" text={`${d.ask.length} shop${d.ask.length === 1 ? '' : 's'}`} />
            </View>
            <Text style={s.sub}>{d.ordConf && !d.ordConf.changed ? `Confirmed by ${d.ordConf.by || 'the office'}. ` : 'Not confirmed yet: may still change. '}The office makes the bills; then they move to your list below to mark delivered.</Text>
            {d.ask.map((r) => (
              <View key={r.id} style={{ gap: 2, borderTopWidth: 1, borderColor: C.line, paddingTop: 6 }}>
                <Text style={[s.t, { fontWeight: '700' }]} numberOfLines={1}>{r.name}</Text>
                {!!(r.area || r.route) && <Text style={s.sub}>{[r.area, r.route].filter(Boolean).join(' · ')}</Text>}
                <Text style={[s.t, { fontSize: 14 }]}>{r.lines.map((l) => `${pname(l)} × ${l.qty}`).join(', ')}</Text>
              </View>
            ))}
          </View>
        )}
        {!d.orders.length ? (d.ask.length ? null : <Empty icon="bicycle-outline" title="Nothing to deliver yet" hint="When the office gives you orders they show here (they sync by themselves; pull in More → Sync now if you are in a hurry)." />) : <>
          <View style={[s.card, { gap: 6 }]}>
            <View style={[s.row, { justifyContent: 'space-between' }]}>
              <Text style={s.h2}>{loadTitle}</Text>
              <Pill tone={done === d.orders.length ? 'green' : 'blue'} text={`${done}/${d.orders.length} shops done`} />
            </View>
            {(physicalLoad ? lrows : rows).map((r) => (
              <View key={r.key} style={[s.row, { justifyContent: 'space-between' }]}>
                <Text style={[s.t, { flex: 1, fontSize: 14 }]}>{r.name} <Text style={s.sub}>{packTag(r)}</Text></Text>
                <Text style={[s.sub, s.num]}>{r.loaded} {physicalLoad ? 'given' : 'planned'}</Text>
                {!!billRows.get(r.key)?.back && <Text style={[s.num, { color: C.red, fontWeight: '700', fontSize: 13 }]}>  {billRows.get(r.key)?.back} shops returned</Text>}
              </View>
            ))}
            {physicalLoad && d.rl.given && <Text style={[s.sub, { fontWeight: '700' }]}>Recorded by {d.rl.given.by || 'the stock point'} at {new Date(d.rl.given.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}</Text>}
            <LoadCheck rows={lrows} conf={d.conf} edit={edit} setEdit={setEdit} direct={d.rl.direct} />
            {done === d.orders.length && <Text style={[s.t, { color: C.green, fontWeight: '700' }]}>
              {d.stock?.total ? `All delivered. Hand over ${d.stock.total} packets at the Uttamam stock point.` : 'All deliveries recorded.'}
            </Text>}
          </View>
          {d.orders.map((o) => {
            const back = o.lines.reduce((a, l) => a + l.returned, 0);
            return (
              <Pressable key={o.id} onPress={() => (o.delivered_at ? navigation.navigate('Order', { id: o.id }) : setOpen(o))} style={[s.card, { gap: 4 }]}>
                <View style={[s.row, { justifyContent: 'space-between' }]}>
                  <Text style={[s.h2, { flex: 1 }]} numberOfLines={1}>{o.shop}</Text>
                  {o.delivered_at ? <Pill tone={back ? 'butter' : 'green'} text={back && back >= o.lines.reduce((a, l) => a + l.qty, 0) - 1e-9 ? 'Cancelled / all back' : back ? `Delivered, ${back} back` : o.note === db.VAN_NOTE ? 'Extra from van' : 'Delivered'} /> : <Pill text="To deliver" />}
                </View>
                <Text style={s.sub}>{[o.area, o.route].filter(Boolean).join(' · ')}</Text>
                <Text style={[s.t, { fontSize: 14 }]}>{o.lines.map((l) => `${pname(l)} × ${l.qty}`).join(', ')}</Text>
              </Pressable>
            );
          })}
        </>}
      </ScrollView>
      {open && me && <MarkSheet o={open} userId={me.id} onClose={() => setOpen(null)} />}
      {sell && <VanSaleSheet shops={d.shops} extras={d.extras} onClose={() => setSell(false)} />}
    </SafeAreaView>
  );
}

/** My load: the rider confirms what it received from the stock point, "Received all" or the quantities that differ (client 6-Dec-2026). */
function LoadCheck({ rows, conf, edit, setEdit, direct }: { rows: LoadRow[]; conf: ReturnType<typeof db.loadConfirm>; edit: Record<string, string> | null; setEdit: (e: Record<string, string> | null) => void; direct?: boolean }) {
  if (!rows.length) return null;
  // 1.46.0: a rider loading at the GCMMF godown counts what GCMMF put on the van against the bills
  const got = direct ? 'loaded by GCMMF' : 'received';
  const save = (got: (r: LoadRow) => number) => {
    try { db.confirmLoad(db.workDay(), rows.map((r) => ({ key: r.key, name: r.name, unit: r.unit, loaded: r.loaded, got: got(r) }))); setEdit(null); }
    catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  if (edit) return (
    <View style={{ gap: 6, borderTopWidth: 1, borderColor: C.line, paddingTop: 8 }}>
      <Text style={[s.t, { fontWeight: '800' }]}>{direct ? 'Type what GCMMF loaded on the van' : 'Type what you received'}</Text>
      {rows.map((r) => (
        <View key={r.key} style={[s.row, { gap: 8 }]}>
          <Text style={[s.t, { flex: 1, fontSize: 14 }]} numberOfLines={2}>{r.name} <Text style={s.sub}>{packTag(r)} · {r.loaded} {direct ? 'on the list' : 'loaded'}</Text></Text>
          <TextInput value={edit[r.key] ?? ''} onChangeText={(v) => setEdit({ ...edit, [r.key]: v.replace(/[^0-9.]/g, '') })} keyboardType="decimal-pad"
            style={{ width: 80, borderWidth: 1, borderColor: Number(edit[r.key]) !== r.loaded ? '#F0C9B8' : C.line, borderRadius: 10, padding: 8, textAlign: 'right', fontSize: 16, color: C.ink }} />
        </View>
      ))}
      <View style={s.row}>
        <Btn small kind="ghost" title="Cancel" onPress={() => setEdit(null)} style={{ flex: 1 }} />
        <Btn small kind="primary" icon="save-outline" title={direct ? 'Save the godown count' : 'Save what I received'} onPress={() => save((r) => Number(edit[r.key] ?? r.loaded))} style={{ flex: 2 }} />
      </View>
    </View>
  );
  const ok = conf && !conf.changed;
  return (
    <View style={{ gap: 6, borderTopWidth: 1, borderColor: C.line, paddingTop: 8 }}>
      {ok ? (
        <View style={{ gap: 2 }}>
          <Text style={[s.t, { fontWeight: '800', color: conf.diffs.length ? '#8A5A0B' : C.green }]}>
            {conf.diffs.length ? `Load ${direct ? 'counted' : 'confirmed'} with ${conf.diffs.length} difference${conf.diffs.length === 1 ? '' : 's'}` : direct ? 'Godown count ✓ all as listed' : 'Load received ✓ all as listed'} · {new Date(conf.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}
          </Text>
          {conf.diffs.map((x) => <Text key={x.key} style={s.sub}>{x.name} {x.unit}: {x.loaded} on the list, {x.got} {got} ({x.got > x.loaded ? '+' : ''}{Math.round((x.got - x.loaded) * 1000) / 1000})</Text>)}
          <Text onPress={() => setEdit(Object.fromEntries(rows.map((r) => [r.key, String(conf.lines.find((l) => l.key === r.key)?.got ?? r.loaded)])))} suppressHighlighting style={{ color: C.blue, fontWeight: '700', paddingTop: 2 }}>Change ›</Text>
        </View>
      ) : (
        <>
          <Text style={[s.t, { fontWeight: '800', color: '#8A5A0B' }]}>{conf?.changed ? 'Your load changed after you confirmed: check it again' : direct ? 'Count the load at the GCMMF godown before you leave' : 'Check the load before you leave'}</Text>
          <Btn icon="checkmark-done" kind="primary" title={direct ? 'GCMMF loaded all as listed ✓' : 'Received all ✓'} onPress={() => save((r) => r.loaded)} />
          <Btn icon="create-outline" kind="ghost" title={direct ? 'GCMMF loaded a different quantity' : 'Some quantity is different'} onPress={() => setEdit(Object.fromEntries(rows.map((r) => [r.key, String(r.loaded)])))} />
        </>
      )}
    </View>
  );
}

/** Rider reminder (client 6-Dec-2026): shops not marked delivered yet; location sharing stays on until every shop is marked. */
export function NotMarked({ shops, onPress }: { shops: string[]; onPress?: () => void }) {
  if (!shops.length) return null;
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={[s.card, s.row, { gap: 10, backgroundColor: '#FFF6E5', borderColor: '#F2D9A6' }]} accessibilityRole={onPress ? 'button' : undefined}>
      <Ionicons name="alert-circle" size={24} color="#8A5A0B" />
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 16, fontWeight: '800', color: '#8A5A0B' }}>{shops.length} shop{shops.length === 1 ? '' : 's'} not marked delivered</Text>
        <Text style={s.sub} numberOfLines={3}>{shops.join(', ')}</Text>
        <Text style={[s.sub, { fontSize: 12 }]}>Mark each shop when done: location sharing (battery) stays on until all are marked.</Text>
      </View>
      {onPress ? <Text style={{ color: C.blue, fontWeight: '700' }}>Open ›</Text> : null}
    </Pressable>
  );
}

/** A shop not on my list buys from the extra on my van (client 7-Dec-2026). */
function VanSaleSheet({ shops, extras: available, onClose }: { shops: db.RetailerRow[]; extras: VanExtra[]; onClose: () => void }) {
  const [extras] = useState(available);
  const [find, setFind] = useState('');
  const [shop, setShop] = useState<db.RetailerRow | null>(null);
  const [n, setN] = useState<ExtraInputs>({});
  const lines = extraLines(extras, n);
  const total = lines?.reduce((a, line) => a + line.qty, 0) ?? 0;
  const found = find.trim() ? shops.filter((r) => `${r.name} ${r.area} ${r.code}`.toLowerCase().includes(find.trim().toLowerCase())).slice(0, 6) : [];
  const save = () => {
    if (!shop || !lines?.length) return;
    try { db.vanSale(shop.id, lines); onClose(); }
    catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  return (
    <Sheet visible onClose={onClose} title="Sell extra to a shop">
      {!shop ? <>
        <TextInput value={find} onChangeText={setFind} placeholder="Shop name or area" placeholderTextColor={C.sub} autoFocus
          style={{ borderWidth: 1, borderColor: C.line, borderRadius: 10, padding: 10, fontSize: 16, color: C.ink }} />
        {found.map((r) => <Pressable key={r.id} onPress={() => setShop(r)} style={{ paddingVertical: 10, borderBottomWidth: 1, borderColor: C.line }}><Text style={s.t}>{r.name} <Text style={s.sub}>{r.area}</Text></Text></Pressable>)}
      </> : <>
        <Pressable onPress={() => setShop(null)}><Text style={[s.t, { fontWeight: '800' }]}>{shop.name} <Text style={s.sub}>· change</Text></Text></Pressable>
        <ScrollView style={{ maxHeight: 320 }} keyboardShouldPersistTaps="handled">
          <ExtraPacketInputs extras={extras} values={n} onChange={setN} />
        </ScrollView>
        <Btn icon="checkmark-done" kind="primary" title={`Delivered ${total} extra to ${shop.name}`} disabled={!total} onPress={save} />
        <Text style={s.sub}>A bill is made for {shop.name} at its rate and added to its due.</Text>
      </>}
    </Sheet>
  );
}

/** Ops / stock point: each rider's load check for the day. */
export function LoadChecks({ list }: { list: ReturnType<typeof db.loadChecks> }) {
  if (!list.length) return null;
  return (
    <View style={[s.card, { gap: 4 }]}>
      <Text style={s.h2}>Loads received by riders</Text>
      {list.map((x) => {
        const c = x.c, ok = c && !c.changed;
        return (
          <View key={x.uid} style={{ paddingVertical: 4, borderTopWidth: 1, borderColor: C.line, gap: 2 }}>
            <View style={s.row}>
              <Text style={[s.t, { flex: 1, fontWeight: '700' }]}>{x.name}{x.routes.length ? <Text style={s.sub}> · {x.routes.join(', ')}</Text> : null}</Text>
              <Text style={{ fontWeight: '800', fontSize: 13, color: !ok ? C.sub : c!.diffs.length ? '#8A5A0B' : C.green }}>
                {!c ? (x.direct ? 'not counted at godown' : 'rider not confirmed') : c.changed ? 'load changed: not re-confirmed' : c.diffs.length ? `${c.diffs.length} different` : x.direct ? 'godown count matches ✓' : 'received all ✓'}
              </Text>
            </View>
            <Text style={s.sub}>{x.direct ? `Loads at the GCMMF godown${x.given ? ` · bills made ${new Date(x.given.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}` : ''} · ${x.packets} packets` : x.given ? `${x.given.typed ? 'Load typed' : 'Bills made, load not typed yet'} ${new Date(x.given.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}${x.given.by ? ` by ${x.given.by}` : ''} · ${x.packets} packets` : 'Load not typed yet'}</Text>
            {x.extra.length > 0 && <Text style={[s.sub, { color: C.blue }]}>Extra on the van (no bill yet): {x.extra.map((e) => `${e.name} ${e.unit} ${e.qty}`).join(', ')}</Text>}
            {ok && c!.diffs.map((d) => <Text key={d.key} style={[s.sub, { color: '#8A5A0B' }]}>{d.name} {d.unit}: {d.loaded} {x.direct ? 'billed' : 'given'}, {d.got} {x.direct ? 'loaded by GCMMF' : 'received'} ({d.got > d.loaded ? '+' : ''}{Math.round((d.got - d.loaded) * 1000) / 1000})</Text>)}
          </View>
        );
      })}
    </View>
  );
}

type ExtraInputs = Record<number, string>;
function extraLines(extras: VanExtra[], values: ExtraInputs): db.BillLine[] | null {
  const lines: db.BillLine[] = [];
  for (const { p, qty } of extras) {
    const typed = Number(values[p.id] ?? '');
    if (!Number.isFinite(typed) || typed < 0 || typed > qty) return null;
    if (typed > 0) lines.push({ product: p, qty: typed });
  }
  return lines;
}

function ExtraPacketInputs({ extras, values, onChange }: { extras: VanExtra[]; values: ExtraInputs; onChange: (value: ExtraInputs) => void }) {
  return extras.map(({ p, qty }) => {
    const value = values[p.id] ?? '';
    const number = Number(value) || 0;
    const step = (delta: number) => onChange({ ...values, [p.id]: String(Math.round(Math.min(qty, Math.max(0, number + delta)) * 1000) / 1000) });
    return (
      <View key={p.id} style={[s.row, { paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }]}>
        <View style={{ flex: 1 }}>
          <Text style={s.t}>{p.name} <Text style={s.sub}>{packTag(p)}</Text></Text>
          <Text style={[s.sub, Number(value) > qty && { color: C.red }]}>Up to {qty} extra on the van</Text>
        </View>
        <Stepper value={number} label={`extra ${p.name}`} onMinus={() => step(-1)} onPlus={() => step(1)}
          input={<TextInput value={value} onChangeText={(v) => {
            const next = v.replace(',', '.');
            if (/^\d*(?:\.\d{0,3})?$/.test(next)) onChange({ ...values, [p.id]: next });
          }} keyboardType="decimal-pad" placeholder="0" placeholderTextColor={C.sub}
            accessibilityLabel={`Extra packets for ${p.name}`} selectTextOnFocus
            style={{ width: 58, borderWidth: 1, borderColor: C.line, borderRadius: 10, padding: 8, textAlign: 'center', fontSize: 16, color: C.ink }} />} />
      </View>
    );
  });
}

export function MarkSheet({ o, userId, onClose }: { o: db.DispatchOrder; userId: number; onClose: () => void }) {
  const [extras] = useState(vanExtras);
  const [typed] = useState(() => !!db.loadGiven(db.workDay(), userId)?.typed);
  const [kept, setKept] = useState<Record<number, number>>(() => Object.fromEntries(o.lines.map((l) => [l.id, l.left])));
  const back = o.lines.reduce((a, l) => a + l.left - kept[l.id], 0);
  const [more, setMore] = useState<ExtraInputs>({});
  const originalLineByProduct = new Map(o.lines.filter((l) => l.left > 0 && l.product_id != null).reverse().map((l) => [l.product_id, l.id]));
  const add = extraLines(extras, more);
  const moreN = add?.reduce((a, line) => a + line.qty, 0) ?? 0;
  const [busy, setBusy] = useState(false);
  const save = async (cancel = false) => {
    if (!cancel && !add) return Alert.alert('Check extra packets', 'Enter a quantity between zero and the extra stock available on the van.');
    setBusy(true);
    try {
      const pos = await track.stampPosition();
      const latest = db.orderLines(o.id);
      if (latest.length !== o.lines.length || latest.some((line, i) => line.id !== o.lines[i].id || line.left !== o.lines[i].left)) {
        onClose();
        Alert.alert('Bill changed', 'Open the bill again and check the quantities before marking it delivered.');
        return;
      }
      db.markDelivered(o.id, cancel ? Object.fromEntries(o.lines.map((l) => [l.id, 0])) : kept,
        userId, pos, cancel ? db.CANCELLED : db.UNSOLD, cancel ? [] : add ?? []);
      onClose();
    } catch (e: any) { Alert.alert('Could not save', e.message); } finally { setBusy(false); }
  };
  const cancelAll = () => Alert.alert('Order cancelled?', `${o.shop} cancelled the whole order: everything comes back to the Uttamam stock point and the shop is not charged.`,
    [{ text: 'No', style: 'cancel' }, { text: 'Yes, cancelled', style: 'destructive', onPress: () => save(true) }]);
  return (
    <Sheet visible onClose={onClose} title={o.shop}>
      <Text style={s.sub}>Set how many the shop kept. Use + to add extra packets available on the van. Bring back any packets the shop did not take.</Text>
      <ScrollView style={{ maxHeight: 340 }} keyboardShouldPersistTaps="handled">
        {o.lines.filter((l) => l.left > 0).map((l) => {
          const pid = l.product_id;
          const canAddHere = pid != null && originalLineByProduct.get(pid) === l.id;
          const available = canAddHere ? extras.find((item) => item.p.id === pid)?.qty ?? 0 : 0;
          const extra = canAddHere ? Number(more[pid] ?? 0) || 0 : 0;
          const keptQty = kept[l.id];
          const step = (delta: -1 | 1) => {
            if (delta > 0 && keptQty >= l.left) {
              if (pid != null && extra < available) {
                setMore((values) => ({ ...values, [pid]: String(Math.min(available, Math.round((extra + 1) * 1000) / 1000)) }));
              } else {
                Alert.alert('Extra stock', available > 0
                  ? `All ${available} extra ${pname(l)} available on your van have been added.`
                  : `No extra ${pname(l)} ${typed ? 'is available after reserving pending deliveries. Check your saved van load.' : 'can be added: your load is not typed yet today. Ask the stock point or ops to type it, then try again.'}`);
              }
              return;
            }
            if (delta < 0 && pid != null && extra > 0) {
              setMore((values) => ({ ...values, [pid]: String(Math.max(0, Math.round((extra - 1) * 1000) / 1000)) }));
              return;
            }
            setKept((values) => ({ ...values, [l.id]: Math.min(l.left, Math.max(0, values[l.id] + delta)) }));
          };
          return (
            <View key={l.id} style={[s.row, { paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }]}>
              <View style={{ flex: 1 }}>
                <Text style={s.t}>{l.name} <Text style={s.sub}>{packTag(l)}</Text></Text>
                <Text style={s.sub}>Billed {l.left}{l.left - keptQty ? ` · ${l.left - keptQty} back` : ''}{extra ? ` · ${extra} extra added` : ''}</Text>
              </View>
              <Stepper label={l.name} value={Math.round((keptQty + extra) * 1000) / 1000} onMinus={() => step(-1)} onPlus={() => step(1)} />
            </View>
          );
        })}
        <Text style={[s.label, { marginTop: 10 }]}>Extra packets delivered</Text>
        {!typed && <Text style={[s.sub, { color: C.red }]}>Your load is not typed yet today, so the app knows only the billed packets and what shops gave back. To give more, ask the stock point or ops to type your load.</Text>}
        {extras.length ? <ExtraPacketInputs extras={extras} values={more} onChange={setMore} />
          : typed ? <Text style={s.sub}>No extra stock is available on this van. Ask the stock point to check the saved load.</Text> : null}
      </ScrollView>
      <Btn icon="checkmark-done" kind={back ? 'butter' : 'primary'} busy={busy} title={`${back ? `Delivered (${back} back as unsold)` : 'Delivered all'}${moreN ? ` + ${moreN} extra` : ''}`} onPress={() => save()} />
      <Btn icon="close-circle-outline" kind="danger" busy={busy} title="Shop cancelled the order" onPress={cancelAll} />
    </Sheet>
  );
}
