/* Kolam Studio - colour kolam extraction (palette + regions + outlines) */

import { tracePaths, pathLength } from './trace.js';

const MAX_COLORS = 8;
const MIN_COVERAGE = 0.015; // a palette colour must cover at least 1.5% of the image
const MIN_REGION_AREA = 0.002; // fraction of image area
const BACKGROUND_AREA = 0.2;

function rgbToHex({ r, g, b }) {
  const hex = v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/**
 * Extract a colour kolam from ImageData:
 * - a palette of dominant colours
 * - filled regions (contour polygons + colour), largest first
 * - outline paths along the borders between regions
 */
export function extractColorKolam(imageData) {
  const { data, width, height } = imageData;
  const total = width * height;

  // --- palette from a 4-bit-per-channel histogram
  const buckets = new Map();
  for (let i = 0; i < data.length; i += 4) {
    const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { r: 0, g: 0, b: 0, n: 0 };
      buckets.set(key, bucket);
    }
    bucket.r += data[i];
    bucket.g += data[i + 1];
    bucket.b += data[i + 2];
    bucket.n++;
  }

  const ranked = [...buckets.values()]
    .map(bucket => ({ r: bucket.r / bucket.n, g: bucket.g / bucket.n, b: bucket.b / bucket.n, n: bucket.n }))
    .sort((a, b) => b.n - a.n);

  const palette = [];
  for (const color of ranked) {
    if (palette.length >= MAX_COLORS) break;
    if (color.n / total < MIN_COVERAGE) break;
    const tooClose = palette.some(
      p => (p.r - color.r) ** 2 + (p.g - color.g) ** 2 + (p.b - color.b) ** 2 < 48 * 48
    );
    if (!tooClose) palette.push(color);
  }
  if (!palette.length) return null;

  // --- label every pixel with its nearest palette colour
  const labels = new Int16Array(total);
  for (let p = 0, i = 0; p < total; p++, i += 4) {
    let best = 0;
    let bestDist = Infinity;
    for (let k = 0; k < palette.length; k++) {
      const dr = data[i] - palette[k].r;
      const dg = data[i + 1] - palette[k].g;
      const db = data[i + 2] - palette[k].b;
      const dist = dr * dr + dg * dg + db * db;
      if (dist < bestDist) {
        bestDist = dist;
        best = k;
      }
    }
    labels[p] = best;
  }

  // --- regions: connected components per label
  const visited = new Uint8Array(total);
  const background = new Uint8Array(total);
  const regions = [];
  const minArea = Math.max(24, total * MIN_REGION_AREA);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const start = y * width + x;
      if (visited[start]) continue;

      const label = labels[start];
      const stack = [start];
      visited[start] = 1;
      const pixels = [];
      let minX = x, maxX = x, minY = y, maxY = y;
      let touchesBorder = false;

      while (stack.length) {
        const p = stack.pop();
        pixels.push(p);
        const px = p % width;
        const py = (p - px) / width;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        if (px === 0 || py === 0 || px === width - 1 || py === height - 1) touchesBorder = true;

        const neighbours = [
          [px - 1, py],
          [px + 1, py],
          [px, py - 1],
          [px, py + 1]
        ];
        for (const [nx, ny] of neighbours) {
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const np = ny * width + nx;
          if (!visited[np] && labels[np] === label) {
            visited[np] = 1;
            stack.push(np);
          }
        }
      }

      if (pixels.length < minArea) continue;
      if (touchesBorder && pixels.length > total * BACKGROUND_AREA) {
        for (const p of pixels) background[p] = 1;
        continue;
      }

      // contour of the region (cropped for speed)
      const cw = maxX - minX + 1;
      const ch = maxY - minY + 1;
      const crop = new Uint8Array(cw * ch);
      for (const p of pixels) {
        const px = p % width;
        const py = (p - px) / width;
        crop[(py - minY) * cw + (px - minX)] = 1;
      }
      const contours = tracePaths(crop, cw, ch, { minLength: 4, epsilon: 1.5, smoothing: 1 });
      if (!contours.length) continue;
      let contour = contours[0];
      let contourLength = pathLength(contour);
      for (const candidate of contours.slice(1)) {
        const len = pathLength(candidate);
        if (len > contourLength) {
          contour = candidate;
          contourLength = len;
        }
      }

      regions.push({
        color: rgbToHex(palette[label]),
        area: pixels.length,
        points: contour.map(pt => ({ x: pt.x + minX, y: pt.y + minY }))
      });
    }
  }

  // --- outlines: borders between different regions (ignoring background noise)
  const outlineMask = new Uint8Array(total);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      const label = labels[p];
      const isBg = background[p] === 1;
      const differs = q => labels[q] !== label && !(isBg && background[q] === 1);
      if (
        (x > 0 && differs(p - 1)) ||
        (y > 0 && differs(p - width)) ||
        (x < width - 1 && differs(p + 1)) ||
        (y < height - 1 && differs(p + width))
      ) {
        outlineMask[p] = 1;
      }
    }
  }

  const outlinePaths = tracePaths(outlineMask, width, height, {
    minLength: 6,
    epsilon: 1.2,
    smoothing: 1
  });

  regions.sort((a, b) => b.area - a.area);
  return { outlinePaths, regions, palette: palette.map(rgbToHex) };
}
