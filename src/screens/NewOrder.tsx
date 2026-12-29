import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Text, View, Pressable, TextInput, Alert, Platform, Keyboard, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import * as cloud from '../cloud';
import { WhoList } from './Dispatch';
import { C, s, useData, Btn, Search, Empty, Pill, ask, Sheet, Field } from '../ui';
import { indentSums, inr, round2, creditOver, linesFrom, groupOf, pointOf, MAIN_POINT, pname, packTag } from '../logic';

export default function NewOrder({ navigation, route }: any) {
  const [rid, setRid] = useState<number | undefined>(route.params?.retailerId);
  const [q, setQ] = useState('');
  const [qty, setQty] = useState<Record<number, number>>({});
  const [note, setNote] = useState('');
  const [onlyCart, setOnlyCart] = useState(false);
  const [prefilled, setPrefilled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cr, setCr] = useState({ given: '', taken: '' });
  const [data] = useData(() => ({ rs: db.retailers(), ps: db.activeProducts(), own: rid ? db.ratesOf(rid) : new Map<number, number>() }), [rid]);
  const [billRate, setBillRate] = useState<Record<number, number>>({}); // rate changed for this bill only
  const [rateFor, setRateFor] = useState<db.Product | null>(null);
  const rateOf = (p: db.Product) => billRate[p.id] ?? data.own.get(p.id) ?? p.price;
  const shop = data.rs.find((r) => r.id === rid);
  // request mode: a shop's request for a delivery day (taken the day before, goes into the GCMMF indent); not a bill either
  const reqDay: number | undefined = route.params?.request;
  // which order of that day: 1 = taken the night before; 2, 3... = new orders kept apart; 'new' = add one more (client 6-Dec-2026)
  const orderNo: number | 'new' = route.params?.order ?? 1;
  const standingMode = !!route.params?.standing || reqDay != null; // editing the shop's standing order / request, not placing a bill
  const [prefillFrom, setPrefillFrom] = useState<'request' | 'standing'>('standing');
  // Sold at the Uttamam stock point (the shop collects it there) or sent on the shop's van. Home's "Sale at Uttamam stock point" starts on the Uttamam stock point.
  const [atPoint, setAtPoint] = useState<boolean>(!!route.params?.counter);
  // 24-Dec-2026: a new order after the vans are done goes to anyone: a rider, ops, admin (null = the rider of the shop's route)
  const deliver = !!route.params?.deliver && !standingMode;
  const [who, setWho] = useState<cloud.Deliverer | null>(null);
  const [people, setPeople] = useState<cloud.Deliverer[]>(cloud.cachedDeliverers);
  const [pickWho, setPickWho] = useState(false);
  // the route's rider has left: a new order (typed here or in Today's orders) waits under Orders to load; its rider is chosen at loading
  const gone = useMemo(() => (rid && db.isOps() && !route.params?.standing && (reqDay == null || (orderNo === 'new' && reqDay === db.workDay())) ? db.riderGone(rid) : null), [rid, data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!route.params?.standing) cloud.deliverers().then(setPeople).catch(() => {}); if (deliver) navigation.setOptions({ title: 'New order to deliver' }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // 25-Dec-2026 ("option to choose already products in stock without much effort"): goods leaving today are picked from what is in stock;
  // an order for another day (or order 1) shows every product
  const leavesToday = !route.params?.standing && (reqDay == null ? db.isWorkToday() : orderNo === 'new' && reqDay === db.workDay());
  const [inStock, setInStock] = useState(leavesToday);
  const van = shop ? pointOf(shop.route) : MAIN_POINT; // MAIN_POINT = shop has no van route: always a Uttamam stock point sale
  const saved = useMemo(() => rid ? { standing: reqDay != null && orderNo === 1 ? db.carriedOrderOf(rid, reqDay).lines : db.standingOf(rid), /* 1.39.1: order 1 starts from the shop's last order */ last: db.lastOrderOf(rid), request: reqDay != null ? (orderNo === 'new' ? [] : db.requestOf(rid, reqDay, orderNo))
    : db.dayOrderOf(rid, db.workDay(), db.lastBillAt(rid, db.workDay())) } : null, [rid]); // a bill: all that day's orders (only new ones once billed) // eslint-disable-line react-hooks/exhaustive-deps
  // what is typed in each quantity box, as typed ("1.", "" ...): the number pad only, no + / - buttons (client 5-Dec-2026)
  const [typed, setTyped] = useState<Record<number, string>>({});
  const fill = (from: db.Saved[]) => { setTyped({}); setQty(Object.fromEntries(linesFrom(from, data.ps).map((l) => [l.product.id, l.qty]))); };
  useEffect(() => {
    if (reqDay != null) navigation.setOptions({ title: `${orderNo === 'new' ? 'New order' : orderNo > 1 ? `New order ${orderNo - 1}` : 'Order'} for ${new Date(reqDay).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}` });
    else if (standingMode) navigation.setOptions({ title: 'Standing order' });
    // the shop's request for this day comes first (what they asked for), else its standing order; type over any quantity, or Clear
    if (saved && saved.request.length) { fill(saved.request); setPrefillFrom('request'); setPrefilled(reqDay == null); }
    else if (reqDay != null && orderNo !== 1) { /* a new order starts empty: only what is added now */ }
    else if (deliver) { /* a new order: only what is typed now */ }
    else if (saved && (standingMode || route.params?.fill === 'standing' || saved.standing.length)) { fill(saved.standing); setPrefillFrom('standing'); setPrefilled(saved.standing.length > 0 && !standingMode); }
  }, [saved]); // eslint-disable-line react-hooks/exhaustive-deps
  // 1.46.40: the coming day's indent beside the order being typed, with what is typed now counted in
  const plan = useMemo(() => (reqDay != null && reqDay > db.workDay() && db.isOps() ? { rows: db.indentPlan(reqDay), was: orderNo === 'new' ? [] : db.dayRequests(reqDay).find((r) => r.id === rid && r.n === orderNo)?.lines ?? [] } : null), [data, reqDay]); // eslint-disable-line react-hooks/exhaustive-deps
  const usual = useMemo(() => new Set([...(saved?.standing ?? []), ...(saved?.last ?? [])].map((l) => l.product_id)), [saved]);

  const lines = data.ps.filter((p) => qty[p.id] > 0).map((p) => ({ product: p, qty: qty[p.id], price: rateOf(p) }));
  const total = round2(lines.reduce((a, l) => a + l.qty * l.price, 0));
  const ql = q.trim().toLowerCase();

  const list = useMemo(() => {
    if (!shop) return data.rs.filter((r) => !db.isRetailCustomer(r)).filter((r) => !ql || r.name.toLowerCase().includes(ql) || r.area.toLowerCase().includes(ql) || r.phone.includes(ql));
    const ps = data.ps.filter((p) => onlyCart ? qty[p.id] > 0 : inStock && !ql ? p.stock > 0 || typed[p.id] != null || qty[p.id] > 0 : (!!ql || groupOf(p.category) === 'fresh' || p.stock > 0 || usual.has(p.id))
      && (!ql || p.name.toLowerCase().includes(ql) || p.code.toLowerCase().includes(ql) || p.category.toLowerCase().includes(ql)));
    // one list (25-Dec-2026: "stock is showing in milk and some in dairy"): this shop's usual products on top, like the item rows of a Tally
    // voucher; then, on a bill, what is in stock; milk & curd before packaged dairy (1,400+ items: only those in stock, search finds the rest)
    const rank = (p: db.Product) => (!ql && usual.has(p.id) ? 0 : reqDay == null && !standingMode && !(p.stock > 0) ? 3 : groupOf(p.category) === 'fresh' ? 1 : 2);
    return ps.map((p) => ({ p, r: rank(p) })).sort((a, b) => a.r - b.r).map((x) => x.p);
  }, [shop, data, ql, onlyCart, qty, typed, inStock, usual, reqDay, standingMode]);

  const set = (id: number, n: number) => setQty((m) => ({ ...m, [id]: Math.max(0, Math.round(n * 1000) / 1000) }));
  const typeQty = (id: number, v: string) => { const c = v.replace(/[^0-9.]/g, ''); setTyped((m) => ({ ...m, [id]: c })); set(id, Number(c) || 0); };

  // 1.39.4 (client photo: with the number pad open the product list had no room left): while the keyboard is up, only the shop
  // name, the search and the product boxes show; the help text, tabs and the bottom bar come back when it closes
  const [kb, setKb] = useState(false);
  useEffect(() => { const a = Keyboard.addListener('keyboardDidShow', () => setKb(true)), b = Keyboard.addListener('keyboardDidHide', () => setKb(false)); return () => { a.remove(); b.remove(); }; }, []);
  // 1.39.2 (client: "after typing in 1 box it is not going to next one"): Next on the keyboard goes to the next product's box
  const boxes = useRef(new Map<number, TextInput | null>()), listRef = useRef<FlatList<db.Product>>(null);
  const goNext = (i: number) => {
    const next = (list as db.Product[])[i + 1];
    if (!next) { boxes.current.get((list as db.Product[])[i]?.id)?.blur(); Keyboard.dismiss(); return; }
    const box = boxes.current.get(next.id);
    if (box) { box.focus(); listRef.current?.scrollToIndex({ index: i + 1, viewPosition: 0.35, animated: true }); return; }
    listRef.current?.scrollToIndex({ index: i + 1, viewPosition: 0.35, animated: false });
    setTimeout(() => boxes.current.get(next.id)?.focus(), 120);
  };
  const placing = useRef(false); // a fast double tap must not make the same bill twice
  const place = async (w: db.Who | null = who) => {
    if (placing.current) return;
    placing.current = true;
    try { await placeOnce(w); } finally { placing.current = false; }
  };
  const late = deliver || (!!gone && !atPoint);
  const placeOnce = async (chosen: db.Who | null) => {
    const who = chosen ?? (late ? db.AT_LOADING : null);
    if (!atPoint && van !== MAIN_POINT && db.morningCheckPending() && !(await ask(`${db.returnStock()} not typed`, db.morningWarn(), 'Bill anyway'))) return;
    // the shop's standing order may already have been billed (Today's route -> standing orders): don't make a second bill by mistake
    const prev = db.billsOn(shop!.id, db.workDay());
    if (prev.length && !who && !(await ask(`${shop!.name} already has a bill`, `${prev.map((o) => `Bill #${o.id} · ${inr(o.total)}`).join('\n')}\n\non this day. Make another bill?`, 'Make another'))) return;
    const over = creditOver(shop!.due, total, shop!.credit_limit);
    if (over) {
      const msg = `Credit limit ${inr(shop!.credit_limit)}. This order takes the due to ${inr(shop!.due + total)}, ${inr(over)} over the limit.`;
      if (db.isStockUser()) return Alert.alert('Over credit limit', `${shop!.name} is over its credit limit. Ask an admin to place this order.`);
      if (!db.isAdmin()) return Alert.alert('Over credit limit', msg + '\n\nCollect a payment first, or ask an admin to place the order.');
      if (!(await ask('Over credit limit', msg + '\n\nOverride as admin?', 'Override'))) return;
    }
    const short = db.isWorkToday() ? lines.filter((l) => l.qty > l.product.stock) : []; // a past day's bill: never blocked by today's stock
    // stock never goes below 0: bill only what is in stock (add the GCMMF bill to stock first)
    if (short.length) return Alert.alert('Not enough stock', short.map((l) => `${l.product.name}: on this bill ${l.qty}, in stock ${Math.max(0, l.product.stock)}`).join('\n')
      + '\n\nAdd the GCMMF bill to stock first, or bill less.');
    setBusy(true);
    try {
      const id = db.placeOrder(shop!.id, lines, note.trim(), { given: Math.max(0, Math.round(Number(cr.given) || 0)), taken: Math.max(0, Math.round(Number(cr.taken) || 0)) },
        !who && atPoint && van !== MAIN_POINT, who);
      if (db.isStockUser()) { navigation.goBack(); Alert.alert('Order saved', who?.id ? `${shop!.name}: ${who.name} delivers it. Now type the packets in Load to riders.` : `${shop!.name}: choose the rider under Orders to load when you load it.`); return; }
      navigation.replace('Order', { id, fresh: true });
    } catch (e: any) { Alert.alert('Could not save order', e.message); setBusy(false); }
  };

  if (!shop) {
    return (
      <SafeAreaView style={s.screen} edges={['bottom']}>
        <View style={s.pad}>
          <Text style={s.label}>{route.params?.counter ? 'Uttamam stock point sale · choose the shop' : 'Step 1 · Choose retailer'}</Text>
          <Search value={q} onChangeText={setQ} placeholder="Shop name, area or phone" />
        </View>
        <FlatList data={list as db.RetailerRow[]} keyExtractor={(r) => String(r.id)} keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24, gap: 8 }}
          ListEmptyComponent={<Empty icon="people-outline" title="No retailers" hint="Import your retailer list or add one from the Retailers tab." />}
          renderItem={({ item: r }) => (
            <Pressable onPress={() => { setRid(r.id); setQ(''); }} style={[s.card, s.row]}>
              <View style={{ flex: 1 }}><Text style={s.t}>{r.name}</Text>{r.area ? <Text style={s.sub}>{r.area}</Text> : null}</View>
              {r.due > 0 && !db.isStockUser() && <Pill tone="red" text={'Due ' + inr(r.due)} />}
            </Pressable>
          )} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <View style={[s.pad, { paddingBottom: 8 }]}>
        <Pressable onPress={() => route.params?.retailerId ? null : setRid(undefined)} style={[s.card, s.row, { paddingVertical: kb ? 6 : 10 }]}>
          <Ionicons name="storefront-outline" size={20} color={C.blue} />
          <View style={{ flex: 1 }}><Text style={s.h2} numberOfLines={1}>{shop.name}</Text>{!kb && <Text style={s.sub}>{db.isStockUser() ? shop.area : `Balance due ${inr(shop.due)}`}{shop.credit_limit && !db.isStockUser() ? ` · limit ${inr(shop.credit_limit)}` : ''}{shop.crates ? ` · ${shop.crates} crates out` : ''}</Text>}</View>
          {!route.params?.retailerId && <Text style={{ color: C.blue, fontWeight: '700' }}>Change</Text>}
        </Pressable>
        {!standingMode && !db.isWorkToday() && <PastDayNote />}
        {!kb && !standingMode && !deliver && !who && van !== MAIN_POINT && (
          <View style={[s.row, { gap: 8 }]}>
            {[true, false].map((on) => (
              <Pressable key={String(on)} onPress={() => setAtPoint(on)} accessibilityRole="radio" accessibilityState={{ selected: atPoint === on }}
                style={{ flex: 1, flexDirection: 'row', gap: 6, paddingVertical: 9, borderRadius: 10, alignItems: 'center', justifyContent: 'center',
                  backgroundColor: atPoint === on ? C.butter : C.card, borderWidth: 1, borderColor: atPoint === on ? C.butter : C.line }}>
                <Ionicons name={on ? 'business-outline' : 'bus-outline'} size={17} color={C.ink} />
                <Text style={{ fontWeight: '700', color: C.ink }} numberOfLines={1}>{on ? 'At Uttamam stock point' : `On van: ${van}`}</Text>
              </Pressable>
            ))}
          </View>
        )}
        {!kb && !standingMode && (deliver || who || !atPoint) && (
          <Pressable onPress={() => setPickWho(true)} accessibilityRole="button" style={[s.row, { paddingVertical: 9, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: C.line, backgroundColor: who ? C.butterSoft : C.card }]}>
            <Ionicons name="person-outline" size={17} color={C.ink} />
            <Text style={[s.t, { flex: 1, fontSize: 15 }]} numberOfLines={1}>Delivered by: <Text style={{ fontWeight: '800' }}>{who ? who.name : late ? 'chosen at loading' : van === MAIN_POINT ? 'nobody (collected here)' : db.routeRider(shop.route)?.name || 'not set'}</Text></Text>
            <Text style={{ color: C.blue, fontWeight: '700' }}>{who ? 'Change' : late ? 'Choose now' : 'Choose'}</Text>
          </Pressable>
        )}
        {kb ? null : reqDay != null ? <Text style={s.sub}>{orderNo === 1 ? 'What the shop orders for that day (taken the night before). It goes into the GCMMF indent, and the shop\'s bill that day starts from it.' : 'A new order, kept apart: order 1 is not changed. It is added to the shop\'s bill that day.'}</Text>
          : standingMode ? <Text style={s.sub}>Quantities this shop takes on a normal day. Used by "Today's route" to make orders in one tap.</Text>
          : !lines.length && saved && (saved.standing.length > 0 || saved.last.length > 0) && (
          <View style={s.row}>
            {saved.standing.length > 0 && <Btn small style={{ flex: 1 }} kind="ghost" icon="repeat-outline" title="Standing order" onPress={() => fill(saved.standing)} />}
            {saved.last.length > 0 && <Btn small style={{ flex: 1 }} kind="ghost" icon="copy-outline" title="Repeat last order" onPress={() => fill(saved.last)} />}
          </View>
        )}
        {!kb && !standingMode && prefilled && lines.length > 0 && (
          <View style={[s.row, { backgroundColor: C.butterSoft, borderRadius: 10, padding: 8 }]}>
            <Text style={[s.sub, { flex: 1, color: '#8A5A0B' }]}>Filled from this shop's {prefillFrom === 'request' ? 'order saved for this day' : 'last order'}. Type over any quantity.</Text>
            <Btn small kind="ghost" title="Clear" onPress={() => { setQty({}); setTyped({}); setPrefilled(false); }} />
          </View>
        )}
        {!kb && !onlyCart && !ql && <View style={[s.row, { gap: 8 }]}>
          {[true, false].map((on) => (
            <Pressable key={String(on)} onPress={() => setInStock(on)} accessibilityRole="tab" accessibilityState={{ selected: inStock === on }}
              style={{ flex: 1, paddingVertical: 8, borderRadius: 10, alignItems: 'center', backgroundColor: inStock === on ? C.blue : C.card, borderWidth: 1, borderColor: inStock === on ? C.blue : C.line }}>
              <Text style={{ fontWeight: '700', color: inStock === on ? '#fff' : C.ink }}>{on ? `In stock (${data.ps.filter((p) => p.stock > 0).length})` : 'All products'}</Text>
            </Pressable>
          ))}
        </View>}
        <View style={s.row}>
          <View style={{ flex: 1 }}><Search value={q} onChangeText={setQ} placeholder="Search any product" /></View>
          <Pressable onPress={() => setOnlyCart(!onlyCart)} style={{ padding: 10, borderRadius: 12, backgroundColor: onlyCart ? C.blue : C.blueSoft }} accessibilityLabel="Show only items in this order">
            <Ionicons name="list" size={20} color={onlyCart ? '#fff' : C.blue} />
          </Pressable>
        </View>
      </View>
      <FlatList ref={listRef} data={list as db.Product[]} keyExtractor={(p) => String(p.id)} keyboardShouldPersistTaps="handled" initialNumToRender={20} windowSize={7}
        onScrollToIndexFailed={(e) => setTimeout(() => listRef.current?.scrollToIndex({ index: e.index, viewPosition: 0.35, animated: false }), 80)}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 16, gap: 8 }}
        ListEmptyComponent={<Empty icon="pricetags-outline" title={onlyCart ? 'Nothing added yet' : 'No products'} hint={onlyCart ? 'Type a quantity on a product to add it.' : inStock ? 'Nothing is in stock now. Tap All products to see the rest.' : 'Import the price list from the Products tab.'} />}
        renderItem={({ item: p, index }) => {
          const n = qty[p.id] || 0;
          return (
            <View style={[s.card, s.row, { paddingVertical: 10, borderColor: n ? C.blue : C.line }]}>
              {/* a tap anywhere on the product goes to its box */}
              <Pressable style={{ flex: 1 }} onPress={() => boxes.current.get(p.id)?.focus()}>
                <Text style={s.t} numberOfLines={2}>{usual.has(p.id) ? '★ ' : ''}{p.name}</Text>
                <Text style={s.sub}>{packTag(p) ? `${packTag(p)} · ` : ''}
                  {(() => {
                    const r = rateOf(p), kind = billRate[p.id] != null ? 'bill' : data.own.has(p.id) ? 'shop' : '';
                    const txt = `${inr(r)}${kind === 'shop' ? ' shop rate' : kind === 'bill' ? ' this bill' : ''}`;
                    return db.isOps() && !standingMode
                      ? <Text onPress={() => setRateFor(p)} accessibilityRole="button" accessibilityLabel={`Change rate of ${p.name}`}
                          style={{ color: kind ? (kind === 'shop' ? C.green : '#8A5A0B') : C.blue, fontWeight: '700', textDecorationLine: 'underline' }}>{txt} ✎</Text>
                      : <Text>{txt}</Text>;
                  })()}
                  {'  '}<Text style={{ color: p.stock <= 0 ? C.red : p.stock <= p.low_at ? '#8A5A0B' : C.sub }}>Stock {p.stock}</Text></Text>
              </Pressable>
              {/* type the quantity with the number pad, like the standing orders (no + / - buttons) */}
              <TextInput value={typed[p.id] ?? (n ? String(n) : '')} placeholder="—" placeholderTextColor="#B8BEC1"
                keyboardType="decimal-pad" selectTextOnFocus accessibilityLabel={'Quantity of ' + p.name} onChangeText={(v) => typeQty(p.id, v)}
                ref={(r) => { boxes.current.set(p.id, r); }} returnKeyType={index < (list as db.Product[]).length - 1 ? 'next' : 'done'} blurOnSubmit={false} onSubmitEditing={() => goNext(index)}
                onFocus={(e) => { if (Platform.OS === 'web') { const el = ((e as any).nativeEvent?.target ?? e.target) as HTMLInputElement; setTimeout(() => el?.select?.(), 60); } }}
                style={{ width: 80, textAlign: 'center', fontSize: 20, fontWeight: '800', color: C.ink, paddingVertical: 8, borderWidth: 1.5,
                  borderRadius: 10, borderColor: n ? C.butter : C.line, backgroundColor: n ? C.butterSoft : '#fff' }} />
            </View>
          );
        }} />
      {pickWho && <Sheet visible onClose={() => setPickWho(false)} title="Who delivers this order?">
        <Text style={s.sub}>{gone ? `${gone.name} has already left. ` : ''}The bill goes to this person's My deliveries, whoever has the shop's route.</Text>
        <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 8 }}>
          <WhoList list={people} onPick={(w) => { setWho(w); setPickWho(false); }} />
          {!people.length && <Text style={s.sub}>No names yet: needs internet once.</Text>}
          {who && <Btn kind="ghost" icon="close-circle-outline" title={late ? 'Choose at loading' : "As usual (the route's rider)"} onPress={() => { setWho(null); setPickWho(false); }} />}
        </ScrollView>
      </Sheet>}
      {rateFor && <RateSheet p={rateFor} shop={shop} current={rateOf(rateFor)} own={data.own.get(rateFor.id)} onClose={() => setRateFor(null)}
        onBill={(price) => setBillRate((m) => { const x = { ...m }; if (price == null) delete x[rateFor.id]; else x[rateFor.id] = price; return x; })} />}
      {plan && shop && (() => {
        const more = new Map(lines.map((l) => [l.product.id, l.qty])); for (const l of plan.was) if (l.product_id != null) more.set(l.product_id, (more.get(l.product_id) ?? 0) - l.qty);
        const t = indentSums(plan.rows, more), bad = t.short.length;
        return <Pressable onPress={() => navigation.navigate('Indent', { day: reqDay })} accessibilityRole="button" accessibilityLabel="Open the GCMMF indent" style={[s.row, { paddingHorizontal: 14, paddingVertical: 8, backgroundColor: bad ? C.redSoft : C.blueSoft }]}>
          <Text style={{ flex: 1, fontSize: 14, fontWeight: '700', color: bad ? C.red : C.blue }}>All orders {t.orders} crates · GCMMF indent {t.typed ? `${t.indent}${bad ? ` · ${bad} product${bad === 1 ? '' : 's'} short` : ''}` : 'not typed'}</Text>
          <Text style={{ fontSize: 14, fontWeight: '800', color: bad ? C.red : C.blue }}>Change ›</Text></Pressable>;
      })()}
      <View style={{ backgroundColor: C.card, borderTopWidth: 1, borderColor: C.line, padding: 14, gap: 10, display: kb ? 'none' : 'flex' }}>
        {lines.length > 0 && !standingMode && <TextInput value={note} onChangeText={setNote} placeholder="Note (optional)" placeholderTextColor="#9AA2A5" style={{ fontSize: 15, color: C.ink, paddingVertical: 4 }} />}
        {lines.length > 0 && !standingMode && (
          <View style={s.row}>
            <Ionicons name="file-tray-stacked-outline" size={18} color={C.sub} />
            <TextInput value={cr.given} onChangeText={(t) => setCr({ ...cr, given: t.replace(/\D/g, '') })} placeholder="Crates given" keyboardType="number-pad" placeholderTextColor="#9AA2A5" style={crateIn} />
            <TextInput value={cr.taken} onChangeText={(t) => setCr({ ...cr, taken: t.replace(/\D/g, '') })} placeholder="Crates back" keyboardType="number-pad" placeholderTextColor="#9AA2A5" style={crateIn} />
          </View>
        )}
        {reqDay != null && shop && typeof orderNo === 'number' && <View style={[s.row, { gap: 8 }]}>
                {typeof orderNo === 'number' && orderNo > 1 && <Btn small kind="danger" style={{ flex: 1 }} icon="trash-outline" title="Delete" onPress={() => Alert.alert('Delete this new order?', 'Order 1 and the other orders stay as they are.', [{ text: 'Keep', style: 'cancel' },
                  { text: 'Delete', style: 'destructive', onPress: () => { try { const b = db.setRequest(shop.id, reqDay, [], orderNo); billSaid(b); navigation.goBack(); } catch (e: any) { Alert.alert('Not deleted', e.message); } } }])} />}
                {orderNo === 1 && <Btn small kind="ghost" style={{ flex: 1 }} icon="close-circle-outline" title="No order today" onPress={() => Alert.alert(`${shop.name}: no order for this day?`, 'The shop gets nothing that day (its standing order is not used). Its bill, if made, is cancelled.', [{ text: 'Back', style: 'cancel' },
                  { text: 'No order today', style: 'destructive', onPress: () => { try { const b = db.setRequest(shop.id, reqDay, [], 1, true); billSaid(b); navigation.goBack(); } catch (e: any) { Alert.alert('Not saved', e.message); } } }])} />}
        </View>}
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <Text style={s.sub}>{lines.length} item{lines.length === 1 ? '' : 's'}</Text>
            <Text style={[s.h1, s.num, { fontSize: 24 }]}>{inr(total)}</Text>
          </View>
          {reqDay != null
            ? <Btn icon="checkmark-circle" title={orderNo === 1 ? 'Save order' : 'Save new order'} disabled={orderNo !== 1 && !lines.length} onPress={() => {
                  if (gone) { place(null); return; } // the bill is made now and waits for its rider at loading; the order is saved with it
                  try { const b = db.setRequest(shop.id, reqDay, lines, orderNo === 'new' ? db.nextOrderNo(shop.id, reqDay) : orderNo); navigation.goBack(); billSaid(b, orderNo !== 1 && lines.length ? () => navigation.navigate('NewOrder', { retailerId: shop.id, deliver: true }) : undefined); } catch (e: any) { Alert.alert('Not saved', e.message); } }} />
            : standingMode
            ? <Btn icon="checkmark-circle" title="Save standing order" onPress={() => { db.setStanding(shop.id, lines); navigation.goBack(); }} />
            : <Btn icon="checkmark-circle" title="Save bill" disabled={!lines.length} busy={busy} onPress={() => place()} />}
        </View>
      </View>
    </SafeAreaView>
  );
}

