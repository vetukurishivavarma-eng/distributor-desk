import React, { useEffect, useMemo, useState } from 'react';
import { Alert, FlatList, Share, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, Pill, useData } from '../ui';
import { indentQty, indentText, dayStart, DAY } from '../logic';
import { DeliveryDay, dayLabel } from './Requests';

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const crt = (packets: number, per: number) => (per > 0 && Number.isInteger(r3(packets / per)) ? `${r3(packets / per)} CRT` : `${packets} pkts`);

/**
 * GCMMF indent for a delivery day: the shops' requests added up per product, rounded up to whole crates, changed where needed (extra
 * for the stock point...), saved and sent to GCMMF. When the GCMMF bill is in stock, each product shows indented vs received.
 */
export default function Indent({ route, navigation }: any) {
  const [day, setDay] = useState<number>(route.params?.day ?? dayStart(Date.now()) + DAY);
  const [d] = useData(() => ({ rows: db.indentDay(day), biz: db.getBiz().name }), [day]);
  const [qty, setQty] = useState<Record<number, string>>({});
  useEffect(() => { // start from the saved indent (a product not in it: 0), else the requests rounded up to whole crates
    const any = d.rows.some((r) => r.ordered != null);
    setQty(Object.fromEntries(d.rows.map((r) => [r.id, String(r.ordered ?? (any ? 0 : indentQty(r.requested, r.per_crate).packets))])));
  }, [day, d.rows.map((r) => `${r.id}:${r.ordered}:${r.requested}`).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const n = (id: number) => Math.max(0, Number(qty[id]) || 0);
  const saved = d.rows.some((r) => r.ordered != null);
  const billed = d.rows.some((r) => r.received > 0);
  const totalCrates = useMemo(() => d.rows.reduce((a, r) => a + (r.per_crate > 0 ? n(r.id) / r.per_crate : 0), 0), [d.rows, qty]); // eslint-disable-line react-hooks/exhaustive-deps
  const off = d.rows.filter((r) => r.ordered != null && billed && r3(r.received - r.ordered) !== 0);

  const save = () => {
    try { db.saveIndent(day, d.rows.map((r) => ({ id: r.id, qty: n(r.id) }))); Alert.alert('Indent saved', `For ${dayLabel(day)}. Share it to send it to GCMMF.`); }
    catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const share = () => Share.share({ message: indentText(d.biz, dayLabel(day), d.rows.map((r) => ({ ...r, qty: n(r.id) }))) }).catch(() => {});

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <FlatList data={d.rows} keyExtractor={(r) => String(r.id)} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 8 }}
        ListHeaderComponent={<View style={{ gap: 10, marginBottom: 4 }}>
          <DeliveryDay day={day} setDay={setDay} />
          {db.isOps() && <Btn icon="logo-whatsapp" kind="wa" title="Paste the order from WhatsApp" onPress={() => navigation.navigate('PasteOrders', { day })} />}
          <Text style={s.sub}>Shops' requests added up, rounded up to whole crates. Change any quantity (e.g. extra for the stock point), save, then share it to GCMMF.</Text>
          {billed && saved && (
            <View style={[s.card, { gap: 4, borderColor: off.length ? C.red : C.green, borderWidth: 2 }]}>
              <Text style={s.h2}>GCMMF bill vs indent</Text>
              <Text style={[s.t, { color: off.length ? C.red : C.green }]}>{off.length ? `${off.length} product${off.length === 1 ? '' : 's'} received differently from the indent (below in red).` : 'Everything received as indented.'}</Text>
            </View>
          )}
        </View>}
        ListEmptyComponent={<Text style={s.sub}>No requests or indent for {dayLabel(day)} yet. Paste the order from WhatsApp, or add shops' requests.</Text>}
        renderItem={({ item: r }) => {
          const diff = r.ordered != null && billed ? r3(r.received - r.ordered) : 0;
          return (
            <View style={[s.card, s.row, { paddingVertical: 10, borderColor: diff ? C.red : C.line, backgroundColor: diff ? C.redSoft : C.card }]}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={s.t} numberOfLines={2}>{r.name} <Text style={s.sub}>{r.unit}</Text></Text>
                <Text style={s.sub}>Shops asked {r.requested}{r.per_crate ? ` · ${r.per_crate}/crate` : ''}{qty[r.id] ? ` · order ${crt(n(r.id), r.per_crate)}` : ''}</Text>
                {billed && <Text style={[s.sub, diff ? { color: C.red, fontWeight: '700' } : null]}>Bill: {r.received}{r.ordered != null ? (diff ? ` (${diff > 0 ? '+' : ''}${diff} vs indent ${r.ordered})` : ' ✓ as indented') : ''}</Text>}
              </View>
              <TextInput value={qty[r.id] ?? ''} onChangeText={(v) => setQty((m) => ({ ...m, [r.id]: v.replace(/[^0-9.]/g, '') }))} keyboardType="decimal-pad"
                selectTextOnFocus editable={db.isOps()} accessibilityLabel={`Order from GCMMF: ${r.name}`}
                style={{ width: 76, textAlign: 'center', fontSize: 18, fontWeight: '800', color: C.ink, paddingVertical: 6, borderWidth: 1.5, borderRadius: 10, borderColor: C.butter, backgroundColor: '#fff' }} />
            </View>
          );
        }} />
      <View style={{ backgroundColor: C.card, borderTopWidth: 1, borderColor: C.line, padding: 14, gap: 8 }}>
        <View style={s.row}>
          <View style={{ flex: 1 }}>
            <Text style={s.sub}>{d.rows.filter((r) => n(r.id) > 0).length} products{totalCrates ? ` · ${Math.round(totalCrates * 10) / 10} crates` : ''}</Text>
            {saved ? <Pill tone="green" text="Saved" /> : <Pill tone="butter" text="Not saved" />}
          </View>
          {db.isOps() && <Btn icon="checkmark-circle" title="Save indent" disabled={!d.rows.length} onPress={save} />}
        </View>
        <Btn kind="wa" icon="share-social-outline" title="Share indent (WhatsApp)" disabled={!d.rows.length} onPress={share} />
      </View>
    </SafeAreaView>
  );
}
