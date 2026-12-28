# H5 Anim Studio

[简体中文](./README.md) | **English**

A **page-flipping H5 animation editor**: lay out text, images and shapes on a canvas, add entrance
animations, preview page by page, and export a static site that can be deployed anywhere. Everything is
stored locally — no backend required.

> This repository contains **no sample works or bundled assets**. The app starts empty: create a work,
> upload your own images/music, then export. It is designed for activity pages, notices, guides and
> product intros built as "vertical pages + per-element entrance animations".

## Download

Windows x64 installer and portable builds are available in
[Releases](https://github.com/cdhyyds/h5-Dooring-simplify/releases).
The binaries are unsigned; if SmartScreen warns, choose "More info → Run anyway".

---

## 1. Getting started

```bash
npm install      # first time
npm run dev      # http://127.0.0.1:5173 (browser mode, data in IndexedDB)
```

Production build / preview:

```bash
npm run build    # outputs dist/
npm run preview
```

Desktop (Tauri 2 + WebView2, data stored on the filesystem, lightweight binary):

```bash
npm run tauri:dev    # start Vite + Tauri desktop window in dev mode
npm run tauri:build  # build Windows installer and standalone exe (src-tauri/target/release/)
```

> Desktop builds require the Rust toolchain and Visual Studio C++ Build Tools (WebView2 is built into Windows 10/11).
> Run `powershell -ExecutionPolicy Bypass -File scripts/tauri-build.ps1 -NoBundle` to build only the standalone executable.

---

## 2. Interface and controls

```
┌──────────────────────────────────────────────────────────────────────────┐
│ ← Work name   ↶ ↷  Saved                       Play page │ Preview │ Export│
├────┬──────────────┬──────────────────────────┬──────────────────────────┤
│Page│              │                          │  Page settings / Props   │
│Add │   375×738    │      selection box       │  ─────────────────────   │
│Asset│  canvas      │                          │  Position / Style / Anim │
│Font│              │                          │  Layer list              │
├────┴──────────────┴──────────────────────────┴──────────────────────────┤
│ Page 1/3                          − 100% +  Fit   Guides                 │
└──────────────────────────────────────────────────────────────────────────┘
```

### Four left panels

| Panel | Contents |
|---|---|
| **Pages** | Page thumbnails; add page / duplicate page / delete / move up-down; click to switch |
| **Add** | Heading / subheading / body text; rectangle / circle / line; **shape presets** (rounded card / pill / badge / numbered dot / diamond / arrows); images are uploaded in the Assets panel |
| **Assets** | Two libraries: **Work assets** (owned by the current work; upload, group into folders, delete — deletion checks canvas usage) and **General assets** (shared by all works; click to **copy one** into this work, a copy rather than a reference). Desktop builds also provide **AI Image Generation** with one-click "Save & insert into current page". Below them, the work's audio files can be set as background music or deleted |
| **Fonts** | **Global**: built-in Heiti / Songti (system fonts covering all CJK characters) plus your imported fonts (ttf/otf/woff/woff2). Select text, then click a font to apply |

### Canvas

- Click to select, `Shift` for multi-select, double-click text to **edit it in place**; click the gray blank area outside the stage to deselect
- Drag to move; 8 handles to resize (`Shift` keeps the aspect ratio)
- **Rotate**: drag the circular rotation handle above the selection (`Shift` snaps to 15°), or enter an exact angle in the "Rotation" field; selection box, handles and resizing all follow the rotation
- **Canvas zoom / pan (Photoshop-like)**: `Ctrl/Cmd/Alt + wheel` zooms around the cursor (0.25x–8x limit), `Ctrl + + / -` zoom, `Ctrl + 0` resets; hold `Space` and drag to pan; click the bottom percentage to reset
- **Locate layer**: the crosshair button on a layer row scrolls the canvas to that element; the crosshair in the layer header locates the current selection
- Hold `Shift` while dragging to lock one axis; snapping to other elements' left/center/right,
  top/middle/bottom and the canvas center line, with red guides
- Align buttons in the properties panel: left / horizontal center / right / top / vertical center /
  bottom (relative to the canvas, the parent group, or the multi-selection)
- Text selection is disabled on the canvas (no blue highlight while shift-selecting); text can only be
  selected after entering edit mode
- Dark floating toolbar on the right: move up / move down / lock / ungroup / duplicate / delete
- Dashed lines are content safe-area guides (can be toggled off in the footer)

### Text (edit in place, no tags)

- **Double-click text on the canvas** to edit (Enter creates a paragraph); clicking elsewhere saves
- The "Content" field shows **plain text**, one line per paragraph, without `<p>` tags. Switch to
  "Source" when you need the raw HTML
- The text box grows with font size, line height and content; "Fit content" adjusts width and height
- New text layers are named after their first line so they are easy to find in the layer list
- New elements that overlap existing ones are automatically moved down and centered

### Groups

| Goal | How |
|---|---|
| See what is inside a group | The layer tree expands groups by default; children are indented. Click the caret to collapse |
| Select a child | ① click its row in the layer tree; ② double-click on the canvas to enter the group; ③ press `Esc` to go back to the parent group |
| Know which level you are on | A selected child gets an **orange dashed** box, the footer says "inside group", and the properties panel shows a breadcrumb + the parent group |
| Create a group | Select multiple elements (canvas `Shift`-click / layer tree `Shift`-click) → floating "Group" button, layer header "Group", or `Ctrl+G` |
| Ungroup | Select a group → floating "Ungroup", layer header "Ungroup", or `Ctrl+Shift+G` |

Children can be moved, resized, styled and animated individually. Grouping requires elements at the
**same level** (ungroup first if they are not).

### Drag-and-drop layer ordering (like Photoshop)

Drag a row in the layer list:

| Drop target | Result |
|---|---|
| Upper/lower half of another row | Insert above/below it (same level; child coordinates are converted automatically) |
| **Middle of a group row** (dashed highlight) | Move into that group as its topmost child |
| Bottom hint bar | Move to the very bottom |
| From inside a group to a normal row | Move out of the group to the page root |

Blue/dashed hints appear while dragging; `Ctrl+Z` undoes the drop. Locked layers (🔒) cannot be dragged.

### Right panel

- **Nothing selected** → page settings: background color (solid / linear gradient), background image,
  music, apply background color to all pages
  - Music: **work music** + **general music** (copied into the work when selected, not referenced)
- **Element selected** → position & size, type-specific style panel, entrance animation, layer actions
- **Gradient colors**: shape fill, text color and page background all support solid ↔ linear gradient;
  gradients have start/end colors and an angle (0°–360°), rendered consistently in the canvas, preview,
  exported HTML and long image
- **Bottom** → layer list: select, show/hide, lock, drag to reorder

### Animations

Seven entrance animations:

| Name | Effect |
|---|---|
| Fade in | opacity 0 → 1 |
| Expand up | vertical unfold from the bottom with a slight bounce |
| Expand down | vertical unfold from the top with a slight bounce |
| Pop in | scale up, then bounce back to the original size |
| Elastic fade | scale from 0 with a springy motion |
| Slide in from left | translate in from the left |
| 3D flip | rotate in around the X axis |

Per element: type / delay (ms) / duration (ms) / easing (linear, smooth, ease-in, ease-out, ease-in-out).
Two batch tools: **Apply to all on this page** and **Batch delay…** (start delay + per-layer increment).
"Play page" in the header previews the current page animation immediately.

### Playback page (preview / exported static page)

- **On open**: the stage is centered with CSS, the fit scale is calculated first, then the stage fades in
  (0.18s) — it never flies in from a corner. The fade-in starts on a **blank page**; the first page's
  entrance animations start only after fonts and the first page's images are ready (images wait at most
  1.2s)
