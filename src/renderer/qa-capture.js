'use strict';
const $ = (id) => document.getElementById(id);
let status = 'info', page = 1, init = null;
function setStatus(s) { status = s; document.querySelectorAll('#status button').forEach(b => b.classList.toggle('active', b.dataset.s === s)); }
document.querySelectorAll('#status button').forEach(b => b.onclick = () => setStatus(b.dataset.s));
function renderPages() {
  const box = $('pages'); box.textContent = '';
  const list = init.pages.slice();
  list.push({ page: list.length + 1, used: 0, full: false, isNew: true });
  const shown = list.length > 12 ? list.slice(-12) : list;
  for (const p of shown) {
    const b = document.createElement('button');
    b.textContent = p.isNew ? `+ New page ${p.page}` : `Page ${p.page} (${p.used}/${init.perPage})`;
    if (p.full) { b.classList.add('full'); b.title = 'This page already has ' + init.perPage + ' screenshots'; }
    else b.onclick = () => { page = p.page; renderPages(); };
    if (p.page === page) b.classList.add('active');
    box.appendChild(b);
  }
  const defLabel = page === init.defaultPage ? (init.pages.length && init.pages[init.pages.length - 1].full ? ' – last page is full, new page started' : ' – last page') : '';
  $('pgHint').textContent = defLabel;
}
function fields() { return { testCase: $('testCase').value, step: $('step').value, expected: $('expected').value, actual: $('actual').value, notes: $('notes').value, status }; }
async function save() {
  $('save').disabled = true;
  const r = await api.qaSave({ fields: fields(), page, quick: $('quick').checked });
  if (r && !r.ok) { $('err').textContent = r.error; $('save').disabled = false; }
}
(async () => {
  init = await api.getInit();
  $('prev').style.backgroundImage = `url("${init.preview}")`; $('dim').textContent = `${init.imgW} × ${init.imgH}`;
  $('testCase').value = init.testCase; $('step').value = 'Step ' + init.nextStep; $('quick').checked = !!init.quick;
  page = init.defaultPage; setStatus('info'); renderPages();
  // returning to the same test case? jump to the next field you probably want
  (init.testCase ? $('step') : $('testCase')).focus(); (init.testCase ? $('step') : $('testCase')).select();
})();
$('testCase').addEventListener('change', () => { /* step number is only auto-filled on open */ });
// Both fields can arrive pre-filled (remembered test case, auto-incremented step number).
// Keep the pre-filled text selected - on focus AND on a click into an already-focused field,
// which otherwise just collapses the selection - until the user actually edits it, so typing
// replaces the default instead of concatenating with it.
function selectPrefillUntilEdited(el) {
  let pristine = true;
  const reselect = () => { if (pristine) el.select(); };
  el.addEventListener('focus', reselect);
  // On a click the browser places the caret at the click point right after this fires,
  // undoing a same-tick select() - defer to the next tick so ours is the one that sticks.
  el.addEventListener('click', () => setTimeout(reselect, 0));
  el.addEventListener('input', () => { pristine = false; });
}
selectPrefillUntilEdited($('testCase'));
selectPrefillUntilEdited($('step'));
$('save').onclick = save; $('cancel').onclick = () => api.qaCancel(); $('edit').onclick = () => api.qaEdit();
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { api.qaCancel(); return; }
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); return; }
  if (e.altKey && ['1', '2', '3', '4'].includes(e.key)) { e.preventDefault(); setStatus(['pass', 'fail', 'blocked', 'info'][Number(e.key) - 1]); }
});
