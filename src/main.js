'use strict';
/*
 * ClipNote - main process
 * - Floating always-on-top toolbar + tray icon + global hotkeys
 * - Screen recording (via getDisplayMedia handled here), region/full screenshots
 * - Image editor and video editor windows
 * Everything stays on the local machine. No network calls, no telemetry.
 */
const {
  app, BrowserWindow, ipcMain, desktopCapturer, screen, session, protocol,
  globalShortcut, Tray, Menu, nativeImage, clipboard, dialog, shell
} = require('electron');
const path = require('path');
const fs = require('fs');
const { Readable } = require('stream');

const APP_NAME = 'ClipNote';
const SCHEME = 'clipnote';
const ORIGIN = `${SCHEME}://app`;
const UI_DIR = path.join(__dirname, 'renderer');
const ICON = path.join(__dirname, 'assets', 'icon.png');

app.setName(APP_NAME);
if (process.platform === 'win32') app.setAppUserModelId('com.clipnote.app');

// ---- single instance ----
if (!app.requestSingleInstanceLock()) { app.quit(); }

protocol.registerSchemesAsPrivileged([{
  scheme: SCHEME,
  privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true }
}]);

// ---------------------------------------------------------------- settings
const SETTINGS_FILE = () => path.join(app.getPath('userData'), 'settings.json');
const DEFAULTS = {
  toolbarPos: null,
  mic: true,
  micDeviceId: 'default',
  systemAudio: false,
  countdown: true,
  hideFromCapture: true,
  videoDir: null,
  imageDir: null,
  lastSourceType: 'screen'
};
let settings = { ...DEFAULTS };
function loadSettings() {
  try { settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(SETTINGS_FILE(), 'utf8')) }; } catch { settings = { ...DEFAULTS }; }
}
function saveSettings() {
  try { fs.mkdirSync(path.dirname(SETTINGS_FILE()), { recursive: true }); fs.writeFileSync(SETTINGS_FILE(), JSON.stringify(settings, null, 2)); } catch (e) { console.error(e); }
}
function videoDir() {
  const d = settings.videoDir || path.join(app.getPath('videos'), APP_NAME);
  fs.mkdirSync(d, { recursive: true }); return d;
}
function imageDir() {
  const d = settings.imageDir || path.join(app.getPath('pictures'), APP_NAME);
  fs.mkdirSync(d, { recursive: true }); return d;
}
function stamp() {
  const d = new Date(); const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

// ---------------------------------------------------------------- media registry
// Only files that the user recorded or explicitly opened can be served to the UI.
const media = new Map(); let mediaSeq = 0;
function registerMedia(p) {
  for (const [id, v] of media) if (v === p) return id;
  const id = `m${++mediaSeq}`; media.set(id, p); return id;
}
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.mov': 'video/quicktime'
};

