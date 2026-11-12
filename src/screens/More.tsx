import React, { useState } from 'react';
import { ScrollView, Text, View, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { s, Btn, Field, useData } from '../ui';
import { inr, isPin, isVpa } from '../logic';
import { pickBackup, shareFile, writeBackup } from '../files';
import * as FS from 'expo-file-system';

export default function More({ navigation }: any) {
  const [b, setB] = useState(db.getBiz);
  const [busy, setBusy] = useState('');
  const [admin] = useData(() => ({ on: db.isAdmin(), hasPin: db.hasAdminPin() }));
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const unlock = () => { if (!db.unlockAdmin(pin)) Alert.alert('Wrong PIN'); setPin(''); };
  const savePin = () => {
    if (!isPin(pin)) return Alert.alert('PIN must be 4 to 8 digits');
    if (pin !== pin2) return Alert.alert('PINs do not match');
    db.setAdminPin(pin); setPin(''); setPin2('');
    Alert.alert('Admin PIN saved', 'Admin mode is on. Delete buttons now show on products and retailers.');
  };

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
          <Field label="UPI ID for payment links" value={b.upi} onChangeText={(t) => setB({ ...b, upi: t.trim() })} autoCapitalize="none" placeholder="yourname@okhdfcbank" />
          <Btn icon="checkmark" title="Save details" onPress={() => {
            if (b.upi && !isVpa(b.upi)) return Alert.alert('Check the UPI ID', 'It looks like name@bank, e.g. 9876543210@ybl.');
            db.setBiz(b); Alert.alert('Saved');
          }} />
        </View>

        <View style={[s.card, { gap: 10 }]}>
          <Text style={s.h2}>Admin</Text>
          {admin.on ? <>
            <Text style={s.sub}>Admin mode is on until you lock it or close the app. You can delete products and retailers added by mistake.</Text>
            <Field label="New PIN (4-8 digits)" value={pin} onChangeText={setPin} keyboardType="number-pad" secureTextEntry maxLength={8} />
            <Field label="Repeat new PIN" value={pin2} onChangeText={setPin2} keyboardType="number-pad" secureTextEntry maxLength={8} />
            <View style={s.row}>
              <Btn style={{ flex: 1 }} kind="ghost" icon="key-outline" title="Change PIN" onPress={savePin} />
              <Btn style={{ flex: 1 }} icon="lock-closed-outline" title="Lock" onPress={() => { db.lockAdmin(); setPin(''); setPin2(''); }} />
            </View>
          </> : admin.hasPin ? <>
            <Text style={s.sub}>Enter the admin PIN to delete products or retailers.</Text>
            <Field label="Admin PIN" value={pin} onChangeText={setPin} keyboardType="number-pad" secureTextEntry maxLength={8} onSubmitEditing={unlock} />
            <Btn icon="lock-open-outline" title="Unlock admin" onPress={unlock} />
          </> : <>
            <Text style={s.sub}>No admin PIN yet. Set one now; only someone with this PIN can delete products or retailers.</Text>
            <Field label="New PIN (4-8 digits)" value={pin} onChangeText={setPin} keyboardType="number-pad" secureTextEntry maxLength={8} />
            <Field label="Repeat PIN" value={pin2} onChangeText={setPin2} keyboardType="number-pad" secureTextEntry maxLength={8} />
            <Btn icon="key-outline" title="Set admin PIN" onPress={savePin} />
          </>}
        </View>

        <View style={[s.card, { gap: 10 }]}>
          <Text style={s.h2}>Import from Excel</Text>
          <Btn kind="ghost" icon="pricetags-outline" title="Price list (full or changed items)" onPress={() => navigation.navigate('Import', { kind: 'products' })} />
          <Btn kind="ghost" icon="people-outline" title="Retailer list" onPress={() => navigation.navigate('Import', { kind: 'retailers' })} />
        </View>

        <View style={[s.card, { gap: 10 }]}>
          <Text style={s.h2}>Reports & backup</Text>
          <Text style={s.sub}>All data lives only on this phone. Take a backup every day and keep it in Google Drive or WhatsApp to yourself.</Text>
          <Btn icon="bar-chart-outline" title="Open reports" onPress={() => navigation.navigate('Reports')} />
          <Btn kind="ghost" icon="list-outline" title="Share dues list (CSV)" busy={busy === 'csv'} onPress={duesCsv} />
          <Btn icon="cloud-download-outline" title="Back up now" busy={busy === 'backup'} onPress={backup} />
          <Btn kind="danger" icon="refresh-outline" title="Restore from backup" busy={busy === 'restore'} onPress={restore} />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
