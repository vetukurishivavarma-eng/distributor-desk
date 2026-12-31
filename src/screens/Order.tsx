import React, { useEffect, useState } from 'react';
import { ScrollView, Text, TextInput, View, Alert, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import * as cloud from '../cloud';
import { C, s, useData, Btn, Pill, Sheet } from '../ui';
import { inr, orderText, round2, packTag } from '../logic';
import { fmtDate, invoicePdf, gstInvoicePdf, openWhatsApp, shareFile } from '../files';
import { Chip } from './Retailers';
import { WhoList } from './Dispatch';
import { CorrectOrderSheet, CorrectedNote } from './Corrections';

const REASONS = ['Leaked', 'Spoiled / expired', 'Returned good'];

export default function Order({ navigation, route }: any) {
  const id: number = route.params.id;
  const [d] = useData(() => {
    const o = db.order(id);
    return o ? { o, lines: db.orderLines(id), r: db.retailer(o.retailer_id)!, biz: db.getBiz(), cr: db.cratesOfOrder(id), dl: db.deliveryOf(id), part: db.billPart(o) } : null;
  }, [id]);
  const [busy, setBusy] = useState<'' | 'wa' | 'pdf' | 'gst'>('');
  const [returning, setReturning] = useState(false);
  const [correcting, setCorrecting] = useState(false);
  const [sharing, setSharing] = useState(false);

  if (!d) return <View style={s.screen} />;
  const { o, lines, r, biz, cr, dl } = d, part = d.part && !db.partBlock(o) && d.part.uid !== o.assigned_to ? d.part : null;
  const returned = round2(lines.reduce((a, l) => a + l.returned * l.price, 0));
  const net = round2(o.total - returned);
  const canReturn = lines.some((l) => l.left > 0);
  const done = !!dl || lines.some((l) => l.returned > 0); // delivered or returns recorded: deleting takes those away too
  const block = db.isOps() ? db.orderBlock(o) : ''; // why ops cannot change this bill

  const sendText = async () => {
    if (!r.phone) return Alert.alert('No WhatsApp number', 'Add a mobile number for this retailer first.');
    setBusy('wa');
    try { await openWhatsApp(r.phone, orderText(r.name, biz.name, o.id, fmtDate(o.created_at), lines.map((l) => ({ name: l.name, unit: l.unit, qty: l.left, price: l.price })).filter((l) => l.qty > 0), r.due)); }
    catch (e: any) { Alert.alert('WhatsApp', e.message); } finally { setBusy(''); }
  };
  const sendPdf = async () => {
    setBusy('pdf');
    try { await shareFile(await invoicePdf(biz, r, o, lines, r.due), 'application/pdf', `Invoice for ${r.name}`); }
    catch (e: any) { Alert.alert('Invoice', e.message); } finally { setBusy(''); }
  };
  // GST tax invoice (1.44.0): the first one gives the bill its invoice number (consecutive per financial year)
  const makeGst = async () => {
    setBusy('gst');
    try { await shareFile(await gstInvoicePdf(db.gstInvoiceOf(o.id)), 'application/pdf', `GST invoice for ${r.name}`); }
    catch (e: any) { Alert.alert('GST invoice', e.message); } finally { setBusy(''); }
  };
  const sendGst = () => {
    let g: db.GstInvoiceData;
    try { g = db.gstInvoiceOf(o.id, false); } catch (e: any) { return Alert.alert('GST invoice', e.message); }
    const notes = [
      !r.gstin ? `${r.name} has no GSTIN: the invoice says "Unregistered". Add it in the shop's Edit if they have one.` : '',
      g.unknown.length ? `GST rate taken from the product name (no GCMMF bill yet) for: ${g.unknown.slice(0, 4).join(', ')}${g.unknown.length > 4 ? ` and ${g.unknown.length - 4} more` : ''}.` : '',
    ].filter(Boolean);
    if (o.gst_no && !notes.length) return makeGst();
    Alert.alert(o.gst_no ? `GST invoice ${o.gst_no}` : `Make GST invoice ${db.nextGstNo(o.created_at)}?`,
      [`Total ${inr(g.total)} · GST ${inr(g.tax)}`, ...notes, o.gst_no ? '' : 'The number is given to this bill for good.'].filter(Boolean).join('\n\n'),
      [{ text: 'Cancel', style: 'cancel' }, { text: o.gst_no ? 'Share' : 'Make & share', onPress: makeGst }]);
  };
  const cancel = () => Alert.alert(done ? 'Delete this order?' : 'Cancel this order?', (done ? 'Its delivery mark and returns are deleted too. Payments stay. ' : '') + 'Stock is returned and the retailer\'s due goes down by ' + inr(net) + '.', [
    { text: 'Keep', style: 'cancel' },
    { text: done ? 'Delete order' : 'Cancel order', style: 'destructive', onPress: () => { try { db.deleteOrder(o.id); navigation.goBack(); } catch (e: any) { Alert.alert('Not deleted', e.message); } } },
  ]);

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        {route.params.fresh && (
          <View style={[s.card, s.row, { backgroundColor: C.greenSoft, borderColor: '#BFE0CB' }]}>
            <Ionicons name="checkmark-circle" size={24} color={C.green} />
            <Text style={[s.t, { flex: 1, color: C.green, fontWeight: '700' }]}>Order saved. Stock updated.</Text>
          </View>
        )}
        <View style={[s.card, { gap: 6 }]}>
          <Text style={s.label}>Order #{o.id} · {fmtDate(o.created_at)}</Text>
          <Text style={[s.h1, { fontSize: 22 }]} onPress={() => navigation.navigate('Retailer', { id: r.id })}>{r.name}</Text>
          {r.area ? <Text style={s.sub}>{r.area}</Text> : null}
          <View style={s.row}>
            {o.counter ? <Pill tone="green" text="Uttamam stock point sale" />
              : dl ? <Pill tone="green" text={`Delivered ${fmtDate(dl.at)}${o.assigned_name ? ` by ${o.assigned_name}` : ''}`} />
              : o.assigned_to ? <Pill text={`Out with ${o.assigned_name || 'delivery'}`} /> : <Pill tone="butter" text="Not assigned to delivery" />}
          </View>
          {dl?.lat != null && dl.lng != null && (
            <Text style={{ color: C.blue, fontWeight: '700' }} onPress={() => navigation.navigate('LiveMap', { spot: { lat: dl.lat, lng: dl.lng, label: `${r.name}: delivered ${fmtDate(dl.at)}` } })}>Where delivered ›</Text>
          )}
          {part && <Text style={[s.sub, { color: C.ink }]}>{part.name} gave: {part.lines.map((l) => `${lines.find((x) => x.product_id === l.id)?.name ?? '?'} ${l.qty}`).join(', ')}. The rest is counted under {o.assigned_name}.</Text>}
        </View>
        <View style={[s.card, { gap: 0 }]}>
          {lines.map((l, k) => (
            <View key={l.id} style={[s.row, { paddingVertical: 9, borderTopWidth: k ? 1 : 0, borderColor: C.line }]}>
              <View style={{ flex: 1 }}>
                <Text style={s.t}>{l.name}</Text>
                <Text style={s.sub}>{[packTag(l), `${l.qty} × ${inr(l.price)}`].filter(Boolean).join(' · ')}</Text>
                {l.returned > 0 && <Text style={{ color: C.red, fontSize: 13 }}>{l.returned} back · kept {l.left}</Text>}
              </View>
              <Text style={[s.t, s.num, { fontWeight: '700' }]}>{inr(l.left * l.price)}</Text>
            </View>
          ))}
          {returned > 0 && <>
            <View style={[s.row, { paddingTop: 10, borderTopWidth: 1, borderColor: C.line }]}>
              <Text style={[s.t, { flex: 1 }]}>Ordered</Text><Text style={[s.t, s.num]}>{inr(o.total)}</Text>
            </View>
            <View style={[s.row, { paddingTop: 4 }]}>
              <Text style={[s.t, { flex: 1, color: C.red }]}>Returned / unsold</Text><Text style={[s.t, s.num, { color: C.red }]}>− {inr(returned)}</Text>
            </View>
          </>}
          <View style={[s.row, { paddingTop: 12, borderTopWidth: 2, borderColor: C.ink, marginTop: 4 }]}>
            <Text style={[s.h2, { flex: 1 }]}>{returned > 0 ? 'Net' : 'Total'}</Text><Text style={[s.h2, s.num]}>{inr(net)}</Text>
          </View>
          <View style={[s.row, { paddingTop: 6 }]}>
            <Text style={[s.t, { flex: 1, color: C.red }]}>Retailer balance due</Text><Text style={[s.t, s.num, { color: C.red, fontWeight: '700' }]}>{inr(r.due)}</Text>
          </View>
          {cr.given || cr.taken ? <Text style={[s.sub, { marginTop: 8 }]}>Crates: {cr.given} given, {cr.taken} back · shop now holds {r.crates}</Text> : null}
          {o.note ? <Text style={[s.sub, { marginTop: 8 }]}>Note: {o.note}</Text> : null}
        </View>

        <Btn kind="wa" icon="logo-whatsapp" title="Send order on WhatsApp" busy={busy === 'wa'} onPress={sendText} />
        <Btn kind="primary" icon="document-text-outline" title="Share invoice PDF" busy={busy === 'pdf'} onPress={sendPdf} />
        {db.isOps() && <Btn kind="ghost" icon="receipt-outline" title={o.gst_no ? `GST tax invoice ${o.gst_no}` : 'GST tax invoice'} busy={busy === 'gst'} onPress={sendGst} />}
        <Text style={[s.sub, { textAlign: 'center' }]}>PDF opens the share sheet: pick WhatsApp, then the retailer.</Text>
        <CorrectedNote refId={o.id} />
        {canReturn && <Btn kind="ghost" icon="return-down-back-outline" title="Return from this order" onPress={() => setReturning(true)} />}
        {db.isOps() && !block && !db.partBlock(o) && <Btn kind="ghost" icon="people-outline" title={part ? 'Change the part given by another rider' : 'Part given by another rider'} onPress={() => setSharing(true)} />}
        {db.isOps() && !block && <Btn kind="ghost" icon="create-outline" title="Edit order" onPress={() => setCorrecting(true)} />}
        {route.params.fresh
          ? <Btn kind="ghost" icon="add" title="Another order" onPress={() => navigation.replace('NewOrder', {})} />
          : db.isOps() && !block ? <Btn kind="danger" icon="trash-outline" title={done ? 'Delete order' : 'Cancel order'} onPress={cancel} /> : null}
        {!!block && <Text style={[s.sub, { textAlign: 'center' }]}>{block}</Text>}
      </ScrollView>
      {returning && <ReturnSheet orderId={o.id} lines={lines} onClose={() => setReturning(false)} />}
      {sharing && <PartSheet order={o} lines={lines} part={part} onClose={() => setSharing(false)} />}
      {correcting && <CorrectOrderSheet order={o} lines={lines} onClose={() => setCorrecting(false)} />}
    </SafeAreaView>
  );
}

