import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import * as cloud from '../cloud';
import DateBar from './DateBar';
import { C, s, Btn, Search, Pill, useData } from '../ui';
import { dayText, inr } from '../logic';
import { Chip } from './Retailers';
import ShopPayment from './ShopPayment';

// 1.46.4 (client 19-Dec-2026): "For collection give the new user satish morning route, evening route for collection. Give chance to
// ops and admin to allot the shops". Collection rounds: a morning and an evening list of shops per collector.

const SLOTS: { k: db.CollectSlot; label: string }[] = [{ k: 'am', label: 'Morning' }, { k: 'pm', label: 'Evening' }];

/** The collector's round: shops with what they owe; tap one to record the payment (Retailer screen, payment box open). */
export function Collect({ navigation, route }: any) {
  const uid: number = route?.params?.uid ?? db.myId() ?? 0; // ops / admin open a collector's round from Collection routes
  // 1.46.39 (client 26-Dec-2026: "show all the retailers list … a column to identify how retailer transferred"): opens on every shop
  // 1.46.47: a rider's "every shop" = the shops allotted to it, unless the admin ticked it for all shops (db.collectsAll)
  const [slot, setSlot] = useState<db.CollectSlot | 'all'>(route?.params?.slot ?? 'all');
  const [q, setQ] = useState(''), [way, setWay] = useState('');
  const [d] = useData(() => {
    const day = db.workDay(), cr = db.collectRoute(uid);
    return { day, cr, every: db.isDelivery() && !db.collectsAll(db.myId()) ? 'All my shops' : 'All shops', list: db.collectList(uid, slot, day), riders: db.cashWithRiders(day), mine: uid === db.myId() && !db.isStockUser() ? db.collectedBy(db.editorName(), day) : null };
  }, [slot, uid]);
  const [all, setAll] = useState(false), [payOf, setPayOf] = useState(0); // the shop whose payment the stock point enters
  const ql = q.trim().toLowerCase(), whole = slot === 'all';
  const shown = d.list.shops.filter((x) => (whole || all || x.due >= 1 || x.paid > 0) && (!way || x.how.some((w) => w.label === way)) && (!ql || `${x.name} ${x.area} ${x.route} ${x.phone}`.toLowerCase().includes(ql)))
    .sort((a, b) => b.due - a.due || a.name.localeCompare(b.name)); // client 2-Jan-2027: serial numbers, the biggest due first
  const pickSlot = (k: db.CollectSlot | 'all') => { setSlot(k); setWay(''); };
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        <DateBar />
        <View style={[s.row, { gap: 8, flexWrap: 'wrap' }]}>
          <Chip on={whole} text={d.every} onPress={() => pickSlot('all')} />
          {!db.isStockUser() && (!db.isOps() || d.cr.am.length + d.cr.pm.length > 0) && SLOTS.map((x) => <Chip key={x.k} on={slot === x.k} text={`${x.label} (${d.cr[x.k].length})`} onPress={() => pickSlot(x.k)} />)}
        </View>
        <View style={[s.card, { gap: 4 }]}>
          <Text style={s.label}>{whole ? d.every : `${uid === db.myId() ? 'My collection' : `${d.cr.name || 'Collector'}'s collection`} · ${slot === 'am' ? 'morning' : 'evening'}`}</Text>
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            <View><Text style={s.sub}>To collect</Text><Text style={[s.h1, { fontSize: 24, color: d.list.due ? '#8A5A0B' : C.ink }]}>{inr(d.list.due)}</Text></View>
            <View style={{ alignItems: 'flex-end' }}><Text style={s.sub}>Paid today</Text><Text style={[s.h1, { fontSize: 24, color: C.green }]}>{inr(d.list.paid)}</Text></View>
          </View>
          <Text style={s.sub}>{d.list.shops.length} shop{d.list.shops.length === 1 ? '' : 's'} · {d.list.open} still owe{d.mine != null ? ` · you took ${inr(d.mine)} today (all rounds)` : ''}</Text>
        </View>
        {d.riders.length > 0 && <View style={[s.card, { gap: 4 }]}>
          <Text style={s.h2}>Cash with riders</Text>
          {d.riders.map((r) => <View key={r.name} style={s.row}>
            <View style={{ flex: 1 }}><Text style={s.t}>{r.name}</Text>{r.gave > 0 && <Text style={[s.sub, { color: C.green }]}>Gave you {inr(r.gave)} today</Text>}</View>
            <Text style={[s.t, s.num, { fontWeight: '800', color: r.holds > 0.004 ? '#8A5A0B' : C.green }]}>{r.holds > 0.004 ? inr(r.holds) : '✓'}</Text></View>)}
          <Text style={s.sub}>Still to be handed over, as entered in the app. The rider enters each handover.</Text>
        </View>}
        {d.list.ways.length > 0 && <View style={[s.row, { gap: 8, flexWrap: 'wrap' }]}>
          <Chip on={!way} text="All" onPress={() => setWay('')} />
          {d.list.ways.map((w) => <Chip key={w.label} on={way === w.label} text={`${w.label} ${inr(w.amount)}`} onPress={() => setWay(way === w.label ? '' : w.label)} />)}
        </View>}
        {db.isOps() && <Btn kind="ghost" icon="swap-horizontal-outline" title="Who has the money, what reached the bank" onPress={() => navigation.navigate('MoneyTrail')} />}
        {db.canMarkPays() && <Btn kind="ghost" icon="checkbox-outline" title="How each shop paid (mark cash / UPI)" onPress={() => navigation.navigate('MarkPayments')} />}
        {db.isStockUser() && <Text style={s.t}>Took cash, or got a UPI message? Tap the shop to enter it.</Text>}
        {whole && <Search value={q} onChangeText={setQ} placeholder="Search shop, area, route or phone" />}
        {!d.list.shops.length ? (
          <View style={[s.card, { gap: 6 }]}>
            <Text style={s.t}>No shops in the {slot === 'am' ? 'morning' : 'evening'} round yet.</Text>
            <Text style={s.sub}>{db.isOps() ? 'Allot shops on Collection routes.' : 'Ops or admin allot the shops.'}</Text>
            {db.isOps() && <Btn kind="ghost" icon="map-outline" title="Collection routes" onPress={() => navigation.navigate('CollectRoutes', { uid, slot: whole ? 'am' : slot })} />}
          </View>
        ) : (
          <View style={[s.card, { gap: 0 }]}>
            <View style={[s.row, { gap: 8, paddingBottom: 6 }]}>
              <Text style={[s.label, { width: 30 }]}>No.</Text><Text style={[s.label, { flex: 1 }]}>Shop</Text><Text style={[s.label, { width: 96 }]}>Paid by</Text><Text style={[s.label, { width: 70, textAlign: 'right' }]}>Due</Text>
            </View>
            {!shown.length && <Text style={s.sub}>No shops match.</Text>}
            {shown.map((x, i) => (
              <Pressable key={x.id} onPress={() => db.isStockUser() ? setPayOf(x.id) : navigation.navigate('Retailer', { id: x.id, pay: x.due >= 1 })} accessibilityRole="button"
                style={[s.row, { paddingVertical: 9, borderTopWidth: 1, borderColor: C.line, gap: 8 }]}>
                <Text style={[s.sub, s.num, { width: 30, fontWeight: '700' }]}>{i + 1}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={[s.t, { fontSize: 15 }]} numberOfLines={2}>{x.name}</Text>
                  <Text style={[s.sub, { fontSize: 12 }]} numberOfLines={2}>{[x.area || x.route, x.prev >= 1 ? `old ${inr(x.prev)}` : '', x.today >= 1 ? `today ${inr(x.today)}` : x.todayPaid ? 'today paid ✓' : ''].filter(Boolean).join(' · ')}</Text>
                  {x.paid > 0 && !!x.paidBy && <Text style={[s.sub, { fontSize: 12, color: C.green }]}>Taken by {x.paidBy}</Text>}
                </View>
                <View style={{ width: 96 }}>
                  {x.how.map((w) => <Text key={w.label} style={{ fontSize: 13, fontWeight: '700', color: C.green }}>{w.label}{'\n'}<Text style={s.num}>{inr(w.amount)}</Text></Text>)}
                  {!x.how.length && <Text style={[s.sub, { fontSize: 12 }]}>{x.last ? `Last: ${x.last.label}\n${dayText(x.last.at).slice(0, 5)}` : 'Not yet'}</Text>}
                </View>
                <Text style={[s.num, { width: 70, textAlign: 'right', fontWeight: '800', color: x.due >= 1 ? '#8A5A0B' : C.green }]}>{x.due >= 1 ? inr(x.due) : '✓'}</Text>
              </Pressable>
            ))}
            {!whole && !way && shown.length < d.list.shops.length && <Pressable onPress={() => setAll(true)} hitSlop={6} style={{ paddingTop: 8 }}>
              <Text style={{ color: C.blue, fontWeight: '700' }}>Show all {d.list.shops.length} (incl. {d.list.shops.length - shown.length} with nothing due)</Text>
            </Pressable>}
          </View>
        )}
        {d.list.missing > 0 && <Text style={s.sub}>{d.list.missing} allotted shop{d.list.missing > 1 ? 's were' : ' was'} deleted and {d.list.missing > 1 ? 'are' : 'is'} left out.</Text>}
        {payOf > 0 && <ShopPayment key={payOf} shop={payOf} onClose={() => setPayOf(0)} />}
      </ScrollView>
    </SafeAreaView>
  );
}