- Pages are positioned in the HTML from the start (first page on top, the rest below), so the stack never
  slides down on load
- **Autoplay**: background music starts as soon as the page loads. If the browser blocks autoplay (common
  on mobile first visit), the first touch/click starts it. The preview iframe has `allow="autoplay"`;
  the desktop build plays immediately
- **Music button**: the note rotates while playing; click to pause (rotation freezes at the current
  angle); click again to resume
- **Swipe hint**: multi-page works show a bouncing arrow + "swipe up" at the bottom center; it fades out
  on the last page
- Paging: swipe / wheel / arrow keys; a thin progress bar on the right shows the current page
- **Loop**: swiping past the last page returns to page 1 (and backwards from page 1 goes to the last
  page), with consistent slide directions
- Buttons and hints are anchored to the **work page** corners/edges (not the browser window), so they
  look the same on phones, tablets and desktop

### Shortcuts

| Action | Shortcut |
|---|---|
| Undo / redo | `Ctrl+Z` / `Ctrl+Shift+Z` (or `Ctrl+Y`) |
| Duplicate element | `Ctrl+D` |
| Group / ungroup | `Ctrl+G` / `Ctrl+Shift+G` |
| Delete | `Delete` / `Backspace` |
| Nudge | arrow keys 1px (`Shift` 10px) |
| Deselect / exit edit | `Esc` |
| Canvas zoom in / out | `Ctrl + +` / `Ctrl + -` (or `Ctrl/Cmd/Alt + wheel`) |
| Reset canvas zoom | `Ctrl + 0` (or click the bottom percentage / "Reset") |
| Pan canvas | Hold `Space` and drag |