function handleProtocol() {
  protocol.handle(SCHEME, async (req) => {
    const url = new URL(req.url);
    if (url.host !== 'app') return new Response('Not found', { status: 404 });
    if (url.pathname.startsWith('/media/')) return serveMedia(url.pathname.slice(7), req);
    // UI files
    const rel = decodeURIComponent(url.pathname.replace(/^\/ui\//, '/'));
    const file = path.normalize(path.join(UI_DIR, rel));
    if (!file.startsWith(UI_DIR)) return new Response('Forbidden', { status: 403 });
    try {
      const data = await fs.promises.readFile(file);
      return new Response(data, { headers: { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' } });
    } catch { return new Response('Not found', { status: 404 }); }
  });
}

async function serveMedia(id, req) {
  const p = media.get(id);
  if (!p) return new Response('Not found', { status: 404 });
  let stat; try { stat = await fs.promises.stat(p); } catch { return new Response('Not found', { status: 404 }); }
  const type = MIME[path.extname(p).toLowerCase()] || 'application/octet-stream';
  const size = stat.size;
  const range = req.headers.get('range');
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    let start = m && m[1] ? parseInt(m[1], 10) : 0;
    let end = m && m[2] ? parseInt(m[2], 10) : size - 1;
    if (isNaN(start) || start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    end = Math.min(end, size - 1);
    const stream = Readable.toWeb(fs.createReadStream(p, { start, end }));
    return new Response(stream, {
      status: 206,
      headers: { 'Content-Type': type, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes' }
    });
  }
  return new Response(Readable.toWeb(fs.createReadStream(p)), {
    status: 200, headers: { 'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes' }
  });
}

// ---------------------------------------------------------------- windows
const initPayloads = new Map(); // webContents.id -> payload
let toolbarWin = null, pickerWin = null, snipWin = null, tray = null;
let recording = { active: false, paused: false, fd: null, tmpPath: null, ext: 'mp4', sourceId: null, systemAudio: false };

function uiUrl(page) { return `${ORIGIN}/ui/${page}`; }

function baseWebPrefs(extra = {}) {
  return {
    preload: path.join(__dirname, 'preload.js'),
    contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
    ...extra
  };
}

function createToolbar() {
  const W = 420, H = 64;
  const wa = screen.getPrimaryDisplay().workArea;
  let pos = settings.toolbarPos;
  const onScreen = pos && screen.getAllDisplays().some(d => pos.x >= d.bounds.x - 50 && pos.x < d.bounds.x + d.bounds.width && pos.y >= d.bounds.y - 10 && pos.y < d.bounds.y + d.bounds.height);
  if (!onScreen) pos = { x: Math.round(wa.x + (wa.width - W) / 2), y: wa.y + 12 };
  toolbarWin = new BrowserWindow({
    x: pos.x, y: pos.y, width: W, height: H, frame: false, transparent: true, resizable: false,
    maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
    hasShadow: false, show: false, title: APP_NAME, icon: ICON,
    webPreferences: baseWebPrefs({ backgroundThrottling: false })
  });
  toolbarWin.setAlwaysOnTop(true, 'screen-saver');
  toolbarWin.setVisibleOnAllWorkspaces(true);
  applyContentProtection();
  toolbarWin.loadURL(uiUrl('toolbar.html'));
  toolbarWin.once('ready-to-show', () => toolbarWin.showInactive());
  toolbarWin.on('moved', () => { const [x, y] = toolbarWin.getPosition(); settings.toolbarPos = { x, y }; saveSettings(); });
  toolbarWin.on('closed', () => { toolbarWin = null; });
}

function applyContentProtection() {
  // Keeps the toolbar itself out of recordings and screenshots (Windows 10 2004+).
  if (toolbarWin) toolbarWin.setContentProtection(!!settings.hideFromCapture);
}

function openWindow(page, payload, opts = {}) {
  const win = new BrowserWindow({
    width: opts.width || 1280, height: opts.height || 820, minWidth: 900, minHeight: 600,
    title: opts.title || APP_NAME, icon: ICON, show: false, backgroundColor: '#1b1d23',
    autoHideMenuBar: true,
    webPreferences: baseWebPrefs({ backgroundThrottling: false })
  });
  win.setMenu(null);
  initPayloads.set(win.webContents.id, payload || {});
  const wcId = win.webContents.id;
  win.on('closed', () => initPayloads.delete(wcId));
  win.loadURL(uiUrl(page));
  win.once('ready-to-show', () => { win.show(); win.focus(); if (opts.maximize) win.maximize(); });
  return win;
}

function openVideoEditor(filePath, durationHint) {
  const id = registerMedia(filePath);
  return openWindow('video-editor.html', {
    mediaUrl: `${ORIGIN}/media/${id}`, path: filePath, name: path.basename(filePath), durationHint: durationHint || 0
  }, { title: `${APP_NAME} – Video editor – ${path.basename(filePath)}`, maximize: true });
}

function openImageEditor(dataUrl, name) {
  return openWindow('image-editor.html', { dataUrl, name: name || `Screenshot_${stamp()}.png` },
    { title: `${APP_NAME} – Image editor`, maximize: true });
}

// ---------------------------------------------------------------- recording
function openPicker() {
  if (recording.active) return;
  if (pickerWin) { pickerWin.focus(); return; }
  pickerWin = new BrowserWindow({
    width: 860, height: 640, resizable: true, minimizable: false, maximizable: false,
    title: `${APP_NAME} – New recording`, icon: ICON, show: false, backgroundColor: '#1b1d23', autoHideMenuBar: true,
    alwaysOnTop: true, webPreferences: baseWebPrefs()
  });
  pickerWin.setMenu(null);
  initPayloads.set(pickerWin.webContents.id, { settings: pick(settings, ['mic', 'micDeviceId', 'systemAudio', 'countdown', 'lastSourceType']) });
  pickerWin.loadURL(uiUrl('picker.html'));
  pickerWin.once('ready-to-show', () => pickerWin.show());
  pickerWin.on('closed', () => { pickerWin = null; });
}

function pick(o, keys) { const r = {}; keys.forEach(k => r[k] = o[k]); return r; }

function toggleRecord() {
  if (recording.active) toolbarSend('rec:command', 'stop');
  else openPicker();
}

function toolbarSend(ch, data) { if (toolbarWin && !toolbarWin.isDestroyed()) toolbarWin.webContents.send(ch, data); }

// ---------------------------------------------------------------- screenshots
async function captureDisplayImage(display) {
  const scale = display.scaleFactor || 1;
  const size = { width: Math.round(display.size.width * scale), height: Math.round(display.size.height * scale) };
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
  let src = sources.find(s => String(s.display_id) === String(display.id));
  if (!src) src = sources[screen.getAllDisplays().findIndex(d => d.id === display.id)] || sources[0];
  if (!src) throw new Error('No screen source available');
  return src.thumbnail;
}

async function withToolbarHidden(fn) {
  const wasVisible = toolbarWin && toolbarWin.isVisible();
  const protectedOk = settings.hideFromCapture;
  if (wasVisible && !protectedOk) { toolbarWin.hide(); await sleep(180); }
  try { return await fn(); } finally { if (wasVisible && !protectedOk && toolbarWin) toolbarWin.showInactive(); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function screenshotFull() {
  try {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const img = await withToolbarHidden(() => captureDisplayImage(display));
    const png = img.toPNG();
    const file = path.join(imageDir(), `Screenshot_${stamp()}.png`);
    fs.writeFileSync(file, png);
    openImageEditor(img.toDataURL(), path.basename(file));
  } catch (e) { dialog.showErrorBox(APP_NAME, `Screenshot failed: ${e.message}`); }
}

async function screenshotRegion() {
  if (snipWin) return;
  try {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const img = await withToolbarHidden(() => captureDisplayImage(display));
    snipWin = new BrowserWindow({
      ...display.bounds, frame: false, transparent: false, resizable: false, movable: false, skipTaskbar: true,
      alwaysOnTop: true, fullscreenable: false, show: false, backgroundColor: '#000000', hasShadow: false, enableLargerThanScreen: true,
      webPreferences: baseWebPrefs()
    });
    snipWin.setAlwaysOnTop(true, 'screen-saver');
    initPayloads.set(snipWin.webContents.id, { dataUrl: img.toDataURL(), scale: display.scaleFactor || 1 });
    snipWin.loadURL(uiUrl('snip.html'));
    snipWin.once('ready-to-show', () => { snipWin.setBounds(display.bounds); snipWin.show(); snipWin.focus(); });
    snipWin.on('closed', () => { snipWin = null; });
  } catch (e) { snipWin = null; dialog.showErrorBox(APP_NAME, `Screenshot failed: ${e.message}`); }
}

// ---------------------------------------------------------------- menus / tray
function buildMenu() {
  return Menu.buildFromTemplate([
    { label: 'Start / stop recording\tCtrl+Alt+R', click: toggleRecord },
    { label: 'Pause / resume\tCtrl+Alt+P', enabled: recording.active, click: () => toolbarSend('rec:command', 'pause') },
    { type: 'separator' },
    { label: 'Region screenshot\tCtrl+Alt+S', click: screenshotRegion },
    { label: 'Full-screen screenshot\tCtrl+Alt+F', click: screenshotFull },
    { type: 'separator' },
    { label: 'Open video to edit…', click: openVideoDialog },
    { label: 'Open image to edit…', click: openImageDialog },
    { label: 'Open recordings folder', click: () => shell.openPath(videoDir()) },
    { label: 'Open screenshots folder', click: () => shell.openPath(imageDir()) },
    { type: 'separator' },
    { label: 'Change recordings folder…', click: () => chooseDir('videoDir') },
    { label: 'Change screenshots folder…', click: () => chooseDir('imageDir') },
    {
      label: 'Hide toolbar from recordings', type: 'checkbox', checked: !!settings.hideFromCapture,
      click: (mi) => { settings.hideFromCapture = mi.checked; saveSettings(); applyContentProtection(); }
    },
    {
      label: 'Start with Windows', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin,
      click: (mi) => app.setLoginItemSettings({ openAtLogin: mi.checked })
    },
    { type: 'separator' },
    { label: toolbarWin && toolbarWin.isVisible() ? 'Hide toolbar' : 'Show toolbar', click: toggleToolbar },
    { label: `About ${APP_NAME}`, click: () => dialog.showMessageBox({ type: 'info', title: APP_NAME, message: `${APP_NAME} ${app.getVersion()}`, detail: 'Local-only screen recorder & screenshot annotator.\nNo network access, no telemetry.\nFiles are saved to:\n' + videoDir() + '\n' + imageDir() }) },
    { label: 'Quit', click: () => { app.isQuitting = true; app.quit(); } }
  ]);
}

function toggleToolbar() {
  if (!toolbarWin) { createToolbar(); return; }
  if (toolbarWin.isVisible()) toolbarWin.hide(); else toolbarWin.showInactive();
}

async function chooseDir(key) {
  const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
  if (!r.canceled && r.filePaths[0]) { settings[key] = r.filePaths[0]; saveSettings(); }
}

async function openVideoDialog() {
  const r = await dialog.showOpenDialog({ defaultPath: videoDir(), properties: ['openFile'], filters: [{ name: 'Videos', extensions: ['mp4', 'webm', 'mkv', 'mov'] }] });
  if (!r.canceled && r.filePaths[0]) openVideoEditor(r.filePaths[0]);
}
async function openImageDialog() {
  const r = await dialog.showOpenDialog({ defaultPath: imageDir(), properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'gif', 'webp'] }] });
  if (!r.canceled && r.filePaths[0]) {
    const img = nativeImage.createFromPath(r.filePaths[0]);
    if (img.isEmpty()) return dialog.showErrorBox(APP_NAME, 'Could not open that image.');
    openImageEditor(img.toDataURL(), path.basename(r.filePaths[0]).replace(/\.[^.]+$/, '') + '_edited.png');
  }
}

function createTray() {
  const icon = nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip(`${APP_NAME} – click to show toolbar`);
  tray.on('click', () => { if (!toolbarWin) createToolbar(); else toolbarWin.showInactive(); });
  tray.on('right-click', () => tray.popUpContextMenu(buildMenu()));
}

function registerHotkeys() {
  const keys = {
    'CommandOrControl+Alt+R': toggleRecord,
    'CommandOrControl+Alt+P': () => recording.active && toolbarSend('rec:command', 'pause'),
    'CommandOrControl+Alt+S': screenshotRegion,
    'CommandOrControl+Alt+F': screenshotFull
  };
  for (const [k, fn] of Object.entries(keys)) { try { globalShortcut.register(k, fn); } catch { /* key in use */ } }
}

// ---------------------------------------------------------------- IPC
function senderOk(e) {
  // Node's URL gives origin 'null' for custom schemes, so compare the prefix
  try { return !!e.senderFrame && e.senderFrame.url.startsWith(ORIGIN + '/'); } catch { return false; }
}
function handle(ch, fn) { ipcMain.handle(ch, (e, ...a) => { if (!senderOk(e)) throw new Error('blocked'); return fn(e, ...a); }); }
function on(ch, fn) { ipcMain.on(ch, (e, ...a) => { if (!senderOk(e)) return; fn(e, ...a); }); }

function setupIpc() {
  handle('init:get', (e) => initPayloads.get(e.sender.id) || {});

  // toolbar
  on('toolbar:menu', () => { if (toolbarWin) buildMenu().popup({ window: toolbarWin }); });
  on('toolbar:record', toggleRecord);
  on('toolbar:region', screenshotRegion);
  on('toolbar:full', screenshotFull);
  on('toolbar:hide', () => toolbarWin && toolbarWin.hide());
  on('toolbar:resize', (e, w) => {
    if (!toolbarWin) return; const [, h] = toolbarWin.getSize();
    const W = Math.max(200, Math.min(800, Math.round(w))); toolbarWin.setResizable(true); toolbarWin.setSize(W, h); toolbarWin.setResizable(false);
  });

  // picker
  handle('sources:list', async () => {
    const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 }, fetchWindowIcons: false });
    const own = new Set(BrowserWindow.getAllWindows().map(w => w.getMediaSourceId()));
    return sources.filter(s => !own.has(s.id) && s.name !== APP_NAME).map(s => ({
      id: s.id, name: s.name, type: s.id.startsWith('screen') ? 'screen' : 'window', thumb: s.thumbnail.isEmpty() ? null : s.thumbnail.toDataURL()
    }));
  });
  on('picker:start', (e, opts) => {
    settings.mic = !!opts.mic; settings.micDeviceId = opts.micDeviceId || 'default';
    settings.systemAudio = !!opts.systemAudio; settings.countdown = !!opts.countdown;
    settings.lastSourceType = opts.sourceType || 'screen'; saveSettings();
    recording.sourceId = opts.sourceId; recording.systemAudio = !!opts.systemAudio;
    if (pickerWin) pickerWin.close();
    if (!toolbarWin) createToolbar();
    toolbarWin.showInactive();
    toolbarSend('rec:begin', { mic: settings.mic, micDeviceId: settings.micDeviceId, systemAudio: settings.systemAudio, countdown: settings.countdown });
  });
  on('picker:cancel', () => pickerWin && pickerWin.close());

  // recording file streaming (written straight to disk so long recordings don't use RAM)
  handle('rec:open', (e, ext) => {
    closeRecFile();
    recording.ext = ext === 'webm' ? 'webm' : 'mp4';
    recording.tmpPath = path.join(videoDir(), `.recording_${stamp()}.${recording.ext}.part`);
    recording.fd = fs.openSync(recording.tmpPath, 'w');
    recording.active = true; recording.paused = false;
    return true;
  });
  on('rec:chunk', (e, buf) => { if (recording.fd !== null && buf) fs.writeSync(recording.fd, Buffer.from(buf)); });
  on('rec:state', (e, s) => { recording.paused = !!s.paused; });
  handle('rec:finish', (e, { discard, duration }) => {
    const tmp = recording.tmpPath; closeRecFile(); recording.active = false; recording.paused = false;
    if (!tmp) return null;
    if (discard) { try { fs.unlinkSync(tmp); } catch { } return null; }
    const final = path.join(videoDir(), `Recording_${stamp()}.${recording.ext}`);
    fs.renameSync(tmp, final);
    openVideoEditor(final, duration);
    return final;
  });

  // snip
  on('snip:done', (e, dataUrl) => {
    if (snipWin) snipWin.close();
    if (!dataUrl) return;
    const name = `Screenshot_${stamp()}.png`;
    try { fs.writeFileSync(path.join(imageDir(), name), nativeImage.createFromDataURL(dataUrl).toPNG()); } catch { }
    openImageEditor(dataUrl, name);
  });

  // editors
  handle('image:copy', (e, buf) => { clipboard.writeImage(nativeImage.createFromBuffer(Buffer.from(buf))); return true; });
  handle('image:save', async (e, { buf, name, saveAs }) => {
    let file = path.join(imageDir(), sanitize(name || `Screenshot_${stamp()}.png`));
    if (saveAs) {
      const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), { defaultPath: file, filters: [{ name: 'PNG image', extensions: ['png'] }] });
      if (r.canceled || !r.filePath) return null; file = r.filePath;
    }
    fs.writeFileSync(file, Buffer.from(buf)); return file;
  });
  handle('image:pick', async (e) => {
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { properties: ['openFile'], filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'gif', 'webp', 'svg'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const img = nativeImage.createFromPath(r.filePaths[0]);
    return img.isEmpty() ? null : img.toDataURL();
  });
  handle('clipboard:image', () => { const img = clipboard.readImage(); return img.isEmpty() ? null : img.toDataURL(); });
  on('editor:openImage', (e, dataUrl, name) => openImageEditor(dataUrl, name));
  handle('video:exportPath', async (e, { name, ext }) => {
    const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), {
      defaultPath: path.join(videoDir(), sanitize(name)), filters: [{ name: ext.toUpperCase() + ' video', extensions: [ext] }]
    });
    return r.canceled ? null : r.filePath;
  });
  handle('video:write', (e, { file, buf }) => { fs.writeFileSync(file, Buffer.from(buf)); return file; });
  handle('project:load', (e, videoPath) => {
    if (!isKnownMedia(videoPath)) return null;
    try { return JSON.parse(fs.readFileSync(videoPath + '.clipnote.json', 'utf8')); } catch { return null; }
  });
  handle('project:save', (e, { videoPath, data }) => {
    if (!isKnownMedia(videoPath)) return false;
    fs.writeFileSync(videoPath + '.clipnote.json', JSON.stringify(data)); return true;
  });
  on('shell:show', (e, file) => file && shell.showItemInFolder(file));
  on('shell:openPath', (e, file) => file && shell.openPath(file));
}

