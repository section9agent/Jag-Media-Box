// Packers met on real Jaguar cartridges that no unpacking library knows.
/** Atari Karts: files labelled MDC1, then the unpacked size. Bits from the top: 1 + a byte, or 0 + 13-bit window position + 4-bit length. */
export function mdc1(b, o, end = b.length) {
  const size = b.readUInt32BE(o + 4); if (!size || size > 8 << 20) return null; const out = Buffer.alloc(size), win = Buffer.alloc(8192); let p = (o + 8) * 8, n = 0, w = 1; const last = end * 8;
  const bits = (k) => { let v = 0; for (; k > 0; k--, p++) v = (v << 1) | ((b[p >> 3] >> (7 - (p & 7))) & 1); return v; };
  while (n < size && p < last) {
    if (bits(1)) { const c = bits(8); out[n++] = win[w] = c; w = (w + 1) & 8191; }
    else { const s = bits(13); if (!s) break; const len = bits(4) + 3; for (let i = 0; i < len && n < size; i++) { const c = win[(s + i) & 8191]; out[n++] = win[w] = c; w = (w + 1) & 8191; } }
  }
  return n === size ? { data: out, packed: Math.ceil(p / 8) - o } : null;
}
/** seats: which voices the game sends left and right, measured against Atari Karts itself.
 *  Every block this file knows how to open: [{offset, packed, name, data, file?}] */
export function unpackKnown(b) {
  const out = [];
  for (let i = b.indexOf('MDC1', 0, 'latin1'); i >= 0; i = b.indexOf('MDC1', i + 1, 'latin1')) {
    if (i + 16 > b.length) break; const r = mdc1(b, i); if (!r || r.data.length < 256) continue;
    const label = i >= 16 ? b.toString('latin1', i - 16, i - 4).replace(/\0.*/s, '') : ''; out.push({ offset: i, packed: r.packed, name: 'MDC1', seats: [[0, 2], [1, 3]], data: r.data, file: /^[\x21-\x7e]{1,12}$/.test(label) ? label : '' });
  }
  // Pinball Fantasies packs every file, pictures included; the ones that hold music end in .SNG.
  for (let i = b.indexOf('.SN\xc7', 0, 'latin1'); i >= 0; i = b.indexOf('.SN\xc7', i + 1, 'latin1')) for (let o = i - 4; o > i - 40 && o >= 0; o--) { const r = pinballFile(b, o); if (r && r.name.endsWith('.SNG')) { out.push({ offset: o, packed: r.end - o, name: 'Pinball Fantasies', data: r.data, file: r.name }); break; } }
  return out;
}

/** The packer in Pinball Fantasies: a flag byte, sizes (low byte first), a file name whose last letter has its top bit set, then
 *  three code tables and a bit stream of literal runs and copies. Returns {name, data, end} or null. */
export function pinballFile(b, o) {
  const f = b[o]; if ((f & 0xfc) !== 0x14 && (f & 0xfc) !== 0x04) return null; const w = (f & 3) + 1, le = (p) => { let v = 0; for (let i = w - 1; i >= 0; i--) v = v * 256 + b[p + i]; return v; };
  const packed = le(o + 1); let p = o + 1 + w, name = ''; for (let i = 0; i < 40; i++) { const c = b[p++]; name += String.fromCharCode(c & 127); if (c & 128) break; if (i === 39) return null; }
  if (!/^[A-Z0-9_:\\]+\.[A-Z]{1,3}$/.test(name)) return null; const size = le(p); p += w; if (!size || size > 2 << 20 || p > b.length) return null;
  if (!(f & 16)) return p + size <= b.length ? { name, data: Buffer.from(b.subarray(p, p + size)), end: p + size } : null;
  const books = []; for (let k = 0; k < 3; k++) {
    const c = b[p++], n = c & 15; if (!n) { if (c) return null; books.push(null); continue; }
    const lens = [c >> 4]; while (lens.length < n + 2) { const x = b[p++]; lens.push(x & 15); if (lens.length < n + 2) lens.push(x >> 4); }
    const map = new Map(); let code = 0; for (let L = 1; L < 16; L++) { lens.forEach((x, s) => { if (x === L) map.set((1 << L) | code++, s); }); code <<= 1; } if (!map.size) return null; books.push(map);
  }
  let bits = 0, left = 0; const out = Buffer.alloc(size), bit = () => { if (!left) { if (p >= b.length) throw 0; bits = b[p++]; left = 8; } left--; return (bits >> left) & 1; };
  const some = (n) => { let v = 1; while (n-- > 0) v = (v * 2) + bit(); return v; };
  const value = (k) => { if (!books[k]) { let n = 0; while (bit()) if (++n > 20) throw 0; return n ? some(n) - 1 : 0; } let c = 1; for (let i = 0; i < 16; i++) { c = c * 2 + bit(); const v = books[k].get(c); if (v !== undefined) return v < 2 ? v : some(v - 1); } throw 0; };
  try {
    let q = 0; while (q < size) {
      let n = value(0); if (q + n > size) return null; while (n--) out[q++] = some(8) & 255; if (q >= size) break;
      const len = value(1) + 2, back = value(2) + 1; if (back > q || q + len > size) return null; for (let i = 0; i < len; i++, q++) out[q] = out[q - back];
    }
  } catch { return null; }
  return { name, data: out, end: p, packed };
}