---

## 3. Export

Four options in the export menu:

1. **Export ZIP** — for deployment:

```
my-work.zip
├── index.html
├── css/style.css      fonts (base64) + element styles
├── css/anim.css       generated @keyframes and playback rules
├── js/app.js          paging / scaling / animation replay / music
├── assets/img/*       images used by the work
├── assets/audio/*     background music (real extension: mp3 / m4a / wav / ogg)
└── source.json        source data, can be imported again
```

Unzip and upload the folder to any static host (COS/OSS/Vercel/Nginx). You can also **double-click
`index.html`** locally (verified on desktop with `file://`: positioning, scaling, animations and the
music button all work; the first click tries to play music).

2. **Export single-file HTML** — images, fonts and music inlined; one file to share.
3. **Export long image** — stitches all pages vertically into one continuous PNG/JPG (static final frame, no animations). A preview dialog lets you adjust page gap (0 = seamless), 1x/2x scale and PNG/JPG format before exporting.
4. **Export source JSON** — for backup/migration; "Import JSON" in the work list restores it.

> **Assets are materialized on import**: images/audio referenced by the work are copied into the
> importing work's own asset library, so the receiver can reuse, group, replace or delete them. They go
> into "Uncategorized" and do not touch existing folders.

### Font subsetting (automatic on export)

- Imported fonts are subset to **only the characters actually used** in the work; ttf / otf / woff /
  woff2 are supported
- **The local font library stays complete**; the editor canvas and preview are unaffected. Only the
  exported artifact is subset
- Measured: a 9.5MB font with 4 used characters becomes about **3KB** in the export
- Implementation: HarfBuzz (wasm) for subsetting; woff2 is decoded to ttf with wawoff2; woff1 is
  inflated with pako
- If you change text after exporting, export again (the subset is calculated from the text at export
  time)

---

## 4. General asset management (Home → "General assets")

A library shared by all works and **owned by none of them**. When a work needs an asset, click
"Copy one" to copy it into that work.

| Feature | Description |
|---|---|
| Upload | Images and audio can be uploaded; when a folder is selected, uploads go straight into it (asset kind is validated) |
| Separate folders | **Images** and **audio** use completely separate folders. Defaults: Images (`Background / Decoration / Cards & QR / Illustration / Icon / Screenshot`), Audio (`Background Music / Sound Effects / Voiceover`). Drag to classify, filter, create, rename and delete |
| Image / audio | Browse by type, search by name, show size, preview audio |
| **AI Image Generation (desktop)** | Supports **text-to-image** and **reference-image editing** (pick up to 4 images from General assets or upload temporary refs). Preview results, save into any image folder, reuse outputs as new references, or insert straight onto the current canvas page from the editor |
| Delete | General assets are stored once; deleting does not affect copies already in works |

### Supported AI Image Protocols

Open **AI Settings** in General assets or the editor assets panel to manage multiple profiles and use one-click templates:

