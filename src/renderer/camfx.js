'use strict';
// Face-cam background effects, applied in the editor to the separate camera track (non-destructive):
//   bg 'none'   - camera as recorded
//   bg 'blur'   - background blurred, you stay sharp (like Teams / Zoom)
//   bg 'tpl:<n>'- background replaced with a built-in template
//   bg 'image'  - background replaced with a picture you chose (cfg.bgImage, data URL)
//   bg 'cutout' - background removed: only you, floating over the screen recording
// Person segmentation: MediaPipe Selfie Segmentation, vendored in src/renderer/vendor/selfie and run on-device (WASM).
(function () {
  const TEMPLATES = {
    studio: { name: 'Studio', paint: (c, w, h) => { const g = c.createRadialGradient(w * .5, h * .35, 0, w * .5, h * .5, w * .75); g.addColorStop(0, '#5b6270'); g.addColorStop(1, '#1d2027'); c.fillStyle = g; c.fillRect(0, 0, w, h); } },
    ocean: { name: 'Ocean', paint: (c, w, h) => { const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#0ea5e9'); g.addColorStop(.55, '#1e40af'); g.addColorStop(1, '#0b1a4a'); c.fillStyle = g; c.fillRect(0, 0, w, h); bokeh(c, w, h, 'rgba(255,255,255,', 7); } },
    sunset: { name: 'Sunset', paint: (c, w, h) => { const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#f97316'); g.addColorStop(.5, '#db2777'); g.addColorStop(1, '#4c1d95'); c.fillStyle = g; c.fillRect(0, 0, w, h); bokeh(c, w, h, 'rgba(255,230,200,', 8); } },
    forest: { name: 'Forest', paint: (c, w, h) => { const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#166534'); g.addColorStop(1, '#052e16'); c.fillStyle = g; c.fillRect(0, 0, w, h); bokeh(c, w, h, 'rgba(190,242,100,', 9); } },
    office: { name: 'Office', paint: (c, w, h) => { // soft "room": wall, window light, desk line
      let g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#e7e2d8'); g.addColorStop(1, '#bdb4a5'); c.fillStyle = g; c.fillRect(0, 0, w, h);
      g = c.createLinearGradient(w * .62, 0, w, 0); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(255,255,255,.75)'); c.fillStyle = g; c.fillRect(w * .62, h * .08, w * .34, h * .56);
      c.strokeStyle = 'rgba(120,110,95,.5)'; c.lineWidth = Math.max(2, w / 160); c.strokeRect(w * .62, h * .08, w * .34, h * .56); c.beginPath(); c.moveTo(w * .79, h * .08); c.lineTo(w * .79, h * .64); c.stroke();
      c.fillStyle = '#8b6d4e'; c.fillRect(0, h * .84, w, h * .16); c.filter = 'blur(' + Math.round(w / 90) + 'px)'; c.drawImage(c.canvas, 0, 0); c.filter = 'none'; } },
    midnight: { name: 'Midnight', paint: (c, w, h) => { const g = c.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#111827'); g.addColorStop(1, '#312e81'); c.fillStyle = g; c.fillRect(0, 0, w, h); bokeh(c, w, h, 'rgba(165,180,252,', 10); } }
  };
  function bokeh(c, w, h, rgba, n) { // fixed pseudo-random soft circles, the same every frame
    let s = 7; const rnd = () => (s = (s * 9301 + 49297) % 233280) / 233280;
    for (let i = 0; i < n; i++) { const x = rnd() * w, y = rnd() * h, r = (0.04 + rnd() * 0.09) * w, g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, rgba + (0.10 + rnd() * 0.14) + ')'); g.addColorStop(1, rgba + '0)'); c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2); }
  }

  let seg = null, loading = null, failed = false, busy = false, lastKey = '', mask = null, waiter = null, hold = false;
  const out = document.createElement('canvas'), tmp = document.createElement('canvas'), bgCache = { key: '', c: document.createElement('canvas') };
  let bgImg = null, bgImgSrc = '';

  function load() {
    if (loading) return loading;
    loading = new Promise((resolve) => {
      const s = document.createElement('script'); s.src = 'vendor/selfie/selfie_segmentation.js';
      s.onload = async () => {
        try {
          seg = new window.SelfieSegmentation({ locateFile: (f) => 'vendor/selfie/' + f });
          seg.setOptions({ modelSelection: 1, selfieMode: false });
          seg.onResults((r) => { mask = r.segmentationMask; busy = false; if (waiter) { const w = waiter; waiter = null; w(); } window.dispatchEvent(new Event('camfx-frame')); });
          await seg.initialize(); resolve(true);
        } catch (e) { console.warn('segmentation failed to start', e); failed = true; resolve(false); }
      };
      s.onerror = () => { failed = true; resolve(false); };
      document.head.appendChild(s);
    });
    return loading;
  }

  function background(cfg, w, h) {
    const key = cfg.bg + '|' + w + 'x' + h + '|' + (cfg.bg === 'image' ? (cfg.bgImage || '').length : '');
    if (bgCache.key === key) return bgCache.c;
    const c = bgCache.c; c.width = w; c.height = h; const g = c.getContext('2d'); g.clearRect(0, 0, w, h);
    if (cfg.bg.startsWith('tpl:')) (TEMPLATES[cfg.bg.slice(4)] || TEMPLATES.studio).paint(g, w, h);
    else if (cfg.bg === 'image') {
      if (bgImgSrc !== cfg.bgImage) { bgImgSrc = cfg.bgImage; bgImg = new Image(); bgImg.onload = () => { bgCache.key = ''; window.dispatchEvent(new Event('camfx-frame')); }; bgImg.src = cfg.bgImage || ''; }
      if (!bgImg || !bgImg.naturalWidth) { g.fillStyle = '#222'; g.fillRect(0, 0, w, h); return c; } // not loaded yet: don't cache
      const s = Math.max(w / bgImg.naturalWidth, h / bgImg.naturalHeight), dw = bgImg.naturalWidth * s, dh = bgImg.naturalHeight * s;
      g.drawImage(bgImg, (w - dw) / 2, (h - dh) / 2, dw, dh);
    }
    bgCache.key = key; return c;
  }

  // Returns what to draw for the camera: the video element itself (no effect / model not ready) or a canvas
  // with the effect applied. The mask lags at most one frame behind; that is invisible at 30 fps.
  // The source is the camera <video>, or (fast export) a canvas holding one decoded frame, tagged with frameKey.
  const isVideo = (el) => !!el && el.tagName === 'VIDEO';
  const dims = (el) => isVideo(el) ? [el.videoWidth, el.videoHeight] : [el.width, el.height];
  const keyOf = (el) => isVideo(el) ? el.currentTime.toFixed(3) : String(el.frameKey);
  const active = (el, cfg) => !!cfg && !!cfg.bg && cfg.bg !== 'none' && !failed && !!el && (!isVideo(el) || el.readyState >= 2) && dims(el)[0] > 0;
  // Export: run the segmentation for this exact frame and wait for it, so the mask never lags behind.
  async function ready(el, cfg) {
    if (!active(el, cfg)) return;
    if (!seg && !(await load())) return;
    const key = keyOf(el); if (key === lastKey && mask && !busy) return;
    while (busy) await new Promise(r => setTimeout(r, 2)); // a preview frame still in flight
    lastKey = key; busy = true;
    await new Promise((r) => { waiter = r; seg.send({ image: el }).catch(() => { busy = false; waiter = null; r(); }); });
  }
  function frame(el, cfg) {
    if (!active(el, cfg)) return el;
    if (!seg) { load(); return cfg.bg === 'cutout' ? null : el; }
    const [w, h] = dims(el), key = keyOf(el);
    if (!hold && !busy && key !== lastKey) { lastKey = key; busy = true; seg.send({ image: el }).catch(() => { busy = false; }); }
    if (!mask) return cfg.bg === 'cutout' ? null : el;
    if (out.width !== w || out.height !== h) { out.width = w; out.height = h; tmp.width = w; tmp.height = h; }
    const o = out.getContext('2d');
    // 1) the person: the mask, then the camera image kept only where the mask is
    o.globalCompositeOperation = 'copy'; o.filter = 'blur(' + Math.max(1, Math.round(w / 400)) + 'px)'; o.drawImage(mask, 0, 0, w, h); o.filter = 'none';
    o.globalCompositeOperation = 'source-in'; o.drawImage(el, 0, 0, w, h);
    // 2) behind the person: blurred camera, a template, a picture, or nothing (cut-out)
    o.globalCompositeOperation = 'destination-over';
    if (cfg.bg === 'blur') { o.filter = 'blur(' + Math.round(w * (cfg.bgBlur || 0.025)) + 'px)'; o.drawImage(el, 0, 0, w, h); o.filter = 'none'; o.drawImage(el, 0, 0, w, h); /* fills the blur's soft edges */ o.globalCompositeOperation = 'source-over'; }
    else if (cfg.bg !== 'cutout') o.drawImage(background(cfg, w, h), 0, 0);
    o.globalCompositeOperation = 'source-over';
    return out;
  }
  // hold: during the fast export only ready() runs the model, frame() reuses the last mask
  window.CamFX = { TEMPLATES, frame, ready, load, setHold: (v) => { hold = !!v; }, active, isCutout: (cfg) => !!cfg && cfg.bg === 'cutout', failed: () => failed };
})();