/** One bill, two riders: the packets another rider gave to this shop. The bill, its amount and the due stay the same. */
function PartSheet({ order: o, lines, part, onClose }: { order: db.Order; lines: db.OrderLine[]; part: db.BillPart | null; onClose: () => void }) {
  const [all, setAll] = useState<cloud.Deliverer[]>(cloud.cachedDeliverers);
  useEffect(() => { cloud.deliverers().then(setAll).catch(() => {}); }, []);
  const [who, setWho] = useState<db.Who | null>(part ? { id: part.uid, name: part.name } : null);
  const [q, setQ] = useState<Record<number, string>>(Object.fromEntries((part?.lines ?? []).map((l) => [l.id, String(l.qty)])));
  const ps = [...lines.reduce((m, l) => (l.product_id == null ? m : m.set(l.product_id, { id: l.product_id, name: l.name, qty: round2((m.get(l.product_id)?.qty ?? 0) + l.qty) })), new Map<number, { id: number; name: string; qty: number }>()).values()];
  const save = (none = false) => {
    const typed = none ? [] : ps.map((p) => ({ id: p.id, qty: Number(q[p.id] || 0) })).filter((l) => l.qty);
    if (!none && !typed.length) return Alert.alert('Nothing typed', `Type the packets ${who!.name} gave to the shop.`);
    try { db.saveBillPart(o.id, who!, typed); onClose(); } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  return (
    <Sheet visible onClose={onClose} title={who ? `Packets ${who.name} gave` : 'Who gave a part of this bill?'}>
      {!who ? <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={{ gap: 8 }}>
        <WhoList list={all.filter((w) => w.id !== o.assigned_to)} onPick={(w) => setWho({ id: w.id, name: w.name })} />
        {!all.length && <Text style={s.sub}>No names yet: needs internet once.</Text>}
      </ScrollView> : <>
        <Text style={s.sub}>The bill and the amount stay the same. What you do not type is counted under {o.assigned_name}.</Text>
        <ScrollView style={{ maxHeight: 360 }} keyboardShouldPersistTaps="handled">
          {ps.map((p) => (
            <View key={p.id} style={[s.row, { paddingVertical: 8, gap: 10 }]}>
              <View style={{ flex: 1 }}><Text style={s.t}>{p.name}</Text><Text style={s.sub}>On the bill: {p.qty} · {o.assigned_name}: {round2(Math.max(0, p.qty - Number(q[p.id] || 0)))}</Text></View>
              <TextInput accessibilityLabel={`${p.name} given by ${who.name}`} value={q[p.id] ?? ''} onChangeText={(v) => setQ({ ...q, [p.id]: v.replace(/[^0-9.]/g, '') })} keyboardType="decimal-pad" selectTextOnFocus placeholder="0" placeholderTextColor="#9AA2A5"
                style={{ width: 76, borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingVertical: 8, textAlign: 'center', fontSize: 17, color: C.ink, backgroundColor: '#fff' }} />
            </View>
          ))}
        </ScrollView>
        <Btn icon="checkmark" title="Save" onPress={() => save()} />
        <Btn kind="ghost" title="Another person" onPress={() => setWho(null)} />
        {part && <Btn kind="danger" icon="close-circle-outline" title={`${o.assigned_name} gave everything`} onPress={() => save(true)} />}
      </>}
    </Sheet>
  );
}

/** Return against this order: per line, at most what is left, credited at the order's own rate. */
function ReturnSheet({ orderId, lines, onClose }: { orderId: number; lines: db.OrderLine[]; onClose: () => void }) {
  const open = lines.filter((l) => l.left > 0);
  const [q, setQ] = useState<Record<number, number>>({});
  const [reason, setReason] = useState(REASONS[0]);
  const credit = round2(open.reduce((a, l) => a + (q[l.id] ?? 0) * l.price, 0));
  const save = () => {
    if (!credit) return Alert.alert('Nothing to return', 'Use + to set how many came back.');
    try { db.addOrderReturn(orderId, q, reason, reason === 'Returned good'); onClose(); }
    catch (e: any) { Alert.alert('Could not save', e.message); }
  };
  const step = (l: db.OrderLine, by: number) => setQ({ ...q, [l.id]: Math.min(l.left, Math.max(0, (q[l.id] ?? 0) + by)) });
  return (
    <Sheet visible onClose={onClose} title="Return from this order">
      <View style={[s.row, { flexWrap: 'wrap' }]}>{REASONS.map((m) => <Chip key={m} on={reason === m} text={m} onPress={() => setReason(m)} />)}</View>
      <ScrollView style={{ maxHeight: 320 }}>
        {open.map((l) => (
          <View key={l.id} style={[s.row, { paddingVertical: 7, borderBottomWidth: 1, borderColor: C.line }]}>
            <View style={{ flex: 1 }}><Text style={s.t}>{l.name} <Text style={s.sub}>{packTag(l)}</Text></Text><Text style={s.sub}>up to {l.left} · {inr(l.price)} each</Text></View>
            <Stepper value={q[l.id] ?? 0} onMinus={() => step(l, -1)} onPlus={() => step(l, 1)} label={l.name} />
          </View>
        ))}
      </ScrollView>
      <Text style={s.sub}>{reason === 'Returned good' ? 'Goes back into stock.' : 'Written off, stock unchanged.'} Credit to the shop: {inr(credit)}</Text>
      <Btn icon="checkmark" title="Save return" onPress={save} />
    </Sheet>
  );
}

export function Stepper({ value, onMinus, onPlus, label, input }: { value: number; onMinus: () => void; onPlus: () => void; label: string; input?: React.ReactNode }) {
  const b = (bg: string) => ({ width: 40, height: 40, borderRadius: 20, backgroundColor: bg, alignItems: 'center' as const, justifyContent: 'center' as const });
  return (
    <View style={s.row}>
      <Pressable accessibilityLabel={`One less ${label}`} onPress={onMinus} hitSlop={6} style={b(C.redSoft)}><Ionicons name="remove" size={22} color={C.red} /></Pressable>
      {input ?? <Text style={[s.h2, s.num, { width: 40, textAlign: 'center' }]}>{value}</Text>}
      <Pressable accessibilityLabel={`One more ${label}`} onPress={onPlus} hitSlop={6} style={b(C.blueSoft)}><Ionicons name="add" size={22} color={C.blue} /></Pressable>
    </View>
  );
}
