'use strict';
// Narrow, explicit bridge between the UI pages and the main process.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const listen = (ch) => (fn) => { const h = (_e, d) => fn(d); ipcRenderer.on(ch, h); return () => ipcRenderer.removeListener(ch, h); };

contextBridge.exposeInMainWorld('api', {
  platform: process.platform,
  getInit: () => ipcRenderer.invoke('init:get'),

  // toolbar
  toolbarMenu: () => ipcRenderer.send('toolbar:menu'),
  record: () => ipcRenderer.send('toolbar:record'),
  screenshotRegion: () => ipcRenderer.send('toolbar:region'),
  screenshotFull: () => ipcRenderer.send('toolbar:full'),
  hideToolbar: () => ipcRenderer.send('toolbar:hide'),
  resizeToolbar: (w, h) => ipcRenderer.send('toolbar:resize', { w, h }),
  onRecBegin: listen('rec:begin'),
  onRecCommand: listen('rec:command'),

  // draw on screen
  drawToggle: (on) => ipcRenderer.send('draw:toggle', on),
  drawSet: (patch) => ipcRenderer.send('draw:set', patch),
  drawCommand: (c) => ipcRenderer.send('draw:command', c),
  drawFocus: () => ipcRenderer.invoke('draw:focus'),
  drawSnapshot: () => ipcRenderer.invoke('draw:snapshot'),
  drawPanelSize: (w, h) => ipcRenderer.send('draw:panelSize', { w, h }),
  onDrawState: listen('draw:state'),
  onDrawCommand: listen('draw:command'),
  onDrawActive: listen('draw:active'),

  // picker
  listSources: () => ipcRenderer.invoke('sources:list'),
  startRecording: (opts) => ipcRenderer.send('picker:start', opts),
  cancelPicker: () => ipcRenderer.send('picker:cancel'),

  // recording stream
  recOpen: (ext) => ipcRenderer.invoke('rec:open', ext),
  recChunk: (buf) => ipcRenderer.send('rec:chunk', buf),
  recState: (s) => ipcRenderer.send('rec:state', s),
  recFinish: (o) => ipcRenderer.invoke('rec:finish', o),
  camOpen: () => ipcRenderer.invoke('cam:open'),
  camChunk: (buf) => ipcRenderer.send('cam:chunk', buf),
  camBubble: (show) => ipcRenderer.send('cam:bubble', !!show),

  // QA session (screenshots -> Word)
  qaMenu: () => ipcRenderer.send('toolbar:qa'),
  onQaState: listen('qa:state'),
  qaChooseFile: (d) => ipcRenderer.invoke('qa:chooseFile', d),
  qaCreate: (o) => ipcRenderer.invoke('qa:create', o),
  qaSetupCancel: () => ipcRenderer.send('qa:setupCancel'),
  qaSave: (o) => ipcRenderer.invoke('qa:save', o),
  qaCancel: () => ipcRenderer.send('qa:cancel'),
  qaEdit: () => ipcRenderer.send('qa:edit'),
  addToQa: (dataUrl) => ipcRenderer.send('editor:addToQa', dataUrl),

  // snip
  snipDone: (dataUrl) => ipcRenderer.send('snip:done', dataUrl),

  // editors
  copyImage: (buf) => ipcRenderer.invoke('image:copy', buf),
  saveImage: (o) => ipcRenderer.invoke('image:save', o),
  pickImage: () => ipcRenderer.invoke('image:pick'),
  clipboardImage: () => ipcRenderer.invoke('clipboard:image'),
  openImageEditor: (dataUrl, name) => ipcRenderer.send('editor:openImage', dataUrl, name),
  exportPath: (o) => ipcRenderer.invoke('video:exportPath', o),
  writeVideo: (o) => ipcRenderer.invoke('video:write', o),
  loadProject: (p) => ipcRenderer.invoke('project:load', p),
  saveProject: (o) => ipcRenderer.invoke('project:save', o),
  audioSaveVoiceOver: (o) => ipcRenderer.invoke('audio:saveVoiceOver', o),
  audioRegister: (o) => ipcRenderer.invoke('audio:register', o),
  mediaPick: (o) => ipcRenderer.invoke('media:pick', o),
  mediaImport: (o) => ipcRenderer.invoke('media:import', o),
  pathForFile: (f) => { try { return webUtils.getPathForFile(f); } catch { return ''; } },
  micCheck: () => ipcRenderer.invoke('mic:check'),
  showInFolder: (f) => ipcRenderer.send('shell:show', f),
  openPath: (f) => ipcRenderer.send('shell:openPath', f)
});
