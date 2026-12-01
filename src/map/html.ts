// The map page shown inside the app (WebView on the phone, an iframe on the website): Leaflet + OpenStreetMap tiles, no API key.
// The app sends it data with setData(json) (phone) or postMessage (website); the page sends back taps on the pin / stops.
// Nothing here talks to our server.

export type MapRider = { id: number; name: string; lat: number; lng: number; acc: number | null; at: number; trail: [number, number][]; color: string; stale: boolean };
export type MapPin = { lat: number; lng: number; label: string };
export type MapStop = { lat: number; lng: number; n: number | string; label: string; done?: boolean; next?: boolean };
export type MapData = {
  riders?: MapRider[]; shops?: MapPin[]; spot?: MapPin | null; focus?: number | null;
  fit?: number; // bump the number to zoom out to everything again
  stops?: MapStop[]; line?: [number, number][]; // numbered stops and the road between them
  planned?: { color: string; line: [number, number][] }[]; // planned route (dashed) next to what was driven
  me?: { lat: number; lng: number; acc: number | null } | null; // this phone
  pick?: { lat: number; lng: number; follow: boolean } | null; // draggable pin (saving a shop's location)
  old?: MapPin | null; // the location saved before (admin correcting it)
};
export type MapEvent = { type: "pick"; lat: number; lng: number } | { type: "stop"; n: number | string };

