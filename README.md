# Kolam Studio

Turn any image into an animated **kolam** drawing video - rice flour grains tracing the
outline, pulli dots on the floor, and a chalk stick following the line. Everything runs
in the browser; nothing is uploaded anywhere.

Kolam (கோலம்) is the traditional South Indian floor art drawn with rice flour around a
grid of dots (pulli). This app recreates that look from any photo, sketch or SVG.

## Features

- **Image input** - gallery, camera, built-in sample kolams, SVG support
- **Tracing** - contrast threshold, silhouette inversion, Moore-neighbour contour tracing
  with RDP simplification and Chaikin smoothing
- **Looks** - mud floor, black floor, notebook and transparent themes; textured rice or
  smooth line drawing; flour colour; line width; pulli dot grid
- **Format** - 9:16, 4:5, 1:1 and 16:9 outputs, 15 s to 5 min
- **Video export** - WebM (VP8 via WebCodecs), MP4 (H.264 where the browser supports it),
  or a PNG snapshot; MediaRecorder fallback
- **Offline PWA** - installable, works without a network after the first visit
- **English / தமிழ்** interface, all settings remembered
- **Export history** - recent videos are kept locally in IndexedDB

## Getting started

The app uses ES modules, so it needs to be served over HTTP (opening `index.html`
directly from disk will not work).

```bash
# any static server works
python -m http.server 8000
```

Then open <http://localhost:8000>.

Deploying: the project is fully static - enable GitHub Pages on the repository and it
will be served as-is.

`kolam.html` is the original single-file version of the app, kept for reference.

## Project structure

```
index.html          app shell
css/styles.css      all styles
js/app.js           UI wiring, state, playback, export orchestration
js/trace.js         binarise + contour tracing + simplification
js/render.js        canvas renderer (backgrounds, rice grains, chalk)
js/export.js        WebM/MP4 muxers, WebCodecs encoder, MediaRecorder fallback
js/i18n.js          English / Tamil strings
manifest.json       PWA manifest
sw.js               service worker (offline cache)
icons/              app icons
android/            Android wrapper app (WebView + GitHub auto-update)
tools/make-icons.py regenerates the PNG icons (web and Android)
tests/              unit tests for tracing and the muxers
```

## Android app

`android/` is a native Android wrapper for the same web app. It loads the UI in a
WebView (served through `WebViewAssetLoader`), handles the gallery/camera pickers and
streams exported videos to the Downloads folder through a JavaScript bridge.

The web assets are copied into the APK at build time from the repository root, so
there is only one copy of the HTML/CSS/JS.

Open the `android/` folder in Android Studio and press Run, or build from the command
line:

```bash
cd android
./gradlew :app:assembleDebug
```

The APK ends up in `android/app/build/outputs/apk/debug/app-debug.apk`.

### Auto-update from GitHub

While the app is open it checks (on launch, every 15 minutes and when resumed)
`https://api.github.com/repos/Madhan-codar/KOLAM/releases/latest`:

1. If the latest release tag (`v2.0.1` → `2.0.1`) is newer than the installed
   `versionName`, a dialog pops up automatically.
2. Tapping **Update** downloads the release APK with a live progress bar.
3. When the download finishes, the Android installer opens. On Android 8+ the first
   update asks you to allow "Install unknown apps" for Kolam Studio.

To publish an update:

1. Bump `kolam.versionName` in `android/gradle.properties` (the `versionCode` is
   derived automatically).
2. Build the APK.
3. Create a GitHub release with the matching tag, e.g. `v2.0.1`, and attach the APK
   as an asset (any file ending in `.apk`).

Keep using the same signing key for every build - Android refuses to update an app
signed with a different key. (Debug builds use your machine's debug keystore, so
build the update APKs on the same machine, or configure a release keystore.)

## How it works

1. The source image is binarised into a line mask (luminance threshold).
2. Moore-neighbour boundary tracing walks every contour, including holes, and avoids
   re-tracing the same line from diagonal-touching corners.
3. Paths are simplified (Ramer-Douglas-Peucker), smoothed (Chaikin), ordered by
   proximity and scaled to the output canvas.
4. Grain positions are pre-computed along each path and stored in a sorted
   `Float32Array`, so each animation frame only draws the newly revealed grains.
5. Frames are rendered offscreen and encoded with WebCodecs (`VideoEncoder`), then
   muxed into WebM or MP4 by the small muxers in `js/export.js`.

## Browser support

| Feature | Where it works |
| --- | --- |
| Preview, PNG export | All modern browsers |
| WebM export | Chromium / Edge (WebCodecs); other browsers fall back to MediaRecorder |
| MP4 export | Browsers with an H.264 encoder, otherwise WebM is produced |
| Installable / offline | Served over HTTPS or localhost |

## Tests

```bash
node --test
```

Covers binarisation, contour tracing (outer contours, holes, deduplication), path
simplification and both muxers.

## License

MIT - see [LICENSE](LICENSE).
