import React, { useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as db from '../db';
import { C, s, Btn } from '../ui';
import { watchHere, Fix } from '../gps';
import MapBox from '../map/MapBox';
import { MapData } from '../map/html';

const GOOD = 15, OK = 40; // metres

/**
 * Save where a shop is (params.retailerId) or where the Uttamam stock point is (params.point). Stand at the shop: the pin follows the
 * phone's GPS and shows how accurate it is. If the GPS is off by a bit, drag the pin (or tap the map) onto the shop, then Save.
 */
export default function PickLocation({ navigation, route }: any) {
  const rid: number | undefined = route.params?.retailerId;
  const shop = rid ? db.retailer(rid) : null;
  const saved = shop?.lat != null && shop.lng != null ? { lat: shop.lat, lng: shop.lng } : !rid ? db.pointLocation() : null;
  const [fix, setFix] = useState<Fix | null>(null);
  const [err, setErr] = useState('');
  // pin moved by hand: stop following the GPS. Correcting a saved location starts with the pin where it was saved.
  const [hand, setHand] = useState<{ lat: number; lng: number } | null>(saved);
  useEffect(() => watchHere(setFix, setErr), []);
  useEffect(() => { navigation.setOptions({ title: rid ? (saved ? 'Correct shop location' : 'Save shop location') : 'Uttamam stock point location' }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const at = hand ?? (fix ? { lat: fix.lat, lng: fix.lng } : null);
  const acc = hand ? null : fix?.acc ?? null;
  const tone = hand ? C.blue : acc == null ? C.sub : acc <= GOOD ? C.green : acc <= OK ? '#8A5A0B' : C.red;
  const data: MapData = {
    pick: at ? { ...at, follow: !hand } : null,
    me: fix ? { lat: fix.lat, lng: fix.lng, acc: fix.acc } : null,
    old: saved ? { ...saved, label: 'Saved before' } : null,
  };
  const save = () => {
    if (!at) return;
    const go = () => {
      try {
        if (rid) db.setShopLocation(rid, at.lat, at.lng, acc); else db.setPointLocation(at.lat, at.lng);
        navigation.goBack();
      } catch (e: any) { Alert.alert('Not saved', e.message); }
    };
    if (!hand && acc != null && acc > OK) Alert.alert('GPS is not accurate yet', `The position may be off by ${Math.round(acc)} m. Wait a few seconds in the open, or drag the pin onto the shop.`,
      [{ text: 'Wait', style: 'cancel' }, { text: 'Save anyway', onPress: go }]);
    else go();
  };

  return (
    <SafeAreaView style={s.screen} edges={['bottom']}>
      <View style={{ flex: 1 }}>
        {at ? <MapBox data={data} onEvent={(e) => e.type === 'pick' && setHand({ lat: e.lat, lng: e.lng })} />
          : <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 10 }}>
              <Ionicons name="locate-outline" size={40} color={C.blue} />
              <Text style={[s.t, { textAlign: 'center' }]}>{err || 'Finding where you are… Stand outside the shop, in the open.'}</Text>
            </View>}
      </View>
      <View style={[s.pad, { backgroundColor: C.card, borderTopWidth: 1, borderColor: C.line }]}>
        {shop && <Text style={s.h2} numberOfLines={1}>{shop.name}</Text>}
        <View style={s.row}>
          <Ionicons name={hand ? 'hand-left-outline' : 'navigate'} size={20} color={tone} />
          <Text style={[s.t, { flex: 1, color: tone, fontWeight: '700' }]}>
            {hand ? 'Pin placed by hand' : acc == null ? (err ? 'No GPS' : 'Waiting for GPS…') : `GPS accurate to ${Math.round(acc)} m${acc <= GOOD ? ' · good' : acc <= OK ? ' · fair, wait a little' : ' · poor, wait or drag the pin'}`}
          </Text>
        </View>
        <Text style={s.sub}>{hand ? 'Drag the pin again or tap the map to move it.' : 'Not exactly on the shop? Drag the red pin or tap the map.'}</Text>
        <View style={s.row}>
          {hand && fix && <Btn kind="ghost" icon="locate-outline" title="Use my GPS" onPress={() => setHand(null)} style={{ flex: 1 }} />}
          <Btn icon="checkmark-circle" title="Save location" disabled={!at} onPress={save} style={{ flex: 1.4 }} />
        </View>
      </View>
    </SafeAreaView>
  );
}