| Protocol | Providers / example models | Notes |
|---|---|---|
| **OpenAI-compatible** | OpenAI (`gpt-image-2.6-flare`), Zhipu (`glm-image`), MiniMax (`MiniMax-H3-Image`), Recraft (`recraftv4_1`), relays | Auto-adapts Zhipu watermark disable, MiniMax JSON `/images/edits` & `data[].error` extraction; supports native transparent PNG where the model supports it |
| **Google Gemini** | `gemini-nano-banana-3`, `gemini-3-pro-image` | Uses `v1beta` `generateContent` with `inlineData` refs and `imageConfig.background: "TRANSPARENT"` |
| **Alibaba Bailian** | Token Plan (`wan2.7-image`, `wan2.7-image-pro`, `qwen-image-*`) & legacy Wanx | `sk-sp-` keys route to sync `multimodal-generation` with watermark off; legacy models use async polling |
| **Volcengine Ark (Seedream)** | `doubao-seedream-5-5-261028` | Sync API, watermark disabled by default (`watermark: false`), native transparent PNG & multi-image refs |
| **Black Forest Labs (FLUX)** | `flux-3.1-image`, FLUX.2 series | `x-key` auth + `polling_url` async polling, up to 10 reference images & `1K`/`2K`/`4K` tiers |

> **Security**: API keys are stored solely in `<config_dir>/h5-anim-studio/ai-config.json` (e.g. `%APPDATA%\h5-anim-studio\ai-config.json` on Windows), outside the workspace so they are never bundled into work JSON/ZIP exports. You can also enter `env:VAR_NAME` to read from an environment variable. All HTTP requests run through the Rust backend.

---

## 5. Data storage and migration

**Two run modes with different storage but identical export/import rules:**

| Mode | Data location | Notes |
|---|---|---|
| Browser (`npm run dev`) | The browser's **IndexedDB** | Tied to that browser; use "Export JSON" to move between browsers |
| Desktop (exe, Tauri 2) | **Workspace directory** (filesystem) | Defaults to `Documents\H5动画工坊` (created if missing); works/assets/fonts are plain files |

Desktop workspace layout (`<data dir>` can be viewed/changed via "Data directory" on the home page):

```
<data dir>\
├── works\<work-id>.json             work data
├── assets\<asset-id>.json           asset metadata (name/type)
├── assets\<asset-id>.png/.jpg/.mp3  original images/audio (openable with system apps)
├── fonts\<font-id>.woff             imported fonts (ttf/otf/woff/woff2 kept as-is)
└── index\
    ├── studio.json                  workspace marker
    ├── global-assets.json           general asset index
    └── global-asset-folders.json    general asset folder index
```

- On first launch the app automatically uses `Documents\H5动画工坊`: it reuses the folder if it exists
  and creates it if missing, with no directory picker
- The desktop app remembers the last data directory; it falls back to the default only when that
  record is invalid (folder deleted / not a workspace)
- Home → "Data directory" → "Change directory…" **copies** the current data to the new directory and
  switches (the old directory is kept as a backup)
- Moving to another computer: copy the whole workspace directory and select it with "Change
  directory…"
- Automation/enterprise deployments can set `H5_WORKSPACE=<dir>` to skip the picker
- Browser mode still uses IndexedDB; both modes share the same storage interface and UI/export behavior
- **Desktop export** (ZIP / single-file HTML / work JSON) opens the system "Save as" dialog

**Assets and migration rules:**

- **Two asset layers**: general assets (one global copy) + work assets (a copy per work); JSON export
  only bundles work assets
- **Work JSON export** embeds work assets as base64 in `__bundle.assets`; import writes them back, so
  the work is fully reproducible on another machine
- Base64 is about 1.33× the original size. Prefer **Export ZIP** for sharing (no inflation, ready to
  deploy)
- Old works with special asset references are migrated to the work's own assets when opened (one-time)
- This repository ships no sample works or assets; everything is created/uploaded by the user

---

## 6. Project structure

