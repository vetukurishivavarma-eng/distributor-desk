import React, { useEffect, useRef } from 'react';
import { MAP_HTML, MapData, MapEvent } from './html';

/** Website: the same map page in an iframe; data goes in and taps come back with postMessage. */
export default function MapBox({ data, onEvent }: { data: MapData; onEvent?: (e: MapEvent) => void }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const json = JSON.stringify(data);
  const send = () => ref.current?.contentWindow?.postMessage(json, '*');
  useEffect(send, [json]); // eslint-disable-line react-hooks/exhaustive-deps
  const cb = useRef(onEvent); cb.current = onEvent;
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.source !== ref.current?.contentWindow || typeof e.data !== 'string') return;
      try { cb.current?.(JSON.parse(e.data)); } catch { /* not ours */ }
    };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, []);
  return React.createElement('iframe', { ref, srcDoc: MAP_HTML, onLoad: send, title: 'Map', style: { border: 0, width: '100%', height: '100%', flex: 1, background: '#F6F1E7' } });
}
