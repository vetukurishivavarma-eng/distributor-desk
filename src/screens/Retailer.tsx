import React, { useState } from 'react';
import { ScrollView, Text, View, Pressable, Alert, Linking, Keyboard } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { openNav } from '../nav';
import { CorrectEntrySheet, LedgerEntry } from './Corrections';
import { C, s, useData, Btn, Sheet, Field, Pill, Search } from '../ui';
import { inr, reminderText, round2, daysText, linesFrom, packTag, LINES, type BizLine } from '../logic';
import { fmtDate, openWhatsApp } from '../files';
import { Chip, RetailerForm } from './Retailers';

const MODES = ['Cash', 'UPI', 'Cheque', 'Bank'];

export default function Retailer({ navigation, route }: any) {
  const id: number = route.params.id;
  const [d] = useData(() => {
    const r = db.retailer(id);
    return r ? { r, orders: db.ordersOf(id), pays: db.paymentsOf(id), rets: db.returnsOf(id), crs: db.cratesOf(id), standing: linesFrom(db.standingOf(id), db.products()), age: db.ageOf(r), biz: db.getBiz(), admin: db.isAdmin(), lines: db.duesByLine(id, r.due), split: db.dueSplitMap(db.workDay()).get(id) ?? { prev: 0, today: 0 } } : null;
  }, [id]);
  const [pay, setPay] = useState(false);
  const [autoPay, setAutoPay] = useState<boolean>(!!route.params.pay); // came from Pay on the Retailers list
  const [fix, setFix] = useState<LedgerEntry | null>(null); // admin correction of a ledger entry
  const [amt, setAmt] = useState('');
  const [mode, setMode] = useState(''); // 1.41.0: no default, Cash or UPI is tapped every time (a UPI payment was saved as Cash)
  const [note, setNote] = useState('');
  const [line, setLine] = useState<BizLine | ''>(''); // 1.43.0: Amul or Badam milk, tapped when the shop has both
  const [edit, setEdit] = useState<db.Retailer | null>(null);
  const [ret, setRet] = useState(false);
  const [crt, setCrt] = useState(false);

  if (!d) return <View style={s.screen} />;
  const { r, orders, pays, rets, crs, standing, age, biz, admin, lines, split } = d;
  const badamDue = lines.some((entry) => entry.line === 'badam' && entry.due > 0);
  if (autoPay) { setAutoPay(false); setAmt(r.due > 0 ? String(r.due) : ''); setPay(true); }
  const ledger = [
    ...orders.map((o) => ({ k: 'o' + o.id, kind: 'order' as const, id: o.id, amount: o.total, at: o.created_at, sub: `Order #${o.id}` + (o.line === 'badam' ? ' · Badam milk' : '') })),
    ...pays.map((p) => ({ k: 'p' + p.id, kind: 'pay' as const, id: p.id, amount: p.amount, at: p.created_at, sub: p.mode + (p.line === 'badam' ? ' · Badam milk' : '') + (p.note ? ' · ' + p.note : '') })),
    ...crs.filter((c) => !c.order_id).map((c) => ({ k: 'c' + c.id, kind: 'crate' as const, id: c.id, amount: 0, at: c.created_at, sub: `Crates: ${c.given} given, ${c.taken} back` })),
    ...rets.map((x) => ({ k: 'x' + x.id, kind: 'ret' as const, id: x.id, amount: round2(x.qty * x.price), at: x.created_at, sub: `${x.reason}: ${x.name} × ${x.qty}` })),
  ].sort((a, b) => b.at - a.at);

  const wa = async (text: string) => {
    if (!r.phone) return Alert.alert('No WhatsApp number', 'Add a mobile number for this retailer first.', [{ text: 'OK' }, { text: 'Edit', onPress: () => setEdit(r) }]);
    try { await openWhatsApp(r.phone, text); } catch (e: any) { Alert.alert('WhatsApp', e.message); }
  };
  const remind = () => {
    const last = pays[0];
    wa(reminderText(r.name, biz.name, r.due, last && { amount: last.amount, date: fmtDate(last.created_at) }, biz.upi));
  };
  const savePay = () => {
    const a = Number(amt);
    if (!(a > 0)) return Alert.alert('Enter the amount received');
    if (!mode) return Alert.alert('Cash or UPI?', 'Tap how the shop paid: Cash, UPI, Cheque or Bank.');
    if (badamDue && !line) return Alert.alert('Which business?', 'Tap what this money is for: Amul milk & curd, or Badam milk.');
    db.addPayment(r.id, a, mode, note.trim(), badamDue ? line || 'amul' : 'amul');
    setPay(false); setAmt(''); setNote(''); setMode(''); setLine('');
    const left = r.due - a;
    Alert.alert('Payment recorded', `${inr(a)} received. Balance now ${inr(left)}.`, [
      { text: 'Done' },
      { text: 'Send receipt', onPress: () => wa(`Dear ${r.name},\n\nReceived *${inr(a)}* (${mode}) on ${fmtDate(db.stamp())}. Thank you!\nBalance due: *${inr(left)}*\n\n— ${biz.name}`) },
    ]);
  };
  const removePay = (pid: number, amount: number) => Alert.alert('Delete this payment?', `${inr(amount)} will be added back to the due.`, [
    { text: 'Keep', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => db.deletePayment(pid) },
  ]);

  const removeRet = (xid: number, amount: number) => {
    if (!admin) return Alert.alert('Admin only', 'Only an admin login can delete a return.');
    Alert.alert('Delete this return?', `${inr(amount)} will be added back to the due and stock reversed.`, [
      { text: 'Keep', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => db.deleteReturn(xid) },
    ]);
  };
  const removeCrate = (cid: number) => {
    if (!admin) return Alert.alert('Admin only', 'Only an admin login can delete a crate entry.');
    Alert.alert('Delete this crate entry?', '', [{ text: 'Keep', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => db.deleteCrates(cid) }]);
  };
  const ICON = { order: ['cube-outline', C.blue], pay: ['cash-outline', C.green], ret: ['return-down-back-outline', '#8A5A0B'], crate: ['file-tray-stacked-outline', C.sub] } as const;

  const tone = r.due > 0 ? C.red : C.green;
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        <View style={s.card}>
          <View style={s.row}>
            <View style={{ flex: 1 }}>
              <Text style={[s.h1, { fontSize: 22 }]}>{r.name}</Text>
              <Text style={s.sub}>{[r.area, r.phone ? '+' + r.phone : 'No phone'].filter(Boolean).join(' · ')}</Text>
              {r.route ? <Text style={s.sub}>Route {r.route} · {daysText(r.route_days)}{r.route_seq ? ` · stop ${r.route_seq}` : ''}</Text> : null}
            </View>
            {db.isOps() && <Pressable onPress={() => setEdit(r)} hitSlop={10} accessibilityLabel="Edit retailer"><Ionicons name="create-outline" size={22} color={C.blue} /></Pressable>}
          </View>
          <View style={{ marginTop: 14 }}>
            <Text style={s.label}>{r.due >= 0 ? 'Balance due' : 'Advance'}</Text>
            <Text style={[{ fontSize: 34, fontWeight: '800', color: tone }, s.num]}>{inr(Math.abs(r.due))}</Text>
            <View style={[s.row, { flexWrap: 'wrap', marginTop: 4 }]}>
              {r.credit_limit > 0 && <Pill tone={r.due > r.credit_limit ? 'red' : 'blue'} text={`Limit ${inr(r.credit_limit)}`} />}
              {r.crates !== 0 && <Pill tone="butter" text={`${r.crates} crates with shop`} />}
              {r.due > 0 && age > 0 && <Pill tone={age > 15 ? 'red' : 'butter'} text={age === Infinity ? 'Opening balance unpaid' : `Oldest unpaid: ${age} days`} />}
              {r.due > 0 && (split.prev > 0 || split.today > 0) && <Text style={[s.sub, s.num, { width: '100%' }]}>Old dues {inr(split.prev)} · Today's due {inr(split.today)}</Text>}
              {lines.length > 0 && <Text style={[s.sub, { width: '100%' }]}>{lines.map((l) => `${l.name} ${l.due < 0 ? 'advance ' + inr(-l.due) : inr(l.due)}`).join(' · ')}</Text>}
              <Text style={s.sub}>Billed {inr(r.ordered)} · Paid {inr(r.paid)}{r.returned ? ` · Returns ${inr(r.returned)}` : ''}{r.opening_due ? ` · Opening ${inr(r.opening_due)}` : ''}</Text>
            </View>
          </View>
        </View>

        <View style={s.row}>
          {db.isOps() && !db.isWalkIn(r) && <Btn style={{ flex: 1 }} icon="cart-outline" title="New order" onPress={() => navigation.navigate('NewOrder', { retailerId: r.id })} />}
          <Btn style={{ flex: 1 }} kind="butter" icon="cash-outline" title="Payment" onPress={() => { setAmt(r.due > 0 ? String(r.due) : ''); setPay(true); }} />
        </View>
        <View style={s.row}>
          <Btn style={{ flex: 1 }} kind="wa" icon="logo-whatsapp" title="Remind" disabled={r.due <= 0} onPress={remind} />
          <Btn style={{ flex: 1 }} kind="ghost" icon="call-outline" title="Call" disabled={!r.phone} onPress={() => Linking.openURL('tel:+' + r.phone)} />
        </View>
        <View style={s.row}>
          <Btn style={{ flex: 1 }} kind="ghost" icon="return-down-back-outline" title="Return / damage" onPress={() => setRet(true)} />
          <Btn style={{ flex: 1 }} kind="ghost" icon="file-tray-stacked-outline" title="Crates" onPress={() => setCrt(true)} />
        </View>
        {/* 1.39.1: no standing orders (each day's order is copied from the day before, changed in Orders) */}

        <ShopRates rid={r.id} />
        {admin && !db.isRetailCustomer(r) && (db.retailShop() === r.id || /retail/i.test(r.name)) && <View style={[s.card, { gap: 8 }]}>
          <Text style={s.t}>{db.retailShop() === r.id ? 'Linked to the Uttamam Retail app' : 'Is this your own Uttamam Retail shop?'}</Text>
          <Text style={s.sub}>{db.retailShop() === r.id ? 'Every bill made for this shop shows in the Uttamam Retail app, at the rate on the bill. The shop counts the packets and takes them into its stock.' : 'Link it, and every bill made for it from today shows in the Uttamam Retail app.'}</Text>
          <Btn small kind="ghost" icon="link-outline" title={db.retailShop() === r.id ? 'Remove the link' : 'Link to the Uttamam Retail app'} onPress={() => {
            const on = db.retailShop() !== r.id;
            Alert.alert(on ? 'Link this shop?' : 'Remove the link?', on ? `Bills made for ${r.name} from today will show in the Uttamam Retail app.` : 'New bills will no longer show in the Uttamam Retail app. What it already took into stock stays.',
              [{ text: 'Not now', style: 'cancel' }, { text: on ? 'Link' : 'Remove', onPress: () => { try { db.setRetailShop(on ? r.id : 0); } catch (e: any) { Alert.alert('Not changed', e.message); } } }]);
          }} />
        </View>}
        <ShopLocation r={r} navigation={navigation} />

        <Text style={[s.label, { marginTop: 6 }]}>Ledger</Text>
        {ledger.length === 0 && <Text style={s.sub}>No orders or payments yet.</Text>}
        {ledger.map((e) => (
          <Pressable key={e.k} style={[s.card, s.row, { paddingVertical: 11 }]}
            onPress={() => e.kind === 'order' ? navigation.navigate('Order', { id: e.id }) : admin ? setFix({ kind: e.kind as LedgerEntry['kind'], id: e.id }) : null}
            onLongPress={() => e.kind === 'pay' ? removePay(e.id, e.amount) : e.kind === 'ret' ? removeRet(e.id, e.amount) : e.kind === 'crate' ? removeCrate(e.id) : null}>
            <Ionicons name={ICON[e.kind][0]} size={20} color={ICON[e.kind][1]} />
            <View style={{ flex: 1 }}><Text style={s.t}>{e.sub}</Text><Text style={s.sub}>{fmtDate(e.at)}</Text></View>
            {e.kind !== 'crate' && <Text style={[s.t, s.num, { fontWeight: '700', color: e.kind === 'order' ? C.ink : C.green }]}>{e.kind === 'order' ? '' : '− '}{inr(e.amount)}</Text>}
          </Pressable>
        ))}
        {pays.length + rets.length > 0 && <Text style={[s.sub, { textAlign: 'center' }]}>{admin ? 'Tap an entry to correct it (any date). Long-press to delete it.' : 'Long-press a payment to delete it.'}</Text>}
      </ScrollView>

      <Sheet visible={pay} onClose={() => setPay(false)} title={`Payment from ${r.name}`}>
        {pay && <PaymentDeliveries retailerId={r.id} />}
        {/* 1.43.1 (client 9-Dec-2026): one tap for old dues, today's due, the full due, or type another amount */}
        {r.due > 0 && <View style={[s.row, { flexWrap: 'wrap' }]}>
          {split.prev > 0 && <Chip on={amt === String(split.prev)} text={`Old dues ${inr(split.prev)}`} onPress={() => setAmt(String(split.prev))} />}
          {split.today > 0 && <Chip on={amt === String(split.today)} text={`Today's due ${inr(split.today)}`} onPress={() => setAmt(String(split.today))} />}
          {split.prev > 0 && split.today > 0 && <Chip on={amt === String(r.due)} text={`Full due ${inr(r.due)}`} onPress={() => setAmt(String(r.due))} />}
          <Chip on={!!amt && ![split.prev, split.today, r.due].map(String).includes(amt)} text="Other amount" onPress={() => setAmt('')} />
        </View>}
        <Field label="Amount received ₹" value={amt} onChangeText={setAmt} keyboardType="decimal-pad" autoFocus selectTextOnFocus />
        <Text style={[s.label, { color: mode ? C.sub : C.red }]}>How paid? (tap one)</Text>
        <View style={[s.row, { flexWrap: 'wrap' }]}>{MODES.map((m) => <Chip key={m} on={mode === m} text={m} onPress={() => setMode(m)} />)}</View>
        {badamDue && <>
          <Text style={[s.label, { color: line ? C.sub : C.red }]}>For which business? (tap one)</Text>
          <View style={[s.row, { flexWrap: 'wrap' }]}>{(['amul', 'badam'] as BizLine[]).map((l) => <Chip key={l} on={line === l} text={`${LINES[l].name}${((x) => (x ? (x.due < 0 ? ' · advance ' + inr(-x.due) : ' · due ' + inr(x.due)) : ''))(lines.find((x) => x.line === l))}`} onPress={() => setLine(l)} />)}</View>
        </>}
        <Field label="Note" value={note} onChangeText={setNote} placeholder="Cheque no., UPI ref…" />
        <Btn icon="checkmark" title="Save payment" onPress={savePay} />
      </Sheet>
      <CrateSheet visible={crt} r={r} onClose={() => setCrt(false)} />
      <ReturnSheet visible={ret} r={r} onClose={() => setRet(false)} />
      <RetailerForm value={edit} onClose={() => setEdit(null)} onDeleted={() => navigation.goBack()} />
      {fix && <CorrectEntrySheet entry={fix} onClose={() => setFix(null)} />}
    </SafeAreaView>
  );
}

