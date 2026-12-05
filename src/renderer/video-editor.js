'use strict';
hydrateIcons();
const $ = (id) => document.getElementById(id);
const video = $('video'), cv = $('cv'), ctx = cv.getContext('2d');
let W = 16, H = 9, duration = 0, trimStart = 0, trimEnd = 0;
let ann, props, rail, view = 1, fitMode = true, init = {}, dirty = true, exporting = false;
let audio = null; // { ac, src, fxIn, fxOut, preview, dest, ready }
const voice = { preset: 'off', volume: 0, noAudio: false }; // saved in the project file
const FRAME = 1 / 30;
// face cam: separate camera track kept in sync with the screen video and composited when drawing (see facecam.js)
const cam = { el: null, offset: 0, cfg: null };
let splits = [], selSeg = null, wave = null;
let aclips = [], selClip = null, selTrack = null, zoomRange = null, pendingRange = null, voRec = null; // extra audio on the timeline: music / voice-over clips // timeline: split points, selected section [a,b], audio peaks
const BAR_COLORS = { cut: '#ef4444', mute: '#f59e0b', camseg: '#34d399', rect: '#f87171', ellipse: '#fb923c', arrow: '#fbbf24', pen: '#a3e635', highlight: '#fde047', blur: '#94a3b8', text: '#60a5fa', caption: '#e5e7eb', step: '#f472b6', image: '#c084fc', zoom: '#22d3ee' };

// ------------------------------------------------------------------ rendering
const now = () => video.currentTime || 0;
function render() {
  const playing = !video.paused && !video.ended;
  FaceCam.compose(ctx, W, H, cam.el, cam.cfg, (c, src) => Annot.renderScene(c, {
    source: src || (video.readyState >= 2 ? video : null), W, H, objects: ann ? ann.objects : [], t: now(), isVideo: true,
    zoom: playing, editing: !playing, selectedId: ann && ann.selId, viewScale: view
  }), !playing, camSegs(), now());
  drawOverlays(ctx, W, H);
}
// a finished frame (export, frame screenshot): screen + annotations + camera at w x h, at time t.
// The fast export passes decoded frames as the screen and camera sources instead of the <video> elements.
function composeFinal(c, w, h, t = now(), screen = video, camEl = cam.el) {
  FaceCam.compose(c, w, h, camEl, cam.cfg, (cc, src) => Annot.renderScene(cc, { source: src || screen, W: w, H: h, objects: ann.objects, t, isVideo: true, zoom: true, editing: false }), false, camSegs(), t);
  drawOverlays(c, w, h, t);
}
// ---- cut-out and muted sections (timeline bars of type 'cut' / 'mute')
const cutsMerged = () => {
  const cs = ann ? ann.objects.filter(o => o.type === 'cut').map(o => [o.t0, o.t1]).sort((a, b) => a[0] - b[0]) : [], out = [];
  for (const c of cs) { const l = out[out.length - 1]; if (l && c[0] <= l[1] + 1e-6) l[1] = Math.max(l[1], c[1]); else out.push([c[0], c[1]]); }
  return out;
};
const inMute = (t) => !!ann && ann.objects.some(o => o.type === 'mute' && t >= o.t0 && t < o.t1);
// removed time inside [trimStart, t]
function cutBefore(t) { let s = 0; for (const [a, b] of cutsMerged()) s += Math.max(0, Math.min(b, t, trimEnd) - Math.max(a, trimStart)); return s; }
const finalLength = () => Math.max(0, trimEnd - trimStart - cutBefore(trimEnd));
// While playing (and while exporting) jump over cut sections and silence muted ones.
function applySections() {
  const t = now(), c = cutsMerged().find(([a, b]) => t >= a - 0.001 && t < b - 0.001);
  if (c && !video.paused) {
    if (c[1] >= trimEnd - 0.01) { if (!exporting) { video.pause(); video.currentTime = trimEnd; } else video.currentTime = trimEnd; }
    else video.currentTime = c[1];
  }
  if (audio) { const g = inMute(t) || !!c ? 0 : 1; if (audio.secGain !== g) { audio.secGain = g; audio.fxOut.gain.setTargetAtTime(g, audio.ac.currentTime, 0.008); } }
}
const camSegs = () => ann ? ann.objects.filter(o => o.type === 'camseg') : [];
// keep the camera element at (video time - offset); small drift is corrected while playing
function camSync(force) {
  if (!cam.el) return;
  const d = isFinite(cam.el.duration) ? cam.el.duration : Infinity;
  const t = Math.max(0, Math.min(d - 0.05, now() - cam.offset));
  if (force || Math.abs(cam.el.currentTime - t) > 0.25) { try { cam.el.currentTime = t; } catch { } }
}
function loop() {
  const playing = !video.paused && !video.ended;
  if (playing && !exporting && now() >= trimEnd - 0.005) { video.pause(); video.currentTime = trimEnd; }
  if (playing) { applySections(); camSync(false); } else if (audio && audio.secGain === 0) applySections();
  clipsSync(false);
  if (voRec && !playing && voRec.live) stopVoiceOver();
  if (playing || dirty) { dirty = false; render(); updateTime(); }
  requestAnimationFrame(loop);
}
const mark = () => { dirty = true; };

function applyView() {
  const st = $('stage');
  if (fitMode) view = Math.min(1, (st.clientWidth - 40) / W, (st.clientHeight - 30) / H);
  view = Math.max(0.05, Math.min(8, view));
  cv.style.width = Math.round(W * view) + 'px'; cv.style.height = Math.round(H * view) + 'px';
  $('zLbl').textContent = Math.round(view * 100) + '%'; mark();
}
function zoomBy(f) { fitMode = false; view *= f; applyView(); }

// ------------------------------------------------------------------ audio graph
// video -> fxIn -> [voice chain, see voice.js] -> fxOut -> preview (speakers) + dest (export)
function ensureAudio() {
  if (audio) return audio;
  const ac = new AudioContext();
  const src = ac.createMediaElementSource(video);
  const fxIn = ac.createGain(), fxOut = ac.createGain();
  const preview = ac.createGain(); const dest = ac.createMediaStreamDestination();
  // original sound goes through origMute (the 'No audio' switch); music and voice-over clips join at clipBus
  const origMute = ac.createGain(), clipBus = ac.createGain(); origMute.gain.value = voice.noAudio ? 0 : 1;
  src.connect(fxIn); fxIn.connect(fxOut); fxOut.connect(origMute); origMute.connect(preview); origMute.connect(dest);
  clipBus.connect(preview); clipBus.connect(dest); preview.connect(ac.destination);
  // fxIn -> fxOut is the direct path until the voice chain is built
  preview.gain.value = $('mute').checked ? 0 : 1;
  audio = { ac, src, fxIn, fxOut, preview, dest, origMute, clipBus, chain: null, ready: Promise.resolve(), secGain: 1 };
  applyVoice();
  return audio;
}
// (Re)build the voice chain with the current settings. Playback keeps running; export waits on audio.ready.
let voiceSeq = 0;
function applyVoice() {
  if (!audio) return;
  const seq = ++voiceSeq, a = audio;
  a.ready = (async () => {
    const built = await VoiceFX.build(a.ac, a.fxIn, { voicePreset: voice.preset, micBoost: voice.volume, autoLevel: false });
    if (seq !== voiceSeq) { try { a.fxIn.disconnect(built.first); } catch { } built.output.disconnect(); return; } // superseded by a newer change
    if (a.chain) { try { a.fxIn.disconnect(a.chain.first); } catch { } a.chain.output.disconnect(); } // detach the old chain
    else { try { a.fxIn.disconnect(a.fxOut); } catch { } } // or the fallback direct path
    built.output.connect(a.fxOut); a.chain = built;
  })().catch((e) => { console.warn('voice chain failed', e); a.fxIn.connect(a.fxOut); });
}
function voiceUi() {
  $('vPreset').value = voice.preset; $('vVol').value = String(voice.volume); $('vNoAudio').checked = voice.noAudio;
  $('vVolVal').textContent = (voice.volume > 0 ? '+' : '') + voice.volume + ' dB';
  $('audioCtl').classList.toggle('off', voice.noAudio);
  if (audio) { audio.origG = null; clipsSync(false); }
}
function setVoice(patch) { Object.assign(voice, patch); voiceUi(); applyVoice(); buildTracks(); saveSoon(); }

// Normalize: render the (trimmed) audio through the current chain offline, measure the speech level
// (blocks quieter than -50 dBFS are ignored, so pauses don't count) and set the volume to hit TARGET_DB.
const TARGET_DB = -18;
async function normalize() {
  const btn = $('vNorm'); if (btn.disabled) return;
  btn.disabled = true; const label = btn.textContent; btn.textContent = 'Analysing…';
  try {
    const data = await (await fetch(init.mediaUrl)).arrayBuffer();
    const decoded = await new AudioContext().decodeAudioData(data);
    const sr = decoded.sampleRate, start = Math.floor(trimStart * sr);
    const len = Math.min(Math.floor((trimEnd - trimStart) * sr), decoded.length - start, sr * 60 * 20); // first 20 min is plenty
    if (len <= sr * 0.5) throw new Error('recording is too short');
    const off = new OfflineAudioContext(1, len, sr);
    const buf = off.createBuffer(decoded.numberOfChannels, len, sr);
    for (let c = 0; c < decoded.numberOfChannels; c++) buf.copyToChannel(decoded.getChannelData(c).subarray(start, start + len), c);
    const s = off.createBufferSource(); s.buffer = buf;
    const chain = await VoiceFX.build(off, s, { voicePreset: voice.preset, micBoost: 0 });
    chain.output.connect(off.destination); s.start();
    const out = (await off.startRendering()).getChannelData(0);
    const block = Math.floor(sr * 0.4), levels = [];
    for (let i = 0; i + block <= out.length; i += block) {
      let e = 0; for (let j = i; j < i + block; j++) e += out[j] * out[j];
      const db = 10 * Math.log10(e / block + 1e-12); if (db > -50) levels.push(db);
    }
    if (!levels.length) { UI.toast('No speech found to normalize'); return; }
    const mean = 10 * Math.log10(levels.reduce((x, d) => x + Math.pow(10, d / 10), 0) / levels.length);
    const vol = Math.max(-20, Math.min(18, Math.round(TARGET_DB - mean)));
    setVoice({ volume: vol });
    UI.toast(`Volume set to ${vol > 0 ? '+' : ''}${vol} dB for a consistent level`);
  } catch (e) {
    UI.toast('Could not analyse the audio: ' + (e.message || e), 4000);
  } finally { btn.disabled = false; btn.textContent = label; }
}

