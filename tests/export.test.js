import test from 'node:test';
import assert from 'node:assert/strict';

import { WebMMuxer, MP4Muxer } from '../js/export.js';

async function blobBytes(blob) {
  return new Uint8Array(await blob.arrayBuffer());
}

function readU32(bytes, offset) {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
}

function listBoxes(bytes, start = 0, end = bytes.length) {
  const boxes = [];
  let offset = start;
  while (offset + 8 <= end) {
    const size = readU32(bytes, offset);
    if (size < 8 || offset + size > end) break;
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    boxes.push({ type, start: offset, size, end: offset + size });
    offset += size;
  }
  return boxes;
}

const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'dinf']);

function findFourCC(bytes, range, fourcc) {
  const target = [...fourcc].map(c => c.charCodeAt(0));
  for (let i = range.start; i + 8 <= range.end; i++) {
    if (target.every((code, index) => bytes[i + index] === code)) {
      return { start: i - 4, size: readU32(bytes, i - 4) };
    }
  }
  return null;
}

function findBox(bytes, range, type) {
  for (const box of listBoxes(bytes, range.start + 8, range.end)) {
    if (box.type === type) return box;
    if (CONTAINERS.has(box.type)) {
      const nested = findBox(bytes, box, type);
      if (nested) return nested;
    }
  }
  return null;
}

test('WebMMuxer produces a WebM blob with the expected header', async () => {
  const muxer = new WebMMuxer(320, 240, 1000);
  const frame = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  muxer.addFrame(frame, 0, 33333, true);
  muxer.addFrame(frame, 33333, 33333, false);
  muxer.addFrame(frame, 66666, 33333, true);

  const blob = muxer.finish();
  assert.equal(blob.type, 'video/webm');
  const bytes = await blobBytes(blob);

  // EBML magic
  assert.deepEqual(Array.from(bytes.slice(0, 4)), [0x1a, 0x45, 0xdf, 0xa3]);
  // Codec id written in the Tracks element
  const text = Buffer.from(bytes).toString('latin1');
  assert.ok(text.includes('V_VP8'));
  assert.ok(bytes.length > 100);
});

test('MP4Muxer writes a structurally valid MP4', async () => {
  const width = 320;
  const height = 240;
  const muxer = new MP4Muxer(width, height);
  const samples = [new Uint8Array([10, 11, 12]), new Uint8Array([20, 21]), new Uint8Array([30, 31, 32, 33])];
  samples.forEach((data, index) => {
    muxer.addFrame(data, index * 33333, 33333, index === 0);
  });

  const avcC = new Uint8Array([1, 66, 0, 31, 0xff, 0xe1, 0, 2, 9, 16]);
  const blob = muxer.finish(avcC);
  assert.equal(blob.type, 'video/mp4');
  const bytes = await blobBytes(blob);

  const top = listBoxes(bytes);
  assert.deepEqual(top.map(b => b.type), ['ftyp', 'mdat', 'moov']);

  const mdat = top[1];
  assert.deepEqual(Array.from(bytes.slice(mdat.start + 8, mdat.start + 8 + 3)), [10, 11, 12]);

  const moov = top[2];
  const stco = findBox(bytes, moov, 'stco');
  const stsz = findBox(bytes, moov, 'stsz');
  const avcCBox = findFourCC(bytes, moov, 'avcC');
  assert.ok(stco && stsz && avcCBox);

  const chunkOffset = readU32(bytes, stco.start + 16);
  assert.equal(chunkOffset, top[0].size + 8);

  const sampleCount = readU32(bytes, stsz.start + 16);
  assert.equal(sampleCount, samples.length);
  const sizes = samples.map((_, i) => readU32(bytes, stsz.start + 20 + i * 4));
  assert.deepEqual(sizes, samples.map(s => s.length));

  assert.deepEqual(Array.from(bytes.slice(avcCBox.start + 8, avcCBox.start + 8 + avcC.length)), Array.from(avcC));
});

test('MP4Muxer rejects a missing decoder config', () => {
  const muxer = new MP4Muxer(64, 64);
  muxer.addFrame(new Uint8Array([1]), 0, 33333, true);
  assert.throws(() => muxer.finish(null), /decoder config/i);
});