function PaymentDeliveries({ retailerId }: { retailerId: number }) {
  const [expanded, setExpanded] = useState(false);
  const [deliveries] = useData(() => db.collectionDeliveries(retailerId, db.workDay()), [retailerId]);
  if (!deliveries) return null;

  return (
    <View style={{ gap: 6 }}>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded }} style={s.row} onPress={() => {
        if (!expanded) Keyboard.dismiss();
        setExpanded(!expanded);
      }}>
        <Text style={[s.t, { flex: 1, color: C.blue }]}>Delivered products</Text>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={C.blue} />
      </Pressable>
      {expanded && <ScrollView style={{ maxHeight: 150 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
        {!deliveries.length && <Text style={s.sub}>No deliveries recorded for this shop on the selected day.</Text>}
        {deliveries.map((delivery) => (
          <View key={delivery.id} style={{ paddingVertical: 6, borderTopWidth: 1, borderColor: C.line }}>
            <Text style={s.label}>{LINES[delivery.line === 'badam' ? 'badam' : 'amul'].name} · {fmtDate(delivery.at)}</Text>
            {delivery.lines.map((item) => (
              <View key={item.id} style={[s.row, { paddingVertical: 4, gap: 8 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={s.t}>{[item.name, packTag(item)].filter(Boolean).join(' · ')}</Text>
                  <Text style={s.sub}>{item.kept} kept{item.returned > 0 ? ` · ${item.returned} returned` : ''}</Text>
                </View>
                <Text style={s.num}>{inr(item.amount)}</Text>
              </View>
            ))}
          </View>
        ))}
      </ScrollView>}
    </View>
  );
}

const REASONS = ['Leaked', 'Spoiled / expired', 'Returned good'];

/** Shop hands back packets: credited to its dues at the rate it was billed. "Returned good" goes back into stock. */
function ReturnSheet({ visible, r, onClose }: { visible: boolean; r: db.RetailerRow; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [p, setP] = useState<db.Product | null>(null);
  const [qty, setQty] = useState('');
  const [rate, setRate] = useState('');
  const [reason, setReason] = useState(REASONS[0]);
  const [ps] = useData(() => db.products());
  const ql = q.trim().toLowerCase();
  const hits = ql ? ps.filter((x) => x.name.toLowerCase().includes(ql) || x.code.toLowerCase().includes(ql)).slice(0, 5) : [];
  const close = () => { setQ(''); setP(null); setQty(''); onClose(); };
  const pick = (x: db.Product) => { setP(x); setRate(String(db.lastRate(r.id, x))); setQ(''); };
  const save = () => {
    const n = Number(qty), price = Number(rate);
    if (!p) return Alert.alert('Pick the product');
    if (!(n > 0) || !(price >= 0)) return Alert.alert('Enter quantity and rate');
    db.addReturn({ retailerId: r.id, product: p, qty: n, price, reason, restock: reason === 'Returned good' });
    Alert.alert('Return recorded', `${inr(round2(n * price))} credited to ${r.name}.`);
    close();
  };
  return (
    <Sheet visible={visible} onClose={close} title={`Return from ${r.name}`}>
      {p ? (
        <View style={[s.card, s.row, { paddingVertical: 10 }]}>
          <View style={{ flex: 1 }}><Text style={s.t}>{p.name}</Text>{packTag(p) ? <Text style={s.sub}>{packTag(p)}</Text> : null}</View>
          <Pressable onPress={() => setP(null)}><Text style={{ color: C.blue, fontWeight: '700' }}>Change</Text></Pressable>
        </View>
      ) : <>
        <Search value={q} onChangeText={setQ} placeholder="Search product" />
        {hits.map((x) => <Pressable key={x.id} onPress={() => pick(x)} style={[s.card, { paddingVertical: 9 }]}><Text style={s.t}>{x.name} <Text style={s.sub}>{packTag(x)}</Text></Text></Pressable>)}
      </>}
      <View style={s.row}>
        <View style={{ flex: 1 }}><Field label="Packets" value={qty} onChangeText={setQty} keyboardType="decimal-pad" /></View>
        <View style={{ flex: 1 }}><Field label="Rate ₹" value={rate} onChangeText={setRate} keyboardType="decimal-pad" /></View>
      </View>
      <View style={[s.row, { flexWrap: 'wrap' }]}>{REASONS.map((m) => <Chip key={m} on={reason === m} text={m} onPress={() => setReason(m)} />)}</View>
      <Text style={s.sub}>{reason === 'Returned good' ? 'Goes back into stock.' : 'Written off, stock unchanged.'} Credit: {inr(round2((Number(qty) || 0) * (Number(rate) || 0)))}</Text>
      <Btn icon="checkmark" title="Save return" onPress={save} />
    </Sheet>
  );
}

/** Crates handed over or collected outside an order (e.g. empties picked up on the next round). */
function CrateSheet({ visible, r, onClose }: { visible: boolean; r: db.RetailerRow; onClose: () => void }) {
  const [given, setGiven] = useState('');
  const [taken, setTaken] = useState('');
  const close = () => { setGiven(''); setTaken(''); onClose(); };
  const save = () => {
    const g = Math.round(Number(given) || 0), t = Math.round(Number(taken) || 0);
    if (g < 0 || t < 0 || !(g || t)) return Alert.alert('Enter crates given or taken back');
    db.addCrates(r.id, { given: g, taken: t });
    close();
  };
  return (
    <Sheet visible={visible} onClose={close} title={`Crates · ${r.name}`}>
      <Text style={s.sub}>Shop holds {r.crates} crate{r.crates === 1 ? '' : 's'} now.</Text>
      <View style={s.row}>
        <View style={{ flex: 1 }}><Field label="Given" value={given} onChangeText={(t) => setGiven(t.replace(/\D/g, ''))} keyboardType="number-pad" placeholder="0" /></View>
        <View style={{ flex: 1 }}><Field label="Taken back" value={taken} onChangeText={(t) => setTaken(t.replace(/\D/g, ''))} keyboardType="number-pad" placeholder="0" autoFocus /></View>
      </View>
      <Btn icon="checkmark" title="Save" onPress={save} />
    </Sheet>
  );
}

/** Where the shop is: saved once at the shop by ops/admin (only admin corrects it). Delivery gets turn-by-turn navigation to it. */
function ShopLocation({ r, navigation }: { r: db.RetailerRow; navigation: any }) {
  const has = r.lat != null && r.lng != null;
  const navigate = () => openNav({ lat: r.lat!, lng: r.lng! });
  if (!has) return (
    <View style={[s.card, { gap: 8, borderColor: db.isOps() ? '#F0D9A8' : C.line, backgroundColor: db.isOps() ? C.butterSoft : C.card }]}>
      <View style={s.row}><Ionicons name="location-outline" size={20} color="#8A5A0B" /><Text style={[s.t, { flex: 1, fontWeight: '700' }]}>Shop location not saved</Text></View>
      {db.isOps() ? <>
        <Text style={s.sub}>Stand at the shop and tap below. Saved once, it helps delivery find the shop and plan the fastest route.</Text>
        <Btn icon="locate" title="I'm at the shop: save location" onPress={() => navigation.navigate('PickLocation', { retailerId: r.id })} />
      </> : <Text style={s.sub}>Ask ops to save it when they visit the shop.</Text>}
    </View>
  );
  return (
    <View style={[s.card, { gap: 8 }]}>
      <View style={s.row}>
        <Ionicons name="location" size={20} color={C.green} />
        <View style={{ flex: 1 }}>
          <Text style={[s.t, { fontWeight: '700' }]}>Shop location saved</Text>
          <Text style={s.sub}>{[r.loc_acc != null ? `GPS ± ${Math.round(r.loc_acc)} m` : 'placed on the map', r.loc_by ? `by ${r.loc_by}` : '', r.loc_at ? fmtDate(r.loc_at) : ''].filter(Boolean).join(' · ')}</Text>
        </View>
      </View>
      <View style={s.row}>
        <Btn small style={{ flex: 1 }} icon="navigate" title="Navigate" onPress={navigate} />
        <Btn small style={{ flex: 1 }} kind="ghost" icon="map-outline" title="On map" onPress={() => navigation.navigate('LiveMap', { spot: { lat: r.lat, lng: r.lng, label: r.name } })} />
        {db.isAdmin() && <Btn small style={{ flex: 1 }} kind="ghost" icon="create-outline" title="Correct" onPress={() => navigation.navigate('PickLocation', { retailerId: r.id })} />}
      </View>
    </View>
  );
}

/** This shop's own rates (set on New bill by tapping a price). Ops/admin can put a product back to the normal rate. */
function ShopRates({ rid }: { rid: number }) {
  const [list] = useData(() => db.rateList(rid), [rid]);
  if (!list.length) return db.isOps() ? <Text style={[s.sub, { paddingHorizontal: 4 }]}>Special rate for this shop? On New bill, tap a product's price.</Text> : null;
  return (
    <View style={[s.card, { gap: 6 }]}>
      <View style={s.row}><Ionicons name="pricetag-outline" size={20} color={C.blue} /><Text style={[s.t, { flex: 1, fontWeight: '700' }]}>Special rates ({list.length})</Text></View>
      {list.map((x) => (
        <View key={x.product_id} style={[s.row, { paddingVertical: 4, borderTopWidth: 1, borderColor: C.line }]}>
          <View style={{ flex: 1 }}>
            <Text style={s.t} numberOfLines={1}>{x.name} <Text style={s.sub}>{packTag(x)}</Text></Text>
            <Text style={s.sub}>normal {inr(x.normal)}{x.by_name ? ` · set by ${x.by_name}` : ''} · {fmtDate(x.updated_at)}</Text>
          </View>
          <Text style={[s.t, s.num, { fontWeight: '800', color: x.price < x.normal ? C.red : C.green }]}>{inr(x.price)}</Text>
          {db.isOps() && <Pressable hitSlop={8} accessibilityLabel={`Back to normal rate for ${x.name}`}
            onPress={() => Alert.alert('Back to normal rate?', `${x.name}: ${inr(x.normal)} on this shop's next bills.`, [{ text: 'Keep', style: 'cancel' },
              { text: 'Normal rate', onPress: () => { try { db.setRate(rid, x.product_id, null); } catch (e: any) { Alert.alert('Not changed', e.message); } } }])}>
            <Ionicons name="close-circle-outline" size={22} color={C.sub} />
          </Pressable>}
        </View>
      ))}
      <Text style={s.sub}>Used on every new bill for this shop. Change one on New bill by tapping its price.</Text>
    </View>
  );
}
