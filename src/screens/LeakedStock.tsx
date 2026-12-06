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
 * Leaked packets held (client 6-Dec-2026): they stay in the physical stock (kept apart, not for sale) until they are sent to GCMMF or
 * destroyed. Packets come in from shop returns marked leaked and from shelf counts short with the reason Leak.
 * 1.37.2: sent to GCMMF first; the good packets GCMMF gives back days later (extra ones too) go into the good stock that day.
 */
export default function LeakedStock() {
  const [d] = useData(() => { const day = db.workDay(); return { day, list: db.leakedList(day), log: db.leakLog(day - 30 * DAY, day + DAY), products: db.products(), gcmmf: db.withGcmmf() }; });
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
  const [back, setBack] = useState<number | null>(null);
  const [backQty, setBackQty] = useState('');
  const receive = (id: number) => {
    try { db.receiveFromGcmmf(id, Number(backQty)); setBack(null); setBackQty(''); }
    catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const waiting = d.gcmmf.reduce((a, x) => a + x.waiting, 0);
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
          <Text style={[s.sub, { color: C.ink }]}>They are part of the physical stock at the Uttamam stock point: keep them apart, do not sell them, and do not count them in the shelf count (that counts good packets only). They stay here until they are sent to GCMMF or destroyed.</Text>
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
                  <Btn small kind="primary" icon="send-outline" title="Sent to GCMMF" disabled={!(Number(qty) > 0)} onPress={() => clear(x.id, 'Sent to GCMMF')} style={{ flex: 1 }} />
                  <Btn small kind="danger" icon="trash-outline" title="Destroyed" disabled={!(Number(qty) > 0)} onPress={() => clear(x.id, 'Destroyed')} style={{ flex: 1 }} />
                </View>
                <Text style={s.sub}>Sent to GCMMF: they leave the physical stock and wait under "With GCMMF" below until GCMMF gives good packets back.</Text>
              </View>
            )}
          </View>
        ))}
        {can && d.list.length > 0 && <Text style={s.sub}>Tap a product when its leaked packets are sent to GCMMF or destroyed.</Text>}

        <Text style={s.label}>With GCMMF: waiting for replacement{waiting ? ` (${Math.round(waiting * 1000) / 1000})` : ''}</Text>
        {!d.gcmmf.length && <Text style={s.sub}>Nothing waiting from GCMMF.</Text>}
        {d.gcmmf.map((x) => (
          <View key={x.id} style={[s.card, { gap: 8 }]}>
            <Pressable onPress={() => { if (!can) return; setBack(back === x.id ? null : x.id); setBackQty(String(x.waiting)); }} style={s.row} accessibilityRole="button">
              <View style={{ flex: 1 }}>
                <Text style={[s.t, { fontSize: 15 }]} numberOfLines={2}>{x.name} <Text style={s.sub}>{packTag(x)}</Text></Text>
                {x.last ? <Text style={s.sub}>Sent {when(x.last)}</Text> : null}
              </View>
              <Text style={[s.t, s.num, { fontWeight: '800', fontSize: 18, color: C.blue }]}>{x.waiting}</Text>
            </Pressable>
            {back === x.id && (
              <View style={{ gap: 8 }}>
                <Field label="Good packets GCMMF gave back" value={backQty} onChangeText={(v) => setBackQty(v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" />
                <Btn small kind="primary" icon="checkmark-circle-outline" title={`Received from GCMMF: add ${Number(backQty) || ''} to good stock`} disabled={!(Number(backQty) > 0)} onPress={() => receive(x.id)} />
                <Text style={s.sub}>Type every packet given back, extra ones too: all of them go into today's good stock (physical stock goes up today). Came with the morning GCMMF load? Count them in the morning stock check as extra with the reason "Leaked packets return" instead (not here too).</Text>
              </View>
            )}
          </View>
        ))}
        {can && d.gcmmf.length > 0 && <Text style={s.sub}>Tap a product when GCMMF gives good packets back.</Text>}

        <Text style={s.label}>Last 30 days</Text>
        {!d.log.length && <Text style={s.sub}>Nothing yet.</Text>}
        {d.log.map((e, i) => (
          <View key={i} style={[s.row, { paddingVertical: 6, borderBottomWidth: 1, borderColor: C.line }]}>
            <View style={{ flex: 1 }}>
              <Text style={[s.t, { fontSize: 14 }]} numberOfLines={2}>{e.name} <Text style={s.sub}>{e.unit}</Text></Text>
              <Text style={s.sub}>{e.how} · {when(e.at)}</Text>
            </View>
            <Text style={[s.t, s.num, { fontWeight: '800', color: e.kind === 'in' ? C.red : e.kind === 'good' ? C.blue : C.green }]}>{e.kind === 'out' ? '−' : '+'}{e.qty}{e.kind === 'good' ? ' good' : ''}</Text>
          </View>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}
