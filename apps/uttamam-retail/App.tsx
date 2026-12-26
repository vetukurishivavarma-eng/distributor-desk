import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { closeDay, closedOn, count, dayKey, giveBack, isOwn, ownProduct, paise, receive, reopen, returnedQty, sale as makeSale, saleTotal, summary,
  type Op, type Payment, type Product, type Retail, type Sale } from './retail';
import { expo } from './app.json';
import { add, clearProblem, current, signIn, signOut, subscribe, sync, type View as Shop } from './sync';

const color = { bg: '#f5f4ee', panel: '#ffffff', ink: '#182a23', green: '#153d31', greenTint: '#e5f0e7', muted: '#53645c', line: '#dce4dc', rust: '#a23828', sand: '#fff2cd' };
const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const money = (amount: number) => rupees.format(amount / 100);
const priceInput = (amount: number) => (amount / 100).toFixed(2);
const when = (at: number) => new Date(at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const digits = (v: string) => v.replace(/[^0-9]/g, '');
const screens = [
  { name: 'Counter', icon: 'cart-outline' },
  { name: 'Stock', icon: 'cube-outline' },
  { name: 'Bills', icon: 'receipt-outline' },
  { name: 'Close day', icon: 'lock-closed-outline' },
] as const;
type Screen = typeof screens[number]['name'];
type Icon = keyof typeof Ionicons.glyphMap;

function Button({ text, icon, onPress, disabled, secondary }: { text: string; icon?: Icon; onPress: () => void; disabled?: boolean; secondary?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={text} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [s.button, secondary && s.secondary, disabled && s.disabled, pressed && { opacity: 0.8 }]}>
    {icon && <Ionicons name={icon} size={18} color={secondary ? color.green : '#fff'} />}
    <Text style={[s.buttonText, secondary && s.secondaryText]}>{text}</Text>
  </Pressable>;
}

function Field({ label, value, onChangeText, placeholder, numeric, secret }: { label: string; value: string; onChangeText: (value: string) => void; placeholder?: string; numeric?: boolean; secret?: boolean }) {
  return <View style={s.field}>
    <Text style={s.label}>{label}</Text>
    <TextInput accessibilityLabel={label} value={value} onChangeText={onChangeText} placeholder={placeholder}
      placeholderTextColor={color.muted} style={s.input} keyboardType={numeric ? 'decimal-pad' : 'default'} secureTextEntry={secret} autoCapitalize="none" autoCorrect={false} />
  </View>;
}

function Empty({ icon, title, detail }: { icon: Icon; title: string; detail?: string }) {
  return <View style={s.empty}>
    <View style={s.iconTile}><Ionicons name={icon} size={23} color={color.green} /></View>
    <Text style={s.productName}>{title}</Text>
    {detail && <Text style={[s.muted, { textAlign: 'center' }]}>{detail}</Text>}
  </View>;
}

function Qty({ label, value, onChangeText, placeholder, disabled }: { label: string; value: string; onChangeText: (v: string) => void; placeholder?: string; disabled?: boolean }) {
  return <TextInput accessibilityLabel={label} value={value} onChangeText={(v) => onChangeText(digits(v))} editable={!disabled} keyboardType="number-pad" selectTextOnFocus
    placeholder={placeholder ?? '—'} placeholderTextColor="#9aa8a0" style={[s.qty, !!value && s.qtyOn, disabled && s.disabled]} />;
}

function Groups({ all, on, pick }: { all: string[]; on: string; pick: (g: string) => void }) {
  if (all.length < 2) return null;
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 7 }}>
    {['', ...all].map((g) => <Pressable key={g} accessibilityRole="button" accessibilityState={{ selected: on === g }} onPress={() => pick(on === g ? '' : g)} style={[s.chip, on === g && { backgroundColor: color.green }]}>
      <Text style={{ color: on === g ? '#fff' : color.green, fontWeight: '700', fontSize: 13 }}>{g || 'All'}</Text></Pressable>)}
  </ScrollView>;
}
const More = ({ n }: { n: number }) => (n > LIMIT ? <Text style={s.muted}>Showing {LIMIT} of {n}. Search to find the rest.</Text> : null);

