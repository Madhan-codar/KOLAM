/* Kolam Studio - pulli (dot) detection and continuous kolam line */

import { tracePaths, pathLength, simplifyRDP } from './trace.js';
import { skeletonTrail } from './trail.js';
import { trailFromStrokes } from './segmentTrail.js';

const DOT_MIN_AREA = 3;
const DOT_MAX_AREA = 260;
const DOT_MAX_SIZE = 20;

/** Whiteness of an RGB pixel: white chalk has all channels high. */
function whiteness(data, i) {
  return Math.min(data[i], data[i + 1], data[i + 2]);
}

/**
 * Otsu threshold on the whiteness histogram.
 * Using min(R,G,B) keeps saturated colours such as a blue board or orange
 * photo frame out of the white kolam mask.
 */
export function otsuThreshold(data) {
  const hist = new Int32Array(256);
  const count = data.length / 4;
  for (let i = 0; i < data.length; i += 4) hist[whiteness(data, i)]++;

  let total = 0;
  for (let i = 0; i < 256; i++) total += i * hist[i];

  let sumB = 0;
  let wB = 0;
  let best = 0;
  const variances = new Float64Array(256);
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = count - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (total - sumB) / wF;
    const variance = wB * wF * (mB - mF) * (mB - mF);
    variances[t] = variance;
    if (variance > best) best = variance;
  }

  // Every threshold between the background and foreground peaks gives the
  // same partition (and variance), so pick the middle of that plateau rather
  // than its first value. This avoids threshold=background when the
  // background is a flat colour.
  const nearBest = [];
  for (let t = 0; t < 256; t++) {
    if (variances[t] >= best * 0.999) nearBest.push(t);
  }
  if (!nearBest.length) return 128;
  return nearBest[Math.floor(nearBest.length / 2)];
}

/** Binary mask of near-white pixels (the chalk dots and kolam line). */
export function createWhiteMask(imageData) {
  const { data, width, height } = imageData;
  const threshold = otsuThreshold(data);
  const mask = new Uint8Array(width * height);
  for (let p = 0, i = 0; p < mask.length; p++, i += 4) {
    mask[p] = whiteness(data, i) >= threshold ? 1 : 0;
  }
  return { mask, threshold };
}

