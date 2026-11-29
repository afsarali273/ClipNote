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
const BAR_COLORS = { cut: '#ef4444', mute: '#f59e0b', camseg: '#34d399', rect: '#f87171', ellipse: '#fb923c', arrow: '#fbbf24', pen: '#a3e635', highlight: '#fde047', blur: '#94a3b8', text: '#60a5fa', caption: '#e5e7eb', step: '#f472b6', image: '#c084fc', zoom: '#22d3ee' };

// ------------------------------------------------------------------ rendering
const now = () => video.currentTime || 0;
function render() {
  const playing = !video.paused && !video.ended;
  FaceCam.compose(ctx, W, H, cam.el, cam.cfg, (c, src) => Annot.renderScene(c, {
    source: src || (video.readyState >= 2 ? video : null), W, H, objects: ann ? ann.objects : [], t: now(), isVideo: true,
    zoom: playing, editing: !playing, selectedId: ann && ann.selId, viewScale: view
  }), !playing, camSegs(), now());
}
// a finished frame (export, frame screenshot): screen + annotations + camera at w x h
function composeFinal(c, w, h) {
  FaceCam.compose(c, w, h, cam.el, cam.cfg, (cc, src) => Annot.renderScene(cc, { source: src || video, W: w, H: h, objects: ann.objects, t: now(), isVideo: true, zoom: true, editing: false }), false, camSegs(), now());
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
  src.connect(fxIn); fxIn.connect(fxOut); fxOut.connect(preview); preview.connect(ac.destination); fxOut.connect(dest);
  // fxIn -> fxOut is the direct path until the voice chain is built
  preview.gain.value = $('mute').checked ? 0 : 1;
  audio = { ac, src, fxIn, fxOut, preview, dest, chain: null, ready: Promise.resolve(), secGain: 1 };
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
}
function setVoice(patch) { Object.assign(voice, patch); voiceUi(); applyVoice(); saveSoon(); }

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
  $('play').innerHTML = icon(video.paused ? 'play' : 'pause');
}
function togglePlay() {
  // video.play() must be called synchronously, in direct response to the click/keypress, or
  // Chromium's autoplay policy can silently reject it once an `await` (e.g. resuming the audio
  // context) separates the call from the user gesture — that's what made clicking the button
  // appear to do nothing while the Space-bar shortcut (issued the same way) happened to work.
  if (exporting) return;
  if (video.paused) {
    if (now() >= trimEnd - 0.05 || now() < trimStart) video.currentTime = trimStart;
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
  const hi = document.createElement('div'); hi.className = 'trimh'; hi.title = 'Drag to trim start'; hi.style.left = (trimStart / duration * 100) + '%';
  const ho = document.createElement('div'); ho.className = 'trimh'; ho.title = 'Drag to trim end'; ho.style.left = (trimEnd / duration * 100) + '%';
  dragEl(hi, (t) => { trimStart = Math.min(t, trimEnd - 0.2); seek(trimStart); buildRuler(); }, () => saveSoon());
  dragEl(ho, (t) => { trimEnd = Math.max(t, trimStart + 0.2); seek(trimEnd); buildRuler(); }, () => saveSoon());
  r.append(hi, ho);
}
function dragEl(el, onMove, onEnd) {
  el.addEventListener('pointerdown', (e) => {
    e.stopPropagation(); e.preventDefault(); el.setPointerCapture(e.pointerId);
    const mv = (ev) => onMove(pxToTime(ev.clientX));
    const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); onEnd && onEnd(); };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
  });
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
    const ok = await api.saveProject({ videoPath: init.path, data: { version: 1, objects: ann.objects, trimStart, trimEnd, voice, camera: cam.cfg } }).catch(() => false);
    $('saveState').textContent = ok ? 'Edits saved' : 'Could not save edits';
  }, 700);
}

// ------------------------------------------------------------------ export
function pickMime() {
  const c = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,opus', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  return c.find(t => MediaRecorder.isTypeSupported(t)) || '';
}

