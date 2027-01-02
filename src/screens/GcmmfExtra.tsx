import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { ask, Btn, C, Empty, s, useData } from '../ui';
import { packTag } from '../logic';
import DateBar from './DateBar';

const box = { width: 64, minHeight: 44, textAlign: 'center' as const, fontSize: 18, fontWeight: '800' as const, color: C.ink, backgroundColor: '#fff', borderWidth: 1.5, borderRadius: 10, borderColor: C.butter };
const packs = (x: number, per: number) => { const n = Math.abs(x), c = per > 1 ? Math.floor(n / per) : 0, l = Math.round((n - c * per) * 1000) / 1000; return [c ? `${c} crate${c === 1 ? '' : 's'}` : '', l ? `${l} packet${l === 1 ? '' : 's'}` : ''].filter(Boolean).join(' + '); };

/** Extra or short crates against the GCMMF bill, typed right after the scan (client 2-Jan-2027): stock changes at once, see db.saveGcmmfExtra. */
export default function GcmmfExtra({ navigation }: any) {
  const [d] = useData(() => { const day = db.workDay(); return { day, list: db.gcmmfExtraList(day), counted: new Set(db.shelfCountsOn(day, true).map((c) => c.product_id)) }; });
  const [e, setE] = useState<Record<number, { way: 1 | -1; c: string; p: string }>>({});
  const at = (r: (typeof d.list)[number]) => {
    if (e[r.id]) return e[r.id];
    if (!r.x) return null;
    const n = Math.abs(r.x), c = r.per_crate > 1 ? Math.floor(n / r.per_crate) : 0;
    return { way: (r.x > 0 ? 1 : -1) as 1 | -1, c: c ? String(c) : '', p: String(Math.round((n - c * r.per_crate) * 1000) / 1000 || '') };
  };
  const val = (r: (typeof d.list)[number]) => { const v = at(r); return v ? v.way * ((Number(v.c) || 0) * (r.per_crate > 1 ? r.per_crate : 0) + (Number(v.p) || 0)) : 0; };
  const changed = d.list.filter((r) => e[r.id] && val(r) !== (r.x ?? 0)), none = !d.list.some((r) => r.x != null);
  const save = async () => {
    const on = d.list.filter((r) => val(r)), late = changed.filter((r) => d.counted.has(r.id));
    const text = on.length ? on.map((r) => `${r.name}: ${packs(val(r), r.per_crate)} ${val(r) > 0 ? 'extra' : 'short'} (${Math.abs(val(r))} packets)`).join('\n') : 'Everything came as billed.';
    if (!(await ask('Save extra and short crates?', text + (late.length ? `\n\n${db.returnStock()} is already counted for ${late.map((r) => r.name).join(', ')}: that stock stays as counted.` : ''), 'Save'))) return;
    // the first save marks every product of the bill as looked at, so the return stock does not ask again
    try { db.saveGcmmfExtra(d.day, (none ? d.list : changed).map((r) => ({ id: r.id, x: val(r) }))); navigation.goBack(); } catch (x: any) { Alert.alert('Not saved', x.message); }
  };
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <DateBar />
        {!d.list.length ? <Empty icon="document-text-outline" title="No GCMMF bill in stock this day" hint="Scan the bill first. Its products show here." /> : <>
          <Text style={s.t}>Tap Extra or Short only where GCMMF sent a different number than the bill.</Text>
          {d.list.map((r) => {
            const v = at(r), x = val(r), put = (o: Partial<{ way: 1 | -1; c: string; p: string }>) => setE((m) => ({ ...m, [r.id]: { ...(v ?? { way: 1, c: '', p: '' }), ...o } }));
            return (
              <View key={r.id} style={[s.card, { gap: 8, borderColor: x < 0 ? C.red : x > 0 ? C.green : C.line }]}>
                <View style={s.row}>
                  <View style={{ flex: 1 }}><Text style={[s.t, { fontWeight: '700' }]}>{r.name} <Text style={s.sub}>{packTag(r)}</Text></Text>
                    <Text style={s.sub}>Bill {packs(r.bill, r.per_crate) || '0'}{r.per_crate > 1 && r.bill ? ` = ${r.bill} packets` : ''}{x ? ` · came ${Math.round((r.bill + x) * 1000) / 1000}` : ''}</Text></View>
                  {([[1, 'Extra', C.green], [-1, 'Short', C.red]] as const).map(([w, t, col]) => { const on = v?.way === w; return (
                    <Pressable key={t} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${t}: ${r.name}`} onPress={() => (on ? setE((m) => ({ ...m, [r.id]: { way: w, c: '', p: '' } })) : put({ way: w }))}
                      style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: 99, borderWidth: 1.5, borderColor: on ? col : C.line, backgroundColor: on ? col : '#fff' }}><Text style={{ fontWeight: '800', color: on ? '#fff' : C.ink }}>{t}</Text></Pressable>); })}
                </View>
                {v && <View style={[s.row, { justifyContent: 'flex-end', gap: 6 }]}>
                  {(r.per_crate > 1 ? (['c', 'p'] as const) : (['p'] as const)).map((f) => <React.Fragment key={f}>
                    <TextInput value={v[f]} onChangeText={(t) => put({ [f]: t.replace(/[^0-9]/g, '') })} keyboardType="number-pad" selectTextOnFocus placeholder="0" placeholderTextColor={C.sub} accessibilityLabel={`${f === 'c' ? 'Crates' : 'Packets'}: ${r.name}`} style={box} />
                    <Text style={s.sub}>{f === 'c' ? 'crates' : 'packets'}</Text></React.Fragment>)}
                </View>}
              </View>);
          })}
          <Btn icon="checkmark" title={none && !changed.length ? 'Everything came as billed' : 'Save'} disabled={!none && !changed.length} onPress={save} />
        </>}
      </ScrollView>
    </SafeAreaView>
  );
}