/** Connected components of bright pixels, filtered to roundish dot blobs. */
export function findDotCandidates(mask, width, height) {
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
  const { width, height } = imageData;
  const { mask } = createWhiteMask(imageData);

  let candidates = findDotCandidates(mask, width, height);
  if (candidates.length < 3) return null;

  const median = values => {
    if (!values.length) return 0;
    const sorted = values.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  };

  const spacingOf = list => {
    const distances = [];
    for (let i = 0; i < list.length; i++) {
      let nearest = Infinity;
      for (let j = 0; j < list.length; j++) {
        if (i === j) continue;
        const d = Math.hypot(list[i].x - list[j].x, list[i].y - list[j].y);
        if (d > 4 && d < nearest) nearest = d;
      }
      if (Number.isFinite(nearest)) distances.push(nearest);
    }
    return distances.length ? median(distances) : 0;
  };

  let spacing = spacingOf(candidates);
  if (!spacing || spacing < 10 || spacing > Math.max(width, height) / 2) return null;

  // Keep the largest connected component of dot-like blobs. Frame marks,
  // logos and reflections are isolated or form much smaller clusters.
  const linkDistance = spacing * 2.2;
  const seen = new Uint8Array(candidates.length);
  let largest = [];
  for (let i = 0; i < candidates.length; i++) {
    if (seen[i]) continue;
    const component = [];
    const stack = [i];
    seen[i] = 1;
    while (stack.length) {
      const current = stack.pop();
      component.push(candidates[current]);
      for (let j = 0; j < candidates.length; j++) {
        if (seen[j]) continue;
        const d = Math.hypot(candidates[current].x - candidates[j].x, candidates[current].y - candidates[j].y);
        if (d <= linkDistance) {
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
    if (component.length > largest.length) largest = component;
  }
  if (largest.length < 3) return null;
  candidates = largest;
  spacing = spacingOf(candidates) || spacing;
  if (!spacing || spacing < 10 || spacing > Math.max(width, height) / 2) return null;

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

  const pruneAxis = lines => lines.filter((line, index) => {
    const prevGap = index > 0 ? line - lines[index - 1] : Infinity;
    const nextGap = index < lines.length - 1 ? lines[index + 1] - line : Infinity;
    return Math.min(prevGap, nextGap) >= spacing * 0.7;
  });

  // Logo/frame marks often form extra sub-rows or sub-columns very close to
  // a real grid line. Drop axes lines that sit far closer than grid spacing.
  let xs = pruneAxis(clusterAxis(candidates.map(c => c.x)));
  let ys = pruneAxis(clusterAxis(candidates.map(c => c.y)));
  if (xs.length < 2 || ys.length < 2) return null;

  // Insert missing grid lines where the gap is about two spacings (a whole
  // row/column of dots merged into the drawn line in the photo).
  const expandAxis = lines => {
    const out = [lines[0]];
    for (let i = 1; i < lines.length; i++) {
      const gap = lines[i] - lines[i - 1];
      const steps = Math.max(1, Math.round(gap / spacing));
      for (let s = 1; s < steps; s++) out.push(lines[i - 1] + (gap * s) / steps);
      out.push(lines[i]);
    }
    return out;
  };
  xs = expandAxis(xs);
  ys = expandAxis(ys);

  // Snap every surviving blob to its row/column centre. Using the actual
  // blobs (not an invented full lattice) keeps the dots where the photo has them.
  const nearestIndex = (lines, value) => {
    let best = 0;
    let bestDist = Infinity;
    lines.forEach((line, index) => {
      const dist = Math.abs(line - value);
      if (dist < bestDist) {
        bestDist = dist;
        best = index;
      }
    });
    return best;
  };

  const cells = new Map();
  for (const candidate of candidates) {
    const col = nearestIndex(xs, candidate.x);
    const row = nearestIndex(ys, candidate.y);
    if (Math.abs(candidate.x - xs[col]) > spacing * 0.45) continue;
    if (Math.abs(candidate.y - ys[row]) > spacing * 0.45) continue;
    cells.set(`${col},${row}`, { col, row, x: xs[col], y: ys[row] });
  }
  if (cells.size < 3) return null;

  // Fill cells implied by neighbouring rows: in a pulli grid each row's span
  // changes gradually (rectangular rows keep the same span, diamond rows grow
  // or shrink by about one cell). Dots covered by the drawn line in the photo
  // are missing as blobs, but their row span is still implied by the rows above
  // and below.
  const rowSpans = ys.map((_, row) => {
    const colsPresent = [...cells.values()].filter(cell => cell.row === row).map(cell => cell.col);
    return colsPresent.length ? { min: Math.min(...colsPresent), max: Math.max(...colsPresent) } : null;
  });
  const colSpans = xs.map((_, col) => {
    const rowsPresent = [...cells.values()].filter(cell => cell.col === col).map(cell => cell.row);
    return rowsPresent.length ? { min: Math.min(...rowsPresent), max: Math.max(...rowsPresent) } : null;
  });
  const nearestSpan = (spans, index, dir) => {
    for (let i = index + dir; i >= 0 && i < spans.length; i += dir) {
      if (spans[i]) return spans[i];
    }
    return null;
  };
  for (let row = 0; row < ys.length; row++) {
    const prev = nearestSpan(rowSpans, row, -1);
    const next = nearestSpan(rowSpans, row, 1);
    if (!prev || !next) continue;
    const expectedMin = Math.round((prev.min + next.min) / 2);
    const expectedMax = Math.round((prev.max + next.max) / 2);
    for (let col = expectedMin; col <= expectedMax; col++) {
      const key = `${col},${row}`;
      if (!cells.has(key)) cells.set(key, { col, row, x: xs[col], y: ys[row] });
    }
  }
  for (let col = 0; col < xs.length; col++) {
    const prev = nearestSpan(colSpans, col, -1);
    const next = nearestSpan(colSpans, col, 1);
    if (!prev || !next) continue;
    const expectedMin = Math.round((prev.min + next.min) / 2);
    const expectedMax = Math.round((prev.max + next.max) / 2);
    for (let row = expectedMin; row <= expectedMax; row++) {
      const key = `${col},${row}`;
      if (!cells.has(key)) cells.set(key, { col, row, x: xs[col], y: ys[row] });
    }
  }

  // Fill only interior holes: a missing cell surrounded on at least three
  // sides was almost certainly covered by the drawn line in the photo.
  for (let pass = 0; pass < 3; pass++) {
    const additions = [];
    for (let row = 0; row < ys.length; row++) {
      for (let col = 0; col < xs.length; col++) {
        const key = `${col},${row}`;
        if (cells.has(key)) continue;
        const neighbours = [
          `${col - 1},${row}`,
          `${col + 1},${row}`,
          `${col},${row - 1}`,
          `${col},${row + 1}`
        ].filter(k => cells.has(k)).length;
        if (neighbours >= 3) additions.push({ col, row, x: xs[col], y: ys[row] });
      }
    }
    if (!additions.length) break;
    for (const cell of additions) cells.set(`${cell.col},${cell.row}`, cell);
  }

  const dots = [...cells.values()]
    .sort((a, b) => a.row - b.row || a.col - b.col)
    .map(cell => ({ x: cell.x, y: cell.y }));
  if (dots.length < 3) return null;

  const finalSpacing = spacingOf(dots) || spacing;
  const medianRadius = median(candidates.map(c => Math.sqrt(c.area / Math.PI)));
  const dotRadius = Math.max(
    finalSpacing * 0.07,
    Math.min(finalSpacing * 0.14, medianRadius * 1.15 || finalSpacing * 0.09)
  );
  const pad = finalSpacing * 2;
  return {
    dots,
    spacing: finalSpacing,
    dotRadius,
    bounds: {
      minX: Math.min(...dots.map(d => d.x)) - pad,
      maxX: Math.max(...dots.map(d => d.x)) + pad,
      minY: Math.min(...dots.map(d => d.y)) - pad,
      maxY: Math.max(...dots.map(d => d.y)) + pad
    }
  };
}

/**
 * Trace the white kolam line around the dots.
 *
 * The line in a photo is a single connected, self-crossing stroke network.
 * tracePaths() returns it as centreline segments between junctions; those
 * segments are filtered to the dot region and ordered by nearest-endpoint
 * traversal so the pen follows the design continuously from segment to
 * segment. The original geometry is preserved (no invented bridges), which
 * keeps the final drawing matching the uploaded image.
 */
function traceKolamStrokes(imageData, dots, spacing, bounds = null) {
  const { width, height } = imageData;
  const { mask } = createWhiteMask(imageData);
  if (!dots.length) return [];

  const dotMinX = Math.min(...dots.map(d => d.x));
  const dotMaxX = Math.max(...dots.map(d => d.x));
  const dotMinY = Math.min(...dots.map(d => d.y));
  const dotMaxY = Math.max(...dots.map(d => d.y));

  const area = bounds || {
    minX: dotMinX - spacing * 2,
    maxX: dotMaxX + spacing * 2,
    minY: dotMinY - spacing * 2,
    maxY: dotMaxY + spacing * 2
  };

  // Restrict tracing to the neighbourhood of the dot design. This removes
  // most of the photo frame, borders and watermarks by construction.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x < area.minX || x > area.maxX || y < area.minY || y > area.maxY) {
        mask[y * width + x] = 0;
      }
    }
  }

  let strokes = tracePaths(mask, width, height, {
    minLength: Math.max(4, spacing * 0.16),
    epsilon: 0.7,
    smoothing: 0
  });
  if (!strokes.length) return [];

  const region = {
    minX: dotMinX - spacing * 1.35,
    maxX: dotMaxX + spacing * 1.35,
    minY: dotMinY - spacing * 1.35,
    maxY: dotMaxY + spacing * 1.35
  };

  const kept = strokes.filter(stroke => {
    const length = pathLength(stroke);
    if (length < spacing * 0.22) return false;

    let inside = 0;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of stroke) {
      if (p.x >= region.minX && p.x <= region.maxX && p.y >= region.minY && p.y <= region.maxY) inside++;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    if (inside / stroke.length < 0.55) return false;

    // Drop the tiny outline traced around a dot blob itself.
    const strokeW = maxX - minX;
    const strokeH = maxY - minY;
    if (strokeW <= spacing * 0.5 && strokeH <= spacing * 0.5) {
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      const nearDot = dots.some(d => Math.hypot(d.x - cx, d.y - cy) <= spacing * 0.22);
      if (nearDot) return false;
    }

    return true;
  });

  if (!kept.length) return [];

  // Nearest-endpoint traversal: consecutive segments usually share a junction
  // endpoint, so the pen walks the design almost without lifting.
  const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
  const remaining = kept.slice();
  const ordered = [];

  // Start at the segment whose endpoint is highest (then leftmost).
  let startIndex = 0;
  let startScore = Infinity;
  remaining.forEach((stroke, index) => {
    for (const end of [stroke[0], stroke[stroke.length - 1]]) {
      const score = end.y * 100000 + end.x;
      if (score < startScore) {
        startScore = score;
        startIndex = index;
      }
    }
  });
  let current = remaining.splice(startIndex, 1)[0];
  // Orient so we begin at the topmost endpoint of the first stroke.
  if (current[current.length - 1].y < current[0].y) current = current.slice().reverse();
  ordered.push(current);

  while (remaining.length) {
    const tail = ordered[ordered.length - 1];
    const pen = tail[tail.length - 1];
    let best = -1;
    let bestDist = Infinity;
    let reverse = false;
    remaining.forEach((stroke, index) => {
      const dStart = dist2(pen, stroke[0]);
      if (dStart < bestDist) {
        bestDist = dStart;
        best = index;
        reverse = false;
      }
      const dEnd = dist2(pen, stroke[stroke.length - 1]);
      if (dEnd < bestDist) {
        bestDist = dEnd;
        best = index;
        reverse = true;
      }
    });
    const next = remaining.splice(best, 1)[0];
    ordered.push(reverse ? next.slice().reverse() : next);
  }

  return ordered;
}