// ------------------------------------------------------------------ transport
function updateTime() {
  const fin = finalLength();
  $('time').innerHTML = `<b>${UI.fmt(now())}</b> / ${UI.fmt(duration)}` + (Math.abs(fin - duration) > 0.05 ? ` <span title="Length of the exported video after trimming and cutting" style="color:var(--warn)">→ ${UI.fmt(fin)}</span>` : '');
  const r = $('ruler'); if (!duration) return;
  $('playhead').style.left = (r.offsetLeft + now() / duration * r.clientWidth) + 'px';
  const ps = video.paused ? 'play' : 'pause'; // only replace the icon when it changes: rebuilding it every frame
  if ($('play').dataset.state !== ps) { $('play').dataset.state = ps; $('play').innerHTML = icon(ps); } // swallowed the mouse click
}
function playStart() { const c = cutsMerged().find(([a]) => a <= 0.01); return c ? Math.min(duration, c[1]) : 0; }
function playEnd() { const c = cutsMerged().find(([, b]) => b >= duration - 0.01); return c ? Math.max(0, c[0]) : duration; }
function togglePlay() {
  // video.play() must be called synchronously, in direct response to the click/keypress, or
  // Chromium's autoplay policy can silently reject it once an `await` (e.g. resuming the audio
  // context) separates the call from the user gesture — that's what made clicking the button
  // appear to do nothing while the Space-bar shortcut (issued the same way) happened to work.
  if (exporting) return;
  if (video.paused) {
    if (now() >= playEnd() - 0.05 || now() < playStart()) video.currentTime = playStart();
    ann.select(null);
    const playPromise = video.play();
    const a = ensureAudio();
    if (a.ac.state === 'suspended') a.ac.resume().catch(() => { });
    if (playPromise) playPromise.catch(() => { });
  } else video.pause();
  mark();
}
function seek(t) { video.currentTime = Math.max(0, Math.min(duration, t)); mark(); }

// ------------------------------------------------------------------ timeline
function pxToTime(clientX) { const r = $('ruler').getBoundingClientRect(); return Math.max(0, Math.min(duration, (clientX - r.left) / r.width * duration)); }

function buildRuler() {
  const r = $('ruler'); r.innerHTML = '';
  if (!duration) return;
  const width = r.clientWidth || 800;
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  const step = steps.find(s => width / (duration / s) >= 60) || 600;
  for (let t = 0; t <= duration + 1e-6; t += step) {
    const d = document.createElement('div'); d.className = 'tick'; d.style.left = (t / duration * 100) + '%';
    d.textContent = UI.fmt(t).replace(/\.0$/, ''); r.appendChild(d);
  }
  const a = document.createElement('div'); a.className = 'trimmed'; a.style.left = '0'; a.style.width = (trimStart / duration * 100) + '%';
  const b = document.createElement('div'); b.className = 'trimmed'; b.style.left = (trimEnd / duration * 100) + '%'; b.style.right = '0';
  r.append(a, b);
  for (const [a, b] of cutsMerged()) { // cut-out parts: red hatch on the ruler
    const d = document.createElement('div'); d.className = 'cutmark'; d.style.left = (Math.max(0, a) / duration * 100) + '%'; d.style.width = (Math.max(0, Math.min(duration, b) - Math.max(0, a)) / duration * 100) + '%'; r.appendChild(d);
  }
  buildTracks();
}
function dragEl(el, onMove, onEnd) {
  el.addEventListener('pointerdown', (e) => {
    e.stopPropagation(); e.preventDefault(); el.setPointerCapture(e.pointerId);
    const mv = (ev) => onMove(pxToTime(ev.clientX));
    const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); onEnd && onEnd(); };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
  });
}

// ---- tracks: OVERLAY (inserted video / images), VIDEO (screen), CAMERA, AUDIO, MUSIC, VOICE-OVER.
// Split points are shared by the recording's own tracks; a section is selected on ONE track at a time
// (selTrack) and the right-click menu offers what makes sense for that track.
function segments() { const pts = [0, ...splits.filter(t => t > 0.02 && t < duration - 0.02), duration].sort((a, b) => a - b); const out = []; for (let i = 0; i + 1 < pts.length; i++) out.push([pts[i], pts[i + 1]]); return out; }
function segAt(t) { return segments().find(([a, b]) => t >= a && t < b) || null; }
const pct = (t) => (t / duration * 100) + '%';
const sameSeg = (s, a, b) => !!s && Math.abs(s[0] - a) < 1e-6 && Math.abs(s[1] - b) < 1e-6;
const isVisual = (c) => c.kind === 'video' || c.kind === 'image';
const TRACK_NAMES = { video: 'Video', camera: 'Camera', audio: 'Audio' };
function trackRow(kind, label) { const d = document.createElement('div'); d.className = 'track ' + kind; const l = document.createElement('div'); l.className = 'tlabel'; l.textContent = label; d.appendChild(l); return d; }
function ovBox(cls, a, b, text) { const d = document.createElement('div'); d.className = 'ov ' + cls; d.style.left = pct(Math.max(0, a)); d.style.width = ((Math.min(duration, b) - Math.max(0, a)) / duration * 100) + '%'; if (text) d.textContent = text; return d; }
function selectSection(track, t) { selTrack = track; selSeg = segAt(t); selClip = null; clipUi(); ann.select(null); }
function buildTracks() {
  const T = $('tracks'); T.innerHTML = '';
  if (!duration || !ann) return;
  const width = $('ruler').clientWidth; const segs = segments();
  const rows = [];
  if (aclips.some(isVisual)) rows.push(clipRow('overlay', 'OVERLAY · inserted video & images'));
  const segRow = (track, label, cls, range) => {
    const r = trackRow(track === 'audio' ? 'audio' : 'video', label); r.dataset.track = track;
    segs.forEach(([a, b]) => {
      const A = range ? Math.max(a, range[0]) : a, B = range ? Math.min(b, range[1]) : b; if (B <= A) return;
      const e = document.createElement('div'); e.className = 'clip ' + cls + (selTrack === track && sameSeg(selSeg, a, b) ? ' sel' : '');
      e.style.left = pct(A); e.style.width = ((B - A) / duration * 100) + '%'; r.appendChild(e);
    });
    return r;
  };
  const v = segRow('video', 'VIDEO · screen', 'v');
  ann.objects.filter(o => o.type === 'zoom').forEach(o => v.appendChild(ovBox('zm', o.t0, o.t1, 'Zoom')));
  rows.push(v);
  if (cam.el) {
    const cd = isFinite(cam.el.duration) ? cam.el.duration : Infinity;
    const c = segRow('camera', 'CAMERA · face', 'c', [Math.max(0, cam.offset), Math.min(duration, cam.offset + cd)]);
    camSegs().forEach(o => c.appendChild(ovBox('cs', o.t0, o.t1, 'Camera: ' + (UI.CAM_MODES[o.mode] || o.mode))));
    rows.push(c);
  }
  const au = segRow('audio', 'AUDIO · voice', 'a');
  const cvw = document.createElement('canvas'); cvw.className = 'wave'; cvw.width = Math.max(200, Math.round(width)); cvw.height = 46; au.appendChild(cvw);
  drawWave(cvw);
  ann.objects.filter(o => o.type === 'mute').forEach(o => au.appendChild(ovBox('mute', o.t0, o.t1, 'Muted')));
  rows.push(au);
  for (const [kind, label] of [['music', 'MUSIC'], ['voice', 'VOICE-OVER']]) { if (aclips.some(c => c.kind === kind)) rows.push(clipRow(kind, label)); }
  rows.forEach(r => {
    r.style.width = width + 'px';
    if (r.dataset.clips) { T.appendChild(r); return; }
    if (trimStart > 0) r.appendChild(ovBox('trim', 0, trimStart));
    if (trimEnd < duration) r.appendChild(ovBox('trim', trimEnd, duration));
    for (const [a, b] of cutsMerged()) r.appendChild(ovBox('cut', a, b));
    const track = r.dataset.track;
    r.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); r.setPointerCapture(e.pointerId); if (!video.paused) video.pause();
      const t = pxToTime(e.clientX); selectSection(track, t); seek(t); buildTracks();
      const mv = (ev) => seek(pxToTime(ev.clientX));
      const up = () => { r.removeEventListener('pointermove', mv); r.removeEventListener('pointerup', up); };
      r.addEventListener('pointermove', mv); r.addEventListener('pointerup', up);
    });
    r.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!video.paused) video.pause(); const t = pxToTime(e.clientX); selectSection(track, t); seek(t); buildTracks(); sectionMenu(track, t, e.clientX, e.clientY); });
    T.appendChild(r);
  });
}
function drawWave(c) {
  const g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height);
  if (!wave) { g.fillStyle = '#64748b'; g.font = '11px sans-serif'; g.fillText(wave === false ? 'No audio in this recording' : 'Reading audio…', 90, c.height / 2 + 4); return; }
  const mid = c.height / 2; g.fillStyle = voice.noAudio ? '#475569' : '#4ade80';
  for (let x = 0; x < c.width; x++) { const k = Math.min(wave.length - 1, Math.floor(x / c.width * wave.length)); const h = Math.max(1, wave[k] * (mid - 3)); g.fillRect(x, mid - h, 1, h * 2); }
}
async function loadWave() {
  try {
    const res = await fetch(init.mediaUrl); const len = Number(res.headers.get('content-length')) || 0;
    if (len > 400e6) { wave = false; buildTracks(); return; } // too big to decode just for a picture
    const decoded = await new AudioContext().decodeAudioData(await res.arrayBuffer());
    const n = 2400, ch = decoded.getChannelData(0), per = Math.max(1, Math.floor(ch.length / n)), peaks = new Float32Array(n);
    for (let i = 0; i < n; i++) { let m = 0; const o = i * per; for (let k = 0; k < per; k += 8) { const v = Math.abs(ch[o + k] || 0); if (v > m) m = v; } peaks[i] = Math.min(1, Math.sqrt(m)); }
    wave = peaks;
  } catch { wave = false; }
  buildTracks();
}

// ---- right-click menus (plain HTML, so they look and behave the same on macOS and Windows)
function closeMenu() { const m = document.getElementById('ctxmenu'); if (m) m.remove(); }
function showMenu(x, y, items) {
  closeMenu();
  const m = document.createElement('div'); m.id = 'ctxmenu'; m.className = 'ctxmenu';
  for (const it of items) {
    if (it === '-') { const s = document.createElement('div'); s.className = 'sep'; m.appendChild(s); continue; }
    if (it.header) { const h = document.createElement('div'); h.className = 'hdr'; h.textContent = it.header; m.appendChild(h); continue; }
    const b = document.createElement('div'); b.className = 'item' + (it.disabled ? ' dis' : '') + (it.danger ? ' danger' : '');
    b.innerHTML = `<span>${it.checked ? '✓ ' : ''}${it.label}</span>${it.key ? `<span class="k">${it.key}</span>` : ''}`;
    if (!it.disabled) b.addEventListener('click', (e) => { e.stopPropagation(); closeMenu(); it.run(); });
    m.appendChild(b);
  }
  document.body.appendChild(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 4)) + 'px';
  m.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + 'px';
}
document.addEventListener('pointerdown', (e) => { if (!e.target.closest || !e.target.closest('#ctxmenu')) closeMenu(); }, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); }, true);
window.addEventListener('blur', closeMenu);

