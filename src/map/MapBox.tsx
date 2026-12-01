import React, { useEffect, useRef } from 'react';
import { WebView } from 'react-native-webview';
import { MAP_HTML, MapData, MapEvent } from './html';
import { SERVER_URL } from '../cloud';

/** Phone: the map page in a WebView. baseUrl gives the tile requests a proper referrer (OpenStreetMap's tile policy asks for one). */
export default function MapBox({ data, onEvent }: { data: MapData; onEvent?: (e: MapEvent) => void }) {
  const ref = useRef<WebView>(null);
  const json = JSON.stringify(data);
  const push = () => ref.current?.injectJavaScript(`window.setData && window.setData(${JSON.stringify(json)});true;`);
  useEffect(push, [json]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <WebView ref={ref} originWhitelist={['*']} source={{ html: MAP_HTML, baseUrl: SERVER_URL + '/' }} style={{ flex: 1, backgroundColor: '#F6F1E7' }}
      javaScriptEnabled domStorageEnabled setSupportMultipleWindows={false} onLoadEnd={push}
      onMessage={(e) => { try { onEvent?.(JSON.parse(e.nativeEvent.data)); } catch { /* not ours */ } }} />
  );
}
