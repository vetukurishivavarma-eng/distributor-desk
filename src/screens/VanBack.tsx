import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, Search, useData } from '../ui';
import DateBar from './DateBar';

const hm = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
const box = { minWidth: 58, textAlign: 'center' as const, fontSize: 17, fontWeight: '800' as const, color: C.ink, paddingVertical: 5, borderWidth: 1.5, borderRadius: 10 };

/**
 * After delivery (1.40.0, client 7-Dec-2026: "add after delivery physical stock also to understand the leaks or differences").
 * When each van is back, count what is physically on it: good packets and leaked packets. The app works out what should have come
 * back (took - sold on bills + shop returns), so a van's missing or leaked packets show by rider and product. The final shelf count
 * then shows what is different at the stock point itself.
 */
export default function VanBack({ navigation }: any) {
  const [d] = useData(() => {
    const day = db.workDay();
    return { day, plan: db.vanBackPlan(day), shelf: db.shortByReason(day), counted: db.shelfCountsOn(day).length, products: db.products() };
  });
  const [open, setOpen] = useState<number | null>(null);
  const [good, setGood] = useState<Record<string, string>>({});
  const [leak, setLeak] = useState<Record<string, string>>({});
  const [added, setAdded] = useState<db.BackLine[]>([]);
  const [query, setQuery] = useState('');
  const start = (x: (typeof d.plan)[number]) => {
    setGood(Object.fromEntries(x.lines.map((l) => [l.key, l.good != null ? String(l.good) : ''])));
    setLeak(Object.fromEntries(x.lines.map((l) => [l.key, l.leaked != null && l.leaked > 0 ? String(l.leaked) : ''])));
    setAdded([]);
    setQuery('');
    setOpen(x.uid);
  };
  const linesFor = (x: (typeof d.plan)[number]) => [...x.lines, ...added.filter((line) => !x.lines.some((l) => l.key === line.key))];
  const addProduct = (product: db.Product) => {
    setAdded((lines) => [...lines, {
      key: `p${product.id}`, product_id: product.id, name: product.name, unit: product.unit, per_crate: product.per_crate,
      took: 0, sold: 0, returned: 0, leakedRet: 0, expected: 0, good: null, leaked: null, missing: null,
    }]);
    setQuery('');
  };
  const allBack = (x: (typeof d.plan)[number]) => {
    const expected = x.lines.filter((l) => l.took || l.sold || l.returned);
    setGood((values) => ({ ...values, ...Object.fromEntries(expected.map((l) => [l.key, String(Math.round((l.expected - l.leakedRet) * 1000) / 1000)])) }));
    setLeak((values) => ({ ...values, ...Object.fromEntries(expected.map((l) => [l.key, l.leakedRet > 0 ? String(l.leakedRet) : ''])) }));
  };
  const save = (x: (typeof d.plan)[number]) => {
    const lines = linesFor(x);
    if (lines.some((l) => good[l.key] === '' || good[l.key] == null)) return Alert.alert('Type every product', 'Enter the good packets for each product. Enter 0 if none came back in good condition.');
    try {
      db.saveVanBack(d.day, x.uid, x.name, lines.map((l) => ({ key: l.key, good: Number(good[l.key] || 0), leaked: Number(leak[l.key] || 0) })));
      setOpen(null);
    } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const vans = d.plan.filter((x) => x.saved);
  const vMiss = vans.reduce((a, x) => a + x.missing, 0), vLeak = vans.reduce((a, x) => a + x.leaked, 0);
  const shelfShort = d.shelf.reduce((a, r) => a + r.qty, 0);
  const openVan = d.plan.find((x) => x.uid === open);
  const search = query.trim().toLowerCase();
  const openKeys = new Set(openVan ? linesFor(openVan).map((l) => l.key) : []);
  const matches = search ? d.products.filter((p) => !openKeys.has(`p${p.id}`) &&
    `${p.name} ${p.code} ${p.unit}`.toLowerCase().includes(search)).slice(0, 8) : [];
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <DateBar />
        <Text style={s.sub}>When a van is back, count what is on it: good packets and leaked packets. The app shows what should have come back (what the rider took, less what the bills sold, plus what shops gave back), so you see which van has missing or leaked packets.</Text>

        <View style={[s.card, { gap: 4 }]}>
          <Text style={s.h2}>Differences today</Text>
          <Text style={s.t}>Vans checked: <Text style={{ fontWeight: '800' }}>{vans.length} of {d.plan.length}</Text></Text>
          <Text style={s.t}>Missing on vans: <Text style={{ fontWeight: '800', color: vMiss > 0 ? C.red : C.green }}>{Math.round(vMiss * 1000) / 1000} packets</Text></Text>
          <Text style={s.t}>Leaked on vans: <Text style={{ fontWeight: '800', color: vLeak > 0 ? '#8A5A0B' : C.green }}>{Math.round(vLeak * 1000) / 1000} packets</Text></Text>
          <Text style={s.t}>Stock point shelf counts short: <Text style={{ fontWeight: '800', color: shelfShort > 0 ? C.red : C.green }}>{Math.round(shelfShort * 1000) / 1000} packets</Text>
            {d.shelf.length > 0 && <Text style={s.sub}> ({d.shelf.map((r) => `${r.reason} ${r.qty}`).join(', ')})</Text>}</Text>
          {!d.counted && <Text style={s.sub}>After all vans are back, do the final shelf count: it shows what is different at the stock point itself.</Text>}
          <Btn small kind="ghost" icon="file-tray-full-outline" title="Final stock on shelf ›" onPress={() => navigation.navigate('ShelfStock')} />
        </View>

        {!d.plan.length && <Text style={s.sub}>No van went out today.</Text>}
        {d.plan.map((x) => (
          <View key={x.uid} style={[s.card, { gap: 6 }]}>
            <Pressable onPress={() => (open === x.uid ? setOpen(null) : start(x))} style={s.row} accessibilityRole="button">
              <Ionicons name="bus-outline" size={22} color={C.blue} />
              <View style={{ flex: 1 }}>
                <Text style={[s.t, { fontWeight: '800', fontSize: 16 }]}>{x.name}<Text style={s.sub}>{x.routes.length ? ` · ${x.routes.join(', ')}` : ''}</Text></Text>
                {!x.saved && <Text style={[s.sub, { color: '#8A5A0B', fontWeight: '700' }]}>Not checked · {x.expected} packets should come back{x.open ? ` · ${x.open} of ${x.bills} bills not delivered yet` : ''}</Text>}
                {x.saved && <Text style={[s.sub, { color: x.missing || x.leaked ? C.red : C.green, fontWeight: '700' }]}>
                  Checked {hm(x.saved.at)} · {x.good} good back{x.leaked ? ` · ${x.leaked} leaked` : ''}{x.missing ? ` · ${x.missing} missing` : ''}{x.extra ? ` · ${x.extra} extra` : ''}{!x.missing && !x.leaked && !x.extra ? ' · all back ✓' : ''}
                </Text>}
                {x.saved && x.lines.filter((l) => l.missing || l.leaked).map((l) => (
                  <Text key={l.key} style={[s.sub, { color: C.red }]}>{l.name} {l.unit}: should {l.expected}, good {l.good}{l.leaked ? `, leaked ${l.leaked}` : ''}{l.missing ? `, ${l.missing > 0 ? `${l.missing} missing` : `${-l.missing} extra`}` : ''}</Text>
                ))}
              </View>
              <Text style={{ color: C.blue, fontWeight: '700' }}>{open === x.uid ? 'Close' : x.saved ? 'Change' : 'Count ›'}</Text>
            </Pressable>
            {open === x.uid && (
              <View style={{ gap: 8, borderTopWidth: 1, borderColor: C.line, paddingTop: 8 }}>
                {x.open > 0 && <Text style={[s.sub, { color: '#8A5A0B' }]}>{x.open} bill{x.open === 1 ? ' is' : 's are'} not marked delivered yet: the rider marks them first (what the shop did not keep comes back as a return).</Text>}
                <Btn small kind="ghost" icon="checkmark-done-outline" title="All came back as expected" onPress={() => allBack(x)} />
                <Search value={query} onChangeText={setQuery} placeholder="Add a product that came back" />
                {search.length > 0 && matches.length === 0 && <Text style={s.sub}>No additional products match.</Text>}
                {matches.map((product) => (
                  <Btn key={product.id} small kind="ghost" icon="add-outline"
                    title={`${product.name} ${product.unit}`.trim()} onPress={() => addProduct(product)} />
                ))}
                {linesFor(x).map((l) => {
                  const g = Number(good[l.key] || 0), k = Number(leak[l.key] || 0), miss = Math.round((l.expected - g - k) * 1000) / 1000, typed = good[l.key] !== '' && good[l.key] != null;
                  return (
                    <View key={l.key} style={{ gap: 4, borderTopWidth: 1, borderColor: C.line, paddingTop: 6 }}>
                      <Text style={[s.t, { fontWeight: '700' }]} numberOfLines={1}>{l.name} <Text style={s.sub}>{l.unit}</Text></Text>
                      <Text style={s.sub}>Took {l.took} · sold {l.sold}{l.returned ? ` · shops gave back ${l.returned}${l.leakedRet ? ` (${l.leakedRet} leaked)` : ''}` : ''} → should come back <Text style={{ fontWeight: '800', color: C.ink }}>{l.expected}</Text></Text>
                      <View style={[s.row, { gap: 10 }]}>
                        <Text style={s.sub}>Good</Text>
                        <TextInput value={good[l.key] ?? ''} onChangeText={(v) => setGood({ ...good, [l.key]: v.replace(/[^0-9.]/g, '') })} keyboardType="decimal-pad" selectTextOnFocus placeholder="0" style={[box, { borderColor: C.blue }]} />
                        <Text style={s.sub}>Leaked</Text>
                        <TextInput value={leak[l.key] ?? ''} onChangeText={(v) => setLeak({ ...leak, [l.key]: v.replace(/[^0-9.]/g, '') })} keyboardType="decimal-pad" selectTextOnFocus placeholder="0" style={[box, { borderColor: '#E0B25A' }]} />
                        <Text style={[s.sub, { flex: 1, textAlign: 'right', fontWeight: '700', color: !typed ? C.sub : miss > 0 ? C.red : miss < 0 ? C.blue : C.green }]}>
                          {!typed ? '' : miss > 0 ? `${miss} missing` : miss < 0 ? `${-miss} extra` : 'OK'}
                        </Text>
                      </View>
                    </View>
                  );
                })}
                <Btn icon="checkmark" title="Save what came back" onPress={() => save(x)} />
              </View>
            )}
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}
