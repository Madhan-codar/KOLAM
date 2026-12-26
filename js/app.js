/* Kolam Studio - application shell */

import { translate as t } from './i18n.js';
import { binarize, tracePaths } from './trace.js';
import { KolamRenderer } from './render.js';
import { exportVideo, saveBlob, hasAndroidBridge } from './export.js';
import { extractColorKolam } from './color.js';
import { extractDotKolam } from './dots.js';

const $ = id => document.getElementById(id);

/* ---------------- Elements ---------------- */

const els = {
  sourceCanvas: $('sourceCanvas'),
  renderCanvas: $('renderCanvas'),
  canvasContainer: $('canvasContainer'),
  emptyPlaceholder: $('emptyPlaceholder'),

  fileInput: $('fileInput'),
  cameraInput: $('cameraInput'),
  processBtn: $('processBtn'),
  playBtn: $('playBtn'),
  recordBtn: $('recordBtn'),
  statusPill: $('statusPill'),
  invertToggle: $('invertToggle'),
  threshold: $('threshold'),
  threshVal: $('threshVal'),

  seekBar: $('seekBar'),
  timeElapsed: $('timeElapsed'),
  timeTotal: $('timeTotal'),

  exportBanner: $('exportBanner'),
  downloadLink: $('downloadLink'),
  shareBtn: $('shareBtn'),
  dismissExportBtn: $('dismissExportBtn'),

  themeChips: $('themeChips'),
  styleSegmented: $('styleSegmented'),
  durationChips: $('durationChips'),
  aspectChips: $('aspectChips'),
  resolutionChips: $('resolutionChips'),
  presetChips: $('presetChips'),
  colorSwatches: $('colorSwatches'),
  customColor: $('customColor'),
  lineWidth: $('lineWidth'),
  lineWidthVal: $('lineWidthVal'),
  pulliToggle: $('pulliToggle'),

  sampleRow: $('sampleRow'),
  historyList: $('historyList'),
  historyEmpty: $('historyEmpty'),

  stripBar: $('stripBar'),
  panel: $('panel'),
  updateBtn: $('updateBtn'),
  versionLabel: $('versionLabel'),

  menuBtn: $('menuBtn'),
  drawer: $('drawer'),
  drawerBackdrop: $('drawerBackdrop'),
  drawerClose: $('drawerClose'),
  modeLine: $('modeLine'),
  modeColor: $('modeColor'),
  modeDot: $('modeDot'),
  stripLook: $('stripLook'),
  traceSettingsCard: $('traceSettingsCard'),

  bwPrompt: $('bwPrompt'),
  copyPromptBtn: $('copyPromptBtn'),
  copyStatus: $('copyStatus')
};

const srcCtx = els.sourceCanvas.getContext('2d', { willReadFrequently: true });

const ASPECT_PRESETS = {
  '9:16': [540, 960],
  '4:5': [720, 900],
  '1:1': [720, 720],
  '16:9': [960, 540]
};

const PRESETS = {
  classic: { theme: 'brown_rice', style: 'textured', flourColor: '', lineWidth: 5, pulli: true, duration: 60, aspect: '9:16' },
  notebook: { theme: 'notebook_pen', style: 'smooth', flourColor: '', lineWidth: 3, pulli: false, duration: 45, aspect: '9:16' },
  neon: { theme: 'black_rice', style: 'smooth', flourColor: '#00e5ff', lineWidth: 4, pulli: false, duration: 30, aspect: '1:1' },
  gold: { theme: 'black_rice', style: 'textured', flourColor: '#ffd479', lineWidth: 6, pulli: true, duration: 60, aspect: '9:16' }
};

/* ---------------- State ---------------- */

const SETTINGS_KEY = 'kolam_settings_v2';

const state = {
  lang: 'en',
  theme: 'brown_rice',
  style: 'textured',
  duration: 60,
  aspect: '9:16',
  flourColor: '',
  lineWidth: 5,
  pulli: true,
  resolution: 1080,
  mode: 'line',
  colorResult: null,
  dotResult: null,
  rawPaths: [],
  imageW: 0,
  imageH: 0
};

let sourceImageData = null;
let renderer = null;
let animFrame = null;
let isPlaying = false;
let isExporting = false;
let exportCancelled = false;
let lastVideoBlob = null;
let lastVideoName = 'kolam.webm';
let lastDownloadUrl = null;

const lastStatus = { key: 'statusChoose', vars: {} };

/* ---------------- Settings persistence ---------------- */

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) {
      const legacyLang = localStorage.getItem('kolam_lang');
      if (legacyLang === 'ta' || legacyLang === 'en') state.lang = legacyLang;
      return;
    }
    const saved = JSON.parse(raw);
    const allowed = ['lang', 'theme', 'style', 'duration', 'aspect', 'flourColor', 'lineWidth', 'pulli', 'resolution', 'mode'];
    for (const key of allowed) {
      if (saved[key] !== undefined) state[key] = saved[key];
    }
    // Migrate the old "transparent" theme to white paper.
    if (state.theme === 'empty') state.theme = 'white_paper';
  } catch {
    /* ignore corrupt storage */
  }
  if (!ASPECT_PRESETS[state.aspect]) state.aspect = '9:16';
  if (!['textured', 'smooth', 'double'].includes(state.style)) state.style = 'textured';
  if (!['brown_rice', 'black_rice', 'notebook_pen', 'white_paper'].includes(state.theme)) state.theme = 'brown_rice';
  if (![540, 1080, 1440, 2160].includes(Number(state.resolution))) state.resolution = 1080;
  if (!['line', 'color', 'dot'].includes(state.mode)) state.mode = 'line';
}

function saveSettings() {
  try {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        lang: state.lang,
        theme: state.theme,
        style: state.style,
        duration: state.duration,
        aspect: state.aspect,
        flourColor: state.flourColor,
        lineWidth: state.lineWidth,
        pulli: state.pulli,
        resolution: state.resolution,
        mode: state.mode
      })
    );
  } catch {
    /* storage may be unavailable */
  }
}

