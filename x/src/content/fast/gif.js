/* X Fast UI: convert an X animated_gif MP4 Blob to a real looping GIF89a Blob in the browser.
   Pure JS, zero dependencies: hidden <video> frame seek -> <canvas> -> 5-5-5 median-cut palette -> LZW GIF89a. */
(() => {
  const fast = XBB.fast || (XBB.fast = {});

  // ---------- 5-5-5 median-cut quantizer (256 colors, O(1) LUT pixel mapping) ----------
  function quantize(rgba) {
    const counts = new Uint32Array(32768);
    const n = rgba.length;
    for (let i = 0; i < n; i += 4) {
      counts[((rgba[i] & 0xF8) << 7) | ((rgba[i + 1] & 0xF8) << 2) | (rgba[i + 2] >> 3)]++;
    }
    const bins = [];
    for (let k = 0; k < 32768; k++) if (counts[k]) bins.push(k);
    if (!bins.length) return { palette: new Uint8Array(768), index: new Uint8Array(n >> 2) };

    const boxOf = arr => {
      let r0 = 31, r1 = 0, g0 = 31, g1 = 0, b0 = 31, b1 = 0, tot = 0;
      for (let i = 0; i < arr.length; i++) {
        const k = arr[i], r = k >> 10, g = (k >> 5) & 31, b = k & 31;
        if (r < r0) r0 = r; if (r > r1) r1 = r;
        if (g < g0) g0 = g; if (g > g1) g1 = g;
        if (b < b0) b0 = b; if (b > b1) b1 = b;
        tot += counts[k];
      }
      return { arr, r0, r1, g0, g1, b0, b1, tot };
    };

    const boxes = [boxOf(bins)];
    while (boxes.length < 256) {
      let best = -1, bestScore = 0;
      for (let i = 0; i < boxes.length; i++) {
        const x = boxes[i];
        if (x.arr.length < 2) continue;
        const span = Math.max(x.r1 - x.r0, x.g1 - x.g0, x.b1 - x.b0);
        const score = span * x.tot;
        if (score > bestScore) { bestScore = score; best = i; }
      }
      if (best < 0) break;
      const x = boxes.splice(best, 1)[0];
      const dr = x.r1 - x.r0, dg = x.g1 - x.g0, db = x.b1 - x.b0;
      const shift = dr >= dg && dr >= db ? 10 : (dg >= db ? 5 : 0);
      x.arr.sort((a, b) => ((a >> shift) & 31) - ((b >> shift) & 31));
      const half = x.tot >> 1;
      let acc = 0, mid = 1;
      for (let i = 0; i < x.arr.length - 1; i++) {
        acc += counts[x.arr[i]];
        if (acc >= half) { mid = i + 1; break; }
      }
      boxes.push(boxOf(x.arr.slice(0, mid)), boxOf(x.arr.slice(mid)));
    }

    const palette = new Uint8Array(768);
    const lut = new Uint8Array(32768);
    for (let i = 0; i < boxes.length; i++) {
      const arr = boxes[i].arr;
      let rs = 0, gs = 0, bs = 0, tot = 0;
      for (let j = 0; j < arr.length; j++) {
        const k = arr[j], c = counts[k];
        rs += ((k >> 10) * 255 / 31) * c;
        gs += (((k >> 5) & 31) * 255 / 31) * c;
        bs += ((k & 31) * 255 / 31) * c;
        tot += c;
        lut[k] = i;
      }
      palette[i * 3] = Math.round(rs / tot);
      palette[i * 3 + 1] = Math.round(gs / tot);
      palette[i * 3 + 2] = Math.round(bs / tot);
    }

    const index = new Uint8Array(n >> 2);
    for (let i = 0, p = 0; i < n; i += 4, p++) {
      index[p] = lut[((rgba[i] & 0xF8) << 7) | ((rgba[i + 1] & 0xF8) << 2) | (rgba[i + 2] >> 3)];
    }
    return { palette, index };
  }

  // ---------- GIF89a LZW encoder (minCodeSize = 8) ----------
  function lzwEncode(index, out) {
    const CLEAR = 256, EOI = 257, MAX_CODE = 4096, HASH_SIZE = 8192, MASK = HASH_SIZE - 1;
    const keys = new Int32Array(HASH_SIZE);
    const vals = new Int16Array(HASH_SIZE);
    const sub = new Uint8Array(256);
    let subLen = 0, bits = 0, bitCount = 0;

    const flushSub = () => {
      if (!subLen) return;
      out.push(subLen);
      for (let i = 0; i < subLen; i++) out.push(sub[i]);
      subLen = 0;
    };
    const emit = (code, size) => {
      bits |= code << bitCount;
      bitCount += size;
      while (bitCount >= 8) {
        sub[subLen++] = bits & 0xFF;
        bits >>= 8;
        bitCount -= 8;
        if (subLen === 255) flushSub();
      }
    };

    out.push(8); // LZW minimum code size
    keys.fill(-1);
    let nextCode = 258, codeSize = 9;
    emit(CLEAR, codeSize);

    let prefix = index[0];
    for (let i = 1; i < index.length; i++) {
      const k = index[i];
      const key = (prefix << 8) | k;
      let h = ((key * 2654435761) >>> 19) & MASK;
      let found = -1;
      while (keys[h] !== -1) {
        if (keys[h] === key) { found = vals[h]; break; }
        h = (h + 1) & MASK;
      }
      if (found !== -1) {
        prefix = found;
      } else {
        emit(prefix, codeSize);
        if (nextCode < MAX_CODE) {
          keys[h] = key;
          vals[h] = nextCode++;
          if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++;
        } else {
          emit(CLEAR, codeSize);
          keys.fill(-1);
          nextCode = 258;
          codeSize = 9;
        }
        prefix = k;
      }
    }
    emit(prefix, codeSize);
    emit(EOI, codeSize);
    if (bitCount > 0) { sub[subLen++] = bits & 0xFF; }
    flushSub();
    out.push(0); // block terminator
  }

  function createGifWriter(w, h) {
    const out = [
      0x47, 0x49, 0x46, 0x38, 0x39, 0x61,                   // GIF89a
      w & 0xFF, w >> 8, h & 0xFF, h >> 8, 0x70, 0x00, 0x00, // LSD (no GCT)
      0x21, 0xFF, 0x0B,                                     // NETSCAPE2.0 loop forever
      0x4E, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2E, 0x30,
      0x03, 0x01, 0x00, 0x00, 0x00
    ];
    return {
      addFrame(rgba, delayCs) {
        const { palette, index } = quantize(rgba);
        // Graphic Control Extension
        out.push(0x21, 0xF9, 0x04, 0x00, delayCs & 0xFF, delayCs >> 8, 0x00, 0x00);
        // Image Descriptor (local color table: 256 entries)
        out.push(0x2C, 0, 0, 0, 0, w & 0xFF, w >> 8, h & 0xFF, h >> 8, 0x87);
        for (let i = 0; i < 768; i++) out.push(palette[i]);
        lzwEncode(index, out);
      },
      finish() {
        out.push(0x3B);
        return new Blob([new Uint8Array(out)], { type: 'image/gif' });
      }
    };
  }

  // ---------- MP4 Blob -> GIF Blob ----------
  const waitEvent = (el, ev, ms) => new Promise((res, rej) => {
    const t = setTimeout(() => { clean(); rej(new Error('timeout:' + ev)); }, ms);
    const ok = () => { clean(); res(); };
    const err = () => { clean(); rej(new Error('media-error')); };
    const clean = () => { clearTimeout(t); el.removeEventListener(ev, ok); el.removeEventListener('error', err); };
    el.addEventListener(ev, ok, { once: true });
    el.addEventListener('error', err, { once: true });
  });

  fast.mp4ToGif = async function mp4ToGif(blob, opts = {}) {
    const fps = opts.fps || 15;
    const maxDim = opts.maxDim || 480;
    const maxDur = opts.maxDuration || 15;
    const url = URL.createObjectURL(blob);
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.src = url;
    try {
      await waitEvent(v, 'loadedmetadata', 10000);
      const vw = v.videoWidth, vh = v.videoHeight;
      if (!vw || !vh) throw new Error('empty-video');
      const scale = Math.min(1, maxDim / Math.max(vw, vh));
      const w = Math.max(2, Math.round(vw * scale));
      const h = Math.max(2, Math.round(vh * scale));
      const dur = Math.min(maxDur, isFinite(v.duration) && v.duration > 0 ? v.duration : 3);
      const step = 1 / fps;
      const delayCs = Math.max(2, Math.round(100 / fps));

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const gif = createGifWriter(w, h);

      let frames = 0;
      for (let t = 0; t < dur - 0.005 || frames === 0; t += step) {
        if (t > dur) break;
        if (t === 0 && Math.abs(v.currentTime) < 0.001) {
          if (v.readyState < 2) await waitEvent(v, 'loadeddata', 5000);
        } else {
          v.currentTime = t;
          await waitEvent(v, 'seeked', 5000);
        }
        ctx.drawImage(v, 0, 0, w, h);
        gif.addFrame(ctx.getImageData(0, 0, w, h).data, delayCs);
        frames++;
        if (frames >= fps * maxDur) break;
      }
      return gif.finish();
    } finally {
      v.pause();
      v.removeAttribute('src');
      v.load();
      URL.revokeObjectURL(url);
    }
  };
})();