function Login() {
  const [user, setUser] = useState(''), [password, setPassword] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const go = async () => {
    setBusy(true); setError('');
    try { await signIn(user, password); } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };
  return <SafeAreaView style={s.safe}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.outer}><View style={[s.canvas, { maxWidth: 420, paddingTop: 60 }]}>
    <View style={s.brand}><View style={s.logo}><Ionicons name="storefront-outline" color="#fff" size={24} /></View><Text style={s.brandName}>Uttamam Retail</Text></View>
    <View style={s.panel}>
      <Field label="Username" value={user} onChangeText={setUser} />
      <Field label="Password" value={password} onChangeText={setPassword} secret />
      {!!error && <Text style={{ color: color.rust }}>{error}</Text>}
      <Button text={busy ? 'Logging in… (can take a minute)' : 'Log in'} icon="log-in-outline" disabled={busy || !user.trim() || !password} onPress={go} />
      <Text style={s.muted}>An admin makes this login in Distributor Desk: Users → Add a user → role “retail”.</Text>
    </View>
  </View></ScrollView></SafeAreaView>;
}

/** Milk first, then curd and paneer, ice cream, the rest by name. */
const rank = (g: string) => { const i = ['milk', 'curd & buttermilk', 'paneer', 'ice cream'].indexOf(g.toLowerCase()); return i < 0 ? 9 : i; };
const LIMIT = 60; // the list has over 1,400 products: show the first ones, search finds the rest

