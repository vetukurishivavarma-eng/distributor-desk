import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Platform, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { Btn, Pill, C, s } from '../ui';
import { Openable, onSession, openable, ownLogin, session } from '../cloud';
import { backToOwn, openLogin } from '../sync';

const ROLE: Record<string, string> = { admin: 'Admin', ops: 'Office (ops)', delivery: 'Rider', stock: 'Stock point', partner: 'Investor', checker: 'Checker' };

/** Admin: open any user's login; ops: a rider's. No password; the own login waits and comes back with one tap (29-Dec-2026). */
export default function OpenLogin() {
  const [list, setList] = useState<Openable[]>([]);
  const [busy, setBusy] = useState(false), [going, setGoing] = useState(0);
  const load = useCallback(async () => {
    setBusy(true);
    try { setList(await openable()); } catch (e: any) { Alert.alert('Could not load', e.message); } finally { setBusy(false); }
  }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const open = async (u: Openable) => { setGoing(u.id); try { await openLogin(u.id); } catch (e: any) { setGoing(0); Alert.alert('Not opened', e.message); } };
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad} refreshControl={<RefreshControl refreshing={busy} onRefresh={load} />}>
      <Text style={s.sub}>You will see and do what that person can. Whatever you enter, cash too, is saved in that person's name; the server also keeps that you typed it.</Text>
      {!list.length && !busy && <Text style={s.sub}>No login to open.</Text>}
      {list.map((u) => (
        <View key={u.id} style={[s.card, s.row]}>
          <View style={{ flex: 1, gap: 4, alignItems: 'flex-start' }}><Text style={s.h2}>{u.name}</Text><Pill text={ROLE[u.role] ?? u.role} tone={u.role === 'delivery' ? 'green' : u.role === 'stock' ? 'red' : 'blue'} /></View>
          <Btn small icon="log-in-outline" title="Open" busy={going === u.id} disabled={!!going} onPress={() => open(u)} />
        </View>))}
    </ScrollView>
  );
}

/** Always on top while another person's login is open. */
export function OpenedBar() {
  const [own, setOwn] = useState(ownLogin), [busy, setBusy] = useState(false);
  useEffect(() => onSession(() => setOwn(ownLogin())), []);
  if (!own) return null;
  const back = async () => { if (busy) return; setBusy(true); try { await backToOwn(); } catch (e: any) { Alert.alert('Not yet', e.message); } finally { setBusy(false); } };
  return (
    <Pressable onPress={back} accessibilityRole="button" style={{ backgroundColor: C.blue, paddingTop: Platform.OS === 'web' ? 8 : 38, paddingBottom: 9, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Text style={{ flex: 1, color: '#fff', fontWeight: '700' }}>{session()?.user.name}'s login</Text>
      <Text style={{ color: '#fff', fontWeight: '800', textDecorationLine: 'underline' }}>{busy ? 'Going back…' : `Back to ${own.user.name}`}</Text>
    </Pressable>);
}
