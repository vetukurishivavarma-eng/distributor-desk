import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn, Sheet, useData } from '../ui';
import { dayText, inr } from '../logic';
import DateBar from './DateBar';
import { Chip } from './Retailers';

/**
 * Collection at one look (1.46.39, client 26-Dec-2026: "what retailers are giving, how it is reaching the bank … find the gaps",
 * "if I tap the dashboard in collection, I need to understand at a go"): what shops paid and how, who still holds it, what reached the
 * bank, and the money nobody can account for. Then, only what needs doing.
 */
export default function MoneyTrail({ navigation }: any) {
  const [d] = useData(() => { const day = db.workDay(); return { day, t: db.moneyTrail(day) }; });
  const [who, setWho] = useState<db.TrailDeposit | null>(null), [all, setAll] = useState(false), [more, setMore] = useState(false);
  const t = d.t, go = (to: string, p?: object) => navigation.navigate(to, p), dm = (x: number) => dayText(x).slice(0, 5);
  const ok = Math.abs(t.gap) < db.TRAIL_OK, edit = db.isOps();
  const num = (v: number, x: object = {}) => <Text style={[s.num, { width: 92, textAlign: 'right', fontSize: 14, color: C.ink }, x]}>{Math.abs(v) < 0.5 ? '—' : inr(Math.round(v))}</Text>;
  const Line = ({ name, a, b, big, tone, onPress }: { name: string; a: number; b: number; big?: boolean; tone?: string; onPress?: () => void }) => (
    <Pressable disabled={!onPress} onPress={onPress} accessibilityRole={onPress ? 'button' : undefined} style={[s.row, { gap: 6, paddingVertical: big ? 8 : onPress ? 8 : 3 }, big && { borderTopWidth: 1, borderColor: C.line }]}>
      <Text style={{ flex: 1, fontSize: big ? 15 : 14, fontWeight: big ? '800' : '500', color: tone ?? (big ? C.ink : onPress ? C.blue : C.sub), paddingLeft: big ? 0 : 12 }}>{name}{onPress ? ' ›' : ''}</Text>
      {num(a, { fontWeight: big ? '800' : '500', color: tone ?? C.ink })}{num(b, { fontWeight: big ? '800' : '500', color: tone ?? C.ink })}
    </Pressable>
  );
  const save = (from: string) => { try { db.setDepositFrom(who!.id, from); setWho(null); } catch (e: any) { setWho(null); Alert.alert('Not saved', e.message); } };
  const deps = all ? t.unnamed : t.unnamed.slice(0, 6), miss = more ? t.missing : t.missing.slice(0, 6);
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={s.pad}>
        <DateBar />
        <View style={[s.card, { gap: 4, borderWidth: 2, borderColor: ok ? C.green : C.red, backgroundColor: ok ? C.greenSoft : C.redSoft }]} accessibilityRole="summary">
          <Text style={[s.label, { color: ok ? C.green : C.red }]}>{ok ? 'All money is accounted for' : t.gap > 0 ? 'Gap: money not found' : 'Gap: bank has more than was entered'}</Text>
          {!ok && <Text style={[s.h1, { color: C.red }]}>{inr(Math.abs(Math.round(t.gap)))}</Text>}
          <Text style={[s.t, { fontSize: 14 }]}>{ok ? `Everything the shops paid is in the bank or with a person named below.${t.missing.length + t.unsaid.count + t.unnamed.length ? ' Some entries below still need a check.' : ''}` : t.gap > 0
            ? `Shops paid this by UPI, but no bank entry shows it${t.gapSince ? `. It started on ${dm(t.gapSince)}` : ''}. Either the bank entry was not typed, or the money is in another account.`
            : 'A shop payment was not entered, or a bank entry was typed twice.'}</Text>
        </View>

        <View style={[s.card, { gap: 0 }]}>
          <View style={[s.row, { gap: 6, paddingBottom: 4 }]}><Text style={[s.label, { flex: 1 }]}> </Text><Text style={[s.label, { width: 92, textAlign: 'right' }]}>{dm(d.day)}</Text><Text style={[s.label, { width: 92, textAlign: 'right' }]}>Since {dm(t.from)}</Text></View>
          {t.open !== 0 && <Line big name={`With people before ${dm(t.from)}`} a={0} b={t.open} />}
          <Line big name="1. Shops paid" a={t.today.paid} b={t.total.paid} onPress={() => go('WayShops')} />
          {t.ways.map((w) => <Line key={w.label} name={w.label} a={w.today} b={w.total} onPress={() => go('WayShops', { way: w.label })} />)}
          <Text style={[s.sub, { paddingLeft: 12, paddingBottom: 6 }]}>Tap a line to see its shops.</Text>
          <Line big name={t.direct.total > 0 ? '2. Reached the bank or GCMMF' : '2. Reached the bank'} a={t.today.bank + t.direct.today - t.back.today} b={t.total.bank + t.direct.total - t.back.total} tone={C.green} onPress={edit ? () => go('BankCheck') : undefined} />
          {t.direct.total > 0 && <Line name="Paid to GCMMF from people's accounts" a={t.direct.today} b={t.direct.total} />}
          {t.back.total > 0 && <Line name="Less: sent from the bank to people" a={-t.back.today} b={-t.back.total} />}
          <View style={[s.row, { gap: 6, paddingVertical: 8, borderTopWidth: 1, borderColor: C.line }]}>
            <Text style={{ flex: 1, fontSize: 15, fontWeight: '800', color: '#8A5A0B' }} onPress={edit ? () => go('CashHand') : undefined}>3. Still with people now{edit ? ' ›' : ''}</Text>{num(t.held, { fontWeight: '800', color: '#8A5A0B' })}
          </View>
          {t.people.map((p) => <View key={p.name} style={[s.row, { gap: 6, paddingVertical: 3 }]}>
            <Text style={{ flex: 1, fontSize: 14, color: C.sub, paddingLeft: 12 }}>{p.name}{p.amount <= -1 ? ' (gave more than was entered)' : p.old >= 1 && p.old < p.amount ? ` (${inr(Math.round(p.old))} from before)` : p.old >= 1 ? ' (all from before)' : ''}</Text>{num(p.amount, p.amount <= -1 ? { color: C.red } : {})}</View>)}
          <View style={[s.row, { gap: 6, paddingTop: 8, borderTopWidth: 1, borderColor: C.line }]}>
            <Text style={{ flex: 1, fontSize: 15, fontWeight: '800', color: ok ? C.green : C.red }}>Gap ({t.open ? 'before + ' : ''}1 − 2 − 3)</Text>{num(t.gap, { fontWeight: '800', color: ok ? C.green : C.red })}
          </View>
        </View>

        <View style={[s.card, { gap: 0 }]}>
          <Text style={s.h2}>Day by day</Text>
          <View style={[s.row, { gap: 6, paddingVertical: 6 }]}>{['Day', 'Paid', 'In bank', 'New gap'].map((h, i) => <Text key={h} style={[s.label, i ? { flex: 1, textAlign: 'right' } : { width: 48 }]}>{h}</Text>)}</View>
          {t.days.map((x) => { const bad = Math.abs(x.gap) >= db.TRAIL_OK; return (
            <View key={x.day} style={[s.row, { gap: 6, paddingVertical: 6, borderTopWidth: 1, borderColor: C.line }]}>
              <Text style={{ width: 48, fontSize: 14, color: C.ink }}>{dm(x.day)}</Text>
              {[x.paid, x.bank, x.gap].map((v, i) => <Text key={i} style={[s.num, { flex: 1, textAlign: 'right', fontSize: 14, fontWeight: i === 2 ? '800' : '500', color: i < 2 ? C.ink : bad ? (v > 0 ? C.red : C.green) : C.green }]}>
                {i === 2 && !bad ? '✓' : `${i === 2 && v < 0 ? '−' : ''}${inr(Math.abs(Math.round(v)))}`}</Text>)}
            </View>); })}
          <Text style={[s.sub, { paddingTop: 6 }]}>A gap on one day that comes back the next day (−) was only typed late.</Text>
        </View>

        {t.missing.length > 0 && <View style={[s.card, { gap: 0 }]}>
          <Text style={s.h2}>UPI to BOI, not seen in the bank ({t.missing.length})</Text>
          <Text style={s.sub}>Look for these in the BOI statement, or ask the shop for the UPI screenshot.</Text>
          {t.loose > 0 && <Text style={[s.sub, { color: '#8A5A0B' }]}>{inr(Math.round(t.loose))} came into the bank as a total for several shops, but equals no day's total here. Check these shops in the PhonePe Business payment list.</Text>}
          {miss.map((p) => <Pressable key={p.id} onPress={() => go('Retailer', { id: p.shopId })} accessibilityRole="button" style={[s.row, { paddingVertical: 8, borderTopWidth: 1, borderColor: C.line }]}>
            <View style={{ flex: 1 }}><Text style={[s.t, { fontSize: 15 }]} numberOfLines={1}>{p.shop}</Text><Text style={s.sub}>{dm(p.at)}{p.by ? ` · entered by ${p.by}` : ''}</Text></View>
            <Text style={[s.num, { fontWeight: '800', color: C.red }]}>{inr(p.amount)}</Text></Pressable>)}
          {t.missing.length > 6 && <Text onPress={() => setMore(!more)} style={{ color: C.blue, fontWeight: '700', paddingTop: 6 }}>{more ? 'Show less' : `Show all ${t.missing.length}`}</Text>}
        </View>}

        {t.unsaid.count > 0 && <View style={[s.card, { gap: 6 }]}>
          <Text style={s.h2}>UPI with no account ({t.unsaid.count})</Text>
          <Text style={s.sub}>{inr(Math.round(t.unsaid.amount))} in the last 7 days was entered only as “UPI”. Say which account each went to, so it can be followed.</Text>
          {edit && <Btn kind="ghost" icon="create-outline" title="Choose the account, shop by shop" onPress={() => go('MarkPayments')} />}
        </View>}

        {t.unnamed.length > 0 && <View style={[s.card, { gap: 0 }]}>
          <Text style={s.h2}>Bank entries: who sent it? ({t.unnamed.length})</Text>
          <Text style={s.sub}>Last 7 days. Until this is said, the app takes it off whoever holds the most.{edit ? ' Tap one to choose.' : ''}</Text>
          {deps.map((x) => <Pressable key={x.id} disabled={!edit} onPress={() => setWho(x)} accessibilityRole="button" accessibilityLabel={`Who sent ${x.amount}`} style={[s.row, { paddingVertical: 8, borderTopWidth: 1, borderColor: C.line }]}>
            <View style={{ flex: 1 }}><Text style={[s.t, { fontSize: 15 }]}>{dm(x.at)} · into {x.bank}</Text>{!!x.maybe && <Text style={[s.sub, { color: C.green }]}>Maybe {x.maybe} ({x.why})</Text>}</View>
            <Text style={[s.num, { fontWeight: '800' }]}>{inr(x.amount)}</Text>{edit && <Ionicons name="chevron-forward" size={16} color={C.sub} />}</Pressable>)}
          {t.unnamed.length > 6 && <Text onPress={() => setAll(!all)} style={{ color: C.blue, fontWeight: '700', paddingTop: 6 }}>{all ? 'Show less' : `Show all ${t.unnamed.length}`}</Text>}
        </View>}
      </ScrollView>
      <Sheet visible={!!who} onClose={() => setWho(null)} title={who ? `${inr(who.amount)} on ${dm(who.at)}: who sent it?` : ''}>
        <View style={[s.row, { flexWrap: 'wrap', gap: 8 }]}>
          {[...new Set([...(who?.maybe ? [who.maybe] : []), db.SHOPS_UPI, ...t.everyone])].map((n) => <Chip key={n} on={who?.maybe === n} text={n} onPress={() => save(n)} />)}
        </View>
        <Text style={s.sub}>“{db.SHOPS_UPI}” = shops paid it straight into the bank. A person = they deposited or sent the money they held.</Text>
      </Sheet>
    </SafeAreaView>
  );
}
