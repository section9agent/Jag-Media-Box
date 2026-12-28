// Cinepak picture decoder. Plain JavaScript with no imports, so the engine and the app window share it.
// A frame is 1 or more strips. Each strip has two "codebooks" of up to 256 little 2x2 tiles: V4 (sharp) and V1 (stretched to 4x4).
// The picture is then just a list of tile numbers, 4x4 pixels at a time, plus "same as last time" bits.
export class Cinepak {
  constructor(w, h) { this.w = w; this.h = h; this.rgba = new Uint8ClampedArray(w * h * 4); for (let i = 3; i < this.rgba.length; i += 4) this.rgba[i] = 255; this.px = new Uint32Array(this.rgba.buffer); this.books = []; }
  /** True for a frame that needs nothing from the ones before it. */
  static whole(b) {
    if (b.length < 26) return false; let p = 10; for (let s = (b[8] << 8) | b[9]; s > 0 && p + 12 <= b.length; s--) { if (b[p] !== 0x10) return false; const n = (b[p + 2] << 8) | b[p + 3]; if (n < 12) return false; p += n; if (s > 1 && p + 12 > b.length) return false; } return true;
  }
  /** Decode one frame on top of the last one. Returns false when the data is damaged; whatever was readable is kept. */
  frame(b) {
    const u16 = (p) => (b[p] << 8) | b[p + 1], n = b.length; if (n < 10) return false; const keep = b[0] & 1, strips = u16(8); if (strips < 1 || strips > 32) return false;
    let p = 10, top = 0;
    for (let s = 0; s < strips; s++) {
      if (p + 12 > n) return false; const size = u16(p + 2), end = Math.min(n, p + size); let y1 = u16(p + 4), x1 = u16(p + 6), y2 = u16(p + 8), x2 = u16(p + 10); if (size < 12) return false;
      if (!y1) { y1 = top; y2 += top; } y2 = Math.min(y2, this.h); x2 = Math.min(x2 || this.w, this.w); top = y2;
      const bk = (this.books[s] ??= { v1: new Uint32Array(1024), v4: new Uint32Array(1024) }); if (s && !keep) { bk.v1.set(this.books[s - 1].v1); bk.v4.set(this.books[s - 1].v4); }
      for (let q = p + 12; q + 4 <= end;) { const id = u16(q), len = u16(q + 2); if (len < 4) break; const e = Math.min(end, q + len); if (id >> 8 >= 0x20 && id >> 8 <= 0x27) this.#book(b, q + 4, e, id >> 8, id & 0x200 ? bk.v1 : bk.v4); else if (id >> 8 >= 0x30 && id >> 8 <= 0x32) this.#tiles(b, q + 4, e, id >> 8, bk, x1, y1, x2, y2); q += len; }
      p += size;
    }
    return true;
  }
  #book(b, p, end, id, book) {
    const part = id & 1, mono = id & 4, size = mono ? 4 : 6, c = (v) => (v < 0 ? 0 : v > 255 ? 255 : v); let bits = 0, left = 0;
    for (let i = 0; i < 256; i++) {
      if (part) { if (!left) { if (p + 4 > end) return; bits = (b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]; p += 4; left = 32; } const on = bits < 0; bits <<= 1; left--; if (!on) continue; }
      if (p + size > end) return; const u = mono ? 0 : (b[p + 4] << 24) >> 24, v = mono ? 0 : (b[p + 5] << 24) >> 24, r = v * 2, g = -(u >> 1) - v, l = u * 2;
      for (let k = 0; k < 4; k++) { const y = b[p + k]; book[i * 4 + k] = (0xff000000 | (c(y + l) << 16) | (c(y + g) << 8) | c(y + r)) >>> 0; } p += size;
    }
  }
  #tiles(b, p, end, id, { v1, v4 }, x1, y1, x2, y2) {
    const { px, w } = this; let bits = 0, left = 0; const bit = () => { if (!left) { if (p + 4 > end) return -1; bits = (b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]; p += 4; left = 32; } const r = bits < 0 ? 1 : 0; bits <<= 1; left--; return r; };
    for (let y = y1; y + 3 < y2; y += 4) for (let x = x1; x + 3 < x2; x += 4) {
      if (id === 0x31) { const c = bit(); if (c < 0) return; if (!c) continue; }
      const sharp = id === 0x32 ? 0 : bit(); if (sharp < 0) return; const o = y * w + x;
      if (sharp) { if (p + 4 > end) return; for (let k = 0; k < 4; k++) { const t = b[p++] * 4, a = o + (k & 1) * 2 + (k >> 1) * 2 * w; px[a] = v4[t]; px[a + 1] = v4[t + 1]; px[a + w] = v4[t + 2]; px[a + w + 1] = v4[t + 3]; } }
      else { if (p >= end) return; const t = b[p++] * 4; for (let r = 0; r < 4; r++) { const a = o + r * w, k = t + (r >> 1) * 2; px[a] = px[a + 1] = v1[k]; px[a + 2] = px[a + 3] = v1[k + 1]; } }
    }
  }
}
