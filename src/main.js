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
  globalShortcut, Tray, Menu, nativeImage, clipboard, ClipboardItem, dialog, shell, systemPreferences
} = require('electron');
const path = require('path');
const fs = require('fs');
const { Readable } = require('stream');
const os = require('os');
const { QaSession, sidecarOf } = require('./qa');

const APP_NAME = 'ClipNote';
const SCHEME = 'clipnote';
const ORIGIN = `${SCHEME}://app`;
const UI_DIR = path.join(__dirname, 'renderer');
// macOS only lets a window float over another app's full-screen Space if it is a panel (NSPanel); visibleOnFullScreen
// is ignored for normal windows of an app that has a Dock icon. Used for the toolbar, camera bubble and snip overlay.
const OVERLAY = process.platform === 'darwin' ? { type: 'panel' } : {};
const ICON = path.join(__dirname, 'assets', 'icon.png');
const IS_MAC = process.platform === 'darwin';
const IS_WIN = process.platform === 'win32';
// Global shortcuts use Ctrl+Alt on Windows/Linux and Ctrl+Option on macOS (avoids stealing Cmd+Option combos from other apps).
const HK_MOD = IS_MAC ? 'Ctrl+Option' : 'Ctrl+Alt';
// Menu item showing a shortcut hint. macOS renders it natively (hint only, the global shortcut does the work).
function withKey(label, key, extra = {}) {
  return IS_MAC ? { label, accelerator: `Ctrl+Alt+${key}`, registerAccelerator: false, ...extra } : { label: `${label}\tCtrl+Alt+${key}`, ...extra };
}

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
  drawPanelLayout: 'vertical', // 'vertical' | 'horizontal' - the draw-on-screen tool panel
  mic: true,
  micDeviceId: 'default',
  voicePreset: 'natural', // 'off' | 'natural' | 'studio' - see renderer/voice.js
  micBoost: 0,            // extra dB on top of the preset (0..18), limited so it cannot clip
  autoLevel: true,
  // webcam overlay ("face cam"), recorded as a separate track so it can be moved / resized / hidden in the editor
  camera: false,
  cameraDeviceId: 'default',
  camLayout: 'bubble',   // 'bubble' (overlay) | 'side' (side by side)
  camPos: 'br',          // 'br' | 'bl' | 'tr' | 'tl'
  camShape: 'circle',    // 'circle' | 'rounded' | 'rect'
  camSize: 'm',          // 's' | 'm' | 'l'
  camMirror: true,        // Chromium automatic gain control on the mic
  systemAudio: false,
  countdown: true,
  hideFromCapture: true,
  videoDir: null,
  imageDir: null,
  lastSourceType: 'screen',
  recQuality: 'balanced',
  lastQa: null,
  qaQuick: false,
  qaPerPage: 2,
  qaTester: '',
  qaEnv: '',
  toolbarMode: 'full', // 'full' | 'mini' (small floating button that expands on click)
  toolbarButtons: { record: true, region: true, full: true, qa: true }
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
  '.png': 'image/png', '.wasm': 'application/wasm', '.tflite': 'application/octet-stream', '.binarypb': 'application/octet-stream', '.data': 'application/octet-stream', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.flac': 'audio/flac',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp'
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
let recording = { active: false, paused: false, fd: null, tmpPath: null, ext: 'mp4', sourceId: null, systemAudio: false, camFd: null, camTmp: null };
let camBubbleWin = null;

function uiUrl(page) { return `${ORIGIN}/ui/${page}`; }

function baseWebPrefs(extra = {}) {
  return {
    preload: path.join(__dirname, 'preload.js'),
    contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false,
    ...extra
  };
}

function createToolbar() {
  const mini = settings.toolbarMode === 'mini';
  const W = mini ? 46 : 370, H = mini ? 46 : 46;
  const wa = screen.getPrimaryDisplay().workArea;
  let pos = settings.toolbarPos;
  const onScreen = pos && screen.getAllDisplays().some(d => pos.x >= d.bounds.x - 50 && pos.x < d.bounds.x + d.bounds.width && pos.y >= d.bounds.y - 10 && pos.y < d.bounds.y + d.bounds.height);
  if (!onScreen) pos = { x: Math.round(wa.x + (wa.width - W) / 2), y: wa.y + 12 };
  toolbarWin = new BrowserWindow({
    ...OVERLAY, x: pos.x, y: pos.y, width: W, height: H, frame: false, transparent: true, resizable: false,
    maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true,
    hasShadow: false, show: false, title: APP_NAME, icon: ICON,
    webPreferences: baseWebPrefs({ backgroundThrottling: false })
  });
  toolbarWin.setAlwaysOnTop(true, 'screen-saver');
  toolbarWin.setVisibleOnAllWorkspaces(true, IS_MAC ? { visibleOnFullScreen: true, skipTransformProcessType: true } : undefined);
  applyContentProtection();
  initPayloads.set(toolbarWin.webContents.id, { toolbarMode: settings.toolbarMode, toolbarButtons: settings.toolbarButtons });
  toolbarWin.loadURL(uiUrl('toolbar.html'));
  toolbarWin.once('ready-to-show', () => toolbarWin.showInactive());
  toolbarWin.on('moved', () => { const [x, y] = toolbarWin.getPosition(); settings.toolbarPos = { x, y }; saveSettings(); });
  toolbarWin.on('closed', () => { toolbarWin = null; });
}

// Toolbar style/content changed (mini vs full, which buttons) - rebuild the window so its
// initial size and init payload match the new settings.
function recreateToolbar() {
  if (!toolbarWin) return;
  const wasVisible = toolbarWin.isVisible();
  toolbarWin.destroy();
  createToolbar();
  if (!wasVisible) toolbarWin.once('ready-to-show', () => toolbarWin.hide());
}

