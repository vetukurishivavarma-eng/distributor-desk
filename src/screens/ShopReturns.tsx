import React, { useCallback, useState } from 'react';
import { Alert, Text, TextInput, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import * as db from '../db';
import * as cloud from '../cloud';
import { syncNow } from '../sync';
import { C, s, Btn } from '../ui';

const WHAT: Record<string, string> = { 'Returned good': 'Good packets: go back into stock', Leaked: 'Leaked: kept with the leaked packets, not for sale', 'Spoiled / expired': 'Spoiled / expired: not for sale' };

/** Packets the Uttamam Retail app sent back (28-Dec-2026): the stock point counts them and accepts; only then are they in stock and off the shop's due. */
export default function ShopReturns() {
  const [list, setList] = useState<cloud.ShopReturn[]>([]), [got, setGot] = useState<Record<string, string>>({}), [busy, setBusy] = useState('');
  const look = useCallback(() => cloud.shopReturns().then(setList).catch(() => {}), []); // no internet: the last answer stays
  useFocusEffect(useCallback(() => { void look(); const t = setInterval(look, 60_000); return () => clearInterval(t); }, [look]));
  const accept = async (r: cloud.ShopReturn) => {
    setBusy(r.id);
    try {
      db.assertTodayOpen();
      const x = await cloud.acceptShopReturn(r.id, Object.fromEntries(r.lines.map((l) => [l.pid, Number(got[`${r.id} ${l.pid}`] ?? l.qty)])));
      await look(); void syncNow();
      Alert.alert('Accepted', `${x.packets} packets · ₹${x.value.toLocaleString('en-IN')} taken off the shop's due.`);
    } catch (e: any) { Alert.alert('Could not accept', e.message); void look(); } finally { setBusy(''); }
  };
  return <>{list.map((r) => {
    const val = (l: { pid: string; qty: number }) => got[`${r.id} ${l.pid}`] ?? String(l.qty);
    const bad = r.lines.some((l) => !/^\d+$/.test(val(l)) || Number(val(l)) > l.qty), less = bad ? 0 : r.lines.reduce((a, l) => a + l.qty - Number(val(l)), 0);
    return (
      <View key={r.id} style={[s.card, { gap: 6, backgroundColor: C.redSoft, borderColor: '#F0C9B8' }]}>
        <Text style={[s.h2, { color: C.red }]}>Return from Uttamam Retail</Text>
        <Text style={[s.sub, { color: C.ink }]}>{WHAT[r.why] ?? r.why}. Sent by {r.by || 'the shop'}, {new Date(r.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}. Count the packets, change a number only if fewer came, then tap Accept.</Text>
        {r.lines.map((l) => (
          <View key={l.pid} style={[s.row, { borderTopWidth: 1, borderColor: C.line, paddingVertical: 6 }]}>
            <View style={{ flex: 1 }}><Text style={[s.t, { fontWeight: '700' }]}>{l.name}</Text><Text style={s.sub}>Sent {l.qty}</Text></View>
            <TextInput accessibilityLabel={`Counted: ${l.name}`} value={val(l)} onChangeText={(v) => setGot((g) => ({ ...g, [`${r.id} ${l.pid}`]: v.replace(/[^0-9]/g, '') }))} keyboardType="number-pad" selectTextOnFocus
              style={{ width: 90, minHeight: 46, textAlign: 'center', backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, borderRadius: 10, fontSize: 18, fontWeight: '700', color: C.ink }} />
          </View>))}
        {less > 0 && <Text style={{ color: C.red, fontWeight: '700' }}>{less} less than sent: they stay in the shop's stock.</Text>}
        {bad && <Text style={{ color: C.red, fontWeight: '700' }}>Type the packets counted, not more than sent.</Text>}
        <Btn icon="checkmark-outline" title="Accept" busy={busy === r.id} disabled={bad || !!busy} onPress={() => accept(r)} />
      </View>); })}</>;
}
