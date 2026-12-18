import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, Field, useData } from '../ui';
import { packTag } from '../logic';
import DateBar from './DateBar';

const hm = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
const crt = (n: number, per: number) => { if (!(per > 1)) return ''; const c = Math.floor(n / per), l = Math.round((n - c * per) * 1000) / 1000; return c ? `${c} cr${l ? ` + ${l}` : ''}` : `${l} loose`; };

/**
 * Load to riders (client 7-Dec-2026): the Uttamam stock point enters what it hands each rider (prefilled from the rider's bills, else the
 * orders for its routes; extra packets to sell on the way typed on top). The rider then confirms it on My load.
 */
export default function GiveLoad() {
  const [d] = useData(() => ({ day: db.workDay(), plan: db.loadPlan(db.workDay()), products: db.products() }));
  const [open, setOpen] = useState<number | null>(null);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [lines, setLines] = useState<db.GivenLine[]>([]);
  const [find, setFind] = useState('');
  const start = (x: (typeof d.plan)[number]) => {
    const base = x.given ? x.given.lines : x.expected;
    const all = [...base, ...x.expected.filter((e) => !base.some((b) => b.key === e.key)).map((e) => ({ ...e, qty: 0 }))];
    setLines(all); setQty(Object.fromEntries(all.map((l) => [l.key, String(l.qty)]))); setOpen(x.uid); setFind('');
  };
  const found = find.trim() ? d.products.filter((p) => !lines.some((l) => l.key === `p${p.id}`) && `${p.name} ${p.code} ${p.unit}`.toLowerCase().includes(find.trim().toLowerCase())).slice(0, 6) : [];
  const save = (x: (typeof d.plan)[number]) => {
    try { db.giveLoad(d.day, x.uid, x.name, lines.map((l) => ({ ...l, qty: Number(qty[l.key] || 0) }))); setOpen(null); }
    catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <DateBar />
        <Text style={s.sub}>Enter what you hand each rider: it starts from the rider's bills (or the confirmed orders if bills are not made yet). Change any quantity and add extra packets they take to sell on the way. The rider then confirms it on My load.</Text>
        {!d.plan.length && <Text style={s.sub}>No rider has bills or orders today.</Text>}
        {d.plan.map((x) => {
          const c = x.c, ok = c && !c.changed;
          return (
            <View key={x.uid} style={[s.card, { gap: 6 }]}>
              {x.direct ? <View style={s.row}>
                <Ionicons name="bicycle" size={22} color={C.sub} />
                <View style={{ flex: 1 }}>
                  <Text style={[s.t, { fontWeight: '800', fontSize: 16 }]}>{x.name}<Text style={s.sub}>{x.routes.length ? ` · ${x.routes.join(', ')}` : ''}</Text></Text>
                  <Text style={[s.sub, { color: C.blue, fontWeight: '700' }]}>Loads at the GCMMF godown: nothing to give from here · {x.packets} packets</Text>
                </View>
              </View> : <Pressable onPress={() => (open === x.uid ? setOpen(null) : start(x))} style={s.row} accessibilityRole="button">
                <Ionicons name="bicycle" size={22} color={C.blue} />
                <View style={{ flex: 1 }}>
                  <Text style={[s.t, { fontWeight: '800', fontSize: 16 }]}>{x.name}<Text style={s.sub}>{x.routes.length ? ` · ${x.routes.join(', ')}` : ''}</Text></Text>
                  <Text style={[s.sub, { color: x.given ? C.green : '#8A5A0B', fontWeight: '700' }]}>
                    {x.given ? `Given ${hm(x.given.at)} · ${x.packets} packets` : `Not given yet · ${x.packets} packets from the ${x.from}`}
                    {x.given ? (!c ? ' · rider not confirmed' : c.changed ? ' · changed: rider to confirm again' : c.diffs.length ? ` · rider: ${c.diffs.length} different` : ' · rider received all ✓') : ''}
                  </Text>
                  {x.extra.length > 0 && <Text style={[s.sub, { color: C.blue }]}>Extra (no bill): {x.extra.map((e) => `${e.name} ${e.qty}`).join(', ')}</Text>}
                  {ok && c!.diffs.map((df) => <Text key={df.key} style={[s.sub, { color: '#8A5A0B' }]}>{df.name} {df.unit}: {df.loaded} given, {df.got} received</Text>)}
                </View>
                <Text style={{ color: C.blue, fontWeight: '700' }}>{open === x.uid ? 'Close' : x.given ? 'Change' : 'Give ›'}</Text>
              </Pressable>}
              {open === x.uid && (
                <View style={{ gap: 6, borderTopWidth: 1, borderColor: C.line, paddingTop: 8 }}>
                  {lines.map((l) => {
                    const exp = x.expected.find((e) => e.key === l.key)?.qty ?? 0, n = Number(qty[l.key] || 0);
                    return (
                      <View key={l.key} style={[s.row, { gap: 8 }]}>
                        <View style={{ flex: 1 }}>
                          <Text style={[s.t, { fontSize: 14 }]} numberOfLines={2}>{l.name} <Text style={s.sub}>{packTag(l)}</Text></Text>
                          <Text style={[s.sub, { fontSize: 12, color: n > exp ? C.blue : n < exp ? '#8A5A0B' : C.sub }]}>{x.from === 'bills' ? 'bill' : 'order'} {exp}{n !== exp ? ` · ${n > exp ? '+' : ''}${Math.round((n - exp) * 1000) / 1000}` : ''}{crt(n, l.per_crate) ? ` · ${crt(n, l.per_crate)}` : ''}</Text>
                        </View>
                        <TextInput value={qty[l.key] ?? ''} onChangeText={(v) => setQty({ ...qty, [l.key]: v.replace(/[^0-9.]/g, '') })} keyboardType="decimal-pad"
                          style={{ width: 80, borderWidth: 1, borderColor: n !== exp ? '#F2D9A6' : C.line, borderRadius: 10, padding: 8, textAlign: 'right', fontSize: 16, color: C.ink }} />
                      </View>
                    );
                  })}
                  <Field label="Add a product (extra)" value={find} onChangeText={setFind} placeholder="Type to search, e.g. gold 500" />
                  {found.map((p) => (
                    <Pressable key={p.id} onPress={() => { const key = `p${p.id}`; setLines([...lines, { key, product_id: p.id, name: p.name, unit: p.unit, per_crate: p.per_crate, qty: 0 }]); setQty({ ...qty, [key]: '' }); setFind(''); }}
                      style={{ paddingVertical: 8, borderTopWidth: 1, borderColor: C.line }} accessibilityRole="button">
                      <Text style={s.t}>{p.name} <Text style={s.sub}>{packTag(p)}</Text></Text>
                    </Pressable>
                  ))}
                  <Btn icon="checkmark-done" kind="primary" title={`Load given to ${x.name}`} onPress={() => save(x)} />
                </View>
              )}
            </View>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}
