'use strict';
hydrateIcons();
const $ = (id) => document.getElementById(id);

$('btnRecord').onclick = () => api.record();
$('btnRegion').onclick = () => api.screenshotRegion();
$('btnFull').onclick = () => api.screenshotFull();
$('btnDraw').onclick = () => api.drawToggle();
$('btnDraw2').onclick = () => api.drawToggle();
const startBlur = () => { api.drawSet({ tool: 'blur' }); api.drawToggle(true); }; // opens the drawing layer with the blur tool picked
$('btnBlur').onclick = startBlur; $('btnBlur2').onclick = startBlur;
api.onDrawActive((on) => document.querySelectorAll('.drawBtn').forEach(b => b.classList.toggle('on', !!on)));
$('btnMenu').onclick = () => api.toolbarMenu();
$('btnQa').onclick = () => api.qaMenu();
let flashTimer = null;
api.onQaState((st) => {
  const b = $('btnQa');
  b.classList.toggle('on', st.active); b.classList.toggle('warn', !!st.error);
  b.title = st.active ? `QA session: ${st.title} – ${st.count} screenshot(s). Click for options.` + (st.error ? '\n⚠ ' + st.error : '') : 'QA session: screenshots → Word report';
  const base = st.active ? `QA ${st.count} · p${st.page}` : 'QA';
  $('qaLbl').textContent = st.flash || base;
  clearTimeout(flashTimer);
  if (st.flash) flashTimer = setTimeout(() => { $('qaLbl').textContent = base; }, 2500);
  fitWindow();
});
$('btnHide').onclick = () => api.hideToolbar();

// ------------------------------------------------------------- style/layout
// The window is resized to fit whatever is actually visible, so the pill can
// be a tiny circle in mini mode and a full bar otherwise - see fitWindow().
const TB = { mode: 'full', buttons: { record: true, region: true, full: true, qa: true } };
let curState = 'idle';
let miniExpanded = false;

// Resizing the window itself can fire a spurious 'mouseleave' on the pill (the OS
// re-evaluates what's under the cursor as the window geometry changes) - mouseleave
// handling below ignores events for a short window after any resize we triggered.
let resizeGuardUntil = 0;
function fitWindow() {
  resizeGuardUntil = Date.now() + 400;
  requestAnimationFrame(() => {
    const r = $('pill').getBoundingClientRect();
    api.resizeToolbar(Math.ceil(r.width), Math.ceil(r.height));
  });
}

function updateIdleVisibility() {
  $('btnRecord').classList.toggle('hidden', !TB.buttons.record);
  $('btnRegion').classList.toggle('hidden', !TB.buttons.region);
  $('btnFull').classList.toggle('hidden', !TB.buttons.full);
  $('btnQa').classList.toggle('hidden', !TB.buttons.qa);
  const anyCapture = TB.buttons.region || TB.buttons.full || TB.buttons.qa;
  $('sepA').classList.toggle('hidden', !TB.buttons.record || !anyCapture);
  $('sepB').classList.toggle('hidden', !anyCapture);
}

function show(state) {
  curState = state;
  const collapsed = TB.mode === 'mini' && state === 'idle' && !miniExpanded;
  const target = collapsed ? 'miniDot' : state;
  ['miniDot', 'idle', 'countdown', 'recording', 'error'].forEach(s => $(s).classList.toggle('hidden', s !== target));
  $('grip').classList.toggle('hidden', target === 'miniDot');
  document.body.classList.toggle('collapsed', target === 'miniDot');
  fitWindow();
}

$('miniDot').onclick = () => { miniExpanded = true; show('idle'); };
let collapseTimer = null;
$('pill').addEventListener('mouseleave', () => {
  if (Date.now() < resizeGuardUntil) return; // our own resize, not a real mouse exit
  if (TB.mode === 'mini' && miniExpanded && curState === 'idle') {
    collapseTimer = setTimeout(() => { miniExpanded = false; show('idle'); }, 900);
  }
});
$('pill').addEventListener('mouseenter', () => clearTimeout(collapseTimer));

(async () => {
  const init = await api.getInit();
  TB.mode = init.toolbarMode || 'full';
  TB.buttons = { ...TB.buttons, ...(init.toolbarButtons || {}) };
  document.body.classList.toggle('mini', TB.mode === 'mini');
  updateIdleVisibility();
  show('idle');
})();

// ------------------------------------------------------------------ recorder
const rec = {
  recorder: null, streams: [], audioCtx: null, micGain: null, analyser: null, cam: null,
  startedAt: 0, pausedAt: 0, pausedTotal: 0, paused: false, micMuted: false, timerId: null, levelId: null, discard: false
};

// bits-per-pixel-per-frame, fps and audio bitrate per quality preset (Balanced is ~45% smaller than the old fixed setting)
const QUALITY = {
  high: { bpp: 0.09, fps: 30, abps: 128000, min: 2.5e6, max: 16e6 },
  balanced: { bpp: 0.05, fps: 30, abps: 96000, min: 1.5e6, max: 8e6 },
  small: { bpp: 0.03, fps: 20, abps: 64000, min: 0.8e6, max: 4e6 }
};

