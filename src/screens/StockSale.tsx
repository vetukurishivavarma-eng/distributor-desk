import React, { useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, Field, Search, Sheet, useData } from '../ui';
import { inr, round2, groupOf, packTag, pname } from '../logic';
import { Chip } from './Retailers';

type Mode = 'Cash' | 'UPI' | 'Credit';

/**
 * Sale at the Uttamam stock point (admin, ops and the Uttamam stock point login; client 5-Dec-2026): a shop or walk-in customer buys at the Uttamam stock point.
 * Choose the customer (the walk-in counter shop by default), type the packets, choose how it was paid, save: a counter bill (never on a
 * van) plus the money received. Stock goes down at once.
 */
export default function StockSale({ navigation }: any) {
  const [d] = useData(() => ({ products: db.activeProducts(), shops: db.retailers(), counter: db.counterShops(), point: db.pointPerson() }));
  const [rid, setRid] = useState<number | undefined>(undefined);
  const shopId = rid ?? d.counter[0]?.id;
  const shop = d.shops.find((r) => r.id === shopId);
  const rates = useMemo(() => (shopId ? db.ratesOf(shopId) : new Map<number, number>()), [shopId]);
  const [qty, setQty] = useState<Record<number, string>>({});
  const [q, setQ] = useState('');
  const [mode, setMode] = useState<Mode>('Cash');
  const [paid, setPaid] = useState('');
  const [pick, setPick] = useState(false);
  const [sq, setSq] = useState('');
  const [vanShops, setVanShops] = useState(false); // 1.43.6: counter customers and van shops are two lists
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false), [nName, setNName] = useState(''), [nPhone, setNPhone] = useState('');
  const walkIn = !!shop && db.isWalkIn(shop);
  React.useEffect(() => { if (walkIn && mode === 'Credit') setMode('Cash'); }, [walkIn]); // eslint-disable-line react-hooks/exhaustive-deps
  const addCustomer = () => {
    try { const id = db.addRetailCustomer(nName, nPhone); setRid(id); setAdding(false); setPick(false); setNName(''); setNPhone(''); setSq(''); }
    catch (e: any) { Alert.alert('Not added', e.message); }
  };

  const n = (id: number) => Math.max(0, Number(qty[id]) || 0);
  const rate = (p: db.Product) => rates.get(p.id) ?? p.price;
  const chosen = d.products.filter((p) => n(p.id) > 0);
  const total = round2(chosen.reduce((a, p) => a + n(p.id) * rate(p), 0));
  const ql = q.trim().toLowerCase();
  const list = useMemo(() => d.products.filter((p) => ql
    ? `${pname(p)} ${p.code}`.toLowerCase().includes(ql)
    : p.stock > 0 || qty[p.id] != null || (!db.isWorkToday() && groupOf(p.category) === 'fresh')), [d.products, ql, qty]); // eslint-disable-line react-hooks/exhaustive-deps
  const amount = paid.trim() === '' ? total : Number(paid) || 0;

  const save = () => {
    if (!shopId) return Alert.alert('Choose the customer', 'Pick the shop that is buying.');
    if (walkIn && (mode === 'Credit' || amount < total - 0.005)) return Alert.alert('Walk-in is paid in full', 'For a due, choose the customer by name, or add them as a new customer (Change → New customer).');
    const over = chosen.find((p) => n(p.id) > p.stock + 1e-9);
    if (over) return Alert.alert('Not enough stock', `${pname(over)}: ${Math.max(0, over.stock)} in stock, this needs ${n(over.id)}.`);
    const go = () => {
      setBusy(true);
      try {
        const r = db.stockPointSale(shopId, chosen.map((p) => ({ product: p, qty: n(p.id) })), { mode, amount: mode === 'Credit' ? 0 : amount });
        setQty({}); setPaid(''); setQ('');
        Alert.alert('Uttamam stock point sale saved', `${shop?.name ?? 'Customer'}: ${inr(r.total)}${mode === 'Credit' ? ' on credit (added to dues)' : ` · ${mode} ${inr(amount)} received`}`);
      } catch (e: any) { Alert.alert('Not saved', e.message); } finally { setBusy(false); }
    };
    Alert.alert('Save this Uttamam stock point sale?', `${shop?.name}: ${chosen.length} product${chosen.length === 1 ? '' : 's'}, ${inr(total)}. ${mode === 'Credit' ? 'On credit.' : `${mode} received ${inr(amount)}.`}`,
      [{ text: 'Not yet', style: 'cancel' }, { text: 'Save sale', onPress: go }]);
  };

  const sl = sq.trim().toLowerCase();
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <FlatList data={list} keyExtractor={(p) => String(p.id)} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 8 }}
        ListHeaderComponent={<View style={{ gap: 10, marginBottom: 4 }}>
          <Text style={s.sub}>Sells what stays at the Uttamam stock point after the vans are loaded{d.point ? ` (${d.point.name})` : ''}; any time, vans out or not. Unsold packets coming back from the vans add to it.</Text>
          <Text style={s.label}>Customer</Text>
          <Pressable onPress={() => setPick(true)} style={[s.card, s.row, { paddingVertical: 10 }]} accessibilityRole="button">
            <Ionicons name="storefront-outline" size={22} color={C.blue} />
            <View style={{ flex: 1 }}>
              <Text style={s.h2}>{shop?.name ?? 'Choose the customer'}</Text>
              {shop ? <Text style={s.sub}>{walkIn ? 'Walk-in · paid in full (cash / UPI)' : `${shop.due > 0 ? `Due now ${inr(shop.due)}` : 'No dues'}${shop.area === db.RETAIL_AREA ? ' · retail customer' : ''}`}</Text> : null}
            </View>
            <Text style={{ color: C.blue, fontWeight: '700' }}>Change</Text>
          </Pressable>
          <Search value={q} onChangeText={setQ} placeholder="In stock below · search any product" />
          <View style={[s.row, { paddingHorizontal: 12 }]}>
            <Text style={[s.label, { flex: 1 }]}>Product · rate · in stock</Text>
            <Text style={[s.label, { width: 76, textAlign: 'center' }]}>Packets</Text>
          </View>
        </View>}
        ListEmptyComponent={<Text style={s.sub}>{ql ? 'No product matches.' : 'Nothing is in stock now. Search finds any product.'}</Text>}
        renderItem={({ item: p }) => {
          const k = n(p.id), short = k > p.stock + 1e-9;
          return (
            <View style={[s.card, s.row, { paddingVertical: 10, borderColor: short ? C.red : k ? C.butter : C.line }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={s.t} numberOfLines={2}>{p.name} <Text style={s.sub}>{packTag(p)}</Text></Text>
                <Text style={[s.sub, short && { color: C.red }]}>{inr(rate(p))} · in stock {p.stock}{k ? ` · ${inr(round2(k * rate(p)))}` : ''}</Text>
              </View>
              <TextInput value={qty[p.id] ?? ''} onChangeText={(v) => setQty((m) => ({ ...m, [p.id]: v.replace(/[^0-9.]/g, '') }))} keyboardType="decimal-pad"
                placeholder="—" placeholderTextColor="#B8BEC1" selectTextOnFocus accessibilityLabel={`Packets sold: ${p.name}`}
                style={{ width: 76, textAlign: 'center', fontSize: 18, fontWeight: '800', color: C.ink, paddingVertical: 6, borderWidth: 1.5, borderRadius: 10,
                  borderColor: k ? C.butter : C.line, backgroundColor: k ? C.butterSoft : '#fff' }} />
            </View>
          );
        }} />
      <View style={{ backgroundColor: C.card, borderTopWidth: 1, borderColor: C.line, padding: 14, gap: 8 }}>
        <View style={[s.row, { justifyContent: 'space-between' }]}>
          <Text style={s.sub}>{chosen.length} product{chosen.length === 1 ? '' : 's'}</Text>
          <Text style={[s.h2, s.num]}>Total {inr(total)}</Text>
        </View>
        <View style={[s.row, { gap: 8 }]}>
          {(['Cash', 'UPI', 'Credit'] as Mode[]).filter((m) => !(walkIn && m === 'Credit')).map((m) => <Chip key={m} on={mode === m && !(walkIn && m === 'Credit')} text={m === 'Credit' ? 'Credit (due)' : m} onPress={() => setMode(m)} />)}
          {mode !== 'Credit' && <TextInput value={paid} onChangeText={(v) => setPaid(v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" placeholder={total ? String(total) : 'received'}
            placeholderTextColor="#8A9196" accessibilityLabel="Amount received"
            style={{ flex: 1, borderWidth: 1, borderColor: C.line, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6, fontSize: 16, color: C.ink, backgroundColor: '#fff' }} />}
        </View>
        {mode !== 'Credit' && total > 0 && amount < total && <Text style={[s.sub, { color: walkIn ? C.red : '#8A5A0B' }]}>{walkIn ? `${inr(round2(total - amount))} short: a walk-in pays in full. For a due, choose the customer by name.` : `${inr(round2(total - amount))} stays as due on ${shop?.name ?? 'the shop'}.`}</Text>}
        {walkIn && <Text style={s.sub}>Buying on due? Tap Change → New customer (or pick their name).</Text>}
        <Btn icon="checkmark-circle" title="Save sale" busy={busy} disabled={!chosen.length || !shopId} onPress={save} />
      </View>
      <Sheet visible={pick} onClose={() => { setPick(false); setAdding(false); }} title="Who is buying?">
        {adding ? <View style={{ gap: 8 }}>
          <Field label="Customer name" value={nName} onChangeText={setNName} placeholder="e.g. Ramana, flat 203" autoFocus />
          <Field label="Phone (optional)" value={nPhone} onChangeText={(v) => setNPhone(v.replace(/[^0-9+ ]/g, ''))} keyboardType="phone-pad" />
          <Text style={s.sub}>Saved as a retail customer of the Uttamam stock point: their dues show in Retailers like a shop's.</Text>
          <Btn icon="person-add" title="Add and choose" disabled={nName.trim().length < 2} onPress={addCustomer} />
          <Btn kind="ghost" title="Back to the list" onPress={() => setAdding(false)} />
        </View> : <>
        <Btn small kind="ghost" icon="person-add-outline" title="New customer" onPress={() => { setAdding(true); setNName(sq); }} />
        <View style={[s.row, { gap: 8 }]}>
          <Chip on={!vanShops} text="Counter customers" onPress={() => setVanShops(false)} />
          <Chip on={vanShops} text="Van shops" onPress={() => setVanShops(true)} />
        </View>
        <Search value={sq} onChangeText={setSq} placeholder={vanShops ? 'Search shops' : 'Search customers'} />
        <FlatList style={{ maxHeight: 380 }} keyboardShouldPersistTaps="handled"
          data={(vanShops ? d.shops.filter((r) => !d.counter.some((c) => c.id === r.id)) : d.counter).filter((r) => !sl || `${r.name} ${r.area} ${r.code} ${r.phone}`.toLowerCase().includes(sl))}
          keyExtractor={(r) => String(r.id)}
          renderItem={({ item: r }) => (
            <Pressable onPress={() => { setRid(r.id); setPick(false); setSq(''); }} style={[s.row, { paddingVertical: 10, borderBottomWidth: 1, borderColor: C.line }]}>
              <View style={{ flex: 1 }}>
                <Text style={s.t}>{r.name}</Text>
                <Text style={s.sub}>{db.isWalkIn(r) ? 'Walk-in (paid in full)' : r.area === db.RETAIL_AREA ? 'Retail customer' : d.counter.some((c) => c.id === r.id) ? 'Counter' : r.route || r.area}{r.due > 0 ? ` · due ${inr(r.due)}` : ''}</Text>
              </View>
              {r.id === shopId && <Ionicons name="checkmark-circle" size={22} color={C.green} />}
            </Pressable>
          )} />
        </>}
      </Sheet>
    </SafeAreaView>
  );
}
