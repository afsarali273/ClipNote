'use strict';
// Screen drawing layer. The window covers one display; the panel (draw-panel) sets the tool and options.
// Tools: pointer (clicks go through), pen, highlighter, line, arrow, rect, ellipse, text, blur, laser, spotlight, zoom.
// Blur boxes are drawn on this (recorded) layer, so the hidden area is already blurred in the recording.
const cv = document.getElementById('cv'), ctx = cv.getContext('2d');
let dpr = 1, W = 0, H = 0;
const st = { tool: 'pointer', color: '#ef4444', size: 'm', fade: false, board: '' };
const SIZES = { s: 3, m: 6, l: 12 };
let ink = [], zoomInk = [], cur = null, mouse = { x: -1, y: -1, in: false }, trail = [];
let zoom = null; // { img, rect, t0, out }
const FADE_AFTER = 3000, FADE_FOR = 800, ZOOM_MS = 350;

function resize() { dpr = window.devicePixelRatio || 1; W = innerWidth; H = innerHeight; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
addEventListener('resize', resize); resize();
const layer = () => zoom ? zoomInk : ink;

// ---------------------------------------------------------------- drawing
function arrowHead(c, x1, y1, x2, y2, w) {
  const a = Math.atan2(y2 - y1, x2 - x1), l = Math.max(12, w * 3.2);
  c.beginPath(); c.moveTo(x2, y2); c.lineTo(x2 - l * Math.cos(a - 0.45), y2 - l * Math.sin(a - 0.45)); c.lineTo(x2 - l * Math.cos(a + 0.45), y2 - l * Math.sin(a + 0.45)); c.closePath(); c.fill();
}
function drawObj(c, o, now) {
  let alpha = 1;
  if (o.fade) { const age = now - o.done; if (o.done && age > FADE_AFTER) alpha = Math.max(0, 1 - (age - FADE_AFTER) / FADE_FOR); }
  if (alpha <= 0) return;
  c.save(); c.globalAlpha = alpha; c.strokeStyle = c.fillStyle = o.color; c.lineWidth = o.w; c.lineCap = c.lineJoin = 'round';
  if (o.type === 'highlighter') { c.globalAlpha = alpha * 0.38; c.lineCap = 'butt'; c.lineJoin = 'round'; }
  if (o.type === 'pen' || o.type === 'highlighter') {
    const p = o.pts; c.beginPath(); c.moveTo(p[0][0], p[0][1]);
    for (let i = 1; i < p.length - 1; i++) c.quadraticCurveTo(p[i][0], p[i][1], (p[i][0] + p[i + 1][0]) / 2, (p[i][1] + p[i + 1][1]) / 2);
    if (p.length > 1) c.lineTo(p[p.length - 1][0], p[p.length - 1][1]); else c.lineTo(p[0][0] + 0.1, p[0][1]);
    c.stroke();
  } else if (o.type === 'line' || o.type === 'arrow') {
    c.beginPath(); c.moveTo(o.x1, o.y1); c.lineTo(o.x2, o.y2); c.stroke(); if (o.type === 'arrow') arrowHead(c, o.x1, o.y1, o.x2, o.y2, o.w);
  } else if (o.type === 'rect') { c.strokeRect(Math.min(o.x1, o.x2), Math.min(o.y1, o.y2), Math.abs(o.x2 - o.x1), Math.abs(o.y2 - o.y1)); }
  else if (o.type === 'ellipse') { c.beginPath(); c.ellipse((o.x1 + o.x2) / 2, (o.y1 + o.y2) / 2, Math.abs(o.x2 - o.x1) / 2 || 0.1, Math.abs(o.y2 - o.y1) / 2 || 0.1, 0, 0, Math.PI * 2); c.stroke(); }
  else if (o.type === 'text') {
    c.font = `600 ${o.fs}px "Segoe UI", -apple-system, system-ui, sans-serif`; c.textBaseline = 'top';
    c.lineWidth = Math.max(2, o.fs / 7); c.strokeStyle = 'rgba(0,0,0,.6)';
    o.text.split('\n').forEach((ln, i) => { c.strokeText(ln, o.x, o.y + i * o.fs * 1.2); c.fillText(ln, o.x, o.y + i * o.fs * 1.2); });
  } else if (o.type === 'blur') {
    const x = Math.min(o.x1, o.x2), y = Math.min(o.y1, o.y2), w = Math.abs(o.x2 - o.x1), h = Math.abs(o.y2 - o.y1);
    if (o.img) { c.globalAlpha = 1; c.drawImage(o.img, x, y, w, h); }
    else { c.fillStyle = 'rgba(120,128,140,.35)'; c.fillRect(x, y, w, h); c.setLineDash([6, 5]); c.lineWidth = 1.5; c.strokeStyle = '#e5e7eb'; c.strokeRect(x, y, w, h); }
  } else if (o.type === 'zoombox') { c.setLineDash([8, 6]); c.lineWidth = 2; c.strokeStyle = '#22d3ee'; c.strokeRect(Math.min(o.x1, o.x2), Math.min(o.y1, o.y2), Math.abs(o.x2 - o.x1), Math.abs(o.y2 - o.y1)); }
  c.restore();
}
function render() {
  const now = performance.now();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  if (st.board) { ctx.fillStyle = st.board === 'black' ? '#111418' : '#fafafa'; ctx.fillRect(0, 0, W, H); }
  if (zoom) {
    const k = Math.min(1, (now - zoom.t0) / ZOOM_MS), e = zoom.out ? 1 - easing(k) : easing(k), r = zoom.rect, iw = zoom.img.naturalWidth / W;
    // animate the source rectangle from the whole screen to the chosen area
    const sx = r.x * e, sy = r.y * e, sw = W + (r.w - W) * e, sh = H + (r.h - H) * e;
    ctx.drawImage(zoom.img, sx * iw, sy * iw, sw * iw, sh * iw, 0, 0, W, H);
    if (zoom.out && k >= 1) { zoom = null; zoomInk = []; }
  }
  for (const o of (zoom && !zoom.out ? zoomInk : ink)) drawObj(ctx, o, now);
  if (cur) drawObj(ctx, cur, now);
  ink = ink.filter(o => !(o.fade && o.done && now - o.done > FADE_AFTER + FADE_FOR));
  if (st.tool === 'spotlight' && mouse.in) {
    const R = { s: 90, m: 140, l: 220 }[st.size];
    ctx.save(); ctx.fillStyle = 'rgba(0,0,0,.62)'; ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.arc(mouse.x, mouse.y, R, 0, Math.PI * 2, true); ctx.fill('evenodd');
    ctx.strokeStyle = 'rgba(255,255,255,.5)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(mouse.x, mouse.y, R, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  }
  if (st.tool === 'laser') {
    trail = trail.filter(p => now - p.t < 450);
    for (let i = 1; i < trail.length; i++) { const a = 1 - (now - trail[i].t) / 450; ctx.strokeStyle = st.color; ctx.globalAlpha = a * 0.7; ctx.lineWidth = 6 * a + 1; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(trail[i - 1].x, trail[i - 1].y); ctx.lineTo(trail[i].x, trail[i].y); ctx.stroke(); }
    ctx.globalAlpha = 1;
    if (mouse.in) { const g = ctx.createRadialGradient(mouse.x, mouse.y, 0, mouse.x, mouse.y, 16); g.addColorStop(0, '#fff'); g.addColorStop(0.3, st.color); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(mouse.x, mouse.y, 16, 0, Math.PI * 2); ctx.fill(); }
  }
  requestAnimationFrame(render);
}
const easing = (k) => k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
requestAnimationFrame(render);

// ---------------------------------------------------------------- input
const P = (e) => [e.clientX, e.clientY];
addEventListener('pointermove', (e) => {
  mouse = { x: e.clientX, y: e.clientY, in: true };
  if (st.tool === 'laser') trail.push({ x: e.clientX, y: e.clientY, t: performance.now() });
  if (!cur) return;
  const [x, y] = P(e);
  if (cur.pts) { const l = cur.pts[cur.pts.length - 1]; if (Math.hypot(x - l[0], y - l[1]) > 1.5) cur.pts.push([x, y]); }
  else {
    let x2 = x, y2 = y;
    if (e.shiftKey && (cur.type === 'rect' || cur.type === 'ellipse')) { const d = Math.max(Math.abs(x - cur.x1), Math.abs(y - cur.y1)); x2 = cur.x1 + Math.sign(x - cur.x1 || 1) * d; y2 = cur.y1 + Math.sign(y - cur.y1 || 1) * d; }
    if (cur.type === 'zoombox') { const w = Math.abs(x - cur.x1), h = w * H / W; y2 = cur.y1 + Math.sign(y - cur.y1 || 1) * h; }
    cur.x2 = x2; cur.y2 = y2;
  }
});
addEventListener('pointerleave', () => { mouse.in = false; });
addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const [x, y] = P(e), t = st.tool, w = SIZES[st.size] * (t === 'highlighter' ? 4 : 1);
  if (t === 'text') { if (textBox) commitText(); else startText(x, y); return; }
  if (t === 'zoom' && zoom) { zoomOut(); return; }
  if (['pointer', 'laser', 'spotlight'].includes(t)) return;
  cv.setPointerCapture(e.pointerId);
  if (t === 'pen' || t === 'highlighter') cur = { type: t, color: st.color, w, pts: [[x, y]], fade: st.fade };
  else if (t === 'zoom') cur = { type: 'zoombox', x1: x, y1: y, x2: x, y2: y };
  else if (t === 'blur') cur = { type: 'blur', x1: x, y1: y, x2: x, y2: y, fade: false }; // never fades: it hides private data
  else cur = { type: t, color: st.color, w, x1: x, y1: y, x2: x, y2: y, fade: st.fade };
});
addEventListener('pointerup', () => {
  if (!cur) return;
  const o = cur; cur = null;
  if (o.type === 'zoombox') { zoomIn(o); return; }
  if (o.type === 'blur') { makeBlur(o); return; }
  if (!o.pts && Math.hypot(o.x2 - o.x1, o.y2 - o.y1) < 4) return; // a click, not a shape
  o.done = performance.now(); layer().push(o);
});

