import React, { useState } from 'react';
import { Alert, ScrollView, Text, TextInput, View } from 'react-native';
import * as db from '../db';
import { C, s, Btn, Field, Sheet, ask } from '../ui';
import { packTag } from '../logic';

/** Admin: change a GCMMF bill already in stock (packets per product, bill no, total, crates) or take it out of stock. */
export default function PurchaseEdit({ id, onClose }: { id: number; onClose: () => void }) {
  const [cur] = useState(() => db.purchaseLines(id));
  const [f, setF] = useState(() => ({ bill_no: cur?.p.bill_no ?? '', total: String(cur?.p.total ?? ''), sent: cur?.p.crates_sent != null ? String(cur.p.crates_sent) : '',
    close: cur?.p.crate_closing != null ? String(cur.p.crate_closing) : '' }));
  const [q, setQ] = useState<Record<number, string>>(() => Object.fromEntries((cur?.lines ?? []).map((l) => [l.id, String(l.qty)])));
  if (!cur) return null;
  const n = (t: string) => (t.trim() === '' ? null : Number(t));
  const save = () => {
    try {
      db.editPurchase(id, { bill_no: f.bill_no, total: Number(f.total) || 0, crates_sent: n(f.sent), crate_closing: n(f.close),
        lines: cur.lines.map((l) => ({ id: l.id, qty: Number(q[l.id]) || 0 })) });
      Alert.alert('Bill changed', 'Stock follows the new numbers.'); onClose();
    } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const remove = async () => {
    if (!(await ask('Take this bill out of stock?', `Bill ${cur.p.bill_no}: all ${cur.p.units} packets come off the stock, as if it was never added.`, 'Delete bill'))) return;
    try { db.deletePurchase(id); onClose(); } catch (e: any) { Alert.alert('Not deleted', e.message); }
  };
  return (
    <Sheet visible onClose={onClose} title={`GCMMF bill ${cur.p.bill_no}`}>
      <ScrollView style={{ maxHeight: 520 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>
        <View style={s.row}>
          <View style={{ flex: 1 }}><Field label="Bill no." value={f.bill_no} onChangeText={(t) => setF({ ...f, bill_no: t })} /></View>
          <View style={{ flex: 1 }}><Field label="Bill total ₹" value={f.total} onChangeText={(t) => setF({ ...f, total: t.replace(/[^0-9.]/g, '') })} keyboardType="decimal-pad" /></View>
        </View>
        <View style={s.row}>
          <View style={{ flex: 1 }}><Field label="Crates sent" value={f.sent} onChangeText={(t) => setF({ ...f, sent: t.replace(/[^0-9.]/g, '') })} keyboardType="decimal-pad" /></View>
          <View style={{ flex: 1 }}><Field label="Crate closing balance" value={f.close} onChangeText={(t) => setF({ ...f, close: t.replace(/[^0-9.]/g, '') })} keyboardType="decimal-pad" /></View>
        </View>
        <View style={[s.row, { borderBottomWidth: 1, borderColor: C.line, paddingBottom: 4 }]}>
          <Text style={[s.label, { flex: 1 }]}>Product</Text><Text style={[s.label, { width: 80, textAlign: 'center' }]}>Packets</Text>
        </View>
        {cur.lines.map((l) => (
          <View key={l.id} style={s.row}>
            <Text style={[s.t, { flex: 1, fontSize: 14 }]} numberOfLines={2}>{l.name}{packTag(l) ? <Text style={s.sub}> {packTag(l)}</Text> : null}</Text>
            <TextInput value={q[l.id] ?? ''} onChangeText={(v) => setQ((m) => ({ ...m, [l.id]: v.replace(/[^0-9.]/g, '') }))} keyboardType="decimal-pad" selectTextOnFocus
              accessibilityLabel={`Packets of ${l.name}`} style={{ width: 80, textAlign: 'center', fontSize: 17, fontWeight: '800', color: C.ink, paddingVertical: 6, borderWidth: 1.5, borderRadius: 10, borderColor: C.line, backgroundColor: '#fff' }} />
          </View>
        ))}
        <Text style={s.sub}>0 packets removes that product from the bill.</Text>
      </ScrollView>
      <View style={[s.row, { marginTop: 8 }]}>
        <Btn kind="danger" icon="trash-outline" title="Delete bill" onPress={remove} style={{ flex: 1 }} />
        <Btn icon="checkmark" title="Save" onPress={save} style={{ flex: 1 }} />
      </View>
    </Sheet>
  );
}
