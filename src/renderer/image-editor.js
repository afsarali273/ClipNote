'use strict';
hydrateIcons();
const $ = (id) => document.getElementById(id);
const cv = $('cv'), ctx = cv.getContext('2d');
let base = document.createElement('canvas'); // the screenshot pixels (blur source)
let ann, props, rail, view = 1, fitMode = true, name = 'Screenshot.png', savedPath = null;
const cropStack = [];

function render() {
  Annot.renderScene(ctx, { source: base, W: base.width, H: base.height, objects: ann.objects, t: 0, isVideo: false, editing: true, selectedId: ann.selId, viewScale: view, crop: ann.crop });
}
let raf = 0; function schedule() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(); }); }

function applyView() {
  const st = $('stage');
  if (fitMode) {
    const pad = 40; view = Math.min(1, (st.clientWidth - pad) / base.width, (st.clientHeight - pad) / base.height);
  }
  view = Math.max(0.05, Math.min(8, view));
  cv.style.width = Math.round(base.width * view) + 'px'; cv.style.height = Math.round(base.height * view) + 'px';
  $('zLbl').textContent = Math.round(view * 100) + '%';
  schedule();
}
function zoomBy(f) { fitMode = false; view *= f; applyView(); }

function exportCanvas() {
  const out = document.createElement('canvas'); out.width = base.width; out.height = base.height;
  Annot.renderScene(out.getContext('2d'), { source: base, W: base.width, H: base.height, objects: ann.objects, t: 0, isVideo: false, editing: false });
  return out;
}
async function copy() {
  try { await api.copyImage(await UI.canvasToBuffer(exportCanvas())); UI.toast('Copied to clipboard – paste into Jira, Teams, Slack, email…'); }
  catch (e) { UI.toast('Could not copy to clipboard: ' + e.message, 4000); }
}
async function save(saveAs) {
  const f = await api.saveImage({ buf: await UI.canvasToBuffer(exportCanvas()), name, saveAs });
  if (f) { savedPath = f; UI.toast('Saved: ' + f, 3500); }
}

async function insertImage(src) {
  if (!src) return;
  const im = await UI.loadImage(src); ann.addImage(src, im.naturalWidth, im.naturalHeight);
}

function doCrop(r) {
  const prev = { base, objects: JSON.stringify(ann.objects) };
  const nb = document.createElement('canvas'); nb.width = Math.round(r.w); nb.height = Math.round(r.h);
  nb.getContext('2d').drawImage(base, Math.round(r.x), Math.round(r.y), nb.width, nb.height, 0, 0, nb.width, nb.height);
  const dx = -Math.round(r.x), dy = -Math.round(r.y);
  const moved = ann.objects.map(o => {
    const n = Annot.clone(o);
    if (n.type === 'arrow') { n.x1 += dx; n.x2 += dx; n.y1 += dy; n.y2 += dy; }
    else if (n.type === 'pen') n.points = n.points.map(([x, y]) => [x + dx, y + dy]);
    else { n.x += dx; n.y += dy; }
    return n;
  });
  cropStack.push(prev);
  setBase(nb); ann.load(moved);
  $('undoCrop').classList.remove('hidden');
}
function undoCrop() {
  const p = cropStack.pop(); if (!p) return;
  setBase(p.base); ann.load(JSON.parse(p.objects));
  $('undoCrop').classList.toggle('hidden', !cropStack.length);
}
function setBase(c) {
  base = c; cv.width = c.width; cv.height = c.height; ann.resize(c.width, c.height); fitMode = true; applyView();
}

function pickTool(t) {
  if (t === 'image') { api.pickImage().then(insertImage); return; }
  ann.setTool(t);
}

(async () => {
  const init = await api.getInit();
  if (init.qaActive) $('addQa').classList.remove('hidden');
  name = init.name || name; $('title').textContent = name; document.title = 'ClipNote – ' + name;
  const im = await UI.loadImage(init.dataUrl);
  base.width = im.naturalWidth; base.height = im.naturalHeight; base.getContext('2d').drawImage(im, 0, 0);
  cv.width = base.width; cv.height = base.height;

  ann = new Annot.Annotator(cv, {
    W: base.width, H: base.height, isVideo: false,
    onChange: () => { schedule(); props && props.refresh(); },
    onSelect: (o, f) => props && props.refresh(f),
    onTool: (t) => { rail && rail.setActive(t); props && props.refresh(); },
    onCrop: doCrop
  });
  rail = UI.buildToolRail($('rail'), ['select', '|', 'arrow', 'rect', 'ellipse', 'pen', 'highlight', 'blur', '|', 'text', 'step', 'image', '|', 'crop'], pickTool);
  rail.setActive('select');
  props = UI.buildProps($('props'), ann, { isVideo: false, hint: 'Pick a tool on the left and draw on the screenshot.<br><br><b>Tips</b><br>• Shift = straight / square<br>• Double-click text to edit<br>• Blur hides passwords, emails, tokens<br>• Ctrl+C copies the result' });
  applyView();
})();

$('undo').onclick = () => ann.undo();
$('redo').onclick = () => ann.redo();
$('undoCrop').onclick = undoCrop;
$('zIn').onclick = () => zoomBy(1.25);
$('zOut').onclick = () => zoomBy(0.8);
$('zFit').onclick = () => { fitMode = true; applyView(); };
$('copy').onclick = copy;
$('addQa').onclick = async () => { api.addToQa(exportCanvas().toDataURL('image/png')); };
$('save').onclick = () => save(false);
$('saveAs').onclick = () => save(true);
$('paste').onclick = async () => {
  try { const d = await api.clipboardImage(); if (d) insertImage(d); else UI.toast('No image on the clipboard'); }
  catch (e) { UI.toast('Could not read the clipboard: ' + e.message, 4000); }
};
window.addEventListener('resize', () => fitMode && applyView());
$('stage').addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.1 : 0.9); } }, { passive: false });

document.addEventListener('keydown', (e) => {
  if (!ann) return;
  const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  const ae = document.activeElement;
  // Only real text fields count as typing. Sliders, colour pickers, checkboxes and dropdowns keep focus after you tweak a
  // style, and must not swallow Ctrl+C / Ctrl+V (that left the clipboard holding the previous image).
  const typing = !!ae && (ae.tagName === 'TEXTAREA' || ae.isContentEditable || (ae.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'color', 'button'].includes(ae.type)));
  if (ctrl && k === 's') { e.preventDefault(); save(e.shiftKey); return; }
  if (typing) return;
  if (ctrl && e.key === 'Enter' && !$('addQa').classList.contains('hidden')) { e.preventDefault(); $('addQa').click(); return; }
  if (ctrl && k === 'c') { e.preventDefault(); copy(); return; }
  if (ctrl && k === 'v') { e.preventDefault(); $('paste').click(); return; }
  if (ctrl && (k === '=' || k === '+')) { e.preventDefault(); zoomBy(1.25); return; }
  if (ctrl && k === '-') { e.preventDefault(); zoomBy(0.8); return; }
  if (ctrl && k === '0') { e.preventDefault(); fitMode = true; applyView(); return; }
  if (ann.key(e)) { e.preventDefault(); return; }
  if (!ctrl && !e.altKey) { const t = rail.keyFor(k); if (t) { e.preventDefault(); pickTool(t); } }
});
