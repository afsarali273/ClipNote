'use strict';
const c = document.getElementById('c');
const ctx = c.getContext('2d');
const img = new Image();
let sel = null, dragging = false, start = null, mouse = { x: -1, y: -1 };

function fit() { c.width = window.innerWidth * devicePixelRatio; c.height = window.innerHeight * devicePixelRatio; draw(); }
function norm(a, b) { return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) }; }

function draw() {
  if (!img.complete || !img.naturalWidth) return;
  const k = devicePixelRatio;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  const W = window.innerWidth, H = window.innerHeight;
  if (sel && sel.w > 0 && sel.h > 0) {
    ctx.fillRect(0, 0, W, sel.y); ctx.fillRect(0, sel.y + sel.h, W, H - sel.y - sel.h);
    ctx.fillRect(0, sel.y, sel.x, sel.h); ctx.fillRect(sel.x + sel.w, sel.y, W - sel.x - sel.w, sel.h);
    ctx.strokeStyle = '#3b82f6'; ctx.lineWidth = 2; ctx.strokeRect(sel.x + .5, sel.y + .5, sel.w, sel.h);
    const sx = img.naturalWidth / W;
    const label = `${Math.round(sel.w * sx)} × ${Math.round(sel.h * sx)}`;
    ctx.font = '12px Segoe UI'; const tw = ctx.measureText(label).width + 12;
    const ly = sel.y > 26 ? sel.y - 24 : sel.y + 4;
    ctx.fillStyle = 'rgba(20,20,24,.9)'; ctx.fillRect(sel.x, ly, tw, 20);
    ctx.fillStyle = '#fff'; ctx.fillText(label, sel.x + 6, ly + 14);
  } else {
    ctx.fillRect(0, 0, W, H);
    if (mouse.x >= 0) { // crosshair
      ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.lineWidth = 1; ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(mouse.x + .5, 0); ctx.lineTo(mouse.x + .5, H); ctx.moveTo(0, mouse.y + .5); ctx.lineTo(W, mouse.y + .5); ctx.stroke();
      ctx.setLineDash([]);
    }
  }
}

function finish(region) {
  const W = window.innerWidth, sx = img.naturalWidth / W, sy = img.naturalHeight / window.innerHeight;
  const r = region || { x: 0, y: 0, w: W, h: window.innerHeight };
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(r.w * sx)); out.height = Math.max(1, Math.round(r.h * sy));
  out.getContext('2d').drawImage(img, Math.round(r.x * sx), Math.round(r.y * sy), out.width, out.height, 0, 0, out.width, out.height);
  api.snipDone(out.toDataURL('image/png'));
}

c.addEventListener('pointerdown', (e) => { dragging = true; start = { x: e.clientX, y: e.clientY }; sel = null; c.setPointerCapture(e.pointerId); document.getElementById('hint').style.display = 'none'; });
c.addEventListener('pointermove', (e) => { mouse = { x: e.clientX, y: e.clientY }; if (dragging) sel = norm(start, mouse); draw(); });
c.addEventListener('pointerup', (e) => {
  if (!dragging) return; dragging = false;
  const r = norm(start, { x: e.clientX, y: e.clientY });
  if (r.w < 5 || r.h < 5) finish(null); else finish(r);
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') api.snipDone(null); if (e.key === 'Enter') finish(sel && sel.w > 4 ? sel : null); });
window.addEventListener('resize', fit);

(async () => {
  const init = await api.getInit();
  img.onload = fit; img.src = init.dataUrl;
})();
