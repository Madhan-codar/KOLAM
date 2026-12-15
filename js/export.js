/* Kolam Studio - video export: WebM/MP4 muxers, WebCodecs encoder, MediaRecorder fallback */

/* ============================================================
   Minimal WebM (Matroska) muxer for a single VP8 video track
   ============================================================ */

export class WebMMuxer {
  constructor(width, height, durationMs) {
    this.width = width;
    this.height = height;
    this.durationMs = durationMs;
    this.chunks = [];
    this.clusterStartMs = -1;
    this.clusterBlocks = [];
    this._writeHeader();
  }

  _ebmlSize(len) {
    if (len < 0x7f) return new Uint8Array([0x80 | len]);
    if (len < 0x3fff) return new Uint8Array([0x40 | (len >> 8), len & 0xff]);
    if (len < 0x1fffff) return new Uint8Array([0x20 | (len >> 16), (len >> 8) & 0xff, len & 0xff]);
    return new Uint8Array([0x10 | (len >> 24), (len >> 16) & 0xff, (len >> 8) & 0xff, len & 0xff]);
  }

  _el(idBytes, data) {
    const size = this._ebmlSize(data.length);
    const out = new Uint8Array(idBytes.length + size.length + data.length);
    out.set(idBytes, 0);
    out.set(size, idBytes.length);
    out.set(data, idBytes.length + size.length);
    return out;
  }

  _concat(arrays) {
    const total = arrays.reduce((sum, a) => sum + a.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const a of arrays) {
      out.set(a, offset);
      offset += a.length;
    }
    return out;
  }

  _uint(n) {
    const bytes = [];
    do {
      bytes.unshift(n & 0xff);
      n = Math.floor(n / 256);
    } while (n > 0);
    return new Uint8Array(bytes);
  }

  _str(s) {
    return new TextEncoder().encode(s);
  }

  _float64(v) {
    const buf = new ArrayBuffer(8);
    new DataView(buf).setFloat64(0, v, false);
    return new Uint8Array(buf);
  }