function isKnownMedia(p) { for (const v of media.values()) if (v === p) return true; return false; }
function sanitize(n) { return String(n).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_'); }
function closeRecFile() { if (recording.fd !== null) { try { fs.closeSync(recording.fd); } catch { } } recording.fd = null; recording.tmpPath = null; }

// ---------------------------------------------------------------- app lifecycle
app.on('second-instance', () => { if (!toolbarWin) createToolbar(); else toolbarWin.showInactive(); });

app.whenReady().then(() => {
  loadSettings();
  handleProtocol();

  const ses = session.defaultSession;
  // Block all outbound network traffic: the app is 100% local.
  ses.webRequest.onBeforeRequest((details, cb) => {
    const u = details.url;
    const ok = u.startsWith(`${SCHEME}:`) || u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('devtools:') || u.startsWith('chrome-extension:');
    cb({ cancel: !ok });
  });
  ses.setPermissionRequestHandler((wc, perm, cb, details) => {
    const fromUs = (details.requestingUrl || '').startsWith(ORIGIN);
    cb(fromUs && ['media', 'display-capture', 'clipboard-sanitized-write'].includes(perm));
  });
  ses.setPermissionCheckHandler((wc, perm, origin) => (origin || '').startsWith(ORIGIN) && ['media', 'display-capture', 'clipboard-sanitized-write'].includes(perm));
  ses.setDisplayMediaRequestHandler(async (request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } });
      const src = sources.find(s => s.id === recording.sourceId) || sources.find(s => s.id.startsWith('screen'));
      if (!src) return callback({});
      const res = { video: src };
      if (recording.systemAudio && process.platform === 'win32') res.audio = 'loopback';
      callback(res);
    } catch (e) { console.error(e); callback({}); }
  });

  app.on('web-contents-created', (_, wc) => {
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (ev, url) => { if (!url.startsWith(ORIGIN)) ev.preventDefault(); });
  });

  setupIpc();
  createToolbar();
  createTray();
  registerHotkeys();
});

app.on('window-all-closed', (e) => { /* keep running in tray */ });
app.on('will-quit', () => { globalShortcut.unregisterAll(); const tmp = recording.tmpPath; closeRecFile(); if (tmp) { try { fs.unlinkSync(tmp); } catch { } } });

// exported for the automated self-test only (test/selftest.js); not used at runtime
module.exports = { openImageEditor, openVideoEditor, screenshotFull, get toolbarWin() { return toolbarWin; } };