function sectionMenu(track, t, x, y) {
  const s = selSeg; if (!s) return;
  const [a, b] = s, range = `${UI.fmt(a)} – ${UI.fmt(b)}`;
  const cut = cutsMerged().find(([p, q]) => t >= p && t < q);
  const items = [{ header: `${TRACK_NAMES[track]} · section ${range}` }];
  if (cut) items.push({ label: 'Restore this cut-out part', run: () => restoreCut(t) }, '-');
  items.push({ label: 'Split here', key: 'S', run: splitHere });
  if (track === 'video') {
    items.push('-',
      { label: 'Zoom into part of the screen…', run: () => zoomSection() },
      { label: 'Add caption for this section', run: () => captionSection() },
      { label: 'Blur part of the screen…', run: () => toolSection('blur') },
      { label: 'Highlight part of the screen…', run: () => toolSection('highlight') },
      '-',
      { label: 'Insert video clip here (overlay)…', run: () => insertVisual('video', t) },
      { label: 'Insert image here (overlay)…', run: () => insertVisual('image', t) });
  } else if (track === 'camera') {
    items.push('-',
      { label: 'Hide camera in this section', run: () => camSection('hidden') },
      { label: 'Face only (full screen) in this section', run: () => camSection('face') },
      { label: 'Bubble in this section', run: () => camSection('bubble') },
      { label: 'Side by side in this section', run: () => camSection('side') },
      { label: 'Reset camera in this section', run: () => camSection(null) },
      '-',
      '-',
      { label: 'Background: none', checked: (cam.cfg.bg || 'none') === 'none', run: () => setCamBg('none') },
      { label: 'Background: blur', checked: cam.cfg.bg === 'blur', run: () => setCamBg('blur') },
      { label: 'Only me (remove background)', checked: cam.cfg.bg === 'cutout', run: () => setCamBg('cutout') },
      { label: 'Background template / picture…', run: () => { $('camPanel').classList.remove('hidden'); camPanelUi(); } },
      '-',
      { label: 'Camera settings…', run: () => { $('camPanel').classList.remove('hidden'); camPanelUi(); } });
  } else {
    const muted = ann.objects.some(o => o.type === 'mute' && o.t0 < b && o.t1 > a);
    items.push('-',
      muted ? { label: 'Unmute this section', run: () => muteSection(false) } : { label: 'Mute this section', key: 'M', run: () => muteSection(true) },
      '-',
      { label: 'Add music here…', run: () => { seek(t); addMusic(); } },
      { label: 'Record voice-over from here', run: () => { seek(t); toggleVoiceOver(); } });
  }
  items.push('-', { label: 'Delete everything before here', key: '[', run: () => { seek(t); deleteBeforeAfter('before'); } },
    { label: 'Delete everything after here', key: ']', run: () => { seek(t); deleteBeforeAfter('after'); } },
    { label: 'Delete this part (all tracks)', key: 'Del', danger: true, run: deleteSection });
  showMenu(x, y, items);
}
function clipMenu(c, x, y) {
  const vis = isVisual(c), kindName = { music: 'Music', voice: 'Voice-over', video: 'Video clip', image: 'Image' }[c.kind];
  const items = [{ header: `${kindName} · ${UI.fmt(c.t0)} – ${UI.fmt(c.t0 + c.dur)}` },
    { label: 'Move start to playhead', run: () => { c.t0 = Math.max(0, Math.min(now(), duration - 0.3)); clipChanged(); } },
    { label: 'Split clip at playhead', disabled: !(now() > c.t0 + 0.1 && now() < c.t0 + c.dur - 0.1), run: () => splitClip(c) },
    { label: 'Duplicate after this clip', run: () => { const d = addClip({ ...c, t0: Math.min(duration - 0.3, c.t0 + c.dur) }); d.inP = c.inP; d.fit = c.fit; d.muteOrig = c.muteOrig; clipChanged(); } }];
  if (vis) items.push('-',
    { label: 'Full screen', checked: c.fit !== 'pip', run: () => { c.fit = 'full'; clipChanged(); } },
    { label: 'Picture in picture (corner)', checked: c.fit === 'pip', run: () => { c.fit = 'pip'; clipChanged(); } });
  if (c.kind !== 'image') items.push('-', { label: 'Silence the recording while this plays', checked: !!c.muteOrig, run: () => { c.muteOrig = !c.muteOrig; clipChanged(); } },
    ...[0, 50, 100, 150].map(p => ({ label: `Clip volume ${p}%`, checked: Math.round(c.vol * 100) === p, run: () => { c.vol = p / 100; if (c.gain) c.gain.gain.value = c.vol; clipUi(); clipChanged(); } })));
  items.push('-', { label: 'Delete clip', key: 'Del', danger: true, run: removeClip });
  showMenu(x, y, items);
}
function laneMenu(kind, t, x, y) {
  const items = [{ header: { overlay: 'Overlay', music: 'Music', voice: 'Voice-over' }[kind] + ' track · ' + UI.fmt(t) }];
  if (kind === 'overlay') items.push({ label: 'Insert video clip here…', run: () => insertVisual('video', t) }, { label: 'Insert image here…', run: () => insertVisual('image', t) });
  else if (kind === 'music') items.push({ label: 'Add music here…', run: () => { seek(t); addMusic(); } });
  else items.push({ label: 'Record voice-over from here', run: () => { seek(t); toggleVoiceOver(); } });
  showMenu(x, y, items);
}

// ---- section actions (apply to the selected section of one track only)
function restoreCut(t) { const before = ann.objects.length; ann.objects.filter(o => o.type === 'cut' && t >= o.t0 && t < o.t1).forEach(o => { ann.select(o); ann.deleteSelected(); }); if (ann.objects.length !== before) { buildRuler(); UI.toast('Cut-out part restored'); } }
function zoomSection() {
  if (exporting) return;
  if (!selSeg) { UI.toast('Click a section on the VIDEO track first (use Split to make one), then Zoom section', 4500); return; }
  video.pause(); zoomRange = [selSeg[0], selSeg[1]]; seek(Math.min(duration, selSeg[0] + 0.05)); pickTool('zoom'); rail && rail.setActive('zoom');
  UI.toast('Drag over the area of the screen to zoom into. It applies to this section of the video only', 5000);
}
function toolSection(tool) {
  if (!selSeg) return; const [a, b] = selSeg; video.pause(); seek(Math.min(duration, a + 0.05)); pickTool(tool); rail && rail.setActive(tool);
  pendingRange = [a, b]; UI.toast('Drag over the area on the video. It shows for this section only', 4500);
}
function captionSection() { if (!selSeg) return; const [a, b] = selSeg; seek(a + 0.02); const o = ann.addCaption(); if (o) { o.t0 = a; o.t1 = b; ann.changed(); props.refresh({ focusText: true }); } }
function camSection(mode) {
  if (!selSeg || !cam.cfg) return; const [a, b] = selSeg;
  ann.pushHistory();
  ann.objects = ann.objects.filter(o => !(o.type === 'camseg' && o.t0 >= a - 1e-6 && o.t1 <= b + 1e-6)); // replace bars inside the section
  ann.objects.forEach(o => { if (o.type === 'camseg' && o.t0 < b && o.t1 > a) { if (o.t0 < a) o.t1 = a; else o.t0 = b; } });
  if (mode) ann.objects.push({ id: 'cs' + Date.now().toString(36), type: 'camseg', mode, t0: a, t1: b });
  ann.select(null); ann.changed(); mark();
  UI.toast(mode ? `Camera: ${UI.CAM_MODES[mode]} for ${UI.fmt(a)} – ${UI.fmt(b)}` : 'Camera back to the default for this section', 3000);
}
function muteSection(on) {
  if (!selSeg) return; const [a, b] = selSeg;
  if (on) { ann.add({ id: 'mu' + Date.now().toString(36), type: 'mute', t0: a, t1: b }, false); ann.changed(); }
  else { ann.pushHistory(); ann.objects = ann.objects.filter(o => !(o.type === 'mute' && o.t0 < b && o.t1 > a)); ann.changed(); }
  buildRuler();
}

