// Admin corrections of old entries (orders, payments, returns, crates) + the log of every correction.
import React, { useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import * as db from '../db';
import { C, s, Btn, Field, Sheet, useData, Empty } from '../ui';
import { dayText, inr, parseDay, round2, packTag } from '../logic';
import { fmtDate } from '../files';
import { Chip } from './Retailers';

const WHAT: Record<string, string> = { order: 'Order', payment: 'Payment', return: 'Return', crates: 'Crates', prevdue: 'Previous due' };
const when = (ms: number) => `${fmtDate(ms)} ${new Date(ms).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`;

/** "before -> after" in words, for the log and the note under a corrected entry. */
function describe(e: db.Edit) {
  const b = safe(e.before), a = safe(e.after);
  const parts: string[] = [];
  if (b.at !== a.at) parts.push(`date ${fmtDate(b.at)} → ${fmtDate(a.at)}`);
  for (const k of ['amount', 'qty', 'price', 'given', 'taken', 'mode', 'note'] as const)
    if (b[k] !== undefined && b[k] !== a[k]) parts.push(`${k} ${k === 'amount' || k === 'price' ? inr(b[k]) : b[k] || '-'} → ${k === 'amount' || k === 'price' ? inr(a[k]) : a[k] || '-'}`);
  if (Array.isArray(b.lines)) for (const l of a.lines as any[]) {
    const o = (b.lines as any[]).find((x) => x.itemId === l.itemId);
    if (o && (o.qty !== l.qty || o.price !== l.price))
      parts.push(`${l.name}: ${o.qty} × ${inr(o.price)} → ${l.qty ? `${l.qty} × ${inr(l.price)}` : 'removed'}`);
  }
  return parts.join(' · ') || 'no visible change';
}
const safe = (j: string) => { try { return JSON.parse(j) ?? {}; } catch { return {}; } };

/** Small note under a corrected entry. */
export function CorrectedNote({ refId }: { refId: number }) {
  const [es] = useData(() => db.editsOf(refId), [refId]);
  if (!es.length) return null;
  return (
    <View style={{ backgroundColor: C.butterSoft, borderRadius: 10, padding: 8, gap: 2 }}>
      {es.map((e) => <Text key={e.id} style={{ fontSize: 12, color: '#8A5A0B' }}>Corrected by {e.by_name || 'admin'} on {when(e.at)}: {describe(e)}</Text>)}
    </View>
  );
}

/** Edit billed quantities and rates. Admin can also change the date. */
export function CorrectOrderSheet({ order, lines, onClose }: { order: db.Order; lines: db.OrderLine[]; onClose: () => void }) {
  const admin = db.isAdmin();
  const [date, setDate] = useState(dayText(order.created_at));
  const [f, setF] = useState<Record<number, { qty: string; price: string }>>(Object.fromEntries(lines.map((l) => [l.id, { qty: String(l.qty), price: String(l.price) }])));
  const total = round2(lines.reduce((a, l) => a + Number(f[l.id]?.qty || 0) * Number(f[l.id]?.price || 0), 0));
  const save = () => {
    const at = admin ? parseDay(date, order.created_at) : order.created_at;
    if (at == null) return Alert.alert('Check the date', 'Write it as DD-MM-YYYY, e.g. 16-11-2026.');
    try {
      db.editOrder(order.id, { at, lines: lines.map((l) => ({ itemId: l.id, qty: Number(f[l.id].qty), price: Number(f[l.id].price) })) });
      onClose();
    } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  return (
    <Sheet visible onClose={onClose} title={`Edit order #${order.id}`}>
      <Text style={s.sub}>Changes update stock and the shop's due. The app records the edit under your name.</Text>
      {admin && <Field label="Date (DD-MM-YYYY)" value={date} onChangeText={setDate} keyboardType="numbers-and-punctuation" />}
      <ScrollView style={{ maxHeight: 300 }}>
        {lines.map((l) => (
          <View key={l.id} style={{ paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line, gap: 4 }}>
            <Text style={s.t}>{l.name} <Text style={s.sub}>{packTag(l)}{l.returned ? ` · ${l.returned} came back` : ''}</Text></Text>
            <View style={s.row}>
              <View style={{ flex: 1 }}><Field label="Qty (0 = remove)" value={f[l.id].qty} keyboardType="decimal-pad" onChangeText={(t) => setF({ ...f, [l.id]: { ...f[l.id], qty: t } })} /></View>
              <View style={{ flex: 1 }}><Field label="Rate ₹" value={f[l.id].price} keyboardType="decimal-pad" onChangeText={(t) => setF({ ...f, [l.id]: { ...f[l.id], price: t } })} /></View>
            </View>
          </View>
        ))}
      </ScrollView>
      <Text style={[s.t, { fontWeight: '700' }]}>New total {inr(total)} <Text style={s.sub}>(was {inr(order.total)})</Text></Text>
      <Btn icon="checkmark" title="Save correction" onPress={save} />
    </Sheet>
  );
}

export type LedgerEntry = { kind: 'pay' | 'ret' | 'crate'; id: number };
/** Admin: change a payment, a return or a crate entry. */
export function CorrectEntrySheet({ entry, onClose }: { entry: LedgerEntry; onClose: () => void }) {
  const p = entry.kind === 'pay' ? db.paymentById(entry.id) : null;
  const r = entry.kind === 'ret' ? db.returnById(entry.id) : null;
  const c = entry.kind === 'crate' ? db.crateById(entry.id) : null;
  const at0 = p?.created_at ?? r?.created_at ?? c?.created_at ?? Date.now();
  const [date, setDate] = useState(dayText(at0));
  const [a, setA] = useState(String(p?.amount ?? r?.qty ?? c?.given ?? ''));
  const [b, setB] = useState(String(r?.price ?? c?.taken ?? ''));
  const [mode, setMode] = useState({ mode: p?.mode ?? 'Cash', to: p?.upi_to ?? '' });
  const [note, setNote] = useState(p?.note ?? '');
  if (!p && !r && !c) return null;
  const save = () => {
    const at = parseDay(date, at0);
    if (at == null) return Alert.alert('Check the date', 'Write it as DD-MM-YYYY, e.g. 16-11-2026.');
    try {
      if (p) db.editPayment(p.id, { amount: Number(a), mode: mode.mode, upi_to: mode.to, note, at });
      if (r) db.editReturn(r.id, { qty: Number(a), price: Number(b), at });
      if (c) db.editCrates(c.id, { given: Number(a || 0), taken: Number(b || 0), at });
      onClose();
    } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  return (
    <Sheet visible onClose={onClose} title={p ? 'Correct payment' : r ? `Correct ${r.retailer_id == null ? 'damage' : 'return'}` : 'Correct crates'}>
      <Text style={s.sub}>Admin only. Dues, stock and reports follow the change; it is logged with your name.</Text>
      <Field label="Date (DD-MM-YYYY)" value={date} onChangeText={setDate} keyboardType="numbers-and-punctuation" />
      {p && <>
        <Field label="Amount ₹" value={a} onChangeText={setA} keyboardType="decimal-pad" />
        <View style={[s.row, { flexWrap: 'wrap' }]}>{[...db.payWays(), { label: 'Cheque/Bank', mode: 'Cheque/Bank', to: '' }].map((m) => <Chip key={m.label} on={mode.mode === m.mode && mode.to === m.to} text={m.label} onPress={() => setMode({ mode: m.mode, to: m.to })} />)}</View>
        <Field label="Note" value={note} onChangeText={setNote} />
      </>}
      {r && <>
        <Text style={s.t}>{r.name} <Text style={s.sub}>{packTag(r)} · {r.reason}</Text></Text>
        <View style={s.row}>
          <View style={{ flex: 1 }}><Field label="Packets" value={a} onChangeText={setA} keyboardType="decimal-pad" /></View>
          <View style={{ flex: 1 }}><Field label={r.item_id ? 'Rate ₹ (from the order)' : 'Rate ₹'} value={b} onChangeText={setB} keyboardType="decimal-pad" editable={!r.item_id} /></View>
        </View>
      </>}
      {c && (
        <View style={s.row}>
          <View style={{ flex: 1 }}><Field label="Crates given" value={a} onChangeText={setA} keyboardType="number-pad" /></View>
          <View style={{ flex: 1 }}><Field label="Crates taken back" value={b} onChangeText={setB} keyboardType="number-pad" /></View>
        </View>
      )}
      <CorrectedNote refId={entry.id} />
      <Btn icon="checkmark" title="Save correction" onPress={save} />
    </Sheet>
  );
}

/** Every correction ever made, newest first (admin). */
export default function CorrectionsLog({ navigation }: any) {
  const [es] = useData(() => db.allEdits(300));
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad}>
      {!es.length && <Empty icon="create-outline" title="No corrections yet" hint="As admin, open an order (Correct order) or tap a payment, return or crate entry in a shop's ledger." />}
      {es.map((e) => (
        <View key={e.id} style={[s.card, { gap: 3 }]}>
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            <Text style={[s.t, { fontWeight: '700' }]}>{WHAT[e.what] ?? e.what}{e.what === 'order' ? ` #${e.ref}` : e.what === 'prevdue' ? ` · ${safe(e.after).note ?? ''}` : ''}</Text>
            <Text style={s.sub}>{when(e.at)}</Text>
          </View>
          <Text style={s.sub}>by {e.by_name || 'admin'}</Text>
          <Text style={s.t}>{describe(e)}</Text>
          {e.what === 'order' && <Text style={{ color: C.blue, fontWeight: '700' }} onPress={() => navigation.navigate('Order', { id: e.ref })}>Open order ›</Text>}
        </View>
      ))}
    </ScrollView>
  );
}
