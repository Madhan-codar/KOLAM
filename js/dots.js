/* Kolam Studio - pulli (dot) detection and continuous kolam line */

import { tracePaths, pathLength } from './trace.js';

const DOT_MIN_AREA = 3;
const DOT_MAX_AREA = 260;
const DOT_MAX_SIZE = 20;

function luminance(data, i) {
  return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
}

/** Otsu threshold on the luminance histogram of an image. */
function otsuThreshold(data) {
  const hist = new Int32Array(256);
  const count = data.length / 4;
  for (let i = 0; i < data.length; i += 4) hist[Math.round(luminance(data, i))]++;

  let total = 0;
  for (let i = 0; i < 256; i++) total += i * hist[i];

  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = count - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (total - sumB) / wF;
    const variance = wB * wF * (mB - mF) * (mB - mF);
    if (variance > best) {
      best = variance;
      threshold = t;
    }
  }
  return threshold;
}

/** Connected components of bright pixels, filtered to roundish dot blobs. */
function findDotCandidates(mask, width, height) {
  const visited = new Uint8Array(width * height);
  const candidates = [];

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const start = y * width + x;
      if (!mask[start] || visited[start]) continue;

      const stack = [start];
      visited[start] = 1;
      let area = 0;
      let sumX = 0;
      let sumY = 0;
      let minX = x, maxX = x, minY = y, maxY = y;

      while (stack.length) {
        const p = stack.pop();
        const px = p % width;
        const py = (p - px) / width;
        area++;
        sumX += px;
        sumY += py;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;

        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = px + dx;
            const ny = py + dy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            const np = ny * width + nx;
            if (mask[np] && !visited[np]) {
              visited[np] = 1;
              stack.push(np);
            }
          }
        }
      }

      const w = maxX - minX + 1;
      const h = maxY - minY + 1;
      const aspect = Math.max(w, h) / Math.max(1, Math.min(w, h));
      const fill = area / (w * h);
      if (
        area >= DOT_MIN_AREA &&
        area <= DOT_MAX_AREA &&
        w <= DOT_MAX_SIZE &&
        h <= DOT_MAX_SIZE &&
        aspect <= 2.2 &&
        fill >= 0.35
      ) {
        candidates.push({ x: sumX / area, y: sumY / area, area, minX, maxX, minY, maxY });
      }
    }
  }
  return candidates;
}

/**
 * Snap roundish dot blobs onto a regular grid, filling in missing dots.
 * Returns { dots, spacing } in image coordinates.
 */
export function detectDots(imageData) {
  const { data, width, height } = imageData;
  const threshold = otsuThreshold(data);
  const mask = new Uint8Array(width * height);
  for (let p = 0, i = 0; p < mask.length; p++, i += 4) {
    mask[p] = luminance(data, i) >= threshold ? 1 : 0;
  }

  const candidates = findDotCandidates(mask, width, height);
  if (candidates.length < 3) return null;

  // Typical spacing from nearest-neighbour distances between candidates.
  const distances = [];
  for (let i = 0; i < candidates.length; i++) {
    let nearest = Infinity;
    for (let j = 0; j < candidates.length; j++) {
      if (i === j) continue;
      const dx = candidates[i].x - candidates[j].x;
      const dy = candidates[i].y - candidates[j].y;
      const d = Math.hypot(dx, dy);
      if (d > 4 && d < nearest) nearest = d;
    }
    if (Number.isFinite(nearest)) distances.push(nearest);
  }
  if (!distances.length) return null;
  distances.sort((a, b) => a - b);
  const spacing = distances[Math.floor(distances.length / 2)];
  if (spacing < 10 || spacing > Math.max(width, height) / 2) return null;

  // Align candidates to a lattice using their median x/y residues.
  const clusterAxis = values => {
    const sorted = values.slice().sort((a, b) => a - b);
    const groups = [];
    for (const v of sorted) {
      const last = groups[groups.length - 1];
      if (last && v - last[last.length - 1] < spacing * 0.4) last.push(v);
      else groups.push([v]);
    }
    return groups.map(g => g.reduce((sum, v) => sum + v, 0) / g.length);
  };

  const xs = clusterAxis(candidates.map(c => c.x));
  const ys = clusterAxis(candidates.map(c => c.y));
  if (xs.length < 2 || ys.length < 2) return null;

  // Choose consistent grid spacing along each axis (median of gaps, integer multiples).
  const axisSpacing = lines => {
    const gaps = [];
    for (let i = 1; i < lines.length; i++) {
      const gap = lines[i] - lines[i - 1];
      const steps = Math.max(1, Math.round(gap / spacing));
      gaps.push(gap / steps);
    }
    gaps.sort((a, b) => a - b);
    return gaps[Math.floor(gaps.length / 2)] || spacing;
  };
  const stepX = axisSpacing(xs);
  const stepY = axisSpacing(ys);

  // Build the full lattice spanning the candidate range.
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const cols = Math.min(24, Math.max(2, Math.round((maxX - minX) / stepX) + 1));
  const rows = Math.min(24, Math.max(2, Math.round((maxY - minY) / stepY) + 1));

  const dots = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      dots.push({ x: minX + col * stepX, y: minY + row * stepY });
    }
  }
  const dotRadius = Math.max(1.5, Math.min(stepX, stepY) * 0.08);
  return { dots, spacing: Math.min(stepX, stepY), dotRadius };
}

