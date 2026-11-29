import React, { useEffect, useMemo, useState } from 'react';
import { FlatList, Text, View, Pressable, TextInput, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, useData, Btn, Search, Empty, Pill, ask } from '../ui';
import { inr, round2, creditOver, linesFrom, groupOf, ProductGroup, DAY, dayStart } from '../logic';

export default function NewOrder({ navigation, route }: any) {
  const [rid, setRid] = useState<number | undefined>(route.params?.retailerId);
  const [q, setQ] = useState('');
  const [qty, setQty] = useState<Record<number, number>>({});
  const [note, setNote] = useState('');
  const [onlyCart, setOnlyCart] = useState(false);
  const [prefilled, setPrefilled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cr, setCr] = useState({ given: '', taken: '' });
  const [grp, setGrp] = useState<ProductGroup>('fresh'); // fresh milk & curd first: that is most orders
  const [data] = useData(() => ({ rs: db.retailers(), ps: db.products() }));
  const shop = data.rs.find((r) => r.id === rid);
  const standingMode = !!route.params?.standing; // editing the shop's standing (daily) order, not placing one
  // "Bill for a previous day" from Home: start on yesterday (a missed bill), unless an earlier date is already picked
  useEffect(() => { if (route.params?.prevDay && db.isWorkToday()) try { db.setWorkDay(dayStart(Date.now()) - DAY / 2); } catch { /* not ops */ } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const saved = useMemo(() => rid ? { standing: db.standingOf(rid), last: db.lastOrderOf(rid) } : null, [rid]);
  const fill = (from: db.Saved[]) => setQty(Object.fromEntries(linesFrom(from, data.ps).map((l) => [l.product.id, l.qty])));
  useEffect(() => {
    if (standingMode) navigation.setOptions({ title: 'Standing order' });
    // a shop with a standing order: start from it (the usual case); quantities can be typed over, or Clear
    if (saved && (standingMode || route.params?.fill === 'standing' || saved.standing.length)) { fill(saved.standing); setPrefilled(saved.standing.length > 0 && !standingMode); }
  }, [saved]); // eslint-disable-line react-hooks/exhaustive-deps
  const usual = useMemo(() => new Set([...(saved?.standing ?? []), ...(saved?.last ?? [])].map((l) => l.product_id)), [saved]);

  const lines = data.ps.filter((p) => qty[p.id] > 0).map((p) => ({ product: p, qty: qty[p.id] }));
  const total = round2(lines.reduce((a, l) => a + l.qty * l.product.price, 0));
  const ql = q.trim().toLowerCase();

  const list = useMemo(() => {
    if (!shop) return data.rs.filter((r) => !ql || r.name.toLowerCase().includes(ql) || r.area.toLowerCase().includes(ql) || r.phone.includes(ql));
    const ps = data.ps.filter((p) => onlyCart ? qty[p.id] > 0 : (groupOf(p.category) === grp || (!ql && usual.has(p.id)))
      && (!ql || p.name.toLowerCase().includes(ql) || p.code.toLowerCase().includes(ql) || p.category.toLowerCase().includes(ql)));
    // this shop's usual products (standing + last bill) on top, like the item rows of a Tally voucher
    return ql ? ps : [...ps.filter((p) => usual.has(p.id)), ...ps.filter((p) => !usual.has(p.id))];
  }, [shop, data, ql, onlyCart, qty, grp, usual]);

  const set = (id: number, n: number) => setQty((m) => ({ ...m, [id]: Math.max(0, Math.round(n * 1000) / 1000) }));

  const place = async () => {
    const over = creditOver(shop!.due, total, shop!.credit_limit);
    if (over) {
      const msg = `Credit limit ${inr(shop!.credit_limit)}. This order takes the due to ${inr(shop!.due + total)}, ${inr(over)} over the limit.`;
      if (!db.isAdmin()) return Alert.alert('Over credit limit', msg + '\n\nCollect a payment first, or ask an admin to place the order.');
      if (!(await ask('Over credit limit', msg + '\n\nOverride as admin?', 'Override'))) return;
    }
    const short = lines.filter((l) => l.qty > l.product.stock);
    if (short.length && !(await ask('Not enough stock',
      short.map((l) => `${l.product.name}: ordered ${l.qty}, in stock ${l.product.stock}`).join('\n') + '\n\nPlace the order anyway? Stock will go negative.', 'Place anyway'))) return;
    setBusy(true);
    try {
      const id = db.placeOrder(shop!.id, lines, note.trim(), { given: Math.max(0, Math.round(Number(cr.given) || 0)), taken: Math.max(0, Math.round(Number(cr.taken) || 0)) });
      navigation.replace('Order', { id, fresh: true });
    } catch (e: any) { Alert.alert('Could not save order', e.message); setBusy(false); }
  };

  if (!shop) {
    return (
      <SafeAreaView style={s.screen} edges={['bottom']}>
        <View style={s.pad}>
          <Text style={s.label}>Step 1 · Choose retailer</Text>
          <Search value={q} onChangeText={setQ} placeholder="Shop name, area or phone" />
        </View>
        <FlatList data={list as db.RetailerRow[]} keyExtractor={(r) => String(r.id)} keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24, gap: 8 }}
          ListEmptyComponent={<Empty icon="people-outline" title="No retailers" hint="Import your retailer list or add one from the Retailers tab." />}
          renderItem={({ item: r }) => (
            <Pressable onPress={() => { setRid(r.id); setQ(''); }} style={[s.card, s.row]}>
              <View style={{ flex: 1 }}><Text style={s.t}>{r.name}</Text>{r.area ? <Text style={s.sub}>{r.area}</Text> : null}</View>
              {r.due > 0 && <Pill tone="red" text={'Due ' + inr(r.due)} />}
            </Pressable>
          )} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <View style={[s.pad, { paddingBottom: 8 }]}>
        <Pressable onPress={() => route.params?.retailerId ? null : setRid(undefined)} style={[s.card, s.row, { paddingVertical: 10 }]}>
          <Ionicons name="storefront-outline" size={20} color={C.blue} />
          <View style={{ flex: 1 }}><Text style={s.h2} numberOfLines={1}>{shop.name}</Text><Text style={s.sub}>Balance due {inr(shop.due)}{shop.credit_limit ? ` · limit ${inr(shop.credit_limit)}` : ''}{shop.crates ? ` · ${shop.crates} crates out` : ''}</Text></View>
          {!route.params?.retailerId && <Text style={{ color: C.blue, fontWeight: '700' }}>Change</Text>}
        </Pressable>
        {!standingMode && db.isOps() && <BillDate />}
        {standingMode ? <Text style={s.sub}>Quantities this shop takes on a normal day. Used by "Today's route" to make orders in one tap.</Text>
          : !lines.length && saved && (saved.standing.length > 0 || saved.last.length > 0) && (
          <View style={s.row}>
            {saved.standing.length > 0 && <Btn small style={{ flex: 1 }} kind="ghost" icon="repeat-outline" title="Standing order" onPress={() => fill(saved.standing)} />}
            {saved.last.length > 0 && <Btn small style={{ flex: 1 }} kind="ghost" icon="copy-outline" title="Repeat last order" onPress={() => fill(saved.last)} />}
          </View>
        )}
        {!standingMode && prefilled && lines.length > 0 && (
          <View style={[s.row, { backgroundColor: C.butterSoft, borderRadius: 10, padding: 8 }]}>
            <Text style={[s.sub, { flex: 1, color: '#8A5A0B' }]}>Filled from this shop's standing order. Type over any quantity.</Text>
            <Btn small kind="ghost" title="Clear" onPress={() => { setQty({}); setPrefilled(false); }} />
          </View>
        )}
        {!onlyCart && <View style={[s.row, { gap: 8 }]}>
          {(['fresh', 'dairy'] as const).map((g) => (
            <Pressable key={g} onPress={() => setGrp(g)} accessibilityRole="tab" accessibilityState={{ selected: grp === g }}
              style={{ flex: 1, paddingVertical: 8, borderRadius: 10, alignItems: 'center', backgroundColor: grp === g ? C.blue : C.card, borderWidth: 1, borderColor: grp === g ? C.blue : C.line }}>
              <Text style={{ fontWeight: '700', color: grp === g ? '#fff' : C.ink }}>{g === 'fresh' ? 'Milk & curd' : 'Packaged dairy'}</Text>
            </Pressable>
          ))}
        </View>}
        <View style={s.row}>
          <View style={{ flex: 1 }}><Search value={q} onChangeText={setQ} placeholder={grp === 'fresh' ? 'Search milk, curd, paneer' : 'Search ice cream, cheese, ghee...'} /></View>
          <Pressable onPress={() => setOnlyCart(!onlyCart)} style={{ padding: 10, borderRadius: 12, backgroundColor: onlyCart ? C.blue : C.blueSoft }} accessibilityLabel="Show only items in this order">
            <Ionicons name="list" size={20} color={onlyCart ? '#fff' : C.blue} />
          </Pressable>
        </View>
      </View>
      <FlatList data={list as db.Product[]} keyExtractor={(p) => String(p.id)} keyboardShouldPersistTaps="handled" initialNumToRender={20} windowSize={7}
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 16, gap: 8 }}
        ListEmptyComponent={<Empty icon="pricetags-outline" title={onlyCart ? 'Nothing added yet' : 'No products'} hint={onlyCart ? 'Tap + on a product to add it.' : 'Import the price list from the Products tab.'} />}
        renderItem={({ item: p }) => {
          const n = qty[p.id] || 0;
          return (
            <View style={[s.card, s.row, { paddingVertical: 10, borderColor: n ? C.blue : C.line }]}>
              <View style={{ flex: 1 }}>
                <Text style={s.t} numberOfLines={2}>{usual.has(p.id) ? '★ ' : ''}{p.name}</Text>
                <Text style={s.sub}>{[p.unit, inr(p.price)].filter(Boolean).join(' · ')}  <Text style={{ color: p.stock <= 0 ? C.red : p.stock <= p.low_at ? '#8A5A0B' : C.sub }}>Stock {p.stock}</Text></Text>
              </View>
              {n > 0 && <Pressable onPress={() => set(p.id, n - 1)} hitSlop={6} style={stepBtn} accessibilityLabel={'One less ' + p.name}><Ionicons name="remove" size={20} color={C.blue} /></Pressable>}
              {/* type the quantity straight in (number pad), like Tally's item rows */}
              <TextInput value={n ? String(n) : ''} placeholder="0" placeholderTextColor="#B8BEC1" keyboardType="decimal-pad" selectTextOnFocus
                accessibilityLabel={'Quantity of ' + p.name} onChangeText={(t) => set(p.id, Number(t.replace(/[^0-9.]/g, '')) || 0)}
                style={{ width: 64, textAlign: 'center', fontSize: 19, fontWeight: '800', color: C.ink, paddingVertical: 6, borderWidth: 1.5,
                  borderRadius: 10, borderColor: n ? C.butter : C.line, backgroundColor: n ? C.butterSoft : '#fff' }} />
              <Pressable onPress={() => set(p.id, n + 1)} hitSlop={6} style={[stepBtn, { backgroundColor: C.blue }]} accessibilityLabel={'Add ' + p.name}><Ionicons name="add" size={20} color="#fff" /></Pressable>
            </View>
          );
        }} />
      <View style={{ backgroundColor: C.card, borderTopWidth: 1, borderColor: C.line, padding: 14, gap: 10 }}>
        {lines.length > 0 && !standingMode && <TextInput value={note} onChangeText={setNote} placeholder="Note (optional)" placeholderTextColor="#9AA2A5" style={{ fontSize: 15, color: C.ink, paddingVertical: 4 }} />}
        {lines.length > 0 && !standingMode && (
          <View style={s.row}>
            <Ionicons name="file-tray-stacked-outline" size={18} color={C.sub} />
            <TextInput value={cr.given} onChangeText={(t) => setCr({ ...cr, given: t.replace(/\D/g, '') })} placeholder="Crates given" keyboardType="number-pad" placeholderTextColor="#9AA2A5" style={crateIn} />
            <TextInput value={cr.taken} onChangeText={(t) => setCr({ ...cr, taken: t.replace(/\D/g, '') })} placeholder="Crates back" keyboardType="number-pad" placeholderTextColor="#9AA2A5" style={crateIn} />
          </View>
        )}
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <Text style={s.sub}>{lines.length} item{lines.length === 1 ? '' : 's'}</Text>
            <Text style={[s.h1, s.num, { fontSize: 24 }]}>{inr(total)}</Text>
          </View>
          {standingMode
            ? <Btn icon="checkmark-circle" title="Save standing order" onPress={() => { db.setStanding(shop.id, lines); navigation.goBack(); }} />
            : <Btn icon="checkmark-circle" title="Save bill" disabled={!lines.length} busy={busy} onPress={place} />}
        </View>
      </View>
    </SafeAreaView>
  );
}

