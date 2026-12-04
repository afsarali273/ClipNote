'use strict';
// Face-cam compositing for the video editor and its export.
//
// The camera is recorded as its own track, so its placement is just data (cfg) applied when drawing:
//   layout 'bubble' - the camera floats over the screen at (x, y) = normalized centre, size = fraction of the height
//   layout 'side'   - screen on the left, camera in a column on the right (both scaled into the same frame size)
//   layout 'hidden' - no camera
(function () {
  const SIZE = { s: 0.2, m: 0.27, l: 0.36 };
  const SIDE_COL = 0.3; // width of the camera column in side-by-side layout

  // initial config from the recording settings (camera.json "defaults")
  function defaults(d, W, H) {
    const size = SIZE[d.size] || SIZE.m, shape = ['circle', 'rounded', 'rect'].includes(d.shape) ? d.shape : 'circle';
    const cfg = { layout: d.layout === 'side' ? 'side' : 'bubble', shape, size, mirror: d.mirror !== false, border: true, x: 0.5, y: 0.5 };
    place(cfg, d.pos || 'br', W, H);
    return cfg;
  }
  // put the bubble in a corner, 3% away from the edges
  function place(cfg, pos, W, H) {
    const b = boxSize(cfg, W, H), m = Math.round(Math.min(W, H) * 0.03);
    cfg.x = (pos.includes('r') ? W - m - b.w / 2 : m + b.w / 2) / W;
    cfg.y = (pos.includes('b') ? H - m - b.h / 2 : m + b.h / 2) / H;
  }
  function boxSize(cfg, W, H) {
    const h = Math.round(H * cfg.size);
    return { w: cfg.shape === 'circle' ? h : Math.round(h * 4 / 3), h };
  }
  function bubbleRect(cfg, W, H) {
    const b = boxSize(cfg, W, H);
    let x = cfg.x * W - b.w / 2, y = cfg.y * H - b.h / 2;
    x = Math.max(0, Math.min(W - b.w, x)); y = Math.max(0, Math.min(H - b.h, y));
    return { x, y, w: b.w, h: b.h };
  }

  function shapePath(c, r, shape) {
    c.beginPath();
    if (shape === 'circle') c.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2);
    else { const rad = shape === 'rounded' ? Math.min(r.w, r.h) * 0.14 : Math.min(r.w, r.h) * 0.02; c.roundRect(r.x, r.y, r.w, r.h, rad); }
  }

  // draw the camera frame into rect r, cropped to fill ("cover") and clipped to the shape
  // camera frame with the background effect applied (camfx.js); a <video> or a <canvas>
  const camSrc = (el, cfg) => window.CamFX ? window.CamFX.frame(el, cfg) : el;
  const srcSize = (s) => s ? (s.videoWidth ? [s.videoWidth, s.videoHeight, s.readyState >= 2] : [s.width, s.height, s.width > 0]) : [0, 0, false];
  function drawCam(c, el, r, cfg, unit) {
    const src = camSrc(el, cfg), [vw, vh, ok] = srcSize(src);
    if (window.CamFX && CamFX.isCutout(cfg)) { // only the person, no frame: a soft shadow follows their outline
      if (!ok) return;
      c.save(); c.shadowColor = 'rgba(0,0,0,.5)'; c.shadowBlur = unit * 2; c.shadowOffsetY = unit * 0.5;
      const s = Math.max(r.w / vw, r.h / vh), dw = vw * s, dh = vh * s;
      if (cfg.mirror) { c.translate(r.x + r.w, r.y); c.scale(-1, 1); c.drawImage(src, (r.w - dw) / 2, (r.h - dh) / 2, dw, dh); }
      else c.drawImage(src, r.x + (r.w - dw) / 2, r.y + (r.h - dh) / 2, dw, dh);
      c.restore(); return;
    }
    c.save();
    if (cfg.border) { c.shadowColor = 'rgba(0,0,0,.45)'; c.shadowBlur = unit * 1.6; c.shadowOffsetY = unit * 0.4; shapePath(c, r, cfg.shape); c.fillStyle = '#000'; c.fill(); c.shadowColor = 'transparent'; }
    shapePath(c, r, cfg.shape); c.clip();
    if (ok && vw && vh) {
      const s = Math.max(r.w / vw, r.h / vh), dw = vw * s, dh = vh * s;
      if (cfg.mirror) { c.translate(r.x + r.w, r.y); c.scale(-1, 1); c.drawImage(src, (r.w - dw) / 2, (r.h - dh) / 2, dw, dh); }
      else c.drawImage(src, r.x + (r.w - dw) / 2, r.y + (r.h - dh) / 2, dw, dh);
    } else { c.fillStyle = '#2b2f39'; c.fillRect(r.x, r.y, r.w, r.h); }
    c.restore();
    if (cfg.border) { c.save(); shapePath(c, r, cfg.shape); c.lineWidth = Math.max(2, unit * 0.45); c.strokeStyle = 'rgba(255,255,255,.95)'; c.stroke(); c.restore(); }
  }

  // Full frame: `scene(ctx)` draws the screen + annotations at W x H. editing = paused in the editor, where
  // side-by-side is not applied (so annotations stay under the mouse), like zoom only animating on playback.
  const FADE = 0.3; // seconds: the bubble fades out/in and face-only cross-fades at segment edges
  // Camera mode at time t: a camera segment (timeline bar) wins over the base layout.
  // Returns { mode, k } where k (0..1) is how far into the segment's fade we are.
  function modeAt(cfg, segs, t) {
    const s = segs && segs.find(o => t >= o.t0 && t <= o.t1);
    if (!s) return { mode: cfg.layout, k: 1, base: cfg.layout };
    const k = Math.max(0, Math.min(1, Math.min(t - s.t0, s.t1 - t) / FADE));
    // fade from whatever was showing just before: an adjacent segment, or the base layout
    const prev = segs.find(o => o !== s && Math.abs(o.t1 - s.t0) < 0.05);
    return { mode: s.mode, k, base: prev ? prev.mode : cfg.layout };
  }
  let faceCanvas = null, blendCanvas = null;
  // the camera filling the whole frame (cover crop, mirrored) - used as the "screen" in face-only parts,
  // so captions and other annotations still draw on top of it
  function faceFrame(el, cfg, W, H) {
    if (!faceCanvas) faceCanvas = document.createElement('canvas');
    if (faceCanvas.width !== W || faceCanvas.height !== H) { faceCanvas.width = W; faceCanvas.height = H; }
    const c = faceCanvas.getContext('2d');
    c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
    if (window.CamFX && CamFX.isCutout(cfg)) CamFX.TEMPLATES.studio.paint(c, W, H);
    const src = camSrc(el, cfg), [vw, vh, ok] = srcSize(src);
    if (ok && vw && vh) {
      const s = Math.max(W / vw, H / vh), dw = vw * s, dh = vh * s;
      if (cfg.mirror) { c.translate(W, 0); c.scale(-1, 1); }
      c.drawImage(src, (W - dw) / 2, (H - dh) / 2, dw, dh);
    }
    return faceCanvas;
  }

  // segs: camera segments ({t0, t1, mode}); t: current time
  function compose(c, W, H, el, cfg, scene, editing, segs, t) {
    if (!cfg || !el) { scene(c); return; }
    const m = modeAt(cfg, segs, t || 0);
    if (m.mode === 'face') {
      if (m.k >= 1 || editing) { scene(c, faceFrame(el, cfg, W, H)); return; }
      layout(c, W, H, el, cfg, scene, editing, m.base === 'face' ? 'hidden' : m.base, 1);
      if (!blendCanvas) blendCanvas = document.createElement('canvas');
      if (blendCanvas.width !== W || blendCanvas.height !== H) { blendCanvas.width = W; blendCanvas.height = H; }
      scene(blendCanvas.getContext('2d'), faceFrame(el, cfg, W, H));
      c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = m.k; c.drawImage(blendCanvas, 0, 0); c.restore();
      return;
    }
    if (m.mode === 'hidden') { // fade the bubble out (side by side switches straight to the full screen)
      if (m.base === 'bubble' && m.k < 1 && !editing) layout(c, W, H, el, cfg, scene, editing, 'bubble', 1 - m.k);
      else scene(c);
      return;
    }
    layout(c, W, H, el, cfg, scene, editing, m.mode, m.base === 'hidden' && !editing ? m.k : 1);
  }

  let sceneCanvas = null;
  function layout(c, W, H, el, cfg, scene, editing, mode, alpha) {
    const unit = Math.min(W, H) / 100;
    if (mode === 'hidden') { scene(c); return; }
    if (mode === 'side' && !editing) {
      if (!sceneCanvas) sceneCanvas = document.createElement('canvas');
      if (sceneCanvas.width !== W || sceneCanvas.height !== H) { sceneCanvas.width = W; sceneCanvas.height = H; }
      scene(sceneCanvas.getContext('2d'));
      c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#0f1115'; c.fillRect(0, 0, W, H);
      const pad = Math.round(unit * 2.5), col = Math.round(W * SIDE_COL);
      const avail = W - col - pad * 2, s = Math.min(avail / W, (H - pad * 2) / H);
      const dw = W * s, dh = H * s, dx = pad + (avail - dw) / 2, dy = (H - dh) / 2;
      c.drawImage(sceneCanvas, dx, dy, dw, dh);
      const cw = col - pad, ch = Math.min(H - pad * 2, cw * (cfg.shape === 'circle' ? 1 : 4 / 3));
      const r = { x: W - col + (col - pad - cw) / 2, y: (H - ch) / 2, w: cw, h: cfg.shape === 'circle' ? cw : ch };
      r.y = (H - r.h) / 2;
      drawCam(c, el, r, cfg, unit);
      return;
    }
    scene(c);
    if (mode === 'bubble') { c.setTransform(1, 0, 0, 1, 0, 0); c.save(); c.globalAlpha = alpha; drawCam(c, el, bubbleRect(cfg, W, H), cfg, unit); c.restore(); }
  }

  window.FaceCam = { SIZE, defaults, place, bubbleRect, compose, modeAt };
})();
