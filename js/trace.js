/* Kolam Studio - image binarisation and contour tracing */

const DX = [0, 1, 1, 1, 0, -1, -1, -1]; // N, NE, E, SE, S, SW, W, NW (clockwise)
const DY = [-1, -1, 0, 1, 1, 1, 0, -1];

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

/**
 * Moore-neighbour boundary trace of the connected region containing (sx, sy).
 * Boundary pixels are marked in `visited` (when provided).
 *
 * Termination: the walk is deterministic given (pixel, backtrack direction),
 * so a repeated state means the contour has closed. This also handles
 * diagonal self-touching corners where the walk would otherwise loop forever.
 */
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

    // The backtrack is the last background pixel examined clockwise
    // before the next boundary pixel was found.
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

/** Chaikin corner cutting. Produces a smoother closed polyline. */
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
    const end = ordered[ordered.length - 1].at(-1);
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
 * Drop paths that mostly retrace ground already covered by a kept path.
 * Diagonal self-touching contours can be discovered from several start
 * pixels; this keeps just one copy of each visual line.
 */
function dedupePaths(paths, cell = 2, threshold = 0.85) {
  const covered = new Set();
  const kept = [];
  for (const path of paths) {
    const cells = new Set();
    for (const p of path) {
      cells.add(((p.y / cell) | 0) * 100000 + ((p.x / cell) | 0));
    }
    if (!cells.size) continue;
    let overlap = 0;
    for (const c of cells) if (covered.has(c)) overlap++;
    if (overlap / cells.size < threshold) {
      kept.push(path);
      for (const c of cells) covered.add(c);
    }
  }
  return kept;
}

/**
 * Trace a binary mask into a list of simplified, ordered polylines.
 * Every boundary is traced, so enclosed holes appear as inner contours.
 */
export function tracePaths(binary, width, height, options = {}) {
  const minLength = options.minLength ?? 10;
  const epsilon = options.epsilon ?? 1.2;
  const smoothing = options.smoothing ?? 1;

  const visited = new Uint8Array(width * height);
  const contours = [];

  const hasBackgroundNeighbour = (x, y) => {
    for (let d = 0; d < 8; d++) {
      const nx = x + DX[d];
      const ny = y + DY[d];
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) return true;
      if (binary[ny * width + nx] === 0) return true;
    }
    return false;
  };

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const p = y * width + x;
      if (binary[p] !== 1 || visited[p] || !hasBackgroundNeighbour(x, y)) continue;
      const pts = traceBoundary(binary, width, height, x, y, visited);
      if (pts && pts.length > minLength) contours.push(pts);
    }
  }

  let paths = contours.map(pts => {
    let simplified = simplifyRDP(pts, epsilon);
    if (smoothing > 0) simplified = chaikin(simplified, smoothing, true);
    return simplified;
  });

  paths = paths.filter(p => pathLength(p) >= minLength);
  return orderPaths(dedupePaths(paths));
}
