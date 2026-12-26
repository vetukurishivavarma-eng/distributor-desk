import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { closeDay, closedOn, count, dayKey, differences, editProduct, giveBack, paise, reopen, returnedQty, sale as makeSale, saleTotal, summary, takeBill,
  type DeskBill, type Op, type Payment, type Retail, type Sale } from './retail';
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

/** A bill from the stock point: count, change what is short, take it into stock. */
function Incoming({ bill, locked, take }: { bill: DeskBill; locked: boolean; take: (got: Record<string, string>) => void }) {
  const [got, setGot] = useState<Record<string, string>>({});
  const short = bill.lines.some((l) => got[l.pid]?.trim() && Number(got[l.pid]) !== l.qty);
  return <View style={[s.panel, { backgroundColor: color.sand }]}>
    <View style={s.spread}><View style={s.mainText}><Text style={s.title}>From the stock point</Text><Text style={s.muted}>Billed {when(bill.at)} · {rupees.format(bill.total)}</Text></View>
      <Text style={s.label}>Received</Text></View>
    {bill.lines.map((l) => <View key={l.pid} style={s.productRow}>
      <View style={s.mainText}><Text style={s.productName}>{l.name}</Text><Text style={s.muted}>Billed {l.qty} · rate {money(l.rate)} · MRP {l.mrp ? money(l.mrp) : 'not known'}</Text></View>
      <Qty label={`Received: ${l.name}`} value={got[l.pid] ?? ''} placeholder={String(l.qty)} disabled={locked} onChangeText={(v) => setGot((g) => ({ ...g, [l.pid]: v }))} />
    </View>)}
    <Text style={s.muted}>Count the packets when they arrive. Type a number only where it is different from the bill.</Text>
    <Button text={short ? 'Take into stock as typed' : 'All received: take into stock'} icon="checkmark" disabled={locked} onPress={() => take(got)} />
  </View>;
}

