import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import * as cloud from '../cloud';
import { C, s, useData, Btn } from '../ui';
import { DAY, packTag } from '../logic';
import DateBar from './DateBar';
import { ShortCard } from './ShortTrail';
import { Dashboard } from './Dashboard';
import FinalCountGap from './FinalCountGap';
import WrongDayCount from './WrongDayCount';
import { Step } from './Home';
import { RetailSales } from './StockPointDay';
import ShopReturns from './ShopReturns';
import AutoPack from './AutoPack';
import { LoadChecks, OpenBills, OrdersToLoad } from './Dispatch';


/**
 * Home of the Uttamam stock point login: count the shelf (morning check and final count), see where the shelf did not match the system (to check
 * on the shelf), every product's stock in the system next to its last physical count, and sales at the Uttamam stock point (1.26.2).
 */
export default function StockHome({ navigation }: any) {
  const [d] = useData(() => {
    const day = db.workDay();
    const own = db.canRecordOwnCash() ? cloud.session()?.user.name ?? '' : '';
    return { coll: db.collectsAll(db.myId()) ? { l: db.collectList(db.myId(), 'all', day), r: db.cashWithRiders(day) } : null, cash: own ? db.cashLedger(day).people.find((p) => p.name === own)?.closing ?? 0 : null, biz: db.getBiz(), day, off: db.stockMismatch(day),
      counts: db.shelfCountsOn(day), mcounts: db.shelfCountsOn(day, true), below: db.belowZero(db.dayEnd()),
      st: db.stockPointStatement(day), board: db.stockPointBoard(day), pack: db.autoPackLists(day), confToday: db.ordersConfirmed(day), packNext: db.autoPackLists(day + DAY), conf: db.ordersConfirmed(day + DAY), checks: db.loadChecks(day), toType: db.isWorkToday() ? db.loadsToType(day) : [], back: db.vanBackPlan(day), billIn: db.stockPointsDay(day).godown.received };
  });
  const go = (screen: string, params?: object) => navigation.navigate(screen, params);
  const give = d.checks.filter((x) => !x.direct); // riders loading at the GCMMF godown get nothing from the stock point
  const mOff = d.off.filter((m) => m.kind === 'mcount' && m.counted != null).length, fOff = d.off.filter((m) => m.kind === 'count').length;

  return (
    <SafeAreaView style={s.screen} edges={['top']}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <Text style={[s.h1, { fontSize: 24 }]} numberOfLines={1}>{d.biz.name}</Text>
        <Text style={s.sub}>Uttamam stock point</Text>
        <DateBar />
        <FinalCountGap day={d.day - DAY} />
        <WrongDayCount />
        <ShopReturns />

        {/* the Uttamam stock point's five jobs, in the order of the day (client 6-Dec-2026) */}
        {/* 1.41.0 (client 7-Dec-2026): the stock point login scans / uploads the GCMMF bill too (admin switch "can upload GCMMF bills") */}
        {cloud.canUploadBills() && <Step n={0.5} label="0" icon="document-text-outline" title="GCMMF bill: scan or upload" done={d.billIn > 0}
          sub={d.billIn ? `${d.billIn} packets added to stock today · tap to scan another` : 'Scan the paper bill with the camera or pick the PDF; it goes into stock by itself when everything on it agrees'}
          onPress={() => go('Bills')} />}
        <Step n={1} icon="sunny-outline" title={db.returnStock()} done={d.mcounts.length > 0}
          sub={d.mcounts.length ? `${d.mcounts.length} counted${mOff ? ` · ${mOff} did not match` : ' · all match'}` : 'After the GCMMF bill: count what is on the shelf'}
          onPress={() => go('ShelfStock', { morning: true })} />
        <AutoPack lists={d.pack} day={d.day} conf={d.confToday} />
        <AutoPack lists={d.packNext} day={d.day + DAY} conf={d.conf} />
        <OrdersToLoad navigation={navigation} />
        {d.toType.length > 0 && (
          <View style={[s.card, { backgroundColor: C.redSoft, borderColor: '#F0C9B8', gap: 4 }]} accessibilityRole="alert">
            <Text style={[s.h2, { color: C.red }]}>Load to type</Text>
            {d.toType.map((x) => (
              <Pressable key={x.uid} onPress={() => go('GiveLoad', { uid: x.uid })} accessibilityRole="button" style={[s.row, { paddingVertical: 8 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[s.t, { fontWeight: '800' }]}>{x.name}{x.typed ? ': add to the load' : ': load not typed'}</Text>
                  <Text style={[s.sub, { color: C.ink }]}>{x.lines.map((l) => `${l.name} ${packTag(l)} ${x.typed ? '+' : '× '}${l.qty}`).join(', ')}</Text>
                </View>
                <Text style={{ color: C.blue, fontWeight: '700' }}>Type ›</Text>
              </Pressable>
            ))}
          </View>
        )}
        <Step n={1.5} label="1b" icon="bicycle-outline" title="Load to riders" done={give.length > 0 && give.every((x) => !!x.given?.typed) && !d.toType.length}
          sub={give.length ? `${give.filter((x) => x.given?.typed).length} of ${give.length} typed · ${d.checks.filter((x) => x.c && !x.c.changed).length} confirmed by the rider` : 'Count and type the packets on each van; the rider checks it'}
          onPress={() => go('GiveLoad')} />
        <LoadChecks list={d.checks} />
        {db.isWorkToday() && <Btn icon="person-add-outline" kind="ghost" title="New order (rider chosen at loading)" onPress={() => go('NewOrder', { deliver: true })} />}
        <OpenBills />
        <Step n={2} icon="storefront-outline" title="Uttamam stock point sale" done={d.st.retail.length > 0}
          sub={d.st.retail.length ? `${d.st.retail.length} sale${d.st.retail.length === 1 ? '' : 's'} today · ₹${Math.round(d.st.sales).toLocaleString('en-IN')} · tap to sell` : 'Sell to a retailer who comes to the Uttamam stock point, any time'}
          onPress={() => go('StockSale')} />
        <RetailSales x={d.st} navigation={navigation} />
        {d.cash != null && <Step n={2.5} label="2b" icon="cash-outline" title="Cash in hand" done={Math.abs(d.cash) < 0.005}
          sub={`₹${d.cash.toLocaleString('en-IN')} with you · hand over or deposit in the bank`} onPress={() => go('CashHand')} />}
        {d.coll && <Step n={2.7} label="2c" icon="people-outline" title="Collection: enter cash / UPI from shops" done={false}
          sub={`₹${Math.round(d.coll.l.paid).toLocaleString('en-IN')} paid today · cash with riders ₹${Math.round(d.coll.r.reduce((a, x) => a + x.holds, 0)).toLocaleString('en-IN')}`} onPress={() => go('Collect')} />}
        <Step n={3} icon="cube-outline" title="Uttamam stock point stock" done={false}
          sub={`${d.board.totals.sellable} good packets${d.board.totals.held ? ` + ${d.board.totals.held} leaked held = ${d.board.totals.physical} physical` : ''} · every product`}
          onPress={() => go('StockPointStock')} />
        <Step n={3.5} label="3b" icon="bus-outline" title="After delivery: vans back" done={d.back.length > 0 && d.back.every((x) => !!x.saved)}
          sub={d.back.length ? `${d.back.filter((x) => x.saved).length} of ${d.back.length} vans counted${d.back.some((x) => x.saved && (x.missing || x.leaked)) ? ` · ${Math.round(d.back.reduce((a, x) => a + x.missing, 0) * 1000) / 1000} missing, ${Math.round(d.back.reduce((a, x) => a + x.leaked, 0) * 1000) / 1000} leaked` : ''}` : 'When a van is back: count the good and leaked packets on it'}
          onPress={() => go('VanBack')} />
        <Step n={4} icon="file-tray-full-outline" title="Final stock on shelf" done={d.counts.length > 0}
          sub={d.counts.length ? `${d.counts.length} counted${fOff ? ` · ${fOff} did not match` : ' · all match'}` : 'After the vans are back: count the shelf'}
          onPress={() => go('ShelfStock')} />
        <ShortCard navigation={navigation} />
        <Step n={5} icon="water-outline" title="Leaked packets held" done={d.board.totals.held === 0}
          sub={d.board.totals.held ? `${d.board.totals.held} kept apart (not for sale) · in the physical stock until sent to GCMMF or destroyed` : 'None held · leaked packets from shops or the shelf show here'}
          onPress={() => go('LeakedStock')} />

        <Dashboard navigation={navigation} />

        {d.below.length > 0 && (
          <View style={[s.card, { backgroundColor: C.redSoft, borderColor: '#F0C9B8', gap: 6 }]} accessibilityRole="alert">
            <View style={s.row}><Ionicons name="warning" size={22} color={C.red} /><Text style={[s.h2, { flex: 1, color: C.red }]}>{d.below.length} below zero in the system</Text></View>
            <Text style={[s.sub, { color: C.ink }]}>Count these on the shelf and tell the office (a GCMMF bill may be missing).</Text>
            {d.below.slice(0, 6).map((p) => <Text key={p.id} style={s.t}>{p.name} <Text style={s.sub}>{packTag(p)}</Text>: <Text style={{ color: C.red, fontWeight: '800' }}>{p.stock}</Text></Text>)}
          </View>
        )}

      </ScrollView>
    </SafeAreaView>
  );
}
