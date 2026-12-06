import React from 'react';
import { Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, s } from '../ui';
import { packTag } from '../logic';
import type { autoPackLists, ordersConfirmed } from '../db';

const crt = (n: number, per: number) => {
  if (!(per > 1)) return '';
  const c = Math.floor(n / per), l = Math.round((n - c * per) * 1000) / 1000;
  return c ? `${c} cr${l ? ` + ${l}` : ''}` : `${l} loose`;
};

/** Uttamam stock point Home: the products to pack for each auto before it comes in, from the orders taken in 7b (client 6-Dec-2026). */
export default function AutoPack({ lists, day, conf }: { lists: ReturnType<typeof autoPackLists>; day: number; conf: ReturnType<typeof ordersConfirmed> }) {
  const date = new Date(day).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  const withLines = lists.filter((a) => a.lines.length);
  const ahead = Math.round((new Date(day).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5);
  const tag = ahead === 0 ? 'Today' : ahead === 1 ? 'Tomorrow' : '';
  // shown only once ops / admin confirm the orders in 7b (client 6-Dec-2026); until then just "not yet confirmed"
  if (!conf || conf.changed) return (
    <View style={[s.card, s.row, { gap: 10, backgroundColor: '#FFF6E5', borderColor: '#F2D9A6' }]}>
      <Ionicons name="time-outline" size={22} color="#8A5A0B" />
      <View style={{ flex: 1 }}>
        <Text style={{ fontSize: 16, fontWeight: '800', color: '#8A5A0B' }}>{tag ? `${tag} · ` : ''}{date} order: not yet confirmed</Text>
        <Text style={s.sub}>{conf?.changed ? 'Orders were changed after they were confirmed. The packing list shows here again when ops / admin confirm them in 7b.'
          : 'The packing list for the autos shows here when ops / admin confirm the orders in 7b.'}</Text>
      </View>
    </View>
  );
  if (!withLines.length) return <Text style={s.sub}>{tag ? `${tag} · ` : ''}{date} order confirmed: nothing to pack for the autos.</Text>;
  return (
    <View style={{ gap: 8 }}>
      {withLines.map((a) => (
        <View key={a.route} style={[s.card, { gap: 4 }]}>
          <View style={s.row}>
            <Ionicons name="cube" size={20} color={C.blue} />
            <Text style={{ flex: 1, fontSize: 17, fontWeight: '800', color: C.ink }}>Pack for {a.route}</Text>
          </View>
          <Text style={[s.sub, { fontWeight: '700', color: C.blue }]}>{tag ? `${tag} · ` : ''}{date} order · confirmed {new Date(conf.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}{conf.by ? ` by ${conf.by}` : ''}</Text>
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