/** Ops / admin: allot shops to a collector's morning and evening rounds. */
export function CollectRoutes({ navigation, route }: any) {
  const [people, setPeople] = useState<cloud.Rider[]>(cloud.cachedRiders());
  useEffect(() => { cloud.riders().then(setPeople).catch(() => {}); }, []);
  const [d, reload] = useData(() => ({ rs: db.retailers(), crs: [...db.collectRoutes(), db.collectRoute(db.PHONEPE)] }));
  // the collectors: delivery logins, plus anyone who already has a round (e.g. a login made inactive)
  const who = useMemo(() => {
    const m = new Map(people.map((p) => [p.id, p.name]));
    for (const c of d.crs) if (c.uid > 0 && !m.has(c.uid)) m.set(c.uid, c.name || `User ${c.uid}`);
    // 1.46.5: the PhonePe list (shops that pay by PhonePe themselves) is picked like a collector, last
    return [...[...m].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)), { id: db.PHONEPE, name: 'PhonePe' }];
  }, [people, d.crs]);
  const [uid, setUid] = useState<number>(route?.params?.uid ?? -1);
  const pp = uid === db.PHONEPE;
  const [slot0, setSlot] = useState<db.CollectSlot>(route?.params?.slot ?? 'am');
  const slot: db.CollectSlot = uid === db.PHONEPE ? 'am' : slot0; // the PhonePe list has one list
  const cur = uid >= 0 ? db.collectRoute(uid) : null;
  const [picked, setPicked] = useState<number[] | null>(null); // unsaved changes of this collector + round
  const sel = picked ?? cur?.[slot] ?? [];
  const [q, setQ] = useState('');
  const [onlyMine, setOnlyMine] = useState(false);
  const pick = (id: number) => { setUid(id); setPicked(null); };
  const turn = (k: db.CollectSlot) => { if (picked) return Alert.alert('Save first', 'Save or undo the changes to this round before switching.'); setSlot(k); };
  const set = new Set(sel);
  // shops in other rounds (another collector, or the other round of this one)
  const elsewhere = useMemo(() => {
    const m = new Map<number, string>();
    for (const c of d.crs) for (const k of ['am', 'pm'] as db.CollectSlot[]) {
      if (c.uid === uid && k === slot) continue;
      for (const id of c[k]) m.set(id, c.uid === db.PHONEPE ? 'PhonePe' : `${c.uid === uid ? 'this' : c.name}${c.uid === uid ? ` ${k === 'am' ? 'morning' : 'evening'}` : ` ${k === 'am' ? 'am' : 'pm'}`}`);
    }
    return m;
  }, [d.crs, uid, slot]);
  const ql = q.trim().toLowerCase();
  const list = d.rs.filter((r) => (!onlyMine || set.has(r.id)) && (!ql || r.name.toLowerCase().includes(ql) || (r.area || '').toLowerCase().includes(ql) || (r.route || '').toLowerCase().includes(ql)))
    .sort((a, b) => Number(set.has(b.id)) - Number(set.has(a.id)) || (a.route || '').localeCompare(b.route || '') || (a.route_seq ?? 0) - (b.route_seq ?? 0) || a.name.localeCompare(b.name));
  const due = d.rs.filter((r) => set.has(r.id)).reduce((a, r) => a + Math.max(0, r.due), 0);
  const toggle = (id: number) => setPicked(set.has(id) ? sel.filter((x) => x !== id) : [...sel, id]);
  const save = () => {
    const name = who.find((w) => w.id === uid)?.name ?? '';
    try { db.setCollectRoute(uid, name, slot, sel); setPicked(null); reload(); Alert.alert('Saved', pp ? `PhonePe list: ${sel.length} shop${sel.length === 1 ? '' : 's'}.` : `${name}'s ${slot === 'am' ? 'morning' : 'evening'} round: ${sel.length} shop${sel.length === 1 ? '' : 's'}.`); }
    catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <View style={[s.card, { gap: 8 }]}>
          <Text style={s.label}>Collector</Text>
          <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>
            {who.map((w) => { const c = d.crs.find((x) => x.uid === w.id && (x.am.length || x.pm.length)); return <Chip key={w.id} on={uid === w.id} text={`${w.name}${c ? (w.id === db.PHONEPE ? ` · ${c.am.length}` : ` · ${c.am.length}/${c.pm.length}`) : ''}`} onPress={() => (picked ? Alert.alert('Save first', 'Save or undo the changes before picking another collector.') : pick(w.id))} />; })}
            {!who.length && <Text style={s.sub}>No delivery logins. Add one on Users (admin).</Text>}
          </View>
          {pp && <Text style={s.sub}>Shops that pay by PhonePe themselves: nobody collects. Tick them here; the PhonePe list shows who has stopped paying.</Text>}
          {uid > 0 && <View style={[s.row, { gap: 8 }]}>{SLOTS.map((x) => <Chip key={x.k} on={slot === x.k} text={`${x.label} (${(x.k === slot ? sel : cur?.[x.k] ?? []).length})`} onPress={() => turn(x.k)} />)}</View>}
        </View>
        {uid >= 0 && <>
          <View style={[s.card, { gap: 6 }]}>
            <Text style={s.t}>{sel.length} shop{sel.length === 1 ? '' : 's'} {pp ? 'on the PhonePe list' : `in the ${slot === 'am' ? 'morning' : 'evening'} round`} · owe {inr(Math.round(due))}</Text>
            <Text style={s.sub}>Tap a shop to add it or take it off.{pp ? '' : ' The round goes in the order the shops were added.'}</Text>
            <View style={s.row}>
              <Btn icon="save-outline" title="Save" disabled={!picked} onPress={save} style={{ flex: 1 }} />
              {picked && <Btn kind="ghost" icon="arrow-undo-outline" title="Undo" onPress={() => setPicked(null)} style={{ flex: 1 }} />}
              {!picked && <Btn kind="ghost" icon="eye-outline" title={pp ? 'See the PhonePe list' : 'See the round'} onPress={() => navigation.navigate(pp ? 'PhonePe' : 'Collect', { uid, slot })} style={{ flex: 1 }} />}
            </View>
          </View>
          <Search value={q} onChangeText={setQ} placeholder="Search shop, area or route" />
          <View style={[s.row, { gap: 8 }]}>
            <Chip on={!onlyMine} text={`All shops (${d.rs.length})`} onPress={() => setOnlyMine(false)} />
            <Chip on={onlyMine} text={`${pp ? 'On the list' : 'In this round'} (${sel.length})`} onPress={() => setOnlyMine(true)} />
          </View>
          <View style={[s.card, { gap: 0 }]}>
            {list.slice(0, 300).map((r, i) => {
              const on = set.has(r.id), other = elsewhere.get(r.id);
              return (
                <Pressable key={r.id} onPress={() => toggle(r.id)} accessibilityRole="checkbox" accessibilityState={{ checked: on }}
                  style={[s.row, { paddingVertical: 9, borderTopWidth: i ? 1 : 0, borderColor: C.line, gap: 10 }]}>
                  <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? C.blue : C.sub} />
                  <View style={{ flex: 1 }}>
                    <Text style={[s.t, { fontSize: 15 }]} numberOfLines={1}>{on ? `${sel.indexOf(r.id) + 1}. ` : ''}{r.name}</Text>
                    <Text style={[s.sub, { fontSize: 12 }]} numberOfLines={1}>{[r.route, r.area].filter(Boolean).join(' · ') || 'No route'}</Text>
                  </View>
                  {other && <Pill text={other} tone="butter" />}
                  <Text style={[s.num, { color: r.due >= 1 ? '#8A5A0B' : C.sub }]}>{r.due >= 1 ? inr(r.due) : '—'}</Text>
                </Pressable>
              );
            })}
            {list.length > 300 && <Text style={[s.sub, { paddingTop: 8 }]}>Showing 300 of {list.length}: search to find the rest.</Text>}
            {!list.length && <Text style={s.sub}>No shops match.</Text>}
          </View>
        </>}
      </ScrollView>
    </SafeAreaView>
  );
}

