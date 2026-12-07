import React, { useEffect, useMemo, useState } from 'react';
import { Alert, FlatList, Linking, Platform, Share, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, Pill, Search, useData } from '../ui';
import { indentText, dayStart, DAY, groupOf, packTag } from '../logic';
import { DeliveryDay, dayLabel } from './Requests';

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const per = (r: { per_crate: number }) => (r.per_crate > 0 ? r.per_crate : 1); // products without a crate size are typed in packets
const rs = (v: number) => `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

/**
 * Next day's GCMMF indent: products only (client 5-Dec-2026: "keep only next day GCMMF indent and remove retailers; only products are
 * required to be entered and sent via WhatsApp"). Every milk & curd product is listed; search adds any other product. Type the
 * crates (client 7-Dec-2026: "take order in crates only"; saved as packets = crates × per crate), save, send on WhatsApp. The
 * footer shows the total crates and the expected GCMMF bill (packets × landing cost). When the GCMMF bill is in stock, each product shows indented vs received.
 */
export default function Indent({ route }: any) {
  const [day, setDay] = useState<number>(route.params?.day ?? dayStart(Date.now()) + DAY);
  const [d] = useData(() => ({ rows: db.indentProducts(day), last: db.lastIndent(day), biz: db.getBiz().name, cost: new Map(db.products().map((p) => [p.id, p.cost ?? 0])) }), [day]);
  const [qty, setQty] = useState<Record<number, string>>({});
  const [q, setQ] = useState('');
  useEffect(() => { // start from the saved indent for that day
    setQty(Object.fromEntries(d.rows.filter((r) => r.ordered != null).map((r) => [r.id, String(r3(r.ordered! / per(r)))])));
  }, [day, d.rows.filter((r) => r.ordered != null).map((r) => `${r.id}:${r.ordered}`).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const c = (id: number) => Math.max(0, Number(qty[id]) || 0); // crates typed
  const byId = useMemo(() => new Map(d.rows.map((r) => [r.id, r])), [d.rows]);
  const n = (id: number) => r3(c(id) * per(byId.get(id) ?? { per_crate: 0 })); // packets
  const saved = d.rows.some((r) => r.ordered != null);
  const billed = d.rows.some((r) => r.received > 0);
  const ql = q.trim().toLowerCase();
  const list = useMemo(() => d.rows.filter((r) => ql
    ? r.name.toLowerCase().includes(ql) || r.code.toLowerCase().includes(ql)
    : groupOf(r.category) === 'fresh' || r.ordered != null || r.received > 0 || qty[r.id] != null), [d.rows, ql, qty]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = d.rows.filter((r) => n(r.id) > 0);
  const totalCrates = r3(chosen.reduce((a, r) => a + (r.per_crate > 0 ? c(r.id) : 0), 0));
  const amt = (id: number) => n(id) * (d.cost.get(id) ?? 0);
  const total = chosen.reduce((a, r) => a + amt(r.id), 0);
  const off = d.rows.filter((r) => r.ordered != null && billed && r3(r.received - r.ordered) !== 0);

  const save = (quiet = false) => {
    try { db.saveIndent(day, chosen.map((r) => ({ id: r.id, qty: n(r.id) }))); if (!quiet) Alert.alert('Indent saved', `For ${dayLabel(day)}. Send it to GCMMF on WhatsApp.`); return true; }
    catch (e: any) { Alert.alert('Not saved', e.message); return false; }
  };
  const send = async () => {
    if (db.isOps() && !save(true)) return;
    const text = indentText(d.biz, dayLabel(day), chosen.map((r) => ({ ...r, qty: n(r.id) })));
    const url = `${Platform.OS === 'web' ? 'https://wa.me/' : 'whatsapp://send'}?text=${encodeURIComponent(text)}`;
    try { await Linking.openURL(url); } catch { Share.share({ message: text }).catch(() => {}); }
  };
  const copyLast = () => d.last && setQty(Object.fromEntries([...d.last.qty].map(([id, v]) => [id, String(r3(v / per(byId.get(id) ?? { per_crate: 0 })))])));

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <FlatList data={list} keyExtractor={(r) => String(r.id)} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 8 }}
        ListHeaderComponent={<View style={{ gap: 10, marginBottom: 4 }}>
          <DeliveryDay day={day} setDay={setDay} />
          <Text style={s.sub}>Type how many crates of each product to order from GCMMF for {dayLabel(day)}. Save, then send it on WhatsApp.</Text>
          {db.isOps() && d.last && !chosen.length && <Btn small kind="ghost" icon="copy-outline" title={`Start from the last indent (${d.last.k.split('-').reverse().join('-')})`} onPress={copyLast} />}
          {billed && saved && (
            <View style={[s.card, { gap: 4, borderColor: off.length ? C.red : C.green, borderWidth: 2 }]}>
              <Text style={s.h2}>GCMMF bill vs indent</Text>
              <Text style={[s.t, { color: off.length ? C.red : C.green }]}>{off.length ? `${off.length} product${off.length === 1 ? '' : 's'} received differently from the indent (below in red).` : 'Everything received as indented.'}</Text>
            </View>
          )}
          <Search value={q} onChangeText={setQ} placeholder="Search any product (packaged dairy too)" />
          <View style={[s.row, { paddingHorizontal: 12 }]}>
            <Text style={[s.label, { flex: 1 }]}>Product</Text>
            <Text style={[s.label, { width: 76, textAlign: 'center' }]}>Crates</Text>
          </View>
        </View>}
        ListEmptyComponent={<Text style={s.sub}>{ql ? 'No product matches.' : 'No products yet: import the product list first.'}</Text>}
        renderItem={({ item: r }) => {
          const diff = r.ordered != null && billed ? r3(r.received - r.ordered) : 0;
          return (
            <View style={[s.card, s.row, { paddingVertical: 10, borderColor: diff ? C.red : C.line, backgroundColor: diff ? C.redSoft : C.card }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={s.t} numberOfLines={2}>{r.name} <Text style={s.sub}>{packTag(r)}</Text></Text>
                <Text style={s.sub}>{r.per_crate ? `${r.per_crate} a crate` : 'Type packets (no crate size)'}{n(r.id) ? ` · ${n(r.id)} pkts · ${rs(amt(r.id))}` : ''}</Text>
                {billed && (r.received > 0 || r.ordered != null) && <Text style={[s.sub, diff ? { color: C.red, fontWeight: '700' } : null]}>Bill: {r3(r.received / per(r))} cr{r.ordered != null ? (diff ? ` (${diff > 0 ? '+' : ''}${r3(diff / per(r))} cr vs indent ${r3(r.ordered / per(r))})` : ' ✓ as indented') : ''}</Text>}
              </View>
              <TextInput value={qty[r.id] ?? ''} onChangeText={(v) => setQty((m) => ({ ...m, [r.id]: v.replace(/[^0-9.]/g, '') }))} keyboardType="decimal-pad"
                placeholder="—" placeholderTextColor="#B8BEC1" selectTextOnFocus editable={db.isOps()} accessibilityLabel={`${r.per_crate ? 'Crates' : 'Packets'} to order: ${r.name}`}
                style={{ width: 76, textAlign: 'center', fontSize: 18, fontWeight: '800', color: C.ink, paddingVertical: 6, borderWidth: 1.5, borderRadius: 10,
                  borderColor: n(r.id) ? C.butter : C.line, backgroundColor: n(r.id) ? C.butterSoft : '#fff' }} />
            </View>
          );
        }} />
      <View style={{ backgroundColor: C.card, borderTopWidth: 1, borderColor: C.line, padding: 14, gap: 8 }}>
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <Text style={[s.t, { fontWeight: '800' }]}>{totalCrates} crates{total ? ` · Bill ≈ ${rs(total)}` : ''}</Text>
            <Text style={s.sub}>{chosen.length} product{chosen.length === 1 ? '' : 's'} · tomorrow's GCMMF bill at landing cost</Text>
            {saved ? <Pill tone="green" text="Saved" /> : <Pill tone="butter" text="Not saved" />}
          </View>
          {db.isOps() && <Btn icon="checkmark-circle" title="Save indent" disabled={!chosen.length && !saved} onPress={() => save()} />}
        </View>
        <Btn kind="wa" icon="logo-whatsapp" title="Send indent on WhatsApp" disabled={!chosen.length} onPress={send} />
      </View>
    </SafeAreaView>
  );
}