function applyContentProtection() {
  // Keeps the toolbar itself out of recordings and screenshots (Windows 10 2004+). On macOS recent capture APIs
  // may still show it, so screenshots hide the toolbar explicitly there (see withToolbarHidden).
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

// Camera track recorded next to a video: Recording_X.camera.webm + Recording_X.camera.json (sync offset, initial layout)
function cameraFor(videoPath) {
  const base = videoPath.replace(/\.[^.\\/]+$/, '');
  const file = base + '.camera.webm';
  if (!fs.existsSync(file)) return null;
  let meta = {}; try { meta = JSON.parse(fs.readFileSync(base + '.camera.json', 'utf8')); } catch { }
  return { url: `${ORIGIN}/media/${registerMedia(file)}`, offset: Number(meta.offset) || 0, defaults: meta.defaults || {} };
}

function openVideoEditor(filePath, durationHint, recordedVoice) {
  const id = registerMedia(filePath);
  return openWindow('video-editor.html', {
    camera: cameraFor(filePath),
    mediaUrl: `${ORIGIN}/media/${id}`, path: filePath, name: path.basename(filePath), durationHint: durationHint || 0,
    recordedVoice: recordedVoice || null // voice preset used while recording (null = unknown / no mic)
  }, { title: `${APP_NAME} – Video editor – ${path.basename(filePath)}`, maximize: true });
}

function openImageEditor(dataUrl, name) {
  return openWindow('image-editor.html', { dataUrl, name: name || `Screenshot_${stamp()}.png`, qaActive: !!qa },
    { title: `${APP_NAME} – Image editor`, maximize: true });
}

// ---------------------------------------------------------------- recording
function openPicker() {
  if (recording.active) return;
  if (pickerWin) { pickerWin.focus(); return; }
  pickerWin = new BrowserWindow({
    width: 900, height: 720, resizable: true, minimizable: false, maximizable: false,
    title: `${APP_NAME} – New recording`, icon: ICON, show: false, backgroundColor: '#1b1d23', autoHideMenuBar: true,
    alwaysOnTop: true, webPreferences: baseWebPrefs()
  });
  pickerWin.setMenu(null);
  initPayloads.set(pickerWin.webContents.id, { settings: pick(settings, ['mic', 'micDeviceId', 'systemAudio', 'countdown', 'lastSourceType', 'recQuality', 'voicePreset', 'micBoost', 'autoLevel', 'camera', 'cameraDeviceId', 'camLayout', 'camPos', 'camShape', 'camSize', 'camMirror']), systemAudioSupported: IS_WIN });
  pickerWin.loadURL(uiUrl('picker.html'));
  pickerWin.once('ready-to-show', () => pickerWin.show());
  pickerWin.on('closed', () => { pickerWin = null; });
}

function openCamBubble() {
  closeCamBubble();
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()), wa = display.workArea;
  const D = { s: 150, m: 190, l: 240 }[settings.camSize] || 190, m = 24;
  const right = settings.camPos.includes('r'), bottom = settings.camPos.includes('b');
  const w = settings.camShape === 'circle' ? D : Math.round(D * 4 / 3), h = D;
  camBubbleWin = new BrowserWindow({
    ...OVERLAY,
    x: right ? wa.x + wa.width - w - m : wa.x + m, y: bottom ? wa.y + wa.height - h - m : wa.y + m, width: w, height: h,
    frame: false, transparent: true, resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
    skipTaskbar: true, alwaysOnTop: true, hasShadow: false, focusable: false, show: false, title: `${APP_NAME} camera`,
    webPreferences: baseWebPrefs({ backgroundThrottling: false })
  });
  camBubbleWin.setAlwaysOnTop(true, 'screen-saver');
  if (IS_MAC) camBubbleWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  camBubbleWin.setContentProtection(true);
  initPayloads.set(camBubbleWin.webContents.id, pick(settings, ['cameraDeviceId', 'camShape', 'camMirror']));
  camBubbleWin.loadURL(uiUrl('camera-bubble.html'));
  camBubbleWin.once('ready-to-show', () => camBubbleWin && camBubbleWin.showInactive());
  camBubbleWin.on('closed', () => { camBubbleWin = null; });
}
function closeCamBubble() { if (camBubbleWin && !camBubbleWin.isDestroyed()) camBubbleWin.destroy(); camBubbleWin = null; }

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
  if (!screenAccessCheck()) { const err = new Error('Screen Recording permission is required'); err.silent = true; throw err; }
  return src.thumbnail;
}

