import React, { useCallback } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import * as cloud from '../cloud';
import * as track from '../track';
import { C, s, useData, Btn } from '../ui';
import { DAY, inr, whenText } from '../logic';
import DateBar from './DateBar';
import FullHome, { Step } from './Home';
import FullStockHome from './StockHome';
import { Tile } from './Dashboard';
import { ShortCard } from './ShortTrail';
import FinalCountGap from './FinalCountGap';
import WrongDayCount from './WrongDayCount';
import ShopReturns from './ShopReturns';
import AutoPack from './AutoPack';
import { NotMarked, OrdersToLoad } from './Dispatch';

/**
 * 1.46.61 (client 2-Jan-2027: "staff need is increasing, simplify the app"): each login's Home shows only its own work, five steps at most.
 * Nothing was taken out: the page with every step is "Everything else" (AllSteps), as it was. What needs a person's attention shows only when there is some.
 */
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const rs = (n: number) => inr(Math.round(n));

function Page({ sub, children }: { sub?: string; children: React.ReactNode }) {
  const [day] = useData(() => db.workDay()), name = db.getBiz().name;
  useFocusEffect(useCallback(() => { try { db.recordShortDays(); } catch { /* look only */ } }, [])); // the old Home did this each time it opened
  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <Text style={[s.h1, { fontSize: 24 }]} numberOfLines={1}>{name}</Text>
        {sub ? <Text style={s.sub}>{sub}</Text> : null}
        <DateBar />
        <FinalCountGap day={day - DAY} />
        <WrongDayCount />
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}
/** Small buttons for the jobs that come up now and then, and the way to the full page. */
function Also({ go, items, last = 'Everything else' }: { go: (x: string, p?: object) => void; items: [string, keyof typeof Ionicons.glyphMap, string, object?][]; last?: string }) {
  return (
    <View style={{ gap: 8, marginTop: 6 }}>
      <Text style={s.label}>Sometimes needed</Text>
      <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>{items.map(([t, icon, to, p]) => <Btn key={t} small kind="ghost" icon={icon} title={t} onPress={() => go(to, p)} style={{ flexGrow: 1, flexBasis: '47%' }} />)}</View>
      <Pressable onPress={() => go('AllSteps')} accessibilityRole="button" style={[s.row, { justifyContent: 'center', paddingVertical: 10 }]}><Text style={{ color: C.blue, fontWeight: '700' }}>{last} ›</Text></Pressable>
    </View>
  );
}
/** The day's shortage and excess of everybody in packets and ₹: as kept, or worked out now. */
const dayShort = (day: number) => {
  let x = db.shortRecorded(day) as db.ShortDay | null;
  if (!x) try { x = db.shortPeople(day); } catch { /* not ready */ }
  const people = x?.people ?? [], sum = (k: 'short' | 'more' | 'loss' | 'gain') => Math.round(people.reduce((a, p) => a + p[k], 0) * 1000) / 1000;
  return { people, short: sum('short'), more: sum('more'), loss: sum('loss'), gain: sum('gain') };
};
const shortText = (d: ReturnType<typeof dayShort>) => [d.short ? `${d.short} short ${rs(d.loss)}` : '', d.more ? `${d.more} extra ${rs(d.gain)}` : ''].filter(Boolean).join(' · ');
const sentText = (l: { x: number | null }[]) => { const sum = (k: 1 | -1) => l.reduce((a, r) => a + Math.max(0, k * (r.x ?? 0)), 0), a = sum(1), b = sum(-1); return `${a ? ` · ${a} extra` : ''}${b ? ` · ${b} short` : ''}`; };
type Look = { t: string; to: string; p?: object };
/** Only when something is wrong: one line each, tap to put it right. */
function LookAt({ list, go }: { list: Look[]; go: (x: string, p?: object) => void }) {
  if (!list.length) return null;
  return (
    <View style={[s.card, { gap: 0, backgroundColor: C.redSoft, borderColor: '#F0C9B8' }]} accessibilityRole="alert">
      <View style={s.row}><Ionicons name="warning" size={20} color={C.red} /><Text style={[s.h2, { color: C.red }]}>Needs attention</Text></View>
      {list.map((x) => <Pressable key={x.t} onPress={() => go(x.to, x.p)} accessibilityRole="button" style={[s.row, { paddingVertical: 9 }]}><Text style={[s.t, { flex: 1, fontWeight: '700' }]}>{x.t}</Text><Ionicons name="chevron-forward" size={18} color={C.red} /></Pressable>)}
    </View>
  );
}