/* ---------------- Error reporting ---------------- */

const WEB_VERSION = '2.0.17';

function reportError(err) {
  const message = (err && (err.message || (err.reason && err.reason.message))) || String(err);
  console.error(err);
  els.statusPill.textContent = `⚠ ${message}`.slice(0, 90);
  els.statusPill.className = 'status-pill recording';
}

window.addEventListener('error', event => {
  if (event.error) reportError(event.error);
});

window.addEventListener('unhandledrejection', event => {
  reportError(event.reason);
});

// Handy from DevTools / adb: window.kolamDiagnostics()
window.kolamDiagnostics = () => ({
  webVersion: WEB_VERSION,
  status: lastStatus.key,
  paths: state.rawPaths.length,
  theme: state.theme,
  style: state.style,
  aspect: state.aspect,
  duration: state.duration,
  resolution: state.resolution,
  android: hasAndroidBridge() ? window.AndroidBridge.getVersion() : null
});

/* ---------------- Localisation ---------------- */

function setStatus(key, vars = {}, cls = '') {
  lastStatus.key = key;
  lastStatus.vars = vars;
  els.statusPill.textContent = t(state.lang, key, vars);
  els.statusPill.className = 'status-pill' + (cls ? ' ' + cls : '');
}

function applyLanguage(lang) {
  state.lang = lang;
  document.documentElement.lang = lang;
  document.querySelectorAll('.lang-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.lang === lang);
  });
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const text = t(lang, el.dataset.i18n);
    if (el.tagName === 'TEXTAREA') el.value = text;
    else el.textContent = text;
  });
  document.querySelectorAll('[data-i18n-aria]').forEach(el => {
    el.setAttribute('aria-label', t(lang, el.dataset.i18nAria));
  });
  els.playBtn.textContent = t(lang, isPlaying ? 'stopBtn' : 'playBtn');
  updateRecordLabel();
  els.statusPill.textContent = t(lang, lastStatus.key, lastStatus.vars);
  saveSettings();
}

function updateRecordLabel() {
  els.recordBtn.textContent = isExporting
    ? t(state.lang, 'cancelBtn')
    : t(state.lang, 'downloadBtn');
}

/* ---------------- Helpers ---------------- */