async function withToolbarHidden(fn) {
  const wasVisible = toolbarWin && toolbarWin.isVisible();
  const protectedOk = settings.hideFromCapture && !IS_MAC; // macOS ScreenCaptureKit ignores content protection
  if (wasVisible && !protectedOk) { toolbarWin.hide(); await sleep(180); }
  try { return await fn(); } finally { if (wasVisible && !protectedOk && toolbarWin) toolbarWin.showInactive(); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function screenshotFull() {
  try {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const img = await withToolbarHidden(() => captureDisplayImage(display));
    const png = img.toPNG();
    if (qa) { handleQaCapture(png); return; }
    const file = path.join(imageDir(), `Screenshot_${stamp()}.png`);
    fs.writeFileSync(file, png);
    openImageEditor(img.toDataURL(), path.basename(file));
  } catch (e) { if (!e.silent) dialog.showErrorBox(APP_NAME, `Screenshot failed: ${e.message}`); }
}

async function screenshotRegion() {
  if (snipWin) return;
  try {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const img = await withToolbarHidden(() => captureDisplayImage(display));
    snipWin = new BrowserWindow({
      ...OVERLAY, ...display.bounds, frame: false, transparent: false, resizable: false, movable: false, skipTaskbar: true,
      alwaysOnTop: true, fullscreenable: false, show: false, backgroundColor: '#000000', hasShadow: false, enableLargerThanScreen: true,
      webPreferences: baseWebPrefs()
    });
    snipWin.setAlwaysOnTop(true, 'screen-saver');
    if (IS_MAC) snipWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    initPayloads.set(snipWin.webContents.id, { dataUrl: img.toDataURL(), scale: display.scaleFactor || 1 });
    snipWin.loadURL(uiUrl('snip.html'));
    snipWin.once('ready-to-show', () => { snipWin.setBounds(display.bounds); snipWin.show(); snipWin.focus(); });
    snipWin.on('closed', () => { snipWin = null; });
  } catch (e) { snipWin = null; if (!e.silent) dialog.showErrorBox(APP_NAME, `Screenshot failed: ${e.message}`); }
}

// ---------------------------------------------------------------- QA session (screenshots -> Word)
let qa = null, qaCaptureWin = null, qaSetupWin = null, qaLastError = null;
const qaPending = new Map(); // webContents.id of a details modal -> { png, editorWcId }

function qaState(flash) {
  toolbarSend('qa:state', {
    active: !!qa, count: qa ? qa.count : 0, page: qa ? Math.max(1, qa.pageInfo().length) : 0,
    title: qa ? qa.title : '', error: qaLastError, flash: flash || null, quick: !!settings.qaQuick
  });
}

async function qaRebuild() {
  const s = qa; if (!s) return;
  const r = await s.rebuild();
  if (qa === s) {
    qaLastError = r.ok ? null : (r.locked ? 'Word file is open – close it; ClipNote will retry on the next capture' : 'Could not write report: ' + ((r.error && r.error.message) || 'unknown error'));
    qaState();
  }
}

function startQa(session) {
  qa = session; qaLastError = null;
  settings.lastQa = session.docxPath; saveSettings();
  if (!toolbarWin) createToolbar(); else toolbarWin.showInactive();
  qaState(`QA session started – ${session.count} screenshot(s)`);
  qaRebuild();
}

function handleQaCapture(png, editorWcId) {
  if (!qa) return;
  if (settings.qaQuick && !editorWcId) { // quick mode: no prompt, auto-number the step, default page
    const f = { testCase: qa.last.testCase, step: 'Step ' + qa.nextStepFor(qa.last.testCase), status: 'info' };
    const entry = qa.addEntry(png, f, qa.defaultPage());
    qaState(`Saved #${qa.count} → page ${entry.page}`); qaRebuild(); return;
  }
  openQaCapture(png, editorWcId);
}

function openQaCapture(png, editorWcId) {
  if (qaCaptureWin && !qaCaptureWin.isDestroyed()) { qaPending.delete(qaCaptureWin.webContents.id); qaCaptureWin.destroy(); }
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()), wa = display.workArea;
  const W = 680, H = Math.min(700, wa.height - 30);
  const win = new BrowserWindow({
    width: W, height: H, x: wa.x + Math.round((wa.width - W) / 2), y: wa.y + Math.round((wa.height - H) / 2),
    title: `${APP_NAME} – Add to Word`, icon: ICON, show: false, backgroundColor: '#1b1d23', autoHideMenuBar: true,
    alwaysOnTop: true, minimizable: false, maximizable: false, webPreferences: baseWebPrefs()
  });
  win.setMenu(null); qaCaptureWin = win;
  const wcId = win.webContents.id;
  qaPending.set(wcId, { png, editorWcId });
  const thumb = nativeImage.createFromBuffer(png);
  const size = thumb.getSize();
  const preview = size.width > 900 ? thumb.resize({ width: 900 }) : thumb;
  initPayloads.set(wcId, {
    preview: preview.toDataURL(), imgW: size.width, imgH: size.height, title: qa.title, perPage: qa.perPage,
    pages: qa.pageInfo(), defaultPage: qa.defaultPage(), testCase: qa.last.testCase || '', quick: !!settings.qaQuick,
    nextStep: qa.nextStepFor(qa.last.testCase), count: qa.count
  });
  win.on('closed', () => { initPayloads.delete(wcId); qaPending.delete(wcId); if (qaCaptureWin === win) qaCaptureWin = null; });
  win.loadURL(uiUrl('qa-capture.html'));
  win.once('ready-to-show', () => { win.show(); win.focus(); });
}

function openQaSetup() {
  if (qaSetupWin && !qaSetupWin.isDestroyed()) { qaSetupWin.focus(); return; }
  const win = new BrowserWindow({
    width: 560, height: 560, title: `${APP_NAME} – New QA session`, icon: ICON, show: false, backgroundColor: '#1b1d23',
    autoHideMenuBar: true, alwaysOnTop: true, minimizable: false, maximizable: false, webPreferences: baseWebPrefs()
  });
  win.setMenu(null); qaSetupWin = win;
  const defaultPath = path.join(app.getPath('documents'), APP_NAME, `QA_Evidence_${stamp().slice(0, 10)}.docx`);
  initPayloads.set(win.webContents.id, {
    title: 'QA test execution', tester: settings.qaTester || os.userInfo().username || '', environment: settings.qaEnv || '',
    perPage: settings.qaPerPage || 2, filePath: defaultPath
  });
  win.on('closed', () => { qaSetupWin = null; });
  win.loadURL(uiUrl('qa-setup.html'));
  win.once('ready-to-show', () => { win.show(); win.focus(); });
}

async function qaOpenSessionDialog() {
  const r = await dialog.showOpenDialog({
    defaultPath: path.join(app.getPath('documents'), APP_NAME), properties: ['openFile'],
    filters: [{ name: 'ClipNote QA report', extensions: ['docx', 'json'] }]
  });
  if (r.canceled || !r.filePaths[0]) return;
  qaResume(r.filePaths[0]);
}
function qaResume(p) {
  try { startQa(QaSession.load(p)); }
  catch (e) { dialog.showErrorBox(APP_NAME, `Could not open that QA session.\nOnly reports created by ClipNote (with their .clipnote-qa.json file next to them) can be continued.\n\n${e.message}`); }
}

function qaMenuItems() {
  if (!qa) {
    const items = [{ label: 'Start new QA session (screenshots → Word)…', click: openQaSetup }];
    if (settings.lastQa && fs.existsSync(sidecarOf(settings.lastQa))) items.push({ label: `Resume last: ${path.basename(settings.lastQa)}`, click: () => qaResume(settings.lastQa) });
    items.push({ label: 'Open QA session…', click: qaOpenSessionDialog });
    return items;
  }
  return [
    { label: `QA session: ${qa.title} (${qa.count} screenshot${qa.count === 1 ? '' : 's'})`, enabled: false },
    withKey('Capture region → Word', 'S', { click: screenshotRegion }),
    withKey('Capture full screen → Word', 'F', { click: screenshotFull }),
    { type: 'separator' },
    { label: 'Quick mode (no details prompt)', type: 'checkbox', checked: !!settings.qaQuick, click: (mi) => { settings.qaQuick = mi.checked; saveSettings(); qaState(); } },
    {
      label: 'Screenshots per page', submenu: [1, 2, 3].map(n => ({
        label: String(n), type: 'radio', checked: qa.perPage === n,
        click: () => { qa.setPerPage(n); settings.qaPerPage = n; saveSettings(); qaState(); qaRebuild(); }
      }))
    },
    { label: 'Undo last screenshot', enabled: qa.count > 0, click: () => { const e = qa.removeLast(); if (e) { qaState(`Removed #${e.id}`); qaRebuild(); } } },
    { type: 'separator' },
    { label: 'Open Word document', click: async () => { await qaRebuild(); const err = await shell.openPath(qa.docxPath); if (err) dialog.showErrorBox(APP_NAME, err); } },
    { label: 'Show in folder', click: () => shell.showItemInFolder(qa.docxPath) },
    { type: 'separator' },
    { label: 'End QA session', click: async () => { const s = qa; await s.rebuild(); qa = null; qaLastError = null; qaState(); shell.showItemInFolder(s.docxPath); } }
  ];
}

function toggleToolbarButton(key) {
  const btns = { ...settings.toolbarButtons, [key]: !settings.toolbarButtons[key] };
  if (!btns.record && !btns.region && !btns.full && !btns.qa) return; // keep at least one button visible
  settings.toolbarButtons = btns; saveSettings(); recreateToolbar();
}


// ---------------------------------------------------------------- draw on screen
// drawWin: transparent full-screen layer over one display. It is NOT hidden from capture, so ink, text, spotlight
// and zoom are recorded. drawPanelWin: the floating tool panel, hidden from capture (Windows; macOS capture ignores it).
let drawWin = null, drawPanelWin = null;
const drawState = { tool: 'pen', color: '#ef4444', size: 'm', fade: false, board: '', layout: 'vertical' };
let drawPanelPlaced = ''; // layout the panel was last positioned for; re-placed when the layout changes
const DRAW_TOOLS = ['pointer', 'pen', 'highlighter', 'line', 'arrow', 'rect', 'ellipse', 'text', 'blur', 'laser', 'spotlight', 'zoom'];
const PASS_THROUGH = ['pointer', 'laser', 'spotlight']; // the apps underneath keep getting the clicks
function drawSend(ch, d) { for (const w of [drawWin, drawPanelWin]) if (w && !w.isDestroyed()) w.webContents.send(ch, d); }
function applyDrawMode() {
  if (!drawWin || drawWin.isDestroyed()) return;
  const pass = PASS_THROUGH.includes(drawState.tool);
  drawWin.setIgnoreMouseEvents(pass, { forward: true }); // forward: mouse moves still reach the page (laser, spotlight)
  if (!pass) focusDrawLayer(); // keys (shortcuts, typing text) go to the drawing layer
  keepToolsOnTop();
}
// The layer is a non-activating panel on macOS (so it can float over full-screen apps), which never takes the keyboard
// from the app in front by itself: make ClipNote the active app first, then make the layer the key window.
function focusDrawLayer() {
  if (!drawWin || drawWin.isDestroyed()) return;
  if (IS_MAC) app.focus({ steal: true });
  drawWin.focus(); drawWin.webContents.focus();
}
function keepToolsOnTop() { if (IS_MAC) return; for (const w of [toolbarWin, drawPanelWin]) if (w && !w.isDestroyed()) w.moveTop(); }
function openDraw() {
  if (drawWin) { drawWin.showInactive(); drawPanelWin && drawPanelWin.showInactive(); applyDrawMode(); return; }
  drawState.layout = settings.drawPanelLayout === 'horizontal' ? 'horizontal' : 'vertical'; drawPanelPlaced = '';
  const anchor = toolbarWin && toolbarWin.isVisible() ? toolbarWin.getBounds() : null;
  const display = anchor ? screen.getDisplayMatching(anchor) : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  drawWin = new BrowserWindow({
    ...OVERLAY, ...display.bounds, frame: false, transparent: true, resizable: false, movable: false, minimizable: false, maximizable: false,
    fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, enableLargerThanScreen: true, show: false, title: `${APP_NAME} drawing`,
    webPreferences: baseWebPrefs({ backgroundThrottling: false })
  });
  drawWin.setAlwaysOnTop(true, 'pop-up-menu'); // above apps and the menu bar, below the toolbar and the tool panel
  if (IS_MAC) drawWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  initPayloads.set(drawWin.webContents.id, { state: drawState });
  drawWin.loadURL(uiUrl('draw.html'));
  drawWin.once('ready-to-show', () => { if (!drawWin) return; drawWin.setBounds(display.bounds); drawWin.showInactive(); applyDrawMode(); });
  drawWin.on('closed', () => { drawWin = null; closeDraw(); });

  const wa = display.workArea;
  // starts near the vertical panel's real size; draw:panelSize then fits it exactly
  drawPanelWin = new BrowserWindow({
    ...OVERLAY, x: wa.x + 12, y: wa.y + Math.max(0, Math.round(wa.height / 2 - 230)), width: 88, height: Math.min(460, wa.height), frame: false, transparent: true, resizable: false,
    maximizable: false, minimizable: false, fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, show: false, title: `${APP_NAME} drawing tools`,
    webPreferences: baseWebPrefs()
  });
  drawPanelWin.setAlwaysOnTop(true, 'screen-saver', 1);
  drawPanelWin.setContentProtection(true);
  if (IS_MAC) drawPanelWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  initPayloads.set(drawPanelWin.webContents.id, { state: drawState });
  drawPanelWin.loadURL(uiUrl('draw-panel.html'));
  drawPanelWin.once('ready-to-show', () => { if (drawPanelWin) { drawPanelWin.showInactive(); keepToolsOnTop(); } });
  drawPanelWin.on('closed', () => { drawPanelWin = null; closeDraw(); });
  toolbarSend('draw:active', true);
}
function closeDraw() {
  const a = drawWin, b = drawPanelWin; drawWin = null; drawPanelWin = null;
  for (const w of [a, b]) if (w && !w.isDestroyed()) w.destroy();
  toolbarSend('draw:active', false);
}
function toggleDraw(on) { if (on === false || (on !== true && drawWin)) closeDraw(); else openDraw(); }

// ---------------------------------------------------------------- menus / tray
function buildMenu() {
  return Menu.buildFromTemplate([
    withKey('Start / stop recording', 'R', { click: toggleRecord }),
    withKey('Pause / resume', 'P', { enabled: recording.active, click: () => toolbarSend('rec:command', 'pause') }),
    { type: 'separator' },
    withKey('Region screenshot', 'S', { click: screenshotRegion }),
    withKey('Full-screen screenshot', 'F', { click: screenshotFull }),
    withKey(drawWin ? 'Stop drawing on screen' : 'Draw on screen', 'D', { click: () => toggleDraw() }),
    { type: 'separator' },
    ...qaMenuItems(),
    { type: 'separator' },
    { label: 'Open video to edit…', click: openVideoDialog },
    { label: 'Open image to edit…', click: openImageDialog },
    { label: 'Open recordings folder', click: () => shell.openPath(videoDir()) },
    { label: 'Open screenshots folder', click: () => shell.openPath(imageDir()) },
    { type: 'separator' },
    { label: 'Change recordings folder…', click: () => chooseDir('videoDir') },
    { label: 'Change screenshots folder…', click: () => chooseDir('imageDir') },
    { type: 'separator' },
    {
      label: 'Toolbar style', submenu: [
        { label: 'Full toolbar (default)', type: 'radio', checked: settings.toolbarMode !== 'mini', click: () => { settings.toolbarMode = 'full'; saveSettings(); recreateToolbar(); } },
        { label: 'Compact floating button', type: 'radio', checked: settings.toolbarMode === 'mini', click: () => { settings.toolbarMode = 'mini'; saveSettings(); recreateToolbar(); } },
        { type: 'separator' },
        {
          label: 'Customize buttons', submenu: [
            { label: 'Record', type: 'checkbox', checked: settings.toolbarButtons.record !== false, click: () => toggleToolbarButton('record') },
            { label: 'Snip (region screenshot)', type: 'checkbox', checked: settings.toolbarButtons.region !== false, click: () => toggleToolbarButton('region') },
            { label: 'Screen (full screenshot)', type: 'checkbox', checked: settings.toolbarButtons.full !== false, click: () => toggleToolbarButton('full') },
            { label: 'QA session', type: 'checkbox', checked: settings.toolbarButtons.qa !== false, click: () => toggleToolbarButton('qa') }
          ]
        }
      ]
    },
    {
      label: 'Hide toolbar from recordings', type: 'checkbox', checked: !!settings.hideFromCapture,
      click: (mi) => { settings.hideFromCapture = mi.checked; saveSettings(); applyContentProtection(); }
    },
    {
      label: IS_MAC ? 'Start at login' : 'Start with Windows', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin,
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
  let icon;
  if (IS_MAC) { // monochrome template image (trayTemplate@2x.png is picked up automatically) adapts to light/dark menu bars
    icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'trayTemplate.png'));
    icon.setTemplateImage(true);
  } else icon = nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip(IS_MAC ? APP_NAME : `${APP_NAME} – click to show toolbar`);
  // macOS convention: the menu-bar icon opens the menu (it has "Show toolbar"); Windows: click shows the toolbar.
  tray.on('click', () => { if (IS_MAC) tray.popUpContextMenu(buildMenu()); else if (!toolbarWin) createToolbar(); else toolbarWin.showInactive(); });
  tray.on('right-click', () => tray.popUpContextMenu(buildMenu()));
}

function registerHotkeys() {
  const keys = {
    [`${HK_MOD}+R`]: toggleRecord,
    [`${HK_MOD}+P`]: () => recording.active && toolbarSend('rec:command', 'pause'),
    [`${HK_MOD}+S`]: screenshotRegion,
    [`${HK_MOD}+F`]: screenshotFull,
    [`${HK_MOD}+D`]: () => toggleDraw()
  };
  for (const [k, fn] of Object.entries(keys)) { try { globalShortcut.register(k, fn); } catch { /* key in use */ } }
}

// ---------------------------------------------------------------- macOS privacy permissions
let lastPermPrompt = 0;
function openPrivacyPane(pane) { shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?Privacy_${pane}`).catch(() => { }); }
async function permissionHelp(what, pane, detail) {
  if (Date.now() - lastPermPrompt < 4000) return; lastPermPrompt = Date.now();
  const r = await dialog.showMessageBox({
    type: 'warning', title: APP_NAME, message: `ClipNote needs ${what} permission`, buttons: ['Open System Settings', 'Not now'], defaultId: 0, cancelId: 1,
    detail: `${detail}\n\nIn System Settings → Privacy & Security → ${({ ScreenCapture: 'Screen & System Audio Recording', Microphone: 'Microphone', Camera: 'Camera' })[pane] || pane}, switch ClipNote on, then quit and reopen ClipNote.`
  });
  if (r.response === 0) openPrivacyPane(pane);
}
// Screen Recording status is only reliable after the first capture attempt (which makes macOS show its prompt).
function screenAccessCheck() {
  if (!IS_MAC) return true;
  if (systemPreferences.getMediaAccessStatus('screen') === 'granted') return true;
  permissionHelp('Screen Recording', 'ScreenCapture', 'Without it, recordings and screenshots show only the desktop wallpaper or nothing at all.');
  return false;
}
async function cameraAccessCheck() {
  if (!IS_MAC) return true;
  const st = systemPreferences.getMediaAccessStatus('camera');
  if (st === 'not-determined') { try { return await systemPreferences.askForMediaAccess('camera'); } catch { return false; } }
  if (st === 'granted') return true;
  permissionHelp('Camera', 'Camera', 'Your recording will not include your camera until you allow it.');
  return false;
}
async function micAccessCheck() {
  if (!IS_MAC) return true;
  const st = systemPreferences.getMediaAccessStatus('microphone');
  if (st === 'not-determined') { try { return await systemPreferences.askForMediaAccess('microphone'); } catch { return false; } }
  if (st === 'granted') return true;
  permissionHelp('Microphone', 'Microphone', 'Your recording will have no voice-over until you allow it.');
  return false;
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
  on('draw:toggle', (e, on) => toggleDraw(on));
  on('draw:set', (e, patch) => {
    if (!patch || typeof patch !== 'object') return;
    if (DRAW_TOOLS.includes(patch.tool)) drawState.tool = patch.tool;
    if (typeof patch.color === 'string' && /^#[0-9a-f]{6}$/i.test(patch.color)) drawState.color = patch.color;
    if (['s', 'm', 'l'].includes(patch.size)) drawState.size = patch.size;
    if (typeof patch.fade === 'boolean') drawState.fade = patch.fade;
    if (['', 'white', 'black'].includes(patch.board)) drawState.board = patch.board;
    if (['horizontal', 'vertical'].includes(patch.layout) && patch.layout !== drawState.layout) { drawState.layout = settings.drawPanelLayout = patch.layout; saveSettings(); }
    drawSend('draw:state', { ...drawState }); applyDrawMode();
  });
  handle('draw:focus', () => { focusDrawLayer(); return true; });
  on('draw:command', (e, c) => { if (['undo', 'clear', 'zoomOut'].includes(c) && drawWin) drawWin.webContents.send('draw:command', c); });
  on('draw:panelSize', (e, { w, h }) => {
    if (!drawPanelWin || !drawWin) return;
    const b = drawPanelWin.getBounds(), wa = screen.getDisplayMatching(drawWin.getBounds()).workArea;
    // a vertical panel taller than the screen (small screens, 150% scaling) would hide the bottom buttons: go horizontal
    if (drawState.layout === 'vertical' && h > wa.height - 8) { drawState.layout = 'horizontal'; drawSend('draw:state', { ...drawState }); return; }
    const W = Math.min(Math.round(w), wa.width - 8), H = Math.min(Math.round(h), wa.height - 8);
    let x = b.x, y = b.y;
    if (drawPanelPlaced !== drawState.layout) { // first show or layout switched: dock it
      drawPanelPlaced = drawState.layout;
      if (drawState.layout === 'horizontal') { x = wa.x + Math.round((wa.width - W) / 2); y = wa.y + wa.height - H - 12; }
      else { x = wa.x + 12; y = wa.y + Math.round((wa.height - H) / 2); }
    }
    x = Math.max(wa.x, Math.min(x, wa.x + wa.width - W)); y = Math.max(wa.y, Math.min(y, wa.y + wa.height - H));
    drawPanelWin.setBounds({ x, y, width: W, height: H });
    drawPanelWin.webContents.invalidate(); // transparent windows on Windows can keep an empty surface after a resize: repaint
    if (!drawPanelWin.isVisible()) { drawPanelWin.showInactive(); keepToolsOnTop(); }
  });
  // a still of the display for the zoom tool, with the ink on it but without the tool panel / toolbar
  handle('draw:snapshot', async () => {
    if (!drawWin) return null;
    const display = screen.getDisplayMatching(drawWin.getBounds());
    const hidePanel = IS_MAC && drawPanelWin; if (hidePanel) drawPanelWin.setOpacity(0);
    try { await sleep(IS_MAC ? 0 : 60); const img = await withToolbarHidden(() => captureDisplayImage(display)); return img.toDataURL(); }
    finally { if (hidePanel && drawPanelWin) drawPanelWin.setOpacity(1); }
  });

  on('toolbar:hide', () => toolbarWin && toolbarWin.hide());
  on('toolbar:resize', (e, { w, h }) => {
    if (!toolbarWin) return;
    const [curX, curY] = toolbarWin.getPosition();
    const W = Math.max(36, Math.min(800, Math.round(w))), H = Math.max(36, Math.min(200, Math.round(h)));
    // Windows ignores setBounds on a non-resizable window; on macOS toggling it re-applies the panel style mask (and logs a warning)
    if (!IS_MAC) toolbarWin.setResizable(true);
    toolbarWin.setBounds({ x: curX, y: curY, width: W, height: H });
    if (!IS_MAC) toolbarWin.setResizable(false);
  });

  // picker
  handle('sources:list', async () => {
    const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 }, fetchWindowIcons: false });
    if (IS_MAC) screenAccessCheck();
    const own = new Set(BrowserWindow.getAllWindows().map(w => w.getMediaSourceId()));
    return sources.filter(s => !own.has(s.id) && s.name !== APP_NAME).map(s => ({
      id: s.id, name: s.name, type: s.id.startsWith('screen') ? 'screen' : 'window', thumb: s.thumbnail.isEmpty() ? null : s.thumbnail.toDataURL()
    }));
  });
  on('picker:start', async (e, opts) => {
    settings.mic = !!opts.mic; settings.micDeviceId = opts.micDeviceId || 'default';
    settings.voicePreset = ['off', 'natural', 'studio'].includes(opts.voicePreset) ? opts.voicePreset : 'natural';
    settings.micBoost = Math.max(0, Math.min(18, Number(opts.micBoost) || 0)); settings.autoLevel = !!opts.autoLevel;
    settings.systemAudio = IS_WIN && !!opts.systemAudio; settings.countdown = !!opts.countdown;
    settings.camera = !!opts.camera; settings.cameraDeviceId = opts.cameraDeviceId || 'default';
    settings.camLayout = ['bubble', 'side'].includes(opts.camLayout) ? opts.camLayout : 'bubble';
    settings.camPos = ['br', 'bl', 'tr', 'tl'].includes(opts.camPos) ? opts.camPos : 'br';
    settings.camShape = ['circle', 'rounded', 'rect'].includes(opts.camShape) ? opts.camShape : 'circle';
    settings.camSize = ['s', 'm', 'l'].includes(opts.camSize) ? opts.camSize : 'm';
    settings.camMirror = opts.camMirror !== false;
    settings.lastSourceType = opts.sourceType || 'screen';
    settings.recQuality = ['high', 'balanced', 'small'].includes(opts.quality) ? opts.quality : 'balanced'; saveSettings();
    recording.sourceId = opts.sourceId; recording.systemAudio = settings.systemAudio;
    if (pickerWin) pickerWin.close();
    if (!toolbarWin) createToolbar();
    toolbarWin.showInactive();
    if (settings.mic) await micAccessCheck();
    if (settings.camera) await cameraAccessCheck();
    toolbarSend('rec:begin', { mic: settings.mic, micDeviceId: settings.micDeviceId, systemAudio: settings.systemAudio, countdown: settings.countdown, quality: settings.recQuality, voicePreset: settings.voicePreset, micBoost: settings.micBoost, autoLevel: settings.autoLevel,
      camera: settings.camera, cameraDeviceId: settings.cameraDeviceId });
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
  handle('cam:open', () => {
    closeCamFile(true);
    recording.camTmp = path.join(videoDir(), `.camera_${stamp()}.webm.part`);
    recording.camFd = fs.openSync(recording.camTmp, 'w');
    return true;
  });
  on('cam:chunk', (e, buf) => { if (recording.camFd !== null && buf) fs.writeSync(recording.camFd, Buffer.from(buf)); });
  on('cam:bubble', (e, show) => { if (show) openCamBubble(); else closeCamBubble(); });
  handle('rec:finish', (e, { discard, duration, camera }) => {
    const tmp = recording.tmpPath; closeRecFile(); recording.active = false; recording.paused = false;
    closeCamBubble(); closeDraw(); // the recording is over (not just paused): put the drawing tools away
    const camTmp = recording.camTmp; closeCamFile(false);
    if (!tmp) { if (camTmp) try { fs.unlinkSync(camTmp); } catch { } return null; }
    if (discard) { try { fs.unlinkSync(tmp); } catch { } if (camTmp) try { fs.unlinkSync(camTmp); } catch { } return null; }
    const final = path.join(videoDir(), `Recording_${stamp()}.${recording.ext}`);
    fs.renameSync(tmp, final);
    if (camTmp) {
      const base = final.replace(/\.[^.]+$/, '');
      try {
        if (camera && fs.statSync(camTmp).size > 0) {
          fs.renameSync(camTmp, base + '.camera.webm');
          fs.writeFileSync(base + '.camera.json', JSON.stringify({
            version: 1, offset: Number(camera.offset) || 0,
            defaults: { layout: settings.camLayout, pos: settings.camPos, shape: settings.camShape, size: settings.camSize, mirror: settings.camMirror }
          }));
        } else fs.unlinkSync(camTmp);
      } catch (err) { console.error('camera track', err); }
    }
    openVideoEditor(final, duration, settings.mic ? settings.voicePreset : null);
    return final;
  });


  // QA session
  on('toolbar:qa', () => { if (toolbarWin) Menu.buildFromTemplate(qaMenuItems()).popup({ window: toolbarWin }); });
  handle('qa:chooseFile', async (e, defaultPath) => {
    const r = await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), { defaultPath, filters: [{ name: 'Word document', extensions: ['docx'] }], properties: ['createDirectory'] });
    return r.canceled ? null : r.filePath;
  });
  handle('qa:create', (e, o) => {
    try {
      let file = String(o.filePath || '').trim();
      if (!file) return { ok: false, error: 'Choose where to save the Word report.' };
      if (!/\.docx$/i.test(file)) file += '.docx';
      settings.qaTester = o.tester || ''; settings.qaEnv = o.environment || ''; settings.qaPerPage = Number(o.perPage) || 2; saveSettings();
      let session, resumed = false;
      if (fs.existsSync(sidecarOf(file))) { session = QaSession.load(file); resumed = true; if (o.perPage) session.setPerPage(o.perPage); }
      else if (fs.existsSync(file)) return { ok: false, error: 'A document with that name already exists and was not created by ClipNote. Pick a different name.' };
      else session = QaSession.create({ docxPath: file, title: o.title, tester: o.tester, environment: o.environment, perPage: o.perPage });
      const w = BrowserWindow.fromWebContents(e.sender); if (w) setImmediate(() => w.close());
      startQa(session);
      return { ok: true, resumed };
    } catch (err) { return { ok: false, error: err.message }; }
  });
  on('qa:setupCancel', (e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) w.close(); });

  handle('qa:save', (e, { fields, page, quick }) => {
    const pend = qaPending.get(e.sender.id);
    if (!pend || !qa) return { ok: false, error: 'The QA session is no longer active.' };
    const entry = qa.addEntry(pend.png, fields || {}, page);
    if (typeof quick === 'boolean') { settings.qaQuick = quick; saveSettings(); }
    const w = BrowserWindow.fromWebContents(e.sender);
    if (pend.editorWcId) { const ed = BrowserWindow.getAllWindows().find(x => !x.isDestroyed() && x.webContents.id === pend.editorWcId); if (ed) setImmediate(() => ed.close()); }
    qaPending.delete(e.sender.id);
    if (w) setImmediate(() => w.close());
    qaState(`Saved #${qa.count} → page ${entry.page}`); qaRebuild();
    return { ok: true, page: entry.page };
  });
  on('qa:cancel', (e) => { const w = BrowserWindow.fromWebContents(e.sender); if (w) w.close(); });
  on('qa:edit', (e) => { // annotate first, then add from the image editor
    const pend = qaPending.get(e.sender.id); if (!pend) return;
    const du = nativeImage.createFromBuffer(pend.png).toDataURL();
    const w = BrowserWindow.fromWebContents(e.sender); if (w) w.close();
    openImageEditor(du, `QA_${stamp()}.png`);
  });
  on('editor:addToQa', (e, dataUrl) => {
    if (!qa || !dataUrl) return;
    openQaCapture(nativeImage.createFromDataURL(dataUrl).toPNG(), e.sender.id);
  });

  // snip
  on('snip:done', (e, dataUrl) => {
    if (snipWin) snipWin.close();
    if (!dataUrl) return;
    if (qa) { handleQaCapture(nativeImage.createFromDataURL(dataUrl).toPNG()); return; }
    const name = `Screenshot_${stamp()}.png`;
    try { fs.writeFileSync(path.join(imageDir(), name), nativeImage.createFromDataURL(dataUrl).toPNG()); } catch { }
    openImageEditor(dataUrl, name);
  });

  // editors
  handle('image:copy', async (e, buf) => {
    // Electron removed the old sync clipboard.writeImage/readImage in favor of the
    // W3C-style ClipboardItem API (write/read are now async).
    const png = Buffer.from(buf);
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]);
    return true;
  });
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
  handle('clipboard:image', async () => {
    const items = await clipboard.read();
    for (const item of items) {
      const type = ['image/png', 'image/jpeg', 'image/bmp', 'image/gif'].find(t => item.types.includes(t));
      if (!type) continue;
      const blob = await item.getType(type);
      const buf = Buffer.from(await blob.arrayBuffer());
      return `data:${type};base64,${buf.toString('base64')}`;
    }
    return null;
  });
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
  // ---- extra audio on the video's timeline (music, voice-over). Files live next to the recording as
  // "<name>.audio-<id>.<ext>" so they stay with the project and only such files can be served back.
  const audioBase = (videoPath) => path.basename(videoPath).replace(/\.[^.]+$/, '');
  const audioAllowed = (videoPath, file) => isKnownMedia(videoPath) && typeof file === 'string' && path.dirname(file) === path.dirname(videoPath) && [audioBase(videoPath) + '.audio-', audioBase(videoPath) + '.clip-'].some(p => path.basename(file).startsWith(p)) && fs.existsSync(file);
  const kindOf = (file) => { const m = MIME[path.extname(file).toLowerCase()] || ''; return m.startsWith('audio/') ? 'audio' : m.startsWith('video/') ? 'video' : (m.startsWith('image/') && m !== 'image/svg+xml') ? 'image' : null; };
  const audioReply = (file) => ({ file, name: path.basename(file), kind: kindOf(file), url: `${ORIGIN}/media/${registerMedia(file)}` });
  // copy a user-chosen media file next to the recording, so the project keeps working if the original moves
  const importMedia = (videoPath, src) => {
    const ext = path.extname(src).toLowerCase(), kind = kindOf(src);
    if (!kind || !fs.existsSync(src) || !fs.statSync(src).isFile()) return null;
    const dest = path.join(path.dirname(videoPath), `${audioBase(videoPath)}.${kind === 'audio' ? 'audio' : 'clip'}-${Date.now().toString(36)}${ext}`);
    fs.copyFileSync(src, dest);
    return { ...audioReply(dest), label: path.basename(src) };
  };
  const PICK = { audio: ['Audio', ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'opus', 'flac']], video: ['Video', ['mp4', 'mov', 'webm', 'mkv']], image: ['Images', ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp']] };
  handle('media:pick', async (e, { videoPath, kind }) => {
    if (!isKnownMedia(videoPath) || !PICK[kind]) return null;
    const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { properties: ['openFile'], filters: [{ name: PICK[kind][0], extensions: PICK[kind][1] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    return importMedia(videoPath, r.filePaths[0]);
  });
  handle('media:import', (e, { videoPath, src }) => (isKnownMedia(videoPath) && typeof src === 'string' && path.isAbsolute(src)) ? importMedia(videoPath, src) : null);
  handle('audio:saveVoiceOver', (e, { videoPath, buf }) => {
    if (!isKnownMedia(videoPath) || !buf) return null;
    const dest = path.join(path.dirname(videoPath), `${audioBase(videoPath)}.audio-vo-${Date.now().toString(36)}.webm`);
    fs.writeFileSync(dest, Buffer.from(buf));
    return audioReply(dest);
  });
  handle('audio:register', (e, { videoPath, file }) => audioAllowed(videoPath, file) ? audioReply(file) : null);
  handle('mic:check', () => micAccessCheck());
  on('shell:show', (e, file) => file && shell.showItemInFolder(file));
  on('shell:openPath', (e, file) => file && shell.openPath(file));
}

function isKnownMedia(p) { for (const v of media.values()) if (v === p) return true; return false; }
function sanitize(n) { return String(n).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_'); }
function closeCamFile(remove) { if (recording.camFd !== null) { try { fs.closeSync(recording.camFd); } catch { } } if (remove && recording.camTmp) { try { fs.unlinkSync(recording.camTmp); } catch { } } recording.camFd = null; recording.camTmp = null; }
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
      if (recording.systemAudio && IS_WIN) res.audio = 'loopback';
      callback(res);
    } catch (e) { console.error(e); callback({}); }
  });

  app.on('web-contents-created', (_, wc) => {
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (ev, url) => { if (!url.startsWith(ORIGIN)) ev.preventDefault(); });
  });

  setupIpc();
  if (IS_MAC && app.dock) app.dock.setIcon(nativeImage.createFromPath(ICON));
  createToolbar();
  createTray();
  registerHotkeys();
});

app.on('window-all-closed', () => { /* keep running in the tray / menu bar on every platform */ });
app.on('activate', () => { if (app.isReady()) { if (!toolbarWin) createToolbar(); else toolbarWin.showInactive(); } }); // Dock icon click (macOS)
app.on('will-quit', () => { globalShortcut.unregisterAll(); closeCamFile(true); const tmp = recording.tmpPath; closeRecFile(); if (tmp) { try { fs.unlinkSync(tmp); } catch { } } });

// exported for the automated self-test only (test/selftest.js); not used at runtime
module.exports = { openPicker, openImageEditor, openVideoEditor, screenshotFull, startQa, handleQaCapture, openQaSetup, qaMenuItems, get qa() { return qa; }, get toolbarWin() { return toolbarWin; } };
