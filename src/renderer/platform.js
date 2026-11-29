'use strict';
// Per-platform UI wording. On macOS: "Ctrl+Alt+R" -> "Ctrl+Option+R" (global shortcuts) and every other "Ctrl" -> "Cmd".
(function () {
  const mac = window.api && window.api.platform === 'darwin';
  document.documentElement.classList.add(mac ? 'mac' : 'not-mac');
  if (!mac) return;
  const fix = (t) => t.replace(/Ctrl\+Alt\+/g, '\u0001').replace(/Ctrl/g, 'Cmd').replace(/\u0001/g, 'Ctrl+Option+');
  const walk = (root) => {
    if (root.nodeType === 3) { if (root.nodeValue.includes('Ctrl')) root.nodeValue = fix(root.nodeValue); return; }
    if (root.nodeType !== 1) return;
    if (root.hasAttribute('title')) { const t = root.getAttribute('title'); if (t.includes('Ctrl')) root.setAttribute('title', fix(t)); }
    root.childNodes.forEach(walk);
  };
  const start = () => {
    walk(document.body);
    new MutationObserver((ms) => ms.forEach(m => { m.addedNodes.forEach(walk); if (m.type === 'attributes') walk(m.target); }))
      .observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['title'] });
  };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
