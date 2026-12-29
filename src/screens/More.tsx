import React, { useEffect, useState } from 'react';
import { ScrollView, Text, View, Alert, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { Chip } from './Retailers';
import { s, Btn, Field, Sheet, C } from '../ui';
import { inr, isVpa } from '../logic';
import { saveFile, shareFile, writeBackup } from '../files';
import * as cloud from '../cloud';
import { appVersion, checkForUpdate } from '../update';
import { onSyncStatus, syncNow, syncStatus } from '../sync';

export default function More({ navigation }: any) {
  const [b, setB] = useState(db.getBiz);
  const [busy, setBusy] = useState('');
  const [st, setSt] = useState(syncStatus);
  const [fresh, setFresh] = useState(false); // "Start fresh" sheet
  const [typed, setTyped] = useState('');
  const [clearing, setClearing] = useState(false);
  const clearAll = async () => {
    setClearing(true);
    try {
      const r = await cloud.clearAll();
      await syncNow().catch(() => {}); // this phone empties itself now; the others within a minute when open
      setFresh(false); setTyped('');
      Alert.alert('All data cleared', `${r.cleared} records and ${r.bills} bills deleted on every phone. Logins and business details are kept.\n\nNext: Products → Import (fresh list, then packaged dairy), then More → Retailer list.\n\nMade a mistake? The admin page can restore the "before clear" backup.`);
    } catch (e: any) { Alert.alert('Not cleared', e.message); } finally { setClearing(false); }
  };
  useEffect(() => onSyncStatus(() => setSt(syncStatus())), []);
  const me = cloud.session()?.user;

  const run = async (k: string, fn: () => Promise<void>) => {
    setBusy(k);
    try { await fn(); } catch (e: any) { Alert.alert('Something went wrong', e.message ?? String(e)); } finally { setBusy(''); }
  };
  const backup = () => run('backup', async () => shareFile(await writeBackup(db.exportAll()), 'application/json', 'Save backup'));
  const updateNow = () => run('update', async () => {
    const msg = await checkForUpdate(true);
    if (msg && !msg.includes('tap Install')) Alert.alert('App update', msg); // the installer itself is on screen otherwise
  });
  const duesCsv = () => run('csv', async () => {
    const rs = db.retailers().filter((r) => r.due > 0).sort((a, c) => c.due - a.due);
    const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const csv = ['Shop,Area,Mobile,Due', ...rs.map((r) => [q(r.name), q(r.area), r.phone, r.due].join(','))].join('\n');
    await shareFile(saveFile(`dues-${new Date().toISOString().slice(0, 10)}.csv`, csv, 'text/csv'), 'text/csv', `Dues list (${rs.length} shops, ${inr(rs.reduce((a, r) => a + r.due, 0))})`);
  });

  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <Text style={s.h1}>More</Text>

        {db.isAdmin() && <View style={[s.card, { gap: 10 }]}>
          <Text style={s.h2}>Business details</Text>
          <Text style={s.sub}>Shown on invoices and WhatsApp messages.</Text>
          <Field label="Business name" value={b.name} onChangeText={(t) => setB({ ...b, name: t })} />
          <Field label="Phone" value={b.phone} onChangeText={(t) => setB({ ...b, phone: t })} keyboardType="phone-pad" />
          <Field label="GSTIN" value={b.gstin} onChangeText={(t) => setB({ ...b, gstin: t.toUpperCase() })} autoCapitalize="characters" />
          <Field label="Address" value={b.address} onChangeText={(t) => setB({ ...b, address: t })} multiline />
          <View style={s.row}>
            <View style={{ flex: 1 }}><Field label="GST invoice prefix" value={b.gst_prefix} onChangeText={(t) => setB({ ...b, gst_prefix: t.toUpperCase() })} autoCapitalize="characters" placeholder={db.gstPrefix({ ...b, gst_prefix: '' })} /></View>
            <View style={{ flex: 1 }}><Field label="Start GST invoices at no." value={b.gst_from} onChangeText={(t) => setB({ ...b, gst_from: t.replace(/\D/g, '') })} keyboardType="number-pad" placeholder="1" /></View>
          </View>
          <Field label="AMD name (on the GCMMF WhatsApp order)" value={b.amd_name} onChangeText={(t) => setB({ ...b, amd_name: t })} placeholder={b.name} />
          <Field label="GCMMF retailer no." value={b.amd_no} onChangeText={(t) => setB({ ...b, amd_no: t.replace(/\D/g, '') })} keyboardType="number-pad" />
          <Field label="UPI ID for payment links" value={b.upi} onChangeText={(t) => setB({ ...b, upi: t.trim() })} autoCapitalize="none" placeholder="yourname@okhdfcbank" />
          <Text style={s.label}>UPI also goes to (person)</Text>
          <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>{[...new Set([...(b.upi_person ? [b.upi_person] : []), ...db.cashPeople()])].map((n) => <Chip key={n} on={b.upi_person === n} text={n} onPress={() => setB({ ...b, upi_person: n })} />)}</View>
          <Btn icon="checkmark" title="Save details" onPress={() => {
            if (b.upi && !isVpa(b.upi)) return Alert.alert('Check the UPI ID', 'It looks like name@bank, e.g. 9876543210@ybl.');
            db.setBiz(b); Alert.alert('Saved');
          }} />
        </View>}

        {db.isOps() && <View style={[s.card, { gap: 10 }]}>
          <Text style={s.h2}>Import from Excel</Text>
          <Btn kind="ghost" icon="pricetags-outline" title="Price list (full or changed items)" onPress={() => navigation.navigate('Import', { kind: 'products' })} />
          <Btn kind="ghost" icon="people-outline" title="Retailer list" onPress={() => navigation.navigate('Import', { kind: 'retailers' })} />
          <Btn kind="ghost" icon="wallet-outline" title="Previous dues of shops" onPress={() => navigation.navigate('PrevDues')} />
          <Btn kind="ghost" icon="map-outline" title="Collection routes (morning / evening shops per collector)" onPress={() => navigation.navigate('CollectRoutes')} />
          <Btn kind="ghost" icon="phone-portrait-outline" title="PhonePe shops (who has stopped paying)" onPress={() => navigation.navigate('PhonePe')} />
          <Btn kind="ghost" icon="business-outline" title="Other suppliers (bills not from GCMMF, what we owe)" onPress={() => navigation.navigate('Suppliers')} />
          <Btn kind="ghost" icon="checkbox-outline" title="How each shop paid (cash / UPI account, from 1 Dec)" onPress={() => navigation.navigate('MarkPayments')} />
          <Btn kind="ghost" icon="cash-outline" title="Cash in hand (deposit / hand over)" onPress={() => navigation.navigate('CashHand')} />
          <Btn kind="ghost" icon="swap-horizontal-outline" title="Collections vs bank transfers" onPress={() => navigation.navigate('BankCheck')} />
          <Btn kind="ghost" icon="cloud-upload-outline" title="Match a statement: GCMMF, BOI, Central Bank" onPress={() => navigation.navigate('StatementMatch')} />
          <Btn kind="ghost" icon="scale-outline" title="Balances: BOI, Central Bank, GCMMF (expected vs statement)" onPress={() => navigation.navigate('Balances')} />
        </View>}

        <View style={[s.card, { gap: 10 }]}>
          <Text style={s.h2}>Shared data & account</Text>
          <Text style={s.sub}>{st.busy ? 'Syncing with the server...' : st.lastAt ? `Last synced: ${new Date(st.lastAt).toLocaleString('en-IN')}` : 'Not synced yet.'}
            {st.lastErr ? `\nLast try failed: ${st.lastErr}` : ''}</Text>
          <Text style={s.sub}>All phones share the same shops, orders and stock through the server. Changes sync by themselves; it works offline and catches up later.</Text>
          <Text style={s.t}>Logged in as {me?.name} ({me?.role})</Text>
          {db.isOps() && !cloud.ownLogin() && <Btn icon="log-in-outline" title={me?.role === 'admin' ? "Open a user's login" : "Open a rider's login"} onPress={() => navigation.navigate('OpenLogin')} />}
          {me?.role === 'admin' && <Btn kind="ghost" icon="people-outline" title="Users (admin, ops, delivery, stock point, investor, checker)" onPress={() => navigation.navigate('Users')} />}
          {me?.role === 'admin' && <Btn kind="ghost" icon="shield-checkmark-outline" title="Checks: every mismatch (what the checker login sees)" onPress={() => navigation.navigate('Checks')} />}
          {me?.role === 'admin' && <Btn kind="ghost" icon="create-outline" title="Corrections log (who changed what)" onPress={() => navigation.navigate('Corrections')} />}
          {me?.role === 'admin' && <Btn kind="danger" icon="trash-bin-outline" title="Start fresh: clear all data (admin)" onPress={() => setFresh(true)} />}
          <Btn icon="sync-outline" title="Sync now" busy={st.busy} onPress={() => run('sync', () => syncNow())} />
          {!db.isOps() && db.canMarkPays() && <Btn kind="ghost" icon="checkbox-outline" title="How each shop paid (cash / UPI account, from 1 Dec)" onPress={() => navigation.navigate('MarkPayments')} />}
          {cloud.canUploadBills() && <Btn kind="ghost" icon="document-text-outline" title={db.isOps() ? 'Bills: scan or upload, AI summary' : 'Bills: scan or upload'} onPress={() => navigation.navigate('Bills')} />}
          {!cloud.ownLogin() && <Btn kind="ghost" icon="log-out-outline" title="Log out" onPress={() => cloud.signOut()} />}
          {Platform.OS !== 'web' && <Btn kind="ghost" icon="arrow-up-circle-outline" title={`Check for updates (this is ${appVersion()})`} busy={busy === 'update'} onPress={updateNow} />} {/* the website always loads the newest version */}
        </View>

        {!db.isPartner() && !db.isChecker() && <View style={[s.card, { gap: 10 }]}>
          <Text style={s.h2}>Reports & backup</Text>
          <Text style={s.sub}>Your data lives on the server, so a lost phone loses nothing. A file copy is an extra you can keep in Google Drive or WhatsApp.</Text>
          {db.isOps() && <Btn icon="bar-chart-outline" title="Open reports" onPress={() => navigation.navigate('Reports')} />}
          {db.isOps() && <Btn kind="ghost" icon="list-outline" title="Share dues list (CSV)" busy={busy === 'csv'} onPress={duesCsv} />}
          {db.isAdmin() && <Btn icon="cloud-download-outline" title="Save a file copy" busy={busy === 'backup'} onPress={backup} />}
        </View>}
      </ScrollView>
      <Sheet visible={fresh} onClose={() => { setFresh(false); setTyped(''); }} title="Start fresh">
        <Text style={s.t}>This deletes ALL shops, products, orders, payments, returns, crates, stock and uploaded bills, on every phone.</Text>
        <Text style={s.sub}>Logins and business details stay. A backup is made first, so it can be undone from the admin page (Restore → "before clear").</Text>
        <Field label="Type CLEAR to confirm" value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false} />
        <Btn kind="danger" icon="trash-bin-outline" title="Clear all data" disabled={typed.trim().toUpperCase() !== 'CLEAR'} busy={clearing} onPress={clearAll} />
        <Text style={[s.sub, { color: C.sub }]}>Needs internet.</Text>
      </Sheet>
    </SafeAreaView>
  );
}
