# ClipNote – summary for IT / security review

**Purpose:** internal productivity tool for engineers and QA to record the screen, take screenshots, annotate them and attach them to bug tickets.

## Footprint
| Item | Detail |
|---|---|
| Install scope | Per-user. `%LOCALAPPDATA%\Programs\ClipNote` (installer) or any folder (portable zip). |
| Admin rights | **None.** Manifest `asInvoker`; installer uses `RequestExecutionLevel user`. |
| Registry | HKCU only: uninstall entry; optional `HKCU\…\Run` value if the user enables "Start with Windows". |
| Services / drivers / kernel components | None. No scheduled tasks, no browser extensions. |
| Files written | `Videos\ClipNote`, `Pictures\ClipNote` (user-changeable), `%APPDATA%\ClipNote\settings.json`, `<video>.clipnote.json` edit files, and `<video>.camera.webm` / `.camera.json` when the optional camera is used. |
| Uninstall | *Settings → Apps → ClipNote*, or delete the portable folder. User's recordings are kept. |

## Network & data
- **No network access.** All outbound requests are blocked inside the app (`session.webRequest` allows only the app's internal `clipnote://` scheme, `data:` and `blob:`).
- No telemetry, analytics, crash reporting, auto-update or cloud upload. Nothing leaves the machine unless the user attaches a file somewhere themselves.
- Microphone/screen capture only starts after the user clicks *Record* and picks a source; a countdown and a visible red timer show while recording.
- **Camera (optional, off by default):** used only when the user ticks *Camera* in the recording setup. The webcam is recorded to a local file next to the recording (`<recording>.camera.webm`) and is never uploaded. Camera access is governed by the operating system's per-user privacy setting; no admin rights or drivers are needed.
- The QA-to-Word feature only writes files the user chooses (default `Documents\\ClipNote`); it does not need Word installed and does not automate Word.
- Video editor imports (music, voice-overs, inserted clips) are only files the user picks or drags in; they are copied next to the recording (`<recording>.audio-*`, `<recording>.clip-*`) and only those files can be read back by the editor.
- Includes a **Blur** tool so users can redact credentials/PII before sharing.

## Technology
- Electron 45.5 (Chromium + Node.js), MIT-licensed. Recording uses the standard Windows screen-capture APIs via Chromium (`getDisplayMedia` / `MediaRecorder`, H.264 MP4 output).
- One bundled runtime library, `docx` 9.5.1 (MIT), used only to write local Word (.docx) reports; it makes no network calls. Build-time only: `electron-builder`, `resedit` (MIT).
- Bundled, unmodified: **MediaPipe Selfie Segmentation** 0.1.1675465747 (Google, Apache-2.0) in `src/renderer/vendor/selfie/` – a small person-segmentation model (WebAssembly + TFLite, ~12 MB) used only in the video editor for optional camera backgrounds (blur / replace / remove). It runs fully on-device from the app's own files; no model is downloaded. To run it, the video editor's Content-Security-Policy allows `'wasm-unsafe-eval'` (WebAssembly only; JavaScript `eval` stays blocked).
- Hardened renderer: `contextIsolation`, `sandbox`, `nodeIntegration: false`, strict Content-Security-Policy, navigation and pop-ups blocked, permission requests only granted to the app's own pages, IPC calls checked against the app origin.
- Full source code (~2,000 lines of JavaScript/HTML/CSS) is included for review.

## Recommended for rollout
1. Review the source and rebuild with `npm install && npm run dist` on a build machine.
2. **Sign** `ClipNote.exe` and the installer with the company code-signing certificate (avoids SmartScreen warnings and satisfies AppLocker/WDAC publisher rules).
3. Publish via the software portal (Intune / SCCM / Company Portal) as a user-context install, or allow-list the signed publisher.