  _writeHeader() {
    const ebml = this._el(
      [0x1a, 0x45, 0xdf, 0xa3],
      this._concat([
        this._el([0x42, 0x86], new Uint8Array([1])),
        this._el([0x42, 0xf7], new Uint8Array([1])),
        this._el([0x42, 0xf2], new Uint8Array([4])),
        this._el([0x42, 0xf3], new Uint8Array([8])),
        this._el([0x42, 0x82], this._str('webm')),
        this._el([0x42, 0x87], new Uint8Array([2])),
        this._el([0x42, 0x85], new Uint8Array([2]))
      ])
    );

    const info = this._el(
      [0x15, 0x49, 0xa9, 0x66],
      this._concat([
        this._el([0x2a, 0xd7, 0xb1], this._uint(1000000)),
        this._el([0x44, 0x89], this._float64(this.durationMs)),
        this._el([0x4d, 0x80], this._str('KolamStudio')),
        this._el([0x57, 0x41], this._str('KolamStudio'))
      ])
    );

    const tracks = this._el(
      [0x16, 0x54, 0xae, 0x6b],
      this._el(
        [0xae],
        this._concat([
          this._el([0xd7], new Uint8Array([1])),
          this._el([0x73, 0xc5], new Uint8Array([1])),
          this._el([0x83], new Uint8Array([1])),
          this._el([0x86], this._str('V_VP8')),
          this._el(
            [0xe0],
            this._concat([
              this._el([0xb0], this._uint(this.width)),
              this._el([0xba], this._uint(this.height))
            ])
          )
        ])
      )
    );

    // Segment with unknown size (0x01 followed by seven 0xFF bytes)
    const segmentHeader = new Uint8Array([0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
    this.chunks.push(ebml, segmentHeader, info, tracks);
  }

  _flushCluster() {
    if (!this.clusterBlocks.length) return;
    const timecode = this._el([0xe7], this._uint(this.clusterStartMs));
    const cluster = this._el([0x1f, 0x43, 0xb6, 0x75], this._concat([timecode, ...this.clusterBlocks]));
    this.chunks.push(cluster);
    this.clusterBlocks = [];
  }

  /** @param timestampUs presentation timestamp in microseconds */
  addFrame(data, timestampUs, durationUs, isKey) {
    const timestampMs = Math.round(timestampUs / 1000);
    if (this.clusterStartMs < 0 || (isKey && timestampMs - this.clusterStartMs >= 2000)) {
      this._flushCluster();
      this.clusterStartMs = timestampMs;
    }
    const relative = Math.max(0, Math.min(32767, Math.round(timestampMs - this.clusterStartMs)));
    const block = new Uint8Array(4 + data.length);
    block[0] = 0x81; // track number 1
    block[1] = (relative >> 8) & 0xff;
    block[2] = relative & 0xff;
    block[3] = isKey ? 0x80 : 0x00;
    block.set(data, 4);
    this.clusterBlocks.push(this._el([0xa3], block));
  }

  finish() {
    this._flushCluster();
    return new Blob(this.chunks, { type: 'video/webm' });
  }
}

/* ============================================================
   Minimal MP4 muxer (one H.264 video track, moov after mdat)
   ============================================================ */

const textEncoder = new TextEncoder();

function u8(...values) {
  return new Uint8Array(values);
}

function u16(n) {
  return new Uint8Array([(n >> 8) & 0xff, n & 0xff]);
}

function u32(n) {
  return new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
}

function str(s) {
  return textEncoder.encode(s);
}

function concatBytes(parts) {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function box(type, ...parts) {
  const payload = concatBytes(parts);
  const out = new Uint8Array(8 + payload.length);
  new DataView(out.buffer).setUint32(0, out.length);
  out.set(str(type), 4);
  out.set(payload, 8);
  return out;
}

function fullBox(type, version, flags, ...parts) {
  return box(type, u8(version, (flags >> 16) & 0xff, (flags >> 8) & 0xff, flags & 0xff), ...parts);
}

const MATRIX = concatBytes([
  u32(0x00010000), u32(0), u32(0),
  u32(0), u32(0x00010000), u32(0),
  u32(0), u32(0), u32(0x40000000)
]);

export class MP4Muxer {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.samples = [];
  }

  addFrame(data, timestampUs, durationUs, isKey) {
    this.samples.push({
      data,
      timestampUs,
      durationUs: durationUs || 0,
      isKey: Boolean(isKey)
    });
  }

  /** @param avcC AVCDecoderConfigurationRecord bytes (from the encoder's decoderConfig) */
  finish(avcC) {
    if (!avcC) throw new Error('Missing H.264 decoder config');
    if (!this.samples.length) throw new Error('No encoded samples');

    const samples = this.samples;
    const n = samples.length;

    for (let i = 0; i < n; i++) {
      const s = samples[i];
      let durationUs = s.durationUs;
      if (!durationUs) {
        if (i < n - 1) durationUs = samples[i + 1].timestampUs - s.timestampUs;
        else if (i > 0) durationUs = s.timestampUs - samples[i - 1].timestampUs;
        else durationUs = 33333;
      }
      s.delta = Math.max(1, Math.round(durationUs / 1000));
    }

    const duration = samples.reduce((sum, s) => sum + s.delta, 0);
    const timescale = 1000;

    const ftyp = box('ftyp', str('isom'), u32(512), str('isom'), str('iso2'), str('avc1'), str('mp41'));

    const mdatPayloadSize = samples.reduce((sum, s) => sum + s.data.length, 0);
    const mdat = new Uint8Array(8 + mdatPayloadSize);
    new DataView(mdat.buffer).setUint32(0, mdat.length);
    mdat.set(str('mdat'), 4);
    let offset = 8;
    for (const s of samples) {
      mdat.set(s.data, offset);
      offset += s.data.length;
    }

    const mdatDataStart = ftyp.length + 8;

    // --- sample table ---
    const sttsEntries = [];
    for (const s of samples) {
      const last = sttsEntries[sttsEntries.length - 1];
      if (last && last.delta === s.delta) last.count++;
      else sttsEntries.push({ count: 1, delta: s.delta });
    }
    const stts = fullBox(
      'stts',
      0,
      0,
      u32(sttsEntries.length),
      ...sttsEntries.map(e => concatBytes([u32(e.count), u32(e.delta)]))
    );

    const syncSamples = [];
    samples.forEach((s, i) => {
      if (s.isKey) syncSamples.push(i + 1);
    });
    const stss = syncSamples.length && syncSamples.length < n
      ? fullBox('stss', 0, 0, u32(syncSamples.length), ...syncSamples.map(u32))
      : null;

    const stsc = fullBox('stsc', 0, 0, u32(1), u32(1), u32(n), u32(1));
    const stsz = fullBox('stsz', 0, 0, u32(0), u32(n), ...samples.map(s => u32(s.data.length)));
    const stco = fullBox('stco', 0, 0, u32(1), u32(mdatDataStart));

    const compressorName = new Uint8Array(32);
    const name = str('Kolam Studio');
    compressorName[0] = name.length;
    compressorName.set(name, 1);

    const avc1 = box(
      'avc1',
      u8(0, 0, 0, 0, 0, 0),
      u16(1),
      u16(0), u16(0), u32(0), u32(0), u32(0),
      u16(this.width), u16(this.height),
      u32(0x00480000), u32(0x00480000),
      u32(0), u16(1),
      compressorName,
      u16(0x0018), u16(0xffff),
      box('avcC', avcC)
    );

    const stsd = fullBox('stsd', 0, 0, u32(1), avc1);
    const stbl = box('stbl', stsd, stts, ...(stss ? [stss] : []), stsc, stsz, stco);

    const vmhd = fullBox('vmhd', 0, 1, u16(0), u16(0), u16(0), u16(0));
    const dref = fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1));
    const dinf = box('dinf', dref);
    const minf = box('minf', vmhd, dinf, stbl);

    const mdhd = fullBox('mdhd', 0, 0, u32(0), u32(0), u32(timescale), u32(duration), u16(0x55c4), u16(0));
    const hdlr = fullBox('hdlr', 0, 0, u32(0), str('vide'), u32(0), u32(0), u32(0), str('VideoHandler'), u8(0));
    const mdia = box('mdia', mdhd, hdlr, minf);

    const tkhd = fullBox(
      'tkhd',
      0,
      7,
      u32(0), u32(0), u32(1), u32(0), u32(duration),
      u32(0), u32(0),
      u16(0), u16(0), u16(0), u16(0),
      MATRIX,
      u32(this.width << 16), u32(this.height << 16)
    );
    const trak = box('trak', tkhd, mdia);

    const mvhd = fullBox(
      'mvhd',
      0,
      0,
      u32(0), u32(0), u32(timescale), u32(duration),
      u32(0x00010000), u16(0x0100), u16(0), u32(0), u32(0),
      MATRIX,
      u32(0), u32(0), u32(0), u32(0), u32(0), u32(0),
      u32(2)
    );

    const moov = box('moov', mvhd, trak);

    return new Blob([ftyp, mdat, moov], { type: 'video/mp4' });
  }
}

