import test from 'node:test';
import assert from 'node:assert/strict';

import { detectDots, traceKolamLine, extractDotKolam } from '../js/dots.js';

function makePulliImage() {
  const width = 300;
  const height = 300;
  const data = new Uint8ClampedArray(width * height * 4);

  const setPixel = (x, y, r, g, b) => {
    const i = (y * width + x) * 4;
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) setPixel(x, y, 50, 30, 20);
  }

  // 4x4 dot grid
  const dots = [];
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const cx = 60 + col * 60;
      const cy = 60 + row * 60;
      dots.push({ x: cx, y: cy });
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          if (dx * dx + dy * dy <= 9) setPixel(cx + dx, cy + dy, 255, 255, 255);
        }
      }
    }
  }

  // white line between the dot columns
  for (let y = 40; y < 260; y++) {
    for (let col = 0; col < 4; col++) {
      const cx = 45 + col * 60 + Math.round(Math.sin(y / 20) * 6);
      for (let dx = -1; dx <= 1; dx++) setPixel(cx + dx, y, 255, 255, 255);
    }
  }

  return { data, width, height };
}

test('detectDots finds a regular pulli grid', () => {
  const detected = detectDots(makePulliImage());
  assert.ok(detected);
  assert.equal(detected.dots.length, 16);
  assert.ok(detected.spacing > 40 && detected.spacing < 80);
});

test('extractDotKolam returns dots and traced line strokes', () => {
  const result = extractDotKolam(makePulliImage());
  assert.ok(result);
  assert.equal(result.dots.length, 16);
  assert.ok(Array.isArray(result.strokes) && result.strokes.length >= 1);
  const totalPoints = result.strokes.reduce((sum, stroke) => sum + stroke.length, 0);
  assert.ok(totalPoints > 50);
  const strokes = traceKolamLine(makePulliImage(), result.dots, result.spacing);
  assert.ok(strokes.length >= 1);
  assert.ok(strokes.reduce((sum, stroke) => sum + stroke.length, 0) > 50);
});
