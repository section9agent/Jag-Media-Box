// Super Burnout: a 16-channel tracker that runs in the sound chip. Everything on the cartridge is packed one file at a time; 802008 starts a table of 255 file offsets, and file n is instrument n (the first is 1).
// Packing (bits from the top of big-endian longs, u32 unpacked size first, a negative size means "not packed"): 0 + 8 bits = a byte; n ones and a zero = copy n + 1 bytes, then 3 bits pick how far back is written.
// Module: u16 repeat position, 256 order bytes, patterns of 64 rows: 16 (menus) or 10 (races) cells of 7 bytes (note, instrument, two 20-bit commands) and one byte for speed (40+n) or a jump (1 next pattern, 2 repeat).
// A 256-byte map per song gives the loudness of instrument n in byte n (0 = not used). Instrument: u32 pitch class, -, length, loop length, then samples stored as differences.
import { MASTER_CLOCK } from '../util.mjs';
import { sound, playTicks, measure } from '../render/voices.mjs';
const OUT = MASTER_CLOCK / (5 * 133), TICK = OUT / 333, PITCH = [41014, 26853, 20507, 16112, 13427, 10254, 8055, 6713], ROWS = 64, WIDTHS = [16, 10];
const NEAR = [[4, 0], [5, 0x20], [6, 0x60], [7, 0xe0], [8, 0x1e0], [8, 0x3e0], [8, 0x5e0], [8, 0x7e0]], FAR = [[4, 0], [5, 0x20], [7, 0x60], [8, 0x160], [9, 0x360], [10, 0x760], [11, 0xf60], [12, 0x1f60]];
export function unpackSb(b, o, max = 0x80000) {
  if (o + 8 > b.length) return null; const size = b.readInt32BE(o); if (!size || Math.abs(size) > max) return null; if (size < 0) return o + 4 - size <= b.length ? b.subarray(o + 4, o + 4 - size) : null;
  const out = Buffer.alloc(size), end = b.length * 8; let n = 0, pos = (o + 4) * 8; const bit = () => { const v = pos < end ? (b[pos >> 3] >> (7 - (pos & 7))) & 1 : 0; pos++; return v; }, bits = (k) => { let v = 0; for (; k; k--) v = v * 2 + bit(); return v; };
  while (n < size) {
    if (pos >= end) return null; let r = 0; while (bit()) if (++r > 24) return null; if (!r) { out[n++] = bits(8); continue; }
    for (;;) { const [k, base] = (r === 1 ? NEAR : FAR)[bits(3)], back = base + bits(k + 1); if (back) { if (back > n) return null; for (let i = 0; i <= r && n < size; i++, n++) out[n] = out[n - back]; break; } let q = 11, w = 2; for (let i = 1; i < r; i++) { q += w; w *= 2; } r = q + bits(r); if (r > size) return null; }
  }
  return out;
}
const player = (mod, inst, CH) => (m) => {
  const ROW = CH * 7 + 1, PAT = ROWS * ROW;
  const C = Array.from({ length: CH }, () => ({ vol: 0, pan: 0x8000, step: 0, cur: 0, last: 0, hold: 0, vs: null, ps: null, ts: null, flip: 0, re: null, up: 0, ins: null })); let pos = 0, row = 0, speed = 15, wait = 0, over = null; const seen = new Set();
  const clamp = (x) => Math.max(0, Math.min(65535, x)), flip = (c) => { if (c.flip === 1) c.pan ^= 0xffff; else if (c.flip === 2) c.pan ^= 0x7fff; else if (c.flip === 3) c.pan ^= 0x8000; }, slide = (from, p) => { const to = (p & 255) << 8, n = (p >> 8) * speed; return n ? { d: Math.trunc((to - from) / n), n, to } : to; };
  const fx = (c, v, q) => {
    let k = q >> 16; const p = q & 0xffff; if (!q) return; if (!k) k = c.last; else c.last = k;
    if (k === 1) c.hold = p; else if (k === 4) { const s = slide(c.vol, p); if (typeof s === 'number') c.vol = s; else c.vs = s; } else if (k === 7) { const s = slide(c.pan, p); if (typeof s === 'number') c.pan = s; else c.ps = s; }
    else if (k === 8) { if (c.flip !== p) { c.flip = p; if (p === 1) c.pan = 0; else if (p === 2) c.pan = 0xffff; else if (p === 3) c.pan = 0x8000; } } else if (k === 9) { c.up = ((p & 15) - ((p >> 4) & 15)) << 8; if (!(p >> 8) && c.ins) c.vol = c.ins.vol; }
    else if (k === 10) { c.re = p ? { n: p & 255, left: p & 255, gap: p >> 8, t: (p >> 8) + 1, dec: Math.floor(c.vol / ((p & 255) + 1)) } : null; } else if (k === 11) { const x = m.v[v]; if (x.on) { x.pos += (p * 333 * c.step) / 65536; if (x.pos >= x.s.to) { if (x.s.loop) x.pos = x.s.loop[0] + (x.pos - x.s.loop[1]) % (x.s.loop[1] - x.s.loop[0]); else x.on = false; } } }
    else if (k === 12) { const f = p & 15 ? 2 ** ((p & 15) / 12) : (p >> 4) & 15 ? 2 ** (-((p >> 4) & 15) / 12) : 0, n = (p >> 8) * speed; if (f) { const to = c.step * f; if (n) c.ts = { d: (to - c.step) / n, n, to }; else c.step = to; } }
  };
  const note = (c, v) => { m.start(v, c.ins.snd, 0); m.v[v].cl = m.v[v].cr = 0; };
  const run = (o, d) => { if (!d) return [o, null]; const n = d.n - 1; return n > 0 ? [o + d.d, { ...d, n }] : [d.to, null]; };
  return { hz: TICK, tick() {
    over = null; if (--wait < 0) {
      const key = pos * 64 + row; if (seen.has(key)) { over = 'loop'; seen.clear(); } seen.add(key); const o = 0x102 + mod[2 + pos] * PAT + row * ROW;
      C.forEach((c, v) => { c.up = 0; const a = o + v * 7, n = mod[a]; if (n) { const q = inst(mod[a + 1]); c.ins = q; if (q) { c.step = PITCH[q.kind] * 2 ** ((n - 1) / 12); c.vol = q.vol; c.vs = c.ts = null; if (c.re) { c.re.left = c.re.n; c.re.t = c.re.gap + 1; c.re.dec = Math.floor(c.vol / (c.re.n + 1)); } flip(c); note(c, v); } else m.stop(v); } fx(c, v, mod.readUIntBE(a + 2, 3) >> 4); fx(c, v, mod.readUIntBE(a + 4, 3) & 0xfffff); });
      const x = mod[o + ROW - 1], q = x & 63; let next = pos; row++; if (row >= ROWS) { row = 0; next = (pos + 1) & 255; } if (x >> 6 === 1) speed = q; else if (x && x >> 6 === 0) { if (q === 1) { row = 0; next = (pos + 1) & 255; } else if (q === 2) { row = 0; next = mod.readUInt16BE(0); } } pos = next; wait = speed;
    }
    C.forEach((c, v) => {
      if (c.re && --c.re.t <= 0) { if (c.re.left-- > 0) { c.vol -= c.re.dec; if (c.ins) { flip(c); note(c, v); } c.re.t = c.re.gap; } else c.vol = 0; }
      [c.step, c.ts] = run(c.step, c.ts); [c.vol, c.vs] = run(c.vol, c.vs); [c.pan, c.ps] = run(c.pan, c.ps); if (c.up) c.vol = clamp(c.vol + c.up);
      const x = m.v[v], held = c.hold > 0; if (held) c.hold--; x.hz = held ? 1e-6 : c.step / 65536 * OUT; x.l = held ? 0 : c.vol / 65536 * (65535 - c.pan) / 65535; x.r = held ? 0 : c.vol / 65536 * c.pan / 65535;
    });
    return over;
  } };
};
export function scanBurnout(src, found) {
  const b = src.buf; if (src.kind === 'ram' || b.length < 0x10000 || b.readUInt32BE(0x2008) !== 0x3fc) return; const base = 0x2008, mods = [], maps = [], samples = new Map();
  for (let o = 0; o + 8 < b.length; o += 4) { const n = b.readInt32BE(o); if (n === 0x100) { const d = unpackSb(b, o); if (d && d.some((x) => x)) maps.push(d); } else if (n > 0x1000 && n < 0x80000) { const CH = WIDTHS.find((c) => (n - 0x102) % (ROWS * (c * 7 + 1)) === 0), d = CH && unpackSb(b, o); if (d) mods.push({ o, d, CH }); } }
  const file = (i) => { if (!samples.has(i)) { let r = null; const d = unpackSb(b, base + b.readUInt32BE(base + (i - 1) * 4)); if (d && d.length > 20) { const kind = d.readUInt32BE(0), len = Math.min(d.readUInt32BE(8), d.length - 16), loop = d.readUInt32BE(12); if (kind < 8 && len > 0) { const s = new Int8Array(len); let x = 0; for (let k = 0; k < len; k++) { x = (x + d[16 + k]) & 255; s[k] = x; } r = { kind, snd: sound(s, 0, len, loop && loop <= len ? [len - loop, len] : null) }; } } samples.set(i, r); } return samples.get(i); };
  for (const { o, d, CH } of mods) {
    const ROW = CH * 7 + 1, PAT = ROWS * ROW;
    const used = new Set(); for (let r = 0x102; r + ROW <= d.length; r += ROW) for (let c = 0; c < CH; c++) if (d[r + c * 7]) used.add(d[r + c * 7 + 1]); used.delete(0); if (!used.size) continue;
    const fit = maps.map((x) => { const has = [...x].flatMap((v, i) => (v && i ? [i] : [])); return { x, miss: [...used].filter((i) => !x[i]).length, more: has.filter((i) => !used.has(i)).length }; }).sort((p, q) => p.miss - q.miss || p.more - q.more)[0]; if (!fit) continue;
    const inst = (i) => { const q = i && fit.x[i] ? file(i) : null; return q && { ...q, vol: fit.x[i] << 8 }; }, make = player(d, inst, CH), lost = [...used].filter((i) => !inst(i)).length, pats = (d.length - 0x102) / PAT;
    found.push({ kind: 'burnout', format: `Packed ${CH}-channel tracker module`, title: '', source: src, offset: o, size: d.length, confidence: 'certain', playable: lost < used.size, ext: '.sbm', original: () => d, duration: measure(make, CH).seconds, note: `${pats} patterns, ${used.size} instruments.${lost ? ` ${lost} of them were not found.` : ''} The original file is the unpacked module.`, render: async (k = {}) => playTicks(make, CH, k) });
  }
}