/** Office (ops), in the client's order (2-Jan-2027): bill into stock, bills made, stock checked with the difference and its value, then money, tomorrow, close. */
export function OfficeHome({ navigation }: any) {
  const [d] = useData(() => {
    const day = db.workDay(), sp = db.stockPointsDay(day), next = day + DAY, riders = db.riderBoard(day);
    return { day, got: sp.godown.received, sent: db.gcmmfExtraList(day), counted: db.shelfCountsOn(day, true).length, diff: dayShort(day), bills: sp.total.orders, done: sp.total.delivered, shops: db.requestShops(day).filter((o) => o.n === 1).length, mm: db.billMismatches(day).length,
      below: db.belowZero(db.dayEnd()).length, short: day === db.workDay() ? db.ordersVsStock(day).shortCount : 0, riders, left: riders.filter((x) => x.left).length,
      bill: db.billTonight(day), paid: db.sentToGcmmf(day), collected: db.dashMoney(day).collected, night: db.nightCounts(day).some((c) => c.day === day), next: db.ordersSaved(next), conf: db.ordersConfirmed(next), indent: db.indentOf(next).size, closed: !!db.dayClosed(day), empty: db.productCount() === 0,
      own: db.myId() > 0 ? db.dispatchOrders(day, db.myId()).filter((o) => !o.counter && !o.delivered_at).length : 0 };
  });
  const go = (x: string, p?: object) => navigation.navigate(x, p), b = d.bill, conf = !!d.conf && !d.conf.changed;
  const look: Look[] = [];
  if (d.empty) look.push({ t: 'Load your product and shop lists first', to: 'AllSteps' });
  if (d.below) look.push({ t: `${plural(d.below, 'product')} below zero stock: a GCMMF bill may be missing`, to: 'AllSteps' });
  if (d.mm) look.push({ t: `${plural(d.mm, 'bill')} not the same as the order`, to: 'Requests', p: { day: d.day } });
  if (d.short) look.push({ t: `${plural(d.short, 'product')} short for the orders not billed yet`, to: 'Requests', p: { day: d.day } });
  return (
    <Page sub="Office">
      <LookAt list={look} go={go} />
      <ShopReturns />
      <OrdersToLoad navigation={navigation} />
      <Step n={1} icon="document-text-outline" title="GCMMF bill" done={d.got > 0} sub={d.got ? `${d.got} packets received${sentText(d.sent)}` : 'Scan or upload the bill, type extra or short crates'} onPress={() => go('Bills')} />
      <Step n={2} icon="list-outline" title="Today's orders and bills" done={d.bills > 0 && !d.mm}
        sub={d.shops || d.bills ? `${plural(d.shops, 'shop')} · ${plural(d.bills, 'bill')} made · ${d.done} delivered` : 'No orders yet: tap to take them'} onPress={() => go('Requests', { day: d.day })} />
      <Step n={3} icon="search-outline" title="Stock check and difference" done={d.counted > 0}
        sub={d.counted ? `${d.counted} counted · ${shortText(d.diff) || 'no difference'}` : 'After the bills: difference kept in ₹'} onPress={() => go('ShelfStock', { morning: true })} />
      <Step n={4} icon="wallet-outline" title="Tonight's money" done={d.night}
        sub={`${rs(d.collected)} from shops · paid GCMMF ${rs(d.paid)}${b.pay != null && b.pay > 0 ? ` · to pay ${rs(b.pay)}` : ''}`} onPress={() => go('NightMoney')} />
      <Step n={5} icon="calendar-number-outline" title="Tomorrow's orders and indent" done={conf && d.indent > 0}
        sub={d.next ? `${plural(d.next, 'shop')} · ${conf ? 'confirmed ✓' : 'not confirmed yet'} · ${d.indent ? 'indent saved ✓' : 'indent not saved'}` : 'Change only what is different from the last order'} onPress={() => go('Requests', { day: d.day + DAY })} />
      <Step n={6} icon={d.closed ? 'lock-closed' : 'lock-closed-outline'} title="Close the day" done={d.closed} sub={d.closed ? 'Closed. Tap to see the day.' : 'Expenses, balances, daily report, then close'} onPress={() => go('DayClose')} />
      {d.own > 0 && <Btn icon="bicycle-outline" kind="butter" title={`My deliveries (${d.own} to deliver)`} onPress={() => go('MyDeliveries')} />}
      <ShortCard navigation={navigation} />
      <Also go={go} items={[[d.riders.length ? `Load riders (${d.left} of ${d.riders.length} left)` : 'Load riders', 'bus-outline', 'LoadRiders'], ['New order after loading', 'person-add-outline', 'NewOrder', { deliver: true }], ["One shop's bill", 'add-circle-outline', 'NewOrder', {}], ['All shops: paid and due', 'people-outline', 'Collect']]} />
    </Page>
  );
}