/* ============================================================
   WebCodecs encoding
   ============================================================ */

const H264_CANDIDATES = ['avc1.42001f', 'avc1.420028', 'avc1.420034', 'avc1.4d002a', 'avc1.640028'];

function canUseWebCodecs() {
  return typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
}

function bitrateFor(width, height) {
  const pixels = width * height;
  return Math.round(Math.min(6_000_000, Math.max(1_000_000, pixels * 4)));
}

async function isCodecSupported(codec, width, height) {
  if (!canUseWebCodecs()) return false;
  try {
    const result = await VideoEncoder.isConfigSupported({
      codec,
      width,
      height,
      bitrate: bitrateFor(width, height),
      framerate: 30
    });
    return Boolean(result && result.supported);
  } catch {
    return false;
  }
}

async function pickH264Codec(width, height) {
  for (const codec of H264_CANDIDATES) {
    if (await isCodecSupported(codec, width, height)) return codec;
  }
  return null;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function encodeWithWebCodecs({ renderer, duration, fps, container, codec, onProgress, isCancelled }) {
  const W = renderer.W;
  const H = renderer.H;
  const totalFrames = Math.max(1, Math.round(duration * fps));
  const frameDurationUs = Math.round(1_000_000 / fps);
  const isMp4 = container === 'mp4';

  const offscreen = document.createElement('canvas');
  offscreen.width = W;
  offscreen.height = H;
  const offCtx = offscreen.getContext('2d');

  const muxer = isMp4 ? new MP4Muxer(W, H) : new WebMMuxer(W, H, duration * 1000);
  let description = null;
  let encodeError = null;

  const encoder = new VideoEncoder({
    output: (chunk, metadata) => {
      if (isMp4 && metadata?.decoderConfig?.description && !description) {
        description = new Uint8Array(metadata.decoderConfig.description);
      }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      muxer.addFrame(data, chunk.timestamp, chunk.duration || frameDurationUs, chunk.type === 'key');
    },
    error: err => {
      encodeError = err;
    }
  });

  const config = {
    codec,
    width: W,
    height: H,
    bitrate: bitrateFor(W, H),
    framerate: fps
  };
  if (isMp4) config.avc = { format: 'avc' };
  encoder.configure(config);

  renderer.resetArt();

  try {
    for (let i = 0; i <= totalFrames; i++) {
      if (isCancelled()) return null;
      if (encodeError) throw encodeError;

      const progress = Math.min(1, i / totalFrames);
      renderer.drawFrame(progress, offCtx);

      const frame = new VideoFrame(offscreen, {
        timestamp: Math.round(i * frameDurationUs),
        duration: frameDurationUs
      });
      encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();

      // Backpressure: don't let the encoder queue grow without bound.
      while (encoder.encodeQueueSize > 8) {
        if (isCancelled()) return null;
        if (encodeError) throw encodeError;
        await sleep(0);
      }

      if (i % 10 === 0 || i === totalFrames) {
        onProgress(progress);
        await sleep(0);
      }
    }

    await encoder.flush();
    if (encodeError) throw encodeError;
  } finally {
    try {
      encoder.close();
    } catch {
      /* already closed */
    }
  }

  const blob = muxer.finish(description);
  return { blob, extension: isMp4 ? 'mp4' : 'webm' };
}

/* ============================================================
   MediaRecorder fallback (real time)
   ============================================================ */

async function recordRealtime({ renderer, duration, fps = 30, preferMp4 = false, onProgress, isCancelled }) {
  if (typeof MediaRecorder === 'undefined') return null;

  const W = renderer.W;
  const H = renderer.H;
  const offscreen = document.createElement('canvas');
  offscreen.width = W;
  offscreen.height = H;
  const offCtx = offscreen.getContext('2d');
  if (typeof offscreen.captureStream !== 'function') return null;

  const stream = offscreen.captureStream(fps);
  const candidates = preferMp4
    ? ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
    : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];

  const mimeType = candidates.find(m => MediaRecorder.isTypeSupported(m)) || '';
  if (!mimeType) return null;
  const extension = mimeType.includes('mp4') ? 'mp4' : 'webm';

  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: bitrateFor(W, H)
  });
  const chunks = [];
  recorder.ondataavailable = event => {
    if (event.data && event.data.size > 0) chunks.push(event.data);
  };
  const stopped = new Promise(resolve => {
    recorder.onstop = resolve;
  });

  recorder.start();
  renderer.resetArt();

  const startTime = performance.now();
  await new Promise(resolve => {
    function step(now) {
      if (isCancelled()) {
        resolve();
        return;
      }
      const progress = Math.min(1, (now - startTime) / (duration * 1000));
      renderer.drawFrame(progress, offCtx);
      onProgress(progress);
      if (progress < 1) {
        requestAnimationFrame(step);
      } else {
        setTimeout(resolve, 150);
      }
    }
    requestAnimationFrame(step);
  });

  if (recorder.state !== 'inactive') recorder.stop();
  await stopped;

  if (isCancelled()) return null;
  return { blob: new Blob(chunks, { type: mimeType }), extension };
}

