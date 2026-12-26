/* Kolam Studio - colour kolam extraction (palette + regions + outlines) */

import { tracePaths, pathLength, simplifyRDP, chaikin } from './trace.js';

const MAX_COLORS = 5;
const MIN_REGION_AREA = 0.0006; // fraction of image area

function rgbToHex({ r, g, b }) {
  const hex = v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

const colorDistance2 = (a, b) =>
  (a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2;

/** Median-cut palette from sampled RGB triples [[r,g,b], ...]. */
function medianCutPalette(samples, maxColors) {
  if (!samples.length) return [];
  let boxes = [samples];

  while (boxes.length < maxColors) {
    let bestIndex = -1;
    let bestChannel = 0;
    let bestScore = -1;
    boxes.forEach((box, index) => {
      if (box.length < 2) return;
      for (let c = 0; c < 3; c++) {
        let lo = 255;
        let hi = 0;
        for (const px of box) {
          if (px[c] < lo) lo = px[c];
          if (px[c] > hi) hi = px[c];
        }
        const score = (hi - lo) * box.length;
        if (score > bestScore) {
          bestScore = score;
          bestIndex = index;
          bestChannel = c;
        }
      }
    });
    if (bestIndex < 0) break;

    const box = boxes.splice(bestIndex, 1)[0];
    box.sort((a, b) => a[bestChannel] - b[bestChannel]);
    const mid = Math.floor(box.length / 2);
    boxes.push(box.slice(0, mid), box.slice(mid));
  }

  return boxes.map(box => {
    let r = 0;
    let g = 0;
    let b = 0;
    for (const px of box) {
      r += px[0];
      g += px[1];
      b += px[2];
    }
    return { r: r / box.length, g: g / box.length, b: b / box.length, n: box.length };
  });
}

const TRACE_DX = [0, 1, 1, 1, 0, -1, -1, -1];
const TRACE_DY = [-1, -1, 0, 1, 1, 1, 0, -1];

/** Outer boundary loop of a binary mask (Moore-neighbour trace). */
function traceOuterBoundary(mask, width, height) {
  const get = (x, y) => (x < 0 || y < 0 || x >= width || y >= height ? 0 : mask[y * width + x]);
  const dirIndex = (dx, dy) => {
    for (let d = 0; d < 8; d++) if (TRACE_DX[d] === dx && TRACE_DY[d] === dy) return d;
    return 0;
  };

  let sx = -1;
  let sy = -1;
  outer:
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      if (mask[y * width + x] && get(x, y - 1) === 0) {
        sx = x;
        sy = y;
        break outer;
      }
    }
  }
  if (sx < 0) return [];

  let bx = -1;
  let by = -1;
  for (let d = 0; d < 8; d++) {
    const nx = sx + TRACE_DX[d];
    const ny = sy + TRACE_DY[d];
    if (get(nx, ny) === 0) {
      bx = nx;
      by = ny;
      break;
    }
  }
  if (bx < 0) return [{ x: sx, y: sy }];

  const pts = [{ x: sx, y: sy }];
  const seen = new Set();
  let cx = sx;
  let cy = sy;
  const maxSteps = width * height * 8;
  for (let step = 0; step < maxSteps; step++) {
    const bd = dirIndex(bx - cx, by - cy);
    const stateKey = (cy * width + cx) * 8 + bd;
    if (seen.has(stateKey)) break;
    seen.add(stateKey);

    let nextDir = -1;
    for (let i = 1; i <= 8; i++) {
      const d = (bd + i) % 8;
      if (get(cx + TRACE_DX[d], cy + TRACE_DY[d]) === 1) {
        nextDir = d;
        break;
      }
    }
    if (nextDir < 0) break;

    const bgDir = (nextDir + 7) % 8;
    bx = cx + TRACE_DX[bgDir];
    by = cy + TRACE_DY[bgDir];
    cx += TRACE_DX[nextDir];
    cy += TRACE_DY[nextDir];
    if (cx === sx && cy === sy) break;
    pts.push({ x: cx, y: cy });
  }
  return pts;
}

