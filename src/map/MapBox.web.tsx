import React, { useEffect, useRef } from 'react';
import { MAP_HTML, MapData } from './html';

/** Website: the same map page in an iframe; data goes in with postMessage. */
export default function MapBox({ data }: { data: MapData }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const json = JSON.stringify(data);
  const send = () => ref.current?.contentWindow?.postMessage(json, '*');
  useEffect(send, [json]); // eslint-disable-line react-hooks/exhaustive-deps
  return React.createElement('iframe', { ref, srcDoc: MAP_HTML, onLoad: send, title: 'Map', style: { border: 0, width: '100%', height: '100%', flex: 1, background: '#F6F1E7' } });
}
