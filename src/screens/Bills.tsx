import React, { useCallback, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { s, C, Btn, Empty, Pill, ask } from '../ui';
import { inr } from '../logic';
import { Bill, bills, cloudConfig, deleteBill, uploadBill } from '../cloud';
import * as db from '../db';

export default function Bills({ navigation }: any) {
  const [list, setList] = useState<Bill[]>([]);
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [err, setErr] = useState('');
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
    if (!(await ask('Delete this bill?', b.file_name, 'Delete'))) return;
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
          <Text style={s.h2}>Upload a bill</Text>
          <Text style={s.sub}>Pick the PDF (2 pages is fine). The AI reads it and gives items, tax, total and a short summary. Takes about 20-60 seconds.</Text>
          <Btn icon="document-attach-outline" kind="butter" title={busy === 'up' ? 'Reading the bill...' : 'Choose PDF bill'} busy={busy === 'up'} onPress={upload} />
          {thisMonth.length > 0 && <Text style={s.sub}>This month: {thisMonth.length} bills, {inr(thisMonth.reduce((a, b) => a + (b.summary.total || 0), 0))}</Text>}
        </View>
        {err ? <Text style={{ color: C.red }}>{err}</Text> : null}
        {list.length === 0 && busy !== 'load' && !err && <Empty icon="receipt-outline" title="No bills yet" hint="Uploaded bills and their summaries show here." />}
        {list.map((b) => {
          const x = b.summary, isOpen = open === b.id;
          return (
            <Pressable key={b.id} onPress={() => setOpen(isOpen ? null : b.id)} onLongPress={() => db.isAdmin() && remove(b)} style={[s.card, { gap: 6 }]}>
              <View style={[s.row, { justifyContent: 'space-between' }]}>
                <View style={{ flex: 1 }}>
                  <Text style={s.h2} numberOfLines={1}>{x.supplier || b.file_name}</Text>
                  <Text style={s.sub}>{[x.bill_no && `No. ${x.bill_no}`, x.bill_date].filter(Boolean).join(' · ') || b.file_name}</Text>
                </View>
                <Text style={[s.h2, s.num]}>{inr(x.total || 0)}</Text>
              </View>
              {x.warnings?.length > 0 && <Pill tone="red" text={`${x.warnings.length} to check`} />}
              <Text style={s.t}>{x.summary}</Text>
              {isOpen && <>
                {x.warnings?.map((w, i) => <Text key={i} style={{ color: C.red, fontSize: 13 }}>• {w}</Text>)}
                <View style={{ borderTopWidth: 1, borderColor: C.line, marginTop: 4, paddingTop: 6, gap: 4 }}>
                  {x.items.map((it, i) => (
                    <View key={i} style={[s.row, { justifyContent: 'space-between' }]}>
                      <Text style={[s.t, { flex: 1, fontSize: 14 }]}>{it.name}</Text>
                      <Text style={[s.sub, s.num]}>{it.qty}{it.unit ? ' ' + it.unit : ''}{it.rate ? ` × ${inr(it.rate)}` : ''}</Text>
                      <Text style={[s.t, s.num, { width: 90, textAlign: 'right', fontSize: 14 }]}>{inr(it.amount)}</Text>
                    </View>
                  ))}
                  <Text style={[s.sub, s.num]}>Items {inr(x.items_sum)}{x.tax ? ` · Tax ${inr(x.tax)}` : ''} · Bill total {inr(x.total || 0)}</Text>
                  {db.isAdmin() && <Text style={s.sub}>Long-press to delete.</Text>}
                </View>
              </>}
            </Pressable>
          );
        })}
      </>}
    </ScrollView>
  );
}
