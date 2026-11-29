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

**QA session → Word report** – for manual test execution without stopping to edit. Click **QA** on the toolbar (or tray menu) → *Start new QA session*, choose the report title, tester, environment, screenshots per page (1–3) and where to save the `.docx`. From then on **Snip / Screen / `Ctrl+Alt+S` / `Ctrl+Alt+F` go straight into the Word file** instead of the image editor:
- A small details window appears (test case, step, Pass/Fail/Blocked/Info, expected, actual, notes). The test case is remembered and the step number auto-increments. `Ctrl+Enter` saves, `Esc` discards, `Alt+1…4` sets the result.
- **Page picker**: defaults to the last page; when that page is full a new page is created automatically; or click any page that still has room. 1–3 screenshots per page.
- **Quick mode** (tick it in the details window or tray menu) skips the window entirely: the screenshot is auto-numbered and placed on the last page.
- *Annotate first…* opens the image editor for a one-off markup, then **Add to Word**.
- The report has a cover page with PASS/FAIL/BLOCKED totals and a results table, then evidence pages with header and page numbers. Undo last screenshot, change screenshots-per-page, open the document or end the session from the **QA** menu. Close Word while a capture is saved if the file is open there; ClipNote retries on the next capture.
- Originals are kept in `<report>_files\`, and `<report>.clipnote-qa.json` lets you **Resume** the session later.

**Smaller videos** – the recording picker has a *Quality* choice (High / Balanced / Small; Balanced is the default and roughly halves file size versus before, Small also drops to 20 fps and a lower audio bitrate). *Export video* in the editor has its own quality choice.

Editor keys: `V` select · `A` arrow · `R` rect · `E` ellipse · `P` pen · `H` highlight · `B` blur · `T` text · `C` caption · `N` step · `I` image · `Z` zoom · `X` crop · `Del` delete · `Ctrl+D` duplicate · `Ctrl+Z/Y` undo/redo · `Shift` = straight lines/squares. Video: `Space` play · `,` `.` frame step · `[` `]` trim.

Tray-icon menu: open folders, open an existing video/image to edit, change save folders, start with Windows, hide toolbar from recordings.

## Build from source

You need **Node.js 20+** (22 LTS recommended) and Git. No admin rights are needed.

### Option A – one command on Windows (recommended)

```powershell
git clone git@github.com:afsarali273/ScreenRecord.git
cd ScreenRecord
.\scripts\build-windows.ps1          # add -Clean to start from scratch
```

Output in `dist\`:

| File | Use |
|---|---|
| `ClipNote-Setup-1.0.0.exe` | Per-user installer (no admin) |
| `ClipNote-1.0.0-x64.zip` | Portable app, just unzip and run |

### Option B – manual steps

```powershell
npm ci                 # install exact dependencies from package-lock.json
npm start              # run from source for development
npm run dist           # build installer + zip into dist\
```

### Option C – GitHub Actions (no local setup)

The workflow in `.github/workflows/build-windows.yml` builds on a Windows runner:

- **Every push / pull request** to `main`: builds and uploads the installer and zip as a workflow artifact (kept 30 days). Find them under the run's **Artifacts** section.
- **Release:** push a version tag and a GitHub Release with both files is created automatically:
  ```
  git tag v1.0.0
  git push origin v1.0.0
  ```
- **Manual run:** Actions tab → *Build Windows* → *Run workflow*.

### Code signing (optional, recommended for IT)

Unsigned builds trigger SmartScreen warnings. To sign, add your company certificate as a base64 `.pfx`, then set in `package.json` → `build.win`: `"signAndEditExecutable": true`, and add repository secrets `CSC_LINK` (base64 of the `.pfx`) and `CSC_KEY_PASSWORD`. Then pass them to the build step in the workflow with `env:`.

### Troubleshooting

- `npm ci` fails: delete `node_modules`, then run it again.
- `build-windows.ps1` blocked by policy: run `powershell -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1`.
- Installer blocked by your company: use the portable zip, or ask IT to allow-list the signed publisher.

See **IT-APPROVAL.md** for the security summary for your IT team.