// ---- clips: music, voice-over, inserted video and images. Each has a start on the timeline (t0), a length (dur)
// and an in-point inside its file (inP); drag the bar to move it, drag its edges to trim it.
function clipRow(kind, label) {
  const r = trackRow('sub', label); r.dataset.clips = kind;
  const mine = aclips.filter(x => kind === 'overlay' ? isVisual(x) : x.kind === kind);
  for (const c of mine) {
    const b = document.createElement('div'); b.className = 'clip ' + ({ music: 'm', voice: 'vo', video: 'ov', image: 'im' }[c.kind]) + (selClip === c.id ? ' sel' : '');
    const place = () => { b.style.left = pct(Math.min(c.t0, duration)); b.style.width = (Math.max(0.4, Math.min(c.dur, duration - c.t0)) / duration * 100) + '%'; };
    place();
    b.textContent = ({ music: '♪ ', voice: '🎙 ', video: '▶ ', image: '🖼 ' }[c.kind]) + c.name + (c.fit === 'pip' ? ' · PiP' : '');
    b.title = `${c.name}\n${UI.fmt(c.t0)} → ${UI.fmt(c.t0 + c.dur)}\nDrag to move · drag the edges to trim · right-click for more`;
    const eh = document.createElement('div'); eh.className = 'eh l'; const er = document.createElement('div'); er.className = 'eh r'; b.append(eh, er);
    b.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation(); b.setPointerCapture(e.pointerId); if (!video.paused && !voRec) video.pause();
      selClip = c.id; selSeg = null; selTrack = null; ann.select(null); clipUi(); document.querySelectorAll('.track .clip.sel').forEach(x => x.classList.remove('sel')); b.classList.add('sel');
      const mode = e.target === eh ? 'l' : e.target === er ? 'r' : 'm', x0 = pxToTime(e.clientX), g = { t0: c.t0, dur: c.dur, inP: c.inP };
      const max = c.srcDur > 0 ? c.srcDur : Infinity; let moved = false;
      const mv = (ev) => {
        const d = pxToTime(ev.clientX) - x0; moved = true;
        if (mode === 'm') c.t0 = Math.max(0, Math.min(Math.max(0, duration - 0.3), g.t0 + d));
        else if (mode === 'l') { const dd = Math.max(-Math.min(g.inP, g.t0), Math.min(g.dur - 0.3, d)); c.t0 = g.t0 + dd; c.inP = g.inP + dd; c.dur = g.dur - dd; }
        else c.dur = Math.max(0.3, Math.min(max - g.inP, duration - g.t0, g.dur + d));
        place(); if (mode !== 'm') seek(mode === 'l' ? c.t0 : c.t0 + c.dur - 0.01);
      };
      const up = () => { b.removeEventListener('pointermove', mv); b.removeEventListener('pointerup', up); if (moved) clipChanged(); else seek(Math.max(0, Math.min(duration, c.t0))); };
      b.addEventListener('pointermove', mv); b.addEventListener('pointerup', up);
    });
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); if (!video.paused) video.pause(); selClip = c.id; selSeg = null; selTrack = null; clipUi(); buildTracks(); clipMenu(c, e.clientX, e.clientY); });
    r.appendChild(b);
  }
  r.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; e.preventDefault(); if (!video.paused) video.pause(); selClip = null; selSeg = null; selTrack = null; clipUi(); seek(pxToTime(e.clientX)); buildTracks(); });
  r.addEventListener('contextmenu', (e) => { e.preventDefault(); const t = pxToTime(e.clientX); seek(t); laneMenu(kind, t, e.clientX, e.clientY); });
  return r;
}
function clipChanged() { buildTracks(); clipsSync(true); mark(); saveSoon(); }
function clipUi() {
  const c = aclips.find(x => x.id === selClip);
  $('clipCtl').classList.toggle('hidden', !c || c.kind === 'image');
  if (c) { $('clipLbl').textContent = ({ music: 'Music', voice: 'Voice-over', video: 'Clip', image: 'Image' }[c.kind]) + ' volume'; $('clipVol').value = String(Math.round(c.vol * 100)); $('clipVolVal').textContent = Math.round(c.vol * 100) + '%'; }
}
function clipNode(c) {
  if (c.el) return c;
  if (c.kind === 'image') { const im = new Image(); im.src = c.url; c.el = im; return c; }
  const a = ensureAudio(), el = document.createElement(c.kind === 'video' ? 'video' : 'audio');
  el.preload = 'auto'; el.playsInline = true; el.src = c.url;
  const g = a.ac.createGain(); g.gain.value = c.vol; a.ac.createMediaElementSource(el).connect(g); g.connect(a.clipBus);
  c.el = el; c.gain = g;
  if (c.kind === 'video') { el.addEventListener('seeked', mark); el.addEventListener('loadeddata', mark); }
  return c;
}
const clipActive = (c, t) => t >= c.t0 && t < c.t0 + c.dur;
// keep every clip at (video time - clip start + in-point); media only runs while the video plays
function clipsSync(force) {
  if (!aclips.length) { setOrigGain(0); return; }
  const playing = !video.paused && !video.ended && !voRec, t = now();
  const inCut = cutsMerged().some(([a, b]) => t >= a - 0.001 && t < b - 0.001);
  let duck = false;
  for (const c of aclips) {
    const on = !inCut && clipActive(c, t);
    if (on && c.muteOrig && c.kind !== 'image') duck = true;
    if (c.kind === 'image') { if (on) clipNode(c); continue; }
    const pos = t - c.t0 + (c.inP || 0);
    if (on && (playing || c.kind === 'video')) {
      clipNode(c);
      if (playing) {
        if (c.el.paused) { try { c.el.currentTime = pos; } catch { } c.el.play().catch(() => { }); }
        else if (force || Math.abs(c.el.currentTime - pos) > 0.3) { try { c.el.currentTime = pos; } catch { } }
      } else { if (!c.el.paused) c.el.pause(); if (force || Math.abs(c.el.currentTime - pos) > 0.05) { try { c.el.currentTime = pos; } catch { } } }
    } else if (c.el && !c.el.paused) c.el.pause();
  }
  setOrigGain(duck ? 1 : 0);
}
function setOrigGain(duck) { if (!audio) return; const g = voice.noAudio || duck ? 0 : 1; if (audio.origG !== g) { audio.origG = g; audio.origMute.gain.setTargetAtTime(g, audio.ac.currentTime, 0.01); } }
// draw inserted video / images over the finished frame (they cover the screen and the camera, like track V2)
function drawOverlays(c, w, h, t = now()) {
  if (!aclips.length || cutsMerged().some(([a, b]) => t >= a && t < b)) return;
  for (const k of aclips) {
    if (!isVisual(k) || !clipActive(k, t)) continue;
    clipNode(k); const el = k.el;
    const sw = k.kind === 'video' ? el.videoWidth : el.naturalWidth, sh = k.kind === 'video' ? el.videoHeight : el.naturalHeight;
    if (!sw || !sh || (k.kind === 'video' && el.readyState < 2)) continue;
    let bw = w, bh = h, bx = 0, by = 0;
    if (k.fit === 'pip') { bw = Math.round(w * 0.34); bh = Math.round(bw * sh / sw); bx = w - bw - Math.round(w * 0.025); by = Math.round(h * 0.04); }
    else { c.fillStyle = '#000'; c.fillRect(0, 0, w, h); }
    const s = Math.min(bw / sw, bh / sh), dw = sw * s, dh = sh * s;
    c.save();
    if (k.fit === 'pip') { c.shadowColor = 'rgba(0,0,0,.5)'; c.shadowBlur = 18; }
    c.drawImage(el, bx + (bw - dw) / 2, by + (bh - dh) / 2, dw, dh);
    c.restore();
  }
}
function probeDur(url, tag = 'audio') {
  return new Promise((res) => { const a = document.createElement(tag); a.preload = 'metadata'; a.src = url; a.addEventListener('loadedmetadata', () => res(isFinite(a.duration) ? a.duration : 0), { once: true }); a.addEventListener('error', () => res(0), { once: true }); setTimeout(() => res(0), 6000); });
}
function addClip(o) {
  const c = { id: 'ac' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), kind: o.kind, file: o.file, url: o.url, name: o.name, t0: o.t0, dur: o.dur, inP: o.inP || 0, srcDur: o.srcDur || 0, vol: o.vol == null ? 1 : o.vol, fit: o.fit || 'full', muteOrig: !!o.muteOrig };
  aclips.push(c); selClip = c.id; selSeg = null; selTrack = null; ann.select(null); clipUi(); clipChanged(); return c;
}
function splitClip(c) {
  const at = now() - c.t0; if (at <= 0.1 || at >= c.dur - 0.1) return;
  const d = addClip({ ...c, t0: c.t0 + at, dur: c.dur - at, inP: (c.inP || 0) + at }); c.dur = at; selClip = d.id; clipChanged();
}
function removeClip() {
  const c = aclips.find(x => x.id === selClip); if (!c) return;
  if (c.el && c.el.pause) { c.el.pause(); try { c.gain && c.gain.disconnect(); } catch { } }
  aclips = aclips.filter(x => x !== c); selClip = null; clipUi(); clipChanged();
  UI.toast('Removed from the timeline', 2500);
}
// bring a file in (picked or dropped) and place it at time t
async function placeFile(r, t, wantKind) {
  if (!r) return;
  const kind = r.kind === 'audio' ? (wantKind === 'voice' ? 'voice' : 'music') : r.kind;
  t = Math.max(0, Math.min(t, Math.max(0, duration - 0.3)));
  if (kind === 'image') { addClip({ kind, file: r.file, url: r.url, name: r.label || r.name, t0: t, dur: Math.min(4, duration - t) }); UI.toast('Image added for 4 s. Drag its edges to change how long it shows', 4500); return; }
  const srcDur = await probeDur(r.url, kind === 'video' ? 'video' : 'audio');
  if (!srcDur) { UI.toast('Could not read that file (unsupported format?)', 4500); return; }
  addClip({ kind, file: r.file, url: r.url, name: r.label || r.name, t0: t, dur: Math.min(srcDur, Math.max(0.3, duration - t)), srcDur, muteOrig: kind === 'video' });
  UI.toast(kind === 'video' ? 'Video inserted on the Overlay track. Right-click it for full screen / picture in picture' : 'Music added. Drag to move it, drag its edges to trim it', 5000);
}
async function addMusic() { if (exporting || voRec) return; video.pause(); const t = now(); placeFile(await api.mediaPick({ videoPath: init.path, kind: 'audio' }).catch(() => null), t); }
async function insertVisual(kind, t) { if (exporting || voRec) return; video.pause(); placeFile(await api.mediaPick({ videoPath: init.path, kind }).catch(() => null), t == null ? now() : t); }
function toggleVoiceOver() {
  if (exporting) return;
  if (voRec) { stopVoiceOver(); return; }
  // start the video straight away (inside the click, so the browser lets it play), then set up the microphone
  const startT = now() >= trimEnd - 0.2 ? trimStart : now();
  voRec = { live: false }; $('voBtn').classList.add('rec'); $('voBtn').lastChild.textContent = 'Stop voice-over';
  if (now() !== startT) video.currentTime = startT;
  const a = ensureAudio(); a.preview.gain.value = 0; if (a.ac.state === 'suspended') a.ac.resume().catch(() => { });
  ann.select(null); video.play().catch(() => { });
  startVoiceOver(startT).catch((e) => { UI.toast('Voice-over failed: ' + (e && e.message || e), 4000); cleanupVoiceOver(); });
}
async function startVoiceOver(startT) {
  const ok = await api.micCheck().catch(() => false);
  if (!ok) { UI.toast('Allow microphone access to record a voice-over', 4500); cleanupVoiceOver(); return; }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  if (!voRec) { stream.getTracks().forEach(t => t.stop()); return; }
  const mime = ['audio/webm;codecs=opus', 'audio/webm'].find(t => MediaRecorder.isTypeSupported(t)) || '';
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined), chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  video.currentTime = startT; // line the recording up with the video
  Object.assign(voRec, { rec, stream, chunks, t0: startT, started: performance.now(), live: false });
  rec.onstop = async () => {
    const vr = voRec; stream.getTracks().forEach(t => t.stop());
    const dur = (performance.now() - vr.started) / 1000;
    const buf = await new Blob(chunks, { type: 'audio/webm' }).arrayBuffer();
    cleanupVoiceOver();
    if (dur < 0.4 || !buf.byteLength) { UI.toast('That voice-over was too short'); return; }
    const r = await api.audioSaveVoiceOver({ videoPath: init.path, buf }).catch(() => null);
    if (!r) { UI.toast('Could not save the voice-over', 4000); return; }
    addClip({ kind: 'voice', file: r.file, url: r.url, name: 'Voice-over ' + UI.fmt(vr.t0), t0: vr.t0, dur, srcDur: dur });
    UI.toast('Voice-over added. Drag it to move it, right-click for more', 5000);
  };
  rec.start(250); voRec.live = true;
}
function stopVoiceOver() {
  if (!voRec) return; video.pause();
  if (voRec.rec && voRec.rec.state !== 'inactive') { voRec.live = false; voRec.rec.stop(); } else cleanupVoiceOver();
}
function cleanupVoiceOver() {
  if (voRec && voRec.stream) voRec.stream.getTracks().forEach(t => t.stop());
  voRec = null; $('voBtn').classList.remove('rec'); $('voBtn').lastChild.textContent = 'Voice-over';
  if (audio) audio.preview.gain.value = $('mute').checked ? 0 : 1;
  video.pause(); clipsSync(true); mark();
}
// drop files from Finder / Explorer straight onto the timeline (at the drop position)
$('tl').addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; $('tl').classList.add('drop'); } });
$('tl').addEventListener('dragleave', () => $('tl').classList.remove('drop'));
$('tl').addEventListener('drop', async (e) => {
  e.preventDefault(); $('tl').classList.remove('drop'); if (exporting || voRec || !duration) return;
  let t = pxToTime(e.clientX);
  for (const f of [...e.dataTransfer.files]) {
    const src = api.pathForFile(f); if (!src) continue;
    const r = await api.mediaImport({ videoPath: init.path, src }).catch(() => null);
    if (!r) { UI.toast('Not a supported video, audio or image file: ' + f.name, 4000); continue; }
    await placeFile(r, t);
    const c = aclips.find(x => x.id === selClip); if (c) t = Math.min(duration - 0.3, c.t0 + c.dur);
  }
});

