import React, { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import {
  STORE, closeStore, dayKey, initialRetail, paise, receive, recordReturn, recordSale, returnedQty, saleTotal, saveProduct, summary,
  type Payment, type Product, type Retail, type Sale,
} from './retail';
import { readRetail, writeRetail } from './storage';

const color = { bg: '#f5f4ee', panel: '#ffffff', ink: '#182a23', green: '#153d31', greenTint: '#e5f0e7', muted: '#53645c', line: '#dce4dc', rust: '#a23828', sand: '#fff2cd' };
const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const money = (amount: number) => rupees.format(amount / 100);
const priceInput = (amount: number) => (amount / 100).toFixed(2);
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

function Field({ label, value, onChangeText, placeholder, numeric }: { label: string; value: string; onChangeText: (value: string) => void; placeholder?: string; numeric?: boolean }) {
  return <View style={s.field}>
    <Text style={s.label}>{label}</Text>
    <TextInput accessibilityLabel={label} value={value} onChangeText={onChangeText} placeholder={placeholder}
      placeholderTextColor={color.muted} style={s.input} keyboardType={numeric ? 'decimal-pad' : 'default'} />
  </View>;
}

function Empty({ icon, title, detail }: { icon: Icon; title: string; detail?: string }) {
  return <View style={s.empty}>
    <View style={s.iconTile}><Ionicons name={icon} size={23} color={color.green} /></View>
    <Text style={s.productName}>{title}</Text>
    {detail && <Text style={[s.muted, { textAlign: 'center' }]}>{detail}</Text>}
  </View>;
}

function initial() {
  try {
    const raw = readRetail();
    if (!raw) return { state: initialRetail(), error: '' };
    const state = JSON.parse(raw) as Retail;
    if (state.version !== 1 || !state.stores?.some((store) => store.id === STORE) ||
        !Array.isArray(state.sales) || !Array.isArray(state.products) || !Array.isArray(state.returns) ||
        !Array.isArray(state.closes) || !Array.isArray(state.receipts) || !Number.isSafeInteger(state.nextId)) {
      throw new Error('Unrecognised store records.');
    }
    return { state, error: '' };
  } catch {
    return { state: initialRetail(), error: 'The saved store records could not be opened. Reload the app before entering any transactions.' };
  }
}

function RetailApp() {
  const { width } = useWindowDimensions();
  const wide = width >= 780;
  const [loaded] = useState(initial);
  const [state, setState] = useState(loaded.state);
  const current = useRef(state);
  const [screen, setScreen] = useState<Screen>('Counter');
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);
  const [query, setQuery] = useState('');
  const [cart, setCart] = useState<Record<number, number>>({});
  const billedCart = useRef<Record<number, number> | null>(null);
  const [payment, setPayment] = useState<Payment>('Cash');
  const [reference, setReference] = useState('');
  const [edit, setEdit] = useState<{ id?: number; name: string; code: string; mrp: string; wdRate: string } | null>(null);
  const [receipt, setReceipt] = useState<{ product: Product; qty: string } | null>(null);
  const [selectedBill, setSelectedBill] = useState<number | null>(null);
  const [returnForm, setReturnForm] = useState<{ sale: Sale; productId: number; qty: string; restock: boolean } | null>(null);
  const refundedForm = useRef<typeof returnForm>(null);
  const [opening, setOpening] = useState('0');
  const [counted, setCounted] = useState('');
  const now = Date.now(), day = dayKey(now);
  const close = state.closes.find((row) => row.storeId === STORE && row.day === day);
  const daily = summary(state, STORE, day);
  const products = state.products.filter((row) => row.storeId === STORE).sort((a, b) => a.name.localeCompare(b.name));
  const visible = products.filter((product) => `${product.name} ${product.code}`.toLowerCase().includes(query.trim().toLowerCase()));
  const cartRows = products.filter((product) => (cart[product.id] ?? 0) > 0);
  const itemCount = cartRows.reduce((sum, product) => sum + cart[product.id], 0);
  const total = cartRows.reduce((sum, product) => sum + product.mrp * cart[product.id], 0);
  const locked = !!close || !!loaded.error;
  const bills = state.sales.filter((row) => row.storeId === STORE).slice().reverse();
  const shop = state.stores.find((store) => store.id === STORE)!;

  const commit = (change: (state: Retail, at: number) => Retail, text: string) => {
    try {
      if (loaded.error) throw new Error(loaded.error);
      const next = change(current.current, Date.now());
      writeRetail(JSON.stringify(next));
      current.current = next;
      setState(next);
      setNotice({ text });
      return true;
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'Could not save the entry.', error: true });
      return false;
    }
  };
  const changeScreen = (next: Screen) => { setScreen(next); setNotice(null); setQuery(''); };
  const changeQty = (product: Product, diff: number) => {
    setCart((old) => ({ ...old, [product.id]: Math.min(product.stock, Math.max(0, (old[product.id] ?? 0) + diff)) }));
  };
  let expected: number | null = null;
  try { expected = paise(opening) + daily.cash; } catch { /* input still being typed */ }
  const addProduct = () => setEdit({ name: '', code: '', mrp: '', wdRate: '' });

  return <SafeAreaView style={s.safe} edges={['top', 'bottom']}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.outer}>
      <View style={s.canvas}>
        <View style={s.header}>
          <View style={s.brand}>
            <View style={s.logo}><Ionicons name="storefront-outline" color="#fff" size={24} /></View>
            <View><Text style={s.brandName}>{shop.name}</Text><Text style={s.muted}>Store 01 · Staff counter</Text></View>
          </View>
          <View style={s.headerRight}>
            <Text style={s.muted}>{new Date(now).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}</Text>
            <Text style={[s.status, close && { backgroundColor: color.sand }]}>{close ? 'Day closed' : 'Day open'}</Text>
          </View>
        </View>

        <View style={s.nav} accessibilityRole="tablist">
          {screens.map((tab) => <Pressable key={tab.name} accessibilityRole="tab" accessibilityLabel={tab.name} accessibilityState={{ selected: screen === tab.name }}
            onPress={() => changeScreen(tab.name)} style={[s.tab, screen === tab.name && s.activeTab]}>
            <Ionicons name={tab.icon} size={18} color={color.green} />
            <Text style={[s.tabText, screen === tab.name && { fontWeight: '800' }]}>{tab.name}</Text>
          </Pressable>)}
        </View>

        {!!(notice || loaded.error) && <View accessibilityRole="alert" style={[s.notice, (notice?.error || loaded.error) && s.warning]}>
          <Ionicons name={notice?.error || loaded.error ? 'alert-circle-outline' : 'checkmark-circle-outline'} size={21} color={notice?.error || loaded.error ? color.rust : color.green} />
          <Text style={[s.muted, { flex: 1 }]}>{loaded.error || notice?.text}</Text>
        </View>}

        {screen === 'Counter' && <>
          <Text style={s.heading}>Counter</Text>
          <View style={[s.columns, wide && s.wideColumns]}>
            <View style={[s.panel, { flex: 1 }]}>
              <View style={s.spread}><Text style={s.title}>Products</Text><Text style={s.muted}>{products.length} {products.length === 1 ? 'product' : 'products'}</Text></View>
              <Field label="Find by name or code" value={query} onChangeText={setQuery} placeholder="Search products" />
              {visible.length ? visible.map((product) => <View key={product.id} style={s.productRow}>
                <View style={s.mainText}><Text style={s.productName}>{product.name}</Text><Text style={s.muted}>{product.code} · {product.stock} in stock</Text></View>
                <Text style={s.amount}>{money(product.mrp)}</Text>
                <Button text="Add" icon="add" secondary disabled={locked || (cart[product.id] ?? 0) >= product.stock} onPress={() => changeQty(product, 1)} />
              </View>) : <Empty icon="cube-outline" title={products.length ? 'No matching products' : 'No products yet'} detail={products.length ? 'Try another name or code.' : 'Add products and receive stock before making the first bill.'} />}
              {!products.length && <Button text="Go to Stock" icon="arrow-forward" secondary onPress={() => changeScreen('Stock')} />}
            </View>
            <View style={[s.panel, wide && { width: 332 }]}>
              <View style={s.spread}><Text style={s.title}>Current bill</Text><Text style={s.muted}>{itemCount} {itemCount === 1 ? 'item' : 'items'}</Text></View>
              {cartRows.length ? cartRows.map((product) => <View key={product.id} style={s.productRow}>
                <View style={s.mainText}><Text style={s.productName}>{product.name}</Text><Text style={s.muted}>{money(product.mrp * cart[product.id])}</Text></View>
                <Pressable accessibilityRole="button" accessibilityLabel={`Remove one ${product.name}`} onPress={() => changeQty(product, -1)} style={s.step}><Ionicons name="remove" size={18} color={color.green} /></Pressable>
                <Text style={s.amount}>{cart[product.id]}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={`Add one ${product.name}`} disabled={locked || cart[product.id] >= product.stock} onPress={() => changeQty(product, 1)} style={s.step}><Ionicons name="add" size={18} color={color.green} /></Pressable>
              </View>) : <Empty icon="receipt-outline" title="Bill is empty" detail="Add products to start a sale." />}
              <View style={s.spread}><Text style={s.title}>Total</Text><Text style={s.total}>{money(total)}</Text></View>
              <View style={s.actions}>
                {(['Cash', 'UPI'] as const).map((mode) => <Button key={mode} text={mode} secondary={payment !== mode} icon={mode === 'Cash' ? 'cash-outline' : 'phone-portrait-outline'} onPress={() => setPayment(mode)} />)}
              </View>
              {payment === 'UPI' && <Field label="UPI reference (optional)" value={reference} onChangeText={setReference} />}
              <Button text="Record paid sale" icon="checkmark" disabled={locked || !cartRows.length} onPress={() => {
                if (billedCart.current === cart) return;
                if (commit((data, at) => recordSale(data, STORE, at, cart, payment, reference), `Saved sale of ${money(total)}.`)) {
                  billedCart.current = cart;
                  setCart({}); setReference(''); setPayment('Cash');
                }
              }} />
            </View>
          </View>
        </>}

        {screen === 'Stock' && <>
          <View style={s.spread}><Text style={s.heading}>Stock</Text><Button text="Add product" icon="add" disabled={locked} onPress={addProduct} /></View>
          {!!edit && <View style={s.panel}>
            <Text style={s.title}>{edit.id ? 'Edit product' : 'New product'}</Text>
            <Field label="Product name" value={edit.name} onChangeText={(name) => setEdit({ ...edit, name })} placeholder="Amul Taaza 500 ml" />
            <Field label="Product code" value={edit.code} onChangeText={(code) => setEdit({ ...edit, code })} placeholder="TAAZA500" />
            <View style={s.actions}>
              <View style={s.mainText}><Field label="Selling price (MRP ₹)" value={edit.mrp} numeric onChangeText={(mrp) => setEdit({ ...edit, mrp })} /></View>
              <View style={s.mainText}><Field label="Retailer WD rate (₹)" value={edit.wdRate} numeric onChangeText={(wdRate) => setEdit({ ...edit, wdRate })} /></View>
            </View>
            <View style={s.actions}>
              <Button text="Save product" icon="checkmark" disabled={locked} onPress={() => { if (commit((data, at) => saveProduct(data, STORE, at, edit), 'Product saved.')) setEdit(null); }} />
              <Button text="Cancel" secondary onPress={() => setEdit(null)} />
            </View>
          </View>}
          {!!receipt && <View style={s.panel}>
            <Text style={s.title}>Receive {receipt.product.name}</Text>
            <Field label="Packets received" value={receipt.qty} numeric onChangeText={(qty) => setReceipt({ ...receipt, qty })} />
            <View style={s.actions}>
              <Button text="Save receipt" icon="checkmark" disabled={locked} onPress={() => { if (commit((data, at) => receive(data, STORE, at, receipt.product.id, receipt.qty), 'Stock received.')) setReceipt(null); }} />
              <Button text="Cancel" secondary onPress={() => setReceipt(null)} />
            </View>
          </View>}
          <View style={s.panel}>
            <Field label="Find by name or code" value={query} onChangeText={setQuery} placeholder="Search stock" />
            {visible.length ? visible.map((product) => <View key={product.id} style={s.stockRow}>
              <View style={s.mainText}>
                <Text style={s.productName}>{product.name}</Text>
                <Text style={s.muted}>{product.code} · MRP {money(product.mrp)} · WD {money(product.wdRate)}</Text>
                <Text style={s.amount}>{product.stock} packets</Text>
              </View>
              <View style={s.actions}>
                <Button text="Edit" secondary disabled={locked} onPress={() => setEdit({ ...product, mrp: priceInput(product.mrp), wdRate: priceInput(product.wdRate) })} />
                <Button text="Receive" secondary icon="add" disabled={locked} onPress={() => setReceipt({ product, qty: '' })} />
              </View>
            </View>) : <Empty icon="cube-outline" title={products.length ? 'No matching products' : 'Stock is empty'} detail="Add a product or search by its name or code." />}
          </View>
        </>}

        {screen === 'Bills' && <>
          <Text style={s.heading}>Bills</Text>
          <View style={s.panel}>
            {bills.length ? bills.map((sale) => <View key={sale.id} style={s.bill}>
              <Pressable accessibilityRole="button" accessibilityState={{ expanded: selectedBill === sale.id }}
                onPress={() => { setSelectedBill(selectedBill === sale.id ? null : sale.id); setReturnForm(null); }} style={s.spread}>
                <View><Text style={s.productName}>Bill #{sale.id}</Text><Text style={s.muted}>{sale.day} · {sale.payment}{sale.reference ? ` · ${sale.reference}` : ''}</Text></View>
                <View style={s.actions}><Text style={s.amount}>{money(saleTotal(sale))}</Text><Ionicons name={selectedBill === sale.id ? 'chevron-up' : 'chevron-down'} size={18} color={color.green} /></View>
              </Pressable>
              {selectedBill === sale.id && sale.lines.map((line) => {
                const back = returnedQty(state, STORE, sale.id, line.productId);
                return <View key={line.productId} style={s.productRow}>
                  <View style={s.mainText}><Text style={s.productName}>{line.name}</Text><Text style={s.muted}>{line.qty} × {money(line.mrp)}{back ? ` · ${back} returned` : ''}</Text></View>
                  <Button text="Return" secondary disabled={locked || back >= line.qty} onPress={() => setReturnForm({ sale, productId: line.productId, qty: '', restock: true })} />
                </View>;
              })}
              {selectedBill === sale.id && returnForm?.sale.id === sale.id && <View style={s.inset}>
                <Text style={s.productName}>Return packets</Text>
                <Field label="Quantity returned" numeric value={returnForm.qty} onChangeText={(qty) => setReturnForm({ ...returnForm, qty })} />
                <View style={s.actions}>
                  <Button text="Restock good packets" secondary={!returnForm.restock} onPress={() => setReturnForm({ ...returnForm, restock: true })} />
                  <Button text="Damaged" secondary={returnForm.restock} onPress={() => setReturnForm({ ...returnForm, restock: false })} />
                </View>
                <Button text={`Record ${sale.payment} refund`} disabled={locked} onPress={() => {
                  if (refundedForm.current === returnForm) return;
                  if (commit((data, at) => recordReturn(data, STORE, at, sale.id, returnForm.productId, returnForm.qty, returnForm.restock), 'Return and refund recorded.')) {
                    refundedForm.current = returnForm;
                    setReturnForm(null);
                  }
                }} />
              </View>}
            </View>) : <Empty icon="receipt-outline" title="No bills yet" detail="Completed counter sales will appear here." />}
          </View>
        </>}

        {screen === 'Close day' && <>
          <Text style={s.heading}>Close day</Text>
          <View style={[s.columns, wide && s.wideColumns]}>
            <View style={[s.panel, { flex: 1 }]}>
              <Text style={s.title}>Sales summary</Text>
              {([
                ['Bills', String(daily.bills)], ['Cash after refunds', money(daily.cash)], ['UPI after refunds', money(daily.upi)],
                ['Refunds', money(daily.refunds)], ['Net sales', money(daily.net)], ['Gross profit', money(daily.margin)],
              ]).map(([label, value]) => <View key={label} style={s.productRow}><Text style={s.mainText}>{label}</Text><Text style={s.amount}>{value}</Text></View>)}
              <Text style={s.muted}>Gross profit uses MRP less the retailer WD rate saved on each bill, adjusted for returns.</Text>
            </View>
            <View style={[s.panel, wide && { width: 332 }]}>
              <Text style={s.title}>Cash drawer</Text>
              {close ? <>
                <Text style={s.muted}>Opening cash {money(close.opening)}</Text>
                <Text style={s.muted}>Expected cash {money(close.expected)}</Text>
                <Text style={s.muted}>Counted cash {money(close.counted)}</Text>
                <Text style={s.total}>Difference {money(close.counted - close.expected)}</Text>
              </> : <>
                <Field label="Opening cash (₹)" value={opening} onChangeText={setOpening} numeric />
                <Field label="Cash counted (₹)" value={counted} onChangeText={setCounted} numeric />
                {expected != null && <Text style={s.amount}>Expected cash {money(expected)}</Text>}
                <Text style={s.muted}>Closing locks sales, returns and receipts for today.</Text>
                <Button text="Close and save day" icon="lock-closed-outline" disabled={locked || !counted.trim() || expected == null}
                  onPress={() => commit((data, at) => closeStore(data, STORE, at, opening, counted), 'The store day is closed.')} />
              </>}
            </View>
          </View>
        </>}
      </View>
    </ScrollView>
  </SafeAreaView>;
}

export default function App() {
  return <SafeAreaProvider><RetailApp /></SafeAreaProvider>;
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
  step: { width: 32, height: 34, borderRadius: 7, backgroundColor: color.greenTint, alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  notice: { backgroundColor: color.greenTint, borderRadius: 9, padding: 10, flexDirection: 'row', alignItems: 'center', gap: 8 },
  warning: { backgroundColor: '#fae7df' },
  empty: { alignItems: 'center', gap: 5, paddingVertical: 16, paddingHorizontal: 8 },
  iconTile: { backgroundColor: color.greenTint, padding: 9, borderRadius: 10, marginBottom: 3 },
});
