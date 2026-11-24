import React, { useCallback, useMemo, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { s, C, Btn, Empty, Pill, Sheet, Search, ask, useData } from '../ui';
import { inr, matchLine, billUnits } from '../logic';
import { Bill, Invoice, bills, cloudConfig, deleteBill, uploadBill } from '../cloud';
import * as db from '../db';

export default function Bills({ navigation }: any) {
  const [list, setList] = useState<Bill[]>([]);
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [err, setErr] = useState('');
  const [receiving, setReceiving] = useState<Invoice | null>(null);
  const [received] = useData(db.receivedBillNos);
  const ready = !!cloudConfig().url;

  const load = useCallback(async () => {
    if (!cloudConfig().url) return;
    setBusy('load'); setErr('');
    try { setList(await bills()); } catch (e: any) { setErr(e.message); } finally { setBusy(''); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const upload = async () => {
    const res = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true });
    const a = res.assets?.[0];
    if (res.canceled || !a) return;
    if ((a.size ?? 0) > 12e6) return Alert.alert('File too big', 'Pick a PDF under 12 MB.');
    setBusy('up');
    try {
      const b = await uploadBill(a.name, await new File(a.uri).base64());
      setList((l) => [b, ...l]); setOpen(b.id);
    } catch (e: any) { Alert.alert('Could not read the bill', e.message); } finally { setBusy(''); }
  };

  const remove = async (b: Bill) => {
    if (!(await ask('Delete this bill?', `${b.file_name}\nStock already added from it stays.`, 'Delete'))) return;
    try { await deleteBill(b.id); setList((l) => l.filter((x) => x.id !== b.id)); } catch (e: any) { Alert.alert('Could not delete', e.message); }
  };

  const month = new Date().toISOString().slice(0, 7);
  const thisMonth = list.filter((b) => b.at.slice(0, 7) === month);

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} refreshControl={<RefreshControl refreshing={busy === 'load'} onRefresh={load} />}>
      {!ready ? (
        <Empty icon="cloud-offline-outline" title="Cloud is not set up" hint="Bills are read on the cloud server. Add the server address and access key in More.">
          <Btn icon="settings-outline" title="Open More" onPress={() => navigation.navigate('Tabs', { screen: 'More' })} />
        </Empty>
      ) : <>
        <View style={[s.card, { gap: 10 }]}>
          <Text style={s.h2}>Upload a GCMMF bill</Text>
          <Text style={s.sub}>Pick the PDF (scanned is fine; one PDF can hold several bills). The AI reads every line, then "Add to stock" puts the packets into your stock. Takes about 20-60 seconds.</Text>
          <Btn icon="document-attach-outline" kind="butter" title={busy === 'up' ? 'Reading the bill...' : 'Choose PDF bill'} busy={busy === 'up'} onPress={upload} />
          {thisMonth.length > 0 && <Text style={s.sub}>This month: {thisMonth.length} uploads, {inr(thisMonth.reduce((a, b) => a + (b.summary.total || 0), 0))}</Text>}
        </View>
        {err ? <Text style={{ color: C.red }}>{err}</Text> : null}
        {list.length === 0 && busy !== 'load' && !err && <Empty icon="receipt-outline" title="No bills yet" hint="Uploaded bills and their summaries show here." />}
        {list.map((b) => {
          const x = b.summary, isOpen = open === b.id;
          return (
            <Pressable key={b.id} onPress={() => setOpen(isOpen ? null : b.id)} onLongPress={() => db.isAdmin() && remove(b)} style={[s.card, { gap: 8 }]}>
              <View style={[s.row, { justifyContent: 'space-between' }]}>
                <View style={{ flex: 1 }}>
                  <Text style={s.h2} numberOfLines={1}>{x.invoices.map((i) => i.bill_no).filter(Boolean).join(', ') || b.file_name}</Text>
                  <Text style={s.sub}>{x.invoices.length} bill{x.invoices.length === 1 ? '' : 's'} · {x.invoices[0]?.bill_date || new Date(b.at).toLocaleDateString('en-IN')}</Text>
                </View>
                <Text style={[s.h2, s.num]}>{inr(x.total || 0)}</Text>
              </View>
              {x.warnings?.length > 0 && <Pill tone="red" text={`${x.warnings.length} to check`} />}
              <Text style={s.t}>{x.summary}</Text>
              {isOpen && <>
                {x.warnings?.map((w, i) => <Text key={i} style={{ color: C.red, fontSize: 13 }}>• {w}</Text>)}
                {x.invoices.map((inv) => (
                  <View key={inv.bill_no} style={{ borderTopWidth: 1, borderColor: C.line, paddingTop: 8, gap: 4 }}>
                    <View style={[s.row, { justifyContent: 'space-between' }]}>
                      <Text style={[s.t, { fontWeight: '700' }]}>Bill {inv.bill_no} · {inv.bill_date}</Text>
                      {received.has(inv.bill_no) ? <Pill tone="green" text="In stock" /> : null}
                    </View>
                    {inv.items.map((it, i) => (
                      <View key={i} style={[s.row, { justifyContent: 'space-between' }]}>
                        <Text style={[s.t, { flex: 1, fontSize: 14 }]}>{it.name}</Text>
                        <Text style={[s.sub, s.num]}>{it.qty} {it.qty_unit || ''}</Text>
                        <Text style={[s.t, s.num, { width: 86, textAlign: 'right', fontSize: 14 }]}>{inr(it.amount)}</Text>
                      </View>
                    ))}
                    <Text style={[s.sub, s.num]}>Items {inr(inv.items_sum)}{inv.tax_sum ? ` · GST ${inr(inv.tax_sum)}` : ''} · Bill total {inr(inv.total || 0)}</Text>
                    {!received.has(inv.bill_no) && <Btn small icon="cube-outline" title="Add to stock" onPress={() => setReceiving(inv)} />}
                  </View>
                ))}
                {db.isAdmin() && <Text style={s.sub}>Long-press to delete.</Text>}
              </>}
            </Pressable>
          );
        })}
      </>}
      {receiving && <Receive inv={receiving} onClose={() => setReceiving(null)} />}
    </ScrollView>
  );
}

