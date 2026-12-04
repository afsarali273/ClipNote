'use strict';
/*
 * ClipNote annotation engine (shared by the image editor and the video editor).
 * All coordinates are in media pixels (screenshot / video frame pixels).
 * Object types: rect, ellipse, arrow, pen, highlight, blur, text, caption, step, image, zoom (video only)
 * Video objects additionally carry t0/t1 (seconds) for when they are visible.
 */
(function () {
  const COLORS = ['#ff3b30', '#ff9500', '#ffd60a', '#34c759', '#0a84ff', '#bf5af2', '#ffffff', '#111111'];
  const FONT_FAMILIES = [
    { id: 'segoe', label: 'Segoe UI (default)', css: '"Segoe UI", Arial, sans-serif' },
    { id: 'arial', label: 'Arial', css: 'Arial, Helvetica, sans-serif' },
    { id: 'calibri', label: 'Calibri', css: 'Calibri, "Segoe UI", sans-serif' },
    { id: 'georgia', label: 'Georgia (serif)', css: 'Georgia, "Times New Roman", serif' },
    { id: 'times', label: 'Times New Roman (serif)', css: '"Times New Roman", Times, serif' },
    { id: 'courier', label: 'Courier New (monospace)', css: '"Courier New", Consolas, monospace' },
    { id: 'verdana', label: 'Verdana', css: 'Verdana, Geneva, sans-serif' },
    { id: 'impact', label: 'Impact (bold display)', css: 'Impact, "Arial Black", sans-serif' },
    { id: 'comic', label: 'Comic Sans MS (casual)', css: '"Comic Sans MS", "Comic Sans", cursive' }
  ];
  const ANIMATIONS = [
    { id: '', label: 'None' },
    { id: 'fade', label: 'Fade' },
    { id: 'slide', label: 'Slide up' },
    { id: 'pop', label: 'Pop' },
    { id: 'typewriter', label: 'Typewriter' }
  ];
  const RECT_TYPES = new Set(['rect', 'ellipse', 'highlight', 'blur', 'image', 'zoom']);
  const FIXED_TYPES = new Set(['caption']); // drawn in output space (not affected by zoom)
  const mctx = document.createElement('canvas').getContext('2d');
  const pix = document.createElement('canvas'); const pctx = pix.getContext('2d');
  const imgCache = new Map();
  let imgListener = null;

  function getImg(src) {
    let im = imgCache.get(src);
    if (!im) { im = new Image(); im.onload = () => imgListener && imgListener(); im.src = src; imgCache.set(src, im); }
    return im;
  }
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const uid = () => Math.random().toString(36).slice(2, 10);
  const normRect = (o) => ({ x: Math.min(o.x, o.x + o.w), y: Math.min(o.y, o.y + o.h), w: Math.abs(o.w), h: Math.abs(o.h) });

  function font(o) {
    const fam = o.fontFamily || FONT_FAMILIES[0].css;
    return `${o.type === 'caption' || o.bold ? '600 ' : ''}${Math.round(o.fontSize)}px ${fam}`;
  }
  // Entrance/exit animation for text & caption objects during actual playback (not while editing/paused).
  // Returns { alpha, dy, scale, reveal } where reveal<1 means only the first fraction of the text is shown (typewriter).
  function textAnimState(o, t, playing) {
    const none = { alpha: 1, dy: 0, scale: 1, reveal: 1 };
    if (!playing || !o.anim) return none;
    const dur = Math.max(0.05, o.t1 - o.t0), e = Math.min(0.45, dur / 3);
    const ease = (x) => x * x * (3 - 2 * x);
    let inP = 1, outP = 1;
    if (t < o.t0 + e) inP = (t - o.t0) / e;
    if (t > o.t1 - e) outP = (o.t1 - t) / e;
    const inE = ease(Math.max(0, Math.min(1, inP))), outE = ease(Math.max(0, Math.min(1, outP)));
    const envelope = Math.min(inE, outE);
    switch (o.anim) {
      case 'fade': return { alpha: envelope, dy: 0, scale: 1, reveal: 1 };
      case 'slide': return { alpha: envelope, dy: (1 - inE) * 18, scale: 1, reveal: 1 };
      case 'pop': return { alpha: envelope, dy: 0, scale: Math.min(1, 0.55 + 0.45 * inE) * (outE < 1 ? Math.max(0.01, outE) : 1), reveal: 1 };
      case 'typewriter': {
        const text = String(o.text || ''); const speed = 16;
        const shown = text.length ? Math.max(1, Math.min(text.length, Math.floor((t - o.t0) * speed) + 1)) : 1;
        return { alpha: outE, dy: 0, scale: 1, reveal: text.length ? shown / text.length : 1 };
      }
      default: return none;
    }
  }
  function textMetrics(o) {
    mctx.font = font(o);
    const lines = String(o.text || ' ').split('\n');
    const lh = o.fontSize * 1.25; let w = 0;
    for (const l of lines) w = Math.max(w, mctx.measureText(l || ' ').width);
    return { lines, lh, w, h: lines.length * lh };
  }
  const pad = (o) => Math.round(o.fontSize * 0.4);

  function bbox(o) {
    switch (o.type) {
      case 'arrow': return { x: Math.min(o.x1, o.x2), y: Math.min(o.y1, o.y2), w: Math.abs(o.x2 - o.x1), h: Math.abs(o.y2 - o.y1) };
      case 'pen': {
        let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
        for (const [x, y] of o.points) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); }
        return { x: a, y: b, w: c - a, h: d - b };
      }
      case 'text': { const m = textMetrics(o), p = o.bg ? pad(o) : 0; return { x: o.x - p, y: o.y - p, w: m.w + 2 * p, h: m.h + 2 * p }; }
      case 'caption': { const m = textMetrics(o), p = pad(o); return { x: o.x - m.w / 2 - p * 1.5, y: o.y - p, w: m.w + 3 * p, h: m.h + 2 * p }; }
      case 'step': { const r = o.fontSize * 0.85; return { x: o.x - r, y: o.y - r, w: 2 * r, h: 2 * r }; }
      case 'camseg': case 'cut': case 'mute': return { x: 0, y: 0, w: 0, h: 0 }; // timeline-only objects
      default: return normRect(o);
    }
  }

  // ---------------------------------------------------------------- drawing
  function pixelate(ctx, source, r, block) {
    if (!source || r.w < 1 || r.h < 1) return;
    const sw = Math.max(1, Math.ceil(r.w / block)), sh = Math.max(1, Math.ceil(r.h / block));
    pix.width = sw; pix.height = sh;
    pctx.imageSmoothingEnabled = true;
    try { pctx.drawImage(source, r.x, r.y, r.w, r.h, 0, 0, sw, sh); } catch { return; }
    ctx.save(); ctx.imageSmoothingEnabled = false; ctx.drawImage(pix, 0, 0, sw, sh, r.x, r.y, r.w, r.h); ctx.restore();
  }

  function drawArrow(ctx, o) {
    const dx = o.x2 - o.x1, dy = o.y2 - o.y1, len = Math.hypot(dx, dy);
    if (len < 1) return;
    const head = Math.min(len * 0.6, Math.max(14, o.stroke * 4.5));
    const ang = Math.atan2(dy, dx), spread = Math.PI / 7;
    const bx = o.x2 - Math.cos(ang) * head * 0.8, by = o.y2 - Math.sin(ang) * head * 0.8;
    ctx.strokeStyle = o.color; ctx.fillStyle = o.color; ctx.lineWidth = o.stroke; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(o.x1, o.y1); ctx.lineTo(bx, by); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(o.x2, o.y2);
    ctx.lineTo(o.x2 - Math.cos(ang - spread) * head, o.y2 - Math.sin(ang - spread) * head);
    ctx.lineTo(o.x2 - Math.cos(ang + spread) * head, o.y2 - Math.sin(ang + spread) * head);
    ctx.closePath(); ctx.fill();
  }

  function drawObject(ctx, o, env) {
    ctx.save();
    switch (o.type) {
      case 'rect': { const r = normRect(o); ctx.strokeStyle = o.color; ctx.lineWidth = o.stroke; ctx.lineJoin = 'round'; ctx.beginPath(); ctx.roundRect(r.x, r.y, r.w, r.h, Math.min(6, r.w / 4, r.h / 4)); ctx.stroke(); break; }
      case 'ellipse': { const r = normRect(o); ctx.strokeStyle = o.color; ctx.lineWidth = o.stroke; ctx.beginPath(); ctx.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2); ctx.stroke(); break; }
      case 'highlight': { const r = normRect(o); ctx.globalAlpha = 0.35; ctx.fillStyle = o.color; ctx.fillRect(r.x, r.y, r.w, r.h); break; }
      case 'blur': { const r = normRect(o); pixelate(ctx, env.source, r, Math.max(6, o.strength || 14)); break; }
      case 'arrow': drawArrow(ctx, o); break;
      case 'pen': {
        const p = o.points; if (!p.length) break;
        ctx.strokeStyle = o.color; ctx.lineWidth = o.stroke; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1]);
        if (p.length < 3) { for (const q of p) ctx.lineTo(q[0], q[1]); if (p.length === 1) ctx.lineTo(p[0][0] + .1, p[0][1]); }
        else {
          for (let i = 1; i < p.length - 1; i++) { const mx = (p[i][0] + p[i + 1][0]) / 2, my = (p[i][1] + p[i + 1][1]) / 2; ctx.quadraticCurveTo(p[i][0], p[i][1], mx, my); }
          ctx.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
        }
        ctx.stroke(); break;
      }
      case 'image': { const r = normRect(o); const im = getImg(o.src); if (im.complete && im.naturalWidth) ctx.drawImage(im, r.x, r.y, r.w, r.h); break; }
      case 'text': {
        const anim = textAnimState(o, env.t, env.playing);
        if (anim.alpha <= 0.002) break;
        const m = textMetrics(o); ctx.font = font(o); ctx.textBaseline = 'top';
        const text = anim.reveal < 1 ? String(o.text || '').slice(0, Math.max(1, Math.round(String(o.text || '').length * anim.reveal))) : String(o.text || ' ');
        ctx.save(); ctx.globalAlpha = anim.alpha;
        if (anim.scale !== 1 || anim.dy) { const cx = o.x + m.w / 2, cy = o.y + m.h / 2; ctx.translate(cx, cy + anim.dy); ctx.scale(anim.scale, anim.scale); ctx.translate(-cx, -cy); }
        if (o.bg) { const p = pad(o); ctx.fillStyle = 'rgba(0,0,0,0.68)'; ctx.beginPath(); ctx.roundRect(o.x - p, o.y - p, m.w + 2 * p, m.h + 2 * p, p); ctx.fill(); }
        ctx.fillStyle = o.color;
        text.split('\n').forEach((l, i) => ctx.fillText(l, o.x, o.y + i * m.lh + o.fontSize * 0.1));
        ctx.restore(); break;
      }
      case 'caption': {
        const anim = textAnimState(o, env.t, env.playing);
        if (anim.alpha <= 0.002) break;
        const m = textMetrics(o), p = pad(o); ctx.font = font(o); ctx.textBaseline = 'top'; ctx.textAlign = 'center';
        const text = anim.reveal < 1 ? String(o.text || '').slice(0, Math.max(1, Math.round(String(o.text || '').length * anim.reveal))) : String(o.text || ' ');
        ctx.save(); ctx.globalAlpha = anim.alpha;
        if (anim.scale !== 1 || anim.dy) { const cx = o.x, cy = o.y + m.h / 2; ctx.translate(cx, cy + anim.dy); ctx.scale(anim.scale, anim.scale); ctx.translate(-cx, -cy); }
        ctx.fillStyle = 'rgba(0,0,0,0.72)'; ctx.beginPath(); ctx.roundRect(o.x - m.w / 2 - p * 1.5, o.y - p, m.w + 3 * p, m.h + 2 * p, p); ctx.fill();
        ctx.fillStyle = o.color;
        text.split('\n').forEach((l, i) => ctx.fillText(l, o.x, o.y + i * m.lh + o.fontSize * 0.1));
        ctx.restore(); break;
      }
      case 'step': {
        const r = o.fontSize * 0.85; ctx.fillStyle = o.color; ctx.beginPath(); ctx.arc(o.x, o.y, r, 0, Math.PI * 2); ctx.fill();
        ctx.lineWidth = Math.max(2, r * 0.12); ctx.strokeStyle = '#fff'; ctx.stroke();
        ctx.fillStyle = (o.color === '#ffffff' || o.color === '#ffd60a') ? '#111' : '#fff';
        ctx.font = `700 ${Math.round(o.fontSize * 0.95)}px "Segoe UI", Arial, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(o.n), o.x, o.y + o.fontSize * 0.04); break;
      }
      case 'zoom': {
        if (!env.editing) break;
        const r = normRect(o); const k = 1 / (env.viewScale || 1);
        const isActive = !env.activeZoomId || o.id === env.activeZoomId;
        ctx.setLineDash([8 * k, 6 * k]); ctx.lineWidth = 2 * k;
        ctx.strokeStyle = isActive ? '#22d3ee' : '#f59e0b';
        ctx.strokeRect(r.x, r.y, r.w, r.h); ctx.setLineDash([]);
        ctx.fillStyle = isActive ? 'rgba(34,211,238,.9)' : 'rgba(245,158,11,.95)';
        ctx.font = `600 ${Math.round(13 * k)}px "Segoe UI"`; ctx.textBaseline = 'top';
        const label = isActive ? `Zoom ${(env.W / Math.max(1, r.w)).toFixed(1)}×`
          : `Zoom ${(env.W / Math.max(1, r.w)).toFixed(1)}× — overlapped, not applied`;
        ctx.fillText(label, r.x + 6 * k, r.y + 5 * k); break;
      }
    }
    ctx.restore();
  }

  // The single zoom object that is actually in effect at time t (only one can apply at once;
  // when two zoom regions overlap in time, the earliest one in the list wins and the rest are inert).
  function activeZoomAt(objects, t) {
    return objects.find(o => o.type === 'zoom' && t >= o.t0 && t <= o.t1) || null;
  }

  // Zoom: returns the visible source rect at time t (eased in/out), or null
  function zoomRectAt(objects, t, W, H) {
    const z = activeZoomAt(objects, t);
    if (!z) return null;
    const r = normRect(z), d = z.t1 - z.t0, e = Math.min(0.6, d / 3);
    let p = 1;
    if (e > 0) { if (t < z.t0 + e) p = (t - z.t0) / e; else if (t > z.t1 - e) p = (z.t1 - t) / e; }
    p = Math.max(0, Math.min(1, p)); p = p * p * (3 - 2 * p);
    return { x: r.x * p, y: r.y * p, w: W + (r.w - W) * p, h: H + (r.h - H) * p };
  }

  function visibleAt(o, t, isVideo) { return !isVideo || (t >= o.t0 && t <= o.t1); }

  // scene: {source, W, H, objects, t, isVideo, zoom, editing, selectedId, viewScale, crop}
  function renderScene(ctx, s) {
    const { W, H } = s;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
    const z = s.zoom ? zoomRectAt(s.objects, s.t, W, H) : null;
    if (z) ctx.setTransform(W / z.w, 0, 0, H / z.h, -z.x * W / z.w, -z.y * H / z.h);
    if (s.source) { try { ctx.drawImage(s.source, 0, 0, W, H); } catch { } }
    const activeZoom = s.editing ? activeZoomAt(s.objects, s.t) : null;
    const env = { source: s.source, W, H, editing: s.editing, viewScale: s.viewScale, activeZoomId: activeZoom && activeZoom.id, t: s.t, playing: !!s.zoom };
    const vis = s.objects.filter(o => visibleAt(o, s.t, s.isVideo));
    for (const o of vis) if (!FIXED_TYPES.has(o.type) && (o.type !== 'zoom' || s.editing)) drawObject(ctx, o, env);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (const o of vis) if (FIXED_TYPES.has(o.type)) drawObject(ctx, o, env);
    if (s.editing) {
      const sel = s.objects.find(o => o.id === s.selectedId);
      if (sel && !['camseg', 'cut', 'mute'].includes(sel.type)) drawSelection(ctx, sel, s.viewScale || 1, visibleAt(sel, s.t, s.isVideo));
      if (s.crop) drawCrop(ctx, s.crop, W, H, s.viewScale || 1);
    }
  }

  function handles(o) {
    if (RECT_TYPES.has(o.type)) { const r = normRect(o); return [['nw', r.x, r.y], ['ne', r.x + r.w, r.y], ['sw', r.x, r.y + r.h], ['se', r.x + r.w, r.y + r.h]]; }
    if (o.type === 'arrow') return [['p1', o.x1, o.y1], ['p2', o.x2, o.y2]];
    if (o.type === 'text' || o.type === 'caption' || o.type === 'step') { const b = bbox(o); return [['font', b.x + b.w, b.y + b.h]]; }
    return [];
  }

  function drawSelection(ctx, o, vs, visible) {
    const k = 1 / vs, b = bbox(o);
    ctx.save();
    ctx.setLineDash([5 * k, 4 * k]); ctx.lineWidth = 1.5 * k; ctx.strokeStyle = visible ? '#3b82f6' : 'rgba(59,130,246,.45)';
    if (o.type !== 'arrow') ctx.strokeRect(b.x - 3 * k, b.y - 3 * k, b.w + 6 * k, b.h + 6 * k);
    ctx.setLineDash([]);
    for (const [, x, y] of handles(o)) {
      ctx.fillStyle = '#fff'; ctx.strokeStyle = '#3b82f6'; ctx.lineWidth = 1.5 * k;
      ctx.beginPath(); ctx.rect(x - 5 * k, y - 5 * k, 10 * k, 10 * k); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  function drawCrop(ctx, c, W, H, vs) {
    const r = normRect(c), k = 1 / vs;
    ctx.save(); ctx.fillStyle = 'rgba(0,0,0,.55)';
    ctx.fillRect(0, 0, W, r.y); ctx.fillRect(0, r.y + r.h, W, H - r.y - r.h); ctx.fillRect(0, r.y, r.x, r.h); ctx.fillRect(r.x + r.w, r.y, W - r.x - r.w, r.h);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5 * k; ctx.setLineDash([6 * k, 4 * k]); ctx.strokeRect(r.x, r.y, r.w, r.h); ctx.restore();
  }

  function distToSeg(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
    let t = l2 ? ((px - x1) * dx + (py - y1) * dy) / l2 : 0; t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
  }
  function hit(o, x, y, tol) {
    if (o.type === 'camseg' || o.type === 'cut' || o.type === 'mute') return false; // selected from the timeline, not the canvas
    if (o.type === 'arrow') return distToSeg(x, y, o.x1, o.y1, o.x2, o.y2) <= tol + o.stroke;
    if (o.type === 'pen') { const p = o.points; for (let i = 0; i < p.length - 1; i++) if (distToSeg(x, y, p[i][0], p[i][1], p[i + 1][0], p[i + 1][1]) <= tol + o.stroke) return true; return p.length === 1 && Math.hypot(x - p[0][0], y - p[0][1]) <= tol + o.stroke; }
    if (o.type === 'rect' || o.type === 'ellipse' || o.type === 'zoom') {
      const r = normRect(o), t = tol + (o.stroke || 2);
      const inOuter = x >= r.x - t && x <= r.x + r.w + t && y >= r.y - t && y <= r.y + r.h + t;
      const inInner = x > r.x + t && x < r.x + r.w - t && y > r.y + t && y < r.y + r.h - t;
      return inOuter && !inInner; // outline-only so you can click things inside
    }
    const b = bbox(o);
    return x >= b.x - tol && x <= b.x + b.w + tol && y >= b.y - tol && y <= b.y + b.h + tol;
  }

  // ---------------------------------------------------------------- interactive controller
  class Annotator {
    constructor(canvas, opts) {
      this.c = canvas; this.o = opts; this.W = opts.W; this.H = opts.H; this.isVideo = !!opts.isVideo;
      this.objects = []; this.selId = null; this.tool = 'select';
      this.style = { color: COLORS[0], stroke: Math.max(3, Math.round(Math.min(this.W, this.H) / 220)), fontSize: Math.max(16, Math.round(this.H * 0.032)), fontFamily: FONT_FAMILIES[0].css };
      this.history = []; this.future = []; this.drag = null; this.crop = null; this._lastEditKey = null; this._lastEditAt = 0;
      imgListener = () => this.changed(false);
      canvas.addEventListener('pointerdown', e => this.down(e));
      canvas.addEventListener('pointermove', e => this.move(e));
      canvas.addEventListener('pointerup', e => this.up(e));
      canvas.addEventListener('dblclick', e => this.dbl(e));
    }
    // ---- helpers
    now() { return this.isVideo ? this.o.getTime() : 0; }
    dur() { return this.isVideo ? this.o.getDuration() : 0; }
    viewScale() { const r = this.c.getBoundingClientRect(); return r.width / this.W || 1; }
    pt(e) { const r = this.c.getBoundingClientRect(); return { x: (e.clientX - r.left) * this.W / r.width, y: (e.clientY - r.top) * this.H / r.height }; }
    selected() { return this.objects.find(o => o.id === this.selId) || null; }
    snapshot() { return JSON.stringify(this.objects); }
    pushHistory(snap) { this.history.push(snap ?? this.snapshot()); if (this.history.length > 150) this.history.shift(); this.future = []; }
    changed(structural = true) { this.o.onChange && this.o.onChange(structural); }
    select(o) { this.selId = o ? o.id : null; this.o.onSelect && this.o.onSelect(this.selected()); this.changed(false); }
    setTool(t) { this.tool = t; this.crop = null; this.c.style.cursor = t === 'select' ? 'default' : 'crosshair'; this.o.onTool && this.o.onTool(t); this.changed(false); }
    timeDefaults(len = 3) { if (!this.isVideo) return {}; const r = this.o.takeSectionRange ? this.o.takeSectionRange(this.tool) : null; if (r) return { t0: r[0], t1: r[1] }; const t0 = this.now(); return { t0, t1: Math.min(this.dur() || t0 + len, t0 + len) }; }
    visible(o) { return visibleAt(o, this.now(), this.isVideo); }

    add(obj, select = true) { this.pushHistory(); this.objects.push(obj); if (select) this.select(obj); this.changed(); return obj; }
    nextStep() { return this.objects.filter(o => o.type === 'step').reduce((m, o) => Math.max(m, o.n || 0), 0) + 1; }

    addImage(src, w, h) {
      const maxW = this.W * 0.4, maxH = this.H * 0.4, s = Math.min(1, maxW / w, maxH / h);
      const iw = w * s, ih = h * s;
      this.setTool('select');
      return this.add({ id: uid(), type: 'image', src, x: (this.W - iw) / 2, y: (this.H - ih) / 2, w: iw, h: ih, ...this.timeDefaults(4) });
    }
    addCaption(text) {
      const fs = Math.max(18, Math.round(this.H * 0.042));
      this.setTool('select');
      return this.add({ id: uid(), type: 'caption', text: text || 'Caption text', color: '#ffffff', fontSize: fs, fontFamily: this.style.fontFamily, anim: '', x: this.W / 2, y: this.H * 0.86 - fs, ...this.timeDefaults(3) });
    }

    // Only one zoom region (and one camera segment) may be in effect at any instant. Whenever `obj` is
    // created or its time range changes, trim or remove any other object of the same type whose time range
    // now overlaps it, so the timeline never has two of them silently fighting over the same moment.
    enforceZoomNoOverlap(obj) {
      if (!obj || (obj.type !== 'zoom' && obj.type !== 'camseg')) return;
      const minLen = 0.15;
      this.objects = this.objects.filter(o => {
        if (o === obj || o.type !== obj.type) return true;
        if (o.t1 <= obj.t0 || o.t0 >= obj.t1) return true; // no overlap
        if (o.t0 >= obj.t0 && o.t1 <= obj.t1) return false; // fully covered by the new one -> drop
        if (o.t0 < obj.t0 && o.t1 > obj.t1) { o.t1 = obj.t0; return (o.t1 - o.t0) >= minLen; } // new one sits inside -> keep only the earlier part
        if (o.t0 < obj.t0) { o.t1 = obj.t0; return (o.t1 - o.t0) >= minLen; }
        o.t0 = obj.t1; return (o.t1 - o.t0) >= minLen;
      });
    }

    // ---- pointer
    down(e) {
      if (e.button !== 0) return;
      const p = this.pt(e), tol = 6 / this.viewScale();
      this.c.setPointerCapture(e.pointerId);
      const before = this.snapshot();
      if (this.tool === 'crop') { this.drag = { mode: 'crop', start: p }; this.crop = { x: p.x, y: p.y, w: 0, h: 0 }; return; }

      // grabbing a handle of the selected object works with any tool
      const sel = this.selected();
      if (sel && this.visible(sel)) {
        const h = handles(sel).find(([, x, y]) => Math.abs(x - p.x) <= tol + 2 && Math.abs(y - p.y) <= tol + 2);
        if (h) { this.drag = { mode: 'resize', h: h[0], orig: clone(sel), start: p, before }; return; }
      }
      if (this.tool === 'select') {
        const target = [...this.objects].reverse().find(o => this.visible(o) && hit(o, p.x, p.y, tol));
        this.select(target || null);
        if (target) this.drag = { mode: 'move', orig: clone(target), start: p, before };
        return;
      }
      const st = this.style, base = { id: uid(), color: st.color, ...this.timeDefaults(3) };
      let obj = null;
      switch (this.tool) {
        case 'text':
          obj = { ...base, type: 'text', text: 'Text', fontSize: st.fontSize, fontFamily: st.fontFamily, anim: '', bg: false, x: p.x, y: p.y - st.fontSize / 2 };
          this.add(obj); this.setTool('select'); this.o.onSelect && this.o.onSelect(obj, { focusText: true }); return;
        case 'caption': { const c = this.addCaption(); this.o.onSelect && this.o.onSelect(c, { focusText: true }); return; }
        case 'step':
          obj = { ...base, type: 'step', n: this.nextStep(), fontSize: Math.round(st.fontSize * 1.1), x: p.x, y: p.y };
          this.add(obj); return;
        case 'arrow': obj = { ...base, type: 'arrow', stroke: st.stroke, x1: p.x, y1: p.y, x2: p.x, y2: p.y }; break;
        case 'pen': obj = { ...base, type: 'pen', stroke: st.stroke, points: [[p.x, p.y]] }; break;
        case 'rect': case 'ellipse': obj = { ...base, type: this.tool, stroke: st.stroke, x: p.x, y: p.y, w: 0, h: 0 }; break;
        case 'highlight': obj = { ...base, type: 'highlight', color: st.color === '#ff3b30' ? '#ffd60a' : st.color, x: p.x, y: p.y, w: 0, h: 0 }; break;
        case 'blur': obj = { ...base, type: 'blur', strength: Math.max(10, Math.round(this.W / 120)), x: p.x, y: p.y, w: 0, h: 0 }; break;
        case 'zoom': obj = { ...base, type: 'zoom', color: '#22d3ee', ...this.timeDefaults(4), x: p.x, y: p.y, w: 0, h: 0 }; break;
      }
      if (!obj) return;
      this.objects.push(obj); this.selId = obj.id;
      this.drag = { mode: 'create', obj, start: p, before };
      this.changed(false);
    }

    move(e) {
      const p = this.pt(e), d = this.drag;
      if (!d) { this.hover(p); return; }
      if (d.mode === 'crop') { this.crop.w = p.x - d.start.x; this.crop.h = p.y - d.start.y; this.changed(false); return; }
      const o = d.mode === 'create' ? d.obj : this.selected(); if (!o) return;
      if (d.mode === 'create') {
        if (o.type === 'arrow') { let x = p.x, y = p.y; if (e.shiftKey) ({ x, y } = snap45(o.x1, o.y1, x, y)); o.x2 = x; o.y2 = y; }
        else if (o.type === 'pen') { const l = o.points[o.points.length - 1]; if (Math.hypot(l[0] - p.x, l[1] - p.y) > 1.5) o.points.push([p.x, p.y]); }
        else {
          let w = p.x - d.start.x, h = p.y - d.start.y;
          if (o.type === 'zoom') h = Math.sign(h || 1) * Math.abs(w) * this.H / this.W;
          else if (e.shiftKey) { const m = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * m; h = Math.sign(h || 1) * m; }
          o.w = w; o.h = h;
        }
      } else if (d.mode === 'move') {
        const dx = p.x - d.start.x, dy = p.y - d.start.y, g = d.orig;
        if (o.type === 'arrow') { o.x1 = g.x1 + dx; o.y1 = g.y1 + dy; o.x2 = g.x2 + dx; o.y2 = g.y2 + dy; }
        else if (o.type === 'pen') o.points = g.points.map(([x, y]) => [x + dx, y + dy]);
        else { o.x = g.x + dx; o.y = g.y + dy; }
      } else if (d.mode === 'resize') {
        const g = d.orig;
        if (o.type === 'arrow') { if (d.h === 'p1') { o.x1 = p.x; o.y1 = p.y; } else { o.x2 = p.x; o.y2 = p.y; } }
        else if (d.h === 'font') {
          const b0 = bbox(g), grow = Math.max((p.x - b0.x) / Math.max(1, b0.w), (p.y - b0.y) / Math.max(1, b0.h));
          o.fontSize = Math.max(8, Math.min(400, g.fontSize * grow));
        } else {
          const r = normRect(g);
          const fx = d.h.includes('w') ? r.x + r.w : r.x, fy = d.h.includes('n') ? r.y + r.h : r.y; // fixed corner
          let w = p.x - fx, h = p.y - fy;
          const ratio = o.type === 'image' ? r.w / Math.max(1, r.h) : o.type === 'zoom' ? this.W / this.H : (e.shiftKey ? 1 : 0);
          if (ratio) { const m = Math.max(Math.abs(w), Math.abs(h) * ratio); w = Math.sign(w || 1) * m; h = Math.sign(h || 1) * m / ratio; }
          Object.assign(o, normRect({ x: fx, y: fy, w, h }));
        }
      }
      this.changed(false);
    }

    up(e) {
      const d = this.drag; this.drag = null; if (!d) return;
      try { this.c.releasePointerCapture(e.pointerId); } catch { }
      if (d.mode === 'crop') {
        const r = normRect(this.crop); this.crop = null;
        if (r.w > 4 && r.h > 4) this.o.onCrop && this.o.onCrop(clampRect(r, this.W, this.H));
        this.setTool('select'); return;
      }
      if (d.mode === 'create') {
        const o = d.obj; let tiny = false;
        if (o.type === 'arrow') tiny = Math.hypot(o.x2 - o.x1, o.y2 - o.y1) < 4;
        else if (o.type === 'pen') tiny = false;
        else { Object.assign(o, normRect(o)); tiny = o.w < 4 || o.h < 4; }
        if (tiny) { this.objects = this.objects.filter(x => x !== o); this.selId = null; this.changed(false); this.o.onSelect && this.o.onSelect(null); return; }
        if (o.type === 'zoom') { Object.assign(o, clampRect(o, this.W, this.H)); this.enforceZoomNoOverlap(o); }
        this.pushHistory(d.before); this.select(o); this.changed(); return;
      }
      if (d.before !== this.snapshot()) { this.pushHistory(d.before); this.changed(); this.o.onSelect && this.o.onSelect(this.selected()); }
    }

    dbl(e) {
      const p = this.pt(e), tol = 6 / this.viewScale();
      const t = [...this.objects].reverse().find(o => this.visible(o) && (o.type === 'text' || o.type === 'caption') && hit(o, p.x, p.y, tol));
      if (t) { this.select(t); this.o.onSelect && this.o.onSelect(t, { focusText: true }); }
    }

    hover(p) {
      if (this.tool !== 'select') { this.c.style.cursor = 'crosshair'; return; }
      const tol = 6 / this.viewScale(), sel = this.selected();
      if (sel && this.visible(sel)) {
        const h = handles(sel).find(([, x, y]) => Math.abs(x - p.x) <= tol + 2 && Math.abs(y - p.y) <= tol + 2);
        if (h) { this.c.style.cursor = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', font: 'nwse-resize' }[h[0]] || 'pointer'; return; }
      }
      const over = this.objects.some(o => this.visible(o) && hit(o, p.x, p.y, tol));
      this.c.style.cursor = over ? 'move' : 'default';
    }

    // ---- edits from the properties panel
    update(patch, key = 'prop') {
      const o = this.selected(); if (!o) return;
      const now = performance.now();
      if (this._lastEditKey !== key + o.id || now - this._lastEditAt > 1200) this.pushHistory();
      this._lastEditKey = key + o.id; this._lastEditAt = now;
      Object.assign(o, patch);
      if ((o.type === 'zoom' || o.type === 'camseg') && ('t0' in patch || 't1' in patch)) this.enforceZoomNoOverlap(o);
      this.changed();
    }
    setStyle(patch) {
      Object.assign(this.style, patch);
      const o = this.selected();
      if (o) {
        const p = {};
        if ('color' in patch) p.color = patch.color;
        if ('stroke' in patch && 'stroke' in o) p.stroke = patch.stroke;
        if ('fontSize' in patch && 'fontSize' in o) p.fontSize = patch.fontSize;
        if ('fontFamily' in patch && 'fontFamily' in o) p.fontFamily = patch.fontFamily;
        if (Object.keys(p).length) this.update(p, 'style' + Object.keys(p).join());
      }
    }
    deleteSelected() { const o = this.selected(); if (!o) return; this.pushHistory(); this.objects = this.objects.filter(x => x !== o); this.select(null); this.changed(); }
    duplicateSelected() {
      const o = this.selected(); if (!o) return; const n = clone(o); n.id = uid(); const d = 20;
      if (n.type === 'arrow') { n.x1 += d; n.y1 += d; n.x2 += d; n.y2 += d; } else if (n.type === 'pen') n.points = n.points.map(([x, y]) => [x + d, y + d]); else { n.x += d; n.y += d; }
      if (n.type === 'step') n.n = this.nextStep();
      this.add(n);
    }
    nudge(dx, dy) {
      const o = this.selected(); if (!o) return; this.update({}, 'nudge');
      if (o.type === 'arrow') { o.x1 += dx; o.y1 += dy; o.x2 += dx; o.y2 += dy; } else if (o.type === 'pen') o.points = o.points.map(([x, y]) => [x + dx, y + dy]); else { o.x += dx; o.y += dy; }
      this.changed();
    }
    order(dir) {
      const o = this.selected(); if (!o) return; this.pushHistory();
      this.objects = this.objects.filter(x => x !== o); if (dir > 0) this.objects.push(o); else this.objects.unshift(o); this.changed();
    }
    undo() { if (!this.history.length) return; this.future.push(this.snapshot()); this.objects = JSON.parse(this.history.pop()); if (!this.selected()) this.selId = null; this.o.onSelect && this.o.onSelect(this.selected()); this.changed(); }
    redo() { if (!this.future.length) return; this.history.push(this.snapshot()); this.objects = JSON.parse(this.future.pop()); if (!this.selected()) this.selId = null; this.o.onSelect && this.o.onSelect(this.selected()); this.changed(); }
    load(objs) { this.objects = Array.isArray(objs) ? objs : []; this.history = []; this.future = []; this.selId = null; this.changed(false); }
    resize(W, H) { this.W = W; this.H = H; }

    // shared keyboard shortcuts; returns true if handled
    key(e) {
      const tag = (document.activeElement && document.activeElement.tagName) || '';
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return false;
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && e.key.toLowerCase() === 'z' && !e.shiftKey) { this.undo(); return true; }
      if (ctrl && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { this.redo(); return true; }
      if (ctrl && e.key.toLowerCase() === 'd') { this.duplicateSelected(); return true; }
      if (e.key === 'Delete' || e.key === 'Backspace') { this.deleteSelected(); return true; }
      if (e.key === 'Escape') { if (this.tool !== 'select') this.setTool('select'); else this.select(null); return true; }
      const step = e.shiftKey ? 10 : 1;
      if (this.selected() && e.key.startsWith('Arrow')) {
        this.nudge(e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0); return true;
      }
      return false;
    }
  }

  function snap45(x1, y1, x, y) {
    const a = Math.atan2(y - y1, x - x1), l = Math.hypot(x - x1, y - y1), s = Math.round(a / (Math.PI / 4)) * Math.PI / 4;
    return { x: x1 + Math.cos(s) * l, y: y1 + Math.sin(s) * l };
  }
  function clampRect(r, W, H) {
    let { x, y, w, h } = normRect(r);
    w = Math.min(w, W); h = Math.min(h, H); x = Math.max(0, Math.min(x, W - w)); y = Math.max(0, Math.min(y, H - h));
    return { x, y, w, h };
  }

  window.Annot = { Annotator, renderScene, COLORS, FONT_FAMILIES, ANIMATIONS, bbox, zoomRectAt, activeZoomAt, getImg, uid, clone };
})();
