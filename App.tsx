import React, { useEffect, useState } from 'react';
import { NavigationContainer, DefaultTheme } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAvoidingView, Platform, Text, ViewStyle } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { C } from './src/ui';
import Retailers from './src/screens/Retailers';
import Retailer from './src/screens/Retailer';
import Products from './src/screens/Products';
import NewOrder from './src/screens/NewOrder';
import ShelfStock from './src/screens/ShelfStock';
import LiveMap from './src/screens/LiveMap';
import PickLocation from './src/screens/PickLocation';
import GcmmfAccount from './src/screens/GcmmfAccount';
import BankCheck, { BankImport } from './src/screens/BankCheck';
import Balances from './src/screens/Balances';
import StatementMatch from './src/screens/StatementMatch';
import ProfitHow from './src/screens/ProfitHow';
import BookProfit from './src/screens/BookProfit';
import Suppliers from './src/screens/Suppliers';
import BusinessAsOf from './src/screens/BusinessAsOf';
import LoadRiders from './src/screens/LoadRiders';
import Dues from './src/screens/Dues';
import Requests from './src/screens/Requests';
import Indent from './src/screens/Indent';
import StockSale from './src/screens/StockSale';
import StockPointDay from './src/screens/StockPointDay';
import PasteOrders from './src/screens/PasteOrders';
import StockHistory from './src/screens/StockHistory';
import RoutePlan from './src/screens/RoutePlan';
import Order from './src/screens/Order';
import Import from './src/screens/Import';
import More from './src/screens/More';
import Reports from './src/screens/Reports';
import Route, { RouteOrders } from './src/screens/Route';
import PrevDues from './src/screens/PrevDues';
import Bills from './src/screens/Bills';
import StockPoints from './src/screens/StockPoints';
import CorrectionsLog from './src/screens/Corrections';
import DayClose from './src/screens/DayClose';
import Users from './src/screens/Users';
import OpenLogin, { OpenedBar } from './src/screens/OpenLogin';
import Dispatch, { MyDeliveries } from './src/screens/Dispatch';
import { startDutyWatch } from './src/track'; // also defines the background location task at startup
import Login from './src/screens/Login';
import { isAdmin, isDelivery, isOps, isStockUser, isPartner, isChecker, returnStock } from './src/db';
import Checks from './src/screens/Checks';
import NightMoney from './src/screens/NightMoney';
import OldMoney from './src/screens/OldMoney';
import MoneyStart from './src/screens/MoneyStart';
import GcmmfExtra from './src/screens/GcmmfExtra';
import { AllSteps, Money, OfficeHome, OwnerHome, Packing, PointHome, RiderHome } from './src/screens/SimpleHome';
import StockPointStock, { UnsoldStock } from './src/screens/Dashboard';
import DayTally from './src/screens/DayTally';
import Expenses from './src/screens/Expenses';
import Ask from './src/screens/Ask';
import LeakedStock from './src/screens/LeakedStock';
import ShopLocations from './src/screens/ShopLocations';
import ProductOrders from './src/screens/ProductOrders';
import GiveLoad from './src/screens/GiveLoad';
import VanBack from './src/screens/VanBack';
import ShortTrail from './src/screens/ShortTrail';
import BillTonight from './src/screens/BillTonight';
import SendReport from './src/screens/SendReport';
import CashHand from './src/screens/CashHand';
import MoneyTrail from './src/screens/MoneyTrail';
import MarkPayments from './src/screens/MarkPayments';
import WayShops from './src/screens/WayShops';
import { Collect, CollectRoutes, PhonePe } from './src/screens/Collect';
import { session, onSession } from './src/cloud'; // also starts auto cloud backup
import { startAutoUpdate } from './src/update';
import { startSync } from './src/sync';
import LiveBar from './src/LiveBar';

// Website on a big screen: up to 1280 px wide (screens lay their cards out in two columns there, see ui Grid / TwoCol).
const WEB_FRAME: ViewStyle = Platform.OS === 'web' ? { flex: 1, width: '100%', maxWidth: 1280, alignSelf: 'center', borderLeftWidth: 1, borderRightWidth: 1, borderColor: '#E6DFD0' } : { flex: 1 };

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

const ICONS: Record<string, [keyof typeof Ionicons.glyphMap, keyof typeof Ionicons.glyphMap]> = {
  Home: ['home', 'home-outline'], Retailers: ['people', 'people-outline'], Products: ['pricetags', 'pricetags-outline'], More: ['settings', 'settings-outline'],
};

