import React, { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, useData, Btn } from '../ui';
import { whenText, inr, groupOf, packTag, countKey } from '../logic';
import DateBar from './DateBar';
import { GcmmfDay, asOn } from './GcmmfDay';

const r3 = (n: number) => Math.round(n * 1000) / 1000;
/** 40 packets with 12 a crate -> "3 cr + 4"; nothing to say for loose items. */
const crt = (n: number, per: number) => {
  if (!(per > 1) || n <= 0) return '';
  const c = Math.floor(r3(n / per)), l = r3(n - c * per);
  return `${c} cr${l ? ` + ${l}` : ''}`;
};
const ddmm = (k: string | null) => (k ? k.slice(8, 10) + '-' + k.slice(5, 7) : '');

/**
 * The dashboard (client 5-Dec-2026), for admin, ops, the investor and the Uttamam stock point: the day's money (sales, collected, pending
 * older + today, bank, cash in hand, GCMMF balance, crates) and the Uttamam stock point stock of every product.
 * Uttamam stock point = morning physical count - all routes - counter sales + returned + leaked packets (see db.stockPointBoard).
 */
export function Dashboard({ navigation }: { navigation: any }) {
  const [d] = useData(() => {
    const day = db.workDay(), stock = db.isStockUser();
    const b = db.stockPointBoard(day);
    return { day, m: db.dashMoney(day), b, dairy: stock ? null : db.dairyStock(day, b.rows), pl: db.dayTally(day).pl,
      // 1.41.3 (client 8-Dec-2026: "show balances in dashboard"): live balances, not only the ones typed at Close the day
      trail: stock ? null : db.moneyTrail(day, 1).gap, cash: stock ? null : db.cashLedger(day), banks: stock ? [] : db.bankBalancesAsOf(day), gl: stock ? null : db.gcmmfBalanceLive(day), book: stock ? [] : db.balanceBook(day), at: stock ? null : { BOI: db.lastMoneyAt('BOI', day), 'Central Bank': db.lastMoneyAt('Central Bank', day), people: db.lastMoneyAt('', day) } as Record<string, number | null>, gday: stock ? null : db.gcmmfDay(day), lines: stock ? [] : db.collectedByLine(day).filter((line) => line.cash || line.upi), biz: db.isAdmin() || db.isPartner() || db.isChecker() ? db.businessAsOf(day) : null, bill: stock ? null : db.billTonight(day), adj: db.isAdmin() || db.isPartner() || db.isChecker() ? db.adjustments(day) : null, sup: stock ? null : db.suppliersOwed(day + 864e5), shops: stock ? [] : db.retailers().filter((r) => Math.abs(r.due) >= 1).sort((a, b) => b.due - a.due) };
  });
  const [allShops, setAllShops] = useState(false);
  const m = d.m, today = db.dayKey(d.day);
  const bal = (v: number | null, k: string | null, money = true) => (v == null ? 'Not typed' : (money ? inr(v) : String(v)));
  // what moved since the typed figures (deposits, UPI, payments out), so the tile is live
  const moved = (bs: typeof d.banks) => { const k = bs.find((b) => b.k)?.k, v = bs.reduce((a, b) => a + b.moved, 0); return k && (v || k !== today) ? `typed ${ddmm(k)}${v ? `, ${v > 0 ? '+' : '−'}${inr(Math.abs(v))} since` : ''}` : ''; };
  const old = (k: string | null) => (k && k !== today ? `as on ${ddmm(k)}` : undefined);
  const fresh = d.b.rows.filter((x) => groupOf(x.category) === 'fresh' || x.total !== 0 || x.held !== 0);
  const dairy = d.dairy;
  const money = !db.isStockUser(); // the Uttamam stock point login sees stock only, no money (client 6-Dec-2026)
  return (
    <View style={{ gap: 10 }}>
      {money && <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>
        <Tile label="Expected profit today" value={inr(d.pl.book)} tone={d.pl.book < 0 ? C.red : C.green} onPress={() => navigation.navigate('BookProfit')} />
        <Tile label="Realised profit today" value={inr(d.pl.realised)} tone={d.pl.realised < 0 ? C.red : C.green} onPress={() => navigation.navigate('ProfitHow')} />
        <Tile label="Sales" value={inr(m.sales)} onPress={() => navigation.navigate('Reports', { tab: 'Sales' })} />
        <Tile label="Collection" value={inr(m.collected)} tone={C.green} onPress={() => navigation.navigate(db.isOps() ? 'Collect' : 'MoneyTrail')} sub={db.isOps() ? 'tap: all shops' : d.trail == null ? undefined : Math.abs(d.trail) < db.TRAIL_OK ? 'all accounted for ✓' : `gap ${inr(Math.abs(Math.round(d.trail)))}: tap to see`} />
        {/* 27-Dec-2026 (client: "a dashboard tile for the expected GCMMF bill for payment"): up beside Collection; pressing it opens the bill, not the typing page */}
        {d.bill && (() => { const b = d.bill, v = b.total; return (
          <Tile label={b.bills ? 'GCMMF bill tonight' : 'GCMMF bill tonight (expected)'} onPress={() => navigation.navigate('BillTonight')}
            value={v > 0 ? `${b.bills ? '' : '≈ '}${inr(b.bills ? v : Math.round(v))}` : 'No orders yet'} tone={b.bills ? C.ink : '#8A5A0B'}
            sub={[`for ${ddmm(b.supply)} supply`, v > 0 ? `with ${b.crates} crates × ₹${b.rate}` : '', b.bills ? `${b.toCome.length ? 'only ' : ''}${b.bills} bill${b.bills > 1 ? 's' : ''} in${b.toCome.length ? `, ${b.toCome.join(' and ')} bill to come` : ''}` : b.indented ? 'from the indent' : v > 0 ? "from the shops' orders, indent not saved" : '',
              v > 0 ? `collected ${inr(Math.round(m.collected))}: ${m.collected < v ? 'short' : 'excess'} ${inr(Math.abs(Math.round(m.collected - v)))}` : '', b.paid > 0 ? `paid GCMMF this day ${inr(b.paid)}` : '', b.pay != null ? (b.pay > 0 ? `to pay ${inr(Math.round(b.pay))} after GCMMF balance and empties` : 'paid ✓') : b.missing > 0 ? 'GCMMF payments not entered: tap' : ''].filter(Boolean).join(' · ')} />); })()}
        <Tile label="Pending · old" value={inr(m.pendingOld)} tone={m.pendingOld > 0 ? '#8A5A0B' : C.ink} onPress={() => navigation.navigate('Dues', { tab: 'prev' })} />
        <Tile label="Pending · today" value={inr(m.pendingToday)} tone={m.pendingToday > 0 ? '#8A5A0B' : C.ink} onPress={() => navigation.navigate('Dues', { tab: 'today' })} />
        {d.book.filter((x) => x.acct !== 'GCMMF').map((x) => <BookTile key={x.acct} x={x} label={`${x.acct} balance`} at={d.at?.[x.acct]} onPress={() => navigation.navigate('Balances', { acct: x.acct })} />)}
        <Tile label="Money with people (now)" value={inr(d.cash?.total ?? 0)} tone={C.ink} onPress={() => navigation.navigate('CashHand')}
          sub={[d.at?.people ? `last entry ${whenText(d.at.people)}` : '', d.cash?.people.filter((p) => Math.abs(p.closing) >= 1).map((p) => `${p.name.split(' ')[0]} ${inr(p.closing)}`).join(' · ') || 'Nobody holds cash'].filter(Boolean).join('\n')} />
        <Tile label="Cash in hand (typed)" value={bal(m.cash, m.cashDay)} sub={old(m.cashDay)} onPress={() => navigation.navigate('DayClose')} />
        {d.gday && <GcmmfTile g={d.gday} onPress={() => navigation.navigate('GcmmfAccount')} />}
        {db.isOps() && <Btn kind="butter" icon="cloud-upload-outline" title="Match a statement: GCMMF, BOI, Central Bank" onPress={() => navigation.navigate('StatementMatch')} style={{ flexBasis: '100%' }} />}
        <Tile label="Unsold stock value" value={inr(d.b.value)} onPress={() => navigation.navigate('UnsoldStock')}
          sub={`${d.b.totals.sellable} pkts at the stock point, at landing price${d.b.totals.held ? ` · +${d.b.totals.held} leaked held` : ''}`} />
        {dairy && <Tile label="Dairy stock" value={inr(dairy.value)} onPress={() => navigation.navigate('UnsoldStock', { group: 'dairy' })}
          sub={dairy.rows.length ? `${dairy.rows.length} product${dairy.rows.length > 1 ? 's' : ''} · ${dairy.packets} pkts, at landing price` : 'No dairy in stock'} />}
        {d.sup && d.sup.list.length > 0 && <Tile label="Owed to other suppliers" value={inr(d.sup.owed)} tone={d.sup.owed > 0 ? C.red : C.ink} onPress={() => navigation.navigate('Suppliers')}
          sub={d.sup.list.filter((x) => Math.abs(x.owed) >= 1).slice(0, 3).map((x) => `${x.name.split(' ')[0]} ${inr(x.owed)}`).join(' · ') || 'all paid'} />}
        <Tile label="Crate balance" onPress={() => navigation.navigate('GcmmfAccount')} value={m.crates == null ? 'Not typed' : `${m.crates} crates`} sub={[old(m.cratesDay), m.shopCrates ? `${m.shopCrates} with shops` : ''].filter(Boolean).join(' · ') || undefined} />
      </View>}
      {money && d.adj && (d.adj.count > 0 || db.isAdmin()) && <Adjustments a={d.adj} navigation={navigation} />}
      {money && d.biz && <MyMoney b={d.biz} cash={d.cash?.total ?? 0} banks={d.banks} gl={d.gl} navigation={navigation} />}
      {money && <Text style={s.sub}>Bank, typed cash and GCMMF balance come from Close the day (Enter money). Cash with people is worked out from the payments entered and the cash given (Cash in hand).</Text>}
      {money && d.cash && d.cash.people.some((p) => Math.abs(p.closing) >= 1) && (
        <Pressable onPress={() => navigation.navigate('CashHand')} style={[s.card, { gap: 4 }]} accessibilityRole="button">
          <View style={s.row}><Ionicons name="wallet-outline" size={20} color={C.blue} /><Text style={[s.h2, { flex: 1 }]}>Cash balance by person</Text><Text style={{ color: C.blue, fontWeight: '700' }}>Open ›</Text></View>
          {d.cash.people.filter((p) => Math.abs(p.closing) >= 1).map((p) => (
            <View key={p.name} style={s.row}><Text style={[s.t, { flex: 1 }]}>{p.name}</Text><Text style={[s.t, s.num, { fontWeight: '800' }]}>{inr(p.closing)}</Text></View>
          ))}
          <View style={[s.row, { borderTopWidth: 1, borderColor: C.line, paddingTop: 4 }]}><Text style={[s.t, { flex: 1, fontWeight: '800' }]}>Total</Text><Text style={[s.t, s.num, { fontWeight: '800' }]}>{inr(d.cash.total)}</Text></View>
        </Pressable>
      )}
      {money && d.shops.length > 0 && (
        <View style={[s.card, { gap: 4 }]}>
          <View style={s.row}><Ionicons name="storefront-outline" size={20} color={C.blue} /><Text style={[s.h2, { flex: 1 }]}>Shop balances ({d.shops.length})</Text>
            <Text onPress={() => navigation.navigate('Dues', { tab: 'prev' })} suppressHighlighting style={{ color: C.blue, fontWeight: '700' }}>Dues ›</Text></View>
          {(allShops ? d.shops : d.shops.slice(0, 8)).map((r) => (
            <Pressable key={r.id} onPress={() => navigation.navigate('Retailer', { id: r.id })} style={[s.row, { paddingVertical: 3 }]} accessibilityRole="button">
              <Text style={[s.t, { flex: 1, fontSize: 14 }]} numberOfLines={1}>{r.name} <Text style={s.sub}>{r.route}</Text></Text>
              <Text style={[s.t, s.num, { fontWeight: '800', color: r.due > 0 ? '#8A5A0B' : C.green }]}>{r.due < 0 ? `${inr(-r.due)} extra` : inr(r.due)}</Text>
            </Pressable>
          ))}
          {d.shops.length > 8 && <Text onPress={() => setAllShops(!allShops)} suppressHighlighting style={{ color: C.blue, fontWeight: '700' }}>{allShops ? 'Show less' : `All ${d.shops.length} shops ›`}</Text>}
          <Pressable onPress={() => navigation.navigate('Dues', { tab: 'prev' })} style={[s.row, { borderTopWidth: 1, borderColor: C.line, paddingTop: 4 }]} accessibilityRole="button"><Text style={[s.t, { flex: 1, fontWeight: '800' }]}>Total with shops</Text>
            <Text style={[s.t, s.num, { fontWeight: '800' }]}>{inr(d.shops.reduce((a, r) => a + r.due, 0))}</Text></Pressable>
        </View>
      )}

      <View style={[s.card, { gap: 6 }]}>
        <View style={s.row}>
          <Ionicons name="cube-outline" size={20} color={C.blue} />
          <Text style={[s.h2, { flex: 1 }]}>Uttamam stock point stock</Text>
          <Pressable onPress={() => navigation.navigate('StockPointStock')} hitSlop={8} accessibilityRole="button">
            <Text style={{ color: C.blue, fontWeight: '700' }}>Full table ›</Text>
          </Pressable>
        </View>
        {!d.b.checked && <Text style={[s.sub, { color: '#8A5A0B' }]}>{db.returnStock()} not saved yet: opening + GCMMF bill is used for now.</Text>}
        <View style={[s.row, { borderBottomWidth: 1, borderColor: C.line, paddingBottom: 4 }]}>
          <Text style={[s.label, { flex: 1 }]}>Product</Text>
          <Text style={[s.label, { width: 92, textAlign: 'right' }]}>Uttamam stock point</Text>
        </View>
        {d.b.totals.held > 0 && <Pressable onPress={() => navigation.navigate('LeakedStock')} accessibilityRole="button"><Text style={{ color: C.red, fontWeight: '700' }}>{d.b.totals.held} leaked packets held (kept apart, not for sale) ›</Text></Pressable>}
        {fresh.length ? fresh.map((x) => (
          <Pressable key={x.id} onPress={() => navigation.navigate('StockHistory', { id: x.id, name: x.name })} style={[s.row, { paddingVertical: 3 }]} accessibilityRole="button">
            <Text style={[s.t, { flex: 1, fontSize: 14 }]} numberOfLines={2}>{x.name}{packTag(x) ? <Text style={s.sub}> {packTag(x)}</Text> : null}</Text>
            <View style={{ width: 92, alignItems: 'flex-end' }}>
              <Text style={[s.t, s.num, { fontWeight: '800', color: x.sellable < 0 ? C.red : C.ink }]}>{x.sellable}</Text>
              {crt(x.sellable, x.per_crate) ? <Text style={[s.sub, { fontSize: 11 }]}>{crt(x.sellable, x.per_crate)}</Text> : null}
              {x.held ? <Text style={[s.sub, { fontSize: 11, color: C.red }]}>+{x.held} leaked held</Text> : null}
            </View>
          </Pressable>
        )) : <Text style={s.sub}>No stock yet.</Text>}
        <Pressable onPress={() => navigation.navigate(money ? 'UnsoldStock' : 'StockPointStock')} style={[s.row, { borderTopWidth: 1, borderColor: C.line, paddingTop: 6 }]} accessibilityRole="button">
          <Text style={[s.t, { flex: 1, fontWeight: '800' }]}>Total good {d.b.totals.held ? <Text style={[s.sub, { color: C.red }]}>(+{d.b.totals.held} leaked held = {d.b.totals.physical} physical)</Text> : null}</Text>
          <Text style={[s.t, s.num, { fontWeight: '800' }]}>{d.b.totals.sellable} pkts{money ? ` · ${inr(d.b.value)}` : ''}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** 1.46.49 (client 28-Dec-2026): the GCMMF balance step by step, so money paid is not read as money left before tonight's bill is in. */
function GcmmfTile({ g, onPress }: { g: ReturnType<typeof db.gcmmfDay>; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[s.card, { flexBasis: '100%', gap: 3, paddingVertical: 10 }]} accessibilityRole="button">
      <View style={s.row}><Text style={[s.label, { fontSize: 12, flex: 1 }]}>GCMMF balance · as on {asOn(g.k)}</Text><Text style={{ color: C.blue, fontWeight: '700', fontSize: 12 }}>Open ›</Text></View>
      <GcmmfDay g={g} />
    </Pressable>
  );
}

/**
 * 1.45.0 (client 17-Dec-2026: "keep bank balance and GCMMF balances as expected… keep BOI and Central Bank separate in dashboard"): one
 * account's expected balance (start statement + every entry since), with the last statement typed and the difference on that date.
 */
export function BookTile({ x, label, onPress, at }: { x: db.BookLine; label: string; onPress: () => void; at?: number | null }) {
  const off = x.diff != null && Math.abs(x.diff) >= 1, stale = !x.statement || x.statement.k < db.dayKey(db.daysBefore(db.workDay(), 1)); // a statement every day
  const sub = [at ? `last entry ${whenText(at)}` : '', x.statement ? `original on ${ddmm(x.statement.k)} ${inr(x.statement.amount)}` : 'no original balance yet',
    x.diff == null ? '' : off ? `different by ${x.diff > 0 ? '+' : '−'}${inr(Math.abs(x.diff))}: match the statement` : 'matched ✓', stale ? `upload the statement: last ${x.statement ? ddmm(x.statement.k) : 'never'}` : ''].filter(Boolean).join(' · ');
  return <Tile label={`${label} (expected)`} value={x.expected == null ? 'Not typed' : inr(x.expected)} tone={off ? C.red : (x.expected ?? 0) < 0 ? '#8A5A0B' : C.ink} sub={sub} onPress={onPress} />;
}

/**
 * 1.41.4 (client 8-Dec-2026: "show my overall money in the business and present money"), admin / investor only. Overall = what was put in
 * (opening + top-ups) + profit so far (Business as on date), less expenses and interest. Present = where it is now: cash with people (live,
 * Cash in hand), bank (typed), with shops, GCMMF balance (typed), stock at landing price, crates with GCMMF at the deposit rate.
 */
function MyMoney({ b, cash, banks, gl, navigation }: { b: NonNullable<ReturnType<typeof db.businessAsOf>>; cash: number; banks: ReturnType<typeof db.bankBalancesAsOf>; gl: ReturnType<typeof db.gcmmfBalanceLive>; navigation: any }) {
  const perBank = banks.some((x) => x.k);
  const putIn = Math.round((b.setup.opening + b.topups) * 100) / 100, crateCount = b.crates?.closing ?? 0, crates = crateCount * b.rate;
  const parts: [string, number, string?][] = [
    ['Cash with people', cash, 'Cash in hand, now'],
    ...(perBank ? banks.map((x): [string, number, string?] => [x.bank, x.amount, x.k ? `typed ${x.k.slice(8, 10)}-${x.k.slice(5, 7)}${x.moved ? `, ${x.moved > 0 ? '+' : '−'}${inr(Math.abs(x.moved))} since` : ''}` : 'not typed'])
      : [['Bank', b.bank?.bank ?? 0, b.bank ? `typed ${ddmm(b.bank.k)}` : 'not typed'] as [string, number, string?]]),
    ['With shops (dues)', b.pending],
    gl ? ['GCMMF balance', gl.balance, `typed ${ddmm(gl.k)}${gl.paid || gl.billed ? `, + paid ${inr(gl.paid)} − bills ${inr(gl.billed)}` : ''}`] : ['GCMMF balance', 0, 'not typed'],
    ['Stock', b.stock, 'landing price'],
    ['Crates with GCMMF', crates, `${crateCount} × ₹${b.rate}`],
    ...(b.owedSuppliers ? [['− Owed to other suppliers', -b.owedSuppliers, 'bills not paid yet'] as [string, number, string?]] : []),
  ];
  const present = Math.round(parts.reduce((a, x) => a + x[1], 0) * 100) / 100, diff = Math.round((present - b.afterCosts) * 100) / 100;
  const Line = ({ t, v, sub, bold, tone }: { t: string; v: string; sub?: string; bold?: boolean; tone?: string }) => (
    <View style={[s.row, { paddingVertical: 2 }]}>
      <Text style={[s.t, { flex: 1, fontSize: 14, fontWeight: bold ? '800' : '400' }]}>{t}{sub ? <Text style={[s.sub, { fontSize: 11 }]}>  {sub}</Text> : null}</Text>
      <Text style={[s.t, s.num, { fontWeight: bold ? '800' : '600', color: tone ?? C.ink }]}>{v}</Text>
    </View>
  );
  return (
    <Pressable onPress={() => navigation.navigate('BusinessAsOf')} style={[s.card, { gap: 4 }]} accessibilityRole="button">
      <View style={s.row}><Ionicons name="briefcase-outline" size={20} color={C.blue} /><Text style={[s.h2, { flex: 1 }]}>My money in the business</Text><Text style={{ color: C.blue, fontWeight: '700' }}>Details ›</Text></View>
      <Line t="Put in" sub={`opening + top-ups since ${ddmm(b.setup.start)}`} v={inr(putIn)} />
      <Line t="+ Profit so far" sub={`${b.days} days`} v={inr(b.profit)} tone={b.profit < 0 ? C.red : C.green} />
      <Line t="= Overall money" v={inr(b.should)} bold />
      <Line t="− Expenses and interest" v={inr(b.expenses + b.interest)} />
      <Line t="= Overall after costs" v={inr(b.afterCosts)} bold />
      <View style={{ borderTopWidth: 1, borderColor: C.line, marginVertical: 4 }} />
      <Text style={[s.label, { fontSize: 12 }]}>Present money (where it is now)</Text>
      {parts.map(([t, v, sub]) => <Line key={t} t={t} sub={sub} v={inr(v)} />)}
      <Line t="= Present money" v={inr(present)} bold />
      <Line t={diff < 0 ? 'Less than overall after costs' : 'More than overall after costs'} v={inr(Math.abs(diff))} bold tone={Math.abs(diff) < 1000 ? C.green : diff < 0 ? C.red : '#8A5A0B'} />
      {(perBank ? banks.some((x) => !x.k) : !b.bank || b.bank.bank === 0) && <Text style={[s.sub, { color: '#8A5A0B' }]}>{perBank ? `Not typed yet: ${banks.filter((x) => !x.k).map((x) => x.bank).join(', ')}` : `Bank is ${b.bank ? '₹0' : 'not typed'}`}: type each bank's balance at Close the day, or present money stays short.</Text>}
    </Pressable>
  );
}

/** 1.43.6 (client 10-Dec-2026: "Show in dashboard if any adjustments done by me or Bhaskara raju"): own money put in (top-ups), per person. */
function Adjustments({ a, navigation }: { a: ReturnType<typeof db.adjustments>; navigation: any }) {
  const dm = (at: number) => { const t = new Date(at); return `${String(t.getDate()).padStart(2, '0')}-${String(t.getMonth() + 1).padStart(2, '0')}-${t.getFullYear()}`; };
  return (
    <Pressable onPress={() => navigation.navigate('BusinessAsOf', { topups: true })} style={[s.card, { gap: 4 }]} accessibilityRole="button">
      <View style={s.row}><Ionicons name="wallet-outline" size={20} color={C.blue} /><Text style={[s.h2, { flex: 1 }]}>Adjustments (own money put in)</Text><Text style={{ color: C.blue, fontWeight: '700' }}>All ›</Text></View>
      {a.people.map((p) => (
        <View key={p.name} style={[s.row, { paddingVertical: 2 }]}>
          <Text style={[s.t, { flex: 1, fontSize: 14, fontWeight: '700', color: p.name === 'Not named' ? '#8A5A0B' : C.ink }]}>{p.name}<Text style={[s.sub, { fontSize: 11 }]}>  {p.count} {p.count === 1 ? 'entry' : 'entries'}</Text></Text>
          <Text style={[s.t, s.num, { fontWeight: '700', color: p.total < 0 ? C.red : C.ink }]}>{inr(p.total)}</Text>
        </View>
      ))}
      <View style={[s.row, { borderTopWidth: 1, borderColor: C.line, paddingTop: 4 }]}>
        <Text style={[s.t, { flex: 1, fontWeight: '800' }]}>Total put in</Text><Text style={[s.t, s.num, { fontWeight: '800' }]}>{inr(a.total)}</Text>
      </View>
      {a.onDay !== 0 && <Text style={[s.sub, { color: C.green }]}>{inr(a.onDay)} put in on this day</Text>}
      {!a.count && <Text style={s.sub}>None yet. Tap to add money you or a partner put in.</Text>}
      {a.count > 0 && <Text style={[s.label, { fontSize: 12, marginTop: 4 }]}>Latest</Text>}
      {a.recent.map((t) => (
        <View key={t.id} style={[s.row, { paddingVertical: 2 }]}>
          <Text style={[s.t, { flex: 1, fontSize: 13 }]} numberOfLines={2}>{dm(t.at)} · {t.partner || 'Not named'}{t.note ? <Text style={[s.sub, { fontSize: 11 }]}>  {t.note}</Text> : null}</Text>
          <Text style={[s.t, s.num, { fontSize: 13, color: t.amount < 0 ? C.red : C.ink }]}>{inr(t.amount)}</Text>
        </View>
      ))}
      {a.people.some((p) => p.name === 'Not named') && db.isAdmin() && <Text style={[s.sub, { color: '#8A5A0B' }]}>Some entries have no name: tap here, then tap an entry to say who put it in.</Text>}
    </Pressable>
  );
}

export function Tile({ label, value, sub, tone = C.ink, onPress }: { label: string; value: string; sub?: string; tone?: string; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={[s.card, { flexBasis: '47%', flexGrow: 1, paddingVertical: 10, gap: 2 }]} accessibilityLabel={`${label}: ${value}`}>
      <Text style={[s.label, { fontSize: 12 }]}>{label}</Text>
      <Text style={[{ fontSize: 18, fontWeight: '800', color: value === 'Not typed' ? C.sub : tone }, s.num]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      {sub ? <Text style={[s.sub, { fontSize: 11 }]}>{sub}</Text> : null}
    </Pressable>
  );
}

const COLS = [
  ['opening', 'Opening'], ['morning', 'Opening + received'], ['receivedLater', '+ Later supplier receipts'], ['routes', '− Van loads'], ['counter', '− Uttamam stock point sale'], ['returned', '+ Returned'], ['fromGcmmf', '+ From GCMMF (leaked replaced)'],
  ['sellable', '= Good stock (for sale)'], ['held', '+ Leaked held'], ['physical', '= Physical stock'], ['closing', 'Closing → next day opening'],
] as const;

/** Every product, how its Uttamam stock point stock is made, and the closing that becomes the next day's opening. */
export default function StockPointStock() {
  const [d] = useData(() => {
    const b = db.stockPointBoard(db.workDay());
    const finalCounts = new Map<number, string>();
    const grouped = new Map<string, { firstId: number; total: number; rows: number }>();
    for (const row of b.rows) {
      if (!row.finalCounted) continue;
      const key = countKey(row.name);
      if (!key) {
        finalCounts.set(row.id, `Final shelf count ${row.closing}`);
        continue;
      }
      const group = grouped.get(key) ?? { firstId: row.id, total: 0, rows: 0 };
      group.firstId = Math.min(group.firstId, row.id);
      group.total += row.closing;
      group.rows++;
      grouped.set(key, group);
    }
    for (const { firstId, total, rows } of grouped.values()) {
      finalCounts.set(firstId, `Final shelf count${rows > 1 ? ' (all cartons)' : ''} ${r3(total)}`);
    }
    return { b, finalCounts };
  });
  const W = 74;
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        <DateBar />
        <Text style={s.sub}>Good stock uses typed van loads and good packets counted back. Until a load is typed, route bills estimate what went out. The van loads column accounts for bills already deducted in the opening + received. Closing uses the saved final shelf count when available and becomes the next day's opening.</Text>
        <ScrollView horizontal>
          <View>
            <View style={[s.row, { gap: 0, borderBottomWidth: 1, borderColor: C.line, paddingBottom: 6, alignItems: 'flex-end' }]}>
              <Text style={[s.label, { width: 150 }]}>Product</Text>
              {COLS.map(([k, t]) => <Text key={k} style={[s.label, { width: W, textAlign: 'right', fontSize: 11 }]}>{t}</Text>)}
            </View>
            {d.b.rows.map((x) => (
              <View key={x.id} style={[s.row, { gap: 0, paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }]}>
                <View style={{ width: 150, gap: 2 }}>
                  <Text style={[s.t, { fontSize: 13 }]} numberOfLines={3}>{x.name}{packTag(x) ? ` ${packTag(x)}` : ''}</Text>
                  {x.morningReceived != null && <Text style={[s.sub, { fontSize: 12, color: C.green }]}>Morning received (physical) {x.morningReceived}</Text>}
                  {d.finalCounts.has(x.id) && <Text style={[s.sub, { fontSize: 12, color: C.green }]}>{d.finalCounts.get(x.id)}</Text>}
                </View>
                {COLS.map(([k]) => (
                  <View key={k} style={{ width: W, alignItems: 'flex-end' }}>
                    <Text style={[s.num, { fontSize: 14, fontWeight: k === 'physical' || k === 'closing' ? '800' : '500', color: k === 'held' && x[k] ? C.red : (x[k] as number) < 0 ? C.red : C.ink }]}>{x[k]}</Text>
                    {k === 'morning' && !x.checked ? <Text style={[s.sub, { fontSize: 10 }]}>not checked</Text> : null}
                    {k === 'closing' && x.finalCounted ? <Text style={[s.sub, { fontSize: 10, color: C.green }]}>counted</Text> : null}
                  </View>
                ))}
              </View>
            ))}
            <View style={[s.row, { gap: 0, paddingVertical: 8 }]}>
              <Text style={[s.t, { width: 150, fontWeight: '800' }]}>Total</Text>
              {COLS.map(([k]) => <Text key={k} style={[s.num, { width: W, textAlign: 'right', fontWeight: '800' }]}>{d.b.totals[k]}</Text>)}
            </View>
          </View>
        </ScrollView>
        {!db.isStockUser() && <Text style={s.sub}>Stock value (landing price, without leaked): {inr(d.b.value)}</Text>}
      </ScrollView>
    </SafeAreaView>
  );
}

/** Tapping "Unsold stock value" (1.44.1, client 17-Dec-2026): what the unsold stock is, product by product, biggest value first. */
export function UnsoldStock({ navigation, route }: any) {
  const dairyOnly = route?.params?.group === 'dairy';
  const [d] = useData(() => {
    const day = db.workDay(), b = db.stockPointBoard(day);
    return { b, dairy: dairyOnly ? db.dairyStock(day, b.rows) : null };
  }, [dairyOnly]);
  const rows = (d.dairy?.rows ?? d.b.rows.filter((x) => x.sellable !== 0)).map((x) => ({ ...x, value: Math.round(x.sellable * x.cost * 100) / 100 }))
    .sort((a, b) => b.value - a.value);
  const noCost = rows.filter((x) => x.sellable > 0 && !x.cost).length;
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        <DateBar />
        <View style={[s.card, { gap: 2 }]}>
          <Text style={s.label}>{dairyOnly ? 'Dairy stock at the Uttamam stock point' : 'Unsold stock at the Uttamam stock point'}</Text>
          <Text style={[s.h1, { fontSize: 26 }]}>{inr(d.dairy?.value ?? d.b.value)}</Text>
          {d.dairy ? <Text style={s.sub}>{d.dairy.packets} packets at landing price · includes Metro purchases</Text>
            : <Text style={s.sub}>{d.b.totals.sellable} good packets at landing price{d.b.totals.held ? ` · ${d.b.totals.held} leaked held not counted` : ''}{!d.b.checked ? ` · ${db.returnStock()} not saved yet` : ''}</Text>}
          {noCost > 0 && <Text style={[s.sub, { color: '#8A5A0B' }]}>{noCost} product{noCost > 1 ? 's have' : ' has'} no landing price yet: counted at ₹0.</Text>}
        </View>
        <View style={[s.card, { gap: 0 }]}>
          <View style={[s.row, { borderBottomWidth: 1, borderColor: C.line, paddingBottom: 6 }]}>
            <Text style={[s.label, { flex: 1 }]}>Product</Text>
            <Text style={[s.label, { width: 64, textAlign: 'right' }]}>Pkts</Text>
            <Text style={[s.label, { width: 92, textAlign: 'right' }]}>Value</Text>
          </View>
          {rows.length ? rows.map((x) => (
            <View key={x.id} style={[s.row, { paddingVertical: 7, borderBottomWidth: 1, borderColor: C.line }]}>
              <View style={{ flex: 1 }}>
                <Text style={[s.t, { fontSize: 14 }]} numberOfLines={2}>{x.name}{packTag(x) ? <Text style={s.sub}> {packTag(x)}</Text> : null}</Text>
                <Text style={[s.sub, { fontSize: 12 }]}>{x.cost ? `${inr(x.cost)} each` : 'no landing price'}{x.per_crate > 1 && x.sellable >= x.per_crate ? ` · ${Math.floor(x.sellable / x.per_crate)} crates + ${Math.round((x.sellable % x.per_crate) * 1000) / 1000}` : ''}</Text>
              </View>
              <Text style={[s.num, { width: 64, textAlign: 'right', color: x.sellable < 0 ? C.red : C.ink }]}>{x.sellable}</Text>
              <Text style={[s.num, { width: 92, textAlign: 'right', fontWeight: '700', color: x.value < 0 ? C.red : C.ink }]}>{inr(x.value)}</Text>
            </View>
          )) : <Text style={[s.sub, { paddingVertical: 8 }]}>{dairyOnly ? 'No dairy in stock.' : 'Nothing unsold at the stock point.'}</Text>}
          {rows.some((x) => x.sellable < 0) && <Text style={[s.sub, { color: C.red, marginTop: 6 }]}>Red = more went out than the app has: a bill or count is missing. It takes the value down.</Text>}
        </View>
        <Btn kind="ghost" icon="grid-outline" title="Full stock table" onPress={() => navigation.navigate('StockPointStock')} />
      </ScrollView>
    </SafeAreaView>
  );
}
