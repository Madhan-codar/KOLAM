/* Kolam Studio - canvas renderer for the animated kolam drawing */

const GRAIN_DENSITY = 4; // rice grains per pixel of path length

const THEMES = {
  brown_rice: { line: '#fdfbf7', width: 5, dot: 'rgba(255,255,255,0.16)' },
  black_rice: { line: '#ffffff', width: 5, dot: 'rgba(255,255,255,0.16)' },
  notebook_pen: { line: '#1a365d', width: 3, dot: 'rgba(26,54,93,0.22)' },
  white_paper: { line: '#8e1d1d', width: 4, dot: 'rgba(0,0,0,0.14)' }
};

const CHALK_SVG = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
  <defs>
    <linearGradient id="chalkBody" x1="0%" y1="100%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#d4d8df"/>
      <stop offset="35%" stop-color="#ffffff"/>
      <stop offset="70%" stop-color="#f5f6f8"/>
      <stop offset="100%" stop-color="#b8bec8"/>
    </linearGradient>
    <linearGradient id="chalkTip" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#dcdfe6"/>
    </linearGradient>
  </defs>
  <circle cx="10" cy="10" r="2.2" fill="#ffffff" opacity="0.85"/>
  <circle cx="7" cy="13" r="1" fill="#ffffff" opacity="0.55"/>
  <circle cx="14" cy="7" r="1" fill="#ffffff" opacity="0.55"/>
  <g transform="translate(10, 10) rotate(-45)">
    <path d="M -3 0 Q 0 -3 3 0 L 7 14 L -7 14 Z" fill="url(#chalkTip)"/>
    <rect x="-7" y="13" width="14" height="68" rx="2" fill="url(#chalkBody)"/>
    <ellipse cx="0" cy="81" rx="7" ry="2.5" fill="#cfd4dc"/>
    <circle cx="-2" cy="28" r="0.8" fill="#bfc5cf" opacity="0.55"/>
    <circle cx="3" cy="44" r="0.9" fill="#bfc5cf" opacity="0.5"/>
    <circle cx="-3" cy="58" r="0.7" fill="#bfc5cf" opacity="0.5"/>
    <circle cx="2" cy="69" r="0.8" fill="#bfc5cf" opacity="0.45"/>
  </g>
