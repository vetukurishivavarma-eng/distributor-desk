import React, { useMemo, useRef, useState } from 'react';
import { ScrollView, Text, View, Pressable, TextInput, Switch, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import DateBar from './DateBar';
import { C, s, useData, Btn, Pill, Empty, ask } from '../ui';
import { inr, round2, creditOver, routeToday, linesFrom, dayStart, WEEKDAYS, packTag } from '../logic';
import { Chip } from './Retailers';
import { makeBillsFlow } from './Requests';

/** Today's beat: shops on the chosen route due today, in visit order, with what they owe and today's order (1.39.6). */
export default function Route({ navigation, route: nav }: any) {
  const [d] = useData(() => {
    const rs = db.retailers();
    let routes = db.routes();
    if (db.isDelivery()) { // a delivery login: only the routes of the shops on the orders given to it today
      const mine = db.myShops(db.workDay()), mr = new Set(rs.filter((r) => mine.has(r.id)).map((r) => r.route));
      routes = routes.filter((r) => mr.has(r));
    }
    // 1.39.6 (client 7-Dec-2026): each shop shows TODAY's order (no standing orders), and bills are made from those orders
    const day = db.workDay(), names = new Map(db.products().map((p) => [p.id, p.name]));
    const today = new Map<number, { none: boolean; lines: { name: string; qty: number }[] }>();
    for (const x of db.dayRequests(day)) {
      const t = today.get(x.id) ?? { none: false, lines: [] };
      if (x.none) t.none = true;
      for (const l of x.lines) if (l.qty > 0) { const nm = names.get(l.product_id!) ?? '?', o = t.lines.find((y) => y.name === nm); if (o) o.qty += l.qty; else t.lines.push({ name: nm, qty: l.qty }); }
      if (t.lines.length) t.none = false;
      today.set(x.id, t);
    }
    const live = dayStart(day) === dayStart(Date.now());
    const toBill = live && db.isOps() ? db.billPlan(day).bills.length + db.billMismatches(day).filter((x) => !x.delivered).length : 0;
    return { rs, routes, today, toBill, day, done: db.orderedOn(day) };
  });
  const [pick, setPick] = useState<string>(nav?.params?.route ?? ''); // opened from a van on Stock points
  const route = d.routes.includes(pick) ? pick : d.routes[0] ?? '';
  const now = db.workDay() + 12 * 3600e3; // the working date (Tally style), noon
  const shops = routeToday(d.rs, route, now);
  const due = shops.reduce((a, r) => a + Math.max(0, r.due), 0);

  if (!d.routes.length) return (
    <View style={s.screen}>
      <Empty icon="map-outline" title={db.isDelivery() ? 'No route for you today' : 'No routes yet'} hint={db.isDelivery() ? 'When the office gives you orders, your route shows here.' : "Open a retailer, tap edit, and fill Route / beat, Stop no. and delivery days. Shops with the same route name form one beat."} />
    </View>
  );

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        <DateBar />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {d.routes.map((r) => <Chip key={r} on={route === r} text={r} onPress={() => setPick(r)} />)}
        </ScrollView>
        <View style={[s.card, { backgroundColor: C.blue, borderColor: C.blue, gap: 2 }]}>
          <Text style={[s.label, { color: '#BFD3E6' }]}>{WEEKDAYS[new Date(now).getDay()]} · {route}</Text>
          <Text style={[{ fontSize: 26, fontWeight: '800', color: '#fff' }, s.num]}>{shops.length} shops · {inr(due)} due</Text>
          <Text style={{ color: '#BFD3E6' }}>{shops.filter((r) => d.today.get(r.id)?.lines.length).length} shops ordered today · {shops.filter((r) => d.done.has(r.id)).length} bills made</Text>
        </View>
        <Btn small kind="ghost" icon="map-outline" title={`Route map & fastest order: ${route}`} onPress={() => navigation.navigate('RoutePlan', { route })} />
        {d.toBill > 0 && <Btn kind="butter" icon="receipt-outline" title={`Make today's bills from the orders (${d.toBill} shops, all vans)`} onPress={() => makeBillsFlow(d.day)} />}
        {shops.length === 0 && <Text style={s.sub}>No shop on this route is set for today.</Text>}
        {shops.map((r, i) => {
          const t = d.today.get(r.id);
          const done = d.done.has(r.id);
          return (
            <Pressable key={r.id} onPress={() => navigation.navigate('Retailer', { id: r.id })} style={[s.card, s.row, { paddingVertical: 10, opacity: done ? 0.6 : 1 }]}>
              <View style={{ width: 30, height: 30, borderRadius: 99, backgroundColor: done ? C.greenSoft : C.butterSoft, alignItems: 'center', justifyContent: 'center' }}>
                {done ? <Ionicons name="checkmark" size={18} color={C.green} /> : <Text style={{ fontWeight: '800', color: '#8A5A0B' }}>{r.route_seq || i + 1}</Text>}
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={s.t} numberOfLines={1}>{r.name}</Text>
                <Text style={s.sub} numberOfLines={2}>{t?.lines.length ? "Today's order: " + t.lines.map((l) => `${l.name} × ${l.qty}`).join(', ') : t?.none ? 'No order today' : 'No order for today yet'}</Text>
                <View style={[s.row, { gap: 6 }]}>
                  {r.due > 0 && <Pill tone="red" text={'Due ' + inr(r.due)} />}
                  {r.crates > 0 && <Pill tone="butter" text={`${r.crates} crates`} />}
                </View>
              </View>
              {db.isOps() && <Pressable onPress={() => navigation.navigate('NewOrder', { request: d.day, retailerId: r.id, order: 1 })} hitSlop={8} accessibilityLabel={'Modify order for ' + r.name}
                style={{ padding: 9, borderRadius: 10, backgroundColor: C.blueSoft }}><Ionicons name="create-outline" size={20} color={C.blue} /></Pressable>}
            </Pressable>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}

/** One screen to review and edit every shop's standing order for today, then save them all as real orders. */
export function RouteOrders({ navigation, route: nav }: any) {
  const [d] = useData(() => {
    const done = db.orderedOn(db.workDay()), ps = db.activeProducts();
    // the working date's weekday (like Today's route); shops that already have a bill that day are left out (no double bills)
    const shops = routeToday(db.retailers(), nav.params.route, db.workDay() + 12 * 3600e3).filter((r) => !done.has(r.id));
    // what the shop asked for that day (request) comes first, else its standing order
    // all of the shop's orders for the day added together (order 1 taken the night before + its new orders), else its standing order
    return { ps, shops: shops.map((r) => { const wd = db.workDay(); return { r, req: db.requestOf(r.id, wd).length > 0 || db.nextOrderNo(r.id, wd) > 2, lines: linesFrom(db.dayOrderOf(r.id, wd), ps) }; }).filter((x) => x.lines.length) };
  });
  // qty[rid][pid] as typed; off = shops left out of this run
  const [qty, setQty] = useState<Record<number, Record<number, string>>>(() =>
    Object.fromEntries(d.shops.map((x) => [x.r.id, Object.fromEntries(x.lines.map((l) => [l.product.id, String(l.qty)]))])));
  const [off, setOff] = useState<Record<number, boolean>>({});
  const [busy, setBusy] = useState(false);

  const batch = useMemo(() => d.shops.map((x) => {
    const own = db.ratesOf(x.r.id); // this shop's own rates (the bill uses them too)
    const lines = x.lines.map((l) => ({ product: l.product, qty: Math.max(0, Number(qty[x.r.id]?.[l.product.id]) || 0) })).filter((l) => l.qty > 0);
    return { r: x.r, lines, total: round2(lines.reduce((a, l) => a + l.qty * (own.get(l.product.id) ?? l.product.price), 0)) };
  }), [d, qty]);
  const chosen = batch.filter((b) => !off[b.r.id] && b.lines.length);
  const total = round2(chosen.reduce((a, b) => a + b.total, 0));

  const saving = useRef(false); // a fast double tap must not make every bill twice
  const save = async () => {
    if (saving.current) return;
    saving.current = true;
    try { await saveOnce(); } finally { saving.current = false; }
  };
  const saveOnce = async () => {
    if (db.morningCheckPending() && !(await ask(`${db.returnStock()} not typed`, db.morningWarn(), 'Bill anyway'))) return;
    let go = chosen;
    const over = go.filter((b) => creditOver(b.r.due, b.total, b.r.credit_limit) > 0);
    if (over.length) {
      const names = over.map((b) => `${b.r.name}: due would be ${inr(b.r.due + b.total)} (limit ${inr(b.r.credit_limit)})`).join('\n');
      if (!db.isAdmin()) {
        if (!(await ask('Over credit limit', names + '\n\nThese shops will be skipped. Admin can override (More -> Admin).', 'Skip them'))) return;
        go = go.filter((b) => !over.includes(b));
      } else if (!(await ask('Over credit limit', names + '\n\nOverride as admin and include them?', 'Override'))) return;
    }
    const need = new Map<number, { p: db.Product; q: number }>();
    for (const b of go) for (const l of b.lines) need.set(l.product.id, { p: l.product, q: (need.get(l.product.id)?.q ?? 0) + l.qty });
    const short = db.isWorkToday() ? [...need.values()].filter((n) => n.q > n.p.stock) : []; // a past day's bills: never blocked by today's stock
    // stock never goes below 0: the standing orders together can only take what is in stock
    if (short.length) return Alert.alert('Not enough stock', short.map((n) => `${n.p.name}: these bills need ${n.q}, in stock ${Math.max(0, n.p.stock)}`).join('\n')
      + '\n\nAdd the GCMMF bill to stock first, or lower the quantities / switch shops off.');
    if (!go.length) return;
    setBusy(true);
    try {
      db.placeOrders(go.map((b) => ({ retailerId: b.r.id, lines: b.lines })), 'Standing order');
      Alert.alert('Orders saved', `${go.length} orders, ${inr(round2(go.reduce((a, b) => a + b.total, 0)))}. Stock updated.`);
      navigation.goBack();
    } catch (e: any) { Alert.alert('Could not save orders', e.message); setBusy(false); }
  };

  if (!d.shops.length) return <View style={s.screen}><Empty icon="repeat-outline" title="Nothing to make" hint="Every shop on this route already has an order today, or has no standing order set." /></View>;

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <Text style={s.sub}>Edit any quantity (0 removes the item) or switch a shop off. Nothing is saved until you tap Save.</Text>
        {batch.map(({ r, lines, total: t }) => {
          const on = !off[r.id];
          const over = creditOver(r.due, t, r.credit_limit);
          return (
            <View key={r.id} style={[s.card, { gap: 6, opacity: on ? 1 : 0.5 }]}>
              <View style={s.row}>
                <View style={{ flex: 1 }}>
                  <Text style={s.h2} numberOfLines={1}>{r.name}</Text>
                  <Text style={s.sub}>{inr(t)} · due {inr(r.due)}</Text>
                </View>
                {over > 0 && <Pill tone="red" text="Over limit" />}
                <Switch value={on} onValueChange={(v) => setOff({ ...off, [r.id]: !v })} trackColor={{ true: C.blue }} thumbColor="#fff" />
              </View>
              {on && d.shops.find((x) => x.r.id === r.id)!.lines.map((l) => (
                <View key={l.product.id} style={[s.row, { borderTopWidth: 1, borderColor: C.line, paddingTop: 6 }]}>
                  <Text style={[s.t, { flex: 1 }]} numberOfLines={1}>{l.product.name} <Text style={s.sub}>{packTag(l.product)}</Text></Text>
                  <TextInput value={qty[r.id]?.[l.product.id] ?? ''} keyboardType="decimal-pad" selectTextOnFocus
                    onChangeText={(v) => setQty({ ...qty, [r.id]: { ...qty[r.id], [l.product.id]: v.replace(/[^0-9.]/g, '') } })}
                    style={{ minWidth: 56, textAlign: 'center', fontSize: 17, fontWeight: '700', color: C.ink, paddingVertical: 4, borderBottomWidth: 2, borderColor: C.butter }} />
                </View>
              ))}
              {on && !lines.length && <Text style={s.sub}>All quantities are 0, this shop is skipped.</Text>}
            </View>
          );
        })}
      </ScrollView>
      <View style={[s.row, { backgroundColor: C.card, borderTopWidth: 1, borderColor: C.line, padding: 14 }]}>
        <View style={{ flex: 1 }}>
          <Text style={s.sub}>{chosen.length} orders</Text>
          <Text style={[s.h1, s.num, { fontSize: 24 }]}>{inr(total)}</Text>
        </View>
        <Btn icon="checkmark-done" title="Save all" disabled={!chosen.length} busy={busy} onPress={save} />
      </View>
    </SafeAreaView>
  );
}