function RetailApp({ shop }: { shop: Shop }) {
  const { width } = useWindowDimensions(), wide = width >= 780;
  const { state } = shop;
  const [screen, setScreen] = useState<Screen>('Counter');
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [query, setQuery] = useState('');
  const [cart, setCart] = useState<Record<string, string>>({});
  const [payment, setPayment] = useState<Payment>('Cash');
  const [reference, setReference] = useState('');
  const [group, setGroup] = useState('');
  const [mode, setMode] = useState<'shelf' | 'receive' | 'count'>('shelf');
  const [came, setCame] = useState<Record<string, string>>({}), [shelf, setShelf] = useState<Record<string, string>>({});
  const [edit, setEdit] = useState<{ pid?: string; name: string; code: string; group: string; mrp: string; rate: string } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [back, setBack] = useState<{ sale: Sale; pid: string; qty: string; restock: boolean } | null>(null);
  const [opening, setOpening] = useState('0'), [counted, setCounted] = useState('');
  const lastTap = useRef(0);
  const now = Date.now(), day = dayKey(now), close = closedOn(state, now), locked = !!close;
  const daily = summary(state, day);
  const products = useMemo(() => [...state.products].sort((a, b) => rank(a.group) - rank(b.group) || a.group.localeCompare(b.group) || a.name.localeCompare(b.name)), [state.products]);
  const q = query.trim().toLowerCase();
  const inShop = products.filter((p) => p.stock !== 0);
  const onScreen = screen === 'Stock' && mode === 'receive' ? products : inShop; // what the category buttons offer
  const groups = [...new Set(onScreen.map((p) => p.group))];
  /** Every word typed must be in the name, code or category. No search: `usual` ones only. */
  const find = (usual: (p: Product) => boolean) => products.filter((p) => (!group || p.group === group) && (q ? q.split(/\s+/).every((w) => `${p.name} ${p.code} ${p.group}`.toLowerCase().includes(w)) : usual(p)));
  const forSale = find((p) => p.stock > 0 || !!cart[p.pid]);
  const forStock = find((p) => (mode === 'receive' ? !!group || p.stock !== 0 || rank(p.group) < 3 || !!came[p.pid] : p.stock !== 0 || !!shelf[p.pid]));
  const cartRows = products.filter((p) => Number(cart[p.pid]) > 0);
  const total = cartRows.reduce((t, p) => t + p.mrp * Number(cart[p.pid]), 0);
  const cameRows = products.filter((p) => Number(came[p.pid]) > 0), shelfRows = products.filter((p) => (shelf[p.pid] ?? '').trim() !== '');
  const sales = [...state.sales].reverse();

  /** Check the entry, save it on this phone, send it. A double tap is one entry. */
  const commit = (make: (state: Retail, at: number) => Op, text: string) => {
    if (Date.now() - lastTap.current < 500) return false;
    try { add(make(current().state, Date.now())); lastTap.current = Date.now(); setNotice({ text }); return true; }
    catch (e: any) { setNotice({ text: e.message ?? 'Not saved.', error: true }); return false; }
  };
  const go = (next: Screen) => { setScreen(next); setNotice(null); setQuery(''); setGroup(''); };
  let expected: number | null = null;
  try { expected = paise(opening) + daily.cash; } catch { /* still being typed */ }
  const n = shop.pending.size;
  const sent = n ? `${n} ${n === 1 ? 'entry' : 'entries'} waiting for internet` : shop.online === false ? `No internet · all sent ${when(shop.at)}` : shop.at ? 'All saved on the server' : 'Connecting…';

  return <SafeAreaView style={s.safe} edges={['top', 'bottom']}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.outer}>
      <View style={s.canvas}>
        <View style={s.header}>
          <View style={s.brand}>
            <View style={s.logo}><Ionicons name="storefront-outline" color="#fff" size={24} /></View>
            <View style={{ flexShrink: 1 }}><Text style={s.brandName}>Uttamam Retail</Text><Text style={[s.muted, (n > 0 || shop.online === false) && { color: color.rust }]}>{sent}</Text></View>
          </View>
          <View style={s.headerRight}>
            <Text style={s.muted}>{shop.user?.name}</Text>
            <Text style={[s.status, close && { backgroundColor: color.sand }]}>{close ? 'Day closed' : 'Day open'}</Text>
          </View>
        </View>

        <View style={s.nav} accessibilityRole="tablist">
          {screens.map((tab) => <Pressable key={tab.name} accessibilityRole="tab" accessibilityLabel={tab.name} accessibilityState={{ selected: screen === tab.name }}
            onPress={() => go(tab.name)} style={[s.tab, screen === tab.name && s.activeTab]}>
            <Ionicons name={tab.icon} size={18} color={color.green} />
            <Text style={[s.tabText, screen === tab.name && { fontWeight: '800' }]}>{tab.name}</Text>
          </Pressable>)}
        </View>

        {!!shop.problem && <Pressable accessibilityRole="alert" onPress={clearProblem} style={[s.notice, s.warning]}><Ionicons name="alert-circle-outline" size={21} color={color.rust} />
          <Text style={[s.muted, { flex: 1 }]}>{shop.problem} (tap to hide)</Text></Pressable>}
        {!!notice && <View accessibilityRole="alert" style={[s.notice, notice.error && s.warning]}>
          <Ionicons name={notice.error ? 'alert-circle-outline' : 'checkmark-circle-outline'} size={21} color={notice.error ? color.rust : color.green} />
          <Text style={[s.muted, { flex: 1 }]}>{notice.text}</Text>
        </View>}
        {shop.at > 0 && !state.products.length && <View style={[s.notice, s.warning]}><Text style={[s.muted, { flex: 1 }]}>The product list has not come from Distributor Desk yet. Check the internet.</Text></View>}

        {screen === 'Counter' && <>
          <Text style={s.heading}>Counter</Text>
          <View style={[s.columns, wide && s.wideColumns]}>
            <View style={[s.panel, { flex: wide ? 1 : undefined }]}>
              <Field label="Find by name or code" value={query} onChangeText={setQuery} placeholder="Search products" />
              <Groups all={groups} on={group} pick={setGroup} />
              {forSale.length ? forSale.slice(0, LIMIT).map((p) => <View key={p.pid} style={s.productRow}>
                <View style={s.mainText}><Text style={s.productName}>{p.name}</Text><Text style={[s.muted, Number(cart[p.pid]) > p.stock && { color: color.rust }]}>{p.mrp ? money(p.mrp) : 'No MRP'} · {p.stock} in stock</Text></View>
                <Qty label={`Packets: ${p.name}`} value={cart[p.pid] ?? ''} disabled={locked} onChangeText={(v) => setCart((c) => ({ ...c, [p.pid]: v }))} />
              </View>) : <Empty icon="cube-outline" title={q ? 'No matching products' : 'Nothing in stock'} detail={q ? 'Try another name or code.' : 'Enter what came to the shop first: Stock → Receive.'} />}
              <More n={forSale.length} />
            </View>
            <View style={[s.panel, wide && { width: 332 }]}>
              <Text style={s.title}>Current bill</Text>
              {cartRows.map((p) => <View key={p.pid} style={s.productRow}><Text style={s.mainText}>{p.name}</Text><Text style={s.muted}>{cart[p.pid]} × {money(p.mrp)}</Text><Text style={s.amount}>{money(p.mrp * Number(cart[p.pid]))}</Text></View>)}
              <View style={s.spread}><Text style={s.title}>Total</Text><Text style={s.total}>{money(total)}</Text></View>
              <View style={s.actions}>
                {(['Cash', 'UPI'] as const).map((mode) => <Button key={mode} text={mode} secondary={payment !== mode} icon={mode === 'Cash' ? 'cash-outline' : 'phone-portrait-outline'} onPress={() => setPayment(mode)} />)}
              </View>
              {payment === 'UPI' && <Field label="UPI reference (optional)" value={reference} onChangeText={setReference} />}
              <Button text="Record paid sale" icon="checkmark" disabled={locked || !cartRows.length} onPress={() => {
                if (commit((st, at) => makeSale(st, at, cart, payment, reference), `Saved sale of ${money(total)}.`)) { setCart({}); setReference(''); setPayment('Cash'); setQuery(''); }
              }} />
            </View>
          </View>
        </>}

        {screen === 'Stock' && <>
          <Text style={s.heading}>Stock</Text>
          <View style={s.actions}>
            {([['shelf', 'In the shop', 'cube-outline'], ['receive', 'Receive', 'download-outline'], ['count', 'Count', 'clipboard-outline']] as const).map(([m, text, icon]) =>
              <Button key={m} text={text} icon={icon} secondary={mode !== m} onPress={() => { setMode(m); setNotice(null); setQuery(''); setGroup(''); setEdit(null); }} />)}
          </View>
          <View style={s.panel}>
            {mode === 'receive' && <Text style={s.muted}>Type the packets that came to the shop, then save once.</Text>}
            {mode === 'count' && <Text style={s.muted}>Type what is on the shelf. Products left empty do not change.</Text>}
            <Field label="Find by name or code" value={query} onChangeText={setQuery} placeholder={`Search all ${products.length} products`} />
            <Groups all={groups} on={group} pick={setGroup} />
            {forStock.slice(0, LIMIT).map((p) => <View key={p.pid} style={s.productRow}>
              <View style={s.mainText}>
                <Text style={s.productName}>{p.name}</Text>
                <Text style={s.muted}>MRP {p.mrp ? money(p.mrp) : 'not known'} · {isOwn(p) ? 'cost' : 'retailer rate'} {money(p.rate)}{mode === 'shelf' ? '' : ` · ${p.stock} in stock`}</Text>
              </View>
              {mode === 'shelf' ? <>
                {isOwn(p) && <Button text="Edit" secondary disabled={locked} onPress={() => { setNotice(null); setEdit({ pid: p.pid, name: p.name, code: p.code, group: p.group, mrp: priceInput(p.mrp), rate: priceInput(p.rate) }); }} />}
                <Text style={[s.amount, p.stock < 0 && { color: color.rust }]}>{p.stock}</Text>
              </> : mode === 'receive' ? <Qty label={`Came: ${p.name}`} value={came[p.pid] ?? ''} disabled={locked} onChangeText={(v) => setCame((c) => ({ ...c, [p.pid]: v }))} />
                : <Qty label={`Counted: ${p.name}`} value={shelf[p.pid] ?? ''} disabled={locked} onChangeText={(v) => setShelf((c) => ({ ...c, [p.pid]: v }))} />}
            </View>)}
            {!forStock.length && <Empty icon="cube-outline" title={q ? 'No matching products' : 'Nothing in stock'} detail={q ? 'Not in Distributor Desk either? Add it below.' : 'Tap Receive to enter what came to the shop.'} />}
            <More n={forStock.length} />
          </View>
          {mode === 'receive' && cameRows.length > 0 && <View style={s.panel}>
            <Text style={s.title}>Came to the shop</Text>
            {cameRows.map((p) => <View key={p.pid} style={s.productRow}><Text style={s.mainText}>{p.name}</Text><Text style={s.amount}>{came[p.pid]}</Text></View>)}
            <View style={s.spread}><Text style={s.muted}>At the rates shown</Text><Text style={s.amount}>{money(cameRows.reduce((t, p) => t + p.rate * Number(came[p.pid]), 0))}</Text></View>
            <Button text="Add to stock" icon="checkmark" disabled={locked} onPress={() => { if (commit((st, at) => receive(st, at, came), 'Added to stock.')) { setCame({}); setQuery(''); } }} />
          </View>}
          {mode === 'count' && shelfRows.length > 0 && <View style={s.panel}>
            <Text style={s.title}>Counted</Text>
            {shelfRows.map((p) => { const d = Number(shelf[p.pid]) - p.stock; return <View key={p.pid} style={s.productRow}><Text style={s.mainText}>{p.name}</Text>
              <Text style={[s.amount, d < 0 && { color: color.rust }]}>{shelf[p.pid]}{d ? ` (${d > 0 ? `${d} extra` : `${-d} short`})` : ' (agrees)'}</Text></View>; })}
            <Button text="Save the count" icon="checkmark" disabled={locked} onPress={() => { if (commit((st, at) => count(st, at, shelf), 'Count saved.')) { setShelf({}); setQuery(''); } }} />
          </View>}
          {edit ? <View style={s.panel}>
            <Text style={s.title}>{edit.pid ? 'Edit product' : 'Product not in the list'}</Text>
            <Field label="Product name" value={edit.name} onChangeText={(name) => setEdit({ ...edit, name })} />
            <Field label="Category" value={edit.group} onChangeText={(v) => setEdit({ ...edit, group: v })} placeholder="Ice cream, Snacks…" />
            <View style={s.actions}>
              <View style={s.mainText}><Field label="MRP (₹)" value={edit.mrp} numeric onChangeText={(mrp) => setEdit({ ...edit, mrp })} /></View>
              <View style={s.mainText}><Field label="Your cost (₹)" value={edit.rate} numeric onChangeText={(rate) => setEdit({ ...edit, rate })} /></View>
            </View>
            <Field label="Code (optional)" value={edit.code} onChangeText={(code) => setEdit({ ...edit, code })} />
            <View style={s.actions}>
              <Button text="Save product" icon="checkmark" disabled={locked} onPress={() => { if (commit((st, at) => ownProduct(st, at, edit), edit.pid ? 'Product saved.' : 'Product saved. Now type its packets.')) { if (!edit.pid) { setMode('receive'); setGroup(''); setQuery(edit.name.trim()); } setEdit(null); } }} />
              <Button text="Cancel" secondary onPress={() => setEdit(null)} />
            </View>
          </View> : <Button text="Add a product not in the list" icon="add" secondary disabled={locked} onPress={() => { setNotice(null); setEdit({ name: query.trim(), code: '', group: group || '', mrp: '', rate: '' }); }} />}
          <Text style={s.muted}>Names, MRP and retailer rates come from Distributor Desk by themselves. Change them there, not here.</Text>
        </>}

        {screen === 'Bills' && <>
          <Text style={s.heading}>Bills</Text>
          <View style={s.panel}>
            {sales.length ? sales.map((x) => <View key={x.id} style={s.bill}>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: selected === x.id }} onPress={() => { setSelected(selected === x.id ? null : x.id); setBack(null); }} style={s.spread}>
                <View style={s.mainText}><Text style={s.productName}>{shop.pending.has(x.id) ? 'New bill · not sent yet' : `Bill ${x.no}`}</Text><Text style={s.muted}>{when(x.at)} · {x.payment}{x.reference ? ` · ${x.reference}` : ''}</Text></View>
                <View style={s.actions}><Text style={s.amount}>{money(saleTotal(x))}</Text><Ionicons name={selected === x.id ? 'chevron-up' : 'chevron-down'} size={18} color={color.green} /></View>
              </Pressable>
              {selected === x.id && x.lines.map((l) => {
                const gone = returnedQty(state, x.id, l.pid);
                return <View key={l.pid} style={s.productRow}>
                  <View style={s.mainText}><Text style={s.productName}>{l.name}</Text><Text style={s.muted}>{l.qty} × {money(l.mrp)}{gone ? ` · ${gone} returned` : ''}</Text></View>
                  <Button text="Return" secondary disabled={locked || gone >= l.qty} onPress={() => setBack({ sale: x, pid: l.pid, qty: '', restock: true })} />
                </View>;
              })}
              {back?.sale.id === x.id && <View style={s.inset}>
                <Text style={s.productName}>Return: {x.lines.find((l) => l.pid === back.pid)?.name}</Text>
                <Field label="Packets returned" numeric value={back.qty} onChangeText={(v) => setBack({ ...back, qty: digits(v) })} />
                <View style={s.actions}>
                  <Button text="Good: back to stock" secondary={!back.restock} onPress={() => setBack({ ...back, restock: true })} />
                  <Button text="Damaged" secondary={back.restock} onPress={() => setBack({ ...back, restock: false })} />
                </View>
                <Button text={`Record ${x.payment} refund`} disabled={locked} onPress={() => { if (commit((st, at) => giveBack(st, at, x.id, back.pid, back.qty, back.restock), 'Return and refund saved.')) setBack(null); }} />
              </View>}
            </View>) : <Empty icon="receipt-outline" title="No bills yet" detail="Counter sales show here for two months." />}
          </View>
        </>}

        {screen === 'Close day' && <>
          <Text style={s.heading}>Close day</Text>
          <View style={[s.columns, wide && s.wideColumns]}>
            <View style={[s.panel, { flex: wide ? 1 : undefined }]}>
              <Text style={s.title}>Today</Text>
              {([['Bills', String(daily.bills)], ['Cash after refunds', money(daily.cash)], ['UPI after refunds', money(daily.upi)], ['Refunds', money(daily.refunds)], ['Net sales', money(daily.net)], ['Gross profit', money(daily.margin)]])
                .map(([label, value]) => <View key={label} style={s.productRow}><Text style={s.mainText}>{label}</Text><Text style={s.amount}>{value}</Text></View>)}
              <Text style={s.muted}>Gross profit = MRP less the retailer rate, after returns.</Text>
            </View>
            <View style={[s.panel, wide && { width: 332 }]}>
              <Text style={s.title}>Cash drawer</Text>
              {close ? <>
                <Text style={s.muted}>Opening cash {money(close.opening)}</Text>
                <Text style={s.muted}>Expected cash {money(close.expected)}</Text>
                <Text style={s.muted}>Counted cash {money(close.counted)}</Text>
                <Text style={s.total}>Difference {money(close.counted - close.expected)}</Text>
                {shop.user?.role === 'admin' && <Button text="Open the day again" secondary icon="lock-open-outline" onPress={() => commit((_, at) => reopen(at), 'The day is open again.')} />}
              </> : <>
                <Field label="Opening cash (₹)" value={opening} onChangeText={setOpening} numeric />
                <Field label="Cash counted (₹)" value={counted} onChangeText={setCounted} numeric />
                {expected != null && <Text style={s.amount}>Expected cash {money(expected)}</Text>}
                <Text style={s.muted}>After closing, nothing more can be entered today. Only an admin can open the day again.</Text>
                <Button text="Close and save day" icon="lock-closed-outline" disabled={!counted.trim() || expected == null} onPress={() => { if (commit((st, at) => closeDay(st, at, opening, counted), 'The day is closed.')) setCounted(''); }} />
              </>}
            </View>
          </View>
          <Text style={s.muted}>Uttamam Retail {expo.version}</Text>
          <Button text="Log out" secondary icon="log-out-outline" onPress={() => { try { signOut(); } catch (e: any) { setNotice({ text: e.message, error: true }); } }} />
        </>}
      </View>
    </ScrollView>
  </SafeAreaView>;
}