function pickMime() {
  const c = [
    'video/mp4;codecs=avc1.640028,mp4a.40.2',
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1,opus',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm'
  ];
  return c.find(t => MediaRecorder.isTypeSupported(t)) || '';
}

async function countdown() {
  show('countdown');
  for (let i = 3; i > 0; i--) { $('countdown').textContent = `Recording in ${i}…`; fitWindow(); await new Promise(r => setTimeout(r, 1000)); }
}

api.onRecBegin(async (opts) => {
  try {
    // 1) screen (+ optional system audio, provided by the main process handler)
    const display = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: (QUALITY[opts.quality] || QUALITY.balanced).fps, max: (QUALITY[opts.quality] || QUALITY.balanced).fps } },
      audio: !!opts.systemAudio
    });
    rec.streams = [display];

    // 2) mix audio sources
    const ctx = new AudioContext();
    rec.audioCtx = ctx;
    const dest = ctx.createMediaStreamDestination();
    let hasAudio = false;
    if (display.getAudioTracks().length) {
      ctx.createMediaStreamSource(new MediaStream(display.getAudioTracks())).connect(dest); hasAudio = true;
    }
    rec.micGain = null; rec.analyser = null;
    if (opts.mic) {
      try {
        const mic = await navigator.mediaDevices.getUserMedia({ audio: VoiceFX.constraints(opts) });
        rec.streams.push(mic);
        const src = ctx.createMediaStreamSource(mic);
        // voice enhancer (noise gate, EQ, compressor, boost, limiter) - see voice.js
        const fx = await VoiceFX.build(ctx, src, opts);
        rec.micGain = ctx.createGain(); rec.analyser = ctx.createAnalyser(); rec.analyser.fftSize = 256;
        fx.output.connect(rec.micGain); rec.micGain.connect(dest); fx.output.connect(rec.analyser); // meter shows the processed level
        hasAudio = true;
      } catch (e) { console.warn('mic failed', e); }
    }
    // 3) camera: recorded as its own file so it can be placed, resized or hidden later in the editor
    rec.cam = null;
    if (opts.camera) {
      try {
        const id = opts.cameraDeviceId;
        const cs = await navigator.mediaDevices.getUserMedia({ video: { deviceId: id && id !== 'default' ? { exact: id } : undefined, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } } });
        rec.streams.push(cs);
        const camMime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)) || '';
        rec.cam = { recorder: new MediaRecorder(cs, { mimeType: camMime, videoBitsPerSecond: 2.5e6 }), startedAt: 0 };
      } catch (e) { console.warn('camera failed', e); }
    }

    $('btnMic').classList.toggle('hidden', !rec.micGain);
    $('level').classList.toggle('hidden', !rec.micGain);

    const tracks = [...display.getVideoTracks()];
    if (hasAudio) tracks.push(...dest.stream.getAudioTracks());
    const stream = new MediaStream(tracks);

    const mimeType = pickMime();
    const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
    const settings = display.getVideoTracks()[0].getSettings();
    const px = (settings.width || 1920) * (settings.height || 1080);
    const Q = QUALITY[opts.quality] || QUALITY.balanced;
    const recorder = new MediaRecorder(stream, {
      mimeType, videoBitsPerSecond: Math.round(Math.min(Q.max, Math.max(Q.min, px * Q.fps * Q.bpp))), audioBitsPerSecond: Q.abps
    });
    rec.recorder = recorder; rec.discard = false;

    // stop if the user closes the captured window / sharing ends
    display.getVideoTracks()[0].addEventListener('ended', () => stopRecording(false));

    if (rec.cam) api.camBubble(true); // live preview (kept out of the screen capture)
    if (opts.countdown) await countdown();
    await api.recOpen(ext);
    if (rec.cam) await api.camOpen();

    // keep chunk order strictly sequential
    let chain = Promise.resolve();
    recorder.ondataavailable = (e) => {
      if (!e.data || !e.data.size) return;
      const blob = e.data;
      chain = chain.then(async () => api.recChunk(await blob.arrayBuffer()));
    };
    // camera chunks go to their own file; offset = how much later the camera started than the screen
    let camChain = Promise.resolve(), camDone = Promise.resolve(), screenStartedAt = 0;
    const cam = rec.cam;
    if (cam) {
      cam.recorder.ondataavailable = (e) => {
        if (!e.data || !e.data.size) return;
        const blob = e.data; camChain = camChain.then(async () => api.camChunk(await blob.arrayBuffer()));
      };
      camDone = new Promise(res => { cam.recorder.onstop = () => camChain.then(res, res); });
      cam.recorder.onstart = () => { cam.startedAt = performance.now(); };
    }
    recorder.onstart = () => { screenStartedAt = performance.now(); };
    recorder.onstop = async () => {
      if (cam && cam.recorder.state !== 'inactive') cam.recorder.stop();
      await chain; await camDone;
      const duration = elapsed();
      const camera = cam && cam.startedAt ? { offset: Math.max(-5, Math.min(5, (cam.startedAt - screenStartedAt) / 1000)) } : null;
      cleanup();
      await api.recFinish({ discard: rec.discard, duration, camera });
      show('idle');
    };
    recorder.start(1000);
    if (cam) cam.recorder.start(1000);
    rec.startedAt = performance.now(); rec.pausedTotal = 0; rec.paused = false; rec.micMuted = false;
    setMicUi(); setPauseUi();
    show('recording');
    rec.timerId = setInterval(tick, 250); tick();
    rec.levelId = setInterval(level, 80);
  } catch (e) {
    console.error(e); cleanup();
    showError(e && e.name === 'NotAllowedError' ? 'Screen capture was blocked.' : `Could not start: ${e.message || e}`);
  }
});

