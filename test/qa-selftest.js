// Headless test of the Word report engine: electron test/qa-selftest.js
const { app } = require('electron');
const fs = require('fs'); const path = require('path');
const { QaSession } = require('../src/qa.js');
app.whenReady().then(async () => {
  try {
    const out = '/tmp/cn/qa'; fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
    const s = QaSession.create({ docxPath: path.join(out, 'Login_regression.docx'), title: 'Login regression – Build 2.4.1', tester: 'A. Tester', environment: 'Win 11 / Chrome 131 / UAT', perPage: 3 });
    const imgs = ['/tmp/cn/image-editor.png', '/tmp/cn/video-editor.png', '/tmp/cn/zoom-frame.png', '/tmp/cn/toolbar.png'].map(p => fs.readFileSync(p));
    const rows = [
      ['TC-01 Valid login', 'Open login page', 'Login form shown', 'Login form shown', 'pass'],
      ['TC-01 Valid login', 'Enter valid credentials and submit', 'Dashboard opens', 'Dashboard opens in 1.2s', 'pass'],
      ['TC-02 Invalid password', 'Enter wrong password', 'Error "Invalid credentials" shown', 'Generic 500 error page.\nStack trace visible to user.', 'fail'],
      ['TC-03 Locked account', 'Login 5 times with wrong password', 'Account locked message', '', 'blocked'],
      ['TC-04 Forgot password', 'Click Forgot password', 'Reset page opens', 'Reset page opens', 'pass'],
    ];
    for (let i = 0; i < rows.length; i++) {
      const [testCase, step, expected, actual, status] = rows[i];
      const page = s.defaultPage();
      s.addEntry(imgs[i % imgs.length], { testCase, step, expected, actual, status, notes: i === 2 ? 'Reproducible every time. See attached log.' : '' }, page);
    }
    console.log('pages', JSON.stringify(s.pageInfo()), 'default next', s.defaultPage());
    // put one more on page 1? full -> falls back
    const r = await s.rebuild();
    console.log('rebuild', JSON.stringify({ ok: r.ok }), fs.statSync(s.docxPath).size, 'bytes');
    // reload from disk and add to an explicit page, then undo last
    const s2 = QaSession.load(s.docxPath);
    console.log('reloaded entries', s2.count, 'perPage', s2.perPage);
    s2.addEntry(imgs[0], { testCase: 'TC-05', step: 'Extra', status: 'info' }, 2);
    console.log('after add to page 2:', JSON.stringify(s2.pageInfo()));
    const removed = s2.removeLast(); console.log('undo removed id', removed.id, 'pages', JSON.stringify(s2.pageInfo()));
    await s2.rebuild();
  } catch (e) { console.error('QA-SELFTEST ERROR', e); }
  setTimeout(() => app.exit(0), 200);
});