function RetailApp({ shop }: { shop: Shop }) {
  const { width } = useWindowDimensions(), wide = width >= 780;
  const { state, bills: deskBills } = shop;
  const [screen, setScreen] = useState<Screen>('Counter');
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [query, setQuery] = useState('');
  const [cart, setCart] = useState<Record<string, string>>({});
  const [payment, setPayment] = useState<Payment>('Cash');
  const [reference, setReference] = useState('');
  const [edit, setEdit] = useState<{ id?: string; name: string; code: string; mrp: string; rate: string } | null>(null);
  const [counting, setCounting] = useState<{ id: string; qty: string } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [back, setBack] = useState<{ sale: Sale; pid: string; qty: string; restock: boolean } | null>(null);
  const [opening, setOpening] = useState('0'), [counted, setCounted] = useState('');
  const lastTap = useRef(0);
  const now = Date.now(), day = dayKey(now), close = closedOn(state, now), locked = !!close;
  const daily = summary(state, day);
  const products = [...state.products].sort((a, b) => a.name.localeCompare(b.name));
  const q = query.trim().toLowerCase();
  const match = (p: { name: string; code: string }) => `${p.name} ${p.code}`.toLowerCase().includes(q);
  const forSale = products.filter((p) => match(p) && (q || p.stock > 0 || cart[p.id]));
  const cartRows = products.filter((p) => Number(cart[p.id]) > 0);
  const total = cartRows.reduce((t, p) => t + p.mrp * Number(cart[p.id]), 0);
  const waiting = deskBills.filter((b) => b.lines.length && !state.received.some((r) => r.billId === b.id));
  const wrong = shop.at ? differences(state, deskBills, shop.billsFrom) : [];
  const sales = [...state.sales].reverse();

  /** Check the entry, save it on this phone, send it. A double tap is one entry. */
  const commit = (make: (state: Retail, at: number) => Op, text: string) => {
    if (Date.now() - lastTap.current < 500) return false;
    try { add(make(current().state, Date.now())); lastTap.current = Date.now(); setNotice({ text }); return true; }
    catch (e: any) { setNotice({ text: e.message ?? 'Not saved.', error: true }); return false; }
  };
  const go = (next: Screen) => { setScreen(next); setNotice(null); setQuery(''); };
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
            <View style={{ flexShrink: 1 }}><Text style={s.brandName}>{shop.shop || 'Uttamam Retail'}</Text><Text style={[s.muted, (n > 0 || shop.online === false) && { color: color.rust }]}>{sent}</Text></View>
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
            <Text style={[s.tabText, screen === tab.name && { fontWeight: '800' }]}>{tab.name}{tab.name === 'Stock' && waiting.length ? ` (${waiting.length})` : ''}</Text>
          </Pressable>)}
        </View>

        {!!shop.problem && <Pressable accessibilityRole="alert" onPress={clearProblem} style={[s.notice, s.warning]}><Ionicons name="alert-circle-outline" size={21} color={color.rust} />
          <Text style={[s.muted, { flex: 1 }]}>{shop.problem} (tap to hide)</Text></Pressable>}
        {!!notice && <View accessibilityRole="alert" style={[s.notice, notice.error && s.warning]}>
          <Ionicons name={notice.error ? 'alert-circle-outline' : 'checkmark-circle-outline'} size={21} color={notice.error ? color.rust : color.green} />
          <Text style={[s.muted, { flex: 1 }]}>{notice.text}</Text>
        </View>}
        {!shop.shop && shop.at > 0 && <View style={[s.notice, s.warning]}><Text style={[s.muted, { flex: 1 }]}>Not linked yet: in Distributor Desk an admin opens this shop under Retailers and taps “Link to the Uttamam Retail app”.</Text></View>}
        {waiting.length > 0 && screen === 'Counter' && <Pressable onPress={() => go('Stock')} style={[s.notice, { backgroundColor: color.sand }]}><Ionicons name="cube-outline" size={21} color={color.green} />
          <Text style={[s.productName, { flex: 1 }]}>{waiting.length} stock point {waiting.length === 1 ? 'bill' : 'bills'} to receive ›</Text></Pressable>}

        {screen === 'Counter' && <>
          <Text style={s.heading}>Counter</Text>
          <View style={[s.columns, wide && s.wideColumns]}>
            <View style={[s.panel, { flex: wide ? 1 : undefined }]}>
              <Field label="Find by name or code" value={query} onChangeText={setQuery} placeholder="Search products" />
              {forSale.length ? forSale.map((p) => <View key={p.id} style={s.productRow}>
                <View style={s.mainText}><Text style={s.productName}>{p.name}</Text><Text style={[s.muted, Number(cart[p.id]) > p.stock && { color: color.rust }]}>{p.mrp ? money(p.mrp) : 'No MRP'} · {p.stock} in stock</Text></View>
                <Qty label={`Packets: ${p.name}`} value={cart[p.id] ?? ''} disabled={locked} onChangeText={(v) => setCart((c) => ({ ...c, [p.id]: v }))} />
              </View>) : <Empty icon="cube-outline" title={q ? 'No matching products' : 'Nothing in stock'} detail={q ? 'Try another name or code.' : 'Stock comes in when you receive a stock point bill.'} />}
            </View>
            <View style={[s.panel, wide && { width: 332 }]}>
              <Text style={s.title}>Current bill</Text>
              {cartRows.map((p) => <View key={p.id} style={s.productRow}><Text style={s.mainText}>{p.name}</Text><Text style={s.muted}>{cart[p.id]} × {money(p.mrp)}</Text><Text style={s.amount}>{money(p.mrp * Number(cart[p.id]))}</Text></View>)}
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
          <View style={s.spread}><Text style={s.heading}>Stock</Text><Button text="Check for bills" icon="refresh" secondary onPress={() => void sync()} /></View>
          {waiting.map((b) => <Incoming key={b.id} bill={b} locked={locked} take={(got) => commit((st, at) => takeBill(st, at, b, got), 'Taken into stock.')} />)}
          {wrong.length > 0 && <View style={[s.panel, { borderColor: color.rust }]}>
            <Text style={s.title}>Does not agree with the stock point</Text>
            {wrong.map((w, i) => <Text key={i} style={s.muted}>• {w.text}</Text>)}
            <Text style={s.muted}>Tell the stock point: when they correct the bill, this goes away. If their bill is right, count that product below.</Text>
          </View>}
          {!!edit && <View style={s.panel}>
            <Text style={s.title}>{edit.id ? 'Edit product' : 'Product from another supplier'}</Text>
            <Field label="Product name" value={edit.name} onChangeText={(name) => setEdit({ ...edit, name })} />
            <Field label="Product code" value={edit.code} onChangeText={(code) => setEdit({ ...edit, code })} />
            <View style={s.actions}>
              <View style={s.mainText}><Field label="Selling price (MRP ₹)" value={edit.mrp} numeric onChangeText={(mrp) => setEdit({ ...edit, mrp })} /></View>
              <View style={s.mainText}><Field label="Your cost (₹)" value={edit.rate} numeric onChangeText={(rate) => setEdit({ ...edit, rate })} /></View>
            </View>
            <View style={s.actions}>
              <Button text="Save product" icon="checkmark" disabled={locked} onPress={() => { if (commit((st, at) => editProduct(st, at, edit), 'Product saved.')) setEdit(null); }} />
              <Button text="Cancel" secondary onPress={() => setEdit(null)} />
            </View>
          </View>}
          <View style={s.panel}>
            <Field label="Find by name or code" value={query} onChangeText={setQuery} placeholder="Search stock" />
            {products.filter(match).map((p) => <View key={p.id} style={s.stockRow}>
              <View style={s.mainText}>
                <Text style={s.productName}>{p.name}</Text>
                <Text style={s.muted}>{p.code} · MRP {p.mrp ? money(p.mrp) : 'not known'} · cost {money(p.rate)}</Text>
                <Text style={[s.amount, p.stock < 0 && { color: color.rust }]}>{p.stock} packets</Text>
              </View>
              {counting?.id === p.id ? <View style={s.actions}>
                <Qty label={`Counted: ${p.name}`} value={counting.qty} onChangeText={(qty) => setCounting({ id: p.id, qty })} />
                <Button text="Save count" disabled={!counting.qty} onPress={() => { if (commit((st, at) => count(st, at, p.id, counting.qty), `${p.name}: counted ${counting.qty}.`)) setCounting(null); }} />
                <Button text="Cancel" secondary onPress={() => setCounting(null)} />
              </View> : <View style={s.actions}>
                <Button text="Edit" secondary disabled={locked} onPress={() => { setNotice(null); setEdit({ id: p.id, name: p.name, code: p.code, mrp: priceInput(p.mrp), rate: priceInput(p.rate) }); }} />
                <Button text="Count" secondary disabled={locked} onPress={() => setCounting({ id: p.id, qty: '' })} />
              </View>}
            </View>)}
            {!products.length && <Empty icon="cube-outline" title="Stock is empty" detail="Products come by themselves with the first stock point bill." />}
          </View>
          <Button text="Add a product from another supplier" icon="add" secondary disabled={locked} onPress={() => setEdit({ name: '', code: '', mrp: '', rate: '' })} />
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
              <Text style={s.muted}>Gross profit = MRP less the stock point's rate, after returns.</Text>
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