function splitHere() {
  if (!duration || exporting) return; video.pause();
  const c = aclips.find(x => x.id === selClip); if (c && now() > c.t0 && now() < c.t0 + c.dur) { splitClip(c); return; }
  const t = now(); if (t < 0.1 || t > duration - 0.1) { UI.toast('Move the playhead inside the video to split'); return; }
  if (splits.some(x => Math.abs(x - t) < 0.1)) return;
  splits.push(t); splits.sort((a, b) => a - b); selSeg = segAt(t); if (!selTrack) selTrack = 'video'; buildTracks(); saveSoon();
  UI.toast('Split! Now click a part to select it – right-click it for more options', 3500);
}
function deleteBeforeAfter(which) {
  if (!duration || exporting) return; video.pause();
  const t = now(); if (t < 0.1 || t > duration - 0.1) return;
  const [a, b] = which === 'before' ? [0, t] : [t, duration];
  if (!splits.some(x => Math.abs(x - t) < 0.05)) { splits.push(t); splits.sort((x, y) => x - y); }
  ann.add({ id: 'cu' + Date.now().toString(36), type: 'cut', t0: a, t1: b }, false); ann.changed();
  selSeg = null; selTrack = null; buildRuler(); seek(which === 'before' ? t : Math.max(0, t - 0.05));
  UI.toast(which === 'before' ? 'Everything before the red line is removed. Ctrl+Z brings it back' : 'Everything after the red line is removed. Ctrl+Z brings it back', 3500);
}
function deleteSection() {
  if (!duration || exporting) return;
  if (selClip) { removeClip(); return; }
  if (!selSeg) { UI.toast('First click the part you want to delete (use Split to cut the video into parts)', 3500); return; }
  video.pause(); const [a, b] = selSeg; const at = now();
  ann.add({ id: 'cu' + Date.now().toString(36), type: 'cut', t0: a, t1: b }, false);
  ann.changed(); selSeg = null; selTrack = null; buildRuler();
  if (at >= a && at < b) seek(b >= trimEnd ? Math.max(trimStart, a - 0.05) : b);
  UI.toast('Part deleted. Playback skips it and carries on. Ctrl+Z brings it back', 4500);
}

function buildLanes() {
  const L = $('lanes'); L.innerHTML = '';
  if (!ann || !duration) return;
  const width = $('ruler').clientWidth;
  if (!ann.objects.length) { L.innerHTML = '<div class="lanes-empty">Annotations you add appear here as bars. Drag a bar to move it in time, drag its edges to change how long it shows.</div>'; return; }
  [...ann.objects].reverse().forEach(o => {
    const lane = document.createElement('div'); lane.className = 'lane'; lane.style.width = width + 'px';
    const bar = document.createElement('div'); bar.className = 'bar' + (o.id === ann.selId ? ' sel' : '');
    bar.style.background = BAR_COLORS[o.type] || '#ccc';
    const label = o.type === 'cut' ? 'Cut out' : o.type === 'mute' ? 'Muted' : o.type === 'camseg' ? 'Camera: ' + (UI.CAM_MODES[o.mode] || o.mode) : (UI.NAMES[o.type] || o.type) + (o.text ? ': ' + o.text.split('\n')[0] : o.type === 'step' ? ' ' + o.n : '');
    bar.textContent = label; bar.title = `${label}\n${UI.fmt(o.t0)} → ${UI.fmt(o.t1)}`;
    const place = () => { bar.style.left = (o.t0 / duration * 100) + '%'; bar.style.width = Math.max(0.3, (o.t1 - o.t0) / duration * 100) + '%'; };
    place();
    const el = document.createElement('div'); el.className = 'eh l'; const er = document.createElement('div'); er.className = 'eh r';
    bar.append(el, er);
    bar.addEventListener('pointerdown', (e) => {
      e.preventDefault(); bar.setPointerCapture(e.pointerId);
      if (video.paused === false) video.pause();
      if (ann.selId !== o.id) { // select without rebuilding the lanes (keeps this drag alive)
        ann.selId = o.id; props.refresh(); mark();
        L.querySelectorAll('.bar.sel').forEach(b => b.classList.remove('sel')); bar.classList.add('sel');
      }
      const mode = e.target === el ? 'l' : e.target === er ? 'r' : 'm';
      const t = pxToTime(e.clientX), g = { t0: o.t0, t1: o.t1 };
      const before = ann.snapshot(); let moved = false;
      const mv = (ev) => {
        const dt = pxToTime(ev.clientX) - t; moved = true;
        if (mode === 'm') { const len = g.t1 - g.t0; o.t0 = Math.max(0, Math.min(duration - len, g.t0 + dt)); o.t1 = o.t0 + len; }
        else if (mode === 'l') o.t0 = Math.max(0, Math.min(o.t1 - 0.1, g.t0 + dt));
        else o.t1 = Math.min(duration, Math.max(o.t0 + 0.1, g.t1 + dt));
        place(); seek(mode === 'r' ? o.t1 - 0.01 : o.t0); props.refresh(); if (o.type === 'cut') buildRuler();
      };
      const up = () => {
        bar.removeEventListener('pointermove', mv); bar.removeEventListener('pointerup', up);
        if (moved && (o.type === 'zoom' || o.type === 'camseg')) ann.enforceZoomNoOverlap(o);
        if (moved && before !== ann.snapshot()) { ann.pushHistory(before); ann.changed(); }
        else if (!moved && !(o.t0 <= now() && now() <= o.t1)) seek(o.t0);
      };
      bar.addEventListener('pointermove', mv); bar.addEventListener('pointerup', up);
    });
    lane.appendChild(bar); L.appendChild(lane);
  });
}

$('ruler').addEventListener('pointerdown', (e) => {
  const r = $('ruler'); r.setPointerCapture(e.pointerId); video.pause(); seek(pxToTime(e.clientX));
  const mv = (ev) => seek(pxToTime(ev.clientX));
  const up = () => { r.removeEventListener('pointermove', mv); r.removeEventListener('pointerup', up); };
  r.addEventListener('pointermove', mv); r.addEventListener('pointerup', up);
});

// ------------------------------------------------------------------ project autosave (sidecar file next to the video)
let saveT = null;
function saveSoon() {
  clearTimeout(saveT); $('saveState').textContent = 'Saving…';
  saveT = setTimeout(async () => {
    const ok = await api.saveProject({ videoPath: init.path, data: { version: 1, objects: ann.objects, trimStart, trimEnd, voice, camera: cam.cfg, splits, audioClips: aclips.map(({ id, kind, file, name, t0, dur, inP, srcDur, vol, fit, muteOrig }) => ({ id, kind, file, name, t0, dur, inP, srcDur, vol, fit, muteOrig })) } }).catch(() => false);
    $('saveState').textContent = ok ? 'Edits saved' : 'Could not save edits';
  }, 700);
}

// ------------------------------------------------------------------ export
function pickMime() {
  const c = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,opus', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return c.find(t => MediaRecorder.isTypeSupported(t)) || '';
}

// the parts of the timeline that end up in the export: [from, to, start in the output], cut-outs and trim removed
function keptParts() {
  const out = []; let a = trimStart, o = 0;
  for (const [x, y] of cutsMerged()) {
    if (y <= a) continue; if (x >= trimEnd) break;
    if (x > a) { out.push([a, x, o]); o += x - a; }
    a = Math.max(a, y);
  }
  if (trimEnd > a + 1e-6) out.push([a, trimEnd, o]);
  return out;
}
function exportModal() {
  const modal = document.createElement('div'); modal.className = 'modal';
  modal.innerHTML = `<div class="box"><b>Exporting video…</b><div id="xnote" class="muted" style="margin-top:4px"></div><div class="prog"><i id="xp"></i></div><div class="row"><span id="xpl" class="muted">0%</span><div style="flex:1"></div><button id="xcancel">Cancel</button></div></div>`;
  document.body.appendChild(modal);
  const ui = {
    cancelled: false, onCancel: null,
    note: (t) => { modal.querySelector('#xnote').textContent = t; },
    progress: (p) => { p = Math.max(0, Math.min(1, p)); modal.querySelector('#xp').style.width = (p * 100) + '%'; modal.querySelector('#xpl').textContent = Math.round(p * 100) + '%'; },
    close: () => modal.remove()
  };
  modal.querySelector('#xcancel').onclick = () => { ui.cancelled = true; ui.onCancel && ui.onCancel(); };
  return ui;
}
const exportBitrate = (EW, EH) => Math.round(Math.min(16e6, Math.max(1e6, EW * EH * 30 * Number($('expQ').value || 0.05))));