/* ============================================================
   Public API
   ============================================================ */

/**
 * Encode the kolam animation to a video.
 * Returns { blob, extension, requestedFormat } or null when cancelled.
 */
export async function exportVideo({
  renderer,
  duration,
  fps = 30,
  format = 'webm',
  onProgress = () => {},
  isCancelled = () => false
}) {
  const wantsMp4 = format === 'mp4';

  if (wantsMp4) {
    const codec = await pickH264Codec(renderer.W, renderer.H);
    if (codec) {
      const result = await encodeWithWebCodecs({
        renderer, duration, fps, container: 'mp4', codec, onProgress, isCancelled
      });
      return result ? { ...result, requestedFormat: 'mp4' } : null;
    }
  }

  if (await isCodecSupported('vp8', renderer.W, renderer.H)) {
    const result = await encodeWithWebCodecs({
      renderer, duration, fps, container: 'webm', codec: 'vp8', onProgress, isCancelled
    });
    return result ? { ...result, requestedFormat: format } : null;
  }

  const recorded = await recordRealtime({
    renderer, duration, fps, preferMp4: wantsMp4, onProgress, isCancelled
  });
  return recorded ? { ...recorded, requestedFormat: format } : null;
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/** True when the page runs inside the Kolam Android wrapper. */
export function hasAndroidBridge() {
  return typeof window !== 'undefined'
    && window.AndroidBridge
    && typeof window.AndroidBridge.startFile === 'function';
}

function bytesToBase64(bytes) {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

/**
 * Save a blob: streams it to the Android app when running in the WebView
 * wrapper, otherwise triggers a normal browser download.
 */
export async function saveBlob(blob, filename) {
  if (hasAndroidBridge()) {
    const chunkSize = 512 * 1024;
    const bridge = window.AndroidBridge;
    bridge.startFile(filename, blob.type || 'application/octet-stream');
    try {
      for (let offset = 0; offset < blob.size; offset += chunkSize) {
        const slice = blob.slice(offset, Math.min(blob.size, offset + chunkSize));
        const bytes = new Uint8Array(await slice.arrayBuffer());
        bridge.appendChunk(bytesToBase64(bytes));
      }
      bridge.finishFile();
    } catch (err) {
      if (typeof bridge.abortFile === 'function') bridge.abortFile();
      throw err;
    }
    return;
  }
  downloadBlob(blob, filename);
}

export function canvasToBlob(canvas, type = 'image/png') {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Canvas encoding failed'))), type);
  });
}
