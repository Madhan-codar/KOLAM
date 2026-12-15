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
tools/make-icons.py regenerates the PNG icons
tests/              unit tests for tracing and the muxers
```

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