/** Change a product's rate for this shop: just this bill, or saved as the shop's own rate for every bill after (ops/admin). */
function RateSheet({ p, shop, current, own, onBill, onClose }: { p: db.Product; shop: db.RetailerRow; current: number; own: number | undefined;
  onBill: (price: number | null) => void; onClose: () => void }) {
  const [v, setV] = useState(String(current));
  const [keep, setKeep] = useState(true);
  const n = Number(v);
  const ok = v.trim() !== '' && Number.isFinite(n) && n >= 0;
  const save = () => {
    if (!ok) return;
    try {
      if (keep) { db.setRate(shop.id, p.id, n === p.price ? null : n); onBill(null); } else onBill(n);
      onClose();
    } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  return (
    <Sheet visible onClose={onClose} title={`Rate: ${pname(p)}`}>
      <Text style={s.sub}>Normal rate {inr(p.price)}{own != null ? ` · ${shop.name}'s rate ${inr(own)}` : ''}</Text>
      <Field label={`Rate for ${shop.name} (₹ per ${p.unit || 'unit'})`} value={v} onChangeText={(t) => setV(t.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" selectTextOnFocus autoFocus />
      <Pressable onPress={() => setKeep(!keep)} style={[s.row, { paddingVertical: 6 }]} accessibilityRole="checkbox" accessibilityState={{ checked: keep }}>
        <Ionicons name={keep ? 'checkbox' : 'square-outline'} size={24} color={C.blue} />
        <Text style={[s.t, { flex: 1 }]}>Use this rate for {shop.name} on every bill from now</Text>
      </Pressable>
      <Btn icon="checkmark-circle" title={keep ? 'Save shop rate' : 'Use on this bill only'} disabled={!ok} onPress={save} />
      {own != null && <Btn kind="ghost" icon="refresh" title={`Back to normal rate ${inr(p.price)}`} onPress={() => { try { db.setRate(shop.id, p.id, null); onBill(null); onClose(); } catch (e: any) { Alert.alert('Not saved', e.message); } }} />}
    </Sheet>
  );
}

const crateIn = { flex: 1, minWidth: 0, fontSize: 15, color: C.ink, paddingVertical: 6, paddingHorizontal: 10, borderWidth: 1, borderColor: C.line, borderRadius: 10, backgroundColor: '#fff' } as const;

const dayName = (ms: number) => new Date(ms).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

/** The working date was moved back on Home: say so, so a bill is never saved on another day by mistake. */
function PastDayNote() {
  const day = db.workDay();
  return (
    <View style={[s.row, { backgroundColor: C.butterSoft, borderRadius: 10, padding: 8 }]}>
      <Ionicons name="calendar-outline" size={18} color="#8A5A0B" />
      <Text style={[s.sub, { flex: 1, color: '#8A5A0B' }]}>This bill is saved on {dayName(day)} (the working date on Home is not today).</Text>
      <Btn small kind="ghost" title="Today" onPress={() => { try { db.setWorkDay(Date.now()); } catch { /* not ops */ } }} />
    </View>
  );
}

/** After an order is saved (1.38.7): what happened to the shop's bill that day. */
function billSaid(b: db.BillSync, send?: () => void) {
  const short = b.short.length ? `\n\nMore than the app's stock (check the GCMMF bill and the shelf count):\n${b.short.join('\n')}` : '';
  if (b.kind === 'updated') Alert.alert('Bill changed too', `The shop's bill now matches the order.${short}`);
  else if (b.kind === 'removed') Alert.alert('Bill cancelled', 'The order is empty, so the shop\'s bill was cancelled and the packets went back to stock.');
  else if ((b.kind === 'delivered' || b.kind === 'many') && send) Alert.alert('New order saved', 'The shop\'s earlier bill is not changed. Make a bill for the new packets? Its rider is chosen when it is loaded.', [{ text: 'Later', style: 'cancel' }, { text: 'Make the bill', onPress: send }]);
  else if (b.kind === 'delivered') Alert.alert('Bill not changed', 'The order is saved, but the shop\'s bill is already delivered. Record a return or ask an admin to change the bill.');
  else if (b.kind === 'many') Alert.alert('Bill not changed', 'The order is saved, but the shop has more than one bill today: change the bill by hand.');
}
