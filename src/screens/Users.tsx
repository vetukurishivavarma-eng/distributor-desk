import React, { useCallback, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { Btn, Field, Pill, Sheet, C, s } from '../ui';
import { AppUser, Role, addUser, deleteUser, session, updateUser, users } from '../cloud';
import { cashHandoverEnabled, setCashHandoverEnabled, collectsAll, setCollectsAll } from '../db';

const ROLE_HELP: Record<Role, string> = {
  admin: 'Everything, including users and deleting',
  ops: 'Orders, payments, stock, bills, reports',
  delivery: 'Route, collections, returns, crates',
  stock: 'Uttamam stock point: morning and final shelf counts, sales to retailers at the Uttamam stock point, mismatches to check',
  checker: 'Checker: sees every mismatch (money, GCMMF, stock, vans, shops, steps) for any date. Cannot enter or change anything.',
  retail: 'Uttamam Retail shop: opens only the Uttamam Retail app (counter sales, shop stock, day close). Cannot open Distributor Desk.',
  partner: 'Investor: sees Business as on date only (totals: invested, profit, where the money is). Cannot enter or change anything.',
};

export default function Users() {
  const [list, setList] = useState<AppUser[]>([]);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<null | 'new' | AppUser>(null);
  const [canRecordCash, setCanRecordCash] = useState(false), [seesAll, setSeesAll] = useState(false);
  const [f, setF] = useState({ name: '', username: '', password: '', role: 'ops' as Role, can_bills: false, can_receive_bills: false });
  const me = session()?.user;

  const load = useCallback(async () => {
    setBusy(true);
    try { setList(await users()); } catch (e: any) { Alert.alert('Could not load users', e.message); } finally { setBusy(false); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const open = (u: 'new' | AppUser) => {
    setF(u === 'new' ? { name: '', username: '', password: '', role: 'ops', can_bills: false, can_receive_bills: false } : { name: u.name, username: u.username, password: '', role: u.role, can_bills: !!u.can_bills, can_receive_bills: !!u.can_receive_bills });
    setCanRecordCash(u !== 'new' && cashHandoverEnabled(u.id)); setSeesAll(u !== 'new' && collectsAll(u.id));
    setSheet(u);
  };
  const save = async () => {
    try {
      const user = sheet === 'new' ? await addUser(f) : sheet && await updateUser(sheet.id, { name: f.name, role: f.role, can_bills: f.can_bills, can_receive_bills: f.role === 'stock' && f.can_receive_bills, ...(f.password ? { password: f.password } : {}) });
      const enabled = (f.role === 'delivery' || f.role === 'stock') && canRecordCash;
      if (user && cashHandoverEnabled(user.id) !== enabled) setCashHandoverEnabled(user.id, enabled);
      const every = (f.role === 'delivery' || f.role === 'stock') && seesAll;
      if (user && collectsAll(user.id) !== every) setCollectsAll(user.id, every);
      setSheet(null); load();
    } catch (e: any) { Alert.alert('Not saved', e.message); }
  };
  const remove = (u: AppUser) => Alert.alert(`Delete ${u.name}?`,
    `${u.name} (${u.username}) can never log in again and is removed from this list. Nothing they entered is touched: their bills, payments, deliveries, returns and corrections all stay, with their name. To stop someone only for a while, use "Switch this user off" instead.`, [
      { text: 'Keep', style: 'cancel' },
      { text: 'Delete login', style: 'destructive', onPress: async () => { try { await deleteUser(u.id); setSheet(null); load(); } catch (e: any) { Alert.alert('Not deleted', e.message); } } },
    ]);
  const toggle = async (u: AppUser) => { try { await updateUser(u.id, { active: !u.active }); setSheet(null); load(); } catch (e: any) { Alert.alert('Not changed', e.message); } };

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
      <Btn icon="person-add-outline" title="Add a user" onPress={() => open('new')} />
      {list.map((u) => (
        <View key={u.id} style={[s.card, s.row, { justifyContent: 'space-between', opacity: u.active ? 1 : 0.5 }]}>
          <View style={{ flex: 1 }}>
            <Text style={s.h2}>{u.name}{u.id === me?.id ? ' (you)' : ''}</Text>
            <Text style={s.sub}>{u.username}{u.active ? '' : ' · switched off'}{u.can_bills && u.role !== 'admin' && u.role !== 'ops' ? ' · uploads GCMMF bills' : ''}{u.role === 'stock' && u.can_receive_bills ? ' · adds bills to stock' : ''}</Text>
          </View>
          <Pill text={u.role} tone={u.role === 'admin' || u.role === 'partner' ? 'butter' : u.role === 'ops' ? 'blue' : u.role === 'stock' ? 'red' : 'green'} />
          <Btn small kind="ghost" title="Edit" onPress={() => open(u)} />
        </View>
      ))}
      <Sheet visible={!!sheet} onClose={() => setSheet(null)} title={sheet === 'new' ? 'New user' : 'Edit user'}>
        <Field label="Name" value={f.name} onChangeText={(t) => setF({ ...f, name: t })} />
        <Field label="Username" value={f.username} onChangeText={(t) => setF({ ...f, username: t })} autoCapitalize="none" editable={sheet === 'new'} />
        <Field label={sheet === 'new' ? 'Password (min 6)' : 'New password (leave empty to keep)'} value={f.password} onChangeText={(t) => setF({ ...f, password: t })} autoCapitalize="none" />
        <Text style={s.label}>Role</Text>
        <View style={[s.row, { flexWrap: 'wrap' }]}>
          {(['admin', 'ops', 'delivery', 'stock', 'partner', 'checker', 'retail'] as Role[]).map((r) => <Btn key={r} small kind={f.role === r ? 'primary' : 'ghost'} title={r} onPress={() => setF({ ...f, role: r })} />)}
        </View>
        <Text style={s.sub}>{ROLE_HELP[f.role]}</Text>
        {(f.role === 'delivery' || f.role === 'stock') && (
          <Pressable onPress={() => setF({ ...f, can_bills: !f.can_bills })} accessibilityRole="checkbox" accessibilityState={{ checked: f.can_bills }} style={[s.row, { paddingVertical: 6 }]}>
            <Ionicons name={f.can_bills ? 'checkbox' : 'square-outline'} size={24} color={C.blue} />
            <View style={{ flex: 1 }}>
              <Text style={s.t}>Can upload GCMMF bills</Text>
              <Text style={s.sub}>Allows scanning and uploading bills.</Text>
            </View>
          </Pressable>
        )}
        {f.role === 'stock' && (
          <Pressable onPress={() => setF({ ...f, can_receive_bills: !f.can_receive_bills })} accessibilityRole="checkbox"
            accessibilityState={{ checked: f.can_receive_bills }} style={[s.row, { paddingVertical: 6 }]}>
            <Ionicons name={f.can_receive_bills ? 'checkbox' : 'square-outline'} size={24} color={C.blue} />
            <View style={{ flex: 1 }}>
              <Text style={s.t}>Can add bills to stock</Text>
              <Text style={s.sub}>Allows uploading bills and confirming received quantities.</Text>
            </View>
          </Pressable>
        )}
        {(f.role === 'delivery' || f.role === 'stock') && (
          <Pressable onPress={() => setCanRecordCash(!canRecordCash)} accessibilityRole="checkbox"
            accessibilityState={{ checked: canRecordCash }} style={[s.row, { paddingVertical: 6 }]}>
            <Ionicons name={canRecordCash ? 'checkbox' : 'square-outline'} size={24} color={C.blue} />
            <View style={{ flex: 1 }}>
              <Text style={s.t}>Can record own cash handovers</Text>
              <Text style={s.sub}>Sees own cash in hand (nobody else's). Record cash handed to a user or deposited in the bank by cash or UPI.</Text>
            </View>
          </Pressable>
        )}
        {(f.role === 'delivery' || f.role === 'stock') && (
          <Pressable onPress={() => setSeesAll(!seesAll)} accessibilityRole="checkbox" accessibilityState={{ checked: seesAll }} style={[s.row, { paddingVertical: 6 }]}>
            <Ionicons name={seesAll ? 'checkbox' : 'square-outline'} size={24} color={C.blue} />
            <View style={{ flex: 1 }}>
              <Text style={s.t}>Sees all shops' collection</Text>
              <Text style={s.sub}>{f.role === 'stock' ? 'On: every shop, how it paid, and the cash each rider still holds (to look at only).' : 'Off: only the shops allotted on Collection routes. On: every shop.'}</Text>
            </View>
          </Pressable>
        )}
        <Btn icon="checkmark" title="Save" onPress={save} />
        {sheet && sheet !== 'new' && sheet.id !== me?.id ? <Btn kind="ghost" title={sheet.active ? 'Switch this user off (for a while)' : 'Switch this user on'} onPress={() => toggle(sheet)} /> : null}
        {sheet && sheet !== 'new' && sheet.id !== me?.id && me?.role === 'admin' ? <Btn kind="danger" icon="person-remove-outline" title="Delete this user" onPress={() => remove(sheet)} /> : null}
      </Sheet>
    </ScrollView>
  );
}
