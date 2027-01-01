import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, useData, useTyping } from '../ui';
import { DAY, dayStart, onDay, shortName } from '../logic';
import { Chip } from './Retailers';
import { DeliveryDay, dayLabel } from './OrderDay';
import { IndentBody } from './Indent';


/** Make the bills of the confirmed orders, after showing what will be billed, what is short and who is over the credit limit. */
export function makeBillsFlow(day: number) {
  // 1.38.8 (client 7-Dec-2026: "with order confirmation"): confirming also makes the bills already made the same as the orders
  const fix = db.billMismatches(day).filter((x) => !x.delivered), plan = db.billPlan(day);
  if (!plan.bills.length && !fix.length) { Alert.alert('Bills match the orders', plan.overCredit.length ? `Over the credit limit: ${plan.overCredit.join(', ')}` : 'Every shop with an order has a bill, the same as its order.'); return; }
  const lines = [
    fix.length ? `${fix.length} bill${fix.length === 1 ? '' : 's'} changed to the order: ${fix.slice(0, 8).map((x) => x.name).join(', ')}${fix.length > 8 ? ` + ${fix.length - 8} more` : ''}.` : '',
    plan.bills.length ? `${plan.bills.length} new bill${plan.bills.length === 1 ? '' : 's'}, each to its route's rider.` : '',
    db.morningCheckPending() ? `\n${db.morningWarn()}` : '',
    plan.overCredit.length ? `\nLeft out, over the credit limit: ${plan.overCredit.join(', ')}` : '',
    plan.short.length ? `\nMore than the app's stock (check the GCMMF bill and the shelf count):\n${plan.short.map((x) => `• ${x.name}`).join('\n')}` : '',
  ].filter(Boolean).join('\n');
  Alert.alert(`Bills for ${dayLabel(day)}`, lines, [{ text: 'Not now', style: 'cancel' }, { text: 'Make bills', onPress: () => {
    try {
      const m = fix.length ? db.matchBills(day) : [], r = plan.bills.length ? db.makeBills(day) : { bills: [], short: [] as { name: string; need: number; billed: number }[] };
      const short = [...new Set([...m.flatMap((x) => x.r.short.map((t) => `• ${t}`)), ...r.short.map((x) => `• ${x.name}`)])];
      Alert.alert('Bills done', [m.length ? `${m.length} bill${m.length === 1 ? '' : 's'} changed to the order.` : '', r.bills.length ? `${r.bills.length} new bill${r.bills.length === 1 ? '' : 's'} made.` : '', 'The riders see them now.',
        short.length ? `\nMore than the app's stock (check the GCMMF bill and the shelf count):\n${short.slice(0, 12).join('\n')}${short.length > 12 ? `\n+ ${short.length - 12} more` : ''}` : ''].filter(Boolean).join('\n'));
    } catch (e: any) { Alert.alert('Bills not made', e.message); }
  } }]);
}

const hm = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

/**
 * Orders for a delivery day (client 6-Dec-2026). Taken the night before, after the closing count (order 1 per shop: its last order,
 * copied from the day before until changed (1.39.1, no standing orders). On the day they show again to change; a NEW order (morning exception, new shop) is added apart as order 2, 3... and
 * never changes order 1. All of a shop's orders add up into its bill that day and into the GCMMF indent.
 */