/**
 * Remove retraced runs from a trail: where the walk goes back over a segment
 * it already drew (from pairing odd junctions), skip to the end of that
 * run and start a fresh sub-stroke there instead of drawing over the same
 * line again. Legitimate crossings are kept because only sustained reverse
 * overlaps (8+ dense steps following an earlier segment backwards) count.
 */
function removeRetraces(points) {
  const dense = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(d));
    for (let j = 0; j < steps; j++) {
      dense.push({ x: a.x + ((b.x - a.x) * j) / steps, y: a.y + ((b.y - a.y) * j) / steps });
    }
  }
  if (points.length) dense.push(points[points.length - 1]);
  if (dense.length < 3) return [points];

  const cell = 2;
  const grid = new Map();
  const keyOf = (x, y) => Math.floor(x / cell) + ',' + Math.floor(y / cell);
  const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

  const strokes = [];
  let current = [];
  const addPoint = (p, index) => {
    current.push(p);
    const k = keyOf(p.x, p.y);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push({ x: p.x, y: p.y, i: index });
  };

  let i = 0;
  while (i < dense.length) {
    const p = dense[i];
    const gx = Math.floor(p.x / cell);
    const gy = Math.floor(p.y / cell);
    let bestJ = -1;
    for (let oy = gy - 1; oy <= gy + 1; oy++) {
      for (let ox = gx - 1; ox <= gx + 1; ox++) {
        const bucket = grid.get(ox + ',' + oy) || [];
        for (const q of bucket) {
          if (i - q.i > 80 && dist2(p, q) <= 4 && (bestJ < 0 || q.i < bestJ)) bestJ = q.i;
        }
      }
    }

    if (bestJ >= 0) {
      let matched = 0;
      while (
        i + matched < dense.length &&
        bestJ - matched >= 0 &&
        dist2(dense[i + matched], dense[bestJ - matched]) <= 6.25
      ) {
        matched++;
      }
      if (matched >= 8) {
        if (current.length > 1) strokes.push(current);
        current = [];
        // Restart at the end of the retraced run (already drawn territory),
        // then continue with the new segment that follows it.
        const restart = dense[i + matched - 1];
        addPoint(restart, i + matched - 1);
        i += matched;
        continue;
      }
    }

    addPoint(p, i);
    i++;
  }
  if (current.length > 1) strokes.push(current);

  const simplified = strokes
    .map(stroke => simplifyRDP(stroke, 0.6))
    .filter(stroke => stroke.length > 2 && pathLength(stroke) > 1);
  return simplified.length ? simplified : [points];
}

