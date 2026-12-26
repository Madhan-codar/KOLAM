/* Kolam Studio - one-go trail through a skeletonized kolam line */

import { simplifyRDP, pathLength } from './trace.js';

const DX = [0, 1, 1, 1, 0, -1, -1, -1];
const DY = [-1, -1, 0, 1, 1, 1, 0, -1];

function zhangSuenThin(mask, width, height) {
  const at = (x, y) => mask[y * width + x];
  let changed = true;
  while (changed) {
    changed = false;
    for (let step = 0; step < 2; step++) {
      const remove = [];
      for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
          if (!at(x, y)) continue;
          const p2 = at(x, y - 1);
          const p3 = at(x + 1, y - 1);
          const p4 = at(x + 1, y);
          const p5 = at(x + 1, y + 1);
          const p6 = at(x, y + 1);
          const p7 = at(x - 1, y + 1);
          const p8 = at(x - 1, y);
          const p9 = at(x - 1, y - 1);

          const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
          if (b < 2 || b > 6) continue;
          const a = (!p2 && p3) + (!p3 && p4) + (!p4 && p5) + (!p5 && p6) +
            (!p6 && p7) + (!p7 && p8) + (!p8 && p9) + (!p9 && p2);
          if (a !== 1) continue;

          if (step === 0) {
            if (p2 && p4 && p6) continue;
            if (p4 && p6 && p8) continue;
          } else {
            if (p2 && p4 && p8) continue;
            if (p2 && p6 && p8) continue;
          }
          remove.push(y * width + x);
        }
      }
      for (const p of remove) mask[p] = 0;
      if (remove.length) changed = true;
    }
  }
}

function cleanSkeleton(mask, width, height) {
  const degreeOf = p => {
    const x = p % width;
    const y = (p - x) / width;
    let degree = 0;
    for (let d = 0; d < 8; d++) {
      const nx = x + DX[d];
      const ny = y + DY[d];
      if (nx >= 0 && ny >= 0 && nx < width && ny < height && mask[ny * width + nx]) degree++;
    }
    return degree;
  };

  let changed = true;
  while (changed) {
    changed = false;
    for (let y = 0; y < height - 1; y++) {
      for (let x = 0; x < width - 1; x++) {
        const p = y * width + x;
        const block = [p, p + 1, p + width, p + width + 1];
        if (block.some(i => !mask[i])) continue;
        let remove = -1;
        let removeDegree = -1;
        for (const i of block) {
          const degree = degreeOf(i);
          if (degree > removeDegree) {
            removeDegree = degree;
            remove = i;
          }
        }
        mask[remove] = 0;
        changed = true;
      }
    }
  }
}

/**
 * Build one continuous trail through the dominant skeleton component of a
 * binary line mask. Returns a polyline (points in image coordinates) or null.
 */