const crateIn = { flex: 1, minWidth: 0, fontSize: 15, color: C.ink, paddingVertical: 6, paddingHorizontal: 10, borderWidth: 1, borderColor: C.line, borderRadius: 10, backgroundColor: '#fff' } as const;
const stepBtn = { width: 36, height: 36, borderRadius: 10, backgroundColor: C.blueSoft, alignItems: 'center', justifyContent: 'center' } as const;

const dayName = (ms: number) => new Date(ms).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

/** Bill date (= the working date): today, or an earlier day for a bill that was missed. Stock and dues of that day and every
 *  day after follow automatically (closing stock is worked back from today's stock). */
function BillDate() {
  const [d] = useData(() => ({ day: db.workDay(), closed: db.dayClosed(db.workDay()) }));
  const today = dayStart(Date.now());
  const back = Math.round((today - d.day) / DAY);
  const go = (ms: number) => { try { db.setWorkDay(ms); } catch (e: any) { Alert.alert('Bill date', e.message); } };
  const chip = (label: string, on: boolean, ms: number) => (
    <Pressable key={label} onPress={() => go(ms)} accessibilityRole="button" accessibilityState={{ selected: on }}
      style={{ paddingVertical: 7, paddingHorizontal: 11, borderRadius: 9, backgroundColor: on ? (back ? C.butter : C.blue) : C.card, borderWidth: 1, borderColor: on ? (back ? C.butter : C.blue) : C.line }}>
      <Text style={{ fontWeight: '700', color: on ? (back ? C.ink : '#fff') : C.ink }}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={{ gap: 6, backgroundColor: back ? C.butterSoft : 'transparent', borderRadius: 12, padding: back ? 8 : 0 }}>
      <View style={[s.row, { gap: 6 }]}>
        <Ionicons name="calendar-outline" size={18} color={back ? '#8A5A0B' : C.sub} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 12, fontWeight: '700', color: back ? '#8A5A0B' : C.sub }}>BILL DATE{back === 1 ? ' · YESTERDAY' : ''}</Text>
          <Text style={{ fontWeight: '800', color: C.ink, fontSize: 16 }} numberOfLines={1}>{dayName(d.day)}</Text>
        </View>
        <Pressable onPress={() => go(dayStart(d.day - DAY / 2))} accessibilityLabel="One day earlier" hitSlop={6} style={dateBtn}><Ionicons name="chevron-back" size={18} color={C.blue} /></Pressable>
        <Pressable onPress={() => back > 0 && go(dayStart(d.day + DAY * 1.5))} disabled={!back} accessibilityLabel="One day later" hitSlop={6} style={[dateBtn, !back && { opacity: 0.35 }]}><Ionicons name="chevron-forward" size={18} color={C.blue} /></Pressable>
        {chip('Today', back === 0, today)}
      </View>
      {back > 0 && <Text style={{ fontSize: 13, color: d.closed ? C.red : '#8A5A0B' }}>
        {d.closed ? `${dayName(d.day)} is closed.${db.isAdmin() ? ' As admin you can still add this bill.' : ' Ask an admin to reopen it.'}`
          : `Saved on ${dayName(d.day)}: that day's sales and closing stock, and every day after, update by themselves.`}
      </Text>}
    </View>
  );
}
const dateBtn = { width: 32, height: 32, borderRadius: 9, backgroundColor: C.blueSoft, alignItems: 'center', justifyContent: 'center' } as const;
