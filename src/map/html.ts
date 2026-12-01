// The map page shown inside the app (WebView on the phone, an iframe on the website): Leaflet + OpenStreetMap tiles, no API key.
// The app sends it data with setData(json) (phone) or postMessage (website). Nothing here talks to our server.

export type MapRider = { id: number; name: string; lat: number; lng: number; acc: number | null; at: number; trail: [number, number][]; color: string; stale: boolean };
export type MapPin = { lat: number; lng: number; label: string };
export type MapData = { riders: MapRider[]; shops: MapPin[]; spot?: MapPin | null; focus?: number | null; fit?: number }; // fit: bump the number to zoom out to everyone again

export const MAP_HTML = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" crossorigin="">
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" crossorigin=""></script>
<style>
  html,body,#m{height:100%;margin:0;background:#F6F1E7;font-family:system-ui,-apple-system,Roboto,sans-serif}
  .tag{background:#1F4E79;color:#fff;border:0;border-radius:8px;padding:3px 7px;font-weight:700;font-size:12px;box-shadow:0 1px 4px rgba(0,0,0,.3)}
  .tag.stale{background:#B4441C}
  .tag:before{display:none}
  #msg{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#6A7479;font-size:15px;text-align:center;padding:24px}
</style></head><body><div id="m"></div><div id="msg">Loading map…</div>
<script>
var map = null, layer = null, first = true, pending = null, lastFit = 0;
function ago(t){var m=Math.round((Date.now()-t)/60000);return m<1?'now':m<60?m+' min ago':Math.round(m/60)+' h ago';}
function esc(s){return String(s).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c];});}
function init(){
  if (!window.L) { document.getElementById('msg').textContent = 'Map needs internet. Check the connection and open it again.'; return; }
  document.getElementById('msg').remove();
  map = L.map('m', { zoomControl: true, attributionControl: true }).setView([17.69, 83.22], 12);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, crossOrigin: true, referrerPolicy: 'strict-origin-when-cross-origin',
    attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
  layer = L.layerGroup().addTo(map);
  if (pending) { setData(pending); pending = null; }
}
function setData(d){
  if (typeof d === 'string') d = JSON.parse(d);
  if (!map) { pending = d; return; }
  layer.clearLayers();
  var pts = [];
  (d.shops||[]).forEach(function(s){
    L.circleMarker([s.lat,s.lng],{radius:6,color:'#fff',weight:2,fillColor:'#2E7350',fillOpacity:1}).bindPopup(esc(s.label)).addTo(layer);
    pts.push([s.lat,s.lng]);
  });
  (d.riders||[]).forEach(function(r){
    if (r.trail && r.trail.length > 1) L.polyline(r.trail,{color:r.color,weight:4,opacity:.55}).addTo(layer);
    if (r.acc && r.acc > 15) L.circle([r.lat,r.lng],{radius:r.acc,color:r.color,weight:1,fillOpacity:.08}).addTo(layer);
    L.circleMarker([r.lat,r.lng],{radius:10,color:'#fff',weight:3,fillColor:r.stale?'#B4441C':r.color,fillOpacity:1}).addTo(layer)
      .bindTooltip(esc(r.name)+' · '+ago(r.at),{permanent:true,direction:'top',offset:[0,-10],className:'tag'+(r.stale?' stale':'')});
    pts.push([r.lat,r.lng]);
  });
  if (d.spot) {
    L.circleMarker([d.spot.lat,d.spot.lng],{radius:11,color:'#fff',weight:3,fillColor:'#E9A93A',fillOpacity:1}).addTo(layer)
      .bindTooltip(esc(d.spot.label),{permanent:true,direction:'top',offset:[0,-10],className:'tag'});
    pts.push([d.spot.lat,d.spot.lng]);
  }
  var f = d.focus != null && (d.riders||[]).filter(function(r){return r.id===d.focus;})[0];
  if (f) map.setView([f.lat,f.lng], Math.max(map.getZoom(), 16));
  else if ((first || (d.fit && d.fit !== lastFit)) && pts.length) { if (pts.length === 1) map.setView(pts[0], 16); else map.fitBounds(pts, { padding: [40, 40], maxZoom: 17 }); }
  if (pts.length) first = false;
  lastFit = d.fit || 0;
}
window.setData = setData;
window.addEventListener('message', function(e){ if (e && typeof e.data === 'string' && e.data.charAt(0) === '{') setData(e.data); });
if (document.readyState === 'complete') init(); else window.addEventListener('load', init);
</script></body></html>`;