// ---------------------------------------------------------------- text
let textBox = null;
function startText(x, y) {
  const fs = { s: 22, m: 32, l: 48 }[st.size];
  const d = document.createElement('div'); d.id = 'txt'; d.contentEditable = 'plaintext-only';
  Object.assign(d.style, { left: x + 'px', top: (y - fs * 0.6) + 'px', fontSize: fs + 'px', color: st.color });
  document.body.appendChild(d); textBox = { d, x, y: y - fs * 0.6, fs };
  // take the keyboard first (macOS: the layer does not get it by itself), then put the caret in the box
  api.drawFocus().catch(() => { }).finally(() => setTimeout(() => { if (textBox && textBox.d === d) { d.focus(); placeCaret(d); } }, 30));
  d.addEventListener('blur', () => setTimeout(() => { if (textBox && textBox.d === d && document.hasFocus()) d.focus(); }, 0));
  d.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { d.remove(); textBox = null; }
    else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); commitText(); }
  });
}
function placeCaret(el) { const r = document.createRange(); r.selectNodeContents(el); r.collapse(false); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); }
function commitText() {
  if (!textBox) return; const { d, x, y, fs } = textBox, text = d.innerText.replace(/\n+$/, ''); d.remove(); textBox = null;
  if (text.trim()) layer().push({ type: 'text', text, x: x + 4, y: y + 2, fs, color: st.color, fade: st.fade, done: performance.now() });
}