async function exportVideo() {
  if (exporting || !duration) return;
  const mimeType = pickMime(); const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
  const baseName = (init.name || 'Recording').replace(/\.[^.]+$/, '');
  const file = await api.exportPath({ name: `${baseName}_edited.${ext}`, ext });
  if (!file) return;

  exporting = true; video.pause(); ann.select(null);
  const a = ensureAudio(); if (a.ac.state === 'suspended') await a.ac.resume();
  await a.ready; // voice chain in place before recording starts
  a.preview.gain.value = 0;

  const EW = W - (W % 2), EH = H - (H % 2);
  const out = document.createElement('canvas'); out.width = EW; out.height = EH;
  const octx = out.getContext('2d');
  const stream = out.captureStream(30);
  if (!voice.noAudio) a.dest.stream.getAudioTracks().forEach(t => stream.addTrack(t));
  const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: Math.round(Math.min(16e6, Math.max(1e6, EW * EH * 30 * Number($('expQ').value || 0.05)))), audioBitsPerSecond: 96000 });
  const chunks = []; rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);

  const modal = document.createElement('div'); modal.className = 'modal';
  modal.innerHTML = `<div class="box"><b>Exporting video…</b><div class="muted" style="margin-top:4px">Plays through once in real time. Keep this window open.</div><div class="prog"><i id="xp"></i></div><div class="row"><span id="xpl" class="muted">0%</span><div style="flex:1"></div><button id="xcancel">Cancel</button></div></div>`;
  document.body.appendChild(modal);
  let cancelled = false; modal.querySelector('#xcancel').onclick = () => { cancelled = true; finish(); };

  const draw = () => composeFinal(octx, EW, EH);
  await new Promise(r => { video.addEventListener('seeked', r, { once: true }); video.currentTime = trimStart; });
  if (cam.el) await new Promise(r => { cam.el.addEventListener('seeked', r, { once: true }); camSync(true); setTimeout(r, 1500); });
  draw();
  rec.start(1000);
  await video.play().catch(() => { });
  const timer = setInterval(() => {
    applySections();
    draw();
    const p = Math.min(1, (now() - trimStart - cutBefore(now())) / Math.max(0.01, finalLength()));
    modal.querySelector('#xp').style.width = (p * 100) + '%'; modal.querySelector('#xpl').textContent = Math.round(p * 100) + '%';
    if (now() >= trimEnd - 0.01 || video.ended) finish();
  }, 1000 / 30);

  let done = false;
  function finish() {
    if (done) return; done = true;
    clearInterval(timer); video.pause();
    rec.onstop = async () => {
      a.preview.gain.value = $('mute').checked ? 0 : 1; exporting = false; modal.remove(); mark();
      if (cancelled) { UI.toast('Export cancelled'); return; }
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
    onChange: (structural) => { mark(); props && props.refresh(); if (structural) { buildLanes(); buildRuler(); saveSoon(); } },
    onSelect: (o, f) => { props && props.refresh(f); buildLanes(); mark(); },
    onTool: (t) => { rail && rail.setActive(t); props && props.refresh(); }
  });
  if (project && Array.isArray(project.objects)) {
    ann.load(project.objects);
    if (project.trimEnd > 0) { trimStart = project.trimStart || 0; trimEnd = Math.min(duration, project.trimEnd); }
    $('saveState').textContent = 'Edits restored';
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
  video.addEventListener('seeked', mark); video.addEventListener('play', mark); video.addEventListener('pause', mark);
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
  }
  cam.cfg = cfg;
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
$('camMirrorC').onchange = () => setCam({ mirror: $('camMirrorC').checked });
$('camBorderC').onchange = () => setCam({ border: $('camBorderC').checked });

// Drag the bubble to move it, drag near its lower-right edge to resize. Runs in the capture phase so the
// annotation layer underneath does not also start a selection; only with the Select tool and while paused.
let camDrag = null;
function camHit(e) {
  if (!cam.cfg || FaceCam.modeAt(cam.cfg, camSegs(), now()).mode !== 'bubble' || !ann || ann.tool !== 'select' || !video.paused || exporting) return null;
  const p = ann.pt(e), r = FaceCam.bubbleRect(cam.cfg, W, H);
  if (p.x < r.x || p.y < r.y || p.x > r.x + r.w || p.y > r.y + r.h) return null;
  if (cam.cfg.shape === 'circle' && Math.hypot(p.x - (r.x + r.w / 2), p.y - (r.y + r.h / 2)) > r.w / 2 + 4) return null;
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
$('trimIn').onclick = () => { trimStart = Math.min(now(), trimEnd - 0.2); buildRuler(); saveSoon(); };
$('trimOut').onclick = () => { trimEnd = Math.max(now(), trimStart + 0.2); buildRuler(); saveSoon(); };
function addSection(type) {
  if (!ann || !duration) return;
  video.pause();
  const t0 = Math.max(trimStart, Math.min(now(), trimEnd - 0.3));
  const t1 = Math.min(trimEnd, t0 + 2);
  const o = ann.add({ id: (type === 'cut' ? 'cu' : 'mu') + Date.now().toString(36), type, t0, t1 });
  ann.changed(); buildRuler();
  UI.toast(type === 'cut' ? 'Cut out added at the playhead: drag the bar (or its edges) over the part to remove' : 'Muted part added at the playhead: drag the bar (or its edges) over the part to silence', 4500);
  return o;
}
$('cutBtn').onclick = () => addSection('cut');
$('muteBtn').onclick = () => addSection('mute');
$('trimReset').onclick = () => { trimStart = 0; trimEnd = duration; buildRuler(); saveSoon(); };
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
  if (e.key === ',') { $('back').click(); return; }
  if (e.key === '.') { $('fwd').click(); return; }
  if (e.key === '[') { $('trimIn').click(); return; }
  if (e.key === ']') { $('trimOut').click(); return; }
  if (!ctrl && !e.altKey && k === 'm') { $('muteBtn').click(); return; }
  if (e.key === 'Home') { seek(trimStart); return; }
  if (e.key === 'End') { seek(trimEnd); return; }
  if (!ann.selected() && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { video.pause(); seek(now() + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 5 : 1)); return; }
  if (ann.key(e)) { e.preventDefault(); return; }
  if (!ctrl && !e.altKey) { const t = rail.keyFor(k); if (t) { e.preventDefault(); pickTool(t); } }
});