/** Cash with people, banks, GCMMF (client 2-Jan-2027: "from 1st of this month, keep the 3 tiles"): start, in, out and now, each on its own line. */
function MoneyThree({ d, go }: { d: ReturnType<typeof db.moneyTiles>; go: (x: string, p?: object) => void }) {
  const dm = (k: string) => `${k.slice(8, 10)}-${k.slice(5, 7)}`, neg = (v: number) => `${v < 0 ? '−' : ''}${rs(Math.abs(v))}`;
  const of = (a: string) => d.book.find((x) => x.acct === a), g = of('GCMMF'), banks = [of('BOI'), of('Central Bank')].filter((x): x is db.BookLine => !!x?.start && (x.acct === 'BOI' || !!x.expected || !!x.start.amount));
  const sum = (f: (x: db.BookLine) => number) => banks.reduce((a, x) => a + f(x), 0), eve = db.dayKey(db.daysBefore(d.from + DAY / 2, 1)), people = d.people.filter((p) => Math.abs(p.closing) >= 1).sort((a, b) => Math.abs(b.closing) - Math.abs(a.closing));
  const One = ({ icon, name, now, lines, foot, to, p }: { icon: keyof typeof Ionicons.glyphMap; name: string; now: number | null; lines: [string, number][]; foot?: string; to: string; p?: object }) => (
    <Pressable onPress={() => go(to, p)} accessibilityRole="button" accessibilityLabel={`${name}: ${now == null ? 'not typed' : neg(now)}`} style={[s.card, { gap: 4 }]}>
      <View style={s.row}><Ionicons name={icon} size={20} color={C.blue} /><Text style={[s.t, { flex: 1, fontWeight: '700' }]}>{name}</Text><Text style={[s.num, { fontSize: 20, fontWeight: '800', color: now == null ? C.sub : now < 0 ? C.red : C.ink }]}>{now == null ? 'Not typed' : neg(now)}</Text></View>
      {now != null && <View style={s.row}>{lines.map(([t, v]) => <View key={t} style={{ flex: 1 }}><Text style={[s.sub, { fontSize: 11 }]}>{t}</Text><Text style={[s.num, { fontSize: 13, fontWeight: '700', color: C.ink }]}>{neg(v)}</Text></View>)}</View>}
      {foot ? <Text style={[s.sub, { fontSize: 11 }]}>{foot}</Text> : null}
    </Pressable>);
  return (
    <View style={{ gap: 8 }}>
      {!d.set && db.isAdmin() && <Btn small kind="butter" icon="flag-outline" title="Start these three from a date" onPress={() => go('MoneyStart')} />}
      <One icon="people-outline" name="Cash with people" now={d.cash.now} lines={[[d.set ? `Night of ${dm(eve)}` : 'Start 07-12', d.cash.opening], ['Came in', d.cash.inn], ['Sent on', d.cash.out]]}
        foot={people.map((p) => `${p.name.split(' ')[0]} ${neg(p.closing)}`).join(' · ') || 'Nobody holds money'} to="CashHand" />
      <One icon="card-outline" name="Bank balances (expected)" now={banks.length ? sum((x) => x.expected ?? 0) : null} lines={banks.length ? [[`Night of ${dm(banks[0].start!.k)}`, sum((x) => x.start!.amount)], ['Came in', sum((x) => x.since!.inn + Math.max(0, x.since!.adj))], ['Went out', sum((x) => x.since!.out + Math.max(0, -x.since!.adj))]] : []}
        foot={banks.map((x) => `${x.acct} ${neg(x.expected ?? 0)}${x.statement ? ` · original on ${dm(x.statement.k)} ${neg(x.statement.amount)}` : ''}`).join(' · ')} to="Balances" p={{ acct: 'BOI' }} />
      <One icon="business-outline" name="GCMMF balance (expected)" now={g?.expected ?? null} lines={g?.start && g.since ? [[`Night of ${dm(g.start.k)}`, g.start.amount], ['Paid', g.since.inn], ['Bills', g.since.out - g.since.crates - g.since.adj]] : []}
        foot={g?.statement ? `original on ${dm(g.statement.k)} ${neg(g.statement.amount)} · bills are less empty crates · tonight's bill not taken off yet` : undefined} to="GcmmfAccount" />
      {d.set && <Pressable onPress={() => go('OldMoney')} accessibilityRole="button" style={{ alignSelf: 'flex-end', paddingVertical: 4 }}><Text style={{ color: C.blue, fontWeight: '700', fontSize: 13 }}>Entries before {dm(db.dayKey(d.from))} ›</Text></Pressable>}
    </View>
  );
}