// ---------------------------------------------------------------- blur (a pixelated, blurred still of the area, kept on top of it)
async function makeBlur(o) {
  const x = Math.min(o.x1, o.x2), y = Math.min(o.y1, o.y2), w = Math.abs(o.x2 - o.x1), h = Math.abs(o.y2 - o.y1);
  if (w < 6 || h < 6) return;
  const box = { type: 'blur', x1: x, y1: y, x2: x + w, y2: y + h, img: null, fade: false, done: performance.now() };
  // let the drag outline disappear from the screen before taking the still, so it is not baked into the blur
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  const url = await api.drawSnapshot().catch(() => null);
  if (!url) return;
  const img = new Image();
  img.onload = () => {
    const k = img.naturalWidth / W, sx = x * k, sy = y * k, sw = w * k, sh = h * k;
    const cell = Math.max(6, Math.round(Math.min(w, h) / 10)); // mosaic size: coarse enough that text cannot be read
    const small = document.createElement('canvas'); small.width = Math.max(1, Math.round(w / cell)); small.height = Math.max(1, Math.round(h / cell));
    const sc = small.getContext('2d'); sc.imageSmoothingEnabled = true; sc.drawImage(img, sx, sy, sw, sh, 0, 0, small.width, small.height);
    const out = document.createElement('canvas'); out.width = Math.round(w * dpr); out.height = Math.round(h * dpr);
    const oc = out.getContext('2d'); oc.imageSmoothingEnabled = true; oc.filter = `blur(${Math.max(4, cell * 0.6 * dpr)}px)`;
    const pad = cell * dpr; // overdraw the edges so the blur does not fade to transparent at the border
    oc.drawImage(small, -pad, -pad, out.width + 2 * pad, out.height + 2 * pad);
    box.img = out;
  };
  img.src = url;
  layer().push(box); // look the list up now: render() replaces ink with a filtered copy every frame
}