/**
 * Trace the continuous kolam line around the dots: remove bright dot blobs,
 * extract the white line's centerline and stitch broken strokes into one path.
 */
export function traceKolamLine(imageData, dots, spacing) {
  const { data, width, height } = imageData;
  const threshold = otsuThreshold(data);
  const mask = new Uint8Array(width * height);
  for (let p = 0, i = 0; p < mask.length; p++, i += 4) {
    mask[p] = luminance(data, i) >= threshold ? 1 : 0;
  }

  // Clear dot areas so the dot blobs don't become part of the line.
  const dotRadius = spacing * 0.22;
  for (const dot of dots) {
    const x0 = Math.max(0, Math.floor(dot.x - dotRadius));
    const x1 = Math.min(width - 1, Math.ceil(dot.x + dotRadius));
    const y0 = Math.max(0, Math.floor(dot.y - dotRadius));
    const y1 = Math.min(height - 1, Math.ceil(dot.y + dotRadius));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if ((x - dot.x) ** 2 + (y - dot.y) ** 2 <= dotRadius * dotRadius) {
          mask[y * width + x] = 0;
        }
      }
    }
  }

  let strokes = tracePaths(mask, width, height, { minLength: 6, epsilon: 1.2, smoothing: 1 });
  if (!strokes.length) return [];

  // Greedily stitch strokes end-to-end into one continuous polyline.
  const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
  const maxBridge = spacing * 2.5;
  let line = strokes.shift();

  while (strokes.length) {
    const head = line[0];
    const tail = line[line.length - 1];
    let best = { index: -1, dist: Infinity, atTail: true, reverse: false };

    for (let i = 0; i < strokes.length; i++) {
      const s = strokes[i];
      const options = [
        { dist: dist2(tail, s[0]), atTail: true, reverse: false },
        { dist: dist2(tail, s[s.length - 1]), atTail: true, reverse: true },
        { dist: dist2(head, s[s.length - 1]), atTail: false, reverse: false },
        { dist: dist2(head, s[0]), atTail: false, reverse: true }
      ];
      for (const option of options) {
        if (option.dist < best.dist) best = { index: i, ...option };
      }
    }

    if (best.index < 0 || best.dist > maxBridge * maxBridge) break;
    const next = strokes.splice(best.index, 1)[0];
    const ordered = best.reverse ? next.slice().reverse() : next;
    line = best.atTail ? line.concat(ordered) : ordered.concat(line);
  }

  return line.length > 2 ? line : [];
}

/** Full pulli kolam extraction: dots first, then the continuous line. */
export function extractDotKolam(imageData) {
  const detection = detectDots(imageData);
  if (!detection || !detection.dots.length) return null;
  const line = traceKolamLine(imageData, detection.dots, detection.spacing);
  if (!line || pathLength(line) < 10) return null;
  return { ...detection, line };
}