/**
 * Extract a colour kolam from ImageData:
 * - find the design (saturated/white foreground) and its bounding box,
 *   ignoring floors, frames, hands and other photo clutter
 * - build a median-cut palette from the design pixels
 * - filled regions (contour polygons + colour) inside the design
 * - outline paths along borders between regions
 */
export function extractColorKolam(imageData) {
  const { data, width, height } = imageData;
  const total = width * height;

  // --- foreground mask: saturated colours or near-white chalk
  const fg = new Uint8Array(total);
  for (let p = 0, i = 0; p < total; p++, i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    if (mx - mn >= 60 || mn >= 160) fg[p] = 1;
  }

  // --- largest foreground component defines the design region
  const visited = new Uint8Array(total);
  let design = null;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const start = y * width + x;
      if (!fg[start] || visited[start]) continue;
      const stack = [start];
      visited[start] = 1;
      let area = 0;
      let minX = x, maxX = x, minY = y, maxY = y;
      while (stack.length) {
        const p = stack.pop();
        area++;
        const px = p % width;
        const py = Math.floor(p / width);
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
            if (fg[np] && !visited[np]) {
              visited[np] = 1;
              stack.push(np);
            }
          }
        }
      }
      if (!design || area > design.area) design = { area, minX, maxX, minY, maxY };
    }
  }

  let region;
  if (design && design.area >= total * 0.003) {
    const padX = Math.max(6, (design.maxX - design.minX) * 0.06);
    const padY = Math.max(6, (design.maxY - design.minY) * 0.06);
    region = {
      minX: Math.max(0, Math.floor(design.minX - padX)),
      maxX: Math.min(width - 1, Math.ceil(design.maxX + padX)),
      minY: Math.max(0, Math.floor(design.minY - padY)),
      maxY: Math.min(height - 1, Math.ceil(design.maxY + padY))
    };
  } else {
    region = { minX: 0, maxX: width - 1, minY: 0, maxY: height - 1 };
  }

  // Light 3x3 blur: JPEG noise otherwise fragments regions into speckles.
  const img = new Uint8ClampedArray(data.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = Math.min(width - 1, Math.max(0, x + dx));
          const ny = Math.min(height - 1, Math.max(0, y + dy));
          const ni = (ny * width + nx) * 4;
          r += data[ni];
          g += data[ni + 1];
          b += data[ni + 2];
        }
      }
      const i = (y * width + x) * 4;
      img[i] = r / 9;
      img[i + 1] = g / 9;
      img[i + 2] = b / 9;
      img[i + 3] = data[i + 3];
    }
  }

  // --- palette: median cut over foreground pixels inside the design region,
  // plus one background colour from the non-foreground pixels there.
  const samples = [];
  let bgSum = [0, 0, 0];
  let bgCount = 0;
  for (let y = region.minY; y <= region.maxY; y++) {
    for (let x = region.minX; x <= region.maxX; x++) {
      const p = y * width + x;
      const i = p * 4;
      if (fg[p]) {
        if (((x + y) & 1) === 0) samples.push([img[i], img[i + 1], img[i + 2]]);
      } else {
        bgSum[0] += img[i];
        bgSum[1] += img[i + 1];
        bgSum[2] += img[i + 2];
        bgCount++;
      }
    }
  }
  if (!samples.length) return null;

  const palette = medianCutPalette(samples, MAX_COLORS)
    .filter(color => color.n >= samples.length * 0.01)
    .sort((a, b) => b.n - a.n);
  if (!palette.length) return null;

  // Near-black design colour (e.g. black diamonds): very dark pixels inside
  // the design region that the foreground mask missed.
  let darkIndex = -1;
  {
    let dr = 0;
    let dg = 0;
    let db = 0;
    let dn = 0;
    for (let y = region.minY; y <= region.maxY; y++) {
      for (let x = region.minX; x <= region.maxX; x++) {
        const p = y * width + x;
        if (fg[p]) continue;
        const i = p * 4;
        if (Math.max(img[i], img[i + 1], img[i + 2]) < 48) {
          dr += img[i];
          dg += img[i + 1];
          db += img[i + 2];
          dn++;
        }
      }
    }
    const regionArea = (region.maxX - region.minX + 1) * (region.maxY - region.minY + 1);
    if (dn > regionArea * 0.004) {
      palette.push({ r: dr / dn, g: dg / dn, b: db / dn, n: dn });
      darkIndex = palette.length - 1;
    }
  }

  const bgColor = bgCount
    ? { r: bgSum[0] / bgCount, g: bgSum[1] / bgCount, b: bgSum[2] / bgCount }
    : { r: 0, g: 0, b: 0 };
  const BG_INDEX = palette.length;
  const allColors = [...palette, bgColor];

  const inRegion = (x, y) => x >= region.minX && x <= region.maxX && y >= region.minY && y <= region.maxY;

  // --- label every pixel in the region by its nearest palette colour
  const labels = new Int16Array(total).fill(BG_INDEX);
  for (let y = region.minY; y <= region.maxY; y++) {
    for (let x = region.minX; x <= region.maxX; x++) {
      const p = y * width + x;
      const i = p * 4;
      const px = { r: img[i], g: img[i + 1], b: img[i + 2] };
      let best = BG_INDEX;
      let bestDist = Infinity;
      for (let k = 0; k < allColors.length; k++) {
        const dist = colorDistance2(px, allColors[k]);
        if (dist < bestDist) {
          bestDist = dist;
          best = k;
        }
      }
      labels[p] = best;
    }
  }

  // Majority filter: remove single-pixel label speckles so each petal
  // becomes one solid region instead of many tiny fragments.
  {
    const filtered = Int16Array.from(labels);
    const counts = new Int16Array(allColors.length);
    for (let y = region.minY; y <= region.maxY; y++) {
      for (let x = region.minX; x <= region.maxX; x++) {
        counts.fill(0);
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            const q = nx >= region.minX && nx <= region.maxX && ny >= region.minY && ny <= region.maxY
              ? labels[ny * width + nx]
              : BG_INDEX;
            counts[q]++;
          }
        }
        let best = BG_INDEX;
        let bestCount = -1;
        for (let k = 0; k < allColors.length; k++) {
          if (counts[k] > bestCount) {
            bestCount = counts[k];
            best = k;
          }
        }
        filtered[y * width + x] = best;
      }
    }
    labels.set(filtered);
  }

  // --- regions: connected components per label inside the design region
  const seen = new Uint8Array(total);
  const regions = [];
  const minArea = Math.max(20, total * MIN_REGION_AREA);

  for (let y = region.minY; y <= region.maxY; y++) {
    for (let x = region.minX; x <= region.maxX; x++) {
      const start = y * width + x;
      if (seen[start]) continue;
      seen[start] = 1;
      const label = labels[start];
      if (label === BG_INDEX) continue;
      // Near-white chalk lines are outlines, not fills: never fill them
      // (their connected network would paint over the whole design).
      if (Math.min(palette[label].r, palette[label].g, palette[label].b) >= 175) continue;

      const stack = [start];
      const pixels = [];
      let minX = x, maxX = x, minY = y, maxY = y;
      while (stack.length) {
        const p = stack.pop();
        pixels.push(p);
        const px = p % width;
        const py = Math.floor(p / width);
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        const neighbours = [
          [px - 1, py],
          [px + 1, py],
          [px, py - 1],
          [px, py + 1]
        ];
        for (const [nx, ny] of neighbours) {
          if (!inRegion(nx, ny)) continue;
          const np = ny * width + nx;
          if (!seen[np] && labels[np] === label) {
            seen[np] = 1;
            stack.push(np);
          }
        }
      }

      if (pixels.length < minArea) continue;

      const cw = maxX - minX + 1;
      const ch = maxY - minY + 1;
      const crop = new Uint8Array(cw * ch);
      for (const p of pixels) {
        const px = p % width;
        const py = Math.floor(p / width);
        crop[(py - minY) * cw + (px - minX)] = 1;
      }
      const boundary = traceOuterBoundary(crop, cw, ch);
      if (boundary.length < 3) continue;
      let contour = simplifyRDP(boundary, 1.2);
      contour = chaikin(contour, 1, true);
      if (contour.length < 3) continue;

      let sumX = 0;
      let sumY = 0;
      for (const p of pixels) {
        sumX += p % width;
        sumY += Math.floor(p / width);
      }
      const centroidX = sumX / pixels.length;
      const centroidY = sumY / pixels.length;
      // Dark patches near the region edge are floor/shadow, not design
      // diamonds (which sit well inside the design): skip those.
      if (label === darkIndex) {
        const marginX = (region.maxX - region.minX) * 0.14;
        const marginY = (region.maxY - region.minY) * 0.14;
        if (
          centroidX < region.minX + marginX || centroidX > region.maxX - marginX ||
          centroidY < region.minY + marginY || centroidY > region.maxY - marginY
        ) {
          continue;
        }
      }
      regions.push({
        color: rgbToHex(palette[label]),
        area: pixels.length,
        cx: centroidX,
        cy: centroidY,
        points: contour.map(pt => ({ x: pt.x + minX, y: pt.y + minY }))
      });
    }
  }

  // --- outlines: borders between different labels inside the region
  const outlineMask = new Uint8Array(total);
  for (let y = region.minY; y <= region.maxY; y++) {
    for (let x = region.minX; x <= region.maxX; x++) {
      const p = y * width + x;
      const label = labels[p];
      const differs = q => {
        if (labels[q] === label) return false;
        if (label === BG_INDEX || labels[q] === BG_INDEX) return true;
        // Only strong colour boundaries are kolam outlines; neighbouring
        // shades of the same petal should not be outlined.
        return colorDistance2(allColors[label], allColors[labels[q]]) > 60 * 60;
      };
      if (
        (x > region.minX && differs(p - 1)) ||
        (y > region.minY && differs(p - width)) ||
        (x < region.maxX && differs(p + 1)) ||
        (y < region.maxY && differs(p + width))
      ) {
        outlineMask[p] = 1;
      }
    }
  }

  const rawOutlinePaths = tracePaths(outlineMask, width, height, {
    minLength: 14,
    epsilon: 1.2,
    smoothing: 1
  });

  // Drop outline scribbles from floor texture outside the design itself.
  const insetX = (region.maxX - region.minX) * 0.08;
  const insetY = (region.maxY - region.minY) * 0.08;
  const outlinePaths = rawOutlinePaths.filter(path => {
    let cx = 0;
    let cy = 0;
    for (const p of path) {
      cx += p.x;
      cy += p.y;
    }
    cx /= path.length;
    cy /= path.length;
    return (
      cx >= region.minX + insetX && cx <= region.maxX - insetX &&
      cy >= region.minY + insetY && cy <= region.maxY - insetY
    );
  });

  // Fill order for the video: core first, then outward ring by ring, with a
  // small deterministic jitter so neighbouring fills vary like hand work.
  const designCenterX = (region.minX + region.maxX) / 2;
  const designCenterY = (region.minY + region.maxY) / 2;
  regions.sort((a, b) => {
    const jitter = r => (Math.abs(Math.round(r.cx * 31 + r.cy * 17 + r.area)) % 13) - 6;
    const da = Math.hypot(a.cx - designCenterX, a.cy - designCenterY) + jitter(a);
    const db = Math.hypot(b.cx - designCenterX, b.cy - designCenterY) + jitter(b);
    return da - db;
  });
  return { outlinePaths, regions, palette: palette.map(rgbToHex) };
}
