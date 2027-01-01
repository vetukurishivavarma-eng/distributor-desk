import React, { useState } from 'react';
import { ScrollView, Text, View, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { canUploadBills } from '../cloud';
import { TwoCol, C, s, useData, Btn } from '../ui';
import { inr, MAIN_POINT, packTag } from '../logic';
import DateBar from './DateBar';
import { ShortCard } from './ShortTrail';
import { Dashboard } from './Dashboard';
import FinalCountGap from './FinalCountGap';
import WrongDayCount from './WrongDayCount';
import * as track from '../track';
import ShopReturns from './ShopReturns';
import { NotMarked, OrdersToLoad } from './Dispatch';
import { DAY } from '../logic';

/**
 * The day, in the order it happens (like a day in Tally): GCMMF bill -> sales at the Uttamam stock point -> van bills -> load the vans ->
 * deliveries -> money -> count the shelf -> close the day.
 * Everything is for the WORKING date shown at the top. Big buttons, few words.
 */
export default function Home({ navigation }: any) {
  const [d] = useData(() => {
    const day = db.workDay(), book = db.dayBook(day), rs = db.retailers();
    const ops = db.isOps(), sp = ops ? db.stockPointsDay(day) : null;
    return {
      biz: db.getBiz(), day, book, ops, sp, closed: !!db.dayClosed(day),
      collected: book.modes.reduce((a, m) => a + m.t, 0), bank: ops ? db.bankDay(day) : null,
      outstanding: rs.reduce((a, r) => a + Math.max(r.due, 0), 0),
      split: db.duesSplit(day), // previous dues still pending vs. this day's bills still to collect
      assigned: ops ? db.dispatchOrders(day).filter((o) => o.assigned_to > 0).length : 0,
      products: db.productCount(), shops: rs.length,
      counts: ops ? db.shelfCountsOn(day) : [], mcounts: ops ? db.shelfCountsOn(day, true) : [],
      below: ops ? db.belowZero(db.dayEnd()) : [], // stock below zero on the working date
      gcmmf: ops ? db.gcmmfRow(day) : null,
      indentNext: ops ? db.indentOf(day + DAY).size : 0,
      orders: ops ? db.requestShops(day) : [], ordersNext: ops ? db.ordersSaved(day + DAY) : 0, confNext: ops ? db.ordersConfirmed(day + DAY) : null, sumNext: ops ? db.ordersSummary(day + DAY) : null, billNow: ops ? db.unbilledConfirmed(day) : null, vs: ops && day === db.workDay() ? db.ordersVsStock(day) : null, mm: ops ? db.billMismatches(day).length : 0, riders: ops ? db.riderBoard(day) : [], back: ops ? db.vanBackPlan(day) : [], cash: ops ? db.cashLedger(day) : null, // orders taken the night before / for tomorrow
      own: ops && db.myId() > 0 ? db.dispatchOrders(day, db.myId()).filter((o) => !o.counter) : [], // ops / admin given an order to deliver
      mine: db.isDelivery() ? db.myDay(day) : null, // a delivery login: only the orders given to it
      coll: db.isDelivery() ? (() => { const c = db.collectRoute(db.myId()); if (!c.am.length && !c.pm.length) return null; const sl = db.collectSlotNow(); return { c, sl, l: db.collectList(db.myId(), sl, day) }; })() : null, // 1.46.4 collection rounds
      left: db.isDelivery() ? track.notMarked() : [], // shops not marked delivered yet (reminder)
    };
  });
  const go = (screen: string, params?: object) => navigation.navigate(screen, params);
  const [allBelow, setAllBelow] = useState(false);
  const T = d.sp?.total, G = d.sp?.godown;
  const main = d.sp?.points.find((p) => p.name === MAIN_POINT);
  const direct = main?.orders ?? 0, vanBills = (T?.orders ?? 0) - direct;
  const short = d.counts.reduce((a, c) => a + Math.min(c.diff, 0), 0), extra = d.counts.reduce((a, c) => a + Math.max(c.diff, 0), 0);

  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      <ScrollView contentContainerStyle={s.pad}>
        <Text style={[s.h1, { fontSize: 24 }]} numberOfLines={1}>{d.biz.name}</Text>
        <DateBar />

        <TwoCol left={<>
        {/* only this day's figures: older dues have their own screen (Dues) */}
        {d.ops && <Dashboard navigation={navigation} />}
        {d.ops && <Btn icon="people-outline" title="All shops: paid and due" onPress={() => go('Collect')} />}
        {d.ops && <ShortCard navigation={navigation} />}
        {db.isAdmin() && <Btn kind="butter" icon="chatbubbles-outline" title="Ask about your business" onPress={() => go('Ask')} />}
        {!d.ops && <View style={s.row}>
          {/* a route login sees its orders, never amounts */}
          {d.mine ? <>
            <Big label="My orders today" value={String(d.mine.orders)} />
            <Big label="Delivered" value={`${d.mine.delivered} of ${d.mine.orders}`} tone={d.mine.orders && d.mine.delivered === d.mine.orders ? C.green : C.ink} />
          </> : <>
            <Big label="Collected" value={inr(d.collected)} tone={C.green} />
            <Big label="To collect" value={inr(d.split.today)} tone={d.split.today > 0 ? '#8A5A0B' : C.ink} onPress={() => go('Dues', { tab: 'today' })} />
          </>}
        </View>}

        {d.mine && <ShortCard navigation={navigation} />}
        {d.coll && (
          <Pressable onPress={() => go('Collect')} accessibilityRole="button" style={[s.card, { gap: 4, borderColor: C.blue, borderWidth: 1.5 }]}>
            <View style={[s.row, { justifyContent: 'space-between' }]}>
              <Text style={s.h2}>My collection · {d.coll.sl === 'am' ? 'morning' : 'evening'}</Text>
              <Ionicons name="chevron-forward" size={20} color={C.blue} />
            </View>
            <Text style={s.sub}>{d.coll.l.open} of {d.coll.l.shops.length} shops still owe · to collect <Text style={{ fontWeight: '800', color: '#8A5A0B' }}>{inr(d.coll.l.due)}</Text> · paid today {inr(d.coll.l.paid)}</Text>
            <Text style={s.sub}>Morning round {d.coll.c.am.length} shop{d.coll.c.am.length === 1 ? '' : 's'} · evening round {d.coll.c.pm.length} shop{d.coll.c.pm.length === 1 ? '' : 's'}</Text>
          </Pressable>
        )}
        {d.own.length > 0 && <Btn icon="bicycle-outline" kind="butter" title={`My deliveries (${d.own.filter((o) => !o.delivered_at).length} to deliver)`} onPress={() => go('MyDeliveries')} />}
        {d.ops && <FinalCountGap day={d.day - DAY} />}
        <WrongDayCount />
        {d.ops && d.below.length > 0 && (
          <View style={[s.card, { backgroundColor: C.redSoft, borderColor: '#F0C9B8', gap: 8 }]} accessibilityRole="alert">
            <View style={s.row}>
              <Ionicons name="warning" size={22} color={C.red} />
              <Text style={[s.h2, { flex: 1, color: C.red }]}>{d.below.length} product{d.below.length === 1 ? '' : 's'} below zero stock</Text>
            </View>
            <Text style={[s.sub, { color: C.ink }]}>More was billed than the app knows came in. Usually a GCMMF bill not added to stock, or a bill line matched to another product.</Text>
            {(allBelow ? d.below : d.below.slice(0, 4)).map((p) => (
              <View key={p.id} style={[s.row, { justifyContent: 'space-between' }]}>
                <Text style={[s.t, { flex: 1, fontSize: 15 }]} numberOfLines={1}>{p.name} <Text style={s.sub}>{packTag(p)}</Text></Text>
                <Text style={[s.t, s.num, { fontWeight: '800', color: C.red }]}>{p.stock}</Text>
              </View>
            ))}
            {d.below.length > 4 && <Pressable onPress={() => setAllBelow(!allBelow)} hitSlop={6}>
              <Text style={{ color: C.blue, fontWeight: '700' }}>{allBelow ? 'Show fewer' : `Show all ${d.below.length}`}</Text>
            </Pressable>}
            <View style={s.row}>
              <Btn small icon="document-text-outline" title="GCMMF bills" onPress={() => go('Bills')} style={{ flex: 1 }} />
              <Btn small kind="ghost" icon="file-tray-full-outline" title="Count the shelf" onPress={() => go('ShelfStock', { morning: d.mcounts.length === 0 && d.book.orders === 0 && (G?.received ?? 0) > 0 })} style={{ flex: 1 }} />
            </View>
          </View>
        )}

        {d.ops && (d.products === 0 || d.shops === 0) && (
          <View style={[s.card, { backgroundColor: C.butterSoft, borderColor: '#F0D9A8', gap: 10 }]}>
            <Text style={s.h2}>First: load your lists</Text>
            {d.products === 0 && <Btn icon="pricetags-outline" title="1. Fresh milk & curd list" onPress={() => go('Import', { kind: 'products', group: 'fresh' })} />}
            {d.products === 0 && <Btn icon="pricetags-outline" kind="ghost" title="2. Packaged dairy price list" onPress={() => go('Import', { kind: 'products', group: 'dairy' })} />}
            {d.shops === 0 && <Btn icon="people-outline" kind={d.products ? 'primary' : 'ghost'} title="3. Retailer list" onPress={() => go('Import', { kind: 'retailers' })} />}
          </View>
        )}

        </>} right={<>
        {d.ops && T && G ? (
          <>
            <Step n={1} icon="document-text-outline" title="GCMMF bill (purchase)" done={G.received > 0}
              sub={G.received ? `${G.received} packets received` : 'Scan or upload the bill, add it to stock'} onPress={() => go('Bills')} />
            <Step n={2} icon="sunny-outline" title={db.returnStock()} done={d.mcounts.length > 0}
              sub={d.mcounts.length ? (() => { const off = d.mcounts.filter((c) => c.diff).length; return off ? `${off} product${off === 1 ? '' : 's'} differed · corrected to the shelf` : `${d.mcounts.length} counted · all match`; })()
                : 'After the bill: shelf should be yesterday\'s closing + bill'} onPress={() => go('ShelfStock', { morning: true })} />
            {(() => { const first = d.orders.filter((o) => o.n === 1), extra = d.orders.filter((o) => o.n > 1); return (
              <Step n={2.5} label="2b" icon="list-outline" title="Today's orders" done={first.length > 0}
                sub={first.length ? `${first.length} shop${first.length === 1 ? '' : 's'} (taken last night)${extra.length ? ` · ${extra.length} new order${extra.length === 1 ? '' : 's'}` : ''} · tap to change or add a new order` : 'No orders yet: tap to take them'}
                onPress={() => go('Requests', { day: d.day })} />); })()}
            {d.vs && d.vs.list.length > 0 && <OrdersVsStock vs={d.vs} onOpen={(id) => go('ProductOrders', { day: d.day, id })} />}
            {(() => { const rd = d.riders, left = rd.filter((x) => x.left).length, ch = rd.filter((x) => x.left && x.changes.length).length; return (
              <Step n={3} icon="bicycle-outline" title="Load riders" done={rd.length > 0 && left === rd.length && !ch}
                sub={!rd.length ? 'Set who takes which route first' : ch ? `${ch} rider${ch === 1 ? '' : 's'}: van short of what the orders need · tap to send` : left ? `${left} of ${rd.length} riders left · tap the rider when they leave` : `${rd.length} riders · change orders till they leave, then tap the rider`}
                onPress={() => go('LoadRiders')} />); })()}
            <Btn small kind="ghost" icon="add-circle-outline" title="One shop's bill" onPress={() => go('NewOrder', {})} />
            <Step n={4} icon="checkmark-done-outline" title="Deliveries & returns" done={T.orders > 0 && T.delivered === T.orders}
              sub={T.orders ? `${T.delivered}/${T.orders} delivered · ${T.back} packets back` : 'After loading'} onPress={() => go('StockPoints')} />
            <Step n={4.5} label="4b" icon="bus-outline" title="After delivery: vans back" done={d.back.length > 0 && d.back.every((x) => !!x.saved)}
              sub={d.back.length ? `${d.back.filter((x) => x.saved).length} of ${d.back.length} vans counted${d.back.some((x) => x.saved && (x.missing || x.leaked)) ? ` · ${Math.round(d.back.reduce((a, x) => a + x.missing, 0) * 1000) / 1000} missing, ${Math.round(d.back.reduce((a, x) => a + x.leaked, 0) * 1000) / 1000} leaked` : ' · nothing missing'}` : 'Count what comes back on each van: shows leaks and missing packets by rider'}
              onPress={() => go('VanBack')} />
            <ShopReturns />
            <OrdersToLoad navigation={navigation} />
            <Btn small kind="ghost" icon="person-add-outline" title="New order after the vans left" onPress={() => go('NewOrder', { deliver: true })} />
            <Step n={5} icon="cart-outline" title="Sales" done={T.orders > 0 && T.delivered === T.orders}
              sub={T.orders ? [`Sale booked ${inr(d.book.sales - d.book.returns)}${d.book.returns ? ` (after ${inr(d.book.returns)} returns)` : ''}`,
                vanBills ? `vans ${inr(T.sales - (main?.sales ?? 0))}` : '', direct ? `Uttamam stock point ${inr(main!.sales)}` : ''].filter(Boolean).join(' · ')
                : 'After deliveries and returns: the sale booked (vans + Uttamam stock point)'} onPress={() => go('Reports', { tab: 'Sales' })} />
            <View style={s.row}>
              <Btn small kind="ghost" icon="storefront-outline" title="Uttamam stock point sale" onPress={() => go('StockSale')} style={{ flex: 1 }} />
              <Btn small kind="ghost" icon="cube-outline" title="Uttamam stock point today" onPress={() => go('StockPointDay')} style={{ flex: 1 }} />
              <Btn small kind="ghost" icon="wallet-outline" title="Dues" onPress={() => go('Dues', { tab: 'prev' })} style={{ flex: 1 }} />
            </View>

            <Step n={6} icon="wallet-outline" title="Collections" done={false}
              sub={`${inr(d.collected)} collected · ${inr(d.split.today)} of this day's bills to collect · tap: who has it, what reached the bank`} onPress={() => go('MoneyTrail')} />
            <Step n={6.2} label="6a" icon="cash-outline" title="Cash in hand" done={!!d.cash && d.cash.people.some((x) => x.collected || x.opening) && Math.abs(d.cash.total) < 0.01}
              sub={d.cash ? (d.cash.people.filter((x) => x.closing > 0.004).map((x) => `${x.name} ${inr(x.closing)}`).join(' · ') || 'Nobody holds cash') + ' · deposit / bank transfer / hand over' : ''} onPress={() => go('CashHand')} />
            <Step n={6.5} label="6b" icon="swap-horizontal-outline" title="Collections vs bank transfers" done={!!d.bank?.list.length && !d.bank.diff}
              sub={d.bank?.list.length ? (d.bank.diff ? `${inr(Math.abs(d.bank.diff))} ${d.bank.diff > 0 ? 'not transferred yet' : 'more than collected'}` : 'Matches ✓') : 'Collections put in the bank and sent on to GCMMF / HDFC'}
              onPress={() => go('BankCheck')} />
            <Step n={6.7} label="6c" icon="calculator-outline" title="Tally: profit & loss" done={false}
              sub="Day, week, month: sale booked → collection → where it went → profit → realised → the business" onPress={() => go('DayTally')} />
            <Step n={7} icon="file-tray-full-outline" title="Final stock on shelf" done={d.counts.length > 0}
              sub={d.counts.length ? `${d.counts.length} products counted${short ? ` · ${-short} short` : ''}${extra ? ` · ${extra} extra` : ''}` : 'Count the shelf after the vans are back'}
              onPress={() => go('ShelfStock')} />
            <Step n={7.5} label="7b" icon="calendar-number-outline" title={`Orders for tomorrow (${new Date(d.day + DAY).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })})`} done={!!d.confNext && !d.confNext.changed}
              sub={d.ordersNext ? `${d.ordersNext} shop${d.ordersNext === 1 ? '' : 's'} ordered · ${d.confNext && !d.confNext.changed ? 'confirmed ✓ (stock point has the packing list)' : d.confNext ? 'changed: confirm again' : 'not yet confirmed: confirm at the bottom'}` : 'After the closing count: take tomorrow\'s orders (standing orders filled in)'}
              onPress={() => go('Requests', { day: d.day + DAY })} />
            {d.confNext && !d.confNext.changed && d.sumNext ? <ConfirmedOrders day={d.day + DAY} conf={d.confNext} sum={d.sumNext} onPress={() => go('Requests', { day: d.day + DAY })} /> : null}
            <Step n={7.8} label="7c" icon="receipt-outline" title="Expenses" done={d.gcmmf?.expenses != null}
              sub={d.gcmmf?.expenses != null ? `${inr(d.gcmmf.expenses)}${d.gcmmf.exp_note ? ` · ${d.gcmmf.exp_note}` : ''}` : 'Diesel, salary, rent, loading… paid from cash or bank'} onPress={() => go('Expenses')} />
            <Step n={8} icon={d.closed ? 'lock-closed' : 'lock-closed-outline'} title="Close the day" done={d.closed}
              sub={d.closed ? 'Closed. Tap to see the day.' : 'Check stock and cash, then close'} onPress={() => go('DayClose')} />
            <Step n={8.5} label="8a" icon="logo-whatsapp" title="Send daily report" done={false} sub="Two WhatsApp messages: one for the staff group, one for the owners" onPress={() => go('SendReport')} />
            <Step n={9} icon="business-outline" title="GCMMF balance & crates" done={d.gcmmf?.balance != null}
              sub={d.gcmmf?.balance != null ? `Balance ${inr(d.gcmmf.balance)} entered` : 'After closing: GCMMF balance, cash in hand, crates credited'} onPress={() => go('GcmmfAccount')} />
            <Step n={10} icon="calendar-outline" title="Next day GCMMF indent" done={d.indentNext > 0}
              sub={d.indentNext ? `Saved · ${d.indentNext} product${d.indentNext === 1 ? '' : 's'}` : 'Enter the products to order, send it to GCMMF on WhatsApp'}
              onPress={() => go('Requests', { day: d.day + DAY, tab: 'indent' })} />
            {db.isAdmin() && <Btn kind="ghost" icon="briefcase-outline" title="Business as on date ›" onPress={() => go('BusinessAsOf')} />}
          </>
        ) : null}
        </>} />

        {!d.ops && <>
          <NotMarked shops={d.left} onPress={() => go('MyDeliveries')} />
          {d.mine && <Text style={[s.sub, { textAlign: 'center' }]}>{d.mine.orders ? `${d.mine.delivered} of ${d.mine.orders} orders delivered today` : 'No orders given to you today yet'}</Text>}
          <Btn icon="bicycle-outline" kind="butter" title="My deliveries" onPress={() => go('MyDeliveries')} style={{ paddingVertical: 18 }} />
          {db.canRecordOwnCash() && <Btn icon="cash-outline" title="Cash in hand (deposit / hand over)" onPress={() => go('CashHand')} />}
          <Btn icon="location-outline" title="Shop locations" onPress={() => go('ShopLocations')} style={{ paddingVertical: 18 }} />
          {canUploadBills() && <Btn icon="document-text-outline" kind="ghost" title="Upload GCMMF bill" onPress={() => go('Bills')} style={{ paddingVertical: 16 }} />}
        </>}
      </ScrollView>
    </SafeAreaView>
  );
}

