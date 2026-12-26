/* Kolam Studio - image binarisation and stroke tracing */

const DX = [0, 1, 1, 1, 0, -1, -1, -1]; // N, NE, E, SE, S, SW, W, NW (clockwise)
const DY = [-1, -1, 0, 1, 1, 1, 0, -1];

// Components at most this many pixels thick are drawn as a single
// centreline stroke; thicker ones keep their boundary outline.
const THIN_THICKNESS = 12;

/** Convert ImageData to a 0/1 line mask. Transparent pixels are treated as white. */
export function binarize(imageData, threshold = 128, invert = false) {
  const { data, width, height } = imageData;
  const binary = new Uint8Array(width * height);
  for (let p = 0, i = 0; p < binary.length; p++, i += 4) {
    const alpha = data[i + 3] / 255;
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    const value = lum * alpha + 255 * (1 - alpha);
    binary[p] = (invert ? value <= threshold : value > threshold) ? 1 : 0;
  }
  return { binary, width, height };
}

function dirIndex(dx, dy) {
  for (let d = 0; d < 8; d++) if (DX[d] === dx && DY[d] === dy) return d;
  return 0;
}

/* ============================================================
   Connected components (8-connectivity) with area / perimeter
   ============================================================ */

function analyzeComponents(binary, width, height) {
  const labels = new Int32Array(width * height).fill(-1);
  const stats = [];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const start = y * width + x;
      if (binary[start] !== 1 || labels[start] !== -1) continue;

      const label = stats.length;
      const stack = [start];
      labels[start] = label;
      let area = 0;
      let perimeter = 0;
      let minX = x, maxX = x, minY = y, maxY = y;

      while (stack.length) {
        const p = stack.pop();
        const px = p % width;
        const py = (p - px) / width;
        area++;
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;

        for (let d = 0; d < 8; d += 2) {
          const nx = px + DX[d];
          const ny = py + DY[d];
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
            perimeter++;
            continue;
          }
          const np = ny * width + nx;
          if (binary[np] === 0) perimeter++;
          else if (labels[np] === -1) {
            labels[np] = label;
            stack.push(np);
          }
        }
        for (let d = 1; d < 8; d += 2) {
          const nx = px + DX[d];
          const ny = py + DY[d];
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const np = ny * width + nx;
          if (binary[np] === 1 && labels[np] === -1) {
            labels[np] = label;
            stack.push(np);
          }
        }
      }
      stats.push({
        area,
        perimeter: Math.max(1, perimeter),
        maxDim: Math.max(maxX - minX + 1, maxY - minY + 1)
      });
    }
  }
  return { labels, stats };
}

/* ============================================================
   Moore-neighbour boundary outlines
   ============================================================ */

function traceBoundary(mask, width, height, sx, sy, visited) {
  const get = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return 0;
    return mask[y * width + x];
  };

  let bx = -1;
  let by = -1;
  for (let d = 0; d < 8; d++) {
    const nx = sx + DX[d];
    const ny = sy + DY[d];
    if (get(nx, ny) === 0) {
      bx = nx;
      by = ny;
      break;
    }
  }
  if (bx === -1) return null; // fully surrounded region: no boundary

  const pts = [{ x: sx, y: sy }];
  if (visited) visited[sy * width + sx] = 1;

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
      const d = (bd + i) % 8; // search clockwise from the backtrack
      if (get(cx + DX[d], cy + DY[d]) === 1) {
        nextDir = d;
        break;
      }
    }
    if (nextDir === -1) break; // isolated pixel

    const bgDir = (nextDir + 7) % 8;
    bx = cx + DX[bgDir];
    by = cy + DY[bgDir];
    cx += DX[nextDir];
    cy += DY[nextDir];
    if (visited) visited[cy * width + cx] = 1;

    if (cx === sx && cy === sy) break; // closed loop
    pts.push({ x: cx, y: cy });
  }
  return pts;
}