async function exportVideo() {
  if (exporting || !duration) return;
  const mimeType = pickMime();
  const fast = FastExport.supported() && !aclips.some(c => c.kind === 'video'); // inserted video clips: real-time export
  const ext = fast || mimeType.includes('mp4') ? 'mp4' : 'webm';
  const baseName = (init.name || 'Recording').replace(/\.[^.]+$/, '');
  let file = await api.exportPath({ name: `${baseName}_edited.${ext}`, ext });
  if (!file) return;

  exporting = true; video.pause(); ann.select(null);
  const ui = exportModal();
  if (fast) {
    ui.note('Fast export. Keep this window open.');
    const t0 = performance.now();
    try {
      await fastExport(file, ui);
      ui.close(); exporting = false; mark();
      api.showInFolder(file); UI.toast(`Exported in ${Math.max(1, Math.round((performance.now() - t0) / 1000))} s: ${file}`, 5000);
      return;
    } catch (e) {
      if (ui.cancelled) { ui.close(); exporting = false; mark(); UI.toast('Export cancelled'); return; }
      console.warn('fast export failed, using the real-time export', e);
      if (!mimeType.includes('mp4')) file = file.replace(/\.mp4$/i, '.webm');
      ui.progress(0);
    }
  }
  await realtimeExport(file, mimeType, ui);
}

// Fast export: decode, draw and encode every frame as fast as the machine allows (see fast-export.js).
async function fastExport(file, ui) {
  const parts = keptParts(), len = parts.reduce((s, [a, b]) => s + b - a, 0);
  if (!parts.length || len <= 0) throw new Error('nothing to export');
  const EW = W - (W % 2), EH = H - (H % 2), FPS = 30;
  const vcfg = await FastExport.videoEncoderConfig(EW, EH, exportBitrate(EW, EH));
  const stop = () => { if (ui.cancelled) throw new Error('cancelled'); };

  // 1) sound: the whole mix rendered offline, then encoded to AAC
  ui.note('Mixing the sound…');
  let audioTrack = null;
  const mix = await mixAudio(parts, len); stop();
  if (mix) {
    const r = await FastExport.encodeAudio(mix, await FastExport.audioEncoderConfig(mix.sampleRate, 2)); stop();
    audioTrack = { kind: 'audio', timescale: mix.sampleRate, sampleRate: mix.sampleRate, channels: 2, description: r.description, samples: r.chunks, lastDur: 1024 };
  }

  // 2) picture: decoded screen (+ camera) frames, drawn exactly like the preview, encoded to H.264
  ui.note('Fast export. Keep this window open.');
  const scr = new FastExport.FrameSource(FastExport.demux(await (await fetch(init.mediaUrl)).arrayBuffer()));
  let camSrc = null, camCv = null;
  const enc = { e: null, chunks: [], desc: null, err: null };
  try {
    await scr.open(parts[0][0] * 1e6);
    if (cam.el && cam.cfg) {
      camSrc = new FastExport.FrameSource(FastExport.demux(await (await fetch(init.camera.url)).arrayBuffer()));
      await camSrc.open(Math.max(0, parts[0][0] - cam.offset) * 1e6);
      camCv = document.createElement('canvas');
    }
    for (const c of aclips) if (c.kind === 'image') { clipNode(c); await c.el.decode().catch(() => { }); }
    const out = document.createElement('canvas'); out.width = EW; out.height = EH; const octx = out.getContext('2d');
    enc.e = new VideoEncoder({
      output: (c, meta) => {
        if (meta && meta.decoderConfig && meta.decoderConfig.description) enc.desc = FastExport.bytes(meta.decoderConfig.description);
        const d = new Uint8Array(c.byteLength); c.copyTo(d); enc.chunks.push({ ts: c.timestamp, key: c.type === 'key', data: d });
      },
      error: (e) => { enc.err = e; }
    });
    enc.e.configure(vcfg);
    const N = Math.max(1, Math.round(len * FPS)); let pi = 0, lastSeg = null;
    CamFX.setHold(true);
    for (let n = 0; n < N; n++) {
      stop(); if (enc.err) throw enc.err;
      const ot = n / FPS; while (pi + 1 < parts.length && ot >= parts[pi + 1][2] - 1e-9) pi++;
      const [a, b, o] = parts[pi], t = Math.min(b - 1e-4, a + ot - o);
      const sf = await scr.at(t * 1e6);
      let ce = null;
      if (camSrc) {
        const cf = await camSrc.at(Math.max(0, t - cam.offset) * 1e6);
        if (camCv.width !== cf.displayWidth || camCv.height !== cf.displayHeight) { camCv.width = cf.displayWidth; camCv.height = cf.displayHeight; }
        if (camCv.frameKey !== cf.timestamp) { camCv.getContext('2d').drawImage(cf, 0, 0); camCv.frameKey = cf.timestamp; }
        // the background effect: a fresh person mask 15 times a second, reused in between (the preview lags a frame too)
        if (CamFX.active(camCv, cam.cfg) && (lastSeg == null || Math.abs(cf.timestamp - lastSeg) >= 1e6 / 15 - 2000)) { await CamFX.ready(camCv, cam.cfg); lastSeg = cf.timestamp; }
        ce = camCv;
      }
      composeFinal(octx, EW, EH, t, sf, ce);
      const vf = new VideoFrame(out, { timestamp: Math.round(n * 1e6 / FPS), duration: Math.round(1e6 / FPS) });
      enc.e.encode(vf, { keyFrame: n % (FPS * 2) === 0 }); vf.close();
      if (enc.e.encodeQueueSize > 4) await new Promise(r => enc.e.addEventListener('dequeue', r, { once: true }));
      if (n % 5 === 0) { ui.progress(n / N); await new Promise(r => setTimeout(r, 0)); } // let the progress bar paint
    }
    await enc.e.flush(); if (enc.err) throw enc.err;
  } finally {
    CamFX.setHold(false); scr.close(); camSrc && camSrc.close();
    try { enc.e && enc.e.state !== 'closed' && enc.e.close(); } catch { }
  }
  if (!enc.desc || !enc.chunks.length) throw new Error('encoder produced no video');
  ui.progress(1); ui.note('Saving…');
  const tracks = [{ kind: 'video', timescale: 90000, width: EW, height: EH, description: enc.desc, samples: enc.chunks, lastDur: 90000 / FPS }];
  if (audioTrack) tracks.push(audioTrack);
  const bytes = FastExport.writeMp4(tracks);
  await api.writeVideo({ file, buf: bytes.buffer });
}

// The export's sound, rendered offline: the recording through the voice chain (silenced in muted parts and
// under clips that silence it), plus music / voice-over clips, all laid out on the output timeline.
async function mixAudio(parts, len) {
  const clips = aclips.filter(c => c.kind !== 'image');
  if (voice.noAudio && !clips.length) return null;
  const SR = 48000, off = new OfflineAudioContext(2, Math.max(1, Math.ceil(len * SR)), SR);
  const decode = async (url) => { try { return await off.decodeAudioData(await (await fetch(url)).arrayBuffer()); } catch { return null; } };
  let any = false;
  if (!voice.noAudio) {
    const buf = await decode(init.mediaUrl);
    if (buf) {
      any = true;
      const fxIn = off.createGain(), gate = off.createGain();
      const chain = await VoiceFX.build(off, fxIn, { voicePreset: voice.preset, micBoost: voice.volume, autoLevel: false });
      chain.output.connect(gate); gate.connect(off.destination);
      for (const [a, b, o] of parts) { const s = off.createBufferSource(); s.buffer = buf; s.connect(fxIn); s.start(o, a, b - a); }
      const quiet = [...ann.objects.filter(x => x.type === 'mute').map(x => [x.t0, x.t1]), ...clips.filter(c => c.muteOrig).map(c => [c.t0, c.t0 + c.dur])].sort((x, y) => x[0] - y[0]);
      const merged = []; for (const q of quiet) { const l = merged[merged.length - 1]; if (l && q[0] <= l[1]) l[1] = Math.max(l[1], q[1]); else merged.push([q[0], q[1]]); }
      for (const [a, b, o] of parts) for (const [x, y] of merged) {
        const p = Math.max(a, x), q = Math.min(b, y);
        if (q > p) { gate.gain.setTargetAtTime(0, o + p - a, 0.008); gate.gain.setTargetAtTime(1, o + q - a, 0.008); }
      }
    }
  }
  for (const c of clips) {
    const buf = await decode(c.url); if (!buf) continue;
    any = true;
    const g = off.createGain(); g.gain.value = c.vol; g.connect(off.destination);
    for (const [a, b, o] of parts) {
      const p = Math.max(a, c.t0), q = Math.min(b, c.t0 + c.dur); if (q <= p) continue;
      const s = off.createBufferSource(); s.buffer = buf; s.connect(g); s.start(o + p - a, (c.inP || 0) + p - c.t0, q - p);
    }
  }
  return any ? off.startRendering() : null;
}

// Real-time export: plays the edit through once and records the canvas and the audio graph.
async function realtimeExport(file, mimeType, ui) {
  ui.note('Plays through once in real time. Keep this window open.');
  const a = ensureAudio(); if (a.ac.state === 'suspended') await a.ac.resume();
  await a.ready; // voice chain in place before recording starts
  a.preview.gain.value = 0;

  const EW = W - (W % 2), EH = H - (H % 2);
  const out = document.createElement('canvas'); out.width = EW; out.height = EH;
  const octx = out.getContext('2d');
  const stream = out.captureStream(30);
  if (!voice.noAudio || aclips.length) a.dest.stream.getAudioTracks().forEach(t => stream.addTrack(t));
  const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: exportBitrate(EW, EH), audioBitsPerSecond: 96000 });
  const chunks = []; rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  ui.onCancel = () => finish();

  const draw = () => composeFinal(octx, EW, EH);
  await new Promise(r => { video.addEventListener('seeked', r, { once: true }); video.currentTime = trimStart; });
  if (cam.el) await new Promise(r => { cam.el.addEventListener('seeked', r, { once: true }); camSync(true); setTimeout(r, 1500); });
  draw();
  rec.start(1000);
  await video.play().catch(() => { });
  const timer = setInterval(() => {
    applySections(); clipsSync(false);
    draw();
    ui.progress((now() - trimStart - cutBefore(now())) / Math.max(0.01, finalLength()));
    if (now() >= trimEnd - 0.01 || video.ended) finish();
  }, 1000 / 30);

  let done = false;
  function finish() {
    if (done) return; done = true;
    clearInterval(timer); video.pause();
    rec.onstop = async () => {
      a.preview.gain.value = $('mute').checked ? 0 : 1; exporting = false; ui.close(); mark();
      if (ui.cancelled) { UI.toast('Export cancelled'); return; }
      const buf = await new Blob(chunks, { type: mimeType }).arrayBuffer();
      await api.writeVideo({ file, buf });
      api.showInFolder(file); UI.toast('Exported: ' + file, 4000);
    };
    if (rec.state !== 'inactive') rec.stop(); else rec.onstop();
  }
}

