// Jaguar Doom keeps its songs in a WAD: a stream of tiny commands that start 8-bit samples at given pitches.
import { clamp16 } from '../util.mjs';
const RATE = 22050;
export function readWad(b, o) {
  // Doom writes its numbers high byte first; Wolfenstein 3D left them low byte first.
  const le = b.readUInt32BE(o + 4) > 20000, u32 = (p) => (le ? b.readUInt32LE(p) : b.readUInt32BE(p)), n = u32(o + 4), dir = u32(o + 8); if (!n || n > 20000 || o + dir + n * 16 > b.length) return null;
  const lumps = [];
  for (let i = 0; i < n; i++) {
    const p = o + dir + i * 16, raw = Buffer.from(b.subarray(p + 8, p + 16)), packed = !!(raw[0] & 128); raw[0] &= 127;
    lumps.push({ pos: o + u32(p), size: u32(p + 4), name: raw.toString('latin1').replace(/\0.*$/s, '').toUpperCase(), packed, le });
  }
  return { le, start: o, end: o + dir + n * 16, lumps };
}
export function lumpData(b, l) {
  if (!l.packed) return b.subarray(l.pos, l.pos + l.size);
  const out = Buffer.alloc(l.size); let p = l.pos, q = 0, bits = 0, cnt = 0;
  while (q < l.size && p < b.length) {
    if (!cnt) { bits = b[p++]; cnt = 8; }
    if (bits & 1) { const x = b[p++], y = b[p++], back = ((x << 4) | (y >> 4)) + (l.le ? 0 : 1), len = (y & 15) + 1; if (len === 1) break; for (let i = 0; i < len && q < l.size; i++, q++) out[q] = out[q - back]; }
    else out[q++] = b[p++];
    bits >>= 1; cnt--;
  }
  return out;
}
export function instruments(b, wad) {
  const a = wad.lumps.findIndex((l) => l.name === 'INSTSTRT'), z = wad.lumps.findIndex((l) => l.name === 'INSTEND'), out = new Map(); if (a < 0 || z < 0) return out;
  for (let i = a; i < z; i++) { const l = wad.lumps[i], m = /^(.)(\d\d\d)/.exec(l.name); if (!m || l.size < 28) continue; const d = lumpData(b, l), g = (k) => d.readUInt32BE(k * 4); out.set(+m[2] + (m[1] === 'P' ? 128 : 0), { name: l.name, samples: g(0), ls: g(1), le: g(2), loop: !!(g(3) & 2), data: d.subarray(28) }); }
  return out;
}
/** Walk the command stream; null if it isn't one. */
export function commands(s) {
  const out = []; let p = 0;
  while (p < s.length) {
    const delay = s[p++]; if (p >= s.length) { out.push({ delay }); break; }
    const c = s[p++], op = c >> 4, ch = c & 15, e = { delay, op, ch };
    if (op === 1) { e.ins = s[p]; e.vol = s[p + 1]; e.step = (s[p + 3] << 16) | (s[p + 4] << 8) | s[p + 5]; p += 6; if (ch > 9) return null; }
    else if (op === 3) { e.spc = s.length >= p + 4 ? s.readUInt32BE(p) : 0; p += 4; } else if (op === 4) { e.vol = s[p]; p += 2; }
    else if (op === 5) { e.step = (s[p] << 16) | (s[p + 1] << 8) | s[p + 2]; p += 3; } else if (op !== 0 && op !== 2) return null;
    if (p > s.length + 6) return null; out.push(e);
  }
  return out;
}
export function render(cmds, ins, { maxSeconds = 900, loops = 1 } = {}) {
  let spc = 0, len = 0; for (const e of cmds) { len += e.delay * spc; if (e.op === 3) spc = e.spc; }
  const total = Math.min(maxSeconds * RATE, len * loops + RATE), mix = new Float64Array(total), ch = Array.from({ length: 10 }, () => null); let t = 0, missing = new Set(); spc = 0;
  const paint = (n) => {
    const end = Math.min(total, t + n);
    for (let k = 0; k < 10; k++) {
      const c = ch[k]; if (!c) continue; const d = c.i.data, lim = c.i.loop ? c.i.le : c.i.samples, span = c.i.le - c.i.ls;
      for (let q = t; q < end; q++) { let j = c.pos | 0; if (j >= lim) { if (c.i.loop && span > 0) { c.pos -= span * Math.ceil((c.pos - lim + 1) / span); j = c.pos | 0; } else { ch[k] = null; break; } } mix[q] += ((d[j] ?? 128) - 128) * c.vol; c.pos += c.step; }
    }
    t = end;
  };
  for (let l = 0; l < loops; l++) for (const e of cmds) {
    paint(e.delay * spc); if (t >= total) break;
    if (e.op === 3) spc = e.spc; else if (e.op === 2) ch[e.ch] = null;
    else if (e.op === 1) { const i = ins.get(e.ins); if (!i) { missing.add(e.ins); ch[e.ch] = null; } else ch[e.ch] = { i, pos: 0, step: e.step / 65536, vol: e.vol }; }
    else if (e.op === 4 && ch[e.ch]) ch[e.ch].vol = e.vol; else if (e.op === 5 && ch[e.ch]) ch[e.ch].step = e.step / 65536;
  }
  paint(RATE); let pk = 1; for (const x of mix) pk = Math.max(pk, Math.abs(x)); const g = 28000 / pk, pcm = new Int16Array(total); for (let i = 0; i < total; i++) pcm[i] = clamp16(mix[i] * g);
  return { rate: RATE, channels: 1, pcm, missing: [...missing] };
}
export const songSeconds = (cmds) => { let spc = 0, len = 0; for (const e of cmds) { len += e.delay * spc; if (e.op === 3) spc = e.spc; } return len / RATE; };