/** Review screen: each bill line -> a product (auto-matched by code / name + pack size), packets = cases x units per case. */
function Receive({ inv, onClose }: { inv: Invoice; onClose: () => void }) {
  const products = useMemo(db.products, []);
  const [pick, setPick] = useState(() => inv.items.map((it) => matchLine(it, products)?.id ?? null));
  const [choosing, setChoosing] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const missing = pick.filter((p) => p == null).length;

  const save = async () => {
    if (missing && !(await ask(`${missing} line${missing === 1 ? '' : 's'} not matched`, 'Those lines will be skipped (not added to stock). Continue?', 'Add the rest'))) return;
    try {
      db.receiveBill(inv, inv.items.flatMap((it, i) => pick[i] == null ? [] : [{ productId: pick[i]!, units: billUnits(it) }]));
      onClose();
      Alert.alert('Added to stock', `Bill ${inv.bill_no} is now in your stock.`);
    } catch (e: any) { Alert.alert('Could not add', e.message); }
  };

  if (choosing != null) {
    const it = inv.items[choosing];
    const t = q.trim().toLowerCase();
    const shown = products.filter((p) => !t || `${p.name} ${p.unit} ${p.code}`.toLowerCase().includes(t)).slice(0, 40);
    return (
      <Sheet visible onClose={() => setChoosing(null)} title="Which product is this?">
        <Text style={s.sub}>{it.code} · {it.name}</Text>
        <Search value={q} onChangeText={setQ} placeholder="Search products" />
        <ScrollView style={{ maxHeight: 360 }} keyboardShouldPersistTaps="handled">
          {shown.map((p) => (
            <Pressable key={p.id} onPress={() => { setPick((x) => x.map((v, i) => i === choosing ? p.id : v)); setChoosing(null); setQ(''); }}
              style={{ paddingVertical: 11, borderBottomWidth: 1, borderColor: C.line }}>
              <Text style={s.t}>{p.name} <Text style={s.sub}>{p.unit}{p.code ? ` · ${p.code}` : ''}</Text></Text>
            </Pressable>
          ))}
          <Pressable onPress={() => { setPick((x) => x.map((v, i) => i === choosing ? null : v)); setChoosing(null); }} style={{ paddingVertical: 12 }}>
            <Text style={{ color: C.red, fontWeight: '700' }}>Skip this line</Text>
          </Pressable>
        </ScrollView>
      </Sheet>
    );
  }

  return (
    <Sheet visible onClose={onClose} title={`Add bill ${inv.bill_no} to stock`}>
      <Text style={s.sub}>Tap a line to change its product. Packets = cases × units per case.</Text>
      <ScrollView style={{ maxHeight: 420 }}>
        {inv.items.map((it, i) => {
          const p = products.find((x) => x.id === pick[i]);
          return (
            <Pressable key={i} onPress={() => setChoosing(i)} style={{ paddingVertical: 9, borderBottomWidth: 1, borderColor: C.line, gap: 2 }}>
              <View style={[s.row, { justifyContent: 'space-between' }]}>
                <Text style={[s.t, { flex: 1, fontSize: 14 }]}>{it.name}</Text>
                <Text style={[s.t, s.num, { fontWeight: '700' }]}>+{billUnits(it)}</Text>
              </View>
              <Text style={{ fontSize: 13, color: p ? C.green : C.red }}>
                {p ? `→ ${p.name} ${p.unit}` : '→ not matched, tap to choose'}  <Text style={s.sub}>({it.qty} × {it.units_per_case || 1})</Text>
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
      <Btn icon="checkmark" title="Add to stock" onPress={save} />
    </Sheet>
  );
}