/** 1.46.5: shops that pay by PhonePe themselves: what each owes and when it last paid; one that owes and has not paid for 3 days or
 * more is shown first, in red (client 19-Dec-2026: "Others are in Phone pay route"). */
export function PhonePe({ navigation }: any) {
  const [d] = useData(() => { const day = db.workDay(); return { day, l: db.phonepeList(day) }; });
  const ago = (n: number | null) => (n == null ? 'never paid' : n === 0 ? 'paid today' : n === 1 ? 'last paid yesterday' : `last paid ${n} days ago`);
  const dm = (t: number) => { const x = new Date(t); return `${String(x.getDate()).padStart(2, '0')}-${String(x.getMonth() + 1).padStart(2, '0')}`; };
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        <DateBar />
        <View style={[s.card, { gap: 4 }]}>
          <Text style={s.label}>Shops paying by PhonePe</Text>
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            <View><Text style={s.sub}>They owe</Text><Text style={[s.h1, { fontSize: 24, color: d.l.due ? '#8A5A0B' : C.ink }]}>{inr(d.l.due)}</Text></View>
            <View style={{ alignItems: 'flex-end' }}><Text style={s.sub}>Paid today</Text><Text style={[s.h1, { fontSize: 24, color: C.green }]}>{inr(d.l.paidToday)}</Text></View>
          </View>
          <Text style={s.sub}>{d.l.shops.length} shop{d.l.shops.length === 1 ? '' : 's'}{d.l.late ? '' : ' · all paying'}</Text>
          {d.l.late > 0 && <Text style={[s.t, { color: C.red, fontSize: 14 }]}>{d.l.late} owe {inr(d.l.lateDue)} and have not paid for {db.PHONEPE_LATE} days or more: call them.</Text>}
        </View>
        {!d.l.shops.length ? (
          <View style={[s.card, { gap: 6 }]}>
            <Text style={s.t}>No shops on the PhonePe list yet.</Text>
            {db.isOps() && <Btn kind="ghost" icon="map-outline" title="Tick them in Collection routes" onPress={() => navigation.navigate('CollectRoutes', { uid: db.PHONEPE })} />}
          </View>
        ) : (
          <View style={[s.card, { gap: 0 }]}>
            {d.l.shops.map((x, i) => (
              <Pressable key={x.id} onPress={() => navigation.navigate('Retailer', { id: x.id })} accessibilityRole="button"
                style={[s.row, { paddingVertical: 9, borderTopWidth: i ? 1 : 0, borderColor: C.line, gap: 8 }]}>
                {x.late ? <Ionicons name="alert-circle" size={18} color={C.red} accessibilityLabel="Not paying" /> : <View style={{ width: 18 }} />}
                <View style={{ flex: 1 }}>
                  <Text style={[s.t, { fontSize: 15 }]} numberOfLines={1}>{x.name}</Text>
                  <Text style={[s.sub, { fontSize: 12, color: x.late ? C.red : C.sub }]} numberOfLines={1}>
                    {ago(x.days)}{x.lastPaid ? ` · ${inr(x.lastPaid.amount)} ${x.lastPaid.mode}${x.days ? ` on ${dm(x.lastPaid.at)}` : ''}` : ''}</Text>
                  <Text style={[s.sub, { fontSize: 12 }]} numberOfLines={1}>{[x.route, x.prev >= 1 ? `old ${inr(x.prev)}` : '', x.today >= 1 ? `today ${inr(x.today)}` : x.todayPaid ? 'today paid ✓' : '', x.lastBill ? `last bill ${dm(x.lastBill)}` : ''].filter(Boolean).join(' · ')}</Text>
                </View>
                <Text style={[s.num, { fontWeight: '800', color: x.due >= 1 ? (x.late ? C.red : '#8A5A0B') : C.green }]}>{x.due >= 1 ? inr(x.due) : '✓'}</Text>
                <Ionicons name="chevron-forward" size={16} color={C.sub} />
              </Pressable>
            ))}
          </View>
        )}
        {db.isOps() && d.l.shops.length > 0 && <Btn kind="ghost" icon="create-outline" title="Change the PhonePe list" onPress={() => navigation.navigate('CollectRoutes', { uid: db.PHONEPE })} />}
        {d.l.missing > 0 && <Text style={s.sub}>{d.l.missing} shop{d.l.missing > 1 ? 's were' : ' was'} deleted and left out.</Text>}
      </ScrollView>
    </SafeAreaView>
  );
}
