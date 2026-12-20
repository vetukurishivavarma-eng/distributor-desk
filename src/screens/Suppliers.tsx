import React, { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import * as db from '../db';
import { C, s, Btn, useData } from '../ui';
import { inr } from '../logic';

const dmy = (at: number) => new Date(at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
/**
 * 1.46.11 (client 20-Dec-2026: "Stock might be taken from other than GCMMF also which will be sent to scan" → "Track what we owe"):
 * each supplier other than GCMMF: bills added to stock, paid to it (Bank → out, sent to the supplier), still owed. Tap a supplier for
 * its bills and payments. GCMMF has its own account (GCMMF balance).
 */
export default function Suppliers({ navigation }: any) {
  const [d] = useData(() => db.suppliersOwed());
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad}>
      <View style={[s.card, { gap: 4, alignItems: 'center' }]}>
        <Text style={s.label}>Owed to other suppliers</Text>
        <Text style={[s.h1, s.num, { fontSize: 30, color: d.owed > 0 ? C.red : C.green }]}>{inr(d.owed)}</Text>
        <Text style={[s.sub, { textAlign: 'center' }]}>Bills from suppliers other than GCMMF, added to stock from Bills ("Other supplier's bill"), less what was paid to them.</Text>
      </View>
      {!d.list.length && <Text style={s.sub}>No other supplier's bill added yet. Scan it in Bills: pick "Other supplier's bill" first.</Text>}
      {d.list.map((x) => (
        <Pressable key={x.name} onPress={() => setOpen(open === x.name ? null : x.name)} style={[s.card, { gap: 4 }]} accessibilityRole="button">
          <View style={s.row}>
            <Text style={[s.h2, { flex: 1 }]} numberOfLines={2}>{x.name}</Text>
            <Text style={[s.h2, s.num, { color: x.owed > 0 ? C.red : C.green }]}>{x.owed < 0 ? `${inr(-x.owed)} extra paid` : inr(x.owed)}</Text>
          </View>
          <Text style={s.sub}>Bills {inr(x.billed)} ({x.bills.length}) · paid {inr(x.paid)}{x.owed > 0 ? ' · still owed' : ''}</Text>
          {open === x.name && <View style={{ gap: 2, marginTop: 4 }}>
            <Text style={s.label}>Bills</Text>
            {x.bills.map((b) => <View key={b.bill_no} style={s.row}><Text style={[s.t, { flex: 1, fontSize: 14 }]}>{dmy(b.created_at)} · {b.bill_no.split('/').slice(1).join('/') || b.bill_no}</Text><Text style={[s.t, s.num, { fontSize: 14 }]}>{inr(b.total)}</Text></View>)}
            <Text style={[s.label, { marginTop: 4 }]}>Paid</Text>
            {x.payments.length ? x.payments.map((p, i) => <View key={i} style={s.row}><Text style={[s.t, { flex: 1, fontSize: 14 }]}>{dmy(p.at)} · from {p.from}{p.note ? ` · ${p.note}` : ''}</Text><Text style={[s.t, s.num, { fontSize: 14 }]}>{inr(p.amount)}</Text></View>)
              : <Text style={s.sub}>Nothing paid yet.</Text>}
          </View>}
        </Pressable>
      ))}
      <Text style={s.sub}>To pay a supplier: Bank → out transfer (Collections vs bank), "Sent to" the supplier's name. It comes off that bank and off what is owed here.</Text>
      {db.isOps() && <Btn kind="ghost" icon="swap-horizontal-outline" title="Enter a payment (Bank → out) ›" onPress={() => navigation.navigate('BankCheck')} />}
    </ScrollView>
  );
}