function frameShot() {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  composeFinal(c.getContext('2d'), W, H);
  const base = (init.name || 'Recording').replace(/\.[^.]+$/, '');
  api.openImageEditor(c.toDataURL('image/png'), `${base}_frame_${now().toFixed(1).replace('.', '-')}s.png`);
}

// ------------------------------------------------------------------ tools
async function pickTool(t) {
  if (t === 'image') {
    const src = await api.pickImage(); if (!src) return;
    const im = await UI.loadImage(src); ann.addImage(src, im.naturalWidth, im.naturalHeight); return;
  }
  ann.setTool(t);
}

// ------------------------------------------------------------------ boot
function onDuration(d) {
  if (!isFinite(d) || d <= 0) return false;
  const first = !duration; duration = d;
  if (first || trimEnd <= 0 || trimEnd > d) trimEnd = d;
  trimStart = Math.min(trimStart, trimEnd - 0.1);
  buildRuler(); buildLanes(); updateTime(); return true;
}

(async () => {
  init = await api.getInit();
  $('title').textContent = init.name; document.title = 'ClipNote – ' + init.name;
  const project = await api.loadProject(init.path).catch(() => null);

  video.src = init.mediaUrl;
  await new Promise((res, rej) => { video.addEventListener('loadedmetadata', res, { once: true }); video.addEventListener('error', () => rej(video.error), { once: true }); })
    .catch((e) => { $('loading').textContent = 'Could not load this video: ' + (e && e.message || 'unsupported format'); throw e; });
  W = video.videoWidth || 1280; H = video.videoHeight || 720; cv.width = W; cv.height = H;

  // MediaRecorder files have no duration in the header: probe for it
  if (!onDuration(video.duration)) {
    await new Promise((res) => {
      const t = setTimeout(res, 4000);
      video.addEventListener('durationchange', function f() { if (isFinite(video.duration)) { video.removeEventListener('durationchange', f); clearTimeout(t); res(); } });
      video.currentTime = 1e7;
    });
    if (!onDuration(video.duration)) onDuration(init.durationHint || 1);
    await new Promise(r => { video.addEventListener('seeked', r, { once: true }); video.currentTime = 0; setTimeout(r, 1500); });
  }
  $('loading').remove();

  ann = new Annot.Annotator(cv, {
    W, H, isVideo: true, getTime: now, getDuration: () => duration,
    takeSectionRange: (tool) => { if (tool === 'zoom' && zoomRange) { const r = zoomRange; zoomRange = null; return r; } if (pendingRange && (tool === 'blur' || tool === 'highlight')) { const r = pendingRange; pendingRange = null; return r; } return null; },
    onChange: (structural) => { mark(); props && props.refresh(); if (structural) { buildLanes(); buildRuler(); saveSoon(); } },
    onSelect: (o, f) => { props && props.refresh(f); buildLanes(); mark(); },
    onTool: (t) => { rail && rail.setActive(t); props && props.refresh(); }
  });
  if (project && Array.isArray(project.objects)) {
    ann.load(project.objects);
    if (Array.isArray(project.splits)) splits = project.splits.map(Number).filter(t => isFinite(t) && t > 0 && t < duration);
    // older projects trimmed the start / end; that is now just a deleted part at each end
    const ts = Number(project.trimStart) || 0, te = project.trimEnd > 0 ? Math.min(duration, Number(project.trimEnd)) : duration;
    if (ts > 0.05) { ann.objects.push({ id: 'cu' + Date.now().toString(36) + 'a', type: 'cut', t0: 0, t1: ts }); splits.push(ts); }
    if (te < duration - 0.05) { ann.objects.push({ id: 'cu' + Date.now().toString(36) + 'b', type: 'cut', t0: te, t1: duration }); splits.push(te); }
    $('saveState').textContent = 'Edits restored';
  }
  if (project && Array.isArray(project.audioClips)) {
    for (const c of project.audioClips) {
      const r = await api.audioRegister({ videoPath: init.path, file: c.file }).catch(() => null);
      if (r && Number(c.dur) > 0) aclips.push({ id: String(c.id), kind: ['voice', 'music', 'video', 'image'].includes(c.kind) ? c.kind : 'music', file: c.file, url: r.url, name: String(c.name || r.name), t0: Math.max(0, Number(c.t0) || 0), dur: Number(c.dur), inP: Math.max(0, Number(c.inP) || 0), srcDur: Number(c.srcDur) || 0, vol: Math.max(0, Math.min(2, c.vol == null ? 1 : Number(c.vol))), fit: c.fit === 'pip' ? 'pip' : 'full', muteOrig: !!c.muteOrig });
    }
  }
  if (init.camera) await setupCamera(project && project.camera);
  if (project && project.voice) Object.assign(voice, {
    preset: VoiceFX.PRESETS[project.voice.preset] !== undefined ? project.voice.preset : 'off',
    volume: Math.max(-20, Math.min(18, Number(project.voice.volume) || 0)), noAudio: !!project.voice.noAudio
  });
  // Default is Off: enhancing a recording that was already enhanced while recording makes it sound over-processed.
  Object.entries(VoiceFX.LABELS).forEach(([v, l]) => { const o = document.createElement('option'); o.value = v; o.textContent = v === 'off' ? 'Off (as recorded)' : l; $('vPreset').appendChild(o); });
  if (init.recordedVoice && init.recordedVoice !== 'off') $('vPreset').title = `This recording was already enhanced while recording (${init.recordedVoice}). Adding more is usually not needed.`;
  voiceUi();
  rail = UI.buildToolRail($('rail'), ['select', '|', 'caption', 'text', 'arrow', 'rect', 'ellipse', 'pen', 'highlight', 'step', 'blur', 'image', '|', 'zoom'], pickTool);
  rail.setActive('select');
  props = UI.buildProps($('props'), ann, {
    isVideo: true, getTime: now, getDuration: () => duration,
    hint: 'Pause where you want something to appear, pick a tool, then draw. It shows for 3 s by default – adjust in the timeline.<br><br><b>Zoom</b>: pick the zoom tool and drag over the area to magnify. It animates in and out during playback and in the export.<br><br><b>Keys</b>: Space play · , . frame step · [ ] trim · Ctrl+E export'
  });
  buildRuler(); buildLanes(); applyView(); mark();
  loadWave();
  video.addEventListener('seeked', mark); video.addEventListener('play', mark); video.addEventListener('pause', mark);
  ['seeked', 'play', 'pause'].forEach(ev => video.addEventListener(ev, () => clipsSync(true)));
  if (cam.el) {
    video.addEventListener('play', () => { camSync(true); cam.el.play().catch(() => { }); });
    video.addEventListener('pause', () => { cam.el.pause(); camSync(true); });
    video.addEventListener('seeked', () => camSync(true));
    cam.el.addEventListener('seeked', mark); cam.el.addEventListener('loadeddata', mark);
  }
  requestAnimationFrame(loop);
})();

