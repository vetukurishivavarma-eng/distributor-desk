import React, { useCallback, useState } from 'react';
import { Alert, ScrollView, Text, View, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import * as cloud from '../cloud';
import { C, s, Btn, Field, Sheet, ask } from '../ui';
import * as db from '../db';
import { Chip } from './Retailers';

/**
 * Every entry that moved one product's stock, from the server (so it is everyone's entries, not only this phone's): GCMMF bills,
 * morning checks, final counts, bills to shops, returns, corrections, with who entered each one and the stock after it. Below: every
 * change made to those entries later (edited or deleted, by whom, what it was). Client 5-Dec-2026: "what is changing and who is
 * changing, everything should be recorded".
 */
type Entry = { at: number; type: string; qty: number; counted?: number | null; reason?: string; by: string; last_by?: string; shop?: string;
  morning?: Morning; after: number; entered_at?: number; note?: string; id: string };
/** A morning check in plain numbers (server/history.mjs morningParts); not there for a plain shelf count or from an older server. */
type Morning = { opening: number; received: number; adj: number; shelf: number; billed: number; returned: number; other: number; free: number };
type Change = { at: number; id: string; by: string; action: 'added' | 'changed' | 'deleted'; old: any; new: any };
type History = { product: { id: string; name: string; unit: string }; stock: number; opening: number; entries: Entry[]; changes: Change[] };

const time = (t: number) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
const date = (t: number) => new Date(t).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
const sign = (v: number) => (v > 0 ? `+${v}` : `${v}`);
const KIND: Record<string, string> = { recv: 'GCMMF bill (stock in)', get mcount() { return db.returnStock(); }, count: 'Final count', adj: 'Stock corrected', leak: 'Leaked packets / from GCMMF', bill: 'Bill',
  return: 'Return from shop', damage: 'Damaged (godown)' };
const what = (d: any) => (d ? `${KIND[d.kind] ?? d.kind}${d.counted != null ? (d.kind === 'mcount' && d.received_count != null ? ` · received ${d.received_count}, free after bills ${d.counted}` : ` · counted ${d.counted}`) : ` · ${sign(Number(d.qty))}`}` : '');

/** "On shelf 289 · already billed 127 · free 162", with how the shelf number is made up under it. */
function MorningLines({ m, short }: { m: Morning; short: number }) {
  const more = (v: number, name: string) => (v ? ` ${v > 0 ? '+' : '−'} ${name} ${Math.abs(v)}` : '');
  return (
    <>
      <Text style={s.t}>On shelf {m.shelf} · already billed {m.billed}{m.returned ? ` · returned ${m.returned}` : ''}{m.other ? ` · other ${sign(m.other)}` : ''} · <Text style={{ fontWeight: '800' }}>free {m.free}</Text></Text>
      <Text style={s.sub}>Shelf = last night {m.opening} + received {m.received}{more(m.adj, 'corrected')}</Text>
      {short !== 0 && <Text style={s.sub}>{Math.abs(short)} {short < 0 ? 'less' : 'more'} than the GCMMF bill and entries say</Text>}
    </>
  );
}

export default function StockHistory({ route }: any) {
  const { id, name } = route.params as { id: number; name: string };
  const [days, setDays] = useState(3);
  const [h, setH] = useState<History | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async (n = days) => {
    setBusy(true); setErr('');
    try { setH(await cloud.call<History>('GET', `/history/stock?product=${id}&days=${n}`)); }
    catch (e: any) { setErr(e.message ?? String(e)); } finally { setBusy(false); }
  }, [id, days]);
  useFocusEffect(useCallback(() => { load(); }, [load]));
  const list = h ? [...h.entries].reverse() : [];
  // admin: change or delete a count (the phone's copy; it syncs, then the history shows it)
  const [fix, setFix] = useState<Entry | null>(null);
  const [val, setVal] = useState('');
  const later = () => setTimeout(() => load(), 2500);
  const removeEntry = async (e: Entry) => {
    if (!(await ask(`Delete this ${KIND[e.type] ?? e.type}?`, 'The stock goes back to what the other entries say.', 'Delete'))) return;
    try { db.deleteCount(Number(e.id)); later(); } catch (x: any) { Alert.alert('Not deleted', x.message); }
  };
  const saveFix = () => {
    try { db.editCount(Number(fix!.id), Number(val)); setFix(null); later(); } catch (x: any) { Alert.alert('Not saved', x.message); }
  };
  let lastDay = '';
  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 10, paddingBottom: 40 }}>
        <View style={s.card}>
          <Text style={s.h2}>{h?.product.name ?? name} <Text style={s.sub}>{h?.product.unit ?? ''}</Text></Text>
          {h && <Text style={s.t}>Stock now (all phones): <Text style={{ fontWeight: '800', color: h.stock < 0 ? C.red : C.ink }}>{h.stock}</Text></Text>}
          <Text style={s.sub}>A final count is the stock: exactly what was counted. After {db.returnStock()}, the stock is what is free: packets on the shelf less the bills already made. Only entries after it change it.</Text>
        </View>
        <View style={[s.row, { flexWrap: 'wrap', gap: 6 }]}>
          {[1, 3, 7, 30].map((n) => <Chip key={n} on={days === n} text={n === 1 ? 'Today' : `${n} days`} onPress={() => { setDays(n); load(n); }} />)}
        </View>
        {busy && <ActivityIndicator color={C.blue} />}
        {err ? <View style={s.card}><Text style={{ color: C.red }}>{err}</Text><Text style={s.sub}>Needs internet: the history is kept on the server.</Text><Btn small title="Try again" icon="refresh" onPress={() => load()} /></View> : null}
        {h && !list.length && !busy && <Text style={s.sub}>Nothing entered for this product in this time.</Text>}
        {list.map((e, i) => {
          const day = date(e.at), head = day !== lastDay ? (lastDay = day) : null;
          const count = (e.type === 'count' || e.type === 'mcount') && (e.counted != null || !/from GCMMF$/.test(e.reason ?? ''));
          return (
            <View key={`${e.type}-${e.id}-${i}`}>
              {head && <Text style={[s.label, { marginTop: 6 }]}>{head}</Text>}
              <View style={[s.card, s.row, { paddingVertical: 9 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[s.t, { fontSize: 15 }]}>{e.type === 'mcount' && !count ? 'Typed with the GCMMF bill' : KIND[e.type] ?? e.type}{e.shop ? `: ${e.shop}` : ''}</Text>
                  <Text style={s.sub}>{time(e.entered_at ?? e.at)}{e.by ? ` · ${e.by}` : ''}{e.last_by && e.last_by !== e.by ? ` · last changed by ${e.last_by}` : ''}{e.reason ? ` · ${e.reason}` : ''}</Text>
                  {e.morning && <MorningLines m={e.morning} short={e.qty} />}
                  {count && !e.morning && e.counted != null && <Text style={s.sub}>Counted {e.counted}{e.qty ? ` · system was ${Math.round((e.counted - e.qty) * 1000) / 1000} (${e.qty > 0 ? `${e.qty} extra` : `${-e.qty} short`})` : ' · matched'}</Text>}
                  {e.note && <Text style={[s.sub, { color: '#8A5A0B' }]}>{e.note}{e.type === 'recv' ? ` (${sign(e.qty)})` : ''}</Text>}
                  {db.isAdmin() && (count || e.type === 'adj') && <View style={[s.row, { gap: 6, marginTop: 4 }]}>
                    {count && <Btn small kind="ghost" icon="create-outline" title={e.morning ? 'Change free stock' : 'Change count'} onPress={() => { setFix(e); setVal(String(e.counted ?? '')); }} />}
                    <Btn small kind="danger" icon="trash-outline" title="Delete" onPress={() => removeEntry(e)} />
                  </View>}
                </View>
                <View style={{ alignItems: 'flex-end', minWidth: 70 }}>
                  {!count && !e.note && <Text style={[s.t, s.num, { fontWeight: '700', color: e.qty < 0 ? C.red : C.green }]}>{sign(e.qty)}</Text>}
                  {count && <Text style={[s.t, s.num, { fontWeight: '700' }]}>{e.morning ? e.after : `= ${e.counted ?? e.after}`}</Text>}
                  <Text style={[s.sub, s.num]}>{e.morning ? 'free' : `stock ${e.after}`}</Text>
                </View>
              </View>
            </View>
          );
        })}
        {h && list.length > 0 && <Text style={s.sub}>Opening stock {days === 1 ? 'today' : `${days} days ago`}: {h.opening}</Text>}
        {h && h.changes.length > 0 && (
          <View style={[s.card, { gap: 6 }]}>
            <Text style={s.h2}>Changes to stock entries</Text>
            <Text style={s.sub}>Every time an entry was added, edited or deleted, from any phone.</Text>
            {[...h.changes].reverse().map((c, i) => (
              <View key={i} style={{ borderTopWidth: 1, borderColor: C.line, paddingTop: 6 }}>
                <Text style={s.t}>{c.action === 'added' ? 'Added' : c.action === 'deleted' ? 'Deleted' : 'Changed'} by {c.by || 'unknown'} · <Text style={s.sub}>{date(c.at)} {time(c.at)}</Text></Text>
                {c.action !== 'added' && <Text style={s.sub}>Was: {what(c.old)}</Text>}
                {c.action !== 'deleted' && <Text style={s.sub}>{c.action === 'added' ? '' : 'Now: '}{what(c.new)}</Text>}
              </View>
            ))}
          </View>
        )}
      </ScrollView>
      <Sheet visible={!!fix} onClose={() => setFix(null)} title={fix ? (fix.morning ? `${db.returnStock()}: free after bills` : `${KIND[fix.type]}: what was counted`) : ''}>
        {fix?.morning && <Text style={s.sub}>Not the packets on the shelf ({fix.morning.shelf}). Type what is left after the bills made before the check (now {fix.morning.free}).</Text>}
        <Field label={fix?.morning ? 'Free after bills (packets)' : 'Counted (packets)'} value={val} onChangeText={(v) => setVal(v.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" autoFocus />
        <Btn icon="checkmark" title="Save count" onPress={saveFix} />
      </Sheet>
    </SafeAreaView>
  );
}
