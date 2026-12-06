import React, { useState } from 'react';
import { Alert, ScrollView, Text, View, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, Field, useData } from '../ui';
import { DAY, packTag } from '../logic';
import DateBar from './DateBar';

const when = (t: number) => new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const crt = (n: number, per: number) => (per > 1 && n >= per ? `${Math.floor(n / per)} cr${n % per ? ` + ${Math.round((n % per) * 1000) / 1000}` : ''}` : '');

/**
 * Leaked packets held (client 6-Dec-2026): they stay in the physical stock (kept apart, not for sale) until GCMMF replaces them or they
 * are destroyed. Packets come in from shop returns marked leaked and from shelf counts short with the reason Leak.
 */
export default function LeakedStock() {
  const [d] = useData(() => { const day = db.workDay(); return { day, list: db.leakedList(day), log: db.leakLog(day - 30 * DAY, day + DAY), products: db.products() }; });
  const [find, setFind] = useState('');
  const [pick, setPick] = useState<number | null>(null);
  const [addQty, setAddQty] = useState('');
  const found = find.trim() ? d.products.filter((p) => `${p.name} ${p.code} ${p.unit}`.toLowerCase().includes(find.trim().toLowerCase())).slice(0, 8) : [];
  const picked = d.products.find((p) => p.id === pick);
  const add = () => {
    try { db.addLeak(pick!, Number(addQty)); setPick(null); setAddQty(''); setFind(''); }
    catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const [open, setOpen] = useState<number | null>(null);
  const [qty, setQty] = useState('');
  const total = d.list.reduce((a, x) => a + x.held, 0);
  const can = db.canStock();
  const clear = (id: number, how: string) => {
    try { db.clearLeak(id, Number(qty), how); setOpen(null); setQty(''); }
    catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <DateBar />
        <View style={[s.card, { gap: 4, backgroundColor: C.redSoft, borderColor: '#F0C9B8' }]}>
          <Text style={[s.h2, { color: C.red }]}>{Math.round(total * 1000) / 1000} leaked packets held</Text>
          <Text style={[s.sub, { color: C.ink }]}>They are part of the physical stock at the Uttamam stock point: keep them apart, do not sell them, and do not count them in the shelf count (that counts good packets only). They stay here until GCMMF replaces them or they are destroyed.</Text>
        </View>

        {can && (
          <View style={[s.card, { gap: 8 }]}>
            <Text style={s.h2}>Add leaked packets</Text>
            <Text style={s.sub}>Leaked packets found at the stock point outside a shelf count. They go into leaked held; the good stock does not change. (Leaked packets a shop gives back: record a return on its bill with the reason Leaked.)</Text>
            {!picked ? <>
              <Field label="Product" value={find} onChangeText={setFind} placeholder="Type to search, e.g. dahi 120" />
              {found.map((p) => (
                <Pressable key={p.id} onPress={() => setPick(p.id)} style={{ paddingVertical: 8, borderTopWidth: 1, borderColor: C.line }} accessibilityRole="button">
                  <Text style={s.t}>{p.name} <Text style={s.sub}>{packTag(p)}</Text></Text>
                </Pressable>
              ))}
            </> : <>
              <Pressable onPress={() => setPick(null)} accessibilityRole="button"><Text style={[s.t, { fontWeight: '700' }]}>{picked.name} <Text style={s.sub}>{packTag(picked)} · change</Text></Text></Pressable>
              <Field label="Leaked packets" value={addQty} onChangeText={(v) => setAddQty(v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" placeholder="0" />
              <Btn icon="add-circle" kind="danger" title={`Add ${Number(addQty) || ''} leaked packets`} disabled={!(Number(addQty) > 0)} onPress={add} />
            </>}
          </View>
        )}
        {!d.list.length && <Text style={s.sub}>No leaked packets held.</Text>}
        {d.list.map((x) => (
          <View key={x.id} style={[s.card, { gap: 8 }]}>
            <Pressable onPress={() => { if (!can) return; setOpen(open === x.id ? null : x.id); setQty(String(x.held)); }} style={s.row} accessibilityRole="button">
              <Text style={[s.t, { flex: 1, fontSize: 15 }]} numberOfLines={2}>{x.name} <Text style={s.sub}>{packTag(x)}</Text></Text>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={[s.t, s.num, { fontWeight: '800', fontSize: 18, color: C.red }]}>{x.held}</Text>
                {crt(x.held, x.per_crate) ? <Text style={[s.sub, { fontSize: 11 }]}>{crt(x.held, x.per_crate)}</Text> : null}
              </View>
            </Pressable>
            {open === x.id && (
              <View style={{ gap: 8 }}>
                <Field label="Packets" value={qty} onChangeText={(v) => setQty(v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" />
                <View style={s.row}>
                  <Btn small kind="primary" icon="swap-horizontal-outline" title="Replaced by GCMMF" disabled={!(Number(qty) > 0)} onPress={() => clear(x.id, 'Replaced by GCMMF')} style={{ flex: 1 }} />
                  <Btn small kind="danger" icon="trash-outline" title="Destroyed" disabled={!(Number(qty) > 0)} onPress={() => clear(x.id, 'Destroyed')} style={{ flex: 1 }} />
                </View>
                <Text style={s.sub}>Replaced: the good packets GCMMF gives in their place are counted in the morning check as usual.</Text>
              </View>
            )}
          </View>
        ))}
        {can && d.list.length > 0 && <Text style={s.sub}>Tap a product when GCMMF replaces its leaked packets or they are destroyed.</Text>}

        <Text style={s.label}>Last 30 days</Text>
        {!d.log.length && <Text style={s.sub}>Nothing yet.</Text>}
        {d.log.map((e, i) => (
          <View key={i} style={[s.row, { paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }]}>
            <View style={{ flex: 1 }}>
              <Text style={[s.t, { fontSize: 14 }]} numberOfLines={2}>{e.name} <Text style={s.sub}>{e.unit}</Text></Text>
              <Text style={s.sub}>{e.how} · {when(e.at)}</Text>
            </View>
            <Text style={[s.t, s.num, { fontWeight: '800', color: e.kind === 'in' ? C.red : C.green }]}>{e.kind === 'in' ? '+' : '−'}{e.qty}</Text>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}