function Big({ label, value, tone = C.ink, onPress }: { label: string; value: string; tone?: string; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={[s.card, { flex: 1, paddingVertical: 12, gap: 2 }]}>
      <Text style={[s.label, { fontSize: 12 }]}>{label}</Text>
      <Text style={[{ fontSize: 19, fontWeight: '800', color: tone }, s.num]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
    </Pressable>
  );
}

/** One step of the day: a big tappable card with its number (a tick when done), what it is, and where it stands. */
/** Ops Home: what was confirmed in 7b for the next day: per route and the products (client 6-Dec-2026). */
function ConfirmedOrders({ day, conf, sum, onPress }: { day: number; conf: { at: number; by: string }; sum: ReturnType<typeof db.ordersSummary>; onPress: () => void }) {
  const [all, setAll] = useState(false);
  const date = new Date(day).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  const crt = (n: number, per: number) => { if (!(per > 1)) return ''; const c = Math.floor(n / per), l = Math.round((n - c * per) * 1000) / 1000; return c ? `${c} cr${l ? ` + ${l}` : ''}` : `${l} loose`; };
  const shown = all ? sum.products : sum.products.slice(0, 6);
  return (
    <Pressable onPress={onPress} style={[s.card, { gap: 4, borderColor: '#BFE3C9', backgroundColor: '#F4FBF6' }]} accessibilityRole="button">
      <View style={s.row}>
        <Ionicons name="checkmark-done-circle" size={20} color={C.green} />
        <Text style={{ flex: 1, fontSize: 16, fontWeight: '800', color: C.ink }}>{date} orders confirmed</Text>
      </View>
      <Text style={s.sub}>{new Date(conf.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}{conf.by ? ` by ${conf.by}` : ''} · {sum.shops} shop{sum.shops === 1 ? '' : 's'} · {sum.packets} packets</Text>
      {sum.routes.map((r) => (
        <View key={r.route} style={[s.row, { paddingVertical: 3, borderTopWidth: 1, borderColor: C.line }]}>
          <Text style={[s.t, { flex: 1, fontWeight: '700' }]}>{r.route}</Text>
          <Text style={[s.sub, s.num, { width: 70, textAlign: 'right' }]}>{r.shops} shop{r.shops === 1 ? '' : 's'}</Text>
          <Text style={[s.t, s.num, { width: 80, textAlign: 'right', fontWeight: '800' }]}>{r.packets} pkts</Text>
        </View>
      ))}
      {sum.products.length > 0 && <Text style={[s.label, { marginTop: 6 }]}>Products</Text>}
      {shown.map((x) => (
        <View key={x.id} style={[s.row, { paddingVertical: 2 }]}>
          <Text style={[s.t, { flex: 1, fontSize: 14 }]} numberOfLines={1}>{x.name}{packTag(x) ? <Text style={s.sub}> {packTag(x)}</Text> : null}</Text>
          <Text style={[s.sub, s.num, { width: 80, textAlign: 'right' }]}>{crt(x.qty, x.per_crate)}</Text>
          <Text style={[s.t, s.num, { width: 70, textAlign: 'right', fontWeight: '700' }]}>{x.qty}</Text>
        </View>
      ))}
      {sum.products.length > 6 && <Text onPress={() => setAll(!all)} suppressHighlighting style={{ color: C.blue, fontWeight: '700', paddingTop: 4 }}>{all ? 'Show less' : `All ${sum.products.length} products ›`}</Text>}
    </Pressable>
  );
}

export function Step({ n, label, icon, title, sub, done, onPress }: { n: number; label?: string; icon: keyof typeof Ionicons.glyphMap; title: string; sub: string; done: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`Step ${label ?? n}: ${title}. ${sub}`}
      style={({ pressed }) => [s.card, s.row, { paddingVertical: 16, gap: 14, opacity: pressed ? 0.75 : 1, borderColor: done ? '#BFE0CB' : C.line }]}>
      <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: done ? C.greenSoft : C.blueSoft }}>
        {done ? <Ionicons name="checkmark" size={24} color={C.green} /> : <Text style={{ color: C.blue, fontWeight: '800', fontSize: 18 }}>{label ?? n}</Text>}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <View style={s.row}><Ionicons name={icon} size={20} color={C.ink} /><Text style={{ fontSize: 18, fontWeight: '800', color: C.ink }}>{title}</Text></View>
        <Text style={[s.sub, { fontSize: 15 }]} numberOfLines={2}>{sub}</Text>
      </View>
      <Ionicons name="chevron-forward" size={22} color={C.sub} />
    </Pressable>
  );
}