function Tabs() {
  // The app draws edge to edge: lift the tab bar above Android's own navigation buttons / gesture bar.
  const bottom = useSafeAreaInsets().bottom;
  return (
    <Tab.Navigator screenOptions={({ route }) => ({
      headerShown: false,
      tabBarActiveTintColor: C.blue, tabBarInactiveTintColor: C.sub,
      tabBarStyle: { backgroundColor: C.card, borderTopColor: C.line, height: 68 + bottom, paddingBottom: 8 + bottom, paddingTop: 6 },
      tabBarLabelStyle: { fontWeight: '700', fontSize: 13 },
      tabBarIcon: ({ focused, color }) => <Ionicons name={ICONS[route.name][focused ? 0 : 1]} size={25} color={color} />,
    })}>
      <Tab.Screen name="Home" component={isStockUser() ? PointHome : isPartner() ? BusinessAsOf : isChecker() ? Checks : isAdmin() ? OwnerHome : isOps() ? OfficeHome : isDelivery() ? RiderHome : AllSteps} options={isPartner() ? { title: 'Business' } : isChecker() ? { title: 'Checks' } : undefined} />
      {!isStockUser() && !isPartner() && !isChecker() && <Tab.Screen name="Retailers" component={Retailers} />}
      {isOps() && <Tab.Screen name="Products" component={Products} />}
      <Tab.Screen name="More" component={More} />
    </Tab.Navigator>
  );
}

const theme = { ...DefaultTheme, colors: { ...DefaultTheme.colors, background: C.bg, card: C.card, primary: C.blue, text: C.ink, border: C.line } };