/** Admin: where the business stands, on one page. */
export function OwnerHome({ navigation }: any) {
  const [d] = useData(() => {
    const day = db.workDay(), m = db.dashMoney(day);
    return { day, m, pl: db.dayTally(day).pl, money: db.moneyTiles(day), bill: db.billTonight(day),
      diff: dayShort(day) };
  });
  const go = (x: string, p?: object) => navigation.navigate(x, p), { m, bill: b } = d;
  return (
    <Page>
      <MoneyThree d={d.money} go={go} />
      <View style={[s.row, { flexWrap: 'wrap', gap: 8, alignItems: 'stretch' }]}>
        <Tile label="Expected profit" value={inr(d.pl.book)} tone={d.pl.book < 0 ? C.red : C.green} sub={`realised ${inr(d.pl.realised)}`} onPress={() => go('DayTally')} />
        <Tile label="Sales today" value={inr(m.sales)} onPress={() => go('Reports', { tab: 'Sales' })} />
        <Tile label="Collected today" value={inr(m.collected)} tone={C.green} sub="tap: all shops" onPress={() => go('Collect')} />
        <Tile label="Shops to pay" value={inr(m.pendingOld + m.pendingToday)} tone="#8A5A0B" sub={`old ${inr(m.pendingOld)} · today ${inr(m.pendingToday)}`} onPress={() => go('Dues', { tab: 'prev' })} />
        <Tile label={'GCMMF bill tonight'} value={b.total > 0 ? `${b.bills ? '' : '≈ '}${rs(b.total)}` : 'No orders yet'} tone={b.bills ? C.ink : '#8A5A0B'}
          sub={b.pay == null ? undefined : b.pay > 0 ? `to pay ${rs(b.pay)}` : 'paid ✓'} onPress={() => go('BillTonight')} />
        <Tile label="Shortage and excess" value={!d.diff.people.length ? 'Not counted yet' : shortText(d.diff) || 'None ✓'} tone={d.diff.short ? C.red : C.ink}
          sub={d.diff.people.filter((p) => p.short || p.more).map((p) => `${p.who.split(' ')[0]} ${[p.short ? `${p.short} short` : '', p.more ? `${p.more} extra` : ''].filter(Boolean).join(', ')}`).join(' · ') || undefined} onPress={() => go('ShortTrail')} />
      </View>
      <Btn icon="briefcase-outline" title="The day's work (office page)" onPress={() => go('Office')} />
      <Btn kind="butter" icon="logo-whatsapp" title="Send daily report" onPress={() => go('SendReport')} />
      <Also go={go} items={[['Match a statement', 'cloud-upload-outline', 'StatementMatch'], ['Ask about your business', 'chatbubbles-outline', 'Ask']]} last="Full dashboard and everything else" />
    </Page>
  );
}