export function skeletonTrail(maskInput, width, height, spacing = 24, region = null) {
  const mask = Uint8Array.from(maskInput);
  if (!mask.some(v => v)) return null;

  zhangSuenThin(mask, width, height);
  cleanSkeleton(mask, width, height);

  // Bridge small gaps between skeleton components inside the design region.
  // Threshold breaks can split the kolam line into a few large components;
  // connecting the nearest points restores one walkable network while frame
  // and logo components (mostly outside the region) stay excluded.
  if (region) {
    const labels = new Int32Array(width * height).fill(-1);
    const components = [];
    for (let p = 0; p < width * height; p++) {
      if (!mask[p] || labels[p] >= 0) continue;
      const id = components.length;
      const stack = [p];
      labels[p] = id;
      const pixels = [];
      while (stack.length) {
        const current = stack.pop();
        pixels.push(current);
        const cx = current % width;
        const cy = Math.floor(current / width);
        for (let d = 0; d < 8; d++) {
          const nx = cx + DX[d];
          const ny = cy + DY[d];
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const np = ny * width + nx;
          if (mask[np] && labels[np] < 0) {
            labels[np] = id;
            stack.push(np);
          }
        }
      }
      components.push(pixels);
    }

    const usable = components
      .filter(pixels => {
        if (pixels.length < Math.max(12, spacing * 0.8)) return false;
        let inside = 0;
        for (const p of pixels) {
          const x = p % width;
          const y = Math.floor(p / width);
          if (x >= region.minX && x <= region.maxX && y >= region.minY && y <= region.maxY) inside++;
        }
        return inside / pixels.length >= 0.55;
      })
      .sort((a, b) => b.length - a.length);

    if (usable.length > 1) {
      const inMain = new Uint8Array(width * height);
      const cell = Math.max(6, spacing / 2);
      const grid = new Map();
      const keyOf = (x, y) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
      const addToGrid = p => {
        const x = p % width;
        const y = Math.floor(p / width);
        const k = keyOf(x, y);
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(p);
      };
      for (const p of usable[0]) {
        inMain[p] = 1;
        addToGrid(p);
      }

      const maxBridge = spacing * 1.6;
      for (let c = 1; c < usable.length; c++) {
        let best = null;
        let bestDist = maxBridge * maxBridge;
        for (const p of usable[c]) {
          const x = p % width;
          const y = Math.floor(p / width);
          const gx = Math.floor(x / cell);
          const gy = Math.floor(y / cell);
          const range = Math.ceil(maxBridge / cell);
          for (let oy = gy - range; oy <= gy + range; oy++) {
            for (let ox = gx - range; ox <= gx + range; ox++) {
              const bucket = grid.get(`${ox},${oy}`) || [];
              for (const q of bucket) {
                const dx = q % width - x;
                const dy = Math.floor(q / width) - y;
                const dist = dx * dx + dy * dy;
                if (dist < bestDist) {
                  bestDist = dist;
                  best = { from: q, to: p };
                }
              }
            }
          }
        }
        if (!best) continue;

        // Draw the bridge segment into the skeleton.
        const ax = best.from % width;
        const ay = Math.floor(best.from / width);
        const bx = best.to % width;
        const by = Math.floor(best.to / width);
        const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * 2));
        for (let s = 0; s <= steps; s++) {
          const x = Math.round(ax + ((bx - ax) * s) / steps);
          const y = Math.round(ay + ((by - ay) * s) / steps);
          if (x >= 0 && y >= 0 && x < width && y < height) mask[y * width + x] = 1;
        }

        for (const p of usable[c]) {
          if (!inMain[p]) {
            inMain[p] = 1;
            addToGrid(p);
          }
        }
      }
    }
  }

  const total = width * height;
  const pointOf = p => ({ x: p % width, y: Math.floor(p / width) });
  const neighboursOf = p => {
    const x = p % width;
    const y = Math.floor(p / width);
    const out = [];
    for (let d = 0; d < 8; d++) {
      const nx = x + DX[d];
      const ny = y + DY[d];
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const np = ny * width + nx;
      if (mask[np]) out.push(np);
    }
    return out;
  };

  const degree = new Uint8Array(total);
  for (let p = 0; p < total; p++) if (mask[p]) degree[p] = neighboursOf(p).length;

  const nodeIdByPixel = new Int32Array(total).fill(-1);
  const nodes = [];
  const ensureNode = p => {
    if (nodeIdByPixel[p] < 0) {
      nodeIdByPixel[p] = nodes.length;
      nodes.push({ pixel: p, ...pointOf(p) });
    }
    return nodeIdByPixel[p];
  };
  for (let p = 0; p < total; p++) {
    if (mask[p] && degree[p] !== 2) ensureNode(p);
  }

  const edges = [];
  const usedPair = new Set();
  const pairKey = (a, b) => (a < b ? a * total + b : b * total + a);

  // Edges incident to junction/endpoint nodes.
  for (const node of nodes.slice()) {
    const startPixel = node.pixel;
    for (const first of neighboursOf(startPixel)) {
      if (usedPair.has(pairKey(startPixel, first))) continue;
      const points = [pointOf(startPixel)];
      let prev = startPixel;
      let cur = first;
      usedPair.add(pairKey(prev, cur));
      while (degree[cur] === 2) {
        points.push(pointOf(cur));
        const next = neighboursOf(cur).find(n => n !== prev);
        if (next === undefined) break;
        usedPair.add(pairKey(cur, next));
        prev = cur;
        cur = next;
      }
      points.push(pointOf(cur));
      if (nodeIdByPixel[cur] < 0) ensureNode(cur);
      edges.push({
        from: nodeIdByPixel[startPixel],
        to: nodeIdByPixel[cur],
        points,
        length: pathLength(points)
      });
    }
  }

  // Pure cycles (components without any junction node).
  for (let p = 0; p < total; p++) {
    if (!mask[p] || degree[p] !== 2) continue;
    const first = neighboursOf(p).find(q => !usedPair.has(pairKey(p, q)));
    if (first === undefined) continue;
    const startId = ensureNode(p);
    const points = [pointOf(p)];
    let prev = p;
    let cur = first;
    usedPair.add(pairKey(prev, cur));
    while (cur !== p && degree[cur] === 2) {
      points.push(pointOf(cur));
      const next = neighboursOf(cur).find(n => n !== prev);
      if (next === undefined) break;
      usedPair.add(pairKey(cur, next));
      prev = cur;
      cur = next;
    }
    points.push(pointOf(p));
    edges.push({ from: startId, to: startId, points, length: pathLength(points) });
  }

  if (!edges.length || !nodes.length) return null;

  // Prune short spurs left by thick junctions and attached dot blobs.
  let changed = true;
  while (changed) {
    changed = false;
    const counts = new Array(nodes.length).fill(0);
    for (const edge of edges) {
      if (edge.from === edge.to) counts[edge.from] += 2;
      else {
        counts[edge.from]++;
        counts[edge.to]++;
      }
    }
    for (let i = edges.length - 1; i >= 0; i--) {
      const edge = edges[i];
      const fromDegree = counts[edge.from];
      const toDegree = counts[edge.to];
      const isSpur = (fromDegree === 1 || toDegree === 1) &&
        Math.max(fromDegree, toDegree) > 2 &&
        edge.length < spacing * 0.45;
      if (isSpur) {
        edges.splice(i, 1);
        changed = true;
      }
    }
  }
  if (!edges.length) return null;

  // Keep the dominant connected component (the kolam line itself).
  const parent = nodes.map((_, i) => i);
  const find = v => {
    while (parent[v] !== v) {
      parent[v] = parent[parent[v]];
      v = parent[v];
    }
    return v;
  };
  for (const edge of edges) {
    parent[find(edge.from)] = find(edge.to);
  }
  const componentLength = new Map();
  for (const edge of edges) {
    const root = find(edge.from);
    componentLength.set(root, (componentLength.get(root) || 0) + edge.length);
  }
  let mainRoot = -1;
  let mainLength = -1;
  for (const [root, length] of componentLength) {
    if (length > mainLength) {
      mainLength = length;
      mainRoot = root;
    }
  }
  const componentEdges = edges.filter(edge => find(edge.from) === mainRoot);
  if (!componentEdges.length || mainLength < 10) return null;

  // Work with copies so duplicate edges can be appended for odd pairing.
  const workEdges = componentEdges.map(edge => ({ ...edge }));

  const nodeDegrees = () => {
    const counts = new Array(nodes.length).fill(0);
    for (const edge of workEdges) {
      if (edge.from === edge.to) counts[edge.from] += 2;
      else {
        counts[edge.from]++;
        counts[edge.to]++;
      }
    }
    return counts;
  };

  const shortestPath = (start, goal) => {
    const adjacency = new Map();
    workEdges.forEach((edge, index) => {
      if (!adjacency.has(edge.from)) adjacency.set(edge.from, []);
      if (!adjacency.has(edge.to)) adjacency.set(edge.to, []);
      adjacency.get(edge.from).push({ to: edge.to, edgeIndex: index, length: edge.length });
      if (edge.from !== edge.to) {
        adjacency.get(edge.to).push({ to: edge.from, edgeIndex: index, length: edge.length });
      }
    });
    const dist = new Map([[start, 0]]);
    const prev = new Map();
    const visited = new Set();
    while (true) {
      let current = -1;
      let best = Infinity;
      for (const [node, d] of dist) {
        if (!visited.has(node) && d < best) {
          best = d;
          current = node;
        }
      }
      if (current < 0) break;
      if (current === goal) break;
      visited.add(current);
      for (const next of adjacency.get(current) || []) {
        const nd = best + next.length;
        if (nd < (dist.get(next.to) ?? Infinity)) {
          dist.set(next.to, nd);
          prev.set(next.to, { from: current, edgeIndex: next.edgeIndex });
        }
      }
    }
    if (!dist.has(goal)) return null;
    const pathEdges = [];
    let node = goal;
    while (node !== start) {
      const step = prev.get(node);
      if (!step) return null;
      pathEdges.push(step.edgeIndex);
      node = step.from;
    }
    return pathEdges.reverse();
  };

  // Pair up odd-degree vertices by duplicating the shortest connecting
  // path, leaving the two topmost odd vertices as the trail's start/end.
  // Greedy nearest pairing: one Dijkstra run per pair.
  {
    const counts = nodeDegrees();
    const odds = [];
    for (let i = 0; i < nodes.length; i++) if (counts[i] % 2 === 1) odds.push(i);
    odds.sort((a, b) => nodes[a].y - nodes[b].y || nodes[a].x - nodes[b].x);
    let toPair = odds.slice(2);
    while (toPair.length >= 2) {
      const a = toPair.shift();
      let bestIndex = 0;
      let bestDist = Infinity;
      toPair.forEach((b, index) => {
        const d = (nodes[a].x - nodes[b].x) ** 2 + (nodes[a].y - nodes[b].y) ** 2;
        if (d < bestDist) {
          bestDist = d;
          bestIndex = index;
        }
      });
      const b = toPair.splice(bestIndex, 1)[0];
      const path = shortestPath(a, b);
      if (path) {
        for (const index of path) workEdges.push({ ...workEdges[index] });
      }
    }
  }

  const finalCounts = nodeDegrees();
  const finalOdds = [];
  for (let i = 0; i < nodes.length; i++) if (finalCounts[i] % 2 === 1) finalOdds.push(i);
  const startCandidates = (finalOdds.length ? finalOdds : [...new Set(workEdges.flatMap(e => [e.from, e.to]))])
    .sort((a, b) => nodes[a].y - nodes[b].y || nodes[a].x - nodes[b].x);
  const startNode = startCandidates[0];

  // Hierholzer: build the Eulerian trail/circuit, biased so the pen
  // spreads cluster by cluster: finish the current cluster first, prefer
  // going straight through crossings, and only then move to the next
  // cluster (rings around the centre, clockwise from the top).
  const clusterArea = region || {
    minX: Math.min(...nodes.map(n => n.x)),
    maxX: Math.max(...nodes.map(n => n.x)),
    minY: Math.min(...nodes.map(n => n.y)),
    maxY: Math.max(...nodes.map(n => n.y))
  };
  const block = Math.max(8, spacing * 3);
  const clusterOf = (x, y) => ({
    col: Math.floor((x - clusterArea.minX) / block),
    row: Math.floor((y - clusterArea.minY) / block)
  });
  const centerCol = Math.floor(((clusterArea.minX + clusterArea.maxX) / 2 - clusterArea.minX) / block);
  const centerRow = Math.floor(((clusterArea.minY + clusterArea.maxY) / 2 - clusterArea.minY) / block);
  const clusterRank = new Map();
  {
    const keys = new Map();
    const addKey = (x, y) => {
      const { col, row } = clusterOf(x, y);
      keys.set(`${col},${row}`, { col, row });
    };
    for (const node of nodes) addKey(node.x, node.y);
    for (const edge of workEdges) {
      const mid = edge.points[Math.floor(edge.points.length / 2)];
      if (mid) addKey(mid.x, mid.y);
    }
    const sorted = [...keys.values()].sort((a, b) => {
      const ringA = Math.max(Math.abs(a.col - centerCol), Math.abs(a.row - centerRow));
      const ringB = Math.max(Math.abs(b.col - centerCol), Math.abs(b.row - centerRow));
      if (ringA !== ringB) return ringA - ringB;
      const angA = (Math.atan2(a.row - centerRow, a.col - centerCol) + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2);
      const angB = (Math.atan2(b.row - centerRow, b.col - centerCol) + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2);
      return angA - angB;
    });
    sorted.forEach((cell, index) => clusterRank.set(`${cell.col},${cell.row}`, index));
  }
  const rankAt = (x, y) => {
    const { col, row } = clusterOf(x, y);
    return clusterRank.get(`${col},${row}`) ?? 999;
  };

  const edgeMidpoint = edge => edge.points[Math.floor(edge.points.length / 2)] || edge.points[0];
  const directionAt = (edge, atNode) => {
    const pts = edge.points;
    if (pts.length < 2) return { x: 0, y: 0 };
    let vx;
    let vy;
    if (edge.from === atNode && edge.to !== atNode) {
      vx = pts[1].x - pts[0].x;
      vy = pts[1].y - pts[0].y;
    } else if (edge.to === atNode && edge.from !== atNode) {
      vx = pts[pts.length - 1].x - pts[pts.length - 2].x;
      vy = pts[pts.length - 1].y - pts[pts.length - 2].y;
    } else {
      vx = pts[1].x - pts[0].x;
      vy = pts[1].y - pts[0].y;
    }
    const len = Math.hypot(vx, vy) || 1;
    return { x: vx / len, y: vy / len };
  };

  const adjacency = new Map();
  workEdges.forEach((edge, edgeIndex) => {
    if (!adjacency.has(edge.from)) adjacency.set(edge.from, []);
    if (!adjacency.has(edge.to)) adjacency.set(edge.to, []);
    adjacency.get(edge.from).push({ edgeIndex, to: edge.to });
    if (edge.from !== edge.to) adjacency.get(edge.to).push({ edgeIndex, to: edge.from });
  });

  const usedEdge = new Uint8Array(workEdges.length);
  const stack = [startNode];
  const stackEdges = [null];
  const circuit = [];
  while (stack.length) {
    const v = stack[stack.length - 1];
    const list = adjacency.get(v) || [];
    const incomingEdgeId = stackEdges[stack.length - 1];
    const dirIn = incomingEdgeId === null || incomingEdgeId === undefined
      ? null
      : directionAt(workEdges[incomingEdgeId], v);
    const currentRank = rankAt(nodes[v].x, nodes[v].y);

    let bestIndex = -1;
    let best = null;
    for (let i = 0; i < list.length; i++) {
      const candidate = list[i];
      if (usedEdge[candidate.edgeIndex]) continue;
      const edge = workEdges[candidate.edgeIndex];
      const mid = edgeMidpoint(edge);
      const rank = rankAt(mid.x, mid.y);
      const dirOut = directionAt(edge, v);
      const straight = dirIn ? dirIn.x * dirOut.x + dirIn.y * dirOut.y : 0;
      const stayPenalty = rank === currentRank ? 0 : 1;
      const score = { stayPenalty, straight, rank };
      if (
        !best ||
        score.stayPenalty < best.stayPenalty ||
        (score.stayPenalty === best.stayPenalty && score.straight > best.straight) ||
        (score.stayPenalty === best.stayPenalty && score.straight === best.straight && score.rank < best.rank)
      ) {
        best = score;
        bestIndex = i;
      }
    }

    if (bestIndex < 0) {
      circuit.push(stack.pop());
      stackEdges.pop();
    } else {
      const [chosen] = list.splice(bestIndex, 1);
      usedEdge[chosen.edgeIndex] = 1;
      stack.push(chosen.to);
      stackEdges.push(chosen.edgeIndex);
    }
  }
  const trailNodes = circuit.reverse();
  if (trailNodes.length < 2) return null;

  const pairQueues = new Map();
  workEdges.forEach((edge, edgeIndex) => {
    const key = edge.from < edge.to ? `${edge.from},${edge.to}` : `${edge.to},${edge.from}`;
    if (!pairQueues.has(key)) pairQueues.set(key, []);
    pairQueues.get(key).push(edgeIndex);
  });

  const points = [];
  for (let i = 0; i < trailNodes.length - 1; i++) {
    const a = trailNodes[i];
    const b = trailNodes[i + 1];
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    const queue = pairQueues.get(key);
    if (!queue || !queue.length) return null;
    const edge = workEdges[queue.shift()];
    const oriented = edge.from === a ? edge.points : edge.points.slice().reverse();
    for (let j = points.length ? 1 : 0; j < oriented.length; j++) points.push(oriented[j]);
  }

  if (points.length < 3) return null;
  const simplified = simplifyRDP(points, Math.max(0.5, spacing * 0.025));
  return simplified.length > 2 ? simplified : points;
}
