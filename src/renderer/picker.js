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
  stopCamPreview();
  api.startRecording({
    sourceId: selected, sourceType: type,
    mic: $('mic').checked, micDeviceId: $('micDevice').value,
    systemAudio: $('sys').checked, countdown: $('cd').checked, quality: $('q').value, ...voiceOpts(), ...camOpts()
  });
}

// ------------------------------------------------------------- camera (face cam) settings + live preview
let camPreview = null;
function camOpts() {
  return {
    camera: $('camOn').checked, cameraDeviceId: $('camDevice').value || 'default', camLayout: $('camLayout').value,
    camPos: $('camPos').value, camShape: $('camShape').value, camSize: $('camSize').value, camMirror: $('camMirror').checked
  };
}
function stopCamPreview() { if (camPreview) { camPreview.getTracks().forEach(t => t.stop()); camPreview = null; } $('camPrev').srcObject = null; }
async function loadCams(preferred) {
  const sel = $('camDevice'); const keep = preferred || sel.value; sel.innerHTML = '';
  const devs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
  if (!devs.length) { sel.innerHTML = '<option value="default">No camera found</option>'; return false; }
  devs.forEach((d, i) => {
    const o = document.createElement('option'); o.value = d.deviceId; o.textContent = d.label || `Camera ${i + 1}`;
    if (d.deviceId === keep) o.selected = true; sel.appendChild(o);
  });
  return true;
}
async function updateCam() {
  const on = $('camOn').checked;
  $('camRow').classList.toggle('camoff', !on); // not 'off': .voice.off blocks all clicks, including this checkbox
  $('camPosLbl').classList.toggle('hidden', $('camLayout').value === 'side');
  $('camSizeLbl').classList.toggle('hidden', $('camLayout').value === 'side');
  $('camPrev').classList.toggle('mirror', $('camMirror').checked);
  if (!on) { stopCamPreview(); $('camState').textContent = ''; return; }
  const id = $('camDevice').value;
  const want = id && id !== 'default' ? id : null;
  const cur = camPreview && camPreview.getVideoTracks()[0];
  if (cur && cur.readyState === 'live' && (!want || cur.getSettings().deviceId === want)) return;
  stopCamPreview();
  try {
    camPreview = await navigator.mediaDevices.getUserMedia({ video: { deviceId: want ? { exact: want } : undefined, width: { ideal: 320 }, height: { ideal: 180 } } });
    $('camPrev').srcObject = camPreview; $('camState').textContent = '';
    if (!$('camDevice').options.length || !$('camDevice').options[0].textContent || /^Camera \d/.test($('camDevice').options[0].textContent)) await loadCams(camPreview.getVideoTracks()[0].getSettings().deviceId);
  } catch (e) {
    $('camState').textContent = e.name === 'NotAllowedError' ? 'Camera access is blocked – check your privacy settings.' : 'Camera not available.';
  }
}
['camOn', 'camDevice', 'camLayout', 'camMirror'].forEach(id => { $(id).onchange = updateCam; });
window.addEventListener('beforeunload', stopCamPreview);

// ------------------------------------------------------------- voice enhancer settings + mic test
function voiceOpts() {
  return { voicePreset: $('voicePreset').value, micBoost: Number($('micBoost').value) || 0, autoLevel: $('autoLevel').checked, micDeviceId: $('micDevice').value };
}
function updateVoiceUi() {
  $('boostVal').textContent = '+' + $('micBoost').value + ' dB';
  $('voice').classList.toggle('off', !$('mic').checked);
  $('autoLevel').disabled = $('voicePreset').value === 'off';
}
Object.entries(VoiceFX.LABELS).forEach(([v, l]) => { const o = document.createElement('option'); o.value = v; o.textContent = l; $('voicePreset').appendChild(o); });
$('micBoost').oninput = updateVoiceUi;
$('voicePreset').onchange = updateVoiceUi;

const test = { raw: null, pre: null, ctx: null, playing: null };
function stopPlayback() {
  if (test.playing) { try { test.playing.stop(); } catch { } test.playing = null; }
  if (test.ctx) { test.ctx.close().catch(() => { }); test.ctx = null; }
}
function recordStream(stream, ms) {
  return new Promise((resolve) => {
    const mr = new MediaRecorder(stream); const parts = [];
    mr.ondataavailable = (e) => e.data && e.data.size && parts.push(e.data);
    mr.onstop = () => resolve(new Blob(parts, { type: mr.mimeType }));
    mr.start(); setTimeout(() => mr.stop(), ms);
  });
}
$('testMic').onclick = async () => {
  stopPlayback();
  const o = voiceOpts(), streams = [];
  $('testMic').disabled = true; $('playRaw').classList.add('hidden'); $('playFx').classList.add('hidden');
  try {
    // "Original" = microphone with all processing off; the second capture gets the same browser-side
    // noise suppression / auto volume as a real recording, and the enhancer chain is applied on playback.
    const raw = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: o.micDeviceId !== 'default' ? { exact: o.micDeviceId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    streams.push(raw);
    let pre = raw;
    try { pre = await navigator.mediaDevices.getUserMedia({ audio: VoiceFX.constraints(o) }); streams.push(pre); } catch { }
    for (let i = 5; i > 0; i--) setTimeout(() => { $('testState').textContent = `Speak now… ${i}`; }, (5 - i) * 1000);
    const [a, b] = await Promise.all([recordStream(raw, 5000), pre === raw ? null : recordStream(pre, 5000)]);
    test.raw = a; test.pre = b || a;
    $('testState').textContent = 'Compare:';
    $('playRaw').classList.remove('hidden'); $('playFx').classList.remove('hidden');
  } catch (e) {
    $('testState').textContent = 'Microphone not available: ' + (e.message || e.name);
  } finally {
    streams.forEach(s => s.getTracks().forEach(t => t.stop()));
    $('testMic').disabled = false;
  }
};
async function play(blob, enhanced) {
  stopPlayback();
  const ctx = new AudioContext(); test.ctx = ctx;
  const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
  const src = ctx.createBufferSource(); src.buffer = buf;
  const out = enhanced ? (await VoiceFX.build(ctx, src, voiceOpts())).output : src; // uses the current settings
  out.connect(ctx.destination);
  src.onended = () => { if (test.playing === src) stopPlayback(); };
  test.playing = src; src.start();
}
$('playRaw').onclick = () => test.raw && play(test.raw, false);
$('playFx').onclick = () => test.pre && play(test.pre, true);

$('tabScreen').onclick = () => { type = 'screen'; render(); };
$('tabWindow').onclick = () => { type = 'window'; render(); };
$('btnRefresh').onclick = load;
$('cancel').onclick = () => { stopCamPreview(); api.cancelPicker(); };
$('start').onclick = start;
$('mic').onchange = () => { $('micDevice').disabled = !$('mic').checked; updateVoiceUi(); };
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
  $('voicePreset').value = VoiceFX.PRESETS[settings.voicePreset] !== undefined ? settings.voicePreset : 'natural';
  $('micBoost').value = String(settings.micBoost || 0);
  $('autoLevel').checked = settings.autoLevel !== false;
  updateVoiceUi();
  $('camOn').checked = !!settings.camera;
  ['camLayout', 'camPos', 'camShape', 'camSize'].forEach(k => { if (settings[k]) $(k).value = settings[k]; });
  $('camMirror').checked = settings.camMirror !== false;
  await Promise.all([load(), loadMics(settings.micDeviceId), loadCams(settings.cameraDeviceId)]);
  updateCam();
})();