/** Stock point: return stock, load, vans back, cash, final count. */
export function PointHome({ navigation }: any) {
  const [d] = useData(() => {
    const day = db.workDay(), off = db.stockMismatch(day), own = db.canRecordOwnCash() ? cloud.session()?.user.name ?? '' : '';
    return { day, m: db.shelfCountsOn(day, true).length, f: db.shelfCountsOn(day).length, mOff: off.filter((x) => x.kind === 'mcount' && x.counted != null).length, fOff: off.filter((x) => x.kind === 'count').length, in: db.stockPointsDay(day).godown.received,
      give: db.loadChecks(day).filter((x) => !x.direct), toType: db.isWorkToday() ? db.loadsToType(day) : [], back: db.vanBackPlan(day), below: db.belowZero(db.dayEnd()).length, all: db.collectsAll(db.myId()),
      cash: own ? db.cashLedger(day).people.find((p) => p.name === own)?.closing ?? 0 : null };
  });
  const go = (x: string, p?: object) => navigation.navigate(x, p), money = d.all || d.cash != null, typed = d.give.filter((x) => x.given?.typed).length, back = d.back.filter((x) => x.saved).length;
  const look: Look[] = d.toType.map((x) => ({ t: `${x.name}: ${x.typed ? 'more to add to the load' : 'load not typed'}`, to: 'GiveLoad', p: { uid: x.uid } }));
  if (d.below) look.push({ t: `${plural(d.below, 'product')} below zero: tell the office`, to: 'AllSteps' });
  return (
    <Page sub="Uttamam stock point">
      {cloud.canUploadBills() && !d.in && <Btn icon="document-text-outline" title="GCMMF bill not in yet: scan or upload" onPress={() => go('Bills')} />}
      <LookAt list={look} go={go} />
      <ShopReturns />
      <OrdersToLoad navigation={navigation} />
      <Step n={1} icon="sunny-outline" title={db.returnStock()} done={d.m > 0} sub={d.m ? `${d.m} counted · ${d.mOff ? `${d.mOff} did not match` : 'all match'}` : 'Count what was given to the stock point'} onPress={() => go('ShelfStock', { morning: true })} />
      <Step n={2} icon="bicycle-outline" title="Load riders" done={d.give.length > 0 && typed === d.give.length && !d.toType.length} sub={d.give.length ? `${typed} of ${d.give.length} loads typed` : 'Type the packets given to each rider'} onPress={() => go('GiveLoad')} />
      <Step n={3} icon="bus-outline" title="Vans back" done={d.back.length > 0 && back === d.back.length} sub={d.back.length ? `${back} of ${d.back.length} vans counted` : 'Count what comes back on each van'} onPress={() => go('VanBack')} />
      {money && <Step n={4} icon="wallet-outline" title="Cash and UPI" done={false} sub={d.cash != null ? `${inr(d.cash)} with you · enter what shops paid and what you give` : 'Enter what shops paid'} onPress={() => go(d.all ? 'Money' : 'CashHand')} />}
      <Step n={money ? 5 : 4} icon="file-tray-full-outline" title="Final count" done={d.f > 0} sub={d.f ? `${d.f} counted · ${d.fOff ? `${d.fOff} did not match` : 'all match'}` : 'After the vans are back: count the shelf'} onPress={() => go('ShelfStock')} />
      <ShortCard navigation={navigation} />
      <Also go={go} items={[...(db.isWorkToday() ? [['New order', 'person-add-outline', 'NewOrder', { deliver: true }] as [string, any, string, object]] : []), ['Packing list', 'cube-outline', 'Packing'], ['Sale to a shop here', 'storefront-outline', 'StockSale'], ['Stock now', 'layers-outline', 'StockPointStock']]} />
    </Page>
  );
}

