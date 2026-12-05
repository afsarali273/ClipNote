<div align="center">

<img src="build/icon.png" width="96" alt="ClipNote icon">

# ClipNote

**A small, local-only screen recorder, screenshot annotator and video editor for Windows and macOS.**
Built for software engineers and QA: capture a bug, mark it up, cut a clean video and share it, without anything leaving your computer.

![Platform](https://img.shields.io/badge/platform-Windows%2010%2B%20%7C%20macOS%2012%2B-blue)
![Electron](https://img.shields.io/badge/Electron-45-47848f)
![License](https://img.shields.io/badge/license-MIT-green)
![Admin rights](https://img.shields.io/badge/admin%20rights-not%20needed-brightgreen)
![Network](https://img.shields.io/badge/network-none-lightgrey)

[Install](#-install) · [Quick start](#-quick-start) · [User guide](#-user-guide) · [Shortcuts](#-keyboard-shortcuts) · [Build from source](#-build-from-source) · [Troubleshooting](#-troubleshooting)

![ClipNote toolbar](docs/images/toolbar.png)

</div>

> ✅ **No network access, no telemetry, no account.** Everything is processed and stored on your computer.

---

## Contents

- [Features](#-features)
- [Install](#-install)
- [Quick start](#-quick-start)
- [User guide](#-user-guide)
  - [The toolbar](#the-toolbar)
  - [Screenshots and the image editor](#screenshots-and-the-image-editor)
  - [Recording the screen](#recording-the-screen)
  - [Draw on the screen](#draw-on-the-screen)
  - [Voice enhancement](#voice-enhancement)
  - [Camera (face cam)](#camera-face-cam)
  - [The video editor](#the-video-editor)
  - [QA session to Word report](#qa-session-to-word-report)
- [Settings](#-settings)
- [Keyboard shortcuts](#-keyboard-shortcuts)
- [Where your files go](#-where-your-files-go)
- [Privacy and security](#-privacy-and-security)
- [Build from source](#-build-from-source)
- [Project structure](#-project-structure)
- [Contributing](#-contributing)
- [Troubleshooting](#-troubleshooting)
- [Acknowledgements and license](#-acknowledgements-and-license)

---

## ✨ Features

| | |
|---|---|
| 🎥 **Record** | Full screen or a single app window, with microphone (and system audio on Windows), pause/resume and a countdown |
| 🎙️ **Voice enhancement** | Noise reduction, clearer speech, boost and auto volume, on-device |
| 🙂 **Face cam** | Webcam as a bubble or side by side, saved as its own track so you can change it later |
| 🌫️ **Camera backgrounds** | Blur the room, replace it with a template or your own picture, or show **only you** (no background), like Teams |
| ✍️ **Draw on screen** | Pen, highlighter, shapes, text, blur, laser pointer, spotlight, zoom and whiteboard, live on the screen and recorded into the video |
| ✂️ **Snip & screen** | Region or full-screen screenshots, straight into the annotator |
| 🖍️ **Annotate** | Arrows, boxes, text, pen, highlighter, blur, numbered steps, images, crop |
| 🎬 **Video editor** | Separate Video / Camera / Audio tracks, split, delete sections, per-section zoom, captions, blur, right-click menus |
| 🎵 **Music, voice-over, inserts** | Add music, record a voice-over, insert video clips and images, drag and drop files onto the timeline |
| 📝 **QA reports** | Capture test evidence straight into a Word document |
| 🧩 **Stays out of the way** | Floating toolbar (also over full-screen apps on macOS), compact mode, tray / menu-bar icon |

---

## 📦 Install

| System | Requirements |
|---|---|
| Windows | Windows 10 (2004 or later) or Windows 11, 64-bit. **No admin rights.** |
| macOS | macOS 12 Monterey or later, Apple Silicon or Intel |

Download from the [latest release](https://github.com/afsarali273/ScreenRecord/releases) (or from the artifacts of a CI run, see [GitHub Actions](#github-actions)).

### Windows

| Option | File | When to use |
|---|---|---|
| **Installer** *(recommended)* | `ClipNote-Setup-1.0.0.exe` | Per-user install, Start menu and desktop shortcuts, shows in *Settings → Apps* |
| **Portable** | `ClipNote-1.0.0-x64.zip` | When installers are blocked: unzip anywhere and run `ClipNote.exe` |

**Installer**

1. Download `ClipNote-Setup-1.0.0.exe`.
2. Double-click it and follow the prompts. If SmartScreen warns you, click **More info → Run anyway** (unsigned build).
3. Tick **Start ClipNote now** on the last page.

**Portable**

1. Download `ClipNote-1.0.0-x64.zip`.
2. Unzip it to a folder you can write to, for example `%LOCALAPPDATA%\ClipNote`.
3. Run `ClipNote.exe`. To remove it, delete the folder (your recordings and screenshots are kept).

### macOS

| File | Mac |
|---|---|
| `ClipNote-1.0.0-mac-arm64.dmg` | Apple Silicon (M1 and later) |
| `ClipNote-1.0.0-mac-x64.dmg` | Intel |

1. Open the `.dmg` and drag **ClipNote** onto **Applications**.
2. Open ClipNote. The first time, Gatekeeper blocks it because the build is not notarized:
   - go to **System Settings → Privacy & Security**, scroll down and click **Open Anyway**, or
   - run once in Terminal: `xattr -dr com.apple.quarantine /Applications/ClipNote.app`
3. Grant permissions in **System Settings → Privacy & Security** when asked:

| Permission | Needed for |
|---|---|
| **Screen & System Audio Recording** | Recordings and screenshots (quit and reopen ClipNote after switching it on) |
| **Microphone** | Voice in recordings and voice-overs |
| **Camera** | Face cam |

If a permission is missing, ClipNote shows a message with an **Open System Settings** button. Without Screen Recording permission, captures show only the wallpaper.

---

## 🚀 Quick start

1. **Launch ClipNote.** The floating toolbar appears at the top of the screen.
2. Press **`Ctrl+Alt+S`** (`Ctrl+Option+S` on macOS) and drag over an area.
3. **Annotate** it in the editor: pick a tool on the left and draw.
4. Press **`Ctrl+C`** (`Cmd+C`) and paste into Jira, Teams, Slack or email.

To record a video instead: click **● Record**, choose a screen or window, click **Start recording**, then **Stop**. The video editor opens with your recording.

---

## 📖 User guide

### The toolbar

![Toolbar while recording](docs/images/toolbar-recording.png)

The toolbar floats above other windows, including apps in full-screen mode on macOS. Drag it by its grip; it remembers its position.

| Button | Action | Windows | macOS |
|---|---|---|---|
| **● Record** | Start / stop a recording | `Ctrl+Alt+R` | `Ctrl+Option+R` |
| **Pause** | Pause / resume | `Ctrl+Alt+P` | `Ctrl+Option+P` |
| **Snip** | Region screenshot | `Ctrl+Alt+S` | `Ctrl+Option+S` |
| **Screen** | Full-screen screenshot | `Ctrl+Alt+F` | `Ctrl+Option+F` |
| **✎ Draw** | Draw-on-screen tools on / off | `Ctrl+Alt+D` | `Ctrl+Option+D` |
| **QA** | QA session options | | |
| **⋯** | Folders, settings, quit | | |
| **⌄** | Hide to the tray / menu bar | | |

Click the tray icon (Windows) or menu-bar icon (macOS) to bring the toolbar back. It has the same menu as **⋯**.

**Compact mode** (⋯ → *Toolbar style → Compact floating button*) shrinks the toolbar to a small dot that expands on hover.

![Compact floating button](docs/images/toolbar-compact.png)

### Screenshots and the image editor

**Step 1 – capture.** **Snip** (`Ctrl+Alt+S`) drags a rectangle; **Screen** (`Ctrl+Alt+F`) captures the whole display. The image editor opens right away.

**Step 2 – annotate.**

![Image editor with annotations](docs/images/image-editor.png)

| Tool | Key | Use it to |
|---|---|---|
| Select | `V` | Move, resize and edit objects |
| Arrow | `A` | Point at the problem |
| Rectangle / Ellipse | `R` / `E` | Box or circle an area |
| Pen / Highlighter | `P` / `H` | Freehand marks, mark text without hiding it |
| Blur | `B` | Hide passwords, tokens and customer data |
| Text | `T` | Add a label (double-click to edit) |
| Step marker | `N` | Number the steps of a bug |
| Image | `I` | Insert a logo or mock-up |
| Crop | `X` | Trim the edges |

Hold **Shift** for straight lines and perfect squares. The right panel changes colour, line width, text size and font.

**Step 3 – share.** `Ctrl+C` copies, `Ctrl+S` saves to your screenshots folder, **Save as…** picks a folder, `Ctrl+V` pastes an image in. `Ctrl+Z` / `Ctrl+Y` undo and redo.

### Recording the screen

![Recording setup](docs/images/record-picker.png)

1. Click **● Record** (or `Ctrl+Alt+R`).
2. Choose **Entire screen** or an **Application window**.
3. Optional: microphone with [voice enhancement](#voice-enhancement), system audio (Windows), [camera](#camera-face-cam), 3-second countdown.
4. Pick a quality: **High**, **Balanced** (default) or **Small**.
5. Click **Start recording**. Pause and resume as often as you like.
6. Click **Stop**. The recording is saved as an MP4 and the [video editor](#the-video-editor) opens.

> On Windows the toolbar is hidden from the recording. On macOS the system capture cannot hide it, so drag it out of the way (screenshots still hide it automatically). System audio is not available on macOS.

### Draw on the screen

Mark up the screen **live**, while you record or present: everything you draw is recorded into the video, the tool panel is not (see the note below).

1. Click **✎** on the toolbar (also shown while recording), press `Ctrl+Alt+D` (`Ctrl+Option+D` on macOS), or pick **Draw on screen** from the tray / menu-bar menu.
2. A tool panel appears on the left of the screen. Pick a tool, colour and size. The small ↻ under the drag handle switches it to a horizontal bar at the bottom.
3. Draw. Switch to **Pointer** (`V` or `Esc`) to use your apps again: the drawings stay on screen.
4. Click **✎** again (or ✕ on the panel) to close the tools and remove the drawings.

| Tool | Key | What it does |
|---|---|---|
| Pointer | `V` / `Esc` | Use your apps normally; drawings stay |
| Pen | `P` | Freehand writing, like a whiteboard marker |
| Highlighter | `H` | Wide, see-through marker for lines and sections |
| Line / Arrow | `L` / `A` | Straight line, arrow |
| Rectangle / Ellipse | `R` / `O` | Box or circle something (`Shift` for square / circle) |
| Text | `T` | Click, type, `Enter` to place (`Shift+Enter` for a new line, `Esc` to cancel) |
| Blur | `M` | Drag over passwords, emails or customer data: that area is blurred on screen, so it is already hidden in the recording. Also on the toolbar (▦ next to ✎), while recording too |
| Laser pointer | `X` | A glowing dot with a short trail; your apps stay clickable |
| Spotlight | `S` | Dims everything except a circle around the mouse; apps stay clickable |
| Zoom | `Z` | Drag over an area to magnify it smoothly; you can draw on the zoomed view. Click or `Esc` to zoom back out |
| Fading ink | `F` | New drawings disappear by themselves after 3 seconds |
| Whiteboard | `B` | White board, then black board, then off: a clean page to write on |
| Undo / Clear | `Ctrl+Z` / `Delete` | Remove the last drawing / everything |

> **About blur.** A blur box blurs what was under it when you drew it and keeps covering that spot. If the content there changes (you scroll, new text appears), the box keeps showing the old blurred picture, so the area stays hidden. Draw a new box if you need to blur something that moved. Stopping the recording closes the drawing tools and removes the boxes.

> **Recording note.** The drawing layer covers the display the toolbar is on, so record **Entire screen** (a single-window recording does not include it). On Windows the tool panel and toolbar are hidden from the recording. On macOS the system capture cannot hide windows, so the panel shows in the video: drag it to a corner, or close it with `Ctrl+Option+D` when you are done.

### Voice enhancement

The **Voice** row in the recording setup cleans up your microphone while you record, on your computer.

| Setting | What it does |
|---|---|
| **Enhance** | **Natural** (default): removes rumble, lowers background noise between words, clearer speech, even level. **Studio**: stronger noise reduction, broadcast-style sound. **Off**: raw microphone. Noise suppression and echo cancellation are always on. |
| **Boost** | Up to +18 dB louder, with a limiter so it never distorts |
| **Auto volume** | Raises quiet speech and lowers loud speech |
| **Test mic** | Records 5 s so you can compare **Original** and **Enhanced** |

### Camera (face cam)

Tick **Camera** in the recording setup to record your webcam with the screen.

| Setting | Options |
|---|---|
| **Layout** | **Bubble** (your face over the recording) or **Side by side** |
| **Position** | Bottom right (default), bottom left, top right, top left |
| **Shape** | Circle, rounded, rectangle |
| **Size** | Small, medium, large |
| **Mirror** | On by default |

While recording, a live camera bubble shows your framing in the chosen corner; drag it anywhere. It is kept out of the screen capture where the system allows it. The camera is always saved as **its own track** (`Recording_….camera.webm`), so you can change everything later in the editor.

### The video editor

![Video editor](docs/images/video-editor.png)

Your edits auto-save next to the recording (`*.clipnote.json`), so you can close the editor and continue later. The original recording is never changed; **Export video** writes a new file.

#### Timeline and tracks

| Track | Contains |
|---|---|
| **OVERLAY** | Inserted video clips and images (appears once you add one) |
| **VIDEO · screen** | The screen recording; cyan bars show zoomed sections |
| **CAMERA · face** | Your camera; green bars show per-section camera modes |
| **AUDIO · voice** | The recorded sound with a waveform; amber bars show muted parts |
| **MUSIC** / **VOICE-OVER** | Added music and recorded voice-overs (appear once you add them) |

- Click or drag on any track to move the playhead.
- **Click a section** to select it **on that track only**; **right-click** it for everything you can do there.

#### Basic editing, step by step

The editor shows a short **How to edit** tip the first time; it is all you need for most videos.

1. **Play / pause** with ▶ or `Space`. Click the timeline to move the red line (the playhead).
2. Move to where an unwanted part **starts** and click **Split** (`S`). Move to where it **ends** and click **Split** again.
3. **Click the part** between the two splits to select it.
4. Click **Delete part** (`Delete`). Playback and the export skip it and carry on with the rest.
5. Made a mistake? `Ctrl+Z` (`Cmd+Z`) undoes it, or right-click the hatched part → **Restore**.

Shortcuts for the ends of the video: `[` deletes **everything before** the red line, `]` deletes **everything after** it (also on the right-click menu). To silence a part instead of removing it, select it and press `M` (or right-click → **Mute this section**).

The toolbar under the video has just two groups: **Edit** (Split, Delete part, Zoom) and **Add** (Video, Music, Voice-over). Everything else is on the right-click menus.

#### Right-click menus

| On… | You can |
|---|---|
| a **Video** section | Split, zoom into part of the screen, add a caption, blur or highlight an area, insert a video clip or image, delete the section |
| a **Camera** section | Hide the camera, face only (full screen), bubble, side by side, reset, change the background, open camera settings |
| an **Audio** section | Mute / unmute, add music here, record a voice-over from here |
| a **clip** (music, voice-over, video, image) | Move to playhead, split, duplicate, full screen or picture-in-picture, silence the recording while it plays, set the volume, delete |
| an empty **Overlay / Music / Voice-over** track | Insert a file at that point |

Effects added from a section menu apply **only to that section and that track**. For example, a zoom on the Video track does not move the camera or touch the audio.

#### Zoom into a section

1. Split at the start and end of the part you want.
2. Click that section on the **Video** track.
3. Click **Zoom** (or right-click → *Zoom into part of the screen…*).
4. Drag over the area to magnify. It zooms in and out smoothly, for exactly that section.

#### Captions, text and drawings

Pause where something should appear, pick a tool on the left and draw. Each annotation shows for 3 s by default; drag its bar in the lower timeline to move it, or drag its edges to change how long it shows.

#### Music, voice-over and inserted clips

| To… | Do this |
|---|---|
| **Add music** | **Music** (or right-click the Audio track). Pick an MP3, M4A, WAV, AAC, OGG or FLAC file. It is placed at the playhead on the MUSIC track. |
| **Record a voice-over** | Move the playhead, click **Voice-over** and talk while the video plays; click **Stop voice-over** when done. The original sound is muted while you record. |
| **Insert a video clip** | **Video** (or right-click → *Insert video clip here*). It goes on the OVERLAY track and covers the screen while it plays, with its sound mixed in. Right-click → **Picture in picture** to show it in a corner instead. |
| **Insert an image** | Right-click → *Insert image here*. Shows for 4 s; drag its edges to change that. |
| **Drag and drop** | Drop video, audio or image files from Finder / Explorer onto the timeline, at the time you want them. |
| **Move / trim a clip** | Drag the clip to move it; drag its edges to trim it. |
| **Set a clip's volume** | Select it and use the volume slider, or right-click → volume. |

Added files are copied next to the recording, so the project keeps working if the originals move.

#### Camera in the editor

Click **Camera** in the top bar (or right-click the Camera track):

- **Layout**: Bubble, Side by side or Hidden. **Shape**: circle, rounded, rectangle. **Size** slider, corner buttons, **Mirror**, **Border**.
- **Drag the bubble** on the video to move it; drag its lower-right edge to resize it.
- **Per section**: Hide, Face only, Bubble or Side by side for just part of the video (green bars on the Camera track).
- **Background**:

| Option | Result |
|---|---|
| **None** | Camera as recorded |
| **Blur** | You stay sharp, the room is blurred (strength slider) |
| **Templates** | Studio, Ocean, Sunset, Forest, Office, Midnight |
| **Picture…** | Your own image as the background |
| **Only me** | Background removed: only you, floating over the screen recording |

Backgrounds use on-device person detection ([MediaPipe Selfie Segmentation](#-acknowledgements-and-license), bundled with the app). The camera file is never changed, so you can switch at any time.

#### Sound

| Control | What it does |
|---|---|
| **Voice** | Off (as recorded), Natural or Studio enhancement |
| **Volume** | −20 to +18 dB with a limiter |
| **Normalize** | Sets Volume so speech plays at a consistent level |
| **No audio** | Exports without the recording's sound (music and voice-overs are kept) |
| **Mute** | Silences your speakers while editing; does not affect the export |

#### Export

1. Pick **Export: High / Balanced / Small**.
2. Click **Export video** (`Ctrl+E`) and choose where to save.
3. The video plays through once in real time while it renders. The file includes cuts, zooms, annotations, the camera layout and background, inserted clips, music and voice-overs.

**Frame → screenshot** opens the current frame, with everything on it, in the image editor.

### QA session to Word report

For manual test execution, without stopping to edit each screenshot.

![Start a QA session](docs/images/qa-setup.png)

1. Click **QA** on the toolbar → **Start new QA session**.
2. Enter the report title, tester, environment, screenshots per page (1–3) and where to save the `.docx`.
3. From now on, **Snip** and **Screen** go straight into the Word file.
4. For each capture, fill in the test case, step, result (Pass / Fail / Blocked / Info), expected and actual results, and notes.

![QA capture details](docs/images/qa-capture.png)

| Key | Action |
|---|---|
| `Ctrl+Enter` | Save this capture |
| `Esc` | Discard |
| `Alt+1` … `Alt+4` | Set the result |

**Quick mode** skips the details window. The report has a cover page with PASS / FAIL / BLOCKED totals and a results table, then evidence pages. Originals are kept in `<report>_files\`, and `<report>.clipnote-qa.json` lets you **Resume** later.

---

## ⚙️ Settings

Open **⋯** on the toolbar (or the tray / menu-bar icon).

| Setting | Options |
|---|---|
| Toolbar style | Full toolbar (default) or compact floating button; choose which buttons show |
| Recordings / screenshots folder | Any folder |
| Hide toolbar from recordings | On by default (Windows only) |
| Start at sign-in | *Start with Windows* / *Start at login* |

---

## ⌨️ Keyboard shortcuts

**Global**

| Windows | macOS | Action |
|---|---|---|
| `Ctrl+Alt+R` | `Ctrl+Option+R` | Start / stop recording |
| `Ctrl+Alt+P` | `Ctrl+Option+P` | Pause / resume |
| `Ctrl+Alt+S` | `Ctrl+Option+S` | Region screenshot |
| `Ctrl+Alt+F` | `Ctrl+Option+F` | Full-screen screenshot |
| `Ctrl+Alt+D` | `Ctrl+Option+D` | Draw on screen on / off |

In the editors, macOS uses `Cmd` wherever Windows uses `Ctrl`.

**Image editor:** `V` select · `A` arrow · `R` rectangle · `E` ellipse · `P` pen · `H` highlight · `B` blur · `T` text · `C` caption · `N` step · `I` image · `X` crop · `Del` delete · `Ctrl+D` duplicate · `Ctrl+Z` / `Ctrl+Y` undo / redo · `Ctrl+C` copy · `Ctrl+S` save

**Video editor**

| Key | Action |
|---|---|
| `Space` | Play / pause |
| `,` / `.` | Previous / next frame |
| `←` / `→` (`Shift` for 5 s) | Back / forward 1 s |
| `Home` / `End` | Go to start / end |
| `S` | Split at the playhead |
| `Delete` | Delete the selected part or clip |
| `M` | Mute / unmute the selected part |
| `[` / `]` | Delete everything before / after the red line |
| `Ctrl+E` | Export |
| `Ctrl +` / `Ctrl −` / `Ctrl 0` | Zoom the view in / out / fit |
| `Esc` | Close a right-click menu |

---

## 📁 Where your files go

| What | Windows | macOS |
|---|---|---|
| Recordings | `Videos\ClipNote` | `~/Movies/ClipNote` |
| Screenshots | `Pictures\ClipNote` | `~/Pictures/ClipNote` |
| QA reports | `Documents\ClipNote` | `~/Documents/ClipNote` |
| Settings | `%APPDATA%\ClipNote\settings.json` | `~/Library/Application Support/ClipNote` |

Next to each recording:

| File | Purpose |
|---|---|
| `Recording_….mp4` | The screen recording |
| `Recording_….camera.webm` / `.camera.json` | Camera track and its layout (if the camera was on) |
| `Recording_….mp4.clipnote.json` | Your editor changes (auto-saved) |
| `Recording_….audio-*` / `.clip-*` | Music, voice-overs and inserted clips added in the editor |

---

## 🔒 Privacy and security

- **No network access.** All outbound requests are blocked inside the app. No telemetry, analytics, auto-update or cloud upload.
- Capture starts only after you click **Record**, with a visible timer.
- Camera backgrounds and voice enhancement run entirely on your computer.
- Hardened Electron renderer: context isolation, sandbox, no Node.js in pages, strict Content-Security-Policy, IPC checked against the app's own origin.

The summary for IT / security review is in [IT-APPROVAL.md](IT-APPROVAL.md).

---

## 🛠 Build from source

### Prerequisites

| | Windows | macOS |
|---|---|---|
| Node.js | 20+ (22 LTS recommended) | 20+ (22 LTS recommended) |
| Git | ✔ | ✔ |
| Other | — | Xcode Command Line Tools: `xcode-select --install` |

No admin rights are needed.

### Run from source

```bash
git clone https://github.com/afsarali273/ScreenRecord.git
cd ScreenRecord
npm ci          # install the exact dependencies from package-lock.json
npm start       # run ClipNote
```

On macOS, grant **Screen & System Audio Recording** (and Microphone / Camera) to the terminal app you started it from, then run `npm start` again. While running from source, macOS lists the app as **Electron**.

### Build installers

| Platform | Command | Output in `dist/` |
|---|---|---|
| Windows (one step) | `.\scripts\build-windows.ps1` (add `-Clean` for a fresh build) | `ClipNote-Setup-1.0.0.exe`, `ClipNote-1.0.0-x64.zip` |
| Windows (manual) | `npm run dist` | same |
| macOS | `npm run dist:mac` | `ClipNote-1.0.0-mac-{arm64,x64}.dmg` and `.zip` |

macOS builds must be made on a Mac. They are ad-hoc signed but not notarized. Regenerate the macOS icons with `node scripts/make-mac-assets.js`.

### GitHub Actions

[`.github/workflows/build-windows.yml`](.github/workflows/build-windows.yml) builds on Windows and macOS runners.

- **Every push / pull request to `main`:** uploads `ClipNote-Installer`, `ClipNote-Portable`, `ClipNote-macOS-dmg` and `ClipNote-macOS-zip` artifacts (kept 30 days).
- **Release:** push a version tag to publish a GitHub Release with all files:
  ```bash
  git tag v1.0.0
  git push origin v1.0.0
  ```
- **Manual run:** Actions → *Build* → *Run workflow*.

### Code signing (optional, recommended for IT)

- **Windows:** add your certificate as `CSC_LINK` (base64 `.pfx`) and `CSC_KEY_PASSWORD` secrets, and set `"signAndEditExecutable": true` under `build.win` in `package.json`.
- **macOS:** add a Developer ID Application certificate as `CSC_LINK` / `CSC_KEY_PASSWORD` and configure notarization (`APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`) to remove the Gatekeeper step.

---

## 🗂 Project structure

```
ScreenRecord/
├── src/
│   ├── main.js                  # Electron main process: windows, tray, capture, files, IPC
│   ├── preload.js               # the narrow bridge exposed to pages as window.api
│   ├── qa.js                    # QA session → Word (.docx) report
│   ├── assets/                  # app and tray icons
│   └── renderer/                # UI pages
│       ├── toolbar.*            # floating toolbar and recording
│       ├── picker.*             # "what to record" setup
│       ├── snip.*               # region-screenshot overlay
│       ├── draw.* / draw-panel.*  # draw-on-screen layer and its tool panel
│       ├── image-editor.*       # screenshot editor
│       ├── video-editor.*       # video editor: tracks, clips, export
│       ├── annotate.js          # shared drawing / annotation engine
│       ├── facecam.js           # camera layouts (bubble, side by side, face only)
│       ├── camfx.js             # camera backgrounds (blur, templates, only me)
│       ├── voice.js             # voice enhancement chain (Web Audio)
│       ├── qa-*.{html,js}       # QA session windows
│       └── vendor/selfie/       # bundled MediaPipe Selfie Segmentation (Apache-2.0)
├── build/                       # icons, entitlements, electron-builder hooks
├── scripts/                     # build-windows.ps1, make-mac-assets.js
├── test/                        # self-tests
├── docs/images/                 # README screenshots
└── IT-APPROVAL.md               # security summary for IT review
```

---

## 🤝 Contributing

1. Fork the repository and create a branch: `git checkout -b feature/my-change`.
2. `npm ci` and `npm start` to run it; check your change on **both Windows and macOS** where it touches capture, windows or the file system.
3. Keep the app local-only: no network calls, no new runtime dependencies without a good reason (they go into the IT review).
4. Update this README if you change what users see.
5. Open a pull request against `main`. CI builds installers for both platforms.

Bug reports and feature requests are welcome in [Issues](https://github.com/afsarali273/ScreenRecord/issues).

---

## 🧯 Troubleshooting

| Problem | Fix |
|---|---|
| `npm ci` fails | Delete `node_modules` and run `npm ci` again |
| `build-windows.ps1` is blocked | `powershell -ExecutionPolicy Bypass -File .\scripts\build-windows.ps1` |
| The installer is blocked by your company | Use the portable zip, or ask IT to allow-list the signed build |
| SmartScreen warns about the installer | **More info → Run anyway**, or use a signed build |
| macOS: "ClipNote is damaged" / "cannot be opened" | **Open Anyway** in Privacy & Security, or `xattr -dr com.apple.quarantine /Applications/ClipNote.app` |
| macOS: captures show only the wallpaper, or "Screenshot failed" | Allow ClipNote (or your terminal, when running from source) under **Screen & System Audio Recording**, then quit and reopen |
| No voice in recordings | Allow the microphone (macOS: Privacy & Security → Microphone; Windows: Privacy → Microphone → desktop apps) |
| Camera not available | macOS: Privacy & Security → Camera. Windows: Privacy → Camera → *Let desktop apps access your camera* |
| Camera background does nothing | The first use takes a second to start. If the Camera panel says effects could not start, the computer's graphics stack is blocking WebAssembly / WebGL; the recording itself is unaffected |
| A global shortcut does nothing | Another app owns that key. Use the toolbar or tray / menu-bar icon |
| macOS console shows `NSWindow does not support nonactivating panel styleMask` | Harmless warning from the floating-panel windows that let the toolbar show over full-screen apps |
| An added music / video file will not load | Use a common format: MP3, M4A, WAV for audio; MP4 (H.264) or WebM for video |

---

## 🙏 Acknowledgements and license

- [Electron](https://www.electronjs.org/) (MIT) and [electron-builder](https://www.electron.build/) (MIT)
- [docx](https://github.com/dolanmiu/docx) (MIT) for Word reports
- [MediaPipe Selfie Segmentation](https://github.com/google/mediapipe) © Google LLC, Apache License 2.0, bundled unmodified in `src/renderer/vendor/selfie/` for camera backgrounds

ClipNote is released under the **MIT License** (see `package.json`).
