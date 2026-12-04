// Admin page logic. Values from the server are always shown with textContent (never as HTML).
const $ = (id) => document.getElementById(id);
let token = '';
try { token = sessionStorage.getItem('deskToken') || ''; } catch {}
const save = (t) => { token = t; try { t ? sessionStorage.setItem('deskToken', t) : sessionStorage.removeItem('deskToken'); } catch {} };

async function api(method, path, body) {
  const r = await fetch(path, { method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { save(''); show(); }
  if (!r.ok) throw new Error(j.error || 'Server error ' + r.status);
  return j;
}
const msg = (el, text, ok) => { el.textContent = text; el.className = ok ? 'ok' : 'err'; };
const when = (s) => new Date(s).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const size = (b) => b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB';

async function show() {
  $('login').hidden = !!token; $('app').hidden = !token;
  if (!token) return;
  try {
    const me = await api('GET', '/auth/me');
    if (me.role !== 'admin') { save(''); msg($('loginErr'), 'Only an admin can use this page.'); return show(); }
    $('who').textContent = 'Logged in as ' + me.name;
    await Promise.all([loadBackups(), loadApp()]);
  } catch (e) { msg($('loginErr'), e.message); }
}

async function loadBackups() {
  const list = await api('GET', '/admin/backups');
  const box = $('list'); box.textContent = '';
  if (!list.length) { const p = document.createElement('p'); p.className = 'sub'; p.textContent = 'No backups yet.'; box.append(p); }
  for (const b of list) {
    const row = document.createElement('div'); row.className = 'item';
    const info = document.createElement('div');
    const t = document.createElement('div'); t.style.fontWeight = '700'; t.textContent = when(b.at);
    const s = document.createElement('div'); s.className = 'sub'; s.textContent = `${b.kind} · ${b.rows} rows · ${size(b.bytes)}`;
    info.append(t, s);
    const btn = document.createElement('button'); btn.className = 'danger'; btn.textContent = 'Restore';
    btn.onclick = () => restore(b, btn);
    row.append(info, btn); box.append(row);
  }
}

async function restore(b, btn) {
  const typed = prompt(`Put ALL shared data back to ${when(b.at)}?\nEverything changed after that is undone on every phone.\n\nType RESTORE to confirm.`);
  if (typed !== 'RESTORE') return;
  btn.disabled = true;
  try {
    const r = await api('POST', `/admin/backups/${b.id}/restore`);
    msg($('bMsg'), `Restored. ${r.restored} rows back, ${r.removed} newer rows removed. Phones update at their next sync (within a minute when open). To undo, restore the "before restore" copy.`, true);
    await loadBackups();
  } catch (e) { msg($('bMsg'), e.message); } finally { btn.disabled = false; }
}

async function loadApp() {
  const a = await api('GET', '/app/latest');
  $('cur').textContent = a.version_code ? `On the server now: ${a.version} (code ${a.version_code}), ${size(a.bytes)}, uploaded ${when(a.at)}.` : 'No app version uploaded yet.';
  if (a.version_code) $('code').placeholder = String(a.version_code + 1);
}

$('go').onclick = async () => {
  msg($('loginErr'), '');
  $('go').disabled = true;
  try {
    const r = await fetch('/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: $('u').value, password: $('p').value }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Server error ' + r.status);
    save(j.token); $('p').value = ''; await show();
  } catch (e) { msg($('loginErr'), e.message === 'Failed to fetch' ? 'The server did not answer. It may be waking up: try again in a minute.' : e.message); }
  finally { $('go').disabled = false; }
};
$('p').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('go').click(); });
$('out').onclick = async () => { try { await api('POST', '/auth/logout'); } catch {} save(''); show(); };
$('now').onclick = async () => {
  $('now').disabled = true;
  try { const b = await api('POST', '/admin/backups'); msg($('bMsg'), `Backed up ${b.rows} rows.`, true); await loadBackups(); }
  catch (e) { msg($('bMsg'), e.message); } finally { $('now').disabled = false; }
};
// everything on the server (logins, all business data, bills, backups) as one .json file kept on this computer
$('full').onclick = async () => {
  $('full').disabled = true; msg($('bMsg'), 'Preparing the file…', true);
  try {
    const r = await fetch('/admin/export', { headers: { authorization: 'Bearer ' + token } });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Server error ' + r.status);
    const blob = await r.blob(), a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `distributor-desk-full-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    msg($('bMsg'), `Saved (${size(blob.size)}). Keep this file safe: it has everything.`, true);
  } catch (e) { msg($('bMsg'), e.message); } finally { $('full').disabled = false; }
};
$('clear').onclick = async () => {
  if (prompt('Delete ALL business data on every phone?\nLogins and business details stay; a backup is made first.\n\nType CLEAR to confirm.') !== 'CLEAR') return;
  $('clear').disabled = true;
  try { const r = await api('POST', '/admin/clear'); msg($('cMsg'), `Cleared ${r.cleared} records and ${r.bills} bills. Phones empty themselves within a minute when open. To undo, restore the "before clear" backup.`, true); await loadBackups(); }
  catch (e) { msg($('cMsg'), e.message); } finally { $('clear').disabled = false; }
};
$('up').onclick = () => {
  const f = $('file').files[0];
  if (!f) return msg($('uMsg'), 'Choose the APK file first.');
  const x = new XMLHttpRequest();
  x.open('POST', '/admin/app');
  x.setRequestHeader('authorization', 'Bearer ' + token);
  x.setRequestHeader('x-version', $('ver').value.trim());
  x.setRequestHeader('x-version-code', $('code').value.trim());
  x.setRequestHeader('content-type', 'application/vnd.android.package-archive');
  $('prog').hidden = false; $('up').disabled = true; msg($('uMsg'), 'Uploading...', true);
  x.upload.onprogress = (e) => { if (e.lengthComputable) $('prog').value = e.loaded / e.total; };
  x.onload = () => {
    $('up').disabled = false; $('prog').hidden = true;
    let j = {}; try { j = JSON.parse(x.responseText); } catch {}
    if (x.status === 200) { msg($('uMsg'), `Published ${j.version} (code ${j.version_code}).`, true); loadApp(); }
    else msg($('uMsg'), j.error || 'Upload failed (' + x.status + ')');
  };
  x.onerror = () => { $('up').disabled = false; $('prog').hidden = true; msg($('uMsg'), 'Upload failed: no connection to the server.'); };
  x.send(f);
};
show();