function traceOutlines(mask, width, height) {
  const visited = new Uint8Array(width * height);
  const contours = [];

  const hasBackgroundNeighbour = (x, y) => {
    for (let d = 0; d < 8; d++) {
      const nx = x + DX[d];
      const ny = y + DY[d];
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) return true;
      if (mask[ny * width + nx] === 0) return true;
    }
    return false;
  };

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const p = y * width + x;
      if (mask[p] !== 1 || visited[p] || !hasBackgroundNeighbour(x, y)) continue;

      const pts = traceBoundary(mask, width, height, x, y, visited);
      if (!pts) continue;

      // The Moore walk can cut staircase corners, leaving boundary pixels
      // unvisited that would restart the same contour. Mark the neighbourhood.
      for (const pt of pts) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = pt.x + dx;
            const ny = pt.y + dy;
            if (nx >= 0 && ny >= 0 && nx < width && ny < height && mask[ny * width + nx]) {
              visited[ny * width + nx] = 1;
            }
          }
        }
      }
      contours.push(pts);
    }
  }
  return contours;
}

/* ============================================================
   Thin line art: collapse opposite outlines into one centreline
   ============================================================ */

/**
 * Trace the outlines of a thin mask, then for every outline point march
 * inward along its normal and keep the midpoint of the crossing. Each line
 * becomes a single stroke that is drawn once.
 */
function traceCenterlines(mask, width, height, maxThickness) {
  const contours = traceOutlines(mask, width, height);
  if (!contours.length) return [];

  const isForeground = (x, y) =>
    x >= 0 && y >= 0 && x < width && y < height && mask[Math.round(y) * width + Math.round(x)] === 1;

  const maxMarch = Math.min(THIN_THICKNESS, Math.ceil(maxThickness)) + 4;
  const paths = [];

  for (const contour of contours) {
    const n = contour.length;
    let run = [];

    const flush = () => {
      if (run.length > 1) {
        // Split whenever the stroke comes back near an earlier part of
        // itself: the return leg of an open stroke stops there, and a
        // crossing line continues as a new stroke.
        const cell = 4;
        const grid = new Map();
        const key = (cx, cy) => `${cx},${cy}`;
        let current = [];

        for (let i = 0; i < run.length; i++) {
          const p = run[i];
          const cx = (p.x / cell) | 0;
          const cy = (p.y / cell) | 0;
          let near = false;
          for (let oy = -1; oy <= 1 && !near; oy++) {
            for (let ox = -1; ox <= 1 && !near; ox++) {
              const bucket = grid.get(key(cx + ox, cy + oy));
              if (!bucket) continue;
              for (const q of bucket) {
                if (i - q.i > 12 && Math.hypot(q.x - p.x, q.y - p.y) < 4) {
                  near = true;
                  break;
                }
              }
            }
          }
          if (near) {
            if (current.length > 2) paths.push(current);
            current = [];
            continue;
          }
          current.push({ x: p.x, y: p.y });
          const k = key(cx, cy);
          let bucket = grid.get(k);
          if (!bucket) {
            bucket = [];
            grid.set(k, bucket);
          }
          bucket.push({ x: p.x, y: p.y, i });
        }
        if (current.length > 2) paths.push(current);
      }
      run = [];
    };

    for (let i = 0; i < n; i++) {
      const p = contour[i];
      const prev = contour[(((i - 4) % n) + n) % n];
      const next = contour[(i + 4) % n];

      let tx = next.x - prev.x;
      let ty = next.y - prev.y;
      const tl = Math.hypot(tx, ty) || 1;
      tx /= tl;
      ty /= tl;

      let nx = -ty;
      let ny = tx;
      if (!isForeground(p.x + nx * 1.5, p.y + ny * 1.5)) {
        nx = -nx;
        ny = -ny;
      }

      const march = (dirX, dirY) => {
        let dist = 1;
        while (dist <= maxMarch && isForeground(p.x + dirX * dist, p.y + dirY * dist)) dist += 0.5;
        return dist > maxMarch ? -1 : dist;
      };

      let t = march(nx, ny);
      let mx = nx;
      let my = ny;
      if (t < 0) {
        // Sharp inner corners: the exact normal can stay inside the wall.
        // Try slightly rotated directions and take the first that exits.
        for (const angle of [15, -15, 30, -30, 45, -45, 60, -60]) {
          const rad = (angle * Math.PI) / 180;
          const rx = nx * Math.cos(rad) - ny * Math.sin(rad);
          const ry = nx * Math.sin(rad) + ny * Math.cos(rad);
          const found = march(rx, ry);
          if (found > 0) {
            t = found;
            mx = rx;
            my = ry;
            break;
          }
        }
      }

      if (t < 0) {
        flush();
        continue;
      }

      run.push({ x: p.x + (mx * t) / 2, y: p.y + (my * t) / 2 });
    }
    flush();
  }
  return paths;
}

