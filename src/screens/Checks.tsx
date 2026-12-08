import React, { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, useData } from '../ui';
import DateBar from './DateBar';
import { Dashboard } from './Dashboard';

const GROUPS = ['Money', 'GCMMF', 'Stock', 'Shops and riders', 'Day'] as const;

/**
 * Checks (1.42.0, client 8-Dec-2026): the checker login's home, also open to admin from More. Every place money or stock can go missing on
 * the working date, one line each: green = matches, red = mismatch with the amount, grey = cannot check yet (a figure not typed).
 * Tap a line to open the screen where it is seen in full. The checker looks only; nothing can be entered from here.
 */
export default function Checks({ navigation }: any) {
  const checker = db.isChecker();
  const [d] = useData(() => ({ list: db.checks(db.workDay()), biz: db.getBiz().name }));
  const [open, setOpen] = useState<string | null>(null);
  const red = d.list.filter((c) => c.ok === false).length, grey = d.list.filter((c) => c.ok == null).length;
  return (
    <SafeAreaView style={s.screen} edges={checker ? ['top'] : ['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        {checker && <Text style={[s.h1, { fontSize: 24 }]} numberOfLines={1}>{d.biz}</Text>}
        <DateBar />
        <View style={[s.card, { gap: 4, borderWidth: 2, borderColor: red ? C.red : C.green, backgroundColor: red ? C.redSoft : '#EEF8F1' }]}>
          <Text style={[s.h2, { color: red ? C.red : C.green }]}>{red ? `${red} mismatch${red === 1 ? '' : 'es'}` : 'Everything matches'}</Text>
          <Text style={s.sub}>{d.list.length - red - grey} match · {red} mismatch · {grey} cannot check yet (a figure not typed). Tap a line for its screen.</Text>
        </View>
        {GROUPS.map((g) => {
          const items = d.list.filter((c) => c.group === g);
          if (!items.length) return null;
          return (
            <View key={g} style={{ gap: 6 }}>
              <Text style={[s.label, { marginTop: 6 }]}>{g}</Text>
              {items.map((c) => {
                const tone = c.ok === true ? C.green : c.ok === false ? C.red : C.sub, id = c.title;
                const can = !(checker && c.go === 'Home');
                return (
                  <Pressable key={id} onPress={() => (can ? navigation.navigate(c.go, c.params) : setOpen(open === id ? null : id))} onLongPress={() => setOpen(open === id ? null : id)}
                    style={[s.card, { gap: 4, borderLeftWidth: 5, borderLeftColor: tone }]} accessibilityRole="button" accessibilityLabel={`${c.title}: ${c.value}`}>
                    <View style={s.row}>
                      <Ionicons name={c.ok === true ? 'checkmark-circle' : c.ok === false ? 'alert-circle' : 'help-circle-outline'} size={20} color={tone} />
                      <Text style={[s.t, { flex: 1, fontWeight: '700' }]}>{c.title}</Text>
                      <Text style={[s.t, s.num, { fontWeight: '800', color: tone, maxWidth: '45%', textAlign: 'right' }]}>{c.value}</Text>
                    </View>
                    {c.detail ? <Text style={s.sub} numberOfLines={open === id ? undefined : 3}>{c.detail}</Text> : null}
                  </Pressable>
                );
              })}
            </View>
          );
        })}
        {checker && <><Text style={[s.label, { marginTop: 10 }]}>Balances</Text><Dashboard navigation={navigation} /></>}
      </ScrollView>
    </SafeAreaView>
  );
}
