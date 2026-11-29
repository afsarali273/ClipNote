const { app, nativeImage } = require('electron');
const fs = require('fs');
const m = require('../src/main.js');
const wait = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  try {
    await wait(2000);
    const vw = m.openVideoEditor('/tmp/cn/export.mp4', 2.5);
    vw.webContents.on('console-message', (e) => console.log('[vid]', e.message));
    vw.setSize(1400, 900); await wait(5000);
    console.log('dur', await vw.webContents.executeJavaScript('JSON.stringify({duration, W, H, t: video.currentTime})'));
    fs.writeFileSync('/tmp/cn/video2.png', (await vw.webContents.capturePage()).toPNG());
    vw.close();
    await m.screenshotFull(); await wait(2500);
    const { BrowserWindow } = require('electron');
    const wins = BrowserWindow.getAllWindows().map(w => w.getTitle());
    console.log('windows', wins);
  } catch (e) { console.error('ERR', e); }
  setTimeout(() => app.exit(0), 300);
});
