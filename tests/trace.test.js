import test from 'node:test';
import assert from 'node:assert/strict';

import { binarize, tracePaths, simplifyRDP, chaikin, pathLength, orderPaths, orderPathsRadial } from '../js/trace.js';
import { translate } from '../js/i18n.js';

function makeImageData(pixels, width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  pixels.forEach((rgba, index) => data.set(rgba, index * 4));
  return { data, width, height };
}

test('binarize distinguishes light and dark pixels', () => {
  const image = makeImageData(
    [
      [255, 255, 255, 255],
      [0, 0, 0, 255],
      [200, 200, 200, 255],
      [20, 20, 20, 255]
    ],
    2,
    2
  );

  const normal = binarize(image, 128, false);
  assert.deepEqual(Array.from(normal.binary), [1, 0, 1, 0]);

  const inverted = binarize(image, 128, true);
  assert.deepEqual(Array.from(inverted.binary), [0, 1, 0, 1]);
});

test('binarize treats transparent pixels as white', () => {
  const image = makeImageData([[0, 0, 0, 0]], 1, 1);
  assert.deepEqual(Array.from(binarize(image, 128, true).binary), [0]);
  assert.deepEqual(Array.from(binarize(image, 128, false).binary), [1]);
});

test('tracePaths finds the outline of a filled square', () => {
  const width = 24;
  const height = 24;
  const binary = new Uint8Array(width * height);
  for (let y = 6; y < 18; y++) {
    for (let x = 6; x < 18; x++) binary[y * width + x] = 1;
  }

  const paths = tracePaths(binary, width, height, { minLength: 8, epsilon: 0.5, smoothing: 0 });
  assert.equal(paths.length, 1);
  assert.ok(pathLength(paths[0]) > 30);
});

test('tracePaths collapses a thin ring into one centreline stroke', () => {
  const width = 28;
  const height = 28;
  const binary = new Uint8Array(width * height);
  for (let y = 4; y < 24; y++) {
    for (let x = 4; x < 24; x++) binary[y * width + x] = 1;
  }
  for (let y = 10; y < 18; y++) {
    for (let x = 10; x < 18; x++) binary[y * width + x] = 0;
  }

  const paths = tracePaths(binary, width, height, { minLength: 6, epsilon: 0.5, smoothing: 0 });
  assert.equal(paths.length, 1);
});

test('tracePaths keeps both outlines of a thick ring', () => {
  const width = 64;
  const height = 64;
  const binary = new Uint8Array(width * height);
  for (let y = 2; y < 62; y++) {
    for (let x = 2; x < 62; x++) binary[y * width + x] = 1;
  }
  for (let y = 27; y < 37; y++) {
    for (let x = 27; x < 37; x++) binary[y * width + x] = 0;
  }

  const paths = tracePaths(binary, width, height, { minLength: 6, epsilon: 0.5, smoothing: 0 });
  assert.equal(paths.length, 2);
});

test('tracePaths draws a line once instead of retracing it', () => {
  const width = 120;
  const height = 120;
  const binary = new Uint8Array(width * height);
  const stamp = (cx, cy, r) => {
    for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(height, cy + r + 1); y++) {
      for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(width, cx + r + 1); x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) binary[y * width + x] = 1;
      }
    }
  };
  for (let t = 0; t < Math.PI * 2; t += 0.01) stamp(60 + Math.cos(t) * 40, 60 + Math.sin(t) * 40, 2.5);

  const paths = tracePaths(binary, width, height, { minLength: 8, epsilon: 1.2, smoothing: 1 });
  assert.equal(paths.length, 1);
  const drawn = paths.reduce((sum, p) => sum + pathLength(p), 0);
  const ideal = 2 * Math.PI * 40;
  assert.ok(drawn > ideal * 0.9 && drawn < ideal * 1.15, `drawn ${drawn} vs ideal ${ideal}`);
});

test('simplifyRDP removes collinear points', () => {
  const points = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 2, y: 0 },
    { x: 3, y: 0 },
    { x: 4, y: 0 }
  ];
  const simplified = simplifyRDP(points, 0.5);
  assert.equal(simplified.length, 2);
  assert.deepEqual(simplified[0], { x: 0, y: 0 });
  assert.deepEqual(simplified[1], { x: 4, y: 0 });
});

test('chaikin smooths a square into more points', () => {
  const square = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
    { x: 0, y: 10 }
  ];
  const smoothed = chaikin(square, 2, true);
  assert.ok(smoothed.length > square.length);
  assert.ok(smoothed.every(p => p.x >= 0 && p.x <= 10 && p.y >= 0 && p.y <= 10));
});

test('orderPaths keeps every path and starts with the longest', () => {
  const paths = [
    [{ x: 0, y: 0 }, { x: 1, y: 0 }],
    [{ x: 100, y: 0 }, { x: 150, y: 0 }],
    [{ x: 300, y: 300 }, { x: 300, y: 320 }]
  ];
  const ordered = orderPaths(paths);
  assert.equal(ordered.length, 3);
  assert.equal(pathLength(ordered[0]), 50);
});

test('orderPathsRadial draws from the centre outwards', () => {
  const at = (x, y) => [{ x, y }];
  // symmetric around (0,0) so the design centre is (0,0)
  const paths = [
    at(0, -200), at(0, 200), at(200, 0), at(-200, 0), // outer
    at(0, -100), at(0, 100), at(100, 0), at(-100, 0), // middle
    at(0, -10), at(0, 10), at(10, 0), at(-10, 0)      // inner
  ];
  const ordered = orderPathsRadial(paths, 3);
  const radii = ordered.map(p => Math.hypot(p[0].x, p[0].y));
  const inner = radii.slice(0, 4);
  const middle = radii.slice(4, 8);
  const outer = radii.slice(8);
  assert.ok(inner.every(r => r === 10));
  assert.ok(middle.every(r => r === 100));
  assert.ok(outer.every(r => r === 200));
});

test('orderPathsRadial walks 8 sectors clockwise from the top inside a layer', () => {
  const r = 100;
  // points at the centre of each 45° sector, starting at the top
  const points = [];
  for (let k = 0; k < 8; k++) {
    const angle = ((22.5 + k * 45) * Math.PI) / 180;
    points.push([r * Math.sin(angle), -r * Math.cos(angle)]);
  }
  const paths = points.map(([x, y]) => [{ x, y }]);
  const ordered = orderPathsRadial(paths, 3);
  ordered.forEach((p, i) => {
    assert.ok(Math.abs(p[0].x - points[i][0]) < 0.001);
    assert.ok(Math.abs(p[0].y - points[i][1]) < 0.001);
  });
});

test('orderPathsRadial respects the layer count', () => {
  const paths = [];
  for (let i = 1; i <= 10; i++) paths.push([{ x: i * 10, y: 0 }, { x: -i * 10, y: 0 }]);
  const ordered3 = orderPathsRadial(paths, 3);
  const ordered5 = orderPathsRadial(paths, 5);
  assert.equal(ordered3.length, 10);
  assert.equal(ordered5.length, 10);
  // both start with the innermost paths
  assert.ok(Math.abs(ordered3[0][0].x) <= 10);
  assert.ok(Math.abs(ordered5[0][0].x) <= 10);
});

test('translate falls back to English and interpolates values', () => {
  assert.equal(translate('en', 'statusPathsReady', { n: 5 }), '5 paths ready');
  assert.equal(translate('ta', 'statusPathsReady', { n: 5 }), '5 கோடுகள் தயார்');
  assert.equal(translate('xx', 'statusStopped'), 'Stopped');
  assert.equal(translate('en', 'missingKey'), 'missingKey');
});