/** Today's orders product by product against the stock (1.38.5): ordered, billed, still to bill, in stock, short. */
function OrdersVsStock({ vs, onOpen }: { vs: ReturnType<typeof db.ordersVsStock>; onOpen: (id: number) => void }) {
  const [all, setAll] = useState(false);
  const shown = all ? vs.list : vs.list.filter((x) => x.short > 0).slice(0, 8);
  const bad = vs.shortCount > 0;
  return (
    <View style={[s.card, { gap: 4, borderColor: bad ? '#F0C9B8' : '#BFE3C9', backgroundColor: bad ? '#FFF7F3' : '#F4FBF6' }]}>
      <View style={s.row}>
        <Ionicons name={bad ? 'alert-circle' : 'checkmark-circle'} size={20} color={bad ? C.red : C.green} />
        <Text style={{ flex: 1, fontSize: 16, fontWeight: '800', color: C.ink }}>Today's orders vs stock</Text>
      </View>
      <Text style={s.sub}>{vs.shops} shop{vs.shops === 1 ? '' : 's'} · {vs.list.length} product{vs.list.length === 1 ? '' : 's'} · {bad ? `${vs.shortCount} short: the stock does not cover the orders not billed yet` : 'the stock covers every order not billed yet'} · tap a product for its shops</Text>
      {shown.map((x) => (
        <Pressable key={x.id} onPress={() => onOpen(x.id)} accessibilityRole="button" style={[s.row, { paddingVertical: 4, borderTopWidth: 1, borderColor: C.line, gap: 8 }]}>
          <View style={{ flex: 1 }}>
            <Text style={[s.t, { fontSize: 14, fontWeight: '700' }]} numberOfLines={1}>{x.name}{packTag(x) ? <Text style={s.sub}> {packTag(x)}</Text> : null}</Text>
            <Text style={s.sub}>ordered {x.ordered}{x.billed ? ` · billed ${x.billed}` : ''}{x.billed ? ` · to bill ${x.toBill}` : ''} · in stock {x.stock}</Text>
          </View>
          {x.short > 0 ? <Text style={[s.num, { color: C.red, fontWeight: '800', fontSize: 15 }]}>{x.short} short</Text> : <Text style={[s.num, { color: C.green, fontWeight: '700', fontSize: 13 }]}>OK</Text>}
          <Ionicons name="chevron-forward" size={16} color={C.sub} />
        </Pressable>
      ))}
      {(all || vs.list.length > shown.length) && <Text onPress={() => setAll(!all)} suppressHighlighting style={{ color: C.blue, fontWeight: '700', paddingTop: 4 }}>{all ? 'Show only the short ones' : `All ${vs.list.length} products ›`}</Text>}
    </View>
  );
}
