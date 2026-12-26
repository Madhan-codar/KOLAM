/* Kolam Studio - one-go trail through traced kolam segments */

import { pathLength } from './trace.js';

/**
 * Build a single continuous trail through a set of centreline segments.
 *
 * Segment endpoints that meet at a junction are clustered into supernodes,
 * short spurs are pruned, leftover odd junctions are paired by duplicating
 * the shortest connecting segment (kept minimal), and an Eulerian trail is
 * walked with a preference for finishing the current screen quadrant and
 * going straight through crossings. Returns a polyline or null.
 */
export function trailFromStrokes(strokes, spacing = 24, region = null) {
  if (!strokes || !strokes.length) return null;

  const tol = Math.max(4, spacing * 0.7);
  const cell = tol;
  const grid = new Map();
  const supernodes = [];

  const nodeFor = p => {
    const gx = Math.floor(p.x / cell);
    const gy = Math.floor(p.y / cell);
    let best = -1;
    let bestDist = tol * tol;
    for (let oy = gy - 1; oy <= gy + 1; oy++) {
      for (let ox = gx - 1; ox <= gx + 1; ox++) {
        const bucket = grid.get(ox + ',' + oy) || [];
        for (const id of bucket) {
          const node = supernodes[id];
          const d = (node.x - p.x) ** 2 + (node.y - p.y) ** 2;
          if (d <= bestDist) {
            bestDist = d;
            best = id;
          }
        }
      }
    }
    if (best >= 0) return best;
    const id = supernodes.length;
    supernodes.push({ x: p.x, y: p.y });
    const key = gx + ',' + gy;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(id);
    return id;
  };

  let edges = [];
  for (const stroke of strokes) {
    if (stroke.length < 2) continue;
    const length = pathLength(stroke);
    if (length <= 0) continue;
    edges.push({ from: nodeFor(stroke[0]), to: nodeFor(stroke[stroke.length - 1]), points: stroke, length });
  }
  if (!edges.length) return null;

  // Prune short spurs attached to junctions (dot blobs, bumps). Single pass
  // on the original degrees only: iterating would eat whole branches whose
  // segments happen to be short between neighbouring junctions.
  {
    const counts = new Array(supernodes.length).fill(0);
    for (const edge of edges) {
      if (edge.from === edge.to) counts[edge.from] += 2;
      else {
        counts[edge.from]++;
        counts[edge.to]++;
      }
    }
    edges = edges.filter(edge => {
      const fromDegree = counts[edge.from];
      const toDegree = counts[edge.to];
      const isSpur = (fromDegree === 1 || toDegree === 1) &&
        Math.max(fromDegree, toDegree) > 2 &&
        edge.length < spacing * 0.5;
      return !isSpur;
    });
  }
  if (!edges.length) return null;

  // Keep the largest connected component by total length.
  const parent = supernodes.map((_, i) => i);
  const find = v => {
    while (parent[v] !== v) {
      parent[v] = parent[parent[v]];
      v = parent[v];
    }
    return v;
  };
  for (const edge of edges) parent[find(edge.from)] = find(edge.to);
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
  const workEdges = edges.filter(edge => find(edge.from) === mainRoot).map(edge => ({ ...edge }));
  if (!workEdges.length) return null;

  const nodeDegrees = () => {
    const counts = new Array(supernodes.length).fill(0);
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
      if (current < 0 || current === goal) break;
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

  // Pair leftover odd junctions by duplicating the shortest connecting
  // segment, keeping the two topmost odds as the trail ends.
  {
    const counts = nodeDegrees();
    const odds = [];
    for (let i = 0; i < supernodes.length; i++) if (counts[i] % 2 === 1) odds.push(i);
    odds.sort((a, b) => supernodes[a].y - supernodes[b].y || supernodes[a].x - supernodes[b].x);
    let toPair = odds.slice(2);
    while (toPair.length >= 2) {
      const a = toPair.shift();
      let bestIndex = 0;
      let bestDist = Infinity;
      toPair.forEach((b, index) => {
        const d = (supernodes[a].x - supernodes[b].x) ** 2 + (supernodes[a].y - supernodes[b].y) ** 2;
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
  for (let i = 0; i < supernodes.length; i++) if (finalCounts[i] % 2 === 1) finalOdds.push(i);
  const startCandidates = (finalOdds.length ? finalOdds : [...new Set(workEdges.flatMap(e => [e.from, e.to]))])
    .sort((a, b) => supernodes[a].y - supernodes[b].y || supernodes[a].x - supernodes[b].x);
  const startNode = startCandidates[0];

  // Quadrant bias: + centre lines through the design centre.
  const area = region || {
    minX: Math.min(...supernodes.map(n => n.x)),
    maxX: Math.max(...supernodes.map(n => n.x)),
    minY: Math.min(...supernodes.map(n => n.y)),
    maxY: Math.max(...supernodes.map(n => n.y))
  };
  const centerX = (area.minX + area.maxX) / 2;
  const centerY = (area.minY + area.maxY) / 2;
  const quadrantOf = (x, y) => (y < centerY ? (x < centerX ? 0 : 1) : (x < centerX ? 3 : 2));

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
    const currentQuadrant = quadrantOf(supernodes[v].x, supernodes[v].y);

    let bestIndex = -1;
    let best = null;
    for (let i = 0; i < list.length; i++) {
      const candidate = list[i];
      if (usedEdge[candidate.edgeIndex]) continue;
      const edge = workEdges[candidate.edgeIndex];
      const mid = edgeMidpoint(edge);
      const edgeQuadrant = quadrantOf(mid.x, mid.y);
      const dirOut = directionAt(edge, v);
      const straight = dirIn ? dirIn.x * dirOut.x + dirIn.y * dirOut.y : 0;
      const stayPenalty = edgeQuadrant === currentQuadrant ? 0 : 1;
      const clockwise = (edgeQuadrant - currentQuadrant + 4) % 4;
      const score = { stayPenalty, straight, clockwise };
      if (
        !best ||
        score.stayPenalty < best.stayPenalty ||
        (score.stayPenalty === best.stayPenalty && score.straight > best.straight) ||
        (score.stayPenalty === best.stayPenalty && score.straight === best.straight && score.clockwise < best.clockwise)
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
    const key = edge.from < edge.to ? edge.from + ',' + edge.to : edge.to + ',' + edge.from;
    if (!pairQueues.has(key)) pairQueues.set(key, []);
    pairQueues.get(key).push(edgeIndex);
  });

  const points = [];
  for (let i = 0; i < trailNodes.length - 1; i++) {
    const a = trailNodes[i];
    const b = trailNodes[i + 1];
    const key = a < b ? a + ',' + b : b + ',' + a;
    const queue = pairQueues.get(key);
    if (!queue || !queue.length) return null;
    const edge = workEdges[queue.shift()];
    const oriented = edge.from === a ? edge.points : edge.points.slice().reverse();
    for (let j = points.length ? 1 : 0; j < oriented.length; j++) points.push(oriented[j]);
  }

  const cleaned = points.filter((p, i) => i === 0 || p.x !== points[i - 1].x || p.y !== points[i - 1].y);
  return cleaned.length > 2 ? cleaned : null;
}
