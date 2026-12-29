import React, { useMemo, useState } from 'react';
import { FlatList, Text, View, Pressable, ScrollView, Alert, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, useData, Btn, Search, Empty, Pill, Sheet, Field } from '../ui';
import { inr, normalizePhone, WEEKDAYS, EVERY_DAY } from '../logic';

export default function Retailers({ navigation }: any) {
  // 1.43.6 (client 10-Dec-2026: "retailers should not be added with retail customers (counter sale)"): shops and counter customers apart
  const [who, setWho] = useState<'shops' | 'counter'>('shops');
  const [{ all, split }] = useData(() => ({ all: ((mine) => db.retailers().filter((r) => !mine || mine.has(r.id)))(db.riderShops(db.workDay())), split: db.isDelivery() ? new Map<number, { prev: number; today: number; billed: number }>() : db.dueSplitMap(db.workDay()) }));
  const rs = useMemo(() => all.filter((r) => db.isRetailCustomer(r) === (who === 'counter')), [all, who]);
  const nCounter = all.filter(db.isRetailCustomer).length;
  const [q, setQ] = useState('');
  const [area, setArea] = useState('');
  const [dueOnly, setDueOnly] = useState(false);
  const [noLoc, setNoLoc] = useState(false); // shops whose location is not saved yet (ops goes round and saves them)
  const [edit, setEdit] = useState<Partial<db.Retailer> | null>(null);

  const areas = useMemo(() => [...new Set(rs.map((r) => r.area).filter(Boolean))].sort(), [rs]);
  const ql = q.trim().toLowerCase();
  const list = useMemo(() => rs
    .filter((r) => (!area || r.area === area) && (!dueOnly || r.due > 0) && (!noLoc || r.lat == null) && (!ql || r.name.toLowerCase().includes(ql) || r.phone.includes(ql) || r.area.toLowerCase().includes(ql)))
    .sort((a, b) => (dueOnly ? b.due - a.due : a.name.localeCompare(b.name))), [rs, area, dueOnly, noLoc, ql]);
  const missing = rs.filter((r) => r.lat == null).length;
  const sum = list.reduce((a, r) => a + Math.max(0, r.due), 0);

  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      <View style={[s.pad, { paddingBottom: 6 }]}>
        <View style={[s.row, { justifyContent: 'space-between' }]}>
          <Text style={s.h1}>{who === 'counter' ? 'Staff' : 'Retailers'}</Text>
          {db.isOps() && who === 'shops' && <Btn small kind="ghost" icon="person-add-outline" title="Add" onPress={() => setEdit({})} />}
        </View>
        {nCounter > 0 && !db.isDelivery() && <View style={[s.row, { gap: 8 }]}>
          {(['shops', 'counter'] as const).map((w) => (
            <Pressable key={w} onPress={() => { setWho(w); setArea(''); setNoLoc(false); }} accessibilityRole="tab" accessibilityState={{ selected: who === w }}
              style={{ flex: 1, paddingVertical: 8, borderRadius: 10, alignItems: 'center', backgroundColor: who === w ? C.blue : C.card, borderWidth: 1, borderColor: who === w ? C.blue : C.line }}>
              <Text style={{ fontWeight: '700', color: who === w ? '#fff' : C.ink }}>{w === 'shops' ? `Shops (${all.length - nCounter})` : `Staff (${nCounter})`}</Text>
            </Pressable>
          ))}
        </View>}
        <Search value={q} onChangeText={setQ} placeholder={who === 'counter' ? 'Search staff' : 'Search shop, phone or area'} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
          {!db.isDelivery() && <Chip on={dueOnly} text="Has dues" onPress={() => setDueOnly(!dueOnly)} />}
          {missing > 0 && who === 'shops' && <Chip on={noLoc} text={`No location (${missing})`} onPress={() => setNoLoc(!noLoc)} />}
          {who === 'shops' && <Chip on={!area} text="All areas" onPress={() => setArea('')} />}
          {who === 'shops' && areas.map((a) => <Chip key={a} on={area === a} text={a} onPress={() => setArea(area === a ? '' : a)} />)}
        </ScrollView>
        <Text style={s.sub}>{list.length} shown{db.isDelivery() ? '' : ` · ${inr(sum)} due`}{who === 'counter' ? ' · staff, and the old walk-in counter (no new sales to it)' : ''}</Text>
      </View>
      <FlatList data={list} keyExtractor={(r) => String(r.id)} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 24, gap: 8 }}
        ListEmptyComponent={<Empty icon="people-outline" title={rs.length ? 'No match' : 'No retailers yet'} hint={rs.length ? 'Try another search.' : 'Import your list from Excel, or add shops one by one.'}>
          {!rs.length && db.isOps() && <Btn icon="document-outline" title="Import from Excel" onPress={() => navigation.navigate('Import', { kind: 'retailers' })} />}
        </Empty>}
        renderItem={({ item: r }) => (
          <Pressable onPress={() => navigation.navigate('Retailer', { id: r.id })} style={[s.card, s.row]}>
            <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: C.butterSoft, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontWeight: '800', color: '#8A5A0B', fontSize: 16 }}>{r.name.trim()[0]?.toUpperCase()}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.t} numberOfLines={1}>{r.name}{r.lat == null ? '' : '  📍'}</Text>
              <Text style={s.sub} numberOfLines={1}>{[r.area, r.phone ? '+' + r.phone : 'no phone'].filter(Boolean).join(' · ')}</Text>
            </View>
            <View style={{ alignItems: 'flex-end', gap: 4 }}>
              {db.isDelivery() ? null : r.due > 0 ? <Pill tone="red" text={inr(r.due)} /> : r.due < 0 ? <Pill tone="green" text={'Adv ' + inr(-r.due)} /> : <Pill tone="green" text="Clear" />}
              {/* 1.43.1 (client 9-Dec-2026): old dues and today's due at a glance, and Pay straight from the list */}
              {!db.isDelivery() && split.get(r.id) && <Text style={[s.sub, s.num, { fontSize: 11 }]}>Old {inr(split.get(r.id)!.prev)} · Today {split.get(r.id)!.today < 1 && split.get(r.id)!.billed > 0 ? 'paid ✓' : inr(split.get(r.id)!.today)}</Text>}
              {r.due > 0 && <Pressable onPress={() => navigation.navigate('Retailer', { id: r.id, pay: true })} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Pay: ${r.name}`}
                style={{ paddingHorizontal: 12, paddingVertical: 4, borderRadius: 99, backgroundColor: C.butter }}><Text style={{ fontWeight: '800', fontSize: 12, color: C.ink }}>Pay</Text></Pressable>}
            </View>
          </Pressable>
        )} />
      <RetailerForm value={edit} onClose={() => setEdit(null)} />
    </SafeAreaView>
  );
}

export function Chip({ on, text, onPress }: { on: boolean; text: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={{ paddingHorizontal: 13, paddingVertical: 7, borderRadius: 99, backgroundColor: on ? C.blue : C.card, borderWidth: 1, borderColor: on ? C.blue : C.line }}>
      <Text style={{ color: on ? '#fff' : C.ink, fontWeight: '600', fontSize: 13 }}>{text}</Text>
    </Pressable>
  );
}

export function RetailerForm({ value, onClose, onDeleted }: { value: Partial<db.Retailer> | null; onClose: () => void; onDeleted?: () => void }) {
  const [admin] = useData(() => db.isAdmin());
  const [rts] = useData(() => ({ list: db.routes().map((r) => ({ r, who: db.routeRider(r) })).sort((a, b) => Number(!a.who) - Number(!b.who)) }));
  const [newRoute, setNewRoute] = useState(false);
  const tall = useWindowDimensions().height; // the form scrolls, Save stays in view
  const [f, setF] = useState<Record<string, string>>({});
  const [key, setKey] = useState<unknown>(null);
  const [days, setDays] = useState(EVERY_DAY);
  if (value !== key) { // reset the form whenever a different retailer is opened
    setKey(value);
    setF({ name: value?.name ?? '', phone: value?.phone ? value.phone.replace(/^91/, '') : '', area: value?.area ?? '', code: value?.code ?? '', opening_due: value?.opening_due ? String(value.opening_due) : '', credit_limit: value?.credit_limit ? String(value.credit_limit) : '', route: value?.route ?? '', seq: value?.route_seq ? String(value.route_seq) : '', gstin: value?.gstin ?? '' });
    setDays(value?.route_days ?? EVERY_DAY); setNewRoute(false);
  }
  // moved to another route: last stop there; back to its own route: its own number
  const toRoute = (r: string) => { setNewRoute(false); setF({ ...f, route: r, seq: r === (value?.route ?? '') ? (value?.route_seq ? String(value.route_seq) : '') : r ? String(db.nextStop(r)) : '' }); };
  const save = () => {
    const phone = f.phone.trim() ? normalizePhone(f.phone) : '';
    if (!f.name.trim()) return Alert.alert('Shop name is required');
    if (f.phone.trim() && !phone) return Alert.alert('Check the mobile number', 'Enter a 10-digit Indian mobile number.');
    const due = Number(f.opening_due || 0);
    const limit = Number(f.credit_limit || 0);
    if (!Number.isFinite(due)) return Alert.alert('Opening due must be a number');
    if (!(limit >= 0)) return Alert.alert('Credit limit must be 0 (no limit) or more');
    try {
      db.saveRetailer({ id: value?.id, name: f.name.trim(), phone, area: f.area.trim(), code: f.code.trim(), opening_due: due, credit_limit: limit,
        route: f.route.trim(), route_days: days, route_seq: Math.max(0, Math.round(Number(f.seq) || 0)), gstin: (f.gstin ?? '').trim().toUpperCase() });
      const open = value?.id && f.route.trim() !== (value.route ?? '') ? db.billsWithOtherRider(value.id, db.sameRoute(f.route)) : 0;
      onClose();
      if (open) Alert.alert('Route changed', `${open} bill${open > 1 ? 's' : ''} of today ${open > 1 ? 'are' : 'is'} still with the earlier rider. To move ${open > 1 ? 'them' : 'it'}: Load the vans, "Give open bills to their route's rider".`);
    } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const remove = () => {
    const why = db.retailerDeleteBlock(value!.id!);
    if (why) return Alert.alert(`Can't delete ${value!.name}`, why);
    Alert.alert(`Delete "${value!.name}"?`, 'This shop has no orders, payments or dues. This cannot be undone.', [
      { text: 'Keep', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => { db.deleteRetailer(value!.id!); onClose(); onDeleted?.(); } },
    ]);
  };
  return (
    <Sheet visible={!!value} onClose={onClose} title={value?.id ? 'Edit retailer' : 'New retailer'}>
      <ScrollView style={{ maxHeight: Math.round(tall * 0.62) }} contentContainerStyle={{ gap: 12 }} keyboardShouldPersistTaps="handled">
      <Field label="Shop name" value={f.name} onChangeText={(t) => setF({ ...f, name: t })} autoFocus={!value?.id} />
      <Field label="WhatsApp / mobile" value={f.phone} onChangeText={(t) => setF({ ...f, phone: t })} keyboardType="phone-pad" placeholder="98765 43210" />
      <View style={s.row}>
        <View style={{ flex: 1 }}><Field label="Area" value={f.area} onChangeText={(t) => setF({ ...f, area: t })} /></View>
        <View style={{ flex: 1 }}><Field label="Opening due ₹" value={f.opening_due} onChangeText={(t) => setF({ ...f, opening_due: t })} keyboardType="decimal-pad" /></View>
      </View>
      <Text style={s.label}>Delivery route</Text>
      <View style={[s.row, { flexWrap: 'wrap', gap: 6 }]}>
        {rts.list.map(({ r, who }) => <Chip key={r} on={!newRoute && f.route === r} text={`${r} · ${who ? who.name.split(' ')[0] : 'no rider'}`} onPress={() => toRoute(r)} />)}
        <Chip on={!newRoute && !f.route} text="Collects at the stock point" onPress={() => toRoute('')} />
        <Chip on={newRoute} text="+ New route" onPress={() => { setNewRoute(true); setF({ ...f, route: '' }); }} />
      </View>
      {newRoute && <Field label="New route name" value={f.route} onChangeText={(t) => setF({ ...f, route: t })} placeholder="then choose its rider in Load the vans" />}
      <View style={s.row}>
        <View style={{ flex: 1 }}><Field label="Stop no." value={f.seq} onChangeText={(t) => setF({ ...f, seq: t.replace(/\D/g, '') })} keyboardType="number-pad" /></View>
      </View>
      <View style={[s.row, { gap: 6 }]}>
        {WEEKDAYS.map((w, i) => <Pressable key={w} onPress={() => setDays(days ^ (1 << i))} accessibilityLabel={w}
          style={{ flex: 1, paddingVertical: 7, borderRadius: 8, alignItems: 'center', backgroundColor: days & (1 << i) ? C.blue : C.card, borderWidth: 1, borderColor: days & (1 << i) ? C.blue : C.line }}>
          <Text style={{ color: days & (1 << i) ? '#fff' : C.sub, fontWeight: '700', fontSize: 12 }}>{w[0]}</Text></Pressable>)}
      </View>
      <Field label="GSTIN (for GST invoices)" value={f.gstin} onChangeText={(t) => setF({ ...f, gstin: t.toUpperCase() })} autoCapitalize="characters" placeholder="Not registered" />
      <Field label={admin ? 'Credit limit ₹ (0 = none)' : 'Credit limit ₹ (admin sets)'} value={f.credit_limit} editable={admin} placeholder="No limit"
        onChangeText={(t) => setF({ ...f, credit_limit: t })} keyboardType="decimal-pad" style={admin ? undefined : { color: C.sub }} />
      </ScrollView>
      <View style={s.row}>
        {value?.id && admin ? <Btn kind="danger" icon="trash-outline" title="Delete" onPress={remove} /> : null}
        <Btn style={{ flex: 1 }} icon="checkmark" title="Save" onPress={save} />
      </View>
    </Sheet>
  );
}
