import React, { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as db from '../db';
import { C, s, Btn, Field, Pill, Search, Sheet } from '../ui';
import { parseOrderMessages, matchOrderItem } from '../logic';
import { dayLabel } from './Requests';

type Line = { raw: string; name: string; qty: number; crates: boolean; pid: number | null };
type Ord = { retailerNo: string; date: number | null; rid: number | null; remember: boolean; lines: Line[] };

/**
 * Shops' orders pasted from WhatsApp ("📦 MILK ORDER · Retailer No · ▪️ Gold 500ml: 21", or "Gold 1L. 20 crt"): each becomes the shop's
 * request for the delivery day. The shop is found by its Retailer No (remembered once picked), items are matched to products, crates are
 * turned into packets. Everything is shown to check before saving; orders for the same shop are added together.
 */
export default function PasteOrders({ navigation, route }: any) {
  const day: number = route.params.day;
  const products = useMemo(db.products, []), shops = useMemo(db.retailers, []);
  const [text, setText] = useState('');
  const [ords, setOrds] = useState<Ord[] | null>(null);
  const [pickShop, setPickShop] = useState<number | null>(null);
  const [pickProd, setPickProd] = useState<[number, number] | null>(null);
  const [q, setQ] = useState('');
  const pById = (id: number | null) => products.find((p) => p.id === id);
  const packets = (l: Line) => { const p = pById(l.pid); return l.crates ? (p?.per_crate ? l.qty * p.per_crate : null) : l.qty; };

  const read = () => {
    const found = parseOrderMessages(text);
    if (!found.length) return Alert.alert('No orders found', 'Paste the shops\' WhatsApp order messages (long-press them in WhatsApp, Copy, then paste here).');
    setOrds(found.map((o) => {
      const shop = o.retailerNo ? shops.find((r) => r.code.trim() === o.retailerNo || r.phone.endsWith(o.retailerNo)) : undefined;
      return { ...o, rid: shop?.id ?? null, remember: !!o.retailerNo && !shop, lines: o.lines.map((l) => ({ ...l, pid: matchOrderItem(l.name, products)?.id ?? null })) };
    }));
  };
  const set = (i: number, p: Partial<Ord>) => setOrds((x) => x!.map((o, j) => (j === i ? { ...o, ...p } : o)));
  const setLine = (i: number, k: number, p: Partial<Line>) => setOrds((x) => x!.map((o, j) => (j === i ? { ...o, lines: o.lines.map((l, m) => (m === k ? { ...l, ...p } : l)) } : o)));
  const problems = (ords ?? []).reduce((a, o) => a + (o.rid == null ? 1 : 0) + o.lines.filter((l) => l.pid == null || packets(l) == null).length, 0);

  const save = () => {
    // orders for the same shop add up (a first message + a "1 crt more" message)
    const by = new Map<number, Map<number, number>>();
    for (const o of ords ?? []) {
      if (o.rid == null) continue;
      const m = by.get(o.rid) ?? new Map<number, number>();
      for (const l of o.lines) { const n = packets(l); if (l.pid != null && n) m.set(l.pid, (m.get(l.pid) ?? 0) + n); }
      by.set(o.rid, m);
    }
    try {
      for (const o of ords ?? []) if (o.rid != null && o.remember && o.retailerNo) db.setRetailerNo(o.rid, o.retailerNo);
      for (const [rid, m] of by) db.setRequest(rid, day, [...m].map(([pid, qty]) => ({ product: pById(pid)!, qty })));
      Alert.alert('Requests saved', `${by.size} shop${by.size === 1 ? '' : 's'} for ${dayLabel(day)}. They are in the GCMMF indent.`);
      navigation.goBack();
    } catch (e: any) { Alert.alert('Not saved', e.message); }
  };

  const ql = q.trim().toLowerCase();
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <Text style={s.sub}>Paste the shops' order messages from WhatsApp. Each becomes that shop's request for {dayLabel(day)}. Plain numbers are packets; "crt" is crates.</Text>
      {!ords && <>
        <Field value={text} onChangeText={setText} multiline placeholder="Paste the order messages here" style={{ minHeight: 160, textAlignVertical: 'top' }} />
        <Btn icon="search-outline" title="Read the orders" disabled={!text.trim()} onPress={read} />
      </>}
      {ords && <>
        {ords.map((o, i) => {
          const shop = shops.find((r) => r.id === o.rid);
          return (
            <View key={i} style={[s.card, { gap: 6, borderColor: o.rid == null ? C.red : C.line }]}>
              <Pressable onPress={() => { setPickShop(i); setQ(''); }} style={s.row} accessibilityRole="button">
                <Ionicons name="storefront-outline" size={20} color={o.rid == null ? C.red : C.blue} />
                <View style={{ flex: 1 }}>
                  <Text style={[s.h2, o.rid == null && { color: C.red }]}>{shop ? shop.name : 'Which shop? Tap to pick'}</Text>
                  <Text style={s.sub}>{o.retailerNo ? `Retailer No ${o.retailerNo}` : 'No retailer number in the message'}{o.date ? ` · order of ${dayLabel(o.date)}` : ''}</Text>
                </View>
                <Text style={{ color: C.blue, fontWeight: '700' }}>change</Text>
              </Pressable>
              {o.remember && shop && <Text style={[s.sub, { color: '#8A5A0B' }]}>Retailer No {o.retailerNo} will be remembered for {shop.name}.</Text>}
              {o.lines.map((l, k) => {
                const p = pById(l.pid), n = packets(l);
                return (
                  <Pressable key={k} onPress={() => { setPickProd([i, k]); setQ(''); }} style={[s.row, { paddingVertical: 5, borderTopWidth: 1, borderColor: C.line }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={[s.t, { fontSize: 15 }, !p && { color: C.red }]}>{p ? `${p.name} ${p.unit}` : `${l.name}: pick the product`}</Text>
                      <Text style={s.sub}>"{l.raw}"</Text>
                    </View>
                    {n == null ? <Pill tone="red" text={l.crates ? 'per crate?' : '?'} /> : <Text style={[s.t, s.num, { fontWeight: '800' }]}>{n}{l.crates ? ` (${l.qty} crt)` : ''}</Text>}
                  </Pressable>
                );
              })}
            </View>
          );
        })}
        {problems > 0 && <Text style={[s.sub, { color: C.red }]}>{problems} thing{problems === 1 ? '' : 's'} to fix in red (a shop or a product to pick, or a product without packets per crate). Lines left in red are not saved.</Text>}
        <Btn icon="checkmark-done" title={`Save requests for ${dayLabel(day)}`} disabled={!ords.some((o) => o.rid != null)} onPress={save} />
        <Btn kind="ghost" title="Paste again" onPress={() => setOrds(null)} />
      </>}

      <Sheet visible={pickShop != null} onClose={() => setPickShop(null)} title="Which shop sent this?">
        <Search value={q} onChangeText={setQ} placeholder="Shop name, area or phone" />
        <ScrollView style={{ maxHeight: 360 }} keyboardShouldPersistTaps="handled">
          {shops.filter((r) => !ql || `${r.name} ${r.area} ${r.phone}`.toLowerCase().includes(ql)).slice(0, 40).map((r) => (
            <Pressable key={r.id} onPress={() => { set(pickShop!, { rid: r.id, remember: !!ords![pickShop!].retailerNo && !r.code }); setPickShop(null); }} style={{ paddingVertical: 11, borderBottomWidth: 1, borderColor: C.line }}>
              <Text style={s.t}>{r.name} <Text style={s.sub}>{r.area}</Text></Text>
            </Pressable>
          ))}
        </ScrollView>
      </Sheet>
      <Sheet visible={pickProd != null} onClose={() => setPickProd(null)} title="Which product?">
        <Search value={q} onChangeText={setQ} placeholder="Search your products" />
        <ScrollView style={{ maxHeight: 360 }} keyboardShouldPersistTaps="handled">
          {products.filter((p) => !ql || `${p.name} ${p.unit} ${p.code}`.toLowerCase().includes(ql)).slice(0, 40).map((p) => (
            <Pressable key={p.id} onPress={() => { setLine(pickProd![0], pickProd![1], { pid: p.id }); setPickProd(null); }} style={{ paddingVertical: 11, borderBottomWidth: 1, borderColor: C.line }}>
              <Text style={s.t}>{p.name} <Text style={s.sub}>{p.unit}{p.per_crate ? ` · ${p.per_crate}/crate` : ''}</Text></Text>
            </Pressable>
          ))}
          <Pressable onPress={() => { setLine(pickProd![0], pickProd![1], { pid: null, qty: 0 }); setPickProd(null); }} style={{ paddingVertical: 12 }}>
            <Text style={{ color: C.red, fontWeight: '700' }}>Leave this line out</Text>
          </Pressable>
        </ScrollView>
      </Sheet>
    </ScrollView>
  );
}
