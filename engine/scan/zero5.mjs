// Zero 5's songs: tracker modules turned into a packed form. A module is three addresses: samples, order list, packed patterns.
// Sample, 12 bytes: u32 address, u16 loop start, loop length, length, tuning (unused), u8 loudness (0..255), all packed one by one. The first one is empty.
// Packing: 13-bit distance LZ over an 8 KB ring: bit 1 = a plain byte, bit 0 = 13 bits of ring position (0 ends) and 4 bits length - 3; read as big-endian longs from the top bit.
// Patterns: u32 offsets (FFFFFFFF empty), then 32 u16 offsets to run-length streams, one per byte of a row (note, sample, command, value for each of 4 channels).
import { sound, playTicks, measure } from '../render/voices.mjs';
export function unpack13(b, o, max) { const out = Buffer.alloc(max), ring = new Uint8Array(8192); let n = 0, w = 1, pos = o * 8, end = b.length * 8; const bits = (k) => { let v = 0; for (; k; k--) { v = (v << 1) | (pos < end ? (b[pos >> 3] >> (7 - (pos & 7))) & 1 : 0); pos++; } return v; }; const put = (c) => { if (n < max) out[n] = c; n++; ring[w & 8191] = c; w++; }; while (pos < end && n <= max) { if (bits(1)) put(bits(8)); else { const p = bits(13); if (!p) return { data: out.subarray(0, Math.min(n, max)), end: (pos + 7) >> 3, whole: n <= max }; const l = bits(4) + 3; for (let i = 0; i < l; i++) put(ring[(p + i) & 8191]); } } return null; }
function stream(d, o) { const out = new Uint8Array(64); let n = 0; while (n < 64 && o < d.length) { const x = d[o++], m = x >> 6; let c = (x & 63) + 1, v = m === 1 ? 0 : d[o++]; if (m === 3) return null; for (; c-- && n < 64; n++) { if (m === 1) out[n] = d[o++]; else { out[n] = v; if (m === 0) v = 0; } } } return out; }
function patterns(d, need) { const out = []; for (const k of need) { if (k * 4 + 4 > d.length) return null; const p = d.readInt32BE(k * 4); if (p === -1) { out[k] = null; continue; } if (p < 4 || p + 64 > d.length) return null; const col = []; for (let i = 0; i < 16; i++) { const c = stream(d, p + d.readUInt16BE(p + i * 2)); if (!c) return null; col.push(c); } out[k] = col; } return out; }
const hz = (n) => 0x60fe437 / 65536 * 2 ** ((n + 1) / 192), FULL = 0x3b0;
const player = (s, rate) => (m) => {
  const ch = Array.from({ length: 4 }, (_, i) => ({ pan: i === 0 || i === 3 ? 0 : 255, vol: 0, n: 0, i: 0, play: 0 })); let speed = 6, tick = -1, row = 63, pos = -1, arp = 0, jump = false, jumpTo = 0; const seen = new Set();
  return { hz: rate, tick() {
    let over = null; if (jump) { jump = false; row = -1; tick = speed - 1; pos--; const to = jumpTo; pos = to - 1; row = 63; }
    arp = (arp + 1) % 3; if (++tick >= speed) { tick = 0; arp = 0; if (row === 63) { row = 0; pos = (pos + 1) % s.order.length; } else row++; const k = pos * 64 + row; if (seen.has(k)) { over = 'loop'; seen.clear(); } seen.add(k); }
    const P = s.pat[s.order[pos]];
    ch.forEach((c, v) => {
      const [note, ins, cmd, val] = P ? [0, 1, 2, 3].map((q) => P[v * 4 + q][row]) : [0, 0, 0, 0]; let start = false;
      if (tick === 0) { if (ins) c.i = ins; if (note && !(cmd === 3)) { c.n = note * 16; start = true; const q = s.bank[c.i]; c.vol = q ? q.vol : 0; } else if (note && cmd === 3) { const q = s.bank[c.i]; if (q) c.vol = q.vol; } }
      let n = c.n;
      if (cmd === 0 && val) n = c.n + (arp === 1 ? val & 0xf0 : arp === 2 ? (val & 15) * 16 : 0);
      else if (cmd === 1) n = c.n = Math.min(FULL, c.n + val); else if (cmd === 2) n = c.n = Math.max(0, c.n - val);
      else if (cmd === 3) { const to = note * 16, d = to - c.n; if (note) c.n += Math.sign(d) * Math.min(Math.abs(d), val); n = c.n; }
      else if (cmd === 10 || cmd === 26) { const f = cmd === 26 ? 4 : 1; c.vol = Math.max(0, Math.min(255, c.vol + (val & 15 ? -(val & 15) * f : (val >> 4) * f))); }
      else if (cmd === 12) c.vol = val; else if (cmd === 14) c.pan = val; else if (cmd === 15 && val) speed = val;
      else if (cmd === 11 && tick === speed - 1 && val !== pos) { jumpTo = val % s.order.length; jump = true; } else if (cmd === 13 && tick === speed - 1) { jumpTo = (pos + 1) % s.order.length; jump = true; }
      const q = s.bank[c.i]; if (start && q) m.start(v, q.snd, 0); const x = m.v[v]; x.hz = hz(n); x.l = c.vol * (255 - c.pan) / 65025; x.r = c.vol * c.pan / 65025;
    });
    return over;
  } };

};
export function scanZero5(src, found) {
  const b = src.buf; if (src.kind === 'ram' || b.length < 0x10000) return; const base = src.base >>> 0, ok = (a) => a >= base && a < base + b.length - 16, seen = new Map();
  for (let o = 0; o + 12 <= b.length; o += 2) {
    if (b[o] !== base >>> 24) continue; const [p, q, r] = [0, 4, 8].map((k) => b.readUInt32BE(o + k)); if (!(p < q && q < r && ok(p) && ok(r)) || (q - p) % 12 || q - p < 36 || q - p > 480 || r - q > 600) continue;
    const S = []; for (let k = p - base; k < q - base; k += 12) S.push([b.readUInt32BE(k), b.readUInt16BE(k + 4), b.readUInt16BE(k + 6), b.readUInt16BE(k + 8), b[k + 11]]); if (!S.every((x) => ok(x[0])) || S[0][3]) continue;
    const p0 = S.slice(1).map((x) => x[0]).join(), n = b.readUInt16BE(q - base); if (!n || n > 256 || r - q < 4 + n * 2) continue; const order = Array.from({ length: n }, (_, i) => b.readUInt16BE(q - base + 4 + i * 2)); if (order.some((x) => x > 127)) continue;
    const z = unpack13(b, r - base, 0x20000); if (!z?.whole) continue; const pat = patterns(z.data, new Set(order)); if (!pat) continue;
    let lost = 0; const bank = S.map(([a, , loop, len, vol]) => { if (!len) return null; if (!seen.has(a)) seen.set(a, unpack13(b, a - base, 0x20000)); const u = seen.get(a); if (!u || u.data.length < Math.min(len, 32)) { lost++; return null; } const L = Math.min(len, u.data.length), d = new Int8Array(L); for (let i = 0; i < L; i++) d[i] = u.data.readInt8(i); return { vol, snd: sound(d, 0, L, loop > 1 && loop <= L ? [L - loop, L] : null) }; });
    const make = player({ order, pat, bank }, 60), length = measure(make, 4).seconds, twin = found.find((f) => f.kind === 'zero5' && f.samples === p0 && Math.abs(length / f.duration - 1.2) < 0.02);
    if (twin) found.splice(found.indexOf(twin), 1);  // each song is there twice: once for 50 Hz consoles, once with 6/5 of the ticks for 60 Hz ones; keep the second
    found.push({ kind: 'zero5', format: 'Packed tracker module, 4 channels', title: '', source: src, offset: o, size: 12, confidence: 'certain', playable: true, ext: '.pat', original: () => z.data, samples: p0, duration: length, note: `${n} patterns long, ${S.length - 1} samples.${lost ? ` ${lost} samples could not be unpacked.` : ''} The original file holds the unpacked patterns.`, render: async (k = {}) => playTicks(make, 4, k) });
  }
}
