'use strict';
const $ = (id) => document.getElementById(id);
let sources = [], type = 'screen', selected = null;

async function load() {
  $('grid').innerHTML = '<div class="empty">Loading…</div>';
  try { sources = await api.listSources(); } catch (e) { sources = []; }
  render();
}

function render() {
  const list = sources.filter(s => s.type === type);
  const grid = $('grid'); grid.innerHTML = '';
  if (!list.length) { grid.innerHTML = '<div class="empty">Nothing to show.</div>'; }
  if (!list.find(s => s.id === selected)) selected = list[0] ? list[0].id : null;
  list.forEach((s, i) => {
    const d = document.createElement('div');
    d.className = 'src' + (s.id === selected ? ' sel' : '');
    const th = document.createElement('div'); th.className = 'th';
    if (s.thumb) th.style.backgroundImage = `url("${s.thumb}")`;
    const nm = document.createElement('div'); nm.className = 'nm';
    nm.textContent = s.type === 'screen' ? (list.length > 1 ? `Screen ${i + 1}` : 'Entire screen') : s.name;
    nm.title = s.name;
    d.append(th, nm);
    d.onclick = () => { selected = s.id; render(); };
    d.ondblclick = () => { selected = s.id; start(); };
    grid.appendChild(d);
  });
  $('start').disabled = !selected;
  $('tabScreen').classList.toggle('active', type === 'screen');
  $('tabWindow').classList.toggle('active', type === 'window');
}

async function loadMics(preferred) {
  const sel = $('micDevice'); sel.innerHTML = '';
  try {
    // ask once so device labels are available
    const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach(t => t.stop());
  } catch { }
  const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
  if (!devs.length) { sel.innerHTML = '<option value="default">No microphone found</option>'; return; }
  devs.forEach(d => {
    const o = document.createElement('option'); o.value = d.deviceId; o.textContent = d.label || 'Microphone';
    if (d.deviceId === preferred) o.selected = true; sel.appendChild(o);
  });
}

function start() {
  if (!selected) return;
  api.startRecording({
    sourceId: selected, sourceType: type,
    mic: $('mic').checked, micDeviceId: $('micDevice').value,
    systemAudio: $('sys').checked, countdown: $('cd').checked, quality: $('q').value
  });
}

$('tabScreen').onclick = () => { type = 'screen'; render(); };
$('tabWindow').onclick = () => { type = 'window'; render(); };
$('btnRefresh').onclick = load;
$('cancel').onclick = () => api.cancelPicker();
$('start').onclick = start;
$('mic').onchange = () => { $('micDevice').disabled = !$('mic').checked; };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') api.cancelPicker(); if (e.key === 'Enter') start(); });

(async () => {
  const { settings = {}, systemAudioSupported = true } = await api.getInit();
  if (!systemAudioSupported) { $('sys').checked = false; $('sysLbl').style.display = 'none'; } // not available via Electron on macOS
  type = settings.lastSourceType === 'window' ? 'window' : 'screen';
  $('mic').checked = settings.mic !== false;
  if (systemAudioSupported) $('sys').checked = !!settings.systemAudio;
  $('cd').checked = settings.countdown !== false;
  $('q').value = settings.recQuality || 'balanced';
  $('micDevice').disabled = !$('mic').checked;
  await Promise.all([load(), loadMics(settings.micDeviceId)]);
})();