export default function Requests({ navigation, route }: any) {
  const [day, setDay] = useState<number>(route.params?.day ?? dayStart(Date.now()) + DAY);
  const [d] = useData(() => ({ rows: db.requestShops(day), conf: db.ordersConfirmed(day), mm: db.billMismatches(day), shops: db.retailers(), prods: new Map(db.products().map((p, i) => [p.id, { ...p, at: i }])) }), [day]);
  const [tab, setTab] = useState<'orders' | 'indent'>(route.params?.tab === 'indent' ? 'indent' : 'orders'), [seen, setSeen] = useState(tab === 'indent');
  const first = d.rows.filter((r) => r.n === 1), extra = d.rows.filter((r) => r.n > 1);
  const ops = db.isOps(), typing = useTyping();
  // 1.41.2 (client 8-Dec-2026: "why is Falloda not showing in orders but showing in retailers"): a route shop due that day with no
  // typed order, no earlier order to carry and no standing order (billed straight once, never ordered) was left out. List it here.
  const listed = new Set(first.map((r) => r.id));
  const noOrder = d.shops.filter((r) => r.route && !listed.has(r.id) && onDay(r.route_days, dayStart(day) + 12 * 3600e3));
  const row = (r: (typeof d.rows)[number]) => (
    <Pressable key={`${r.id}-${r.n}`} onPress={() => navigation.navigate('NewOrder', { request: day, retailerId: r.id, order: r.n })} style={[s.card, { gap: 6 }]}>
      <View style={s.row}>
      <Ionicons name={r.n > 1 ? 'add-circle-outline' : 'storefront-outline'} size={20} color={r.n > 1 ? '#8A5A0B' : C.blue} />
      <View style={{ flex: 1 }}>
        <Text style={s.t} numberOfLines={1}>{r.name}{r.n > 1 ? `  · new order ${r.n - 1}` : ''}</Text>
        <Text style={s.sub} numberOfLines={1}>{r.n > 1 ? `added ${hm(r.at)}${r.by ? ` by ${r.by}` : ''}` : [r.route, r.area].filter(Boolean).join(' · ')}</Text>
      </View>
      <View style={{ alignItems: 'flex-end' }}>
        {r.none ? <Text style={{ fontSize: 13, fontWeight: '800', color: C.red }}>No order today</Text> : <Text style={[s.sub, s.num]}>{r.items} item{r.items === 1 ? '' : 's'} · {r.packets} pkts</Text>}
        {r.n === 1 && !r.none && <Text style={{ fontSize: 12, fontWeight: '700', color: r.asked ? '#8A5A0B' : C.sub }}>{r.asked ? 'typed' : r.from && r.from !== 'standing' ? `same as ${new Date(r.from + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : 'old standing order'}</Text>}
        {ops && r.n === 1 && <Text onPress={() => navigation.navigate('NewOrder', { request: day, retailerId: r.id, order: 'new' })} suppressHighlighting
          style={{ fontSize: 12, fontWeight: '700', color: C.blue, paddingTop: 4 }}>+ new order</Text>}
        {ops && <Text style={{ fontSize: 12, fontWeight: '800', color: C.blue, paddingTop: 4 }}>Modify ›</Text>}
      </View>
      </View>
      {/* 1-Jan-2027 (client: "show the order given on face without clicking the modify button"): products in the same sequence as the product list */}
      {!r.none && r.lines.length > 0 && <View style={{ borderTopWidth: 1, borderColor: C.line, paddingTop: 6, gap: 3 }}>
        {r.lines.map((l) => ({ qty: l.qty, p: d.prods.get(l.product_id ?? 0) })).sort((a, b) => (a.p?.at ?? 1e9) - (b.p?.at ?? 1e9)).map((l, i) => (
          <View key={i} style={s.row}>
            <Text style={[s.t, { flex: 1, fontSize: 15 }]}>{l.p ? shortName(l.p) : 'Product not in the list'}</Text>
            <Text style={[s.t, s.num, { fontWeight: '800', fontSize: 16 }]}>{l.qty}</Text>
          </View>))}
      </View>}
    </Pressable>
  );
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <View style={{ paddingHorizontal: 16, paddingTop: 12, gap: 8, display: typing && tab === 'indent' ? 'none' : 'flex' }}>
        <DeliveryDay day={day} setDay={setDay} />
        <View style={[s.row, { gap: 8 }]}>
          <Chip on={tab === 'orders'} text="1. Shops' orders" onPress={() => setTab('orders')} />
          <Chip on={tab === 'indent'} text="2. GCMMF indent" onPress={() => { setSeen(true); setTab('indent'); }} />
        </View>
      </View>
      {seen && <View style={{ flex: 1, display: tab === 'indent' ? 'flex' : 'none' }}><IndentBody day={day} navigation={navigation} /></View>}
      <ScrollView style={{ display: tab === 'orders' ? 'flex' : 'none' }} contentContainerStyle={{ padding: 16, gap: 8 }}>
        <Text style={s.sub}>Orders for {dayLabel(day)}: taken the night before. Each shop starts from its last order (the day before); tap Modify to change it, or "No order today". A new order on the day is kept apart and does not change the first one. Everything adds up into the shop's bill and the GCMMF indent.</Text>
        {ops && d.mm.length > 0 && <BillsDiffer day={day} mm={d.mm} />}
        {ops && <Btn icon="logo-whatsapp" kind="wa" title="Paste the order from WhatsApp" onPress={() => navigation.navigate('PasteOrders', { day })} />}
        <Text style={[s.h2, { marginTop: 6 }]}>Orders ({first.length} shop{first.length === 1 ? '' : 's'} · {first.filter((x) => x.asked).length} typed)</Text>
        {first.length ? first.map(row) : <Text style={s.sub}>No orders for {dayLabel(day)} yet.</Text>}
        {noOrder.length > 0 && <>
          <Text style={[s.h2, { marginTop: 6, color: C.red }]}>No order yet ({noOrder.length})</Text>
          <Text style={s.sub}>On a route for {dayLabel(day)} but nothing ordered before: tap to type the order.</Text>
          {noOrder.map((r) => (
            <Pressable key={r.id} onPress={() => navigation.navigate('NewOrder', { request: day, retailerId: r.id, order: 1 })} style={[s.card, s.row, { borderColor: '#F0C9B8' }]}>
              <Ionicons name="storefront-outline" size={20} color={C.red} />
              <View style={{ flex: 1 }}>
                <Text style={s.t} numberOfLines={1}>{r.name}</Text>
                <Text style={s.sub} numberOfLines={1}>{[r.route, r.area].filter(Boolean).join(' · ')}</Text>
              </View>
              {ops && <Text style={{ fontSize: 12, fontWeight: '800', color: C.blue }}>Type order ›</Text>}
            </Pressable>
          ))}
        </>}
        {ops && <Pressable onPress={() => navigation.navigate('NewOrder', { request: day })} hitSlop={8} style={{ paddingVertical: 8 }}>
          <Text style={{ color: C.blue, fontWeight: '700' }}>Another shop (not due that day) ›</Text>
        </Pressable>}
        <View style={[s.row, { marginTop: 10 }]}>
          <Text style={[s.h2, { flex: 1 }]}>New orders ({extra.length})</Text>
          {ops && <Btn small icon="add" title="Add a new order" onPress={() => navigation.navigate('NewOrder', { request: day, order: 'new' })} />}
        </View>
        <Text style={s.sub}>Morning exceptions and new orders for {dayLabel(day)}, kept apart from the orders above.</Text>
        {extra.length ? extra.map(row) : <Text style={s.sub}>No new orders.</Text>}

        <View style={[s.card, { gap: 8, marginTop: 10, borderColor: d.conf && !d.conf.changed ? '#BFE3C9' : '#F2D9A6', backgroundColor: d.conf && !d.conf.changed ? '#EEF8F1' : '#FFF6E5' }]}>
          <Text style={[s.h2, { color: d.conf && !d.conf.changed ? C.green : '#8A5A0B' }]}>
            {d.conf && !d.conf.changed ? `Confirmed ✓ ${hm(d.conf.at)}${d.conf.by ? ` by ${d.conf.by}` : ''}` : d.conf?.changed ? 'Changed after confirming: confirm again' : 'Not yet confirmed'}
          </Text>
          <Text style={s.sub}>When all the orders for {dayLabel(day)} are taken, confirm them: the Uttamam stock point then gets the packing list for the autos. Until then it shows "not yet confirmed".</Text>
          {ops && <Btn icon="checkmark-done" kind="primary" title={d.conf && !d.conf.changed ? `Confirm again for ${dayLabel(day)}` : `Confirm orders for ${dayLabel(day)}`}
            onPress={() => { try { db.confirmOrders(day); if (day === dayStart(Date.now())) makeBillsFlow(day); } catch (e: any) { Alert.alert('Not confirmed', e.message); } }} />}
          {ops && <Text style={s.sub}>{day === dayStart(Date.now()) ? 'Confirming today\'s orders also makes the bills (you see the list first).' : `The bills are made on ${dayLabel(day)} morning with one tap on Home, after the GCMMF bill and ${db.returnStock()}.`}</Text>}
          {ops && day === dayStart(Date.now()) && d.conf && !d.conf.changed && <Btn small kind="ghost" icon="receipt-outline" title="Make the bills the same as the orders" onPress={() => makeBillsFlow(day)} />}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

/** 1.38.7: bills that are not the same as the orders, and one button to make them the same. */
function BillsDiffer({ day, mm }: { day: number; mm: ReturnType<typeof db.billMismatches> }) {
  const [all, setAll] = useState(false);
  const open = mm.filter((x) => !x.delivered), shown = all ? mm : mm.slice(0, 5);
  const run = () => {
    try {
      const res = db.matchBills(day);
      const short = [...new Set(res.flatMap((x) => x.r.short))];
      Alert.alert('Bills changed', `${res.filter((x) => x.r.kind === 'updated' || x.r.kind === 'removed').length} bill(s) now match the orders.${short.length ? `\n\nMore than the app's stock (check the GCMMF bill and the shelf count):\n${short.slice(0, 12).join('\n')}${short.length > 12 ? `\n+ ${short.length - 12} more` : ''}` : ''}`);
    } catch (e: any) { Alert.alert('Not changed', e.message); }
  };
  return (
    <View style={[s.card, { gap: 6, borderColor: '#F0C9B8', backgroundColor: '#FFF7F3' }]}>
      <Text style={[s.h2, { color: C.red }]}>{mm.length} bill{mm.length === 1 ? '' : 's'} not the same as the order</Text>
      {shown.map((x) => (
        <View key={x.rid} style={{ borderTopWidth: 1, borderColor: C.line, paddingTop: 4 }}>
          <Text style={[s.t, { fontWeight: '700' }]}>{x.name} <Text style={s.sub}>{x.route}{x.delivered ? ' · delivered (not changed here)' : ''}</Text></Text>
          <Text style={s.sub}>{x.diffs.map((y) => `${y.name}: order ${y.ordered}, bill ${y.billed}`).join(' · ')}</Text>
        </View>
      ))}
      {mm.length > 5 && <Text onPress={() => setAll(!all)} suppressHighlighting style={{ color: C.blue, fontWeight: '700' }}>{all ? 'Show less' : `All ${mm.length} ›`}</Text>}
      {open.length > 0 && <Btn icon="sync" kind="primary" title={`Make ${open.length} bill${open.length === 1 ? '' : 's'} the same as the orders`} onPress={() => Alert.alert('Change the bills?',
        'Every bill becomes the same as its order (what ops ordered is what the rider takes).', [{ text: 'Not now', style: 'cancel' }, { text: 'Change bills', onPress: run }])} />}
    </View>
  );
}
