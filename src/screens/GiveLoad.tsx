import React, { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, Field, Pill, useData } from '../ui';
import { packTag } from '../logic';
import DateBar from './DateBar';

const hm = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const crt = (n: number, per: number) => { if (!(per > 1) || n <= 0) return ''; const c = Math.floor(r3(n / per)), l = r3(n - c * per); return c ? `${c} cr${l ? ` + ${l}` : ''}` : `${l} loose`; };
const box = { width: 56, borderWidth: 1.5, borderRadius: 10, paddingVertical: 6, textAlign: 'center' as const, fontSize: 17, fontWeight: '800' as const, color: C.ink };
type Plan = ReturnType<typeof db.loadPlan>[number];

/**
 * Load to riders. 1.46.0 (client 18-Dec-2026: "make loading of packets manual by typing in Deepika, ops and admin"): the boxes start
 * EMPTY; the ORDER quantity (1.46.1, client: "Load to riders is as per orders, not as per bill": the latest orders, a changed order
 * counted at its order even if its bill was made before) shows beside each product only as a guide. Every ordered product is typed (0 if
 * none), in crates + loose packets, and saved as the load given. Packets over the orders are the extra on the van; packets short of the
 * orders are shown to ops (bills are not changed by the load). A rider loading at the GCMMF godown is typed by ops / admin from what the rider reads out.
 * The rider still checks the load on My deliveries.
 */
