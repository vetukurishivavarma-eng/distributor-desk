import React, { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import * as db from '../db';
import { C, s, Btn, Field, Pill, Search, Sheet } from '../ui';
import { parseOrderMessages, matchOrderItem, packTag, pname } from '../logic';
import { dayLabel } from './OrderDay';

type Line = { raw: string; name: string; qty: number; crates: boolean; pid: number | null };

/**
 * The day's generic order pasted from WhatsApp ("▪️ Gold 500ml: 21", "Gold 1L. 20 crt"), not per shop: items are matched to products,
 * crates turned into packets, everything added up (several messages too) and saved as the GCMMF indent for the delivery day. Which shop
 * gets what is worked out later in the orders.
 */
export default function PasteOrders({ navigation, route }: any) {
  const day: number = route.params.day;
  const products = useMemo(db.products, []);
  const [text, setText] = useState('');
  const [lines, setLines] = useState<Line[] | null>(null);
  const [pick, setPick] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const pById = (id: number | null) => products.find((p) => p.id === id);
  const packets = (l: Line) => { const p = pById(l.pid); return l.crates ? (p?.per_crate ? l.qty * p.per_crate : null) : l.qty; };

  const read = () => {
    const found = parseOrderMessages(text).flatMap((o) => o.lines);
    if (!found.length) return Alert.alert('Nothing found', 'Paste the order message(s) from WhatsApp (long-press the message, Copy, then paste here).');
    setLines(found.map((l) => ({ ...l, pid: matchOrderItem(l.name, products)?.id ?? null })));
  };
  const setLine = (k: number, p: Partial<Line>) => setLines((x) => x!.map((l, m) => (m === k ? { ...l, ...p } : l)));
  const kept = (lines ?? []).filter((l) => l.qty > 0);
  const problems = kept.filter((l) => l.pid == null || packets(l) == null).length;
  // total packets per product (the same product in two messages adds up)
  const totals = useMemo(() => {
    const m = new Map<number, number>();
    for (const l of kept) { const n = packets(l); if (l.pid != null && n) m.set(l.pid, (m.get(l.pid) ?? 0) + n); }
    return m;
  }, [lines]); // eslint-disable-line react-hooks/exhaustive-deps

  const write = (add: boolean) => {
    try {
      const old = add ? db.indentOf(day) : new Map<number, number>();
      const all = new Map(old);
      for (const [id, n] of totals) all.set(id, (all.get(id) ?? 0) + n);
      db.saveIndent(day, [...all].map(([id, qty]) => ({ id, qty })));
      navigation.replace('Indent', { day });
    } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const save = () => {
    if (db.indentOf(day).size === 0) return write(false);
    Alert.alert(`An indent for ${dayLabel(day)} is already saved`, 'Add this order to it, or replace it with this order?', [
      { text: 'Cancel', style: 'cancel' }, { text: 'Replace', onPress: () => write(false) }, { text: 'Add to it', onPress: () => write(true) }]);
  };

  const ql = q.trim().toLowerCase();
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <Text style={s.sub}>Paste the day's order from WhatsApp. It is added up per product and becomes the GCMMF indent for {dayLabel(day)}; which shop gets what is decided in the orders. Plain numbers are packets; "crt" is crates.</Text>
      {!lines && <>
        <Field value={text} onChangeText={setText} multiline placeholder="Paste the order message(s) here" style={{ minHeight: 160, textAlignVertical: 'top' }} />
        <Btn icon="search-outline" title="Read the order" disabled={!text.trim()} onPress={read} />
      </>}
      {lines && <>
        <View style={[s.card, { gap: 2 }]}>
          {lines.map((l, k) => {
            const p = pById(l.pid), n = packets(l), out = l.qty <= 0;
            return (
              <Pressable key={k} onPress={() => { setPick(k); setQ(''); }} style={[s.row, { paddingVertical: 6, borderTopWidth: k ? 1 : 0, borderColor: C.line, opacity: out ? 0.45 : 1 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[s.t, { fontSize: 15 }, !p && !out && { color: C.red }]}>{out ? `${l.name}: left out` : p ? `${pname(p)}` : `${l.name}: pick the product`}</Text>
                  <Text style={s.sub}>"{l.raw}"</Text>
                </View>
                {out ? null : n == null ? <Pill tone="red" text={l.crates ? 'per crate?' : '?'} /> : <Text style={[s.t, s.num, { fontWeight: '800' }]}>{n}{l.crates ? ` (${l.qty} crt)` : ''}</Text>}
              </Pressable>
            );
          })}
        </View>
        {problems > 0 && <Text style={[s.sub, { color: C.red }]}>{problems} line{problems === 1 ? '' : 's'} in red: tap to pick the product (or set packets per crate on the product). Red lines are not saved.</Text>}
        <View style={[s.card, { gap: 4 }]}>
          <Text style={s.h2}>Indent: {totals.size} product{totals.size === 1 ? '' : 's'}</Text>
          {[...totals].map(([id, n]) => { const p = pById(id)!; return (
            <View key={id} style={s.row}><Text style={[s.t, { flex: 1, fontSize: 15 }]}>{p.name} <Text style={s.sub}>{packTag(p)}</Text></Text>
              <Text style={[s.t, s.num]}>{n}{p.per_crate && Number.isInteger(n / p.per_crate) ? ` · ${n / p.per_crate} crt` : ''}</Text></View>); })}
        </View>
        <Btn icon="checkmark-done" title={`Save as GCMMF indent for ${dayLabel(day)}`} disabled={!totals.size} onPress={save} />
        <Btn kind="ghost" title="Paste again" onPress={() => setLines(null)} />
      </>}

      <Sheet visible={pick != null} onClose={() => setPick(null)} title="Which product?">
        <Search value={q} onChangeText={setQ} placeholder="Search your products" />
        <ScrollView style={{ maxHeight: 360 }} keyboardShouldPersistTaps="handled">
          {products.filter((p) => !ql || `${pname(p)} ${p.code}`.toLowerCase().includes(ql)).slice(0, 40).map((p) => (
            <Pressable key={p.id} onPress={() => { setLine(pick!, { pid: p.id }); setPick(null); }} style={{ paddingVertical: 11, borderBottomWidth: 1, borderColor: C.line }}>
              <Text style={s.t}>{p.name} <Text style={s.sub}>{packTag(p)}{p.per_crate ? ` · ${p.per_crate}/crate` : ''}</Text></Text>
            </Pressable>
          ))}
          <Pressable onPress={() => { setLine(pick!, { pid: null, qty: 0 }); setPick(null); }} style={{ paddingVertical: 12 }}>
            <Text style={{ color: C.red, fontWeight: '700' }}>Leave this line out</Text>
          </Pressable>
        </ScrollView>
      </Sheet>
    </ScrollView>
  );
}
