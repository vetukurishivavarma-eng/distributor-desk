import React, { useState } from 'react';
import { ScrollView, Text, View, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { s, Btn, Field, useData } from '../ui';
import { inr, isPin, isVpa } from '../logic';
import { pickBackup, shareFile, writeBackup } from '../files';
import * as FS from 'expo-file-system';
import * as cloud from '../cloud';
import { appVersion, checkForUpdate } from '../update';

export default function More({ navigation }: any) {
  const [b, setB] = useState(db.getBiz);
  const [busy, setBusy] = useState('');
  const [admin] = useData(() => ({ on: db.isAdmin(), hasPin: db.hasAdminPin() }));
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [cc, setCc] = useState(cloud.cloudConfig);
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
  const saveCloud = () => run('cloud', async () => {
    if (!/^https?:\/\/\S+$/.test(cc.url.trim()) || !cc.key.trim()) throw new Error('Enter the server address (https://...) and the access key.');
    cloud.setCloudConfig(cc.url, cc.key);
    await cloud.backupNow();
    setCc(cloud.cloudConfig());
    Alert.alert('Cloud backup is on', 'Every change is now copied to the cloud database automatically.');
    checkForUpdate(true).catch(() => {});
  });
  const updateNow = () => run('update', async () => {
    const msg = await checkForUpdate(true);
    if (msg && !msg.endsWith('is available.')) Alert.alert('App update', msg);
  });
  const cloudNow = () => run('cloudnow', async () => { await cloud.backupNow(); setCc(cloud.cloudConfig()); });
  const cloudRestore = () => Alert.alert('Restore from cloud?', 'This REPLACES everything on this phone with the latest cloud copy.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Restore', style: 'destructive', onPress: () => run('cloudrestore', async () => {
      const at = await cloud.restoreFromCloud();
      setB(db.getBiz());
      Alert.alert('Restored', `Cloud copy from ${new Date(at).toLocaleString('en-IN')} is now on this phone.`);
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
          <Text style={s.h2}>Cloud backup & bills</Text>
          <Text style={s.sub}>{cc.lastAt ? `Last cloud copy: ${new Date(cc.lastAt).toLocaleString('en-IN')}` : 'Not backed up to the cloud yet.'}
            {cc.lastErr ? `
Last try failed: ${cc.lastErr}` : ''}</Text>
          <Field label="Server address" value={cc.url} onChangeText={(t) => setCc({ ...cc, url: t })} autoCapitalize="none" keyboardType="url" placeholder="https://....onrender.com" />
          <Field label="Access key" value={cc.key} onChangeText={(t) => setCc({ ...cc, key: t })} autoCapitalize="none" secureTextEntry />
          <Btn icon="cloud-upload-outline" title="Save & back up now" busy={busy === 'cloud'} onPress={saveCloud} />
          {cc.lastAt > 0 && <Btn kind="ghost" icon="sync-outline" title="Back up to cloud now" busy={busy === 'cloudnow'} onPress={cloudNow} />}
          <Btn kind="ghost" icon="document-text-outline" title="Bills: upload PDF, AI summary" onPress={() => navigation.navigate('Bills')} />
          <Btn kind="danger" icon="cloud-download-outline" title="Restore from cloud" busy={busy === 'cloudrestore'} onPress={cloudRestore} />
          <Btn kind="ghost" icon="arrow-up-circle-outline" title={`Check for updates (this is ${appVersion()})`} busy={busy === 'update'} onPress={updateNow} />
        </View>

        <View style={[s.card, { gap: 10 }]}>
          <Text style={s.h2}>Reports & backup</Text>
          <Text style={s.sub}>With cloud backup on, data is safe if the phone is lost. A file backup is an extra copy you can keep in Google Drive or WhatsApp.</Text>
          <Btn icon="bar-chart-outline" title="Open reports" onPress={() => navigation.navigate('Reports')} />
          <Btn kind="ghost" icon="list-outline" title="Share dues list (CSV)" busy={busy === 'csv'} onPress={duesCsv} />
          <Btn icon="cloud-download-outline" title="Back up now" busy={busy === 'backup'} onPress={backup} />
          <Btn kind="danger" icon="refresh-outline" title="Restore from backup" busy={busy === 'restore'} onPress={restore} />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
