import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, TextInputProps, View, ViewStyle, ActivityIndicator, Modal, KeyboardAvoidingView, Keyboard, Alert, Platform, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { subscribe } from './db';

// Warm dairy palette: cream paper, deep ink-blue, butter accent. No default SaaS greys.
export const C = {
  bg: '#F6F1E7', card: '#FFFDF8', ink: '#1C2B33', sub: '#6A7479', line: '#E6DFD0',
  blue: '#1F4E79', blueSoft: '#E3ECF4', butter: '#E9A93A', butterSoft: '#FBEFD6',
  red: '#B4441C', redSoft: '#F8E3DA', green: '#2E7350', greenSoft: '#DFF0E5',
};

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: C.bg },
  pad: { padding: 16, gap: 12 },
  card: { backgroundColor: C.card, borderRadius: 16, padding: 14, borderWidth: 1, borderColor: C.line },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  // sizes raised in 1.11.0 (client: "hard to read")
  h1: { fontSize: 28, fontWeight: '800', color: C.ink, letterSpacing: -0.5 },
  h2: { fontSize: 18, fontWeight: '700', color: C.ink },
  t: { fontSize: 16, color: C.ink },
  sub: { fontSize: 14, color: C.sub },
  label: { fontSize: 13, fontWeight: '700', color: C.sub, textTransform: 'uppercase', letterSpacing: 0.6 },
  num: { fontVariant: ['tabular-nums'] },
});

/**
 * Re-run `load` when the screen comes into view, and on DB changes ONLY while it is in view. Screens left open underneath (the stack
 * keeps them) do not redo their queries on every sync: they catch up when you come back to them. (Battery: before 1.21.1 every open
 * screen recomputed on every change, every minute.)
 */
export function useData<T>(load: () => T, deps: unknown[] = []): [T, () => void] {
  const fn = useCallback(load, deps); // eslint-disable-line react-hooks/exhaustive-deps
  const [v, setV] = useState<T>(fn);
  const focused = useRef(false);
  const reload = useCallback(() => setV(fn()), [fn]);
  useFocusEffect(useCallback(() => { focused.current = true; reload(); return () => { focused.current = false; }; }, [reload]));
  useEffect(() => subscribe(() => { if (focused.current) reload(); }), [reload]);
  return [v, reload];
}

type BtnKind = 'primary' | 'butter' | 'ghost' | 'danger' | 'wa';
export function Btn({ title, icon, onPress, kind = 'primary', disabled, busy, style, small }:
  { title: string; icon?: keyof typeof Ionicons.glyphMap; onPress: () => void; kind?: BtnKind; disabled?: boolean; busy?: boolean; style?: ViewStyle; small?: boolean }) {
  const bg = { primary: C.blue, butter: C.butter, ghost: C.blueSoft, danger: C.redSoft, wa: '#1E8E4E' }[kind];
  const fg = { primary: '#fff', butter: C.ink, ghost: C.blue, danger: C.red, wa: '#fff' }[kind];
  return (
    <Pressable
      onPress={onPress} disabled={disabled || busy} accessibilityRole="button" accessibilityLabel={title}
      style={({ pressed }) => [{ backgroundColor: bg, borderRadius: 12, paddingVertical: small ? 9 : 14, paddingHorizontal: small ? 12 : 16, minHeight: small ? 38 : 50,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: disabled ? 0.45 : pressed ? 0.8 : 1 }, style]}>
      {busy ? <ActivityIndicator color={fg} /> : icon ? <Ionicons name={icon} size={small ? 16 : 19} color={fg} /> : null}
      <Text style={{ color: fg, fontWeight: '700', fontSize: small ? 14 : 16 }}>{title}</Text>
    </Pressable>
  );
}

export function Field({ label, ...p }: TextInputProps & { label?: string }) {
  return (
    <View style={{ gap: 5 }}>
      {label ? <Text style={s.label}>{label}</Text> : null}
      <TextInput placeholderTextColor="#9AA2A5" {...p}
        style={[{ backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, borderRadius: 12, paddingHorizontal: 13, paddingVertical: 12, fontSize: 17, color: C.ink }, p.style]} />
    </View>
  );
}

export function Search({ value, onChangeText, placeholder }: { value: string; onChangeText: (t: string) => void; placeholder: string }) {
  return (
    <View style={[s.row, { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: C.line, paddingHorizontal: 12 }]}>
      <Ionicons name="search" size={18} color={C.sub} />
      <TextInput value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor="#9AA2A5"
        style={{ flex: 1, paddingVertical: 12, fontSize: 17, color: C.ink }} />
      {value ? <Pressable onPress={() => onChangeText('')} hitSlop={10}><Ionicons name="close-circle" size={18} color={C.sub} /></Pressable> : null}
    </View>
  );
}