/** Riders: deliver, collect, give the cash. */
export function RiderHome({ navigation }: any) {
  const [d] = useData(() => {
    const day = db.workDay(), c = db.collectRoute(db.myId()), has = c.am.length + c.pm.length > 0 || db.collectsAll(db.myId()), own = db.canRecordOwnCash() ? cloud.session()?.user.name ?? '' : '';
    return { mine: db.myDay(day), coll: has ? db.collectList(db.myId(), 'all', day) : null, left: track.notMarked(), cash: own ? db.cashLedger(day).people.find((p) => p.name === own)?.closing ?? 0 : null };
  });
  const go = (x: string, p?: object) => navigation.navigate(x, p), { orders, delivered } = d.mine, bill = cloud.canUploadBills() ? 1 : 0;
  return (
    <Page>
      <NotMarked shops={d.left} onPress={() => go('MyDeliveries')} />
      {bill > 0 && <Step n={1} icon="document-text-outline" title="GCMMF bill" done={false} sub="Scan or upload it: it goes into stock" onPress={() => go('Bills')} />}
      <Step n={bill + 1} icon="bicycle-outline" title="My deliveries" done={orders > 0 && delivered === orders} sub={orders ? `${delivered} of ${orders} delivered` : 'No orders given to you yet'} onPress={() => go('MyDeliveries')} />
      {d.coll && <Step n={bill + 2} icon="wallet-outline" title="Collect money" done={d.coll.shops.length > 0 && !d.coll.open} sub={`${d.coll.open} of ${plural(d.coll.shops.length, 'shop')} still owe ${inr(d.coll.due)} · paid today ${inr(d.coll.paid)}`} onPress={() => go('Collect')} />}
      {d.cash != null && <Step n={bill + (d.coll ? 3 : 2)} icon="cash-outline" title="Give cash" done={Math.abs(d.cash) < 0.005} sub={Math.abs(d.cash) < 0.005 ? 'Nothing with you' : `${inr(d.cash)} with you · hand over or deposit`} onPress={() => go('CashHand')} />}
      <ShortCard navigation={navigation} />
      <View style={[s.row, { gap: 8, flexWrap: 'wrap' }]}>
        <Btn small kind="ghost" icon="location-outline" title="Shop locations" onPress={() => go('ShopLocations')} style={{ flexGrow: 1 }} />
      </View>
    </Page>
  );
}

