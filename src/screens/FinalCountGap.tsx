import React from 'react';
import { Alert, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as db from '../db';
import { C, s, Btn, useData } from '../ui';

const dmy = (ms: number) => db.dayKey(ms).split('-').reverse().join('-');

/**
 * Shows when a day's closing is not its final shelf count (something was entered for that day after the count), with the fix:
 * make the closing = the final count again, so the next day's opening = the count.
 */
export default function FinalCountGap({ day, label }: { day: number; label: 'closing' | 'opening' }) {
  const [gaps] = useData(() => (db.isOps() ? db.finalCountGaps(day) : []), [day]);
  if (!gaps.length) return null;
  const fix = () => {
    try { const n = db.alignFinalCount(day); Alert.alert('Fixed', `${n} product${n === 1 ? '' : 's'}: closing of ${dmy(day)} = the final count again.`); }
    catch (e: any) { Alert.alert('Not fixed', e.message); }
  };
  return (
    <View style={[s.card, { backgroundColor: C.redSoft, borderColor: '#F0C9B8', gap: 6 }]} accessibilityRole="alert">
      <View style={s.row}>
        <Ionicons name="alert-circle" size={22} color={C.red} />
        <Text style={[s.h2, { flex: 1, color: C.red, fontSize: 17 }]}>
          {label === 'opening' ? `Opening is not yesterday's final count (${gaps.length})` : `Closing is not the final count (${gaps.length})`}
        </Text>
      </View>
      <Text style={[s.sub, { color: C.ink }]}>Entries were made for {dmy(day)} after its final shelf count. The final count is the closing stock:</Text>
      {gaps.slice(0, 6).map((g) => (
        <Text key={g.id} style={[s.t, s.num, { fontSize: 14 }]}>{g.name} {g.unit}: counted {g.counted} · app {g.closing}</Text>
      ))}
      {gaps.length > 6 && <Text style={s.sub}>and {gaps.length - 6} more</Text>}
      <Btn small icon="checkmark-circle" title={`Make closing of ${dmy(day)} = final count`} onPress={fix} />
    </View>
  );
}