/* ============================================================
   Simplification and ordering
   ============================================================ */

/** Ramer-Douglas-Peucker polyline simplification. */
export function simplifyRDP(points, epsilon = 1) {
  const n = points.length;
  if (n < 3) return points.slice();
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  const eps2 = epsilon * epsilon;

  while (stack.length) {
    const [start, end] = stack.pop();
    if (end - start < 2) continue;
    const a = points[start];
    const b = points[end];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy || 1;
    let maxD = -1;
    let index = -1;
    for (let i = start + 1; i < end; i++) {
      const p = points[i];
      const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
      const px = a.x + t * dx;
      const py = a.y + t * dy;
      const ex = p.x - px;
      const ey = p.y - py;
      const d2 = ex * ex + ey * ey;
      if (d2 > maxD) {
        maxD = d2;
        index = i;
      }
    }
    if (maxD > eps2 && index > 0) {
      keep[index] = 1;
      stack.push([start, index], [index, end]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Chaikin corner cutting. Produces a smoother polyline. */
export function chaikin(points, iterations = 1, closed = true) {
  let pts = points;
  for (let it = 0; it < iterations; it++) {
    if (pts.length < 3) break;
    const out = [];
    const n = pts.length;
    if (!closed) out.push(pts[0]);
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      out.push({ x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y });
      out.push({ x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y });
    }
    if (!closed) out.push(pts[n - 1]);
    pts = out;
  }
  return pts;
}

export function pathLength(points) {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    len += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return len;
}

/** Greedy nearest-endpoint ordering so the pen makes short jumps. */
export function orderPaths(paths) {
  if (paths.length < 2) return paths.slice();
  const remaining = paths.slice();
  let best = 0;
  for (let i = 1; i < remaining.length; i++) {
    if (pathLength(remaining[i]) > pathLength(remaining[best])) best = i;
  }
  const ordered = [remaining.splice(best, 1)[0]];
  const d2 = (a, b) => {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    return dx * dx + dy * dy;
  };
  while (remaining.length) {
    const end = ordered[ordered.length - 1][ordered[ordered.length - 1].length - 1];
    let bestIndex = 0;
    let bestDist = Infinity;
    let reverse = false;
    for (let i = 0; i < remaining.length; i++) {
      const p = remaining[i];
      const startDist = d2(end, p[0]);
      if (startDist < bestDist) {
        bestDist = startDist;
        bestIndex = i;
        reverse = false;
      }
      const endDist = d2(end, p[p.length - 1]);
      if (endDist < bestDist) {
        bestDist = endDist;
        bestIndex = i;
        reverse = true;
      }
    }
    let next = remaining.splice(bestIndex, 1)[0];
    if (reverse) next = next.slice().reverse();
    ordered.push(next);
  }
  return ordered;
}

/**
 * Order strokes like a kolam is drawn: from the centre outwards.
 * Paths are grouped into radial layers (3 or 5), and inside a layer they are
 * walked around the design in 8 angular parts, starting from the top.
 */
export function orderPathsRadial(paths, layerCount = 3) {
  if (paths.length < 2) return paths.slice();

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const path of paths) {
    for (const p of path) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  const items = paths.map(path => {
    let radiusSum = 0;
    let xSum = 0;
    let ySum = 0;
    for (const p of path) {
      radiusSum += Math.hypot(p.x - cx, p.y - cy);
      xSum += p.x;
      ySum += p.y;
    }
    const n = Math.max(1, path.length);
    const radius = radiusSum / n;
    const angle = Math.atan2(ySum / n - cy, xSum / n - cx) + Math.PI / 2; // 0 = top
    const normalized = ((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    const sector = Math.min(7, Math.floor(normalized / (Math.PI / 4)));
    return { path, radius, sector };
  });

  const maxRadius = Math.max(...items.map(item => item.radius), 1);
  for (const item of items) {
    item.layer = Math.min(layerCount - 1, Math.floor((item.radius / maxRadius) * layerCount));
  }

  items.sort((a, b) => a.layer - b.layer || a.sector - b.sector || a.radius - b.radius);
  return items.map(item => item.path);
}

/**
 * Drop paths that mostly retrace ground already covered by a kept path.
 * Cell matching is tolerant by one cell so near-identical copies
 * (both sides of the same line) collapse into one.
 */
function dedupePaths(paths, cell = 3, threshold = 0.8) {
  const covered = new Set();
  const kept = [];
  const key = (cx, cy) => `${cx},${cy}`;

  for (const path of paths) {
    const cells = path.map(p => [(p.x / cell) | 0, (p.y / cell) | 0]);
    if (!cells.length) continue;

    let overlap = 0;
    for (const [cx, cy] of cells) {
      let hit = false;
      for (let oy = -1; oy <= 1 && !hit; oy++) {
        for (let ox = -1; ox <= 1 && !hit; ox++) {
          if (covered.has(key(cx + ox, cy + oy))) hit = true;
        }
      }
      if (hit) overlap++;
    }

    if (overlap / cells.length < threshold) {
      kept.push(path);
      for (const [cx, cy] of cells) covered.add(key(cx, cy));
    }
  }
  return kept;
}

/* ============================================================
   Main entry
   ============================================================ */

/**
 * Trace a binary mask into a list of simplified, ordered polylines.
 * Thin line art becomes one centreline stroke per line (no redrawing),
 * thick shapes keep their boundary outlines.
 */
export function tracePaths(binary, width, height, options = {}) {
  const minLength = options.minLength ?? 10;
  const epsilon = options.epsilon ?? 1.2;
  const smoothing = options.smoothing ?? 1;

  const { labels, stats } = analyzeComponents(binary, width, height);

  // A component is drawn as a centreline only when it is a long thin stroke;
  // compact shapes keep their outline.
  const isThin = stats.map(s => {
    const thickness = (2 * s.area) / s.perimeter;
    return thickness <= THIN_THICKNESS && s.maxDim >= 3 * thickness;
  });
  const thinMask = new Uint8Array(width * height);
  const thickMask = new Uint8Array(width * height);
  let hasThin = false;
  let hasThick = false;
  let maxThinThickness = 0;

  for (let p = 0; p < binary.length; p++) {
    if (binary[p] !== 1) continue;
    if (isThin[labels[p]]) {
      thinMask[p] = 1;
      hasThin = true;
      maxThinThickness = Math.max(maxThinThickness, (2 * stats[labels[p]].area) / stats[labels[p]].perimeter);
    } else {
      thickMask[p] = 1;
      hasThick = true;
    }
  }

  let contours = [];
  if (hasThin) {
    contours.push(...traceCenterlines(thinMask, width, height, maxThinThickness));
  }
  if (hasThick) {
    contours.push(...traceOutlines(thickMask, width, height));
  }

  // Dedupe while the paths are still dense (one point per pixel step).
  contours = dedupePaths(contours);

  let paths = contours.map(pts => {
    let simplified = simplifyRDP(pts, epsilon);
    const closed = pts.length > 2 &&
      Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) < 3;
    if (smoothing > 0) simplified = chaikin(simplified, smoothing, closed);
    return simplified;
  });

  paths = paths.filter(p => pathLength(p) >= minLength);
  // Draw like a kolam: inner core first, then outwards, in 8 parts per layer.
  const layerCount = paths.length >= 8 ? 5 : 3;
  return orderPathsRadial(paths, layerCount);
}
