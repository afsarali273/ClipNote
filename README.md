# ClipNote – screen recorder & screenshot annotator (Windows)

A small, local-only tool for software engineers and QA to capture bugs:
a floating toolbar that is always on screen → **Record**, **Snip**, **Screen**.

## Install (no admin rights)

| Option | How |
|---|---|
| **Installer** (recommended) | Run `ClipNote-Setup-1.0.0.exe`. Installs per-user into `%LOCALAPPDATA%\Programs\ClipNote`, adds Start-menu + desktop shortcuts, appears in *Settings → Apps* for uninstall. No UAC prompt. |
| **Portable** | Unzip `ClipNote-1.0.0-x64.zip` anywhere (e.g. `%LOCALAPPDATA%\ClipNote`) and run `ClipNote.exe`. Delete the folder to remove. |

Windows 10 (2004+) or Windows 11, 64-bit.

## Using it

**Floating toolbar** (drag the ⋮⋮ grip to move it; it remembers its position; × hides it to the tray icon).

| Action | Toolbar | Hotkey |
|---|---|---|
| Start / stop recording | ● Record / ■ Stop | `Ctrl+Alt+R` |
| Pause / resume | Pause | `Ctrl+Alt+P` |
| Region screenshot | Snip | `Ctrl+Alt+S` |
| Full-screen screenshot | Screen | `Ctrl+Alt+F` |

**Recording** – pick a whole screen or a single app window; optional microphone (with live level meter and mute), optional system audio, 3-second countdown. Pause/resume as often as you like; the toolbar is hidden from the recording. Saved as MP4 to `Videos\ClipNote`, then the video editor opens.

**Video editor** – every item has a start/end time (bars in the timeline – drag to move, drag edges to resize):
- Captions/subtitles, free text, arrows, rectangles, ellipses, freehand pen, highlighter, numbered step markers
- **Blur** boxes to hide passwords, tokens, customer data
- **Insert image** (logo, expected-result mock, etc.)
- **Zoom** regions – drag over an area; it smoothly zooms in and out during playback and in the export
- Trim start/end, view zoom in/out, frame stepping, undo/redo
- *Frame → screenshot* sends the current frame to the image editor
- **Export video** renders everything to a new MP4 (real-time). Edits auto-save next to the recording (`*.clipnote.json`), so you can re-open and change them.

**Image editor** – same drawing tools plus crop, paste image from clipboard, **Copy** (`Ctrl+C`, paste straight into Jira/Teams/Slack/Outlook), **Save** (`Ctrl+S`, to `Pictures\ClipNote`).

Editor keys: `V` select · `A` arrow · `R` rect · `E` ellipse · `P` pen · `H` highlight · `B` blur · `T` text · `C` caption · `N` step · `I` image · `Z` zoom · `X` crop · `Del` delete · `Ctrl+D` duplicate · `Ctrl+Z/Y` undo/redo · `Shift` = straight lines/squares. Video: `Space` play · `,` `.` frame step · `[` `]` trim.

Tray-icon menu: open folders, open an existing video/image to edit, change save folders, start with Windows, hide toolbar from recordings.

## Build from source

```
npm install
npm run dist        # on Windows: produces dist\ClipNote-Setup-x.y.z.exe (+ zip)
npm start           # run in development
```
To code-sign with the company certificate, set `"signAndEditExecutable": true` in `package.json → build.win` and provide `CSC_LINK` / `CSC_KEY_PASSWORD` (or `win.signtoolOptions`). `build/installer.nsi` is an alternative per-user installer script (`makensis build/installer.nsi` after `electron-builder --win --dir`).

See **IT-APPROVAL.md** for the security summary for your IT team.