</svg>`;

export class KolamRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.W = canvas.width || 540;
    this.H = canvas.height || 960;

    this.art = document.createElement('canvas');
    this.artCtx = this.art.getContext('2d');
    this.bg = document.createElement('canvas');
    this.bgCtx = this.bg.getContext('2d');
    this._sizeCanvases();

    this.rawPaths = [];
    this.imageW = 0;
    this.imageH = 0;
    this.paths = [];
    this.pathStarts = [];
    this.totalLength = 0;
    this.grains = new Float32Array(0);
    this.grainCount = 0;

    this.theme = 'brown_rice';
    this.style = 'textured';
    this.flourColor = '';
    this.lineWidth = 0; // 0 = theme default
    this.pulliDots = true;

    this.lastProgress = -1;
    this.drawnGrains = 0;
    this.smooth = { path: 0, seg: 1, segStart: 0 };
    this.penX = this.W / 2;
    this.penY = this.H / 2;
    this._bgKey = '';

    this.chalk = new Image();
    this.chalk.onload = () => {
      if (this.onChalkLoad) this.onChalkLoad();
    };
    this.chalk.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(CHALK_SVG);
  }

  _sizeCanvases() {
    this.art.width = this.W;
    this.art.height = this.H;
    this.bg.width = this.W;
    this.bg.height = this.H;
  }

  get lineColor() {
    return this.flourColor || THEMES[this.theme].line;
  }

  get strokeWidth() {
    return this.lineWidth || THEMES[this.theme].width;
  }

  resize(width, height) {
    if (this.W === width && this.H === height) return;
    this.W = width;
    this.H = height;
    this.canvas.width = width;
    this.canvas.height = height;
    this._sizeCanvases();
    this._bgKey = '';
    this.resetArt();
  }

  setTheme(theme) {
    if (this.theme === theme) return;
    this.theme = theme;
    this._bgKey = '';
    this.resetArt();
  }

  setStyle(style) {
    if (this.style === style) return;
    this.style = style;
    this.resetArt();
  }

  setOptions({ flourColor, lineWidth, pulliDots } = {}) {
    if (flourColor !== undefined && flourColor !== this.flourColor) {
      this.flourColor = flourColor;
      this.resetArt();
    }
    if (lineWidth !== undefined && lineWidth !== this.lineWidth) {
      this.lineWidth = lineWidth;
      this.resetArt();
    }
    if (pulliDots !== undefined && pulliDots !== this.pulliDots) {
      this.pulliDots = pulliDots;
      this._bgKey = '';
    }
  }

  /** Scale traced paths (in source-image coordinates) to the render canvas. */
  setSource(rawPaths, imageW, imageH) {
    this.rawPaths = rawPaths;
    this.imageW = imageW;
    this.imageH = imageH;

    const padding = Math.round(Math.min(this.W, this.H) * 0.1);
    const availW = Math.max(1, this.W - padding * 2);
    const availH = Math.max(1, this.H - padding * 2);
    const scale = Math.min(availW / Math.max(1, imageW), availH / Math.max(1, imageH));
    const offsetX = (this.W - imageW * scale) / 2;
    const offsetY = (this.H - imageH * scale) / 2;

    this.paths = [];
    this.pathStarts = [];
    let total = 0;

    for (const raw of rawPaths) {
      if (raw.length < 2) continue;
      const pts = raw.map(pt => ({ x: pt.x * scale + offsetX, y: pt.y * scale + offsetY }));
      let len = 0;
      for (let i = 1; i < pts.length; i++) {
        len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      }
      if (len < 4) continue;
      this.pathStarts.push(total);
      this.paths.push({ points: pts, length: len });
      total += len;
    }

    this.totalLength = total;
    this._buildGrains();
    this.resetArt();
  }

  _buildGrains() {
    const capacity = Math.ceil(this.totalLength * GRAIN_DENSITY) + 16;
    const grains = new Float32Array(capacity * 4);
    let count = 0;
    let done = 0;

    for (const path of this.paths) {
      const pts = path.points;
      let along = 0;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        if (d < 0.001) continue;
        const steps = Math.max(1, Math.floor(d * GRAIN_DENSITY));
        for (let s = 0; s < steps && count < capacity; s++) {
          const t = s / steps;
          const angle = Math.random() * Math.PI * 2;
          const radius = Math.random() * 3.5;
          const o = count * 4;
          grains[o] = a.x + dx * t + Math.cos(angle) * radius;
          grains[o + 1] = a.y + dy * t + Math.sin(angle) * radius;
          grains[o + 2] = 0.5 + Math.random() * 1.5;
          grains[o + 3] = done + along + d * t;
          count++;
        }
        along += d;
      }
      done += along;
    }

    this.grains = grains;
    this.grainCount = count;
  }

  resetArt() {
    this.artCtx.clearRect(0, 0, this.W, this.H);
    this.lastProgress = -1;
    this.drawnGrains = 0;
    this.smooth = { path: 0, seg: 1, segStart: 0 };
    this.penX = this.W / 2;
    this.penY = this.H / 2;
  }

  _ensureBackground() {
    const key = `${this.W}x${this.H}|${this.theme}|${this.pulliDots}`;
    if (key === this._bgKey) return;
    this._bgKey = key;
    this._paintBackground();
  }

  _paintBackground() {
    const ctx = this.bgCtx;
    ctx.clearRect(0, 0, this.W, this.H);

    if (this.theme === 'brown_rice') {
      ctx.fillStyle = '#8e1d1d';
      ctx.fillRect(0, 0, this.W, this.H);
      for (let i = 0; i < 6000; i++) {
        ctx.fillStyle = Math.random() > 0.5 ? 'rgba(0,0,0,0.22)' : 'rgba(255,255,255,0.05)';
        ctx.fillRect(Math.random() * this.W, Math.random() * this.H, 2, 2);
      }
    } else if (this.theme === 'black_rice') {
      ctx.fillStyle = '#0a0c10';
      ctx.fillRect(0, 0, this.W, this.H);
    } else if (this.theme === 'notebook_pen') {
      ctx.fillStyle = '#f4f1ea';
      ctx.fillRect(0, 0, this.W, this.H);
      ctx.strokeStyle = '#a4c2d1';
      ctx.lineWidth = 1;
      for (let y = 20; y < this.H; y += 24) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(this.W, y);
        ctx.stroke();
      }
      ctx.strokeStyle = '#e6a8a8';
      ctx.beginPath();
      ctx.moveTo(40, 0);
      ctx.lineTo(40, this.H);
      ctx.stroke();
    } else if (this.theme === 'white_paper') {
      ctx.fillStyle = '#f7f3ec';
      ctx.fillRect(0, 0, this.W, this.H);
    }

    if (this.pulliDots) {
      const spacing = Math.max(18, Math.round(Math.min(this.W, this.H) / 14));
      const radius = Math.max(1.4, spacing * 0.07);
      ctx.fillStyle = THEMES[this.theme].dot;
      for (let y = spacing; y < this.H; y += spacing) {
        for (let x = spacing; x < this.W; x += spacing) {
          ctx.beginPath();
          ctx.arc(x, y, radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  _drawGrains(target) {
    // grains are sorted by trigger length: binary search for the visible count
    let low = 0;
    let high = this.grainCount;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (this.grains[mid * 4 + 3] <= target) low = mid + 1;
      else high = mid;
    }
    const count = low;
    if (count <= this.drawnGrains) return;

    const ctx = this.artCtx;
    ctx.fillStyle = this.lineColor;
    for (let i = this.drawnGrains; i < count; i++) {
      const o = i * 4;
      ctx.beginPath();
      ctx.arc(this.grains[o], this.grains[o + 1], this.grains[o + 2], 0, Math.PI * 2);
      ctx.fill();
      this.penX = this.grains[o];
      this.penY = this.grains[o + 1];
    }
    this.drawnGrains = count;
  }

  _drawSmooth(target) {
    const ctx = this.artCtx;
    const double = this.style === 'double';
    ctx.strokeStyle = this.lineColor;
    ctx.lineWidth = double ? Math.max(1, this.strokeWidth * 0.55) : this.strokeWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const gap = Math.max(1.5, this.strokeWidth * 0.9);

    const strokeSegment = (a, b) => {
      if (!double) {
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        return;
      }
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      for (const offset of [-gap, gap]) {
        ctx.beginPath();
        ctx.moveTo(a.x + nx * offset, a.y + ny * offset);
        ctx.lineTo(b.x + nx * offset, b.y + ny * offset);
        ctx.stroke();
      }
    };

    const s = this.smooth;

    while (s.path < this.paths.length) {
      const pts = this.paths[s.path].points;
      if (s.seg >= pts.length) {
        s.path++;
        s.seg = 1;
        if (s.path < this.paths.length) s.segStart = this.pathStarts[s.path];
        continue;
      }
      const a = pts[s.seg - 1];
      const b = pts[s.seg];
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      if (d < 0.0001) {
        s.seg++;
        continue;
      }
      const end = s.segStart + d;
      if (target >= end) {
        strokeSegment(a, b);
        s.segStart = end;
        s.seg++;
        this.penX = b.x;
        this.penY = b.y;
      } else {
        const t = Math.max(0, (target - s.segStart) / d);
        if (t > 0) {
          const x = a.x + (b.x - a.x) * t;
          const y = a.y + (b.y - a.y) * t;
          strokeSegment(a, { x, y });
          this.penX = x;
          this.penY = y;
        }
        return;
      }
    }
  }

  _drawChalk(ctx, progress) {
    const size = Math.round(Math.min(this.W, this.H) * 0.2);
    const tipOffset = (10 / 120) * size;
    const tilt = Math.sin(progress * Math.PI * 24) * 0.04;
    const sprinkle = this.style === 'textured' ? 1 + Math.sin(progress * Math.PI * 60) * 0.025 : 1;

    ctx.save();
    ctx.translate(this.penX, this.penY);
    ctx.rotate(tilt);
    ctx.scale(sprinkle, sprinkle);
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetX = 3;
    ctx.shadowOffsetY = 6;
    ctx.drawImage(this.chalk, -tipOffset, -tipOffset, size, size);
    ctx.restore();
  }

  /** Draw the kolam at `progress` (0..1) onto `targetCtx` (defaults to the main canvas). */
  drawFrame(progress, targetCtx = this.ctx) {
    const p = Math.max(0, Math.min(1, progress));
    if (p < this.lastProgress) this.resetArt();
    this._ensureBackground();

    const target = this.totalLength * p;
    if (this.style === 'textured') this._drawGrains(target);
    else this._drawSmooth(target);

    targetCtx.clearRect(0, 0, this.W, this.H);
    targetCtx.drawImage(this.bg, 0, 0);
    targetCtx.drawImage(this.art, 0, 0);

    if (p > 0 && p < 1 && this.chalk.complete && this.chalk.naturalWidth) {
      this._drawChalk(targetCtx, p);
    }

    this.lastProgress = p;
  }
}
