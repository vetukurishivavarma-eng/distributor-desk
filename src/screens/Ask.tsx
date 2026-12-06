import React, { useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { C, s } from '../ui';
import * as cloud from '../cloud';

type Step = cloud.AskStep;
type Turn = { q: string; a: string; steps: Step[]; model?: string; at?: number; error?: boolean };

const IDEAS = [
  "What was yesterday's profit and why?",
  'Which shops owe the most money?',
  'Top 10 products sold this month by profit',
  'How much diesel did we spend this month?',
  'Compare this week with last week',
  'Which products had stock short this week?',
];

const LABEL: Record<string, string> = { run_sql: 'Looked up the data', day_tally: 'Day tally', period_tally: 'Week / month tally', shop_dues: 'Shop dues' };

/** Ask about the business (admin): answered on the server from the LIVE database by a free open-source AI (read-only look-ups). */
export default function Ask() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const scroll = useRef<ScrollView>(null);

  const go = async (text = q) => {
    const question = text.trim();
    if (!question || busy) return;
    setQ(''); setBusy(true);
    try {
      const r = await cloud.aiAsk(question, turns.filter((t) => !t.error).map(({ q, a }) => ({ q, a })));
      setTurns((t) => [...t, { q: question, a: r.answer, steps: r.steps, model: r.model, at: r.at }]);
    } catch (e: any) {
      setTurns((t) => [...t, { q: question, a: e?.message ?? String(e), steps: [], error: true }]);
    } finally {
      setBusy(false);
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    }
  };

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView ref={scroll} contentContainerStyle={[s.pad, { maxWidth: 860, width: '100%', alignSelf: 'center' }]} keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}>
          {!turns.length && !busy && (
            <View style={[s.card, { gap: 8 }]}>
              <Text style={s.h2}>Ask about your business</Text>
              <Text style={s.sub}>Ask in plain words. A free open-source AI looks the answer up in the live server data (everyone's entries, up to the moment you ask). It can only read, never change anything, and uses the same numbers as the Tally screen.</Text>
              <View style={{ gap: 8, marginTop: 4 }}>
                {IDEAS.map((t) => (
                  <Pressable key={t} onPress={() => go(t)} accessibilityRole="button"
                    style={({ pressed }) => [{ borderWidth: 1, borderColor: C.line, borderRadius: 12, padding: 12, backgroundColor: pressed ? C.blueSoft : '#fff' }]}>
                    <Text style={[s.t, { color: C.blue, fontWeight: '600' }]}>{t}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}

          {turns.map((t, i) => (
            <View key={i} style={{ gap: 8 }}>
              <View style={{ alignSelf: 'flex-end', maxWidth: '88%', backgroundColor: C.blue, borderRadius: 14, paddingVertical: 10, paddingHorizontal: 14 }}>
                <Text style={{ color: '#fff', fontSize: 16 }}>{t.q}</Text>
              </View>
              <View style={[s.card, { gap: 6, borderColor: t.error ? '#F0C9B8' : C.line, backgroundColor: t.error ? C.redSoft : '#fff' }]}>
                <Text selectable style={[s.t, { fontSize: 16, lineHeight: 23, color: t.error ? C.red : C.ink }]}>{tidy(t.a)}</Text>
                {t.steps.length > 0 && (
                  <Pressable onPress={() => setOpen(open === i ? null : i)} hitSlop={6}>
                    <Text style={[s.sub, { color: C.blue }]}>{open === i ? 'Hide how it was found' : `How it was found (${t.steps.length} look-up${t.steps.length === 1 ? '' : 's'})`}</Text>
                  </Pressable>
                )}
                {open === i && t.steps.map((st, j) => (
                  <View key={j} style={{ borderTopWidth: 1, borderColor: C.line, paddingTop: 6 }}>
                    <Text style={[s.sub, { fontWeight: '700' }]}>{LABEL[st.tool] ?? st.tool}{st.rows != null ? ` · ${st.rows} row${st.rows === 1 ? '' : 's'}` : ''}{st.error ? ' · failed' : ''}</Text>
                    <Text selectable style={[s.sub, { fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 12 }]}>{show(st)}</Text>
                    {st.error && <Text style={[s.sub, { color: C.red }]}>{st.error}</Text>}
                  </View>
                ))}
                {t.at && <Text style={[s.sub, { fontSize: 12 }]}>From the live server data at {new Date(t.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}{open === i && t.model ? ` · ${t.model}` : ''}</Text>}
              </View>
            </View>
          ))}

          {busy && (
            <View style={[s.card, s.row, { gap: 10 }]}>
              <ActivityIndicator color={C.blue} />
              <Text style={s.sub}>Looking it up in the live server data…</Text>
            </View>
          )}
        </ScrollView>

        <View style={[s.row, { padding: 10, gap: 8, borderTopWidth: 1, borderColor: C.line, backgroundColor: '#fff' }]}>
          <TextInput value={q} onChangeText={setQ} placeholder="Ask a question…" placeholderTextColor={C.sub} multiline
            onSubmitEditing={() => go()} blurOnSubmit returnKeyType="send" editable={!busy}
            style={{ flex: 1, fontSize: 16, color: C.ink, borderWidth: 1, borderColor: C.line, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, maxHeight: 120 }} />
          <Pressable onPress={() => go()} disabled={!q.trim() || !!busy} accessibilityRole="button" accessibilityLabel="Send"
            style={{ width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: !q.trim() || busy ? C.line : C.blue }}>
            <Ionicons name="send" size={20} color="#fff" />
          </Pressable>
          {turns.length > 0 && !busy && (
            <Pressable onPress={() => { setTurns([]); setOpen(null); }} accessibilityRole="button" accessibilityLabel="New conversation" hitSlop={6}>
              <Ionicons name="refresh" size={24} color={C.sub} />
            </Pressable>
          )}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** Markdown-ish answer to plain text: **bold** and headings markers dropped (tables stay readable as text). */
const tidy = (a: string) => a.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#{1,4}\s*/gm, '').replace(/^\s*[-*]\s+/gm, '• ').trim();

function show(st: Step) {
  try {
    const a = JSON.parse(st.args || '{}');
    return st.tool === 'run_sql' ? String(a.sql ?? '') : Object.entries(a).map(([k, v]) => `${k}: ${v}`).join(', ') || '(all)';
  } catch { return st.args; }
}