// ------------------------------------------------------------------ face cam
async function setupCamera(saved) {
  const el = document.createElement('video');
  el.muted = true; el.playsInline = true; el.preload = 'auto'; el.src = init.camera.url;
  const ok = await new Promise((res) => { el.addEventListener('loadeddata', () => res(true), { once: true }); el.addEventListener('error', () => res(false), { once: true }); setTimeout(() => res(el.readyState >= 2), 6000); });
  if (!ok) { console.warn('camera track could not be loaded'); return; }
  cam.el = el; cam.offset = Number(init.camera.offset) || 0;
  const cfg = FaceCam.defaults(init.camera.defaults || {}, W, H);
  if (saved && typeof saved === 'object') {
    if (['bubble', 'side', 'hidden'].includes(saved.layout)) cfg.layout = saved.layout;
    if (['circle', 'rounded', 'rect'].includes(saved.shape)) cfg.shape = saved.shape;
    for (const k of ['size', 'x', 'y']) if (isFinite(saved[k])) cfg[k] = Math.max(0, Math.min(1, Number(saved[k])));
    cfg.size = Math.max(0.1, Math.min(0.6, cfg.size));
    cfg.mirror = saved.mirror !== false; cfg.border = saved.border !== false;
    const bg = String(saved.bg || 'none'); cfg.bg = ['none', 'blur', 'cutout', 'image'].includes(bg) || (bg.startsWith('tpl:') && CamFX.TEMPLATES[bg.slice(4)]) ? bg : 'none';
    if (cfg.bg === 'image' && typeof saved.bgImage === 'string' && saved.bgImage.startsWith('data:image/')) cfg.bgImage = saved.bgImage; else if (cfg.bg === 'image') cfg.bg = 'none';
    if (isFinite(saved.bgBlur)) cfg.bgBlur = Math.max(0.005, Math.min(0.06, Number(saved.bgBlur)));
  }
  cam.cfg = cfg;
  if (cfg.bg && cfg.bg !== 'none') CamFX.load();
  $('camBtn').classList.remove('hidden');
  camPanelUi();
  camSync(true);
}
function camPanelUi() {
  const c = cam.cfg; if (!c) return;
  document.querySelectorAll('#camLayoutSeg button').forEach(b => b.classList.toggle('active', b.dataset.v === c.layout));
  document.querySelectorAll('#camShapeSeg button').forEach(b => b.classList.toggle('active', b.dataset.v === c.shape));
  $('camSizeR').value = String(Math.round(c.size * 100));
  $('camMirrorC').checked = c.mirror; $('camBorderC').checked = c.border;
  const bg = c.bg || 'none';
  document.querySelectorAll('#camBgSeg button').forEach(b => b.classList.toggle('active', b.dataset.v === bg));
  document.querySelectorAll('#camBgTpl button').forEach(b => b.classList.toggle('active', b.dataset.v === bg));
  $('camBlurRow').classList.toggle('hidden', bg !== 'blur'); $('camBlurR').value = String(Math.round((c.bgBlur || 0.025) * 1000));
  if (CamFX.failed()) $('camBgNote').textContent = 'Background effects could not start on this computer.';
  $('camNote').textContent = c.layout === 'bubble' ? 'Tip: drag the camera on the video to move it, or drag its lower-right edge to resize.'
    : c.layout === 'side' ? 'Side by side is shown while playing and in the export. While paused you see the full screen so you can annotate it.'
      : 'The camera is hidden, except in parts you add below.';
  $('camBtn').classList.toggle('on', !$('camPanel').classList.contains('hidden'));
}
// Add a camera segment (timeline bar) at the playhead: 3 s, or up to the next segment / the end.
function addCamSeg(mode) {
  if (!ann || !cam.cfg) return;
  video.pause();
  const t0 = Math.max(0, Math.min(now(), duration - 0.2));
  const sel = ann.selected();
  if (sel && sel.type === 'camseg' && t0 >= sel.t0 && t0 <= sel.t1) { ann.update({ mode }, 'cammode'); return; } // change the bar under the playhead
  const next = camSegs().filter(o => o.t0 > t0).reduce((m, o) => Math.min(m, o.t0), duration);
  const t1 = Math.min(next, t0 + 3, duration);
  if (t1 - t0 < 0.2) { UI.toast('Move the playhead to a free spot on the timeline first'); return; }
  const seg = ann.add({ id: 'cs' + Date.now().toString(36), type: 'camseg', mode, t0, t1 });
  ann.enforceZoomNoOverlap(seg); ann.changed();
  UI.toast(`${UI.CAM_MODES[mode]} from ${UI.fmt(t0)} to ${UI.fmt(t1)} – drag the bar in the timeline to adjust`, 3500);
}
document.querySelectorAll('#camSegBtns button').forEach(b => { b.onclick = () => addCamSeg(b.dataset.v); });
function setCam(patch) { Object.assign(cam.cfg, patch); camPanelUi(); mark(); saveSoon(); }
$('camBtn').onclick = () => { $('camPanel').classList.toggle('hidden'); camPanelUi(); };
$('camClose').onclick = () => { $('camPanel').classList.add('hidden'); camPanelUi(); };
document.querySelectorAll('#camLayoutSeg button').forEach(b => { b.onclick = () => setCam({ layout: b.dataset.v }); });
document.querySelectorAll('#camShapeSeg button').forEach(b => { b.onclick = () => setCam({ shape: b.dataset.v }); });
document.querySelectorAll('#camPosRow .corners button').forEach(b => { b.onclick = () => { FaceCam.place(cam.cfg, b.dataset.v, W, H); setCam({}); }; });
$('camSizeR').oninput = () => { cam.cfg.size = Number($('camSizeR').value) / 100; mark(); };
$('camSizeR').onchange = () => setCam({ size: Number($('camSizeR').value) / 100 });
function setCamBg(v) {
  if (!cam.cfg) return;
  if (v === 'image') { api.pickImage().then((src) => { if (src) { cam.cfg.bgImage = src; setCam({ bg: 'image' }); } }); return; }
  if (v !== 'none') { CamFX.load(); if (!cam.cfg.bg || cam.cfg.bg === 'none') UI.toast('Finding you in the camera… the first time takes a second', 2500); }
  setCam({ bg: v });
}
document.querySelectorAll('#camBgSeg button').forEach(b => { b.onclick = () => setCamBg(b.dataset.v); });
(() => {
  const box = $('camBgTpl');
  for (const [k, t] of Object.entries(CamFX.TEMPLATES)) {
    const c = document.createElement('canvas'); c.width = 96; c.height = 54; t.paint(c.getContext('2d'), 96, 54);
    const b = document.createElement('button'); b.dataset.v = 'tpl:' + k; b.title = t.name + ' background'; b.textContent = t.name; b.style.backgroundImage = `url(${c.toDataURL()})`;
    b.onclick = () => setCamBg('tpl:' + k); box.appendChild(b);
  }
  const b = document.createElement('button'); b.dataset.v = 'image'; b.textContent = 'Picture…'; b.title = 'Use your own picture as the background'; b.style.background = '#374151';
  b.onclick = () => setCamBg('image'); box.appendChild(b);
})();
$('camBlurR').oninput = () => { cam.cfg.bgBlur = Number($('camBlurR').value) / 1000; mark(); };
$('camBlurR').onchange = () => setCam({ bgBlur: Number($('camBlurR').value) / 1000 });
window.addEventListener('camfx-frame', mark);
$('camMirrorC').onchange = () => setCam({ mirror: $('camMirrorC').checked });
$('camBorderC').onchange = () => setCam({ border: $('camBorderC').checked });

// Drag the bubble to move it, drag near its lower-right edge to resize. Runs in the capture phase so the
// annotation layer underneath does not also start a selection; only with the Select tool and while paused.
let camDrag = null;
function camHit(e) {
  if (!cam.cfg || FaceCam.modeAt(cam.cfg, camSegs(), now()).mode !== 'bubble' || !ann || ann.tool !== 'select' || !video.paused || exporting) return null;
  const p = ann.pt(e), r = FaceCam.bubbleRect(cam.cfg, W, H);
  if (p.x < r.x || p.y < r.y || p.x > r.x + r.w || p.y > r.y + r.h) return null;
  if (cam.cfg.shape === 'circle' && cam.cfg.bg !== 'cutout' && Math.hypot(p.x - (r.x + r.w / 2), p.y - (r.y + r.h / 2)) > r.w / 2 + 4) return null;
  const edge = Math.max(r.w, r.h) * 0.22;
  return { p, r, mode: (p.x > r.x + r.w - edge && p.y > r.y + r.h - edge) ? 'resize' : 'move' };
}
cv.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const h = camHit(e); if (!h) return;
  e.stopImmediatePropagation(); e.preventDefault();
  cv.setPointerCapture(e.pointerId);
  camDrag = { ...h, cfg: { ...cam.cfg } };
}, true);
cv.addEventListener('pointermove', (e) => {
  if (camDrag) {
    e.stopImmediatePropagation();
    const p = ann.pt(e), dx = p.x - camDrag.p.x, dy = p.y - camDrag.p.y;
    if (camDrag.mode === 'move') { cam.cfg.x = Math.max(0, Math.min(1, camDrag.cfg.x + dx / W)); cam.cfg.y = Math.max(0, Math.min(1, camDrag.cfg.y + dy / H)); }
    else {
      const grow = Math.max(dx, dy) / H; // keep the top-left corner where it is while resizing
      const size = Math.max(0.1, Math.min(0.6, camDrag.cfg.size + grow));
      const r0 = camDrag.r, h1 = H * size, w1 = cam.cfg.shape === 'circle' ? h1 : h1 * 4 / 3;
      Object.assign(cam.cfg, { size, x: (r0.x + w1 / 2) / W, y: (r0.y + h1 / 2) / H });
    }
    mark(); return;
  }
  const h = camHit(e);
  if (h) { e.stopImmediatePropagation(); cv.style.cursor = h.mode === 'resize' ? 'nwse-resize' : 'move'; }
}, true);
cv.addEventListener('pointerup', (e) => {
  if (!camDrag) return;
  e.stopImmediatePropagation(); camDrag = null; camPanelUi(); saveSoon();
}, true);

// capture-phase: pause playback when the user starts editing on the canvas
cv.addEventListener('pointerdown', () => { if (!video.paused) { video.pause(); mark(); } }, true);

$('play').onclick = togglePlay;
$('back').onclick = () => { video.pause(); seek(now() - FRAME); };
$('fwd').onclick = () => { video.pause(); seek(now() + FRAME); };
$('splitBtn').onclick = splitHere;
// first-time guide (remembered per computer)
(() => { let seen = false; try { seen = localStorage.getItem('clipnote.editGuide') === '1'; } catch { } $('guide').classList.toggle('hidden', seen); })();
$('guideClose').onclick = () => { $('guide').classList.add('hidden'); try { localStorage.setItem('clipnote.editGuide', '1'); } catch { } };
$('musicBtn').onclick = addMusic;
$('voBtn').onclick = toggleVoiceOver;
$('zoomSecBtn').onclick = zoomSection;
$('insertBtn').onclick = () => insertVisual('video');
$('clipVol').oninput = () => { const c = aclips.find(x => x.id === selClip); if (!c) return; c.vol = Number($('clipVol').value) / 100; $('clipVolVal').textContent = Math.round(c.vol * 100) + '%'; if (c.gain) c.gain.gain.value = c.vol; saveSoon(); };
$('delSecBtn').onclick = deleteSection;
$('vPreset').onchange = () => setVoice({ preset: $('vPreset').value });
$('vVol').oninput = () => { voice.volume = Number($('vVol').value) || 0; voiceUi(); if (audio && audio.chain) audio.chain.setBoost(voice.volume); };
$('vVol').onchange = () => setVoice({ volume: Number($('vVol').value) || 0 });
$('vNoAudio').onchange = () => setVoice({ noAudio: $('vNoAudio').checked });
$('vNorm').onclick = normalize;
$('mute').onchange = () => { if (audio) audio.preview.gain.value = $('mute').checked ? 0 : 1; };
$('undo').onclick = () => ann.undo();
$('redo').onclick = () => ann.redo();
$('zIn').onclick = () => zoomBy(1.25);
$('zOut').onclick = () => zoomBy(0.8);
$('zFit').onclick = () => { fitMode = true; applyView(); };
$('export').onclick = exportVideo;
$('frameShot').onclick = frameShot;
$('openFolder').onclick = () => api.showInFolder(init.path);
window.addEventListener('resize', () => { if (fitMode) applyView(); buildRuler(); buildLanes(); updateTime(); });
$('stage').addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.1 : 0.9); } }, { passive: false });

document.addEventListener('keydown', (e) => {
  if (!ann || exporting) return;
  const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
  if (ctrl && k === 'e') { e.preventDefault(); exportVideo(); return; }
  if (ctrl && (k === '=' || k === '+')) { e.preventDefault(); zoomBy(1.25); return; }
  if (ctrl && k === '-') { e.preventDefault(); zoomBy(0.8); return; }
  if (ctrl && k === '0') { e.preventDefault(); fitMode = true; applyView(); return; }
  if (e.key === ' ') { e.preventDefault(); togglePlay(); return; }
  if (!ctrl && !e.altKey && k === 's') { e.preventDefault(); splitHere(); return; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && (selSeg || selClip) && !ann.selected()) { e.preventDefault(); deleteSection(); return; }
  if (e.key === ',') { $('back').click(); return; }
  if (e.key === '.') { $('fwd').click(); return; }
  if (e.key === '[') { deleteBeforeAfter('before'); return; }
  if (e.key === ']') { deleteBeforeAfter('after'); return; }
  if (!ctrl && !e.altKey && k === 'm') { if (!selSeg) selectSection('audio', now()); const s = selSeg; muteSection(!(s && ann.objects.some(o => o.type === 'mute' && o.t0 < s[1] && o.t1 > s[0]))); buildTracks(); return; }
  if (e.key === 'Home') { seek(trimStart); return; }
  if (e.key === 'End') { seek(trimEnd); return; }
  if (!ann.selected() && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { video.pause(); seek(now() + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 5 : 1)); return; }
  if (ann.key(e)) { e.preventDefault(); return; }
  if (!ctrl && !e.altKey) { const t = rail.keyFor(k); if (t) { e.preventDefault(); pickTool(t); } }
});