```
src/
├── types.ts              work / page / layer data model
├── store.ts              zustand editor state (selection, undo/redo, autosave)
├── actions.ts            semantic operations (props/layers/grouping/pages…)
├── sanitize.ts           import/render data sanitizing (HTML/colors/ids/numbers)
├── db.ts                 storage: workspace files on desktop / IndexedDB in browser
├── desktop.ts            desktop bridge (auto-detects Tauri 2 / IndexedDB fallback)
├── ai-image.ts           AI image types, 5 protocols, quick templates & IPC wrappers
├── assets.ts             asset URLs / loading / extensions
├── assets-global.ts      general asset library (upload/copy to work/legacy migration)
├── factory.ts            create work, text/image/shape layers
├── ErrorBoundary.tsx     render error fallback
├── data/
│   ├── animations.ts     7 keyframe sets + rule generation
│   └── fonts.ts          font definitions
├── render/
│   ├── html.ts           work → HTML (shared by editor/preview/export)
│   ├── css.ts            base styles + paging runtime script
│   ├── build.ts          work → static site (including inline mode)
│   └── exportZip.ts      ZIP / single file / JSON download and import restore
├── studio/
│   ├── Canvas.tsx        canvas: selection, dragging, resizing, inline editing
│   ├── Inspector.tsx     right panel + layer tree
│   ├── LeftPanels.tsx    pages / add / assets / fonts
│   ├── AssetsPanel.tsx   editor assets panel (with AI generate & insert)
│   ├── AiSettingsModal.tsx AI model profile & template settings modal
│   ├── AiGenerateModal.tsx AI text-to-image / reference-to-image modal
│   └── useLocalAssets.ts objectURL cache for local assets
└── pages/
    ├── WorksList.tsx     work list (import, legacy migration, cleanup on delete)
    ├── Studio.tsx        editor
    ├── AssetsManager.tsx general asset management (separate image/audio folders + AI)
    └── Preview.tsx       preview (same renderer as export)
src-tauri/                Tauri 2 Rust backend (workspace I/O, builtin resolver, 5 AI image proxies)
public/vendor/            HarfBuzz wasm and woff2 decoder for font subsetting
scripts/
├── tauri-build.ps1       Tauri 2 build helper script
└── serve-lan.mjs         serve an exported folder on the LAN for mobile preview
```

---

## 7. Data and tests

- Changes are autosaved after a 500ms debounce; the header shows "Saving/Saved". Desktop writes workspace
  files (temp file + rename); the browser writes IndexedDB
- **General assets** are one global list (`global-assets`); any work can copy from it. **Work assets**
  are recorded in `work.assets` (each with its own Blob). Deletion checks canvas references first, then
  whether other works still use the blob, and deleting a work cleans up blobs that only belonged to it
- **Fonts are global**: imported fonts live in IndexedDB (`font:*`) and are shared by all works; they
  are inlined as base64 on export when needed
- Uploaded images/fonts/music are Blobs — no backend. Export writes them as separate files or inlines
  them
- **Import safety**: external JSON goes through structural validation and an HTML whitelist (scripts,
  event attributes, invalid ids/paths and non-data assets are dropped) to prevent XSS, CSS injection and
  out-of-workspace file writes
- **Rust unit tests**: `cd src-tauri && cargo test --lib` covers workspace path safety, atomic writes, AI config persistence, `env:` key lookup, 5 protocol payload builders, BFL polling classification and OpenAI/MiniMax item parsing
- **Frontend checks**: `npm run typecheck` and `npm run build`

---

## 8. Desktop packaging (Tauri 2)

The desktop shell uses **Tauri 2 (Rust + system WebView2)** instead of Electron, shrinking the clean standalone executable to ~**4 MB**.
- Configuration lives in `src-tauri/tauri.conf.json` (`identifier: "com.h5studio.desktop"`, `csp` enables `blob:` for preview iframes)
- Dev window: `npm run tauri:dev`
- Release build: `npm run tauri:build` (or `npx tauri build --no-bundle` for `src-tauri/target/release/h5_anim_studio.exe`)
- `src-tauri/Cargo.toml` release profile enables `opt-level = "s"`, `lto = true`, `codegen-units = 1`, `panic = "abort"` and `strip = true`

---

## License

[MIT](./LICENSE)