export default function GiveLoad({ route }: any) {
  const [d] = useData(() => ({ day: db.workDay(), plan: db.loadPlan(db.workDay()), board: db.riderBoard(db.workDay()), products: db.activeProducts(), ops: db.isOps() }));
  const [open, setOpen] = useState<number | null>(route?.params?.ret ? null : route?.params?.uid ?? null);
  // 1.46.2: packets handed back from a van (rider id being entered) and the packets typed per product
  const [ret, setRet] = useState<number | null>(route?.params?.ret ? route.params.uid : null);
  const [retQ, setRetQ] = useState<Record<string, string>>({});
  const fixBills = (x: Plan) => {
    try { const r = db.fixRiderBills(d.day, x.uid); Alert.alert('Bills corrected', `${r.fixed} shop bill${r.fixed === 1 ? '' : 's'} now as ordered.${r.short.length ? `\nMore than the app's stock: ${r.short.slice(0, 6).join(', ')}` : ''}`); }
    catch (e: any) { Alert.alert('Not done', e.message); }
  };
  const saveRet = (x: Plan, rows: { key: string; name: string }[]) => {
    try {
      const r = db.returnFromVan(d.day, x.uid, x.name, rows.map((l) => ({ key: l.key, qty: Number(retQ[l.key] || 0) })));
      setRet(null); setRetQ({});
      Alert.alert('Return saved', `${r.packets} packets back from ${x.name}'s van to the stock point. ${x.name} checks the new load on the phone.`);
    } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const [cr, setCr] = useState<Record<string, string>>({});
  const [pk, setPk] = useState<Record<string, string>>({});
  const [added, setAdded] = useState<db.GivenLine[]>([]);
  const [find, setFind] = useState('');
  const start = (x: Plan) => {
    // a load typed before opens with what was typed (to correct it); otherwise empty boxes
    const typed = x.given?.typed ? x.given.lines : [];
    const per = (l: db.GivenLine) => (l.per_crate > 1 ? l.per_crate : 0);
    setCr(Object.fromEntries(typed.filter((l) => per(l)).map((l) => [l.key, String(Math.floor(r3(l.qty / per(l))))])));
    setPk(Object.fromEntries(typed.map((l) => [l.key, String(per(l) ? r3(l.qty - Math.floor(r3(l.qty / per(l))) * per(l)) : l.qty)])));
    setAdded(typed.filter((l) => !x.expected.some((e) => e.key === l.key)));
    setOpen(x.uid); setFind('');
  };
  // opened for one rider: a load typed before shows what was typed, so only the new packets are added
  useEffect(() => { const x = !route?.params?.ret && d.plan.find((y) => y.uid === route?.params?.uid); if (x) start(x); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const linesOf = (x: Plan) => [...x.expected, ...added.filter((a) => !x.expected.some((e) => e.key === a.key))];
  const qtyOf = (l: db.GivenLine) => {
    const c = l.per_crate > 1 ? (cr[l.key] ?? '').trim() : '', p = (pk[l.key] ?? '').trim();
    if (c === '' && p === '') return null;
    return r3((Number(c) || 0) * (l.per_crate || 0) + (Number(p) || 0));
  };
  const found = find.trim() && open != null ? d.products.filter((p) => !linesOf(d.plan.find((x) => x.uid === open)!).some((l) => l.key === `p${p.id}`) && `${p.name} ${p.code} ${p.unit}`.toLowerCase().includes(find.trim().toLowerCase())).slice(0, 6) : [];
  const save = (x: Plan) => {
    const ls = linesOf(x), empty = ls.filter((l) => qtyOf(l) == null && x.expected.some((e) => e.key === l.key));
    if (empty.length) return Alert.alert('Type every product', `Type the packets loaded (0 if none) for ${empty.slice(0, 3).map((l) => l.name).join(', ')}${empty.length > 3 ? ` and ${empty.length - 3} more` : ''}.`);
    try {
      const r = db.typeLoad(d.day, x.uid, x.name, ls.map((l) => ({ ...l, qty: qtyOf(l) ?? 0 })));
      setOpen(null);
      Alert.alert('Load saved', [`${x.name}: ${r3(ls.reduce((a, l) => a + (qtyOf(l) ?? 0), 0))} packets loaded.`,
        r.short.length ? `\nLess than the orders (ops is shown this):\n${r.short.map((y) => `${y.name}: ordered ${y.billed}, loaded ${y.loaded} (short ${-y.diff})`).join('\n')}` : '',
        r.extra.length ? `\nExtra on the van to sell:\n${r.extra.map((y) => `${y.name} +${y.diff}`).join('\n')}` : '',
        !r.short.length && !r.extra.length ? 'Everything as ordered ✓' : '', `\n${x.name} checks it on the phone.`].filter(Boolean).join('\n'));
    } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <DateBar />
        <Text style={s.sub}>Count the packets going on each van and type them: full crates and loose packets. The order quantity (latest orders) is shown only as a guide. Type every product (0 if none). The rider then checks it under Physical load given on My deliveries.</Text>
        {!d.plan.length && <Text style={s.sub}>No rider has bills or orders today.</Text>}
        {d.plan.map((x) => {
          const c = x.c, ok = c && !c.changed, mine = !x.direct || d.ops;
          const typed = x.given?.typed, short = typed ? x.expected.map((e) => ({ ...e, d: r3((x.given!.lines.find((l) => l.key === e.key)?.qty ?? 0) - e.qty) })).filter((e) => e.d < 0) : [];
          const isOpen = open === x.uid, b = d.board.find((y) => y.uid === x.uid);
          const over = b?.onVanExtra ?? [], billDiffs = b?.billDiffs ?? [], returned = b?.returned ?? [];
          return (
            <View key={x.uid} style={[s.card, { gap: 6, borderColor: short.length ? C.red : C.line }]}>
              <Pressable disabled={!mine} onPress={() => (isOpen ? setOpen(null) : start(x))} style={s.row} accessibilityRole="button">
                <Ionicons name="bicycle" size={22} color={mine ? C.blue : C.sub} />
                <View style={{ flex: 1 }}>
                  <Text style={[s.t, { fontWeight: '800', fontSize: 16 }]}>{x.name}<Text style={s.sub}>{x.routes.length ? ` · ${x.routes.join(', ')}` : ''}</Text></Text>
                  {x.direct && <Text style={[s.sub, { color: C.blue, fontWeight: '700' }]}>Loads at the GCMMF godown{d.ops ? ': type what the rider reads out' : ': ops types this load'}</Text>}
                  <Text style={[s.sub, { color: typed ? C.green : '#8A5A0B', fontWeight: '700' }]}>
                    {typed ? `Typed by ${x.given!.by || '—'} ${hm(x.given!.at)} · ${x.packets} packets` : `Not typed yet · ${r3(x.expected.reduce((a, l) => a + l.qty, 0))} packets ordered`}
                    {typed ? (!c ? ' · rider not checked' : c.changed ? ' · rider to check again' : c.diffs.length ? ` · rider: ${c.diffs.length} different` : ' · rider ✓') : ''}
                  </Text>
                  {short.length > 0 && <Text style={[s.sub, { color: C.red, fontWeight: '700' }]}>Short of the orders: {short.map((e) => `${e.name} ${-e.d}`).join(', ')}</Text>}
                  {typed && x.extra.length > 0 && <Text style={[s.sub, { color: C.blue }]}>Extra on the van: {x.extra.map((e) => `${e.name} ${e.qty}`).join(', ')}</Text>}
                  {ok && c!.diffs.map((df) => <Text key={df.key} style={[s.sub, { color: '#8A5A0B' }]}>{df.name} {df.unit}: {df.loaded} typed, {df.got} rider counted</Text>)}
                </View>
                {mine && <Text style={{ color: C.blue, fontWeight: '700' }}>{isOpen ? 'Close' : typed ? 'Change' : 'Type ›'}</Text>}
              </Pressable>
              {billDiffs.length > 0 && (
                <View style={{ gap: 2, backgroundColor: C.butterSoft, borderRadius: 10, padding: 8 }}>
                  <Text style={[s.sub, { color: '#8A5A0B', fontWeight: '800' }]}>Bills differ from the orders ({billDiffs.length} shop{billDiffs.length === 1 ? '' : 's'}):</Text>
                  {billDiffs.map((m) => <Text key={m.rid} style={[s.sub, { color: C.ink }]}><Text style={{ fontWeight: '700' }}>{m.name}</Text>: {m.diffs.map((df) => `${df.name} bill ${df.billed}, order ${df.ordered}`).join(' · ')}</Text>)}
                  {d.ops ? <Btn small icon="sync-outline" title="Correct these bills to the orders" onPress={() => fixBills(x)} /> : <Text style={s.sub}>Tell ops to correct these bills before the rider delivers.</Text>}
                </View>
              )}
              {x.given && over.length > 0 && ret !== x.uid && (
                <View style={{ gap: 2, backgroundColor: C.blueSoft, borderRadius: 10, padding: 8 }}>
                  <Text style={[s.sub, { color: C.blue, fontWeight: '800' }]}>On the van more than ordered:</Text>
                  <Text style={[s.sub, { color: C.ink }]}>{over.map((e) => `${e.name} ${e.qty}`).join(' · ')}</Text>
                  <Text style={s.sub}>Extra to sell on the way, or take it back to the shelf.</Text>
                  <Btn small kind="ghost" icon="return-down-back-outline" title="Packets returned from the van ›" onPress={() => { setRet(x.uid); setRetQ({}); setOpen(null); }} />
                </View>
              )}
              {ret === x.uid && x.given && (() => {
                const rows = x.given.lines.map((l) => ({ ...l, over: over.find((e) => e.key === l.key)?.qty ?? 0 })).sort((a, c) => c.over - a.over || a.name.localeCompare(c.name));
                return (
                  <View style={{ gap: 6, borderTopWidth: 1, borderColor: C.line, paddingTop: 8 }}>
                    <Text style={[s.t, { fontWeight: '800' }]}>Packets returned from {x.name}'s van</Text>
                    <Text style={s.sub}>Type only what came back to the shelf. The load comes down; the rider checks it again.</Text>
                    {rows.map((l) => (
                      <View key={l.key} style={[s.row, { gap: 8 }]}>
                        <View style={{ flex: 1 }}>
                          <Text style={[s.t, { fontSize: 14 }]} numberOfLines={2}>{l.name} <Text style={s.sub}>{packTag(l)}</Text></Text>
                          <Text style={[s.sub, { fontSize: 12 }]}>on the van {l.qty}{l.over ? <Text style={{ color: C.blue, fontWeight: '700' }}> · {l.over} more than ordered</Text> : null}</Text>
                        </View>
                        <TextInput value={retQ[l.key] ?? ''} onChangeText={(v) => setRetQ({ ...retQ, [l.key]: v.replace(/[^0-9.]/g, '') })} keyboardType="decimal-pad" placeholder="0"
                          accessibilityLabel={`Packets returned: ${l.name}`} style={[box, { borderColor: retQ[l.key] ? C.blue : C.line }]} />
                      </View>
                    ))}
                    <View style={s.row}>
                      <Btn small kind="ghost" title="Cancel" onPress={() => setRet(null)} style={{ flex: 1 }} />
                      <Btn small kind="primary" icon="checkmark-done" title="Save the return" onPress={() => saveRet(x, rows)} style={{ flex: 2 }} />
                    </View>
                  </View>
                );
              })()}
              {returned.length > 0 && <Text style={[s.sub, { color: C.blue }]}>Returned from the van: {returned.map((r) => `${r.name} ${r.qty} (${r.by || '—'} ${hm(r.at)})`).join(' · ')}</Text>}
              {isOpen && (
                <View style={{ gap: 6, borderTopWidth: 1, borderColor: C.line, paddingTop: 8 }}>
                  <View style={[s.row, { gap: 6 }]}>
                    <Text style={[s.label, { flex: 1 }]}>Product · order</Text>
                    <Text style={[s.label, { width: 56, textAlign: 'center' }]}>Crates</Text>
                    <Text style={[s.label, { width: 56, textAlign: 'center' }]}>Packets</Text>
                  </View>
                  {linesOf(x).map((l) => {
                    const exp = x.expected.find((e) => e.key === l.key)?.qty ?? 0, n = qtyOf(l), per = l.per_crate > 1;
                    const tone = n == null ? C.line : n < exp ? C.red : n > exp ? C.blue : C.green;
                    return (
                      <View key={l.key} style={[s.row, { gap: 6 }]}>
                        <View style={{ flex: 1 }}>
                          <Text style={[s.t, { fontSize: 14 }]} numberOfLines={2}>{l.name} <Text style={s.sub}>{packTag(l)}</Text></Text>
                          <Text style={[s.sub, { fontSize: 12 }]}>{exp ? `order ${exp}${crt(exp, l.per_crate) ? ` (${crt(exp, l.per_crate)})` : ''}` : 'extra'}
                            {n != null && n !== exp ? <Text style={{ color: tone, fontWeight: '700' }}>{` · ${n} = ${n < exp ? `short ${r3(exp - n)}` : `+${r3(n - exp)}`}`}</Text> : n != null ? <Text style={{ color: C.green, fontWeight: '700' }}> · {n} ✓</Text> : null}</Text>
                        </View>
                        {per ? <TextInput value={cr[l.key] ?? ''} onChangeText={(v) => setCr({ ...cr, [l.key]: v.replace(/[^0-9]/g, '') })} keyboardType="number-pad" selectTextOnFocus
                          accessibilityLabel={`Crates loaded: ${l.name}`} style={[box, { borderColor: tone }]} /> : <View style={{ width: 56 }} />}
                        <TextInput value={pk[l.key] ?? ''} onChangeText={(v) => setPk({ ...pk, [l.key]: v.replace(/[^0-9.]/g, '') })} keyboardType="decimal-pad" selectTextOnFocus
                          accessibilityLabel={`Packets loaded: ${l.name}`} style={[box, { borderColor: tone }]} />
                      </View>
                    );
                  })}
                  <Field label="Add a product (extra on the van)" value={find} onChangeText={setFind} placeholder="Type to search, e.g. gold 500" />
                  {found.map((p) => (
                    <Pressable key={p.id} onPress={() => { setAdded([...added, { key: `p${p.id}`, product_id: p.id, name: p.name, unit: p.unit, per_crate: p.per_crate, qty: 0 }]); setFind(''); }}
                      style={{ paddingVertical: 8, borderTopWidth: 1, borderColor: C.line }} accessibilityRole="button">
                      <Text style={s.t}>{p.name} <Text style={s.sub}>{packTag(p)}</Text></Text>
                    </Pressable>
                  ))}
                  {(() => { const ls = linesOf(x), left = ls.filter((l) => qtyOf(l) == null && x.expected.some((e) => e.key === l.key)).length;
                    return <>
                      {left > 0 && <Pill tone="butter" text={`${left} product${left === 1 ? '' : 's'} not typed yet`} />}
                      <Btn icon="checkmark-done" kind="primary" title={`Save ${x.name}'s load (${r3(ls.reduce((a, l) => a + (qtyOf(l) ?? 0), 0))} packets)`} onPress={() => save(x)} />
                    </>; })()}
                </View>
              )}
            </View>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}
