'use strict';
// Floating tool panel for drawing on the screen. Kept out of recordings where the OS allows it (Windows).
hydrateIcons();
const $ = (id) => document.getElementById(id);
const COLORS = ['#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#ffffff', '#111111'];
COLORS.forEach(c => { const d = document.createElement('div'); d.className = 'sw'; d.dataset.color = c; d.style.background = c; d.title = c; d.onclick = () => api.drawSet({ color: c }); $('colors').appendChild(d); });
document.querySelectorAll('[data-tool]').forEach(b => { b.onclick = () => api.drawSet({ tool: b.dataset.tool }); });
document.querySelectorAll('[data-size]').forEach(b => { b.onclick = () => api.drawSet({ size: b.dataset.size }); });
let st = {};
$('fade').onclick = () => api.drawSet({ fade: !st.fade });
$('board').onclick = () => api.drawSet({ board: st.board === 'white' ? 'black' : st.board === 'black' ? '' : 'white' });
$('undo').onclick = () => api.drawCommand('undo');
$('clear').onclick = () => api.drawCommand('clear');
$('close').onclick = () => api.drawToggle(false);
$('layout').onclick = () => api.drawSet({ layout: st.layout === 'horizontal' ? 'vertical' : 'horizontal' });
function fit() { requestAnimationFrame(() => { const r = $('panel').getBoundingClientRect(); api.drawPanelSize(Math.ceil(r.width + 12), Math.ceil(r.height + 12)); }); }
function ui(s) {
  const relayout = !!st.layout && s.layout !== st.layout;
  st = s;
  document.body.classList.toggle('h', s.layout === 'horizontal');
  $('layout').title = s.layout === 'horizontal' ? 'Make vertical' : 'Make horizontal';
  if (relayout) fit();
  document.querySelectorAll('[data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === s.tool));
  document.querySelectorAll('[data-size]').forEach(b => b.classList.toggle('on', b.dataset.size === s.size));
  document.querySelectorAll('.sw').forEach(d => d.classList.toggle('on', d.dataset.color === s.color));
  $('fade').classList.toggle('on', !!s.fade); $('board').classList.toggle('on', !!s.board);
  $('board').title = 'Whiteboard (B): ' + (s.board === 'white' ? 'white – click for black' : s.board === 'black' ? 'black – click to turn off' : 'off – click for white');
}
api.onDrawState(ui);
api.getInit().then((i) => { if (i && i.state) ui(i.state); fit(); });