function formatTime(secs) {
  const s = Math.max(0, Math.floor(secs));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function setProgress(p) {
  const v = Math.max(0, Math.min(1, p));
  if (els.seekBar) els.seekBar.value = String(Math.round(v * 1000));
  els.timeElapsed.textContent = formatTime(v * state.duration);
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function formatDate(ts) {
  try {
    return new Date(ts).toLocaleDateString(state.lang === 'ta' ? 'ta-IN' : 'en-GB', {
      day: 'numeric',
      month: 'short'
    });
  } catch {
    return new Date(ts).toISOString().slice(0, 10);
  }
}

function setActiveChip(container, value) {
  if (!container) return;
  container.querySelectorAll('.chip, .seg-btn').forEach(el => {
    el.classList.toggle('active', el.dataset.value === String(value));
  });
}

function switchSection(targetId) {
  document.querySelectorAll('.panel-section').forEach(section => {
    section.classList.toggle('active', section.id === targetId);
  });
  document.querySelectorAll('.strip-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.section === targetId);
  });
  if (els.panel) els.panel.scrollTop = 0;
}

function svgToDataUrl(svg) {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

/* ---------------- Renderer ---------------- */

function createRenderer() {
  renderer = new KolamRenderer(els.renderCanvas);
  const [w, h] = ASPECT_PRESETS[state.aspect];
  renderer.resize(w, h);
  renderer.setTheme(state.theme);
  renderer.setStyle(state.style);
  renderer.setOptions({ flourColor: state.flourColor, lineWidth: state.lineWidth, pulliDots: state.pulli });
  renderer.onChalkLoad = () => {
    if (state.rawPaths.length || renderer.lastProgress >= 0) {
      renderer.drawFrame(renderer.lastProgress >= 0 ? renderer.lastProgress : 1);
    }
  };
}

function showSourceInStage() {
  if (!sourceImageData) return;
  const ctx = els.renderCanvas.getContext('2d');
  const W = els.renderCanvas.width;
  const H = els.renderCanvas.height;
  ctx.fillStyle = '#080a0e';
  ctx.fillRect(0, 0, W, H);
  const iw = sourceImageData.width;
  const ih = sourceImageData.height;
  const scale = Math.min(W / iw, H / ih) * 0.9;
  const w = iw * scale;
  const h = ih * scale;
  ctx.drawImage(els.sourceCanvas, (W - w) / 2, (H - h) / 2, w, h);
}

function applyAspect() {
  const [w, h] = ASPECT_PRESETS[state.aspect] || ASPECT_PRESETS['9:16'];
  renderer.resize(w, h);
  if (state.mode === 'color' && state.colorResult) {
    prepareColorStage();
    drawColorStage(1);
    return;
  }
  if (state.mode === 'dot' && state.dotResult) {
    prepareDotStage();
    drawDotStage(1);
    return;
  }
  if (state.rawPaths.length) renderer.setSource(state.rawPaths, state.imageW, state.imageH);
  else showSourceInStage();
}

function refreshAll() {
  if (isPlaying) stopPlayback(false);
  renderer.setTheme(state.theme);
  renderer.setStyle(state.style);
  renderer.setOptions({ flourColor: state.flourColor, lineWidth: state.lineWidth, pulliDots: state.pulli });
  applyAspect();
  els.timeTotal.textContent = formatTime(state.duration);
  syncControls();
  if (state.mode === 'color' && state.colorResult) drawColorStage(1);
  else if (state.mode === 'dot' && state.dotResult) drawDotStage(1);
  else if (state.rawPaths.length) renderer.drawFrame(1);
  saveSettings();
}

function syncControls() {
  setActiveChip(els.themeChips, state.theme);
  setActiveChip(els.styleSegmented, state.style);
  setActiveChip(els.aspectChips, state.aspect);
  setActiveChip(els.durationChips, state.duration);
  setActiveChip(els.resolutionChips, state.resolution);

  const matchingPreset = Object.entries(PRESETS).find(([, preset]) =>
    preset.theme === state.theme &&
    preset.style === state.style &&
    preset.flourColor === state.flourColor &&
    preset.lineWidth === state.lineWidth &&
    preset.pulli === state.pulli
  );
  setActiveChip(els.presetChips, matchingPreset ? matchingPreset[0] : '');

  els.colorSwatches.querySelectorAll('.swatch').forEach(swatch => {
    swatch.classList.toggle('active', swatch.dataset.color === state.flourColor);
  });
  if (/^#[0-9a-f]{6}$/i.test(state.flourColor)) els.customColor.value = state.flourColor;
  els.lineWidth.value = state.lineWidth;
  els.lineWidthVal.textContent = state.lineWidth;
  els.pulliToggle.checked = state.pulli;
}

/* ---------------- Image loading ---------------- */

function loadImageUrl(url, revoke = false) {
  const img = new Image();
  img.onload = () => {
    if (revoke) URL.revokeObjectURL(url);
    const maxSide = 480;
    const scale = Math.min(maxSide / img.width, maxSide / img.height, 1);
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));

    els.sourceCanvas.width = w;
    els.sourceCanvas.height = h;
    srcCtx.fillStyle = '#ffffff';
    srcCtx.fillRect(0, 0, w, h);
    srcCtx.drawImage(img, 0, 0, w, h);

    sourceImageData = srcCtx.getImageData(0, 0, w, h);
    els.emptyPlaceholder.classList.add('hidden');
    els.processBtn.disabled = false;
    els.playBtn.disabled = true;
    els.recordBtn.disabled = true;
    state.rawPaths = [];
    state.imageW = 0;
    state.imageH = 0;
    renderer.setSource([], 0, 0);
    showSourceInStage();
    els.exportBanner.classList.add('hidden');
    setStatus('statusLoaded', { w, h }, 'active');
    traceCurrentImage({ auto: true });
  };
  img.onerror = () => {
    if (revoke) URL.revokeObjectURL(url);
    setStatus('statusImageError');
  };
  img.src = url;
}

function handleFile(file) {
  if (!file) return;
  loadImageUrl(URL.createObjectURL(file), true);
}

/* ---------------- Samples ---------------- */

const SAMPLE_LOTUS = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">
<rect width="400" height="400" fill="#ffffff"/>
<g fill="none" stroke="#111111" stroke-width="6" stroke-linecap="round">
<path d="M200 45 C 265 115, 265 190, 200 250 C 135 190, 135 115, 200 45 Z"/>
<path d="M200 45 C 265 115, 265 190, 200 250 C 135 190, 135 115, 200 45 Z" transform="rotate(90 200 200)"/>
<path d="M200 45 C 265 115, 265 190, 200 250 C 135 190, 135 115, 200 45 Z" transform="rotate(180 200 200)"/>
<path d="M200 45 C 265 115, 265 190, 200 250 C 135 190, 135 115, 200 45 Z" transform="rotate(270 200 200)"/>
<circle cx="200" cy="200" r="24"/>
<circle cx="200" cy="200" r="10"/>
</g></svg>`;

const SAMPLE_DIAMOND = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">
<rect width="400" height="400" fill="#ffffff"/>
<g fill="none" stroke="#111111" stroke-width="5" stroke-linecap="round" stroke-linejoin="round">
<path d="M200 35 C 300 135, 300 265, 200 365 C 100 265, 100 135, 200 35 Z"/>
<path d="M200 85 C 270 155, 270 245, 200 315 C 130 245, 130 155, 200 85 Z"/>
<path d="M200 135 C 240 175, 240 225, 200 265 C 160 225, 160 175, 200 135 Z"/>
<path d="M35 200 C 135 100, 265 100, 365 200 C 265 300, 135 300, 35 200 Z"/>
</g></svg>`;

const SAMPLE_SIKKU = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">
<rect width="400" height="400" fill="#000000"/>
<g fill="none" stroke="#ffffff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round">
<polygon points="200,40 360,200 200,360 40,200"/>
<polygon points="200,100 300,200 200,300 100,200"/>
<polygon points="115,115 285,115 285,285 115,285"/>
<path d="M200 12 C 218 34, 218 58, 200 76 C 182 58, 182 34, 200 12 Z"/>
<path d="M200 12 C 218 34, 218 58, 200 76 C 182 58, 182 34, 200 12 Z" transform="rotate(90 200 200)"/>
<path d="M200 12 C 218 34, 218 58, 200 76 C 182 58, 182 34, 200 12 Z" transform="rotate(180 200 200)"/>
<path d="M200 12 C 218 34, 218 58, 200 76 C 182 58, 182 34, 200 12 Z" transform="rotate(270 200 200)"/>
<path d="M200 122 C 224 152, 224 182, 200 202 C 176 182, 176 152, 200 122 Z"/>
<path d="M200 122 C 224 152, 224 182, 200 202 C 176 182, 176 152, 200 122 Z" transform="rotate(90 200 200)"/>
<path d="M200 122 C 224 152, 224 182, 200 202 C 176 182, 176 152, 200 122 Z" transform="rotate(180 200 200)"/>
<path d="M200 122 C 224 152, 224 182, 200 202 C 176 182, 176 152, 200 122 Z" transform="rotate(270 200 200)"/>
</g>
<g fill="#ffffff">
<circle cx="70" cy="70" r="5"/><circle cx="135" cy="70" r="5"/><circle cx="200" cy="70" r="5"/><circle cx="265" cy="70" r="5"/><circle cx="330" cy="70" r="5"/>
<circle cx="70" cy="135" r="5"/><circle cx="135" cy="135" r="5"/><circle cx="200" cy="135" r="5"/><circle cx="265" cy="135" r="5"/><circle cx="330" cy="135" r="5"/>
<circle cx="70" cy="200" r="5"/><circle cx="135" cy="200" r="5"/><circle cx="200" cy="200" r="5"/><circle cx="265" cy="200" r="5"/><circle cx="330" cy="200" r="5"/>
<circle cx="70" cy="265" r="5"/><circle cx="135" cy="265" r="5"/><circle cx="200" cy="265" r="5"/><circle cx="265" cy="265" r="5"/><circle cx="330" cy="265" r="5"/>
<circle cx="70" cy="330" r="5"/><circle cx="135" cy="330" r="5"/><circle cx="200" cy="330" r="5"/><circle cx="265" cy="330" r="5"/><circle cx="330" cy="330" r="5"/>
</g></svg>`;

const SAMPLES = [
  { key: 'lotus', labelKey: 'sampleLotus', svg: SAMPLE_LOTUS },
  { key: 'diamond', labelKey: 'sampleDiamond', svg: SAMPLE_DIAMOND },
  { key: 'sikku', labelKey: 'sampleSikku', svg: SAMPLE_SIKKU }
];

function renderSamples() {
  els.sampleRow.textContent = '';
  for (const sample of SAMPLES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sample-btn';
    const img = document.createElement('img');
    img.alt = '';
    img.src = svgToDataUrl(sample.svg);
    const label = document.createElement('span');
    label.dataset.i18n = sample.labelKey;
    label.textContent = t(state.lang, sample.labelKey);
    btn.append(img, label);
    btn.addEventListener('click', () => loadImageUrl(svgToDataUrl(sample.svg)));
    els.sampleRow.append(btn);
  }
}

/* ---------------- Black & white prompt helper ---------------- */

els.copyPromptBtn.addEventListener('click', async () => {
  const text = els.bwPrompt.value;
  try {
    await navigator.clipboard.writeText(text);
  } catch (_) {
    els.bwPrompt.select();
    document.execCommand('copy');
  }
  els.copyStatus.textContent = t(state.lang, 'bwCopied');
});

/* ---------------- Tracing ---------------- */

let traceTimer = null;

function traceCurrentImage({ auto = false, play = false } = {}) {
  if (!sourceImageData) return;
  setStatus('statusTracing', {}, 'active');
  els.processBtn.disabled = true;

  setTimeout(() => {
    try {
      if (state.mode === 'color') {
        traceColorImage();
        return;
      }
      if (state.mode === 'dot') {
        traceDotImage();
        return;
      }
      const { binary, width, height } = binarize(
        sourceImageData,
        parseInt(els.threshold.value, 10),
        els.invertToggle.checked
      );
      const paths = tracePaths(binary, width, height, {
        minLength: 8,
        epsilon: 1.2,
        smoothing: 1
      });

      els.processBtn.disabled = false;

      if (!paths.length) {
        state.rawPaths = [];
        renderer.setSource([], 0, 0);
        showSourceInStage();
        els.playBtn.disabled = true;
        els.recordBtn.disabled = true;
        setStatus('statusNoPaths');
        return;
      }

      state.rawPaths = paths;
      state.imageW = width;
      state.imageH = height;
      renderer.setSource(paths, width, height);
      renderer.drawFrame(1);

      setStatus('statusPathsReady', { n: paths.length }, 'active');
      els.playBtn.disabled = false;
      els.recordBtn.disabled = false;
      setProgress(1);
      els.timeElapsed.textContent = formatTime(state.duration);
      els.timeTotal.textContent = formatTime(state.duration);
      if (play) startPreview();
      else if (!auto) switchSection('sectionLook');
    } catch (err) {
      els.processBtn.disabled = false;
      reportError(err);
    }
  }, 20);
}

els.processBtn.addEventListener('click', () => traceCurrentImage({ auto: false }));

function scheduleTrace() {
  if (!sourceImageData) return;
  clearTimeout(traceTimer);
  traceTimer = setTimeout(() => traceCurrentImage({ auto: true }), 250);
}

/* ---------------- Playback ---------------- */

function stopPlayback(cancelExport = false) {
  if (animFrame) {
    cancelAnimationFrame(animFrame);
    animFrame = null;
  }
  isPlaying = false;
  els.playBtn.textContent = t(state.lang, 'playBtn');
  els.playBtn.disabled = !state.rawPaths.length;
  els.recordBtn.disabled = !state.rawPaths.length;

  if (cancelExport) {
    exportCancelled = true;
    setStatus('statusStopped', {}, 'active');
  }
}

function startPreview(fromProgress = 0) {
  if (!state.rawPaths.length) return;
  if (animFrame) cancelAnimationFrame(animFrame);

  isPlaying = true;
  els.exportBanner.classList.add('hidden');
  els.playBtn.textContent = t(state.lang, 'stopBtn');
  els.recordBtn.disabled = true;
  renderer.resetArt();

  const durationMs = state.duration * 1000;
  const startTime = performance.now() - fromProgress * durationMs;

  function step(now) {
    try {
      const progress = Math.min(1, (now - startTime) / durationMs);
      if (state.mode === 'color' && state.colorResult) drawColorStage(progress);
      else if (state.mode === 'dot' && state.dotResult) drawDotStage(progress);
      else renderer.drawFrame(progress);
      setProgress(progress);

      if (progress < 1) {
        animFrame = requestAnimationFrame(step);
      } else {
        animFrame = null;
        isPlaying = false;
        els.playBtn.textContent = t(state.lang, 'playBtn');
        els.playBtn.disabled = false;
        els.recordBtn.disabled = false;
        setStatus('statusPreviewDone', {}, 'active');
      }
    } catch (err) {
      animFrame = null;
      isPlaying = false;
      els.playBtn.textContent = t(state.lang, 'playBtn');
      els.playBtn.disabled = !state.rawPaths.length;
      els.recordBtn.disabled = !state.rawPaths.length;
      reportError(err);
    }
  }

  setStatus('statusPlaying', {}, 'active');
  animFrame = requestAnimationFrame(step);
}

els.playBtn.addEventListener('click', () => {
  if (isPlaying) {
    stopPlayback(false);
    setStatus('statusStopped', {}, 'active');
    return;
  }
  startPreview();
});

// Timeline scrubbing (like YouTube): drag to jump forward/back in the preview.
els.seekBar.addEventListener('input', () => {
  if (isExporting || !state.rawPaths.length) return;
  const fraction = Number(els.seekBar.value) / 1000;
  if (isPlaying) {
    startPreview(fraction);
    return;
  }
  try {
    if (state.mode === 'dot' && state.dotResult) drawDotStage(fraction);
    else if (state.mode === 'color' && state.colorResult) drawColorStage(fraction);
    else renderer.drawFrame(fraction);
    els.timeElapsed.textContent = formatTime(fraction * state.duration);
  } catch (err) {
    reportError(err);
  }
});

/* ---------------- Export ---------------- */

function createExportRenderer() {
  const [baseW, baseH] = ASPECT_PRESETS[state.aspect] || ASPECT_PRESETS['9:16'];
  const baseShort = Math.min(baseW, baseH);
  const scale = state.resolution / baseShort;
  const width = Math.max(2, Math.round((baseW * scale) / 2) * 2);
  const height = Math.max(2, Math.round((baseH * scale) / 2) * 2);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const exportRenderer = new KolamRenderer(canvas);
  if (state.mode === 'color' && state.colorResult) {
    exportRenderer.setTheme('white_paper');
    exportRenderer.setStyle('smooth');
    exportRenderer.setOptions({ pulliDots: false, flourColor: '', lineWidth: 0 });
    exportRenderer.setSource(state.rawPaths, state.imageW, state.imageH);
    exportRenderer.chalk = renderer.chalk;
    const regions = scaleRegions(state.colorResult.regions, state.imageW, state.imageH, width, height);
    return {
      W: exportRenderer.W,
      H: exportRenderer.H,
      resetArt: () => exportRenderer.resetArt(),
      drawFrame: (progress, ctx) => drawColorStage(progress, exportRenderer, regions, ctx || exportRenderer.ctx)
    };
  }
  if (state.mode === 'dot' && state.dotResult) {
    exportRenderer.setTheme('brown_rice');
    exportRenderer.setStyle('smooth');
    exportRenderer.setOptions({ pulliDots: false, flourColor: '', lineWidth: 0 });
    exportRenderer.chalk = renderer.chalk;
    const layout = scaleDotLayout(state.dotResult, state.imageW, state.imageH, width, height);
    return {
      W: exportRenderer.W,
      H: exportRenderer.H,
      resetArt: () => exportRenderer.resetArt(),
      drawFrame: (progress, ctx) => drawDotStage(progress, exportRenderer, layout, ctx || exportRenderer.ctx)
    };
  }
  exportRenderer.setTheme(state.theme);
  exportRenderer.setStyle(state.style);
  exportRenderer.setOptions({ flourColor: state.flourColor, lineWidth: state.lineWidth, pulliDots: state.pulli });
  exportRenderer.setSource(state.rawPaths, state.imageW, state.imageH);
  exportRenderer.chalk = renderer.chalk; // reuse the already-loaded chalk image
  return exportRenderer;
}

function showExportBanner(blob, name) {
  lastVideoBlob = blob;
  lastVideoName = name;
  if (lastDownloadUrl) URL.revokeObjectURL(lastDownloadUrl);
  lastDownloadUrl = URL.createObjectURL(blob);
  els.downloadLink.href = lastDownloadUrl;
  els.downloadLink.download = name;
  els.shareBtn.style.display = navigator.canShare && navigator.share ? 'inline-flex' : 'none';
  els.exportBanner.classList.remove('hidden');
}

els.recordBtn.addEventListener('click', async () => {
  if (isExporting) {
    exportCancelled = true;
    setStatus('statusStopped', {}, 'active');
    return;
  }
  if (!state.rawPaths.length) return;
  if (isPlaying) stopPlayback(false);

  isExporting = true;
  exportCancelled = false;
  els.exportBanner.classList.add('hidden');
  els.playBtn.disabled = true;
  els.recordBtn.classList.remove('btn-primary');
  els.recordBtn.classList.add('btn-danger');
  updateRecordLabel();
  setStatus('statusCreating', {}, 'recording');

  try {
    const exportRenderer = createExportRenderer();
    const result = await exportVideo({
      renderer: exportRenderer,
      duration: state.duration,
      fps: 30,
      format: 'mp4',
      onProgress: progress => {
        const pct = Math.round(progress * 100);
        setProgress(progress);
        setStatus('statusCreatingPct', { p: pct }, 'recording');
      },
      isCancelled: () => exportCancelled
    });

    if (!result) {
      setStatus('statusStopped', {}, 'active');
    } else {
      const name = `kolam-${state.resolution}p-${state.duration}s.${result.extension}`;
      await saveBlob(result.blob, name);
      showExportBanner(result.blob, name);
      await addToHistory(name, result.blob);
      if (result.extension !== 'mp4') {
        setStatus('unsupportedMp4', {}, 'active');
      } else {
        setStatus('statusDownloaded', {}, 'active');
      }
    }
  } catch (err) {
    console.error(err);
    setStatus('statusExportFailed', {}, '');
  } finally {
    isExporting = false;
    els.playBtn.disabled = !state.rawPaths.length;
    els.recordBtn.classList.add('btn-primary');
    els.recordBtn.classList.remove('btn-danger');
    updateRecordLabel();
    if (exportCancelled) setProgress(0);
  }
});

els.shareBtn.addEventListener('click', async () => {
  if (!lastVideoBlob || !navigator.share) return;
  try {
    const file = new File([lastVideoBlob], lastVideoName, { type: lastVideoBlob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: 'Kolam' });
    }
  } catch {
    /* user cancelled */
  }
});

els.dismissExportBtn.addEventListener('click', () => els.exportBanner.classList.add('hidden'));

// In the Android wrapper, blob downloads are streamed through the native bridge.
els.downloadLink.addEventListener('click', event => {
  if (!hasAndroidBridge() || !lastVideoBlob) return;
  event.preventDefault();
  saveBlob(lastVideoBlob, lastVideoName).catch(err => console.warn('Download failed', err));
});

/* ---------------- Export history (IndexedDB) ---------------- */

const DB_NAME = 'kolam-studio';
const DB_STORE = 'exports';
const HISTORY_LIMIT = 8;

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(DB_STORE, { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore(mode, action) {
  const db = await openDB();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, mode);
      const store = tx.objectStore(DB_STORE);
      let result;
      try {
        result = action(store);
      } catch (err) {
        reject(err);
        return;
      }
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function addToHistory(name, blob) {
  const record = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    type: blob.type,
    size: blob.size,
    createdAt: Date.now(),
    blob
  };
  try {
    await withStore('readwrite', store => store.put(record));
    const all = await listHistory();
    const extra = all.slice(HISTORY_LIMIT);
    for (const old of extra) {
      await withStore('readwrite', store => store.delete(old.id));
    }
    await refreshHistory();
  } catch (err) {
    console.warn('Could not save export history', err);
  }
}

async function listHistory() {
  try {
    const db = await openDB();
    try {
      const request = db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).getAll();
      const records = await requestResult(request);
      return records.sort((a, b) => b.createdAt - a.createdAt);
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

async function deleteHistory(id) {
  try {
    await withStore('readwrite', store => store.delete(id));
    await refreshHistory();
  } catch {
    /* ignore */
  }
}

async function refreshHistory() {
  const records = await listHistory();
  els.historyList.textContent = '';
  els.historyEmpty.classList.toggle('hidden', records.length > 0);

  for (const record of records) {
    const item = document.createElement('div');
    item.className = 'history-item';

    const info = document.createElement('div');
    info.className = 'history-info';
    const title = document.createElement('strong');
    title.textContent = record.name;
    const meta = document.createElement('small');
    meta.textContent = `${formatDate(record.createdAt)} · ${formatBytes(record.size)}`;
    info.append(title, meta);

    const actions = document.createElement('div');
    actions.className = 'history-actions';

    const download = document.createElement('button');
    download.type = 'button';
    download.className = 'chip';
    download.textContent = t(state.lang, 'downloadLabel');
    download.addEventListener('click', () => {
      saveBlob(record.blob, record.name).catch(err => console.warn('Download failed', err));
    });

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'chip chip-danger';
    remove.textContent = t(state.lang, 'deleteLabel');
    remove.addEventListener('click', () => deleteHistory(record.id));

    actions.append(download, remove);
    item.append(info, actions);
    els.historyList.append(item);
  }
}

/* ---------------- Settings interaction ---------------- */

els.threshold.addEventListener('input', () => {
  els.threshVal.textContent = els.threshold.value;
  scheduleTrace();
});

els.invertToggle.addEventListener('change', scheduleTrace);

els.themeChips.addEventListener('click', event => {
  const chip = event.target.closest('.chip');
  if (!chip) return;
  state.theme = chip.dataset.value;
  refreshAll();
});

els.styleSegmented.addEventListener('click', event => {
  const btn = event.target.closest('.seg-btn');
  if (!btn) return;
  state.style = btn.dataset.value;
  refreshAll();
});

els.aspectChips.addEventListener('click', event => {
  const chip = event.target.closest('.chip');
  if (!chip) return;
  state.aspect = chip.dataset.value;
  refreshAll();
});

els.durationChips.addEventListener('click', event => {
  const chip = event.target.closest('.chip');
  if (!chip) return;
  state.duration = parseInt(chip.dataset.value, 10);
  els.timeTotal.textContent = formatTime(state.duration);
  syncControls();
  saveSettings();
});

els.resolutionChips.addEventListener('click', event => {
  const chip = event.target.closest('.chip');
  if (!chip) return;
  state.resolution = parseInt(chip.dataset.value, 10);
  syncControls();
  saveSettings();
});

els.presetChips.addEventListener('click', event => {
  const chip = event.target.closest('.chip');
  if (!chip) return;
  const preset = PRESETS[chip.dataset.value];
  if (!preset) return;
  Object.assign(state, preset);
  refreshAll();
});

els.colorSwatches.addEventListener('click', event => {
  const swatch = event.target.closest('.swatch');
  if (!swatch || swatch.classList.contains('swatch-custom')) return;
  state.flourColor = swatch.dataset.color || '';
  refreshAll();
});

els.customColor.addEventListener('input', () => {
  state.flourColor = els.customColor.value;
  refreshAll();
});

els.lineWidth.addEventListener('input', () => {
  state.lineWidth = parseInt(els.lineWidth.value, 10);
  els.lineWidthVal.textContent = state.lineWidth;
  renderer.setOptions({ lineWidth: state.lineWidth });
  if (state.rawPaths.length) renderer.drawFrame(renderer.lastProgress >= 0 ? renderer.lastProgress : 1);
});

els.lineWidth.addEventListener('change', saveSettings);

els.pulliToggle.addEventListener('change', () => {
  state.pulli = els.pulliToggle.checked;
  renderer.setOptions({ pulliDots: state.pulli });
  if (state.rawPaths.length) renderer.drawFrame(renderer.lastProgress >= 0 ? renderer.lastProgress : 1);
  saveSettings();
});

/* ---------------- Static controls ---------------- */

document.querySelectorAll('.lang-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    applyLanguage(btn.dataset.lang);
    refreshHistory();
  });
});

els.stripBar.addEventListener('click', event => {
  const btn = event.target.closest('.strip-btn');
  if (btn) switchSection(btn.dataset.section);
});

// Manual update check - only available inside the Android wrapper.
if (hasAndroidBridge()) {
  els.updateBtn.classList.remove('hidden');
  let statusBeforeCheck = null;

  els.updateBtn.addEventListener('click', () => {
    try {
      statusBeforeCheck = { key: lastStatus.key, vars: lastStatus.vars };
      window.AndroidBridge.checkForUpdates();
      setStatus('statusCheckingUpdate', {}, 'active');
    } catch (err) {
      console.error(err);
      setStatus('statusUpdateCheckFailed');
    }
  });

  // Called from the Android side when the check finishes.
  window.kolamUpdateChecked = foundUpdate => {
    if (lastStatus.key !== 'statusCheckingUpdate') return;
    if (foundUpdate) {
      setStatus('statusUpdateFound', {}, 'active');
    } else if (statusBeforeCheck) {
      setStatus(statusBeforeCheck.key, statusBeforeCheck.vars);
    } else {
      setStatus('statusChoose');
    }
    statusBeforeCheck = null;
  };
}

els.fileInput.addEventListener('change', event => handleFile(event.target.files[0]));
els.cameraInput.addEventListener('change', event => handleFile(event.target.files[0]));

/* ---------------- Service worker ---------------- */

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  // The Android wrapper ships its assets inside the APK - no service worker needed.
  if (hasAndroidBridge()) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost') return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

/* ---------------- Colour kolam ---------------- */

const OUTLINE_SHARE = 0.45;

function scaleRegions(regions, imageW, imageH, W, H) {
  const padding = Math.round(Math.min(W, H) * 0.1);
  const availW = Math.max(1, W - padding * 2);
  const availH = Math.max(1, H - padding * 2);
  const scale = Math.min(availW / Math.max(1, imageW), availH / Math.max(1, imageH));
  const offsetX = (W - imageW * scale) / 2;
  const offsetY = (H - imageH * scale) / 2;
  return regions.map(region => ({
    color: region.color,
    area: region.area,
    points: region.points.map(p => ({ x: p.x * scale + offsetX, y: p.y * scale + offsetY }))
  }));
}

function drawRegionFills(ctx, regions, totalArea, progress) {
  let acc = 0;
  for (const region of regions) {
    const share = region.area / totalArea;
    const start = acc;
    acc += share;
    const local = (progress - start) / share;
    if (local <= 0) continue;
    ctx.globalAlpha = Math.min(1, local * 3);
    ctx.fillStyle = region.color;
    ctx.beginPath();
    region.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawColorStage(progress, base = renderer, regions = null, ctx = null) {
  const p = Math.max(0, Math.min(1, progress));
  const target = ctx || base.ctx;
  base.drawFrame(Math.min(1, p / OUTLINE_SHARE), target);
  if (p <= OUTLINE_SHARE) return;
  const scaled = regions || scaleRegions(state.colorResult.regions, state.imageW, state.imageH, base.W, base.H);
  const totalArea = scaled.reduce((sum, r) => sum + r.area, 0) || 1;
  drawRegionFills(target, scaled, totalArea, (p - OUTLINE_SHARE) / (1 - OUTLINE_SHARE));
}

function prepareColorStage() {
  renderer.setTheme('white_paper');
  renderer.setStyle('smooth');
  renderer.setOptions({ pulliDots: false, flourColor: '', lineWidth: 0 });
  renderer.setSource(state.rawPaths, state.imageW, state.imageH);
}

function traceColorImage() {
  const result = extractColorKolam(sourceImageData);
  if (!result || !result.regions.length) {
    state.rawPaths = [];
    state.colorResult = null;
    renderer.setSource([], 0, 0);
    showSourceInStage();
    els.playBtn.disabled = true;
    els.recordBtn.disabled = true;
    setStatus('statusNoPaths');
    return;
  }
  state.colorResult = result;
  state.rawPaths = result.outlinePaths;
  state.imageW = sourceImageData.width;
  state.imageH = sourceImageData.height;
  prepareColorStage();
  drawColorStage(1);
  setStatus('statusPathsReady', { n: result.regions.length }, 'active');
  els.playBtn.disabled = false;
  els.recordBtn.disabled = false;
  setProgress(1);
  els.timeElapsed.textContent = formatTime(state.duration);
  els.timeTotal.textContent = formatTime(state.duration);
}

/* ---------------- Dot (pulli) kolam ---------------- */

const DOT_SHARE = 0.2;

function scaleDotLayout(result, imageW, imageH, W, H) {
  const padding = Math.round(Math.min(W, H) * 0.1);
  const availW = Math.max(1, W - padding * 2);
  const availH = Math.max(1, H - padding * 2);
  const scale = Math.min(availW / Math.max(1, imageW), availH / Math.max(1, imageH));
  const offsetX = (W - imageW * scale) / 2;
  const offsetY = (H - imageH * scale) / 2;
  return {
    dots: result.dots.map(d => ({ x: d.x * scale + offsetX, y: d.y * scale + offsetY })),
    radius: Math.max(2, result.dotRadius * scale),
    strokes: result.strokes.map(stroke => stroke.map(p => ({ x: p.x * scale + offsetX, y: p.y * scale + offsetY }))),
    lineWidth: Math.max(3, 5 * scale)
  };
}

function drawDotStage(progress, base = renderer, layout = null, ctx = null) {
  const p = Math.max(0, Math.min(1, progress));
  const target = ctx || base.ctx;
  const data = layout || scaleDotLayout(state.dotResult, state.imageW, state.imageH, base.W, base.H);

  base.drawFrame(0, target); // background only

  // 1. place the pulli dots first
  const dotCount = Math.min(data.dots.length, Math.floor((p / DOT_SHARE) * data.dots.length) + (p >= DOT_SHARE ? 0 : 0));
  target.fillStyle = '#fdfbf7';
  for (let i = 0; i < dotCount; i++) {
    const d = data.dots[i];
    target.beginPath();
    target.arc(d.x, d.y, data.radius, 0, Math.PI * 2);
    target.fill();
  }

  // 2. draw the traced kolam line around the dots, stroke by stroke.
  // Segments were ordered by nearest-endpoint traversal, so consecutive
  // strokes meet at junctions and the pen follows one continuous path.
  const lineProgress = p <= DOT_SHARE ? 0 : (p - DOT_SHARE) / (1 - DOT_SHARE);
  const strokes = data.strokes || [];
  if (lineProgress > 0 && strokes.length) {
    const strokeLengths = strokes.map(stroke => {
      let length = 0;
      for (let i = 1; i < stroke.length; i++) {
        length += Math.hypot(stroke[i].x - stroke[i - 1].x, stroke[i].y - stroke[i - 1].y);
      }
      return length;
    });
    const total = strokeLengths.reduce((sum, len) => sum + len, 0);
    let goal = total * Math.min(1, lineProgress);
    let drawn = 0;

    target.strokeStyle = '#fdfbf7';
    target.lineWidth = data.lineWidth;
    target.lineCap = 'round';
    target.lineJoin = 'round';

    for (let s = 0; s < strokes.length && goal > 0; s++) {
      const stroke = strokes[s];
      if (stroke.length < 2) continue;
      const budget = Math.min(goal, strokeLengths[s]);
      let travelled = 0;

      target.beginPath();
      target.moveTo(stroke[0].x, stroke[0].y);
      base.penX = stroke[0].x;
      base.penY = stroke[0].y;

      for (let i = 1; i < stroke.length; i++) {
        const a = stroke[i - 1];
        const b = stroke[i];
        const d = Math.hypot(b.x - a.x, b.y - a.y);
        if (travelled + d <= budget) {
          target.lineTo(b.x, b.y);
          travelled += d;
          base.penX = b.x;
          base.penY = b.y;
        } else {
          const t = d > 0 ? Math.max(0, (budget - travelled) / d) : 0;
          const x = a.x + (b.x - a.x) * t;
          const y = a.y + (b.y - a.y) * t;
          target.lineTo(x, y);
          base.penX = x;
          base.penY = y;
          break;
        }
      }
      target.stroke();
      drawn += budget;
      goal -= budget;
    }

    if (p < 1 && base.chalk && base.chalk.complete) base._drawChalk(target, p);
  }
}

function prepareDotStage() {
  renderer.setTheme('brown_rice');
  renderer.setStyle('smooth');
  renderer.setOptions({ pulliDots: false, flourColor: '', lineWidth: 0 });
  renderer.setSource([], 0, 0);
}

function traceDotImage() {
  const result = extractDotKolam(sourceImageData);
  if (!result) {
    state.rawPaths = [];
    state.dotResult = null;
    renderer.setSource([], 0, 0);
    showSourceInStage();
    els.playBtn.disabled = true;
    els.recordBtn.disabled = true;
    setStatus('statusNoPaths');
    return;
  }
  state.dotResult = result;
  state.rawPaths = result.strokes;
  state.imageW = sourceImageData.width;
  state.imageH = sourceImageData.height;
  prepareDotStage();
  drawDotStage(1);
  setStatus('statusPathsReady', { n: result.dots.length }, 'active');
  els.playBtn.disabled = false;
  els.recordBtn.disabled = false;
  setProgress(1);
  els.timeElapsed.textContent = formatTime(state.duration);
  els.timeTotal.textContent = formatTime(state.duration);
}

/* ---------------- Side menu ---------------- */

function setDrawer(open) {
  els.drawer.classList.toggle('open', open);
  els.drawerBackdrop.classList.toggle('hidden', !open);
  els.drawer.setAttribute('aria-hidden', String(!open));
  els.menuBtn.setAttribute('aria-expanded', String(open));
}

function applyMode(mode, options = {}) {
  state.mode = mode;
  const simpleMode = mode !== 'line';
  els.modeLine.classList.toggle('active', mode === 'line');
  els.modeColor.classList.toggle('active', mode === 'color');
  els.modeDot.classList.toggle('active', mode === 'dot');
  els.stripLook.classList.toggle('hidden', simpleMode);
  els.traceSettingsCard.classList.toggle('hidden', simpleMode);
  els.processBtn.classList.toggle('hidden', simpleMode);
  if (simpleMode && document.querySelector('.panel-section.active')?.id === 'sectionLook') {
    switchSection('sectionSource');
  }
  saveSettings();
  if (options.retrace !== false && sourceImageData) traceCurrentImage({ auto: true });
}

els.menuBtn.addEventListener('click', () => setDrawer(true));
els.drawerClose.addEventListener('click', () => setDrawer(false));
els.drawerBackdrop.addEventListener('click', () => setDrawer(false));
els.modeLine.addEventListener('click', () => {
  applyMode('line');
  setDrawer(false);
});
els.modeColor.addEventListener('click', () => {
  applyMode('color');
  setDrawer(false);
});
els.modeDot.addEventListener('click', () => {
  applyMode('dot');
  setDrawer(false);
});

/* ---------------- Init ---------------- */

function init() {
  loadSettings();
  createRenderer();
  applyLanguage(state.lang);
  renderSamples();
  syncControls();
  applyMode(state.mode, { retrace: false });
  els.timeTotal.textContent = formatTime(state.duration);
  setStatus('statusChoose');
  updateRecordLabel();
  els.versionLabel.textContent =
    `Kolam App · web ${WEB_VERSION}` +
    (hasAndroidBridge() ? ` · app ${window.AndroidBridge.getVersion()}` : '');
  refreshHistory();
  registerServiceWorker();
}

init();