export default function App() {
  useEffect(() => startDutyWatch(), []);
  const [updating, setUpdating] = useState('');
  const [who, setWho] = useState(session);
  useEffect(() => onSession(() => setWho(session())), []);
  useEffect(() => (who ? startAutoUpdate(setUpdating) : undefined), [who?.token]);
  useEffect(() => (who ? startSync() : undefined), [who?.token]);
  return (
    <SafeAreaProvider>
      {/* edge-to-edge: the window never resizes for the keyboard, so pad the whole app once here */}
      <KeyboardAvoidingView behavior="padding" style={WEB_FRAME}>
      <StatusBar style="dark" />
      {updating ? <Text style={{ backgroundColor: C.blue, color: '#fff', textAlign: 'center', paddingTop: 36, paddingBottom: 8, fontWeight: '700' }}>{updating}</Text> : null}
      {who ? <LiveBar /> : null}
      {who ? <OpenedBar /> : null}
      {/* another login opened: start again from its own Home */}
      {!who ? <Login /> : <NavigationContainer key={who.token} theme={theme}>
        <Stack.Navigator screenOptions={{ headerStyle: { backgroundColor: C.bg }, headerShadowVisible: false, headerTitleStyle: { fontWeight: '800', color: C.ink }, headerTintColor: C.blue }}>
          <Stack.Screen name="Tabs" component={Tabs} options={{ headerShown: false }} />
          <Stack.Screen name="NewOrder" component={NewOrder} options={{ title: 'New bill' }} />
          <Stack.Screen name="Order" component={Order} options={{ title: 'Order' }} />
          <Stack.Screen name="Retailer" component={Retailer} options={{ title: '' }} />
          <Stack.Screen name="Route" component={Route} options={{ title: "Today's route" }} />
          <Stack.Screen name="Collect" component={Collect} options={{ title: 'Collection' }} />
          <Stack.Screen name="CollectRoutes" component={CollectRoutes} options={{ title: 'Collection routes' }} />
          <Stack.Screen name="PhonePe" component={PhonePe} options={{ title: 'PhonePe shops' }} />
          <Stack.Screen name="RouteOrders" component={RouteOrders} options={{ title: 'Standing orders' }} />
          <Stack.Screen name="Reports" component={Reports} options={{ title: 'Reports' }} />
          <Stack.Screen name="OpenLogin" component={OpenLogin} options={{ title: "Open a user's login" }} />
          <Stack.Screen name="Users" component={Users} options={{ title: 'Users' }} />
          <Stack.Screen name="PrevDues" component={PrevDues} options={{ title: 'Previous dues' }} />
          <Stack.Screen name="Bills" component={Bills} options={{ title: 'Bills (purchase)' }} />
          <Stack.Screen name="DayClose" component={DayClose} options={{ title: 'Close the day' }} />
          <Stack.Screen name="Corrections" component={CorrectionsLog} options={{ title: 'Corrections log' }} />
          <Stack.Screen name="StockPoints" component={StockPoints} options={{ title: 'Stock points' }} />
          <Stack.Screen name="Dispatch" component={Dispatch} options={{ title: 'Load the vans' }} />
          <Stack.Screen name="Requests" component={Requests} options={{ title: 'Orders and indent' }} />
          <Stack.Screen name="PasteOrders" component={PasteOrders} options={{ title: 'Order from WhatsApp' }} />
          <Stack.Screen name="StockHistory" component={StockHistory} options={{ title: 'Stock history' }} />
          <Stack.Screen name="StockSale" component={StockSale} options={{ title: 'Uttamam stock point sale' }} />
          <Stack.Screen name="StockPointDay" component={StockPointDay} options={{ title: 'Uttamam stock point today' }} />
          <Stack.Screen name="Indent" component={Indent} options={{ title: 'Next day GCMMF indent' }} />
          <Stack.Screen name="Dues" component={Dues} options={{ title: 'Dues' }} />
          <Stack.Screen name="StockPointStock" component={StockPointStock} options={{ title: 'Uttamam stock point stock' }} />
          <Stack.Screen name="UnsoldStock" component={UnsoldStock} options={({ route }: any) => ({ title: route?.params?.group === 'dairy' ? 'Dairy stock' : 'Unsold stock' })} />
          <Stack.Screen name="DayTally" component={DayTally} options={{ title: 'Tally: profit & loss' }} />
          <Stack.Screen name="Expenses" component={Expenses} options={{ title: 'Expenses' }} />
          <Stack.Screen name="LeakedStock" component={LeakedStock} options={{ title: 'Leaked packets held' }} />
          <Stack.Screen name="ProductOrders" component={ProductOrders} options={{ title: 'Orders of one product' }} />
          <Stack.Screen name="ShopLocations" component={ShopLocations} options={{ title: 'Shop locations' }} />
          <Stack.Screen name="GiveLoad" component={GiveLoad} options={{ title: 'Load to riders' }} />
          <Stack.Screen name="WayShops" component={WayShops} options={{ title: 'Shops by payment' }} />
          <Stack.Screen name="MarkPayments" component={MarkPayments} options={{ title: 'How each shop paid' }} />
          <Stack.Screen name="MoneyTrail" component={MoneyTrail} options={{ title: 'Collection: where the money is' }} />
          <Stack.Screen name="SendReport" component={SendReport} options={{ title: 'Send daily report' }} />
          <Stack.Screen name="NightMoney" component={NightMoney} options={{ title: "Tonight's money" }} />
          <Stack.Screen name="OldMoney" component={OldMoney} options={{ title: 'Entries before the start' }} />
          <Stack.Screen name="MoneyStart" component={MoneyStart} options={{ title: 'Money: start date' }} />
          <Stack.Screen name="GcmmfExtra" component={GcmmfExtra} options={{ title: 'Extra or short crates' }} />
          <Stack.Screen name="Money" component={Money} options={{ title: 'Money' }} />
          <Stack.Screen name="Office" component={OfficeHome} options={{ title: "The day's work" }} />
          <Stack.Screen name="Packing" component={Packing} options={{ title: 'Packing list' }} />
          <Stack.Screen name="AllSteps" component={AllSteps} options={{ title: 'Everything else' }} />
          <Stack.Screen name="CashHand" component={CashHand} options={{ title: 'Cash in hand' }} />
          <Stack.Screen name="BillTonight" component={BillTonight} options={{ title: 'GCMMF bill tonight' }} />
          <Stack.Screen name="ShortTrail" component={ShortTrail} options={{ title: 'Shortage and excess' }} />
          <Stack.Screen name="VanBack" component={VanBack} options={{ title: 'After delivery: vans back' }} />
          <Stack.Screen name="Ask" component={Ask} options={{ title: 'Ask about the business' }} />
          <Stack.Screen name="Checks" component={Checks} options={{ title: 'Checks (mismatches)' }} />
          <Stack.Screen name="BusinessAsOf" component={BusinessAsOf} options={{ title: 'Business as on date' }} />
          <Stack.Screen name="LoadRiders" component={LoadRiders} options={{ title: 'Load riders' }} />
          <Stack.Screen name="GcmmfAccount" component={GcmmfAccount} options={{ title: 'GCMMF account' }} />
          <Stack.Screen name="BankCheck" component={BankCheck} options={{ title: 'Collections vs bank' }} />
          <Stack.Screen name="StatementMatch" component={StatementMatch} options={{ title: 'Match a statement' }} />
          <Stack.Screen name="Balances" component={Balances} options={{ title: 'Balances: expected vs statement' }} />
          <Stack.Screen name="ProfitHow" component={ProfitHow} options={{ title: 'How the profit was made' }} />
          <Stack.Screen name="BookProfit" component={BookProfit} options={{ title: 'How the expected profit was made' }} />
          <Stack.Screen name="Suppliers" component={Suppliers} options={{ title: 'Other suppliers' }} />
          <Stack.Screen name="BankImport" component={BankImport} options={{ title: 'Transfers from WhatsApp' }} />
          <Stack.Screen name="PickLocation" component={PickLocation} options={{ title: 'Save shop location' }} />
          <Stack.Screen name="RoutePlan" component={RoutePlan} options={({ route }: any) => ({ title: route.params?.route ? `Route map: ${route.params.route}` : 'Route & navigation' })} />
          <Stack.Screen name="ShelfStock" component={ShelfStock} options={({ route }: any) => ({ title: route.params?.morning ? returnStock() : 'Final stock on shelf' })} />
          <Stack.Screen name="LiveMap" component={LiveMap} options={({ route }: any) => ({ title: route.params?.spot ? 'Where delivered' : 'Live map' })} />
          <Stack.Screen name="MyDeliveries" component={MyDeliveries} options={{ title: 'My deliveries' }} />
          <Stack.Screen name="Import" component={Import} options={({ route }: any) => ({ title: route.params?.kind === 'products' ? 'Import price list' : 'Import retailers' })} />
        </Stack.Navigator>
      </NavigationContainer>}
      </KeyboardAvoidingView>
    </SafeAreaProvider>
  );
}