function showError(msg) { $('error').textContent = msg; show('error'); setTimeout(() => show('idle'), 4000); }

function elapsed() {
  const now = rec.paused ? rec.pausedAt : performance.now();
  return Math.max(0, (now - rec.startedAt - rec.pausedTotal) / 1000);
}
function tick() {
  const s = Math.floor(elapsed());
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, ss = s % 60;
  $('time').textContent = (h ? h + ':' : '') + String(m).padStart(2, '0') + ':' + String(ss).padStart(2, '0');
}
function level() {
  const bar = $('level').firstElementChild;
  if (!rec.analyser || rec.micMuted || rec.paused) { bar.style.width = '0'; return; }
  const a = new Uint8Array(rec.analyser.fftSize); rec.analyser.getByteTimeDomainData(a);
  let peak = 0; for (const v of a) peak = Math.max(peak, Math.abs(v - 128));
  bar.style.width = Math.min(100, peak / 64 * 100) + '%';
}

function togglePause() {
  const r = rec.recorder; if (!r) return;
  const c = rec.cam && rec.cam.recorder;
  if (r.state === 'recording') { r.pause(); if (c && c.state === 'recording') c.pause(); rec.paused = true; rec.pausedAt = performance.now(); }
  else if (r.state === 'paused') { r.resume(); if (c && c.state === 'paused') c.resume(); rec.paused = false; rec.pausedTotal += performance.now() - rec.pausedAt; }
  api.recState({ paused: rec.paused }); setPauseUi(); tick();
}
function setPauseUi() {
  const b = $('btnPause');
  b.querySelector('svg').outerHTML = icon(rec.paused ? 'record' : 'pause');
  $('pauseLbl').textContent = rec.paused ? 'Resume' : 'Pause';
  $('timer').classList.toggle('paused', rec.paused);
  $('pill').classList.toggle('paused', rec.paused);
  fitWindow();
}
function toggleMic() {
  if (!rec.micGain) return;
  rec.micMuted = !rec.micMuted; rec.micGain.gain.value = rec.micMuted ? 0 : 1; setMicUi();
}
function setMicUi() {
  const b = $('btnMic'); b.querySelector('svg').outerHTML = icon(rec.micMuted ? 'micOff' : 'mic');
  b.title = rec.micMuted ? 'Unmute microphone' : 'Mute microphone';
  b.style.color = rec.micMuted ? 'var(--rec)' : '';
}

function stopRecording(discard) {
  const r = rec.recorder; if (!r || r.state === 'inactive') return;
  rec.discard = !!discard;
  if (rec.paused) { rec.pausedTotal += performance.now() - rec.pausedAt; rec.paused = false; }
  r.stop();
}

function cleanup() {
  clearInterval(rec.timerId); clearInterval(rec.levelId);
  rec.streams.forEach(s => s.getTracks().forEach(t => t.stop())); rec.streams = [];
  if (rec.audioCtx) { rec.audioCtx.close().catch(() => { }); rec.audioCtx = null; }
  if (rec.cam) { api.camBubble(false); rec.cam = null; }
  rec.recorder = null;
}

$('btnPause').onclick = togglePause;
$('btnMic').onclick = toggleMic;
$('btnStop').onclick = () => stopRecording(false);
let discardArmed = null;
$('btnDiscard').onclick = () => {
  const b = $('btnDiscard');
  if (discardArmed) { clearTimeout(discardArmed); discardArmed = null; b.style.background = ''; b.title = 'Discard recording'; stopRecording(true); return; }
  b.style.background = 'var(--rec)'; b.title = 'Click again to discard';
  discardArmed = setTimeout(() => { discardArmed = null; b.style.background = ''; b.title = 'Discard recording'; }, 2500);
};

api.onRecCommand((cmd) => {
  if (cmd === 'stop') stopRecording(false);
  if (cmd === 'pause') togglePause();
});
