import React, { useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as db from '../db';
import { C, s, Btn, Empty, Field, Search, Sheet, useData } from '../ui';
import { inr } from '../logic';

/** Dropdown of shops: tap to open a searchable list, pick one. */
export function RetailerPicker({ value, onChange, shops, label = 'Shop' }:
  { value: db.RetailerRow | undefined; onChange: (r: db.RetailerRow) => void; shops: db.RetailerRow[]; label?: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const t = q.trim().toLowerCase();
  const shown = useMemo(() => shops.filter((r) => !t || `${r.name} ${r.area} ${r.route} ${r.phone} ${r.code}`.toLowerCase().includes(t)), [shops, t]);
  return (
    <View style={{ gap: 5 }}>
      <Text style={s.label}>{label}</Text>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={`${label}: ${value?.name ?? 'choose'}`}
        style={[s.row, { backgroundColor: '#fff', borderWidth: 1, borderColor: value ? C.blue : C.line, borderRadius: 12, paddingHorizontal: 13, paddingVertical: 12 }]}>
        <Ionicons name="storefront-outline" size={19} color={C.blue} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 17, color: value ? C.ink : '#9AA2A5', fontWeight: value ? '700' : '400' }} numberOfLines={1}>{value?.name ?? 'Choose a shop'}</Text>
          {value && (value.route || value.area) ? <Text style={s.sub} numberOfLines={1}>{[value.route, value.area].filter(Boolean).join(' · ')}</Text> : null}
        </View>
        <Ionicons name="chevron-down" size={20} color={C.sub} />
      </Pressable>
      <Sheet visible={open} onClose={() => { setOpen(false); setQ(''); }} title="Choose a shop">
        <Search value={q} onChangeText={setQ} placeholder="Shop name, area, route or phone" />
        <FlatList style={{ maxHeight: 380 }} data={shown} keyExtractor={(r) => String(r.id)} keyboardShouldPersistTaps="handled" initialNumToRender={25}
          ListEmptyComponent={<Text style={[s.sub, { paddingVertical: 12 }]}>No shop matches.</Text>}
          renderItem={({ item: r }) => (
            <Pressable onPress={() => { onChange(r); setOpen(false); setQ(''); }} style={[s.row, { paddingVertical: 11, borderBottomWidth: 1, borderColor: C.line }]}>
              <View style={{ flex: 1 }}>
                <Text style={[s.t, r.id === value?.id && { color: C.blue, fontWeight: '700' }]} numberOfLines={1}>{r.name}</Text>
                {r.route || r.area ? <Text style={s.sub} numberOfLines={1}>{[r.route, r.area].filter(Boolean).join(' · ')}</Text> : null}
              </View>
              {r.opening_due > 0 && <Text style={[s.sub, s.num]}>prev {inr(r.opening_due)}</Text>}
            </Pressable>
          )} />
      </Sheet>
    </View>
  );
}

/** Previous dues: what each shop already owed before its bills were in the app (old books). Pick shop, type amount, save. */
export default function PrevDues() {
  const [shops] = useData(db.retailers);
  const [id, setId] = useState<number>();
  const [amt, setAmt] = useState('');
  const shop = shops.find((r) => r.id === id);
  const withPrev = shops.filter((r) => r.opening_due > 0).sort((a, b) => b.opening_due - a.opening_due);
  const total = withPrev.reduce((a, r) => a + r.opening_due, 0);
  const pick = (r: db.RetailerRow) => { setId(r.id); setAmt(r.opening_due ? String(r.opening_due) : ''); };

  const save = () => {
    if (!shop) return Alert.alert('Choose a shop first');
    const n = Number(amt.replace(/[,₹\s]/g, '') || 0);
    if (!Number.isFinite(n) || n < 0) return Alert.alert('Check the amount', 'Type the previous due in rupees, e.g. 4043.');
    try {
      db.setOpeningDue(shop.id, n);
      Alert.alert('Saved', `${shop.name}: previous due ${inr(n)}.`);
      setId(undefined); setAmt('');
    } catch (e: any) { Alert.alert('Could not save', e.message); }
  };

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <View style={[s.card, { gap: 12 }]}>
        <Text style={s.h2}>Add a previous due</Text>
        <Text style={s.sub}>The amount a shop already owed from before (old book / last month). It is added to the shop's balance; bills and payments in the app come on top.</Text>
        <RetailerPicker shops={shops} value={shop} onChange={pick} />
        {shop && <Text style={s.sub}>
          Now: previous due {inr(shop.opening_due)} · balance due {inr(shop.due)}
        </Text>}
        <Field label="Previous due ₹" value={amt} onChangeText={setAmt} keyboardType="decimal-pad" placeholder="0" editable={!!shop} />
        {shop && Number(amt || 0) !== shop.opening_due && Number.isFinite(Number(amt || 0)) &&
          <Text style={[s.sub, { color: C.blue }]}>Balance due becomes {inr(shop.due - shop.opening_due + Number(amt || 0))}</Text>}
        <Btn icon="checkmark" title="Save previous due" disabled={!shop} onPress={save} />
      </View>

      <View style={[s.row, { justifyContent: 'space-between', paddingHorizontal: 4 }]}>
        <Text style={s.h2}>Shops with a previous due</Text>
        <Text style={[s.h2, s.num]}>{inr(total)}</Text>
      </View>
      {!withPrev.length && <Empty icon="wallet-outline" title="None yet" hint="Shops you give a previous due show here." />}
      {withPrev.map((r) => (
        <Pressable key={r.id} onPress={() => pick(r)} style={[s.card, s.row, { paddingVertical: 11 }]}>
          <View style={{ flex: 1 }}>
            <Text style={s.t} numberOfLines={1}>{r.name}</Text>
            <Text style={s.sub}>Balance due {inr(r.due)}</Text>
          </View>
          <Text style={[s.t, s.num, { fontWeight: '700' }]}>{inr(r.opening_due)}</Text>
          <Ionicons name="create-outline" size={18} color={C.blue} />
        </Pressable>
      ))}
    </ScrollView>
  );
}
