import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, Keyboard, Linking, Platform, Share, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, Pill, Search, useData, useTyping } from '../ui';
import { indentSums, crateCount, indentText, dayStart, DAY, groupOf, packTag } from '../logic';
import { DeliveryDay, dayLabel } from './OrderDay';

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const per = (r: { per_crate: number }) => (r.per_crate > 0 ? r.per_crate : 1); // products without a crate size are typed in packets
const rs = (v: number) => `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

/**
 * Next day's GCMMF indent: products only (client 5-Dec-2026: "keep only next day GCMMF indent and remove retailers; only products are
 * required to be entered and sent via WhatsApp"). Every milk & curd product is listed; search adds any other product. Type the
 * crates (client 7-Dec-2026: "take order in crates only"; saved as packets = crates × per crate), save, send on WhatsApp. The
 * 1.46.40 (client 26-Dec-2026: club it with tomorrow's orders): each product also shows what the shops ordered, the free stock and the
 * suggested crates; this body is the second tab of the Orders screen. The
 * footer shows the total crates and the expected GCMMF bill (packets × landing cost). When the GCMMF bill is in stock, each product shows indented vs received.
 */
export default function Indent({ route, navigation }: any) {
  const [day, setDay] = useState<number>(route.params?.day ?? dayStart(Date.now()) + DAY);
  return <SafeAreaView style={s.screen} edges={['bottom']}><IndentBody day={day} navigation={navigation} top={<DeliveryDay day={day} setDay={setDay} />} /></SafeAreaView>;
}
export function IndentBody({ day, navigation, top }: { day: number; navigation: any; top?: React.ReactElement }) {
  const money = !db.isStockUser(); // the stock point login sees no money
  const [d] = useData(() => ({ rows: db.indentPlan(day), sent: db.indentSent(day), cash: db.isOps() && day > dayStart(Date.now()) ? db.indentMoney(day) : null, last: db.lastIndent(day), biz: db.getBiz(), rate: db.crateRate(), cost: new Map(db.products().map((p) => [p.id, p.cost ?? 0])) }), [day]);
  const [qty, setQty] = useState<Record<number, string>>({});
  const [q, setQ] = useState('');
  const typing = useTyping(), box = useRef<FlatList<db.PlanRow>>(null), at = useRef(-1);
  // 27-Dec-2026: with the keyboard up the total box took the whole list's place and nothing could be typed
  const show = () => { if (at.current >= 0) box.current?.scrollToIndex({ index: at.current, viewPosition: 0.3, animated: false }); };
  const boxes = useRef(new Map<number, TextInput>());
  const next = (i: number) => { // Next on the keyboard: the next product's box
    const r = list[i + 1]; if (!r) return Keyboard.dismiss();
    at.current = i + 1; show(); setTimeout(() => boxes.current.get(r.id)?.focus(), 120);
  };
  useEffect(() => { if (!typing) { at.current = -1; return; } const t = setTimeout(show, 80); return () => clearTimeout(t); }, [typing]); // eslint-disable-line react-hooks/exhaustive-deps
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
    : groupOf(r.category) === 'fresh' || r.requested > 0 || r.ordered != null || r.received > 0 || qty[r.id] != null), [d.rows, ql, qty]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = d.rows.filter((r) => n(r.id) > 0);
  const totalCrates = r3(chosen.reduce((a, r) => a + (r.per_crate > 0 ? c(r.id) : 0), 0));
  const amt = (id: number) => n(id) * (d.cost.get(id) ?? 0);
  const deposit = crateCount(chosen.map((r) => ({ ...r, qty: n(r.id) }))) * d.rate; // GCMMF charges ₹150 a crate with the bill
  const total = chosen.reduce((a, r) => a + amt(r.id), 0) + deposit;
  const off = d.rows.filter((r) => r.ordered != null && billed && r3(r.received - r.ordered) !== 0);

  const sums = indentSums(d.rows.map((r) => ({ ...r, indent: n(r.id) }))), short = new Map(billed ? [] : sums.short.map((x) => [x.id, x.packets]));
  const coming = day > dayStart(Date.now()) && !billed, sugg = coming ? d.rows.filter((r) => r.suggest > 0 && !qty[r.id]) : [];
  const cr = (r: db.PlanRow, packets: number) => (r.per_crate > 0 ? `${Math.round((packets / r.per_crate) * 10) / 10}` : `${packets}`);
  const dirty = d.rows.some((r) => Math.abs(n(r.id) - (r.ordered ?? 0)) > 1e-9);
  const left = d.cash?.have != null ? d.cash.have - total : null;
  const save = (quiet = false) => {
    try { db.saveIndent(day, chosen.map((r) => ({ id: r.id, qty: n(r.id) }))); if (!quiet) Alert.alert('Indent saved', `For ${dayLabel(day)}. Send it to GCMMF on WhatsApp.`); return true; }
    catch (e: any) { Alert.alert('Not saved', e.message); return false; }
  };
  const send = async () => {
    if (db.isOps() && !save(true)) return;
    const text = indentText({ name: d.biz.amd_name || d.biz.name, no: d.biz.amd_no }, day, chosen.map((r) => ({ ...r, qty: n(r.id) })));
    const url = `${Platform.OS === 'web' ? 'https://wa.me/' : 'whatsapp://send'}?text=${encodeURIComponent(text)}`;
    try { await Linking.openURL(url); } catch { Share.share({ message: text }).catch(() => {}); }
    if (db.isOps()) try { db.markIndentSent(day); } catch { /* only a note of when it was sent */ }
  };
  const copyLast = () => d.last && setQty(Object.fromEntries([...d.last.qty].map(([id, v]) => [id, String(r3(v / per(byId.get(id) ?? { per_crate: 0 })))])));

  return (
    <View style={{ flex: 1 }}>
      <FlatList ref={box} data={list} onScrollToIndexFailed={() => {}} keyExtractor={(r) => String(r.id)} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 8 }}
        ListHeaderComponent={<View style={{ gap: 10, marginBottom: 4 }}>
          {top}
          {!short.size && <Text style={s.sub}>Type the crates, save, then send on WhatsApp. Shops' orders are not changed here.</Text>}
          {db.isOps() && sugg.length > 0 && <Btn small icon="color-wand-outline" title={`Fill ${sugg.length} empty box${sugg.length === 1 ? '' : 'es'} with the suggested crates`} onPress={() => setQty((m) => ({ ...m, ...Object.fromEntries(sugg.map((r) => [r.id, String(r3(r.suggest / per(r)))])) }))} />}
          {db.isOps() && d.last && !chosen.length && <Btn small kind="ghost" icon="copy-outline" title={`Start from the last indent (${d.last.k.split('-').reverse().join('-')})`} onPress={copyLast} />}
          {short.size > 0 && <View style={[s.card, { gap: 4, borderColor: C.red, borderWidth: 2 }]}>
            <Text style={[s.h2, { color: C.red }]}>{short.size} product{short.size === 1 ? '' : 's'} less than the orders</Text>
            <Text style={s.sub}>{d.sent ? 'The indent was already sent. Tell GCMMF the extra crates, or give some shops less.' : 'Raise the crates, or tap the red line to see which shops ordered it and give some less.'}</Text>
          </View>}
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
        renderItem={({ item: r, index }) => {
          const diff = r.ordered != null && billed ? r3(r.received - r.ordered) : 0;
          return (
            <View style={[s.card, s.row, { paddingVertical: 10, borderColor: diff ? C.red : C.line, backgroundColor: diff ? C.redSoft : C.card }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={s.t} numberOfLines={2}>{r.name} <Text style={s.sub}>{packTag(r)}</Text></Text>
                <Text style={s.sub}>{r.per_crate ? `${r.per_crate} a crate` : 'Type packets (no crate size)'}{n(r.id) ? ` · ${n(r.id)} pkts${money ? ` · ${rs(amt(r.id))}` : ''}` : ''}</Text>
                {!billed && (r.requested > 0 || r.suggest > 0) && <Text style={{ fontSize: 14, color: C.ink }}>Shops ordered <Text style={{ fontWeight: '800' }}>{cr(r, r.requested)}</Text>{coming ? <> · free {cr(r, r.free)} · suggest <Text style={{ fontWeight: '800', color: C.blue }}>{cr(r, r.suggest)}</Text></> : null}</Text>}
                {short.has(r.id) && <Text onPress={() => navigation.navigate('ProductOrders', { day, id: r.id })} suppressHighlighting accessibilityRole="button" style={{ fontSize: 14, fontWeight: '800', color: C.red, paddingVertical: 4 }}>{cr(r, short.get(r.id)!)} {r.per_crate ? 'crates' : 'packets'} short: which shops? ›</Text>}
                {billed && (r.received > 0 || r.ordered != null) && <Text style={[s.sub, diff ? { color: C.red, fontWeight: '700' } : null]}>Bill: {r3(r.received / per(r))} cr{r.ordered != null ? (diff ? ` (${diff > 0 ? '+' : ''}${r3(diff / per(r))} cr vs indent ${r3(r.ordered / per(r))})` : ' ✓ as indented') : ''}</Text>}
              </View>
              <TextInput ref={(x) => { if (x) boxes.current.set(r.id, x); else boxes.current.delete(r.id); }} returnKeyType="next" submitBehavior="submit" onSubmitEditing={() => next(index)} value={qty[r.id] ?? ''} onFocus={() => { at.current = index; if (typing) setTimeout(show, 80); }} onChangeText={(v) => setQty((m) => ({ ...m, [r.id]: v.replace(/[^0-9.]/g, '') }))} keyboardType="decimal-pad"
                placeholder="—" placeholderTextColor="#B8BEC1" selectTextOnFocus editable={db.isOps()} accessibilityLabel={`${r.per_crate ? 'Crates' : 'Packets'} to order: ${r.name}`}
                style={{ width: 76, textAlign: 'center', fontSize: 18, fontWeight: '800', color: C.ink, paddingVertical: 6, borderWidth: 1.5, borderRadius: 10,
                  borderColor: n(r.id) ? C.butter : C.line, backgroundColor: n(r.id) ? C.butterSoft : '#fff' }} />
            </View>
          );
        }} />
      {typing ? <View style={[s.row, { backgroundColor: C.card, borderTopWidth: 1, borderColor: C.line, paddingHorizontal: 14, paddingVertical: 6 }]}>
        <Text style={[s.t, { flex: 1, fontWeight: '800' }]}>{totalCrates} crates</Text>
        <Btn small icon="checkmark" title="Done typing" onPress={() => Keyboard.dismiss()} />
      </View> : <View style={{ backgroundColor: C.card, borderTopWidth: 1, borderColor: C.line, padding: 14, gap: 8 }}>
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <Text style={[s.t, { fontWeight: '800' }]}>{totalCrates} crates{total && money ? ` · Bill ≈ ${rs(total)}` : ''}</Text>
            <Text style={s.sub}>{chosen.length} product{chosen.length === 1 ? '' : 's'} · shops ordered {sums.orders} crates{deposit && money ? ` · bill includes crates ${rs(deposit)}` : ''}</Text>
            {!saved || dirty ? <Pill tone="butter" text="Not saved" /> : d.sent ? <Pill tone={d.sent.changed ? 'red' : 'green'} text={d.sent.changed ? 'Changed after sending: send again' : `Sent on WhatsApp ${new Date(d.sent.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`} /> : <Pill tone="green" text="Saved, not sent yet" />}
          </View>
          {db.isOps() && <Btn icon="checkmark-circle" title="Save indent" disabled={!chosen.length && !saved} onPress={() => save()} />}
        </View>
        {d.cash && coming && total > 0 && <View style={{ gap: 2 }}>
          {left == null ? <Text style={s.sub}>Money for this bill: type the {[d.cash.gcmmf == null && 'GCMMF', d.cash.bank == null && 'BOI'].filter(Boolean).join(' and ')} balance in Close the day to see it here.</Text> : <>
            <Text style={{ fontSize: 14, fontWeight: '800', color: left < 0 ? C.red : C.green }}>{left < 0 ? `${rs(-left)} short for this bill` : `Enough: ${rs(left)} left after this bill`}</Text>
            <Text style={s.sub}>GCMMF {rs(d.cash.gcmmf!)} + BOI {rs(d.cash.bank!)} + with people {rs(d.cash.people)}. Dues with shops (not counted): {rs(d.cash.dues)}.</Text>
            {Math.abs(d.cash.gap) >= db.TRAIL_OK && <Text style={[s.sub, { color: C.red }]}>Collections have a gap of {rs(Math.abs(d.cash.gap))}: this can be wrong until the bank entries are typed.</Text>}
          </>}
        </View>}
        <Btn kind="wa" icon="logo-whatsapp" title="Send indent on WhatsApp" disabled={!chosen.length} onPress={send} />
      </View>}
    </View>
  );
}
