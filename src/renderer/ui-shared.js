'use strict';
// Shared UI pieces for the editors: tool rail + properties panel + toast
(function () {
  const TOOL_DEFS = {
    select: ['select', 'Select / move (V)', 'v'],
    arrow: ['arrow', 'Arrow (A)', 'a'],
    rect: ['rect', 'Rectangle (R)', 'r'],
    ellipse: ['ellipse', 'Ellipse (E)', 'e'],
    pen: ['pen', 'Freehand draw (P)', 'p'],
    highlight: ['highlight', 'Highlighter (H)', 'h'],
    blur: ['blur', 'Blur / redact sensitive data (B)', 'b'],
    text: ['text', 'Text (T)', 't'],
    caption: ['caption', 'Caption / subtitle (C)', 'c'],
    step: ['step', 'Numbered step marker (N)', 'n'],
    image: ['image', 'Insert image (I)', 'i'],
    zoom: ['zoomIn', 'Zoom-in region (Z)', 'z'],
    crop: ['crop', 'Crop (X)', 'x']
  };

  function buildToolRail(el, tools, onPick) {
    el.innerHTML = '';
    const btns = {};
    tools.forEach(t => {
      if (t === '|') { const s = document.createElement('div'); s.className = 'rail-sep'; el.appendChild(s); return; }
      const [ic, title] = TOOL_DEFS[t];
      const b = document.createElement('button'); b.className = 'icon tool'; b.title = title; b.innerHTML = icon(ic);
      b.onclick = () => onPick(t); el.appendChild(b); btns[t] = b;
    });
    return {
      setActive(t) { Object.entries(btns).forEach(([k, b]) => b.classList.toggle('active', k === t)); },
      keyFor(key) { return tools.find(t => t !== '|' && TOOL_DEFS[t][2] === key.toLowerCase()); }
    };
  }

  const NAMES = { rect: 'Rectangle', ellipse: 'Ellipse', arrow: 'Arrow', pen: 'Drawing', highlight: 'Highlight', blur: 'Blur', text: 'Text', caption: 'Caption', step: 'Step', image: 'Image', zoom: 'Zoom', camseg: 'Camera', cut: 'Cut out', mute: 'Muted audio' };
  const CAM_MODES = { hidden: 'Hide camera', face: 'Face only (full screen)', bubble: 'Bubble', side: 'Side by side' };
  const fmt = (t) => { t = Math.max(0, t || 0); const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s.toFixed(1).padStart(4, '0')}`; };

  // Properties panel bound to an Annotator
  function buildProps(el, ann, opts = {}) {
    el.innerHTML = `
      <div class="sec hidden" id="pp-cam-sec"><div class="h">Camera during this part</div><select id="pp-cammode" style="width:100%"></select>
        <div class="muted" style="margin-top:6px;font-size:11px">Drag the bar in the timeline, or set the times below. Outside these bars the camera uses the layout from the Camera panel.</div></div>
      <div class="sec hidden" id="pp-seg-sec"><div class="muted" id="pp-seg-note" style="font-size:12px"></div></div>
      <div class="sec" id="pp-color-sec"><div class="h">Colour</div><div class="swatches" id="pp-sw"></div>
        <div class="row" style="margin-top:8px"><input type="color" id="pp-color" title="Custom colour"><span class="muted">custom</span></div></div>
      <div class="sec" id="pp-stroke-sec"><div class="h">Line width <span id="pp-stroke-v" class="muted"></span></div><input type="range" id="pp-stroke" min="1" max="30"></div>
      <div class="sec" id="pp-font-sec"><div class="h">Text size <span id="pp-font-v" class="muted"></span></div><input type="range" id="pp-font" min="10" max="160">
        <div class="h" id="pp-fontfam-label" style="margin-top:10px">Font</div>
        <select id="pp-fontfam" style="width:100%"></select></div>
      <div class="sec hidden" id="pp-text-sec"><div class="h">Text</div><textarea id="pp-text" rows="3"></textarea>
        <label class="row" id="pp-bg-row" style="margin-top:6px"><input type="checkbox" id="pp-bg"> Dark background</label>
        <label class="row" style="margin-top:4px"><input type="checkbox" id="pp-bold"> Bold</label>
        <div class="h" id="pp-anim-label" style="margin-top:10px">Animation</div>
        <select id="pp-anim" style="width:100%"></select></div>
      <div class="sec hidden" id="pp-step-sec"><div class="h">Step number</div><input type="number" id="pp-step" min="0" max="999"></div>
      <div class="sec hidden" id="pp-blur-sec"><div class="h">Blur strength</div><input type="range" id="pp-blur" min="4" max="60"></div>
      <div class="sec hidden" id="pp-time-sec"><div class="h">Visible from → to</div>
        <div class="row"><input type="number" step="0.1" min="0" id="pp-t0"><button id="pp-t0-now" title="Set to playhead">⟵ now</button></div>
        <div class="row" style="margin-top:6px"><input type="number" step="0.1" min="0" id="pp-t1"><button id="pp-t1-now" title="Set to playhead">⟵ now</button></div>
        <div class="muted" style="margin-top:4px;font-size:11px">Seconds. Drag bars in the timeline too.</div></div>
      <div class="sec hidden" id="pp-actions"><div class="h" id="pp-kind">Selected</div>
        <div class="row" style="flex-wrap:wrap">
          <button id="pp-dup" title="Duplicate (Ctrl+D)">Duplicate</button>
          <button id="pp-front" title="Bring to front">Front</button>
          <button id="pp-back" title="Send to back">Back</button>
          <button id="pp-del" class="danger" title="Delete (Del)">Delete</button>
        </div></div>
      <div class="sec muted" id="pp-hint" style="font-size:12px"></div>`;
    const $ = (id) => el.querySelector('#' + id);
    const sw = $('pp-sw');
    Annot.COLORS.forEach(c => {
      const s = document.createElement('div'); s.className = 'swatch'; s.style.background = c; s.dataset.c = c;
      s.onclick = () => { ann.setStyle({ color: c }); refresh(); }; sw.appendChild(s);
    });
    $('pp-color').oninput = (e) => { ann.setStyle({ color: e.target.value }); refresh(); };
    $('pp-stroke').oninput = (e) => { ann.setStyle({ stroke: +e.target.value }); refresh(); };
    $('pp-font').oninput = (e) => { ann.setStyle({ fontSize: +e.target.value }); refresh(); };
    const famSel = $('pp-fontfam');
    Annot.FONT_FAMILIES.forEach(f => { const o = document.createElement('option'); o.value = f.css; o.textContent = f.label; o.style.fontFamily = f.css; famSel.appendChild(o); });
    famSel.onchange = (e) => { ann.setStyle({ fontFamily: e.target.value }); refresh(); };
    const animSel = $('pp-anim');
    Annot.ANIMATIONS.forEach(a => { const o = document.createElement('option'); o.value = a.id; o.textContent = a.label; animSel.appendChild(o); });
    animSel.onchange = (e) => ann.update({ anim: e.target.value }, 'anim');
    $('pp-text').oninput = (e) => ann.update({ text: e.target.value }, 'text');
    $('pp-bg').onchange = (e) => ann.update({ bg: e.target.checked }, 'bg');
    $('pp-bold').onchange = (e) => ann.update({ bold: e.target.checked }, 'bold');
    $('pp-step').oninput = (e) => ann.update({ n: parseInt(e.target.value || '0', 10) }, 'n');
    $('pp-blur').oninput = (e) => ann.update({ strength: +e.target.value }, 'blur');
    Object.entries(CAM_MODES).forEach(([v, l]) => { const o = document.createElement('option'); o.value = v; o.textContent = l; $('pp-cammode').appendChild(o); });
    $('pp-cammode').onchange = (e) => ann.update({ mode: e.target.value }, 'cammode');
    const setT = (k, v) => {
      const o = ann.selected(); if (!o) return; const d = opts.getDuration ? opts.getDuration() : 1e9;
      let t0 = k === 't0' ? v : o.t0, t1 = k === 't1' ? v : o.t1;
      t0 = Math.max(0, Math.min(t0, d)); t1 = Math.max(0, Math.min(t1, d));
      if (t1 < t0 + 0.1) { if (k === 't0') t1 = Math.min(d, t0 + 0.1); else t0 = Math.max(0, t1 - 0.1); }
      ann.update({ t0, t1 }, 'time'); refresh();
    };
    $('pp-t0').onchange = (e) => setT('t0', parseFloat(e.target.value) || 0);
    $('pp-t1').onchange = (e) => setT('t1', parseFloat(e.target.value) || 0);
    $('pp-t0-now').onclick = () => setT('t0', opts.getTime());
    $('pp-t1-now').onclick = () => setT('t1', opts.getTime());
    $('pp-dup').onclick = () => ann.duplicateSelected();
    $('pp-front').onclick = () => ann.order(1);
    $('pp-back').onclick = () => ann.order(-1);
    $('pp-del').onclick = () => ann.deleteSelected();

    function show(id, on) { $(id).classList.toggle('hidden', !on); }
    function refresh(focus) {
      const o = ann.selected(), st = ann.style;
      const color = o ? o.color : st.color;
      sw.querySelectorAll('.swatch').forEach(s => s.classList.toggle('sel', s.dataset.c === color));
      if (/^#[0-9a-f]{6}$/i.test(color || '')) $('pp-color').value = color;
      const stroke = o && 'stroke' in o ? o.stroke : st.stroke;
      const fsz = o && 'fontSize' in o ? o.fontSize : st.fontSize;
      $('pp-stroke').value = stroke; $('pp-stroke-v').textContent = Math.round(stroke) + 'px';
      $('pp-font').value = fsz; $('pp-font-v').textContent = Math.round(fsz) + 'px';
      const fam = o && 'fontFamily' in o ? o.fontFamily : st.fontFamily;
      if (fam) famSel.value = fam;
      const t = o ? o.type : ann.tool;
      show('pp-stroke-sec', ['rect', 'ellipse', 'arrow', 'pen', 'select'].includes(t) && (!o || 'stroke' in o));
      show('pp-font-sec', ['text', 'caption', 'step'].includes(t) || (!o && ann.tool === 'select'));
      const isTextLike = !!o && (o.type === 'text' || o.type === 'caption');
      const hideFam = t === 'step' || t === 'cut' || t === 'mute' || t === 'camseg';
      show('pp-fontfam-label', !hideFam); famSel.classList.toggle('hidden', hideFam);
      show('pp-text-sec', isTextLike);
      show('pp-bg-row', !!o && o.type === 'text');
      show('pp-anim-label', isTextLike && !!opts.isVideo); animSel.classList.toggle('hidden', !(isTextLike && opts.isVideo));
      const isCam = !!o && o.type === 'camseg';
      const isSeg = !!o && (o.type === 'cut' || o.type === 'mute');
      show('pp-seg-sec', isSeg);
      if (isSeg) $('pp-seg-note').textContent = o.type === 'cut'
        ? 'This part is removed from the video and its sound. Playback and the export skip it. Drag the bar or its edges in the timeline, or set the times below. Delete the bar to bring the part back.'
        : 'The video keeps playing but this part is silent. Drag the bar or its edges in the timeline, or set the times below. Delete the bar to restore the sound.';
      show('pp-cam-sec', isCam); show('pp-color-sec', !isCam && !isSeg);
      if (isSeg) { show('pp-stroke-sec', false); show('pp-font-sec', false); }
      if (isCam) { show('pp-stroke-sec', false); show('pp-font-sec', false); $('pp-cammode').value = o.mode; }
      $('pp-front').classList.toggle('hidden', isCam || isSeg); $('pp-back').classList.toggle('hidden', isCam || isSeg);
      show('pp-step-sec', !!o && o.type === 'step');
      show('pp-blur-sec', !!o && o.type === 'blur');
      show('pp-time-sec', !!o && !!opts.isVideo);
      show('pp-actions', !!o);
      if (o) {
        $('pp-kind').textContent = NAMES[o.type] || 'Selected';
        if ('text' in o && document.activeElement !== $('pp-text')) $('pp-text').value = o.text;
        $('pp-bg').checked = !!o.bg; $('pp-bold').checked = !!o.bold;
        if (isTextLike) animSel.value = o.anim || '';
        if (o.type === 'step') $('pp-step').value = o.n;
        if (o.type === 'blur') $('pp-blur').value = o.strength || 14;
        if (opts.isVideo) {
          if (document.activeElement !== $('pp-t0')) $('pp-t0').value = (+o.t0).toFixed(1);
          if (document.activeElement !== $('pp-t1')) $('pp-t1').value = (+o.t1).toFixed(1);
        }
        if (focus && focus.focusText && 'text' in o) { const ta = $('pp-text'); ta.value = o.text; setTimeout(() => { ta.focus(); ta.select(); }, 0); }
      }
      $('pp-hint').innerHTML = o ? '' : (opts.hint || '');
    }
    refresh();
    return { refresh };
  }

  let toastT = null;
  function toast(msg, ms = 2200) {
    let t = document.querySelector('.toast');
    if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms);
  }

  function loadImage(src) { return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; }); }
  function canvasToBuffer(canvas, type = 'image/png', q) { return new Promise(r => canvas.toBlob(async b => r(await b.arrayBuffer()), type, q)); }

  window.UI = { buildToolRail, buildProps, toast, fmt, NAMES, CAM_MODES, loadImage, canvasToBuffer };
})();