/** One page for every money entry: what happened? Each line opens the right form, already set. */
export function Money({ navigation }: any) {
  const [d] = useData(() => {
    const day = db.workDay(), ops = db.isOps(), me = cloud.session()?.user.name ?? '', cash = ops || db.canRecordOwnCash() ? db.cashLedger(day) : null;
    return { ops, own: cash && !ops, day, paid: db.collectList(db.myId(), 'all', day).paid, people: (cash?.people ?? []).filter((p) => (ops || p.name === me) && Math.abs(p.closing) >= 1).sort((a, b) => b.closing - a.closing), bill: ops ? db.billTonight(day) : null, sent: ops ? db.sentToGcmmf(day) : 0 };
  });
  const go = (x: string, p?: object) => navigation.navigate(x, p), b = d.bill;
  const Line = ({ icon, t, sub, to, p }: { icon: keyof typeof Ionicons.glyphMap; t: string; sub: string; to: string; p?: object }) => (
    <Pressable onPress={() => go(to, p)} accessibilityRole="button" style={[s.row, { gap: 12, paddingVertical: 12, borderTopWidth: 1, borderColor: C.line }]}>
      <Ionicons name={icon} size={24} color={C.blue} /><View style={{ flex: 1 }}><Text style={{ fontSize: 17, fontWeight: '800', color: C.ink }}>{t}</Text><Text style={s.sub}>{sub}</Text></View><Ionicons name="chevron-forward" size={20} color={C.sub} />
    </Pressable>);
  const Sum = ({ k, v, tone = C.ink }: { k: string; v: string; tone?: string }) => <View style={s.row}><Text style={[s.t, { flex: 1 }]}>{k}</Text><Text style={[s.t, s.num, { fontWeight: '800', color: tone }]}>{v}</Text></View>;
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        <DateBar />
        <View style={[s.card, { gap: 4 }]}>
          <Sum k="Shops paid" v={inr(d.paid)} tone={C.green} />
          {d.ops && <Sum k="Paid to GCMMF" v={inr(d.sent)} />}
          {b?.pay != null && <Sum k={b.pay > 0 ? 'Still to pay GCMMF' : 'GCMMF'} v={b.pay > 0 ? rs(b.pay) : 'paid ✓'} tone={b.pay > 0 ? C.red : C.green} />}
          {d.people.length > 0 && <Text style={[s.label, { marginTop: 6 }]}>{d.ops ? 'Money with people now' : 'With you now'}</Text>}
          {d.people.map((p) => <Sum key={p.name} k={p.name} v={inr(p.closing)} tone={p.closing < 0 ? C.red : C.ink} />)}
        </View>
        <View style={[s.card, { gap: 0 }]}>
          <Text style={[s.h2, { paddingBottom: 8 }]}>What happened?</Text>
          <Line icon="storefront-outline" t="A shop paid" sub="Cash or UPI from a shop" to="Collect" />
          {(d.ops || d.own) && <Line icon="people-outline" t="Cash was given or deposited" sub="To another person, or into the bank" to="CashHand" />}
          {d.ops && <Line icon="business-outline" t="BOI paid GCMMF" sub="Sent straight from the bank" to="BankCheck" p={{ form: 'out' }} />}
          {d.ops && <Line icon="person-outline" t="A person paid GCMMF" sub="From their own account" to="CashHand" p={{ how: 'gcmmf' }} />}
          {d.ops && <Line icon="arrow-redo-outline" t="BOI sent money to a person" sub="They will pay GCMMF from their account" to="CashHand" p={{ from: 'BOI' }} />}
          {d.ops && <Line icon="receipt-outline" t="An expense was paid" sub="Diesel, salary, rent, loading" to="Expenses" />}
        </View>
        {d.ops && <Pressable onPress={() => go('MoneyTrail')} accessibilityRole="button" style={[s.row, { justifyContent: 'center', paddingVertical: 8 }]}><Text style={{ color: C.blue, fontWeight: '700' }}>Where all the money is ›</Text></Pressable>}
      </ScrollView>
    </SafeAreaView>
  );
}

/** The packing lists of the stock point, today's and tomorrow's. */
export function Packing() {
  const [d] = useData(() => { const day = db.workDay(); return { day, a: db.autoPackLists(day), ca: db.ordersConfirmed(day), b: db.autoPackLists(day + DAY), cb: db.ordersConfirmed(day + DAY) }; });
  return <SafeAreaView style={s.screen} edges={['bottom']}><ScrollView contentContainerStyle={s.pad}><DateBar /><AutoPack lists={d.a} day={d.day} conf={d.ca} /><AutoPack lists={d.b} day={d.day + DAY} conf={d.cb} /></ScrollView></SafeAreaView>;
}
/** The page with every step, as Home was before. */
export const AllSteps = (p: any) => (db.isStockUser() ? <FullStockHome {...p} /> : <FullHome {...p} />);
