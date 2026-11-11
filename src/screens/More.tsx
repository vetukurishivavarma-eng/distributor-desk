import React, { useState } from 'react';
import { ScrollView, Text, View, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { s, Btn, Field } from '../ui';
import { inr } from '../logic';
import { pickBackup, shareFile, writeBackup } from '../files';
import * as FS from 'expo-file-system';

export default function More({ navigation }: any) {
  const [b, setB] = useState(db.getBiz);
  const [busy, setBusy] = useState('');

  const run = async (k: string, fn: () => Promise<void>) => {
    setBusy(k);
    try { await fn(); } catch (e: any) { Alert.alert('Something went wrong', e.message ?? String(e)); } finally { setBusy(''); }
  };
  const backup = () => run('backup', async () => shareFile(await writeBackup(db.exportAll()), 'application/json', 'Save backup'));
  const restore = () => Alert.alert('Restore from backup?', 'This REPLACES everything on this phone with the backup file.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Choose file', style: 'destructive', onPress: () => run('restore', async () => {
      const json = await pickBackup();
      if (!json) return;
      db.restoreAll(json);
      setB(db.getBiz());
      Alert.alert('Restored', 'All data was restored from the backup.');
    }) },
  ]);
  const duesCsv = () => run('csv', async () => {
    const rs = db.retailers().filter((r) => r.due > 0).sort((a, c) => c.due - a.due);
    const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const csv = ['Shop,Area,Mobile,Due', ...rs.map((r) => [q(r.name), q(r.area), r.phone, r.due].join(','))].join('\n');
    const f = new FS.File(FS.Paths.cache, `dues-${new Date().toISOString().slice(0, 10)}.csv`);
    if (f.exists) f.delete();
    f.create(); f.write(csv);
    await shareFile(f.uri, 'text/csv', `Dues list (${rs.length} shops, ${inr(rs.reduce((a, r) => a + r.due, 0))})`);
  });

  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <Text style={s.h1}>More</Text>

        <View style={[s.card, { gap: 10 }]}>
          <Text style={s.h2}>Business details</Text>
          <Text style={s.sub}>Shown on invoices and WhatsApp messages.</Text>
          <Field label="Business name" value={b.name} onChangeText={(t) => setB({ ...b, name: t })} />
          <Field label="Phone" value={b.phone} onChangeText={(t) => setB({ ...b, phone: t })} keyboardType="phone-pad" />
          <Field label="GSTIN" value={b.gstin} onChangeText={(t) => setB({ ...b, gstin: t.toUpperCase() })} autoCapitalize="characters" />
          <Field label="Address" value={b.address} onChangeText={(t) => setB({ ...b, address: t })} multiline />
          <Btn icon="checkmark" title="Save details" onPress={() => { db.setBiz(b); Alert.alert('Saved'); }} />
        </View>

        <View style={[s.card, { gap: 10 }]}>
          <Text style={s.h2}>Import from Excel</Text>
          <Btn kind="ghost" icon="pricetags-outline" title="Price list (full or changed items)" onPress={() => navigation.navigate('Import', { kind: 'products' })} />
          <Btn kind="ghost" icon="people-outline" title="Retailer list" onPress={() => navigation.navigate('Import', { kind: 'retailers' })} />
        </View>

        <View style={[s.card, { gap: 10 }]}>
          <Text style={s.h2}>Reports & backup</Text>
          <Text style={s.sub}>All data lives only on this phone. Take a backup every day and keep it in Google Drive or WhatsApp to yourself.</Text>
          <Btn kind="ghost" icon="list-outline" title="Share dues list (CSV)" busy={busy === 'csv'} onPress={duesCsv} />
          <Btn icon="cloud-download-outline" title="Back up now" busy={busy === 'backup'} onPress={backup} />
          <Btn kind="danger" icon="refresh-outline" title="Restore from backup" busy={busy === 'restore'} onPress={restore} />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