export const MAP_HTML = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" crossorigin="">
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" crossorigin=""></script>
<style>
  html,body,#m{height:100%;margin:0;background:#F6F1E7;font-family:system-ui,-apple-system,Roboto,sans-serif}
  .tag{background:#1F4E79;color:#fff;border:0;border-radius:8px;padding:3px 7px;font-weight:700;font-size:13px;box-shadow:0 1px 4px rgba(0,0,0,.35)}
  .tag.stale{background:#B4441C} .tag.old{background:#6A7479} .tag:before{display:none}
  .stop{width:30px;height:30px;border-radius:15px;background:#1F4E79;color:#fff;font-weight:800;font-size:15px;display:flex;align-items:center;
    justify-content:center;border:3px solid #fff;box-shadow:0 1px 5px rgba(0,0,0,.45);box-sizing:border-box}
  .stop.done{background:#2E7350} .stop.next{background:#E9A93A;color:#1C2B33;width:36px;height:36px;border-radius:18px;font-size:17px}
  .pin{width:34px;height:34px;margin-left:-1px}
  .me{width:18px;height:18px;border-radius:9px;background:#2F80ED;border:3px solid #fff;box-shadow:0 0 0 2px rgba(47,128,237,.35);box-sizing:border-box}
  #msg{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#6A7479;font-size:15px;text-align:center;padding:24px}
  .leaflet-control-zoom a{width:40px!important;height:40px!important;line-height:40px!important;font-size:22px!important}
</style></head><body><div id="m"></div><div id="msg">Loading map…</div>
<script>
var map = null, layer = null, first = true, pending = null, lastFit = 0, pin = null, dragging = false;
function send(o){ var s = JSON.stringify(o); if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(s); else if (window.parent !== window) window.parent.postMessage(s, '*'); }
function ago(t){var m=Math.round((Date.now()-t)/60000);return m<1?'now':m<60?m+' min ago':Math.round(m/60)+' h ago';}
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
var PIN = '<svg class="pin" viewBox="0 0 24 24"><path fill="#B4441C" stroke="#fff" stroke-width="1.5" d="M12 1.5c-4.1 0-7.5 3.3-7.5 7.4 0 5.6 7.5 13.6 7.5 13.6s7.5-8 7.5-13.6c0-4.1-3.4-7.4-7.5-7.4z"/><circle cx="12" cy="9" r="2.8" fill="#fff"/></svg>';
function init(){
  if (!window.L) { document.getElementById('msg').textContent = 'Map needs internet. Check the connection and open it again.'; return; }
  document.getElementById('msg').remove();
  map = L.map('m', { zoomControl: true, attributionControl: true }).setView([17.69, 83.22], 12);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, crossOrigin: true, referrerPolicy: 'strict-origin-when-cross-origin',
    attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
  layer = L.layerGroup().addTo(map);
  map.on('click', function(e){ if (pin) { pin.setLatLng(e.latlng); send({ type: 'pick', lat: e.latlng.lat, lng: e.latlng.lng }); } });
  if (pending) { setData(pending); pending = null; }
}
function setData(d){
  if (typeof d === 'string') d = JSON.parse(d);
  if (!map) { pending = d; return; }
  layer.clearLayers();
  var pts = [];
  (d.planned||[]).forEach(function(p){ if (p.line && p.line.length > 1) L.polyline(p.line,{color:p.color,weight:4,opacity:.8,dashArray:'8 8'}).addTo(layer); });
  if (d.line && d.line.length > 1) {
    L.polyline(d.line,{color:'#fff',weight:9,opacity:.9}).addTo(layer);
    L.polyline(d.line,{color:'#1F4E79',weight:5,opacity:.95}).addTo(layer);
  }
  (d.shops||[]).forEach(function(s){
    L.circleMarker([s.lat,s.lng],{radius:7,color:'#fff',weight:2,fillColor:'#2E7350',fillOpacity:1}).bindPopup(esc(s.label)).addTo(layer);
    pts.push([s.lat,s.lng]);
  });
  (d.stops||[]).forEach(function(s){
    var big = s.next ? 36 : 30;
    var m = L.marker([s.lat,s.lng],{ icon: L.divIcon({ className: '', html: '<div class="stop'+(s.done?' done':'')+(s.next?' next':'')+'">'+s.n+'</div>', iconSize:[big,big], iconAnchor:[big/2,big/2] }),
      zIndexOffset: s.next ? 1000 : 0 }).addTo(layer);
    m.bindTooltip(esc(s.label),{direction:'top',offset:[0,-big/2],className:'tag',permanent:!!s.next});
    m.on('click', function(){ send({ type: 'stop', n: s.n }); });
    pts.push([s.lat,s.lng]);
  });
  (d.riders||[]).forEach(function(r){
    if (r.trail && r.trail.length > 1) L.polyline(r.trail,{color:r.color,weight:4,opacity:.6}).addTo(layer);
    if (r.acc && r.acc > 15) L.circle([r.lat,r.lng],{radius:r.acc,color:r.color,weight:1,fillOpacity:.08}).addTo(layer);
    L.circleMarker([r.lat,r.lng],{radius:11,color:'#fff',weight:3,fillColor:r.stale?'#B4441C':r.color,fillOpacity:1}).addTo(layer)
      .bindTooltip(esc(r.name)+' · '+ago(r.at),{permanent:true,direction:'top',offset:[0,-10],className:'tag'+(r.stale?' stale':'')});
    pts.push([r.lat,r.lng]);
  });
  if (d.me) {
    if (d.me.acc && d.me.acc > 10) L.circle([d.me.lat,d.me.lng],{radius:d.me.acc,color:'#2F80ED',weight:1,fillOpacity:.1}).addTo(layer);
    L.marker([d.me.lat,d.me.lng],{ icon: L.divIcon({ className: '', html: '<div class="me"></div>', iconSize:[18,18], iconAnchor:[9,9] }), interactive: false }).addTo(layer);
    pts.push([d.me.lat,d.me.lng]);
  }
  if (d.old) L.circleMarker([d.old.lat,d.old.lng],{radius:9,color:'#fff',weight:3,fillColor:'#6A7479',fillOpacity:1}).addTo(layer)
    .bindTooltip(esc(d.old.label),{permanent:true,direction:'bottom',offset:[0,8],className:'tag old'});
  if (d.spot) {
    L.circleMarker([d.spot.lat,d.spot.lng],{radius:12,color:'#fff',weight:3,fillColor:'#E9A93A',fillOpacity:1}).addTo(layer)
      .bindTooltip(esc(d.spot.label),{permanent:true,direction:'top',offset:[0,-12],className:'tag'});
    pts.push([d.spot.lat,d.spot.lng]);
  }
  // the draggable pin lives outside the layer so a refresh never interrupts a drag
  if (d.pick) {
    if (!pin) {
      pin = L.marker([d.pick.lat,d.pick.lng],{ draggable: true, zIndexOffset: 2000, icon: L.divIcon({ className: '', html: PIN, iconSize:[34,34], iconAnchor:[17,33] }) }).addTo(map);
      pin.on('dragstart', function(){ dragging = true; });
      pin.on('dragend', function(){ dragging = false; var p = pin.getLatLng(); send({ type: 'pick', lat: p.lat, lng: p.lng }); });
      map.setView([d.pick.lat,d.pick.lng], 18);
    } else if (!dragging) {
      pin.setLatLng([d.pick.lat,d.pick.lng]);
      if (d.pick.follow) map.panTo([d.pick.lat,d.pick.lng]);
    }
    first = false; lastFit = d.fit || 0; return;
  } else if (pin) { map.removeLayer(pin); pin = null; }
  var f = d.focus != null && (d.riders||[]).filter(function(r){return r.id===d.focus;})[0];
  if (f) map.setView([f.lat,f.lng], Math.max(map.getZoom(), 16));
  else if ((first || (d.fit && d.fit !== lastFit)) && pts.length) { if (pts.length === 1) map.setView(pts[0], 17); else map.fitBounds(pts, { padding: [44, 44], maxZoom: 17 }); }
  if (pts.length) first = false;
  lastFit = d.fit || 0;
}
window.setData = setData;
window.addEventListener('message', function(e){ if (e && typeof e.data === 'string' && e.data.charAt(0) === '{' && e.source !== window) setData(e.data); });
if (document.readyState === 'complete') init(); else window.addEventListener('load', init);
</script></body></html>`;