function Main() {
  const shop = useSyncExternalStore(subscribe, current, current);
  useEffect(() => {
    if (!shop.loggedIn) return;
    void sync();
    const t = setInterval(() => { if (AppState.currentState !== 'background') void sync(); }, 60_000); // new bills and other phones' entries, while open
    const a = AppState.addEventListener('change', (st) => { if (st === 'active') void sync(); });
    return () => { clearInterval(t); a.remove(); };
  }, [shop.loggedIn]);
  return shop.loggedIn ? <RetailApp shop={shop} /> : <Login />;
}
export default function App() {
  return <SafeAreaProvider><Main /></SafeAreaProvider>;
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bg },
  outer: { flexGrow: 1, alignItems: 'center', paddingHorizontal: 16, paddingBottom: 40 },
  canvas: { width: '100%', maxWidth: 1100, gap: 16, paddingTop: 16 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 2 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 },
  logo: { width: 44, height: 44, borderRadius: 12, backgroundColor: color.green, alignItems: 'center', justifyContent: 'center' },
  brandName: { fontSize: 20, fontWeight: '800', color: color.ink },
  headerRight: { alignItems: 'flex-end', gap: 4 },
  status: { backgroundColor: color.greenTint, color: color.green, fontWeight: '700', fontSize: 12, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, overflow: 'hidden' },
  nav: { flexDirection: 'row', gap: 4, padding: 4, backgroundColor: '#e9eee6', borderRadius: 12 },
  tab: { flex: 1, paddingVertical: 10, alignItems: 'center', gap: 3, borderRadius: 8 },
  activeTab: { backgroundColor: color.panel },
  tabText: { color: color.green, fontSize: 12, fontWeight: '600' },
  heading: { fontSize: 29, fontWeight: '800', color: color.ink, letterSpacing: -0.5 },
  title: { fontSize: 19, fontWeight: '800', color: color.ink },
  columns: { gap: 14 },
  wideColumns: { flexDirection: 'row', alignItems: 'flex-start' },
  panel: { backgroundColor: color.panel, borderColor: color.line, borderWidth: 1, borderRadius: 14, padding: 16, gap: 12 },
  inset: { backgroundColor: color.greenTint, padding: 12, borderRadius: 8, gap: 8 },
  muted: { color: color.muted, fontSize: 13, lineHeight: 18 },
  label: { color: color.ink, fontWeight: '700', fontSize: 13 },
  field: { gap: 5 },
  input: { color: color.ink, backgroundColor: '#fbfcf9', borderColor: color.line, borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, minHeight: 42 },
  spread: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  productRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: 1, borderColor: color.line, paddingTop: 10, paddingBottom: 3 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 18, backgroundColor: color.greenTint },
  stockRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, borderTopWidth: 1, borderColor: color.line, paddingTop: 10 },
  bill: { borderBottomWidth: 1, borderColor: color.line, paddingBottom: 10, gap: 8 },
  productName: { color: color.ink, fontSize: 15, fontWeight: '700' },
  mainText: { flex: 1 },
  amount: { color: color.ink, fontSize: 14, fontWeight: '800', fontVariant: ['tabular-nums'] },
  total: { color: color.green, fontSize: 24, fontWeight: '800', fontVariant: ['tabular-nums'] },
  button: { paddingHorizontal: 12, paddingVertical: 9, gap: 5, borderRadius: 8, backgroundColor: color.green, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', minHeight: 42 },
  buttonText: { fontSize: 13, fontWeight: '800', color: '#fff' },
  secondary: { backgroundColor: color.greenTint },
  secondaryText: { color: color.green },
  disabled: { opacity: 0.42 },
  qty: { width: 76, textAlign: 'center', fontSize: 17, fontWeight: '800', color: color.ink, paddingVertical: 7, borderWidth: 1.5, borderRadius: 9, borderColor: color.line, backgroundColor: '#fbfcf9' },
  qtyOn: { borderColor: color.green, backgroundColor: color.greenTint },
  actions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  notice: { backgroundColor: color.greenTint, borderRadius: 9, padding: 10, flexDirection: 'row', alignItems: 'center', gap: 8 },
  warning: { backgroundColor: '#fae7df' },
  empty: { alignItems: 'center', gap: 5, paddingVertical: 16, paddingHorizontal: 8 },
  iconTile: { backgroundColor: color.greenTint, padding: 9, borderRadius: 10, marginBottom: 3 },
});