/**
 * Trace the kolam line as one continuous trail where possible.
 * The skeleton graph is walked with an Eulerian trail (pairing leftover
 * odd junctions by duplicating the shortest connecting segment), so the
 * pen draws the whole design in one go after the dots are placed.
 * Falls back to ordered centreline strokes if the trail cannot be built.
 */
export function traceKolamLine(imageData, dots, spacing, bounds = null) {
  const { width, height } = imageData;
  const { mask } = createWhiteMask(imageData);
  if (!dots.length) return [];

  const area = bounds || {
    minX: Math.min(...dots.map(d => d.x)) - spacing * 2,
    maxX: Math.max(...dots.map(d => d.x)) + spacing * 2,
    minY: Math.min(...dots.map(d => d.y)) - spacing * 2,
    maxY: Math.max(...dots.map(d => d.y)) + spacing * 2
  };
  const restricted = Uint8Array.from(mask);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x < area.minX || x > area.maxX || y < area.minY || y > area.maxY) {
        restricted[y * width + x] = 0;
      }
    }
  }

  const region = {
    minX: Math.min(...dots.map(d => d.x)) - spacing * 1.35,
    maxX: Math.max(...dots.map(d => d.x)) + spacing * 1.35,
    minY: Math.min(...dots.map(d => d.y)) - spacing * 1.35,
    maxY: Math.max(...dots.map(d => d.y)) + spacing * 1.35
  };
  // Preferred: one-go trail through the clean centreline segments. This
  // graph is nearly Eulerian, so almost nothing is retraced.
  const strokes = traceKolamStrokes(imageData, dots, spacing, bounds);
  const segmentTrail = trailFromStrokes(strokes, spacing, region);
  if (segmentTrail && segmentTrail.length > 10) {
    const strokeTotal = strokes.reduce((sum, stroke) => sum + pathLength(stroke), 0);
    if (pathLength(segmentTrail) >= strokeTotal * 0.8) {
      return removeRetraces(segmentTrail);
    }
  }

  const trail = skeletonTrail(restricted, width, height, spacing, region);
  if (trail && trail.length > 10 && pathLength(trail) >= spacing * 2) {
    return removeRetraces(trail);
  }
  return strokes;
}

/** Full pulli kolam extraction: dots first, then the traced line strokes. */
export function extractDotKolam(imageData) {
  const detection = detectDots(imageData);
  if (!detection || !detection.dots.length) return null;
  const strokes = traceKolamLine(imageData, detection.dots, detection.spacing, detection.bounds);
  if (!strokes.length) return null;
  const totalLength = strokes.reduce((sum, stroke) => sum + pathLength(stroke), 0);
  if (totalLength < 10) return null;
  return { ...detection, strokes };
}
