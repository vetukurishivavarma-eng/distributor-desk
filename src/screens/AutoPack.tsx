import React from 'react';
import { Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, s } from '../ui';
import { packTag } from '../logic';
import type { autoPackLists } from '../db';

const crt = (n: number, per: number) => {
  if (!(per > 1)) return '';
  const c = Math.floor(n / per), l = Math.round((n - c * per) * 1000) / 1000;
  return c ? `${c} cr${l ? ` + ${l}` : ''}` : `${l} loose`;
};

/** Uttamam stock point Home: the products to pack for each auto before it comes in, from the orders taken in 7b (client 6-Dec-2026). */
export default function AutoPack({ lists, day }: { lists: ReturnType<typeof autoPackLists>; day: number }) {
  const date = new Date(day).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  const ahead = Math.round((new Date(day).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
  const when = ahead === 0 ? "Today's orders" : ahead === 1 ? "Tomorrow's orders" : 'Orders';
  const withLines = lists.filter((a) => a.lines.length);
  if (!withLines.length) return null;
  return (
    <View style={{ gap: 8 }}>
      {withLines.map((a) => (
        <View key={a.route} style={[s.card, { gap: 4 }]}>
          <View style={s.row}>
            <Ionicons name="cube" size={20} color={C.blue} />
            <Text style={{ flex: 1, fontSize: 17, fontWeight: '800', color: C.ink }}>Pack for {a.route}</Text>
          </View>
          <Text style={[s.sub, { fontWeight: '700', color: C.blue }]}>{when} · {date} · taken in 7b</Text>
          {a.lines.map((x) => (
            <View key={`${x.id ?? x.name}`} style={[s.row, { paddingVertical: 4, borderTopWidth: 1, borderColor: C.line }]}>
              <Text style={[s.t, { flex: 1, fontSize: 15 }]} numberOfLines={2}>{x.name}{packTag(x) ? <Text style={s.sub}> {packTag(x)}</Text> : null}</Text>
              <Text style={[s.t, s.num, { width: 90, textAlign: 'right', fontWeight: '800', color: C.blue }]}>{crt(x.qty, x.per_crate) || x.qty}</Text>
              <Text style={[s.sub, s.num, { width: 64, textAlign: 'right' }]}>{x.qty} pkts</Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}
