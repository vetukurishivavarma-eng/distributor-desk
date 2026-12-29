import React, { useState } from 'react';
import { ScrollView, Text, View, Pressable, Alert, Share } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, useData, Btn, Stat } from '../ui';
import { DAY, dayStart, inr, AGE_BUCKETS, reminderText, splitModes, dayBookText, PERIODS, Period, periodRange, round2, pointOf, MAIN_POINT, packTag } from '../logic';
import { fmtDate, openWhatsApp, shareXlsx } from '../files';
import { Chip } from './Retailers';

const TABS = ['Day book', 'Profit', 'Sales', 'Dues ageing', 'Stock', 'Crates'] as const;
type Tab = (typeof TABS)[number];

export default function Reports({ route, navigation }: any) {
  const [tab, setTab] = useState<Tab>(route.params?.tab ?? TABS[0]);
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <View style={{ paddingHorizontal: 16, paddingTop: 8 }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {TABS.map((t) => <Chip key={t} on={tab === t} text={t} onPress={() => setTab(t)} />)}
        </ScrollView>
      </View>
      {tab === 'Day book' && <DayBookTab />}
      {tab === 'Profit' && <Profit nav={navigation} />}
      {tab === 'Sales' && <Sales nav={navigation} />}
      {tab === 'Dues ageing' && <Ageing nav={navigation} />}
      {tab === 'Stock' && <Stock />}
      {tab === 'Crates' && <Crates nav={navigation} />}
    </SafeAreaView>
  );
}

/** ‹ 13 Nov 2026 › : steps a day at a time, never past today. */
export function DayPicker({ day, setDay }: { day: number; setDay: (d: number) => void }) {
  const today = dayStart(Date.now());
  // dayStart again after +/-DAY keeps midnight right across any DST shift
  return (
    <View style={[s.card, s.row, { justifyContent: 'space-between', paddingVertical: 8 }]}>
      <Pressable onPress={() => setDay(dayStart(day - DAY / 2))} hitSlop={10} accessibilityLabel="Previous day"><Ionicons name="chevron-back" size={24} color={C.blue} /></Pressable>
      <Text style={s.h2}>{day === today ? 'Today' : fmtDate(day)}</Text>
      <Pressable onPress={() => day < today && setDay(dayStart(day + DAY * 1.5))} hitSlop={10} accessibilityLabel="Next day"><Ionicons name="chevron-forward" size={24} color={day < today ? C.blue : C.line} /></Pressable>
    </View>
  );
}

function Stock() {
  const [day, setDay] = useState(db.workDay());
  const [low, setLow] = useState(false);
  const [rows] = useData(() => db.stockReport(day), [day]);
  const list = rows.filter((r) => !low || r.closing <= r.p.low_at);
  const nLow = rows.filter((r) => r.closing <= r.p.low_at).length;
  return (
    <ScrollView contentContainerStyle={s.pad}>
      <DayPicker day={day} setDay={setDay} />
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <Text style={s.sub}>Opening + in − out − damaged ± shelf checks = closing</Text>
        <Chip on={low} text={`Low (${nLow})`} onPress={() => setLow(!low)} />
      </View>
      {list.length === 0 && <Text style={s.sub}>No products.</Text>}
      {list.map((r) => {
        const isLow = r.closing <= r.p.low_at;
        const inn = r.recv + r.adj + r.ret;
        return (
          <View key={r.p.id} style={[s.card, { paddingVertical: 10, gap: 4, borderColor: isLow ? '#F0C9B8' : C.line }]}>
            <View style={s.row}>
              <Text style={[s.t, { flex: 1 }]} numberOfLines={1}>{r.p.name} <Text style={s.sub}>{packTag(r.p)}</Text></Text>
              <Text style={[s.t, s.num, { fontWeight: '800', color: isLow ? C.red : C.ink }]}>{r.closing}</Text>
            </View>
            <Text style={[s.sub, s.num]}>
              Open {r.opening} · In {inn}{r.adj ? ` (adj ${r.adj})` : ''}{r.ret ? ` (ret ${r.ret})` : ''} · Out {r.out}{r.dmg ? ` · Damaged ${r.dmg}` : ''}{r.mcnt ? ` · ${db.returnStock()} ${r.mcnt > 0 ? '+' : ''}${r.mcnt}` : ''}{r.cnt ? ` · Shelf count ${r.cnt > 0 ? '+' : ''}${r.cnt}` : ''}
              {isLow ? ` · low (≤ ${r.p.low_at})` : ''}
            </Text>
          </View>
        );
      })}
    </ScrollView>
  );
}

