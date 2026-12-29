import React, { useState } from 'react';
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
type Row = ReturnType<typeof db.riderBoard>[number];

/**
 * 1.43.9 (client 11-Dec-2026: "after receiving stock ops is getting confused giving orders to riders; the order keeps changing till the
 * riders leave; make it simple"). One card per rider. Till the rider leaves the list is the live orders of its routes (change orders
 * freely, no bills yet). One button when the rider leaves: bills made to the orders + load saved. Changed after that: only the
 * difference shows, with one button to give it.
 */
export default function LoadRiders({ navigation }: any) {
  const [d] = useData(() => ({ day: db.workDay(), list: db.riderBoard(db.workDay()), products: db.activeProducts(), today: db.isWorkToday() }));
  const [open, setOpen] = useState<number | null>(null);
  const [extra, setExtra] = useState<Record<number, db.GivenLine[]>>({});
  const [find, setFind] = useState('');
  const exOf = (x: Row) => extra[x.uid] ?? x.extra;
  const setEx = (x: Row, ls: db.GivenLine[]) => setExtra({ ...extra, [x.uid]: ls });
  const go = (x: Row) => {
    const ex = exOf(x).map((l) => ({ ...l, qty: Number(l.qty) || 0 }));
    const plus = x.changes.filter((c) => c.diff > 0);
    const msg = !x.left
      ? [`${x.packets} packets from the orders${ex.some((e) => e.qty > 0) ? ` + ${r3(ex.reduce((a, e) => a + e.qty, 0))} extra` : ''}.`, x.toBill || x.toFix ? `Bills: ${x.toBill ? `${x.toBill} made` : ''}${x.toBill && x.toFix ? ', ' : ''}${x.toFix ? `${x.toFix} corrected to the order` : ''}, all on ${x.name}.` : 'Bills already match the orders.', `Then type the packets loaded${x.direct ? ` (what ${x.name} reads out at the GCMMF godown)` : ' (or the stock point types them)'}; ${x.name} checks it on the phone.`]
      : [plus.length ? `Sent to the van: ${plus.map((c) => `${c.name} +${c.diff}`).join(', ')}` : 'Extra changed.', 'The rider confirms it on the phone.'];
    Alert.alert(x.left ? `More for ${x.name}` : `${x.name} is leaving`, msg.filter(Boolean).join('\n'), [{ text: 'Not now', style: 'cancel' }, { text: x.left ? 'Sent' : 'Make bills and give load', onPress: () => {
      try {
        const r = db.riderLeaving(d.day, x.uid, x.name, ex);
        setOpen(null); setExtra({ ...extra, [x.uid]: undefined as any });
        const typedAlready = !!db.loadGiven(d.day, x.uid)?.typed;
        Alert.alert('Bills made', [`${x.name}: ${r.packets} packets.`, r.made ? `${r.made} bill${r.made === 1 ? '' : 's'} made.` : '', r.fixed ? `${r.fixed} bill${r.fixed === 1 ? '' : 's'} corrected to the order.` : '',
          r.overCredit.length ? `\nNot billed, over the credit limit (admin can bill): ${r.overCredit.join(', ')}` : '',
          r.short.length ? `\nMore than the app's stock (check the GCMMF bill / shelf count): ${r.short.slice(0, 8).join(', ')}` : ''].filter(Boolean).join('\n'),
          typedAlready ? undefined : [{ text: 'Later' }, { text: 'Type the load now', onPress: () => navigation.navigate('GiveLoad', { uid: x.uid }) }]);
      } catch (e: any) { Alert.alert('Not done', e.message); }
    } }]);
  };
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <DateBar />
        <View style={[s.card, { gap: 4, backgroundColor: '#EEF4FB' }]}>
          <Text style={[s.t, { fontWeight: '800' }]}>How it works</Text>
          <Text style={s.sub}>1. Change orders any time till a rider leaves. Each rider's list below follows the orders by itself.</Text>
          <Text style={s.sub}>2. When a rider leaves, tap their button once: the bills are made. Then the packets loaded are typed (the stock point, or ops for a rider loading at the GCMMF godown: tap the button before they load).</Text>
          <Text style={s.sub}>3. Orders changed after the rider left go straight to the rider's bills on the phone. Less ordered = extra on the van (sell to another shop or bring back). Only when the van is short does the card turn red: send it, then tap the button.</Text>
        </View>
        {!d.today && <Text style={[s.sub, { color: '#8A5A0B' }]}>This is not today: riders are loaded on the delivery day itself.</Text>}
        {!d.list.length && <Text style={s.sub}>No rider has a route yet. Set who takes which route at Load the vans (more options) below.</Text>}
        {d.list.map((x) => {
          const isOpen = open === x.uid, changed = x.left && x.changes.length > 0, ex = exOf(x);
          const typed = !!x.given?.typed;
          const tone = !x.left ? 'blue' : changed ? 'red' : !typed ? 'butter' : x.confirmed === 'ok' ? 'green' : 'butter';
          const status = !x.left ? (x.direct ? 'At GCMMF godown' : 'Packing') : changed ? (typed ? 'Loaded short' : 'Van short') : !typed ? 'Bills made · load not typed' : x.confirmed === 'ok' ? (x.direct ? 'Left · godown count matches' : 'Left · rider confirmed')
            : x.confirmed === 'diff' ? `Left · ${x.direct ? 'godown' : 'rider'}: ${x.diffs.length} different` : x.direct ? 'Left · to count at godown' : 'Left · rider to confirm';
          const found = isOpen && find.trim() ? d.products.filter((p) => !ex.some((e) => e.key === `p${p.id}`) && `${p.name} ${p.code} ${p.unit}`.toLowerCase().includes(find.trim().toLowerCase())).slice(0, 6) : [];
          return (
            <View key={x.uid} style={[s.card, { gap: 6, borderColor: changed ? C.red : C.line, borderWidth: changed ? 2 : 1 }]}>
              <Pressable onPress={() => { setOpen(isOpen ? null : x.uid); setFind(''); }} style={s.row} accessibilityRole="button">
                <Ionicons name="bicycle" size={24} color={changed ? C.red : C.blue} />
                <View style={{ flex: 1 }}>
                  <Text style={[s.t, { fontWeight: '800', fontSize: 17 }]}>{x.name}</Text>
                  {x.direct && <Text style={[s.sub, { color: C.blue, fontWeight: '700' }]}>Loads at the GCMMF godown</Text>}
                  <Text style={s.sub}>{x.routes.join(', ') || 'no route'} · {x.packets} pkts{x.extraPackets ? ` + ${x.extraPackets} extra` : ''}{x.left && x.given ? ` · left ${hm(x.given.first)}` : ''}</Text>
                </View>
                <Pill tone={tone} text={status} />
              </Pressable>
              {changed && (
                <View style={{ gap: 2, backgroundColor: '#FDECEC', borderRadius: 10, padding: 8 }}>
                  <Text style={[s.sub, { color: C.red, fontWeight: '700' }]}>{typed ? `The load typed${x.given?.by ? ` by ${x.given.by}` : ''} is less than the orders:` : 'Orders now need more than the van has:'}</Text>
                  {x.changes.map((c) => <Text key={c.key} style={[s.t, { fontSize: 14, fontWeight: '700' }]}>Short {c.diff} · {c.name} <Text style={s.sub}>{packTag(c)}{crt(c.diff, c.per_crate) ? ` · ${crt(c.diff, c.per_crate)}` : ''}</Text></Text>)}
                  <Text style={s.sub}>The bills are not changed. Send the packets (then tap the button), or make a shop's order smaller.</Text>
                </View>
              )}
              {x.billDiffs.length > 0 && (
                <View style={{ gap: 2, backgroundColor: C.butterSoft, borderRadius: 10, padding: 8 }}>
                  <Text style={[s.sub, { color: '#8A5A0B', fontWeight: '800' }]}>Bills differ from the orders:</Text>
                  {x.billDiffs.map((m) => <Text key={m.rid} style={[s.sub, { color: C.ink }]}><Text style={{ fontWeight: '700' }}>{m.name}</Text>: {m.diffs.map((df) => `${df.name} bill ${df.billed}, order ${df.ordered}`).join(' · ')}</Text>)}
                  <Btn small icon="sync-outline" title="Correct these bills to the orders" onPress={() => { try { const r = db.fixRiderBills(d.day, x.uid); Alert.alert('Bills corrected', `${r.fixed} shop bill${r.fixed === 1 ? '' : 's'} now as ordered.`); } catch (e: any) { Alert.alert('Not done', e.message); } }} />
                </View>
              )}
              {x.left && x.onVanExtra.length > 0 && (
                <View style={[s.row, { gap: 6 }]}>
                  <Text style={[s.sub, { color: C.blue, flex: 1 }]}>More on the van than ordered: {x.onVanExtra.map((e) => `${e.name} ${e.qty}`).join(', ')}</Text>
                  <Btn small kind="ghost" icon="return-down-back-outline" title="Returned ›" onPress={() => navigation.navigate('GiveLoad', { uid: x.uid, ret: true })} />
                </View>
              )}
              {x.returned.length > 0 && <Text style={[s.sub, { color: C.blue }]}>Returned from the van: {x.returned.map((r) => `${r.name} ${r.qty}`).join(', ')}</Text>}
              {x.left && !changed && x.confirmed === 'diff' && x.diffs.map((df) => <Text key={df.key} style={[s.sub, { color: '#8A5A0B' }]}>{df.name}: {df.loaded} {x.direct ? 'typed' : 'given'}, {df.got} {x.direct ? `loaded by GCMMF (${df.got > df.loaded ? 'extra' : 'short'} ${r3(Math.abs(df.got - df.loaded))})` : 'received'}</Text>)}
              {x.left && !changed && x.direct && x.confirmed === 'diff' && <Text style={s.sub}>Short at the godown: ask GCMMF or make the shop's order smaller. Extra: sell it on the way or it comes back to the stock point.</Text>}
              {isOpen && (
                <View style={{ gap: 4, borderTopWidth: 1, borderColor: C.line, paddingTop: 8 }}>
                  <Text style={s.label}>{x.left ? 'Their bills now' : 'To load (live from the orders)'}</Text>
                  {!x.lines.length && <Text style={s.sub}>No orders on {x.routes.join(', ') || 'their routes'}.</Text>}
                  {x.lines.map((l) => (
                    <View key={l.key} style={[s.row, { paddingVertical: 2 }]}>
                      <Text style={[s.t, { flex: 1, fontSize: 14 }]} numberOfLines={2}>{l.name} <Text style={s.sub}>{packTag(l)}</Text></Text>
                      <Text style={[s.t, s.num, { fontWeight: '700' }]}>{l.qty}{crt(l.qty, l.per_crate) ? <Text style={s.sub}>  {crt(l.qty, l.per_crate)}</Text> : null}</Text>
                    </View>
                  ))}
                  <Text style={[s.label, { marginTop: 6 }]}>Extra to sell on the way (no bill)</Text>
                  {ex.map((e, i) => (
                    <View key={e.key} style={[s.row, { gap: 8 }]}>
                      <Text style={[s.t, { flex: 1, fontSize: 14 }]} numberOfLines={2}>{e.name} <Text style={s.sub}>{packTag(e)}</Text></Text>
                      <TextInput value={String(e.qty ?? '')} onChangeText={(v) => setEx(x, ex.map((y, j) => (j === i ? { ...y, qty: v.replace(/[^0-9.]/g, '') as any } : y)))} keyboardType="decimal-pad"
                        style={{ width: 80, borderWidth: 1, borderColor: C.line, borderRadius: 10, padding: 8, textAlign: 'right', fontSize: 16, color: C.ink }} />
                    </View>
                  ))}
                  <Btn small kind="ghost" icon={x.direct ? 'checkbox-outline' : 'square-outline'} title={x.direct ? 'Loads at the GCMMF godown (tap to change)' : 'Loads at the GCMMF godown? Tap if yes'}
                    onPress={() => { try { db.setDirectRider(x.uid, !x.direct); } catch (e: any) { Alert.alert('Not changed', e.message); } }} />
                  {x.direct && <Text style={s.sub}>The stock point does not give {x.name} a load; {x.name} counts what GCMMF loaded on the phone, and {db.returnStock()} leaves these packets out of the shelf.</Text>}
                  <Field label="Add extra" value={find} onChangeText={setFind} placeholder="Type to search, e.g. gold 500" />
                  {found.map((p) => (
                    <Pressable key={p.id} onPress={() => { setEx(x, [...ex, { key: `p${p.id}`, product_id: p.id, name: p.name, unit: p.unit, per_crate: p.per_crate, qty: 0 }]); setFind(''); }}
                      style={{ paddingVertical: 8, borderTopWidth: 1, borderColor: C.line }} accessibilityRole="button">
                      <Text style={s.t}>{p.name} <Text style={s.sub}>{packTag(p)}</Text></Text>
                    </Pressable>
                  ))}
                </View>
              )}
              {!x.left && <Btn icon="exit-outline" kind="primary" title={`${x.name} is leaving: make bills & give load`} onPress={() => go(x)} disabled={!x.lines.length && !ex.some((e) => Number(e.qty) > 0)} />}
              {x.left && <Btn icon="create-outline" kind={typed ? 'ghost' : 'primary'} title={typed ? `Load typed by ${x.given?.by || '—'} ${hm(x.given!.at)} · change ›` : `Type ${x.name}'s load ›`} onPress={() => navigation.navigate('GiveLoad', { uid: x.uid })} />}
              {changed && <Btn icon="arrow-up-circle" kind="danger" title={`Sent the shortfall to ${x.name}`} onPress={() => go(x)} />}
              {x.left && !changed && isOpen && extra[x.uid] && <Btn icon="checkmark-done" kind="ghost" title="Save the extra" onPress={() => go(x)} />}
            </View>
          );
        })}
        <Btn small kind="ghost" icon="settings-outline" title="Load the vans (who takes which route, more options) ›" onPress={() => navigation.navigate('Dispatch')} />
      </ScrollView>
    </SafeAreaView>
  );
}
