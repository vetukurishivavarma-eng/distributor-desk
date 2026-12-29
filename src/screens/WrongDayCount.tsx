import React, { useCallback } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { Alert, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as db from '../db';
import { C, s, Btn, useData } from '../ui';
import { DAY } from '../logic';

const dmy = (ms: number) => new Date(ms).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

/**
 * A final shelf count saved on TODAY (it closes today, so it would cancel today's GCMMF bill and sales): usually last night's count
 * finished after midnight. Shown on today's morning (before 2 pm); one tap moves it to yesterday as yesterday's closing.
 */
export default function WrongDayCount() {
  // a morning check exists today: last night's count goes to yesterday and this morning's counts are the stock (automatic)
  useFocusEffect(useCallback(() => { try { db.fixTodayCounts(); } catch { /* not ops */ } }, []));
  const [d] = useData(() => {
    const day = db.workDay();
    const show = db.canStock() && db.isWorkToday() && Date.now() < day + 14 * 3600e3;
    return { day, n: show ? Math.max(0, db.finalCountsOn(day) - db.ownFinal(day).products.size) : 0 };
  });
  if (!d.n) return null;
  const move = () => Alert.alert(`Move the count to ${dmy(d.day - DAY)}?`, `The final count of ${d.n} product${d.n === 1 ? '' : 's'} becomes ${dmy(d.day - DAY)}'s closing stock. Today = that count + today's GCMMF bill and sales.`, [
    { text: 'Keep it on today', style: 'cancel' },
    { text: 'Move', onPress: () => { try { const n = db.moveCountsToPrevDay(d.day); Alert.alert('Moved', `${n} product${n === 1 ? '' : 's'}: the count is now ${dmy(d.day - DAY)}'s closing. Today's stock is back.`); } catch (e: any) { Alert.alert('Not moved', e.message); } } },
  ]);
  return (
    <View style={[s.card, { backgroundColor: C.redSoft, borderColor: '#F0C9B8', gap: 6 }]} accessibilityRole="alert">
      <View style={s.row}><Ionicons name="moon-outline" size={22} color={C.red} /><Text style={[s.h2, { flex: 1, color: C.red, fontSize: 17 }]}>Final count saved on today</Text></View>
      <Text style={[s.sub, { color: C.ink }]}>A final shelf count ({d.n} product{d.n === 1 ? '' : 's'}) is saved as TODAY's closing, so today's bill and sales are cancelled out ("not enough stock"). If it was last night's count, finished after midnight, move it to {dmy(d.day - DAY)}.</Text>
      <Btn small icon="arrow-undo-outline" title={`It was last night's: move it to ${dmy(d.day - DAY)}`} onPress={move} />
    </View>
  );
}
