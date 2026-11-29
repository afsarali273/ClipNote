'use strict';
const $ = (id) => document.getElementById(id);
let per = 2;
function setPer(n) { per = n; document.querySelectorAll('#seg button').forEach(b => b.classList.toggle('active', Number(b.dataset.n) === n)); }
document.querySelectorAll('#seg button').forEach(b => b.onclick = () => setPer(Number(b.dataset.n)));
(async () => {
  const i = await api.getInit();
  $('title').value = i.title; $('tester').value = i.tester; $('env').value = i.environment; $('file').value = i.filePath; setPer(i.perPage || 2);
  $('title').select(); $('title').focus();
})();
$('browse').onclick = async () => { const f = await api.qaChooseFile($('file').value); if (f) $('file').value = f; };
$('cancel').onclick = () => api.qaSetupCancel();
async function start() {
  $('start').disabled = true; $('err').textContent = '';
  const r = await api.qaCreate({ title: $('title').value.trim(), tester: $('tester').value.trim(), environment: $('env').value.trim(), perPage: per, filePath: $('file').value.trim() });
  if (r && !r.ok) { $('err').textContent = r.error; $('start').disabled = false; }
}
$('start').onclick = start;
addEventListener('keydown', (e) => { if (e.key === 'Escape') api.qaSetupCancel(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); start(); } });
