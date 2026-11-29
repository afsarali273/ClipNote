// Headless smoke test: node_modules/.bin/electron test/selftest.js  (run under xvfb-run)
const { app, BrowserWindow, nativeImage } = require('electron');
const fs = require('fs'); const path = require('path');
const m = require('../src/main.js');
const OUT = '/tmp/cn';
const wait = ms => new Promise(r => setTimeout(r, ms));
async function shot(win, name) { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(OUT, name), img.toPNG()); }
function logs(win, tag) { win.webContents.on('console-message', (e) => { const d = e.message !== undefined ? e : { message: arguments[2] }; console.log(`[${tag}]`, e.level || '', e.message); }); }
app.whenReady().then(async () => {
  try {
    await wait(2500);
    await shot(m.toolbarWin, 'toolbar.png');
    // image editor
    const png = nativeImage.createFromPath(path.join(__dirname, '../build/icon.png'));
    const iw = m.openImageEditor(png.toDataURL(), 'test.png'); logs(iw, 'img');
    iw.setSize(1300, 850);
    await wait(2500);
    await iw.webContents.executeJavaScript(`(() => {
      const A = ann; A.style.color = '#ff3b30';
      A.add({ id:'a1', type:'arrow', color:'#ff3b30', stroke:6, x1:40, y1:40, x2:200, y2:200 });
      A.add({ id:'r1', type:'rect', color:'#34c759', stroke:5, x:280, y:60, w:180, h:120 });
      A.add({ id:'b1', type:'blur', strength:14, x:150, y:300, w:200, h:120 });
      A.add({ id:'t1', type:'text', color:'#ffd60a', fontSize:36, bg:true, text:'Bug: button misaligned', x:30, y:440 });
      A.add({ id:'s1', type:'step', color:'#0a84ff', n:1, fontSize:30, x:470, y:60 });
      A.add({ id:'h1', type:'highlight', color:'#ffd60a', x:300, y:250, w:150, h:40 });
      A.select(A.objects.find(o=>o.id==='t1'));
      return A.objects.length; })()`).then(n => console.log('objects', n));
    await wait(800); await shot(iw, 'image-editor.png');
    // video editor
    const vw = m.openVideoEditor('/tmp/cn/test.webm', 6); logs(vw, 'vid');
    vw.setSize(1400, 900);
    await wait(4000);
    const info = await vw.webContents.executeJavaScript(`(() => {
      ann.add({ id:'c1', type:'caption', color:'#ffffff', fontSize:30, text:'Step 1: click Login', x:640, y:600, t0:0.5, t1:4 });
      ann.add({ id:'z1', type:'zoom', color:'#22d3ee', x:320, y:180, w:640, h:360, t0:2, t1:5 });
      ann.add({ id:'p1', type:'arrow', color:'#ff3b30', stroke:6, x1:100, y1:100, x2:400, y2:300, t0:1, t1:3 });
      video.currentTime = 1.5;
      return { W, H, duration, trimEnd };
    })()`);
    console.log('video info', JSON.stringify(info));
    await wait(1200); await shot(vw, 'video-editor.png');
    // render zoomed frame at t=3.5 offscreen to check zoom math
    await vw.webContents.executeJavaScript(`new Promise(r => { video.addEventListener('seeked', r, {once:true}); video.currentTime = 3.5; })`);
    const zoomed = await vw.webContents.executeJavaScript(`(() => { const c=document.createElement('canvas'); c.width=W; c.height=H; Annot.renderScene(c.getContext('2d'), {source:video,W,H,objects:ann.objects,t:3.5,isVideo:true,zoom:true,editing:false}); return c.toDataURL(); })()`);
    fs.writeFileSync(path.join(OUT, 'zoom-frame.png'), nativeImage.createFromDataURL(zoomed).toPNG());
    // test export pipeline (mime support + MediaRecorder on canvas)
    const mime = await vw.webContents.executeJavaScript(`pickMime()`);
    console.log('export mime', mime);
    const exp = await vw.webContents.executeJavaScript(`(async () => {
      const a = ensureAudio(); await a.ac.resume();
      const out = document.createElement('canvas'); out.width = W; out.height = H; const o = out.getContext('2d');
      const s = out.captureStream(30); a.dest.stream.getAudioTracks().forEach(t => s.addTrack(t));
      const rec = new MediaRecorder(s, { mimeType: pickMime() }); const ch = [];
      rec.ondataavailable = e => e.data.size && ch.push(e.data);
      video.currentTime = 0; await new Promise(r => video.addEventListener('seeked', r, {once:true}));
      rec.start(500); await video.play();
      const iv = setInterval(() => Annot.renderScene(o, {source:video,W,H,objects:ann.objects,t:video.currentTime,isVideo:true,zoom:true,editing:false}), 33);
      await new Promise(r => setTimeout(r, 2500)); clearInterval(iv); video.pause();
      await new Promise(r => { rec.onstop = r; rec.stop(); });
      const b = new Blob(ch); return { size: b.size, buf: Array.from(new Uint8Array(await b.arrayBuffer())) };
    })()`);
    fs.writeFileSync(path.join(OUT, 'export.' + (mime.includes('mp4') ? 'mp4' : 'webm')), Buffer.from(exp.buf));
    console.log('export bytes', exp.size);
  } catch (e) { console.error('SELFTEST ERROR', e); }
  setTimeout(() => app.exit(0), 500);
});
