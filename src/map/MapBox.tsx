import React, { useEffect, useRef } from 'react';
import { WebView } from 'react-native-webview';
import { MAP_HTML, MapData } from './html';
import { SERVER_URL } from '../cloud';

/** Phone: the map page in a WebView. baseUrl gives the tile requests a proper referrer (OpenStreetMap's tile policy asks for one). */
export default function MapBox({ data }: { data: MapData }) {
  const ref = useRef<WebView>(null);
  const json = JSON.stringify(data);
  useEffect(() => { ref.current?.injectJavaScript(`window.setData && window.setData(${JSON.stringify(json)});true;`); }, [json]);
  return (
    <WebView ref={ref} originWhitelist={['*']} source={{ html: MAP_HTML, baseUrl: SERVER_URL + '/' }} style={{ flex: 1, backgroundColor: '#F6F1E7' }}
      javaScriptEnabled domStorageEnabled setSupportMultipleWindows={false}
      onLoadEnd={() => ref.current?.injectJavaScript(`window.setData && window.setData(${JSON.stringify(json)});true;`)} />
  );
}
