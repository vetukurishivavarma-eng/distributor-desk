import React, { useState } from 'react';
import { ScrollView, Text, View, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, useData, Btn } from '../ui';
import { inr, orderText } from '../logic';
import { fmtDate, invoicePdf, openWhatsApp, shareFile } from '../files';

export default function Order({ navigation, route }: any) {
  const id: number = route.params.id;
  const [d] = useData(() => {
    const o = db.order(id);
    return o ? { o, items: db.orderItems(id), r: db.retailer(o.retailer_id)!, biz: db.getBiz(), cr: db.cratesOfOrder(id) } : null;
  }, [id]);
  const [busy, setBusy] = useState<'' | 'wa' | 'pdf'>('');

  if (!d) return <View style={s.screen} />;
  const { o, items, r, biz, cr } = d;
  const lines = items.map((i) => ({ name: i.name, unit: i.unit, qty: i.qty, price: i.price }));

  const sendText = async () => {
    if (!r.phone) return Alert.alert('No WhatsApp number', 'Add a mobile number for this retailer first.');
    setBusy('wa');
    try { await openWhatsApp(r.phone, orderText(r.name, biz.name, o.id, fmtDate(o.created_at), lines, r.due)); }
    catch (e: any) { Alert.alert('WhatsApp', e.message); } finally { setBusy(''); }
  };
  const sendPdf = async () => {
    setBusy('pdf');
    try { await shareFile(await invoicePdf(biz, r, o, items, r.due), 'application/pdf', `Invoice for ${r.name}`); }
    catch (e: any) { Alert.alert('Invoice', e.message); } finally { setBusy(''); }
  };
  const cancel = () => Alert.alert('Cancel this order?', 'Stock is returned and the retailer\'s due goes down by ' + inr(o.total) + '.', [
    { text: 'Keep', style: 'cancel' },
    { text: 'Cancel order', style: 'destructive', onPress: () => { db.deleteOrder(o.id); navigation.goBack(); } },
  ]);

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        {route.params.fresh && (
          <View style={[s.card, s.row, { backgroundColor: C.greenSoft, borderColor: '#BFE0CB' }]}>
            <Ionicons name="checkmark-circle" size={24} color={C.green} />
            <Text style={[s.t, { flex: 1, color: C.green, fontWeight: '700' }]}>Order saved. Stock updated.</Text>
          </View>
        )}
        <View style={s.card}>
          <Text style={s.label}>Order #{o.id} · {fmtDate(o.created_at)}</Text>
          <Text style={[s.h1, { fontSize: 22, marginTop: 4 }]} onPress={() => navigation.navigate('Retailer', { id: r.id })}>{r.name}</Text>
          {r.area ? <Text style={s.sub}>{r.area}</Text> : null}
        </View>
        <View style={[s.card, { gap: 0 }]}>
          {items.map((i, k) => (
            <View key={k} style={[s.row, { paddingVertical: 9, borderTopWidth: k ? 1 : 0, borderColor: C.line }]}>
              <View style={{ flex: 1 }}><Text style={s.t}>{i.name}</Text><Text style={s.sub}>{[i.unit, `${i.qty} × ${inr(i.price)}`].filter(Boolean).join(' · ')}</Text></View>
              <Text style={[s.t, s.num, { fontWeight: '700' }]}>{inr(i.qty * i.price)}</Text>
            </View>
          ))}
          <View style={[s.row, { paddingTop: 12, borderTopWidth: 2, borderColor: C.ink, marginTop: 4 }]}>
            <Text style={[s.h2, { flex: 1 }]}>Total</Text><Text style={[s.h2, s.num]}>{inr(o.total)}</Text>
          </View>
          <View style={[s.row, { paddingTop: 6 }]}>
            <Text style={[s.t, { flex: 1, color: C.red }]}>Retailer balance due</Text><Text style={[s.t, s.num, { color: C.red, fontWeight: '700' }]}>{inr(r.due)}</Text>
          </View>
          {cr.given || cr.taken ? <Text style={[s.sub, { marginTop: 8 }]}>Crates: {cr.given} given, {cr.taken} back · shop now holds {r.crates}</Text> : null}
          {o.note ? <Text style={[s.sub, { marginTop: 8 }]}>Note: {o.note}</Text> : null}
        </View>

        <Btn kind="wa" icon="logo-whatsapp" title="Send order on WhatsApp" busy={busy === 'wa'} onPress={sendText} />
        <Btn kind="primary" icon="document-text-outline" title="Share invoice PDF" busy={busy === 'pdf'} onPress={sendPdf} />
        <Text style={[s.sub, { textAlign: 'center' }]}>PDF opens the share sheet: pick WhatsApp, then the retailer.</Text>
        {route.params.fresh
          ? <Btn kind="ghost" icon="add" title="Another order" onPress={() => navigation.replace('NewOrder', {})} />
          : db.isOps() ? <Btn kind="danger" icon="trash-outline" title="Cancel order" onPress={cancel} /> : null}
      </ScrollView>
    </SafeAreaView>
  );
}
