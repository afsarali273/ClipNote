// End-to-end: setup window -> session -> capture modal -> save -> docx. Run: xvfb-run electron --no-sandbox test/qa-e2e.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path');
const m = require('../src/main.js');
const wait = ms => new Promise(r => setTimeout(r, ms));
const win = (t) => BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && w.getTitle().includes(t));
const js = (w, c) => w.webContents.executeJavaScript(c);
app.whenReady().then(async () => {
  try {
    await wait(1500);
    const out = '/tmp/cn/e2e'; fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
    m.openQaSetup(); await wait(1500);
    const setup = win('New QA session');
    await js(setup, `document.getElementById('file').value=${JSON.stringify(out + '/Run1.docx')};document.getElementById('title').value='Smoke run';document.querySelector('#seg [data-n="2"]').click();document.getElementById('start').click();`);
    await wait(1500);
    console.log('session active', !!m.qa, 'setup closed', !win('New QA session'));
    const png = fs.readFileSync('/tmp/cn/image-editor.png');
    for (let i = 1; i <= 3; i++) {
      m.handleQaCapture(png); await wait(1200);
      const cap = win('Add to Word');
      if (!cap) { console.log('NO CAPTURE WINDOW'); break; }
      if (i === 1) fs.writeFileSync('/tmp/cn/qa-modal.png', (await cap.webContents.capturePage()).toPNG());
      console.log('modal', i, await js(cap, `JSON.stringify({tc:testCase.value, step:step.value, pages:[...document.querySelectorAll('#pages button')].map(b=>b.textContent+(b.classList.contains('active')?'*':''))})`));
      await js(cap, `testCase.value='TC-1 Login'; step.value='Click login ${i}'; setStatus(${i === 2 ? "'fail'" : "'pass'"}); actual.value='line1\\nline2'; document.getElementById('save').click();`);
      await wait(1500);
    }
    console.log('entries', m.qa.count, JSON.stringify(m.qa.pageInfo()));
    // quick mode
    const s = require('../src/main.js'); 
    await m.qa.rebuild();
    console.log('docx bytes', fs.statSync(out + '/Run1.docx').size);
    // toolbar state label
    console.log('toolbar', await js(m.toolbarWin, `document.getElementById('qaLbl').textContent`));
  } catch (e) { console.error('E2E ERR', e); }
  setTimeout(() => app.exit(0), 300);
});