// ---------------------------------------------------------------- zoom (a still of the screen, magnified; ink drawn while zoomed is cleared on zoom out)
async function zoomIn(box) {
  const x = Math.min(box.x1, box.x2), y = Math.min(box.y1, box.y2), w = Math.abs(box.x2 - box.x1), h = Math.abs(box.y2 - box.y1);
  if (w < 20 || h < 12) return;
  const url = await api.drawSnapshot().catch(() => null); if (!url) return;
  const img = new Image(); img.onload = () => { zoom = { img, rect: { x, y, w, h }, t0: performance.now(), out: false }; }; img.src = url;
}
function zoomOut() { if (zoom && !zoom.out) { zoom.out = true; zoom.t0 = performance.now(); } }

// ---------------------------------------------------------------- commands from the panel / keys
function command(c) {
  if (c === 'undo') { const l = layer(); l.pop(); }
  else if (c === 'clear') { if (zoom) zoomInk = []; else ink = []; }
  else if (c === 'zoomOut') zoomOut();
}
api.onDrawState((s) => {
  if (textBox && s.tool !== 'text') commitText();
  Object.assign(st, s); document.body.className = st.tool; trail = [];
  if (st.tool !== 'zoom' && zoom) zoomOut();
});
api.onDrawCommand(command);
addEventListener('keydown', (e) => {
  if (textBox) return;
  const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
  if (mod && k === 'z') { command('undo'); return; }
  if (e.key === 'Escape') { if (zoom) zoomOut(); else api.drawSet({ tool: 'pointer' }); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { command('clear'); return; }
  const map = { p: 'pen', h: 'highlighter', l: 'line', a: 'arrow', r: 'rect', o: 'ellipse', t: 'text', m: 'blur', x: 'laser', s: 'spotlight', z: 'zoom', v: 'pointer' };
  if (!mod && map[k]) api.drawSet({ tool: map[k] });
  if (!mod && k === 'b') api.drawSet({ board: st.board === 'white' ? 'black' : st.board === 'black' ? '' : 'white' });
  if (!mod && k === 'f') api.drawSet({ fade: !st.fade });
});
api.getInit().then((s) => { if (s && s.state) { Object.assign(st, s.state); document.body.className = st.tool; } });
