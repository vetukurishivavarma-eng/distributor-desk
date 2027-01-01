import React from 'react';
import { Linking, Platform, ScrollView, Share, Text, View } from 'react-native';
import * as db from '../db';
import { C, s, Btn, useData } from '../ui';
import { dailyReportText } from '../logic';
import DateBar from './DateBar';

/** WhatsApp opens with the message ready; the person picks the group and presses send (WhatsApp lets no app post to a group by itself). */
async function send(text: string) {
  const url = `${Platform.OS === 'web' ? 'https://wa.me/' : 'whatsapp://send'}?text=${encodeURIComponent(text)}`;
  try { await Linking.openURL(url); } catch { Share.share({ message: text }).catch(() => {}); }
}
const bold = (t: string) => t.split(/(\*[^*\n]+\*)/).map((x, i) => (/^\*.+\*$/.test(x) ? <Text key={i} style={{ fontWeight: '800' }}>{x.slice(1, -1)}</Text> : x));

/** The daily report (1-Jan-2027): what will be sent, word for word, for the staff group and for the owners. */
export default function SendReport() {
  const [d] = useData(() => (db.isOps() ? db.dailyReport(db.workDay()) : null));
  if (!d) return <ScrollView style={s.screen} contentContainerStyle={s.pad}><Text style={s.t}>Only the office can send the daily report.</Text></ScrollView>;
  const box = (title: string, sub: string, kind: 'staff' | 'owners') => { const text = dailyReportText(kind, d); return (
    <View style={[s.card, { gap: 8 }, kind === 'owners' && { borderWidth: 2, borderColor: C.red }]}>
      <Text style={s.h2}>{title}</Text>
      <Text style={[s.sub, kind === 'owners' && { color: C.red, fontWeight: '700' }]}>{sub}</Text>
      <View style={{ backgroundColor: '#E9F7DF', borderRadius: 10, padding: 12 }}><Text selectable style={[s.t, { fontSize: 14 }]}>{bold(text)}</Text></View>
      <Btn icon="logo-whatsapp" title={kind === 'owners' ? 'Send to owners' : 'Send to staff group'} onPress={() => send(text)} />
    </View>); };
  return (
    <ScrollView style={s.screen} contentContainerStyle={s.pad}>
      <DateBar />
      {!d.final && <View style={[s.card, { backgroundColor: C.butterSoft }]}><Text style={[s.t, { color: '#8A5A0B', fontWeight: '700' }]}>The final count is not saved for this day. Send after it is saved; the message says so if you send now.</Text></View>}
      <Text style={s.sub}>WhatsApp opens with the message. Choose the group there and press send. You can change the words in WhatsApp before sending.</Text>
      {box('1. Staff group', 'No profit, no balances.', 'staff')}
      {box('2. Owners only', 'Has profit and balances: do not send to the staff group.', 'owners')}
    </ScrollView>
  );
}