function Crates({ nav }: { nav: any }) {
  const [rs] = useData(() => db.retailers().filter((r) => r.crates !== 0).sort((a, b) => b.crates - a.crates));
  const [t] = useData(() => db.cratesBetween(dayStart(Date.now()), Date.now() + DAY));
  const total = rs.reduce((a, r) => a + r.crates, 0);
  return (
    <ScrollView contentContainerStyle={s.pad}>
      <View style={[s.card, { gap: 4 }]}>
        <Text style={s.label}>Crates out with shops</Text>
        <Text style={[s.h1, s.num]}>{total}</Text>
        <Text style={s.sub}>Today: {t.given} given, {t.taken} taken back</Text>
      </View>
      {rs.length === 0 && <Text style={s.sub}>No crates out. Record crates on an order or from a retailer's page.</Text>}
      {rs.map((r) => (
        <Pressable key={r.id} onPress={() => nav.navigate('Retailer', { id: r.id })} style={[s.card, s.row, { paddingVertical: 10 }]}>
          <View style={{ flex: 1 }}><Text style={s.t} numberOfLines={1}>{r.name}</Text>{r.area ? <Text style={s.sub}>{r.area}</Text> : null}</View>
          <Text style={[s.t, s.num, { fontWeight: '800', color: r.crates > 0 ? '#8A5A0B' : C.green }]}>{r.crates}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const AGE_TONE = [C.green, '#8A5A0B', C.red, C.red];

function Ageing({ nav }: { nav: any }) {
  const [rows] = useData(() => db.ageing());
  const tot = [0, 1, 2, 3].map((i) => rows.reduce((a, x) => a + x.b[i], 0));
  const remind = async (r: db.RetailerRow) => {
    if (!r.phone) return Alert.alert('No WhatsApp number', `Add a mobile number for ${r.name} first.`);
    const biz = db.getBiz(), last = db.lastPaymentOf(r.id);
    try { await openWhatsApp(r.phone, reminderText(r.name, biz.name, r.due, last ? { amount: last.amount, date: fmtDate(last.created_at) } : undefined, biz.upi)); }
    catch (e: any) { Alert.alert('WhatsApp', e.message); }
  };
  return (
    <ScrollView contentContainerStyle={s.pad}>
      <View style={[s.row, { gap: 6 }]}>
        {AGE_BUCKETS.map((b, i) => (
          <View key={b} style={[s.card, { flex: 1, padding: 9, gap: 2 }]}>
            <Text style={[s.label, { fontSize: 10 }]}>{b}</Text>
            <Text style={[{ fontSize: 14, fontWeight: '800', color: AGE_TONE[i] }, s.num]} numberOfLines={1} adjustsFontSizeToFit>{inr(tot[i])}</Text>
          </View>
        ))}
      </View>
      <Text style={s.sub}>Riskiest first. Payments clear the oldest bills first; unpaid opening balance counts as 30+.</Text>
      {rows.length === 0 && <Text style={s.sub}>No dues. Nothing to chase.</Text>}
      {rows.map(({ r, b }) => (
        <Pressable key={r.id} onPress={() => nav.navigate('Retailer', { id: r.id })} style={[s.card, s.row, { paddingVertical: 10 }]}>
          <View style={{ flex: 1, gap: 3 }}>
            <View style={s.row}>
              <Text style={[s.t, { flex: 1 }]} numberOfLines={1}>{r.name}</Text>
              <Text style={[s.t, s.num, { fontWeight: '800', color: C.red }]}>{inr(r.due)}</Text>
            </View>
            <Text style={[s.sub, s.num]} numberOfLines={1}>
              {b.map((v, i) => v ? <Text key={i} style={{ color: AGE_TONE[i] }}>{AGE_BUCKETS[i].replace(' days', '')}d {inr(v)}   </Text> : null)}
            </Text>
          </View>
          <Pressable onPress={() => remind(r)} hitSlop={8} accessibilityLabel={'WhatsApp reminder to ' + r.name}
            style={{ padding: 9, borderRadius: 10, backgroundColor: '#1E8E4E' }}><Ionicons name="logo-whatsapp" size={20} color="#fff" /></Pressable>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const time = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

function DayBookTab() {
  const [day, setDay] = useState(db.workDay());
  const [d] = useData(() => db.dayBook(day), [day]);
  const m = splitModes(d.modes);
  const share = () => Share.share({ message: dayBookText(db.getBiz().name, fmtDate(day), d) }).catch(() => {});
  return (
    <ScrollView contentContainerStyle={s.pad}>
      <DayPicker day={day} setDay={setDay} />
      <View style={s.row}>
        <Stat icon="cart-outline" label={`Sales · ${d.orders}`} value={inr(d.sales)} />
        <Stat icon="wallet-outline" label="Collected" value={inr(m.total)} tone={C.green} />
      </View>
      <View style={[s.card, { backgroundColor: C.blue, borderColor: C.blue, gap: 2 }]}>
        <Text style={[s.label, { color: '#BFD3E6' }]}>Cash in hand (expected)</Text>
        <Text style={[{ fontSize: 30, fontWeight: '800', color: '#fff' }, s.num]}>{inr(m.cash)}</Text>
        <Text style={{ color: '#BFD3E6' }}>UPI {inr(m.upi)} · Cheque/Bank {inr(m.other)}</Text>
      </View>
      {(d.returns > 0 || d.damaged > 0 || d.crates.given > 0 || d.crates.taken > 0) && (
        <Text style={s.sub}>Returns credited {inr(d.returns)} · Godown damage {inr(d.damaged)} · Crates {d.crates.given} out / {d.crates.taken} back</Text>
      )}
      <Btn kind="wa" icon="share-social-outline" title="Share day book" onPress={share} />
      {d.pays.length > 0 && <Text style={s.label}>Collections</Text>}
      {d.pays.map((p) => (
        <View key={p.id} style={[s.card, s.row, { paddingVertical: 9 }]}>
          <View style={{ flex: 1 }}><Text style={s.t} numberOfLines={1}>{p.shop}</Text><Text style={s.sub}>{time(p.created_at)} · {db.payText(p)}{p.note ? ' · ' + p.note : ''}</Text></View>
          <Text style={[s.t, s.num, { fontWeight: '700', color: C.green }]}>{inr(p.amount)}</Text>
        </View>
      ))}
      {d.rets.length > 0 && <Text style={s.label}>Returns & damages</Text>}
      {d.rets.map((x) => (
        <View key={x.id} style={[s.card, s.row, { paddingVertical: 9 }]}>
          <View style={{ flex: 1 }}><Text style={s.t} numberOfLines={1}>{x.shop ?? 'Godown'}</Text><Text style={s.sub}>{x.reason}: {x.name} × {x.qty}</Text></View>
          <Text style={[s.t, s.num, { fontWeight: '700' }]}>{inr(round2(x.qty * x.price))}</Text>
        </View>
      ))}
    </ScrollView>
  );
}

function Sales({ nav }: { nav: any }) {
  const [p, setP] = useState<Period>('Today');
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [from, to] = periodRange(p, Date.now());
  const [d] = useData(() => ({ ...db.sales(from, to), lines: db.soldLines(from, to) }), [from, to]);
  const total = round2(d.shops.reduce((a, x) => a + x.value, 0));
  const [open, setOpen] = useState<string | null>(null); // product (name|pack) whose every sale is shown
  const linesOf = (k: string) => d.lines.filter((l) => `${l.name}|${l.unit}` === k);
  const n = all ? Infinity : 10;
  const exportX = async () => {
    setBusy(true);
    try {
      const tag = `${fmtDate(from)} - ${fmtDate(to - 1)}`;
      await shareXlsx(`sales-${new Date(from).toISOString().slice(0, 10)}-${p.replace(/\s/g, '')}.xlsx`, {
        Products: d.products.map((x) => ({ Product: x.name, Pack: x.unit, Qty: x.qty, 'Value (Rs)': x.value })),
        // every product line: when, to whom, from where, by whom
        'Sold items': d.lines.map((l) => ({ Date: fmtDate(l.at), Time: clock(l.at), 'Bill no': l.order_id, Product: l.name, Pack: l.unit,
          Qty: l.qty, Returned: l.returned, Kept: round2(l.qty - l.returned), 'Rate (Rs)': l.price, 'Amount (Rs)': round2((l.qty - l.returned) * l.price),
          'Sold to (shop)': l.shop, Area: l.area, 'Sold from': l.counter ? MAIN_POINT : pointOf(l.route), 'Billed by': l.by_name || '—',
          'Delivered by': l.counter || pointOf(l.route) === MAIN_POINT ? 'At Uttamam stock point' : l.assigned_name || 'Not assigned',
          'Delivered at': l.delivered_at ? `${fmtDate(l.delivered_at)} ${clock(l.delivered_at)}` : l.counter ? '' : 'Not yet' })),
        Retailers: d.shops.map((x) => ({ Retailer: x.name, Area: x.area, Orders: x.orders, 'Value (Rs)': x.value })),
        Summary: [{ Period: tag, 'Sales (Rs)': total, 'Returns (Rs)': d.returns, 'Net (Rs)': round2(total - d.returns) }],
      }, `Sales ${tag}`);
    } catch (e: any) { Alert.alert('Export failed', e.message); } finally { setBusy(false); }
  };
  return (
    <ScrollView contentContainerStyle={s.pad}>
      <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>{PERIODS.map((x) => <Chip key={x} on={p === x} text={x} onPress={() => setP(x)} />)}</View>
      <View style={s.row}>
        <Stat icon="cart-outline" label="Sales" value={inr(total)} />
        <Stat icon="return-down-back-outline" label="Net of returns" value={inr(round2(total - d.returns))} />
      </View>
      <Btn kind="ghost" icon="document-outline" title="Export to Excel" busy={busy} disabled={!d.shops.length} onPress={exportX} />
      <Text style={s.label}>Products{d.products.length > n ? ` · top ${n}` : ''}</Text>
      {d.products.length === 0 && <Text style={s.sub}>No sales in this period.</Text>}
      {d.products.length > 0 && <Text style={s.sub}>Tap a product to see every sale: to which shop, from where, billed and delivered by whom.</Text>}
      {d.products.slice(0, n).map((x, i) => {
        const k = `${x.name}|${x.unit}`, isOpen = open === k;
        return (
          <Pressable key={k} onPress={() => setOpen(isOpen ? null : k)} style={[s.card, { paddingVertical: 9, gap: 6, borderColor: isOpen ? C.blue : C.line }]}
            accessibilityRole="button" accessibilityState={{ expanded: isOpen }}>
            <View style={s.row}>
              <Text style={[s.sub, { width: 22 }]}>{i + 1}</Text>
              <View style={{ flex: 1 }}><Text style={s.t} numberOfLines={1}>{x.name}</Text><Text style={s.sub}>{(() => {
                // billed vs kept: the rows below show what shops kept (after returns), so say both when they differ
                const back = round2(linesOf(k).reduce((a, l) => a + l.returned, 0));
                return [packTag(x), `billed ${x.qty}`, back ? `${back} came back · kept ${round2(x.qty - back)}` : ''].filter(Boolean).join(' · ');
              })()}</Text></View>
              <Text style={[s.t, s.num, { fontWeight: '700' }]}>{inr(x.value)}</Text>
              <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={18} color={C.sub} />
            </View>
            {isOpen && <SoldRows lines={linesOf(k)} nav={nav} />}
          </Pressable>
        );
      })}
      <Text style={s.label}>Retailers{d.shops.length > n ? ` · top ${n}` : ''}</Text>
      {d.shops.slice(0, n).map((x, i) => (
        <Pressable key={x.id} onPress={() => nav.navigate('Retailer', { id: x.id })} style={[s.card, s.row, { paddingVertical: 9 }]}>
          <Text style={[s.sub, { width: 22 }]}>{i + 1}</Text>
          <View style={{ flex: 1 }}><Text style={s.t} numberOfLines={1}>{x.name}</Text><Text style={s.sub}>{x.orders} order{x.orders === 1 ? '' : 's'}{x.area ? ' · ' + x.area : ''}</Text></View>
          <Text style={[s.t, s.num, { fontWeight: '700' }]}>{inr(x.value)}</Text>
        </Pressable>
      ))}
      {(d.products.length > 10 || d.shops.length > 10) && <Btn kind="ghost" title={all ? 'Show top 10' : 'Show all'} onPress={() => setAll(!all)} />}
    </ScrollView>
  );
}

/** Profit = what shops paid us - what the packets cost us (landing price), less returns and godown damage. */
function Profit({ nav }: { nav: any }) {
  const [p, setP] = useState<Period>('Today');
  const [by, setBy] = useState<'Products' | 'Shops'>('Products');
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [from, to] = periodRange(p, Date.now());
  const [d] = useData(() => ({ r: db.profit(from, to), noCost: db.productsWithoutCost() }), [from, to]);
  const r = d.r, list = by === 'Products' ? r.products : r.shops, n = all ? Infinity : 10;
  const exportX = async () => {
    setBusy(true);
    try {
      const tag = `${fmtDate(from)} - ${fmtDate(to - 1)}`;
      await shareXlsx(`profit-${new Date(from).toISOString().slice(0, 10)}-${p.replace(/\s/g, '')}.xlsx`, {
        Summary: [{ Period: tag, 'Sales (Rs)': r.sales, 'Landing cost (Rs)': r.cost, 'Gross profit (Rs)': r.gross, 'Returns loss (Rs)': r.returnsLoss,
          'Godown damage (Rs)': r.damageLoss, 'Profit (Rs)': r.profit, 'Margin %': r.margin, 'Sales without landing price (Rs)': r.uncosted }],
        Products: r.products.map((x) => ({ Product: x.name, Pack: x.sub, Qty: x.qty, 'Sales (Rs)': x.sales, 'Profit (Rs)': x.profit })),
        Retailers: r.shops.map((x) => ({ Retailer: x.name, 'Sales (Rs)': x.sales, 'Profit (Rs)': x.profit })),
      }, `Profit ${tag}`);
    } catch (e: any) { Alert.alert('Export failed', e.message); } finally { setBusy(false); }
  };
  return (
    <ScrollView contentContainerStyle={s.pad}>
      <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>{PERIODS.map((x) => <Chip key={x} on={p === x} text={x} onPress={() => setP(x)} />)}</View>
      <View style={[s.card, { backgroundColor: C.blue, borderColor: C.blue, gap: 4 }]}>
        <Text style={[s.label, { color: '#BFD3E6' }]}>Profit · {p}</Text>
        <Text style={[{ fontSize: 32, fontWeight: '800', color: '#fff' }, s.num]}>{inr(r.profit)}</Text>
        <Text style={{ color: '#BFD3E6' }}>{r.sales > 0 ? `${r.margin}% of sales` : 'No costed sales in this period'}</Text>
      </View>
      <View style={[s.card, { gap: 6 }]}>
        {([['Sales to shops', r.sales], ['Landing cost', -r.cost], ['Gross profit', r.gross], ['Returns (lost margin / credit)', -r.returnsLoss],
          ['Damaged in godown', -r.damageLoss]] as [string, number][]).map(([k, v]) => (
          <View key={k} style={[s.row, { justifyContent: 'space-between' }]}>
            <Text style={s.t}>{k}</Text><Text style={[s.t, s.num, { fontWeight: k === 'Gross profit' ? '800' : '600', color: v < 0 ? C.red : C.ink }]}>{inr(v)}</Text>
          </View>
        ))}
      </View>
      {(r.uncostedLines > 0 || r.uncostedReturns > 0) && (
        <View style={[s.card, { backgroundColor: C.butterSoft, borderColor: '#F0D9A8', gap: 4 }]}>
          <Text style={[s.t, { fontWeight: '700' }]}>Some sales have no landing price</Text>
          <Text style={s.sub}>{r.uncostedLines} order line{r.uncostedLines === 1 ? '' : 's'} worth {inr(r.uncosted)}{r.uncostedReturns ? ` and ${r.uncostedReturns} return${r.uncostedReturns === 1 ? '' : 's'}` : ''} are NOT counted in this profit.
            {' '}Landing prices fill in when you "Add to stock" a GCMMF bill, or set them in Products{d.noCost ? ` (${d.noCost} product${d.noCost === 1 ? '' : 's'} still without one)` : ''}. Sales made before that stay uncounted.</Text>
        </View>
      )}
      <Btn kind="ghost" icon="document-outline" title="Export to Excel" busy={busy} disabled={!r.sales} onPress={exportX} />
      <View style={[s.row, { gap: 8 }]}>{(['Products', 'Shops'] as const).map((x) => <Chip key={x} on={by === x} text={`By ${x.toLowerCase()}`} onPress={() => setBy(x)} />)}</View>
      {list.length === 0 && <Text style={s.sub}>Nothing in this period.</Text>}
      {list.slice(0, n).map((x, i) => (
        <Pressable key={x.key} disabled={by === 'Products'} onPress={() => nav.navigate('Retailer', { id: x.id })} style={[s.card, s.row, { paddingVertical: 9 }]}>
          <Text style={[s.sub, { width: 22 }]}>{i + 1}</Text>
          <View style={{ flex: 1 }}>
            <Text style={s.t} numberOfLines={1}>{x.name}</Text>
            <Text style={s.sub}>{[x.sub, by === 'Products' && x.qty ? `qty ${x.qty}` : '', `sales ${inr(x.sales)}`].filter(Boolean).join(' · ')}</Text>
          </View>
          <Text style={[s.t, s.num, { fontWeight: '700', color: x.profit < 0 ? C.red : C.green }]}>{inr(x.profit)}</Text>
        </Pressable>
      ))}
      {list.length > 10 && <Btn kind="ghost" title={all ? 'Show top 10' : 'Show all'} onPress={() => setAll(!all)} />}
    </ScrollView>
  );
}

const clock = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

/** Every sale of one product: when, to which shop, sold from the Uttamam stock point or a van, who billed it, who delivered it, qty and amount. */
function SoldRows({ lines, nav }: { lines: db.SoldLine[]; nav: any }) {
  // by where it was sold from, so "how much went on Ajay Van" is easy to see
  const by = new Map<string, number>();
  for (const l of lines) { const w = l.counter ? MAIN_POINT : pointOf(l.route); by.set(w, round2((by.get(w) ?? 0) + l.qty - l.returned)); }
  return (
    <View style={{ gap: 6, borderTopWidth: 1, borderColor: C.line, paddingTop: 6 }}>
      <Text style={s.sub}>{[...by].map(([w, q]) => `${w}: ${q}`).join(' · ')}</Text>
      {lines.map((l) => {
        const where = l.counter ? MAIN_POINT : pointOf(l.route), kept = round2(l.qty - l.returned);
        const by2 = where === MAIN_POINT ? 'collected at Uttamam stock point' : l.assigned_name ? `delivered by ${l.assigned_name}${l.delivered_at ? '' : ' (not yet)'}` : 'not given to a driver';
        return (
          <Pressable key={l.item_id} onPress={() => nav.navigate('Order', { id: l.order_id })} style={{ paddingVertical: 5, borderTopWidth: 1, borderColor: C.line, gap: 1 }}>
            <View style={s.row}>
              <Text style={[s.t, { flex: 1, fontWeight: '700', fontSize: 15 }]} numberOfLines={1}>{l.shop}</Text>
              <Text style={[s.t, s.num, { fontWeight: '700', fontSize: 15 }]}>{kept} × {inr(l.price)}</Text>
            </View>
            <Text style={s.sub}>{fmtDate(l.at)} {clock(l.at)} · bill #{l.order_id} · from {where}{l.returned ? ` · ${l.returned} came back` : ''}</Text>
            <Text style={s.sub}>Billed by {l.by_name || '—'} · {by2}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
