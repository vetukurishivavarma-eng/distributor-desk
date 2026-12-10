import React, { useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Field, useData } from '../ui';
import { navUrl } from '../logic';

/**
 * Delivery logins (client 6-Dec-2026, in place of Today's route): every shop's SAVED location, to open in Google Maps when unsure where a
 * shop is. The shops of my orders today come first; shops without a saved location are listed at the end.
 */
export default function ShopLocations() {
  const [d] = useData(() => {
    const mine = new Set(db.dispatchOrders(db.workDay(), db.myId()).map((o) => o.retailer_id));
    return { shops: db.retailers().filter((r) => !db.isRetailCustomer(r)), mine };
  });
  const [q, setQ] = useState('');
  const f = q.trim().toLowerCase();
  const match = d.shops.filter((r) => !f || `${r.name} ${r.area} ${r.route} ${r.code}`.toLowerCase().includes(f));
  const saved = match.filter((r) => r.lat != null && r.lng != null);
  const today = saved.filter((r) => d.mine.has(r.id)), others = saved.filter((r) => !d.mine.has(r.id));
  const missing = match.filter((r) => r.lat == null || r.lng == null);
  const open = (r: (typeof d.shops)[number]) => Linking.openURL(navUrl({ lat: r.lat!, lng: r.lng! }, Platform.OS === 'android')).catch(() =>
    Linking.openURL(navUrl({ lat: r.lat!, lng: r.lng! }, false)));
  const row = (r: (typeof d.shops)[number]) => (
    <Pressable key={r.id} onPress={() => open(r)} style={[s.card, s.row, { gap: 10 }]} accessibilityRole="button" accessibilityLabel={`Open ${r.name} in Maps`}>
      <Ionicons name="location" size={22} color={d.mine.has(r.id) ? C.blue : C.sub} />
      <View style={{ flex: 1 }}>
        <Text style={[s.t, { fontWeight: '700' }]} numberOfLines={1}>{r.name}</Text>
        <Text style={s.sub} numberOfLines={1}>{[r.area, r.route].filter(Boolean).join(' · ')}</Text>
      </View>
      <Text style={{ color: C.blue, fontWeight: '700' }}>Maps ›</Text>
    </Pressable>
  );
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <Text style={s.sub}>Saved locations of the shops. Tap a shop to open it in Google Maps.</Text>
        <Field label="Find a shop" value={q} onChangeText={setQ} placeholder="Shop name, area or route" />
        {today.length > 0 && <Text style={s.label}>My shops today ({today.length})</Text>}
        {today.map(row)}
        {others.length > 0 && <Text style={s.label}>{today.length ? 'Other shops' : 'Shops'} ({others.length})</Text>}
        {others.map(row)}
        {!saved.length && <Text style={s.sub}>No saved location{f ? ' for that search' : ''}.</Text>}
        {missing.length > 0 && <>
          <Text style={[s.label, { marginTop: 8 }]}>Location not saved ({missing.length})</Text>
          <Text style={s.sub}>Ask the office for these: {missing.slice(0, 40).map((r) => r.name).join(', ')}{missing.length > 40 ? '…' : ''}</Text>
        </>}
      </ScrollView>
    </SafeAreaView>
  );
}