export function Pill({ text, tone = 'blue' }: { text: string; tone?: 'blue' | 'red' | 'green' | 'butter' }) {
  const [bg, fg] = { blue: [C.blueSoft, C.blue], red: [C.redSoft, C.red], green: [C.greenSoft, C.green], butter: [C.butterSoft, '#8A5A0B'] }[tone];
  return <Text style={{ backgroundColor: bg, color: fg, fontSize: 12, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 99, overflow: 'hidden' }}>{text}</Text>;
}

export function Empty({ icon, title, hint, children }: { icon: keyof typeof Ionicons.glyphMap; title: string; hint: string; children?: React.ReactNode }) {
  return (
    <View style={{ alignItems: 'center', padding: 32, gap: 10 }}>
      <View style={{ backgroundColor: C.butterSoft, borderRadius: 99, padding: 18 }}><Ionicons name={icon} size={34} color="#8A5A0B" /></View>
      <Text style={s.h2}>{title}</Text>
      <Text style={[s.sub, { textAlign: 'center' }]}>{hint}</Text>
      {children}
    </View>
  );
}

// ---- the website on a big screen: use the width (two columns) instead of one phone-wide column ----
/** True on the website when the window is at least `min` px wide (desktop, laptop, tablet across). Phones: always false. */
export function useWide(min = 900) { const w = useWindowDimensions().width; return Platform.OS === 'web' && w >= min; }
/** Cards side by side on a wide screen (`cols` per row; an odd last card takes the row), one under another on a phone. */
export function Grid({ children, cols = 2, gap = 12 }: { children: React.ReactNode; cols?: number; gap?: number }) {
  const wide = useWide();
  const items = React.Children.toArray(children).filter(Boolean);
  if (!wide) return <>{items}</>;
  const basis = `${Math.floor(100 / cols) - 4}%`;
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap, alignItems: 'flex-start' }}>
    {items.map((c, i) => <View key={i} style={{ flexBasis: basis as any, flexGrow: 1, minWidth: 0, gap }}>{c}</View>)}
  </View>;
}
/** Two columns on a wide screen (left a bit narrower), stacked on a phone. */
export function TwoCol({ left, right }: { left: React.ReactNode; right: React.ReactNode }) {
  const wide = useWide();
  if (!wide) return <>{left}{right}</>;
  return <View style={{ flexDirection: 'row', gap: 16, alignItems: 'flex-start' }}>
    <View style={{ flex: 1, minWidth: 0, gap: 12 }}>{left}</View>
    <View style={{ flex: 1.15, minWidth: 0, gap: 12 }}>{right}</View>
  </View>;
}

export function Sheet({ visible, onClose, title, children }: { visible: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  const bottom = useSafeAreaInsets().bottom; // keep the Save buttons above Android's navigation buttons
  const wide = useWide(700); // website on a big screen: a centred box, not a sheet across the whole width
  return (
    <Modal visible={visible} transparent animationType={wide ? 'fade' : 'slide'} onRequestClose={onClose}>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: wide ? 'center' : 'flex-end', backgroundColor: 'rgba(20,30,36,0.45)' }}>
        <Pressable style={wide ? StyleSheet.absoluteFill : { flex: 1 }} onPress={onClose} />
        <View style={[{ backgroundColor: C.bg, borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18, gap: 12, paddingBottom: 28 + bottom },
          wide && { width: '100%', maxWidth: 620, alignSelf: 'center', borderRadius: 18, paddingBottom: 22, maxHeight: '90%' as any }]}>
          <View style={[s.row, { justifyContent: 'space-between' }]}>
            <Text style={s.h2}>{title}</Text>
            <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close"><Ionicons name="close" size={24} color={C.sub} /></Pressable>
          </View>
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function Stat({ label, value, tone = C.ink, icon }: { label: string; value: string; tone?: string; icon: keyof typeof Ionicons.glyphMap }) {
  return (
    <View style={[s.card, { flex: 1, gap: 6 }]}>
      <View style={s.row}><Ionicons name={icon} size={15} color={C.sub} /><Text style={s.label}>{label}</Text></View>
      <Text style={[{ fontSize: 21, fontWeight: '800', color: tone }, s.num]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
    </View>
  );
}

/** Alert with Cancel / ok, as a promise (true = ok). */
export const ask = (title: string, msg: string, ok: string) => new Promise<boolean>((res) =>
  Alert.alert(title, msg, [{ text: 'Cancel', style: 'cancel', onPress: () => res(false) }, { text: ok, onPress: () => res(true) }],
    { cancelable: true, onDismiss: () => res(false) }));

/** The keyboard is up (website: hardly any height left): a screen with a list hides its fixed parts then, or no row is left to type in. */
export function useTyping() {
  const [up, setUp] = React.useState(false), { height } = useWindowDimensions();
  React.useEffect(() => { const a = Keyboard.addListener('keyboardDidShow', () => setUp(true)), b = Keyboard.addListener('keyboardDidHide', () => setUp(false)); return () => { a.remove(); b.remove(); }; }, []);
  return Platform.OS === 'web' ? height < 560 : up;
}
