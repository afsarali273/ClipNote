# ClipNote

**A small, local-only screen recorder and screenshot annotator for Windows and macOS.**
Built for software engineers and QA to capture bugs quickly, without sending anything anywhere.

![ClipNote toolbar](docs/images/toolbar.png)

> ✅ No network access, no telemetry, no account. Everything stays on your computer.

---

## Contents

- [Features](#features)
- [Install](#install) (Windows, macOS)
- [Quick start](#quick-start)
- [Toolbar](#toolbar)
- [Screenshots and the image editor](#screenshots-and-the-image-editor)
- [Recording and the video editor](#recording-and-the-video-editor)
- [QA session to Word report](#qa-session-to-word-report)
- [Settings and customization](#settings-and-customization)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Build from source](#build-from-source)
- [Troubleshooting](#troubleshooting)

---

## Features

| | |
|---|---|
| 🎥 **Record** | Full screen or a single app window, with optional mic (and system audio on Windows) |
| 🙂 **Face cam** | Add your webcam as a bubble or side by side, and move, resize or hide it after recording |
| ✂️ **Snip** | Region screenshot, straight into the annotator |
| 🖥️ **Screen** | Full-screen screenshot in one click |
| 🖍️ **Annotate** | Arrows, boxes, text, pen, highlighter, blur, numbered steps, crop |
| 📝 **QA reports** | Capture evidence straight into a Word document |
| 🧩 **Customizable** | Full or compact toolbar, choose which buttons show |

---

## Install

ClipNote runs on **Windows** and **macOS**. Pick the section for your system.

### Windows

| Option | File | When to use |
|---|---|---|
| **Installer** *(recommended)* | `ClipNote-Setup-1.0.0.exe` | Normal use. Per-user install, no admin rights, Start menu and desktop shortcuts, shows in *Settings → Apps*. |
| **Portable** | `ClipNote-1.0.0-x64.zip` | When installers are blocked. Unzip anywhere and run `ClipNote.exe`. |

**Requirements:** Windows 10 (2004 or later) or Windows 11, 64-bit. No admin rights needed.

#### Installer

1. Download `ClipNote-Setup-1.0.0.exe` from the [latest release](https://github.com/afsarali273/ScreenRecord/releases).
2. Double-click it and follow the prompts.
3. Tick **Start ClipNote now** on the last page.

#### Portable

1. Download `ClipNote-1.0.0-x64.zip`.
2. Unzip it to a folder you can write to, for example `%LOCALAPPDATA%\ClipNote`.
3. Run `ClipNote.exe` from that folder.

To remove the portable version, delete the folder. Recordings and screenshots in `Videos\ClipNote` and `Pictures\ClipNote` are kept.

### macOS

| File | Mac |
|---|---|
| `ClipNote-1.0.0-mac-arm64.dmg` | Apple Silicon (M1 and later) |
| `ClipNote-1.0.0-mac-x64.dmg` | Intel |

Matching `.zip` files are also published if you prefer not to use a disk image. **Requirements:** macOS 12 Monterey or later.

1. Download the `.dmg` for your Mac from the [latest release](https://github.com/afsarali273/ScreenRecord/releases) (or from the **ClipNote-macOS-dmg** artifact of a CI run).
2. Open it and drag **ClipNote** onto **Applications**.
3. Open ClipNote from Applications. The ClipNote icon appears in the menu bar and the toolbar floats at the top of the screen.

**First launch (unsigned build).** The builds are not notarized, so Gatekeeper blocks the first launch ("ClipNote can't be opened because Apple cannot check it for malicious software", or "ClipNote is damaged").

- Try to open ClipNote once, then go to **System Settings → Privacy & Security**, scroll to the Security section and click **Open Anyway** next to ClipNote. Confirm with your password.
- Or, in Terminal, remove the quarantine flag once (adjust the path if you installed elsewhere):

  ```bash
  xattr -dr com.apple.quarantine /Applications/ClipNote.app
  ```

**Permissions.** macOS asks before an app can record the screen or the microphone. In **System Settings → Privacy & Security**:

| Permission | Needed for | Where |
|---|---|---|
| **Screen & System Audio Recording** | Recordings and screenshots | Switch **ClipNote** on, then quit and reopen ClipNote |
| **Microphone** | Voice-over in recordings | Switch **ClipNote** on (asked on first use) |
| **Camera** | Face cam in recordings | Switch **ClipNote** on (asked the first time you turn the camera on) |

If a permission is missing, ClipNote shows a message with an **Open System Settings** button. Without Screen Recording permission, captures show only the wallpaper.

Recordings go to `~/Movies/ClipNote`, screenshots to `~/Pictures/ClipNote` and QA reports to `~/Documents/ClipNote`.

**macOS differences**

- Use the **menu-bar icon** for the menu; click it to open. The Dock icon and menu-bar icon both bring the toolbar back.
- **System audio** capture is not available on macOS, so that option is hidden. The microphone works.
- Global shortcuts use **Ctrl+Option** instead of Ctrl+Alt (see [Keyboard shortcuts](#keyboard-shortcuts)). In the editors use **Cmd** instead of Ctrl.
- The toolbar stays visible in screen recordings on macOS (the system capture APIs ignore the hide setting), so drag it out of the way. For screenshots, ClipNote still hides it automatically.

---

## Quick start

1. **Launch ClipNote.** The floating toolbar appears at the top of your screen.
2. **Press `Ctrl+Alt+S`** (`Ctrl+Option+S` on macOS) and drag over any area to take a screenshot.
3. **Annotate** it in the editor that opens: pick a tool on the left and draw.
4. **Press `Ctrl+C`** (`Cmd+C` on macOS) to copy it, then paste into Jira, Teams, Slack, or email.

That's the whole loop. Everything else below is optional.

---

## Toolbar

The toolbar floats above your other windows and can be dragged anywhere. It remembers its position.

| Button | Action | Hotkey |
|---|---|---|
| **● Record** | Start or stop a screen recording | `Ctrl+Alt+R` |
| **Pause** | Pause or resume a recording | `Ctrl+Alt+P` |
| **Snip** | Region screenshot | `Ctrl+Alt+S` |
| **Screen** | Full-screen screenshot | `Ctrl+Alt+F` |
| **QA** | Open QA session options | |
| **⋯** | More options (folders, settings, quit) | |
| **⌄** | Hide to the system tray | |

> 💡 **Hiding:** click **⌄** to send the toolbar to the tray. Click the tray icon to bring it back.

### Compact mode

![Compact floating button](docs/images/toolbar-compact.png)

Prefer less screen space? Switch to **compact mode**, which shrinks the toolbar to a small translucent dot. Hover or click it to expand the buttons, and it collapses again when you move away.

Turn it on from **⋯ → Toolbar style → Compact floating button**.

---

## Screenshots and the image editor

### 1. Take a screenshot

- **Snip** (`Ctrl+Alt+S`): drag a rectangle over the area you want.
- **Screen** (`Ctrl+Alt+F`): captures the whole display.

Screenshots open in the image editor right away.

### 2. Annotate

![Image editor with annotations](docs/images/image-editor.png)

Pick a tool from the left rail. Hold **Shift** for straight lines and perfect squares.

| Tool | Key | What it's for |
|---|---|---|
| Select | `V` | Move, resize, and edit objects |
| Arrow | `A` | Point at the problem |
| Rectangle | `R` | Box an area |
| Ellipse | `E` | Circle something |
| Pen | `P` | Freehand marks |
| Highlighter | `H` | Mark text without hiding it |
| Blur | `B` | Hide passwords, tokens, and customer data |
| Text | `T` | Add a label (double-click to edit) |
| Step marker | `N` | Number the steps of a bug |
| Image | `I` | Insert a logo or a mock-up |
| Crop | `X` | Trim the edges |

The properties panel on the right changes colour, line width, text size, and font for the selected tool.

### 3. Copy or save

| Action | How |
|---|---|
| **Copy** to clipboard | `Ctrl+C` or the **Copy** button. Paste straight into Jira, Teams, Slack, or email. |
| **Save** | `Ctrl+S` saves to `Pictures\ClipNote` |
| **Save as…** | Choose any folder |
| **Paste** an image | `Ctrl+V` or the **Paste** button brings in an image from the clipboard |

Undo and redo are `Ctrl+Z` and `Ctrl+Y`.

---

## Recording and the video editor

![Recording setup](docs/images/record-picker.png)

1. Click **● Record**.
2. Choose **Entire screen** or **Application window**.
3. Optional: turn on the microphone (with [voice enhancement](#voice-enhancement), a live level meter and mute), system audio, and a 3-second countdown.
4. Pick a quality preset. **Balanced** is the default and produces files about half the size of the old setting.
5. Click **Start recording**. Pause and resume as often as you like. The toolbar is hidden from the recording.
   ![Toolbar while recording](docs/images/toolbar-recording.png)
6. Click **Stop**. The recording is saved as an MP4 in `Videos\ClipNote`, and the video editor opens.

### Voice enhancement

The **Voice** row in the recording setup cleans up your microphone while you record. Everything is processed on your computer.

| Setting | What it does |
|---|---|
| **Enhance** | **Natural** (default): removes low rumble, turns down background noise between words, makes speech clearer and evens out loud and quiet parts. **Studio**: the same with stronger noise reduction and a louder, broadcast-style sound. **Off**: the raw microphone. Background-noise suppression and echo cancellation are on in every mode. |
| **Boost** | Makes your voice louder by up to +18 dB. A limiter stops it from distorting. |
| **Auto volume** | Raises quiet speech and lowers loud speech automatically. |
| **Test mic** | Records 5 seconds, then lets you play **Original** and **Enhanced** to compare. Enhanced playback uses the current settings, so you can change them and listen again. |

The level meter on the toolbar shows the enhanced level.

**After recording**, the video editor has the same controls in the bar under the video. They apply to playback (so you hear the result straight away) and to the exported video, and are saved with your other edits:

| Control | What it does |
|---|---|
| **Voice** | Off (as recorded), Natural or Studio. Off is the default, because recordings made with Enhance on are already processed. |
| **Volume** | −20 to +18 dB, with a limiter so it cannot distort. |
| **Normalize** | Measures the speech in the trimmed part of the recording and sets Volume so it plays at a consistent, comfortable level. |
| **No audio** | Exports the video without sound. |
| **Mute** | Silences your speakers while editing. It does not affect the export. |

The editor cannot add the background-noise suppression that runs while recording. For the cleanest sound, record with Enhance on.

### Camera (face cam)

Tick **Camera** in the recording setup to record your webcam together with the screen. A small preview shows how you look.

| Setting | Options |
|---|---|
| **Layout** | **Bubble**: your face floats over the recording. **Side by side**: the screen on the left and your camera on the right. |
| **Position** | Bottom right (default), bottom left, top right or top left (Bubble only) |
| **Shape** | Circle, rounded or rectangle |
| **Size** | Small, medium or large (Bubble only) |
| **Mirror** | Shows you as in a mirror (on by default) |

While recording, a floating camera bubble shows your face so you can check your framing. You can drag it anywhere. It is hidden from the screen capture; your camera is added to the video in the exact layout you choose. (macOS shows no live bubble, because the system capture would record it.)

**Change it later.** The camera is saved as a separate track (`Recording_….camera.webm` next to the video), so nothing is fixed. In the video editor, click **Camera** in the top bar:

- Switch between **Bubble**, **Side by side** and **Hidden**, and between Circle, Rounded and Rectangle.
- **Drag the bubble** on the video to move it, or drag its lower-right edge to resize it. You can also use the Size slider or the corner buttons.
- Turn **Mirror** and **Border** on or off.
- **Different layouts for different parts.** Move the playhead and click **Hide**, **Face only**, **Bubble** or **Side by side** under *For part of the video*. A green bar appears in the timeline (3 seconds, up to the next bar). Drag the bar or its edges to set exactly when it applies, or select it to change its mode or times in the right panel. Outside the bars, the camera uses the default layout above.
  - **Hide**: no camera for that part (the bubble fades out and back in).
  - **Face only**: only your camera, full screen, for example for an intro or outro. Captions and other annotations still show on top.
  - Set the default to **Hidden** and add **Bubble** bars to show your face only where you need it.

The export, **Frame → screenshot** and playback all use this layout. Side by side is shown while playing and in the export. While paused you see the full screen, so you can add annotations precisely.

Camera access needs no admin rights. On Windows, check **Settings → Privacy & security → Camera → Let desktop apps access your camera** if the camera is blocked. On macOS, allow ClipNote under **Privacy & Security → Camera**.

### Video editor

![Video editor](docs/images/video-editor.png)

- Each annotation has a start and end time. Drag the bars on the timeline to move them, or drag their edges to change how long they show.
- Add captions, text, arrows, boxes, blur, step markers, and images, the same as the image editor.
- **Zoom** regions: drag over an area and it zooms in and out smoothly during playback and in the export.
- Trim the start and end with `[` and `]`. Step frames with `,` and `.`. Play or pause with `Space`.
- **Cut out a section** you don't want, from the middle of the video: move the playhead to where it starts and click **Cut out**. A red bar appears in the timeline and the part is hatched on the ruler. Drag the bar (or its edges) over exactly the part to remove, or type the start and end times in the right panel (use **⟵ now** to take the playhead). The video and its sound skip that part in playback and in the export, and the time display shows the final length (for example `0:07.9 → 0:05.9`).
- **Mute part** silences a section while the video keeps playing, for example a cough or something said by mistake. It adds an amber bar that you adjust the same way. Press `M` to add one.
- To get a cut or muted part back, select its bar and press **Delete** (or Undo). Nothing is removed from the original recording until you export.
- **Export video** renders everything to a new MP4. Your edits also auto-save next to the recording as `*.clipnote.json`, so you can reopen and change them later.

---

## QA session to Word report

For manual test execution, without stopping to edit each screenshot.

![Start a QA session](docs/images/qa-setup.png)

1. Click **QA** on the toolbar, then **Start new QA session**.
2. Enter the report title, tester, environment, screenshots per page (1–3), and where to save the `.docx`.
3. From now on, **Snip**, **Screen**, `Ctrl+Alt+S`, and `Ctrl+Alt+F` go straight into the Word file instead of the image editor.

![QA capture details](docs/images/qa-capture.png)

For each capture, a small details window appears. Fill in the test case, step, result (Pass / Fail / Blocked / Info), expected and actual results, and notes.

| Key | Action |
|---|---|
| `Ctrl+Enter` | Save this capture |
| `Esc` | Discard |
| `Alt+1` … `Alt+4` | Set the result |

**Quick mode** (tick it in the details window or the tray menu) skips the window entirely. Each screenshot is numbered automatically and placed on the last page.

The report has a cover page with PASS / FAIL / BLOCKED totals and a results table, followed by evidence pages with headers and page numbers. Use the **QA** menu to undo the last screenshot, change screenshots per page, open the document, or end the session.

Originals are kept in `<report>_files\`, and `<report>.clipnote-qa.json` lets you **Resume** the session later.

---

## Settings and customization

Open **⋯** on the toolbar.

| Setting | Where | Options |
|---|---|---|
| Toolbar style | ⋯ → Toolbar style | Full toolbar (default) or Compact floating button |
| Visible buttons | ⋯ → Toolbar style → Customize buttons | Show or hide Record, Snip, Screen, QA. At least one stays on. |
| Recordings folder | ⋯ → Change recordings folder… | Any folder |
| Screenshots folder | ⋯ → Change screenshots folder… | Any folder |
| Hide toolbar from recordings | ⋯ → Hide toolbar from recordings | On by default (Windows only; see macOS notes) |
| Start at sign-in | ⋯ → Start with Windows (Start at login on macOS) | Tick to launch ClipNote at sign-in |

---

## Keyboard shortcuts

**Global** (work from any window):

| Windows | macOS | Action |
|---|---|---|
| `Ctrl+Alt+R` | `Ctrl+Option+R` | Start or stop recording |
| `Ctrl+Alt+P` | `Ctrl+Option+P` | Pause or resume recording |
| `Ctrl+Alt+S` | `Ctrl+Option+S` | Region screenshot |
| `Ctrl+Alt+F` | `Ctrl+Option+F` | Full-screen screenshot |

In the editors, macOS uses `Cmd` wherever Windows uses `Ctrl`.

**Image editor:** `V` select · `A` arrow · `R` rectangle · `E` ellipse · `P` pen · `H` highlight · `B` blur · `T` text · `C` caption · `N` step · `I` image · `Z` zoom · `X` crop · `Del` delete · `Ctrl+D` duplicate · `Ctrl+Z` / `Ctrl+Y` undo / redo · `Shift` straight lines and squares · `Ctrl+C` copy · `Ctrl+S` save

**Video editor:** `Space` play · `,` `.` frame step · `[` `]` trim

---

## Build from source

You need **Node.js 20+** (22 LTS recommended) and Git. No admin rights are needed.

### Windows: one command (recommended)

```powershell
git clone https://github.com/afsarali273/ScreenRecord.git
cd ScreenRecord
.\scripts\build-windows.ps1          # add -Clean to start from scratch
```

Output goes to `dist\`:

| File | Use |
|---|---|
| `ClipNote-Setup-1.0.0.exe` | Installer (no admin) |
| `ClipNote-1.0.0-x64.zip` | Portable build |

### Manual steps (Windows)

```powershell
npm ci                 # install exact dependencies from package-lock.json
npm start              # run from source for development
npm run dist           # build installer and zip into dist\
```

### macOS

Build on a Mac (macOS cannot be built from Windows). You need Node.js 20+ and Xcode Command Line Tools (`xcode-select --install`).

```bash
git clone https://github.com/afsarali273/ScreenRecord.git
cd ScreenRecord
npm ci
npm start              # run from source (grant Screen Recording to your terminal/Electron when asked)
npm run dist:mac       # builds dmg + zip for arm64 and x64 into dist/
```

| File | Use |
|---|---|
| `ClipNote-1.0.0-mac-arm64.dmg` / `.zip` | Apple Silicon |
| `ClipNote-1.0.0-mac-x64.dmg` / `.zip` | Intel |

The app is ad-hoc signed so it launches on Apple Silicon, but it is not notarized (see [First launch](#macos)). The icon files can be regenerated with `node scripts/make-mac-assets.js`.

### GitHub Actions

The workflow in [`.github/workflows/build-windows.yml`](.github/workflows/build-windows.yml) builds on a Windows runner and a macOS runner.

- **Every push or pull request to `main`:** builds every file and uploads separate artifacts: `ClipNote-Installer` and `ClipNote-Portable` (Windows), `ClipNote-macOS-dmg` and `ClipNote-macOS-zip` (macOS, both architectures). Download only the one you need from the run's **Artifacts** section. Artifacts are kept for 30 days.
- **Release:** push a version tag to create a GitHub Release with all Windows and macOS files attached.

  ```
  git tag v1.0.0
  git push origin v1.0.0
  ```

- **Manual run:** Actions tab → *Build* → *Run workflow*.

### Code signing (optional, recommended for IT)

Unsigned builds trigger SmartScreen warnings. To sign them, add your company certificate as a base64 `.pfx`, set `"signAndEditExecutable": true` under `build.win` in `package.json`, and add the repository secrets `CSC_LINK` (base64 of the `.pfx`) and `CSC_KEY_PASSWORD`. Pass them to the build step in the workflow with `env:`.

For macOS, add a Developer ID Application certificate as `CSC_LINK` / `CSC_KEY_PASSWORD` to the macOS job (electron-builder then signs with the hardened runtime and the entitlements in `build/entitlements.mac.plist`), and configure notarization (`APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`) to remove the Gatekeeper first-launch step.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `npm ci` fails | Delete `node_modules`, then run `npm ci` again. |
| `build-windows.ps1` is blocked by policy | `powershell -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1` |
| The installer is blocked by your company | Use the portable zip, or ask IT to allow-list the signed publisher. |
| SmartScreen warns about the installer | Click **More info → Run anyway**, or use the signed build. |
| macOS: "ClipNote is damaged" or "cannot be opened" | Use **Open Anyway** in System Settings → Privacy & Security, or run `xattr -dr com.apple.quarantine /Applications/ClipNote.app`. |
| macOS: recordings or screenshots show only the wallpaper | Enable ClipNote under System Settings → Privacy & Security → Screen & System Audio Recording, then quit and reopen ClipNote. |
| macOS: no voice in recordings | Enable ClipNote under Privacy & Security → Microphone. |
| macOS: a global shortcut does nothing | Another app may own that key. Use the menu-bar icon or toolbar instead. |
| Copy or Paste does nothing | Update to the latest release. Clipboard errors now show a message instead of failing silently. |

For the security summary for your IT team, see [IT-APPROVAL.md](IT-APPROVAL.md).
