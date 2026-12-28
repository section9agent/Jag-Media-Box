// Plays scores made for Atari's FULSYN DSP synth. Written from the behaviour of the synth, module by module,
// with the same fixed-point arithmetic, so rounding and overflow come out as they would on the console.
import { s16, MASTER_CLOCK, sclkRate, clamp16 } from '../util.mjs';

export const TYPES = { 4: 'FM with envelope', 8: 'simple FM', 12: '16-bit sample', 16: 'complex FM', 20: 'wavetable', 24: 'waveform', 28: '8-bit sample', 32: 'squared sample', 36: 'waveform with slopes', 40: '16-bit sample with envelope', 44: 'squared sample with envelope', 48: 'fast squared sample' };
export const SAMPLED = new Set([12, 28, 32, 40, 44, 48]);
const mul = (a, b) => Math.imul(s16(a), s16(b));          // IMULT: signed 16 x 16
const umul = (a, b) => ((a & 0xffff) * (b & 0xffff)) >>> 0; // MULT: unsigned 16 x 16
const sq = (b) => { const v = b & 127; return b & 128 ? -v * v : v * v; };
const LOOP = 0x80000000, REL = 0x40000000, MASK = 0x7fffff;

/** regions: [{start, buf}] : where each Jaguar address can be read from */
export class Memory {
  constructor(regions) { this.r = regions; this.c = regions[0]; }
  at(a, n = 1) {
    a >>>= 0; let c = this.c;
    if (!(a >= c.start && a + n <= c.start + c.buf.length)) { c = this.r.find((x) => a >= x.start && a + n <= x.start + x.buf.length); if (!c) return -1; this.c = c; }
    return a - c.start;
  }
  has(a, n = 1) { return this.at(a, n) >= 0; }
  u8(a) { const o = this.at(a); return o < 0 ? 0 : this.c.buf[o]; }
  s16(a) { const o = this.at(a, 2); return o < 0 ? 0 : this.c.buf.readInt16BE(o); }
  s32(a) { const o = this.at(a, 4); return o < 0 ? 0 : this.c.buf.readInt32BE(o); }
}
export const timerRate = (pre, div) => MASTER_CLOCK / ((pre + 1) * (div + 1));

/**
 * song = {events: Uint32Array (time, event, time, event...), patches: Int32Array[] (20 longs each), mem: Memory,
 *         tick: timer rate in Hz, sclk, loops, maxSeconds}
 */
export function render(song) {
  const { patches, mem } = song, ev = Uint32Array.from(song.events), rate = sclkRate(song.sclk ?? 19), tick = song.tick, vol = song.volume ?? 0x7fff;
  const V = Array.from({ length: 8 }, () => { const v = new Int32Array(20); v[0] = -4; return v; });
  const volBase = new Int32Array(8), pitchBase = new Int32Array(8), P = patches.map((p) => Int32Array.from(p));
  const cap = Math.ceil((song.maxSeconds ?? 600) * rate), missing = new Set();
  let out = new Int16Array(Math.min(cap, Math.ceil(rate * 60)) * 2), n = 0, time = 0, p = 0, acc = 0, loops = 0, tail = -1;
  const wave = (base, pos) => {                       // 128-entry table with linear interpolation
    const i = (pos >>> 16) & 127, f = (pos >>> 8) & 255, a = mem.s32(base + i * 4), b = mem.s32(base + ((i + 1) & 127) * 4);
    return (mul(a, 255 - f) + mul(b, f)) >> 8;
  };
  const env = (base, pos) => { const i = pos >>> 16, f = (pos >>> 8) & 255; return (mul(mem.s32(base + i * 4), 255 - f) + mul(mem.s32(base + i * 4 + 4), f)) >> 8; };
  const slope = (v, amp, ptr, rel, cur, slp, dst) => {  // slope/destination envelope: returns level, or -1 when the voice ended
    if (!(v[amp] & REL) && !(v[amp] & LOOP)) { v[amp] |= REL; v[slp] = v[rel]; v[dst] = 0; }
    let x = (v[cur] + v[slp]) | 0;
    if (((v[dst] - (x >> 15)) ^ v[slp]) < 0) {
      if (v[amp] & REL) { v[0] = -4; return -1; }
      x = v[dst] << 15; v[ptr] += 8; v[slp] = mem.s32(v[ptr]); v[dst] = mem.s32(v[ptr] + 4);
    }
    v[cur] = x; return x >>> 15;
  };
  let L, R;
  const pan = (v, x) => { R += mul(x, v[19]); L += mul(x, 0x7fff - v[19]); };
  const sampler = (v) => {
    const t = v[0]; let pos = (v[6] + v[3]) | 0;
    if (t === 48) { if (v[8] - pos < 0) { v[0] = -4; return; } v[6] = pos; pan(v, mul(sq(mem.u8(v[2] + (pos >>> 8))), v[1]) >> 15); return; }
    if (v[4] - pos < 0) { if (v[1] & LOOP) pos -= v[5]; else if (t < 40) { v[0] = -4; return; } else pos -= v[5]; }
    v[6] = pos;
    const i = pos >>> 8, f = pos & 255, a = v[2]; let x;
    if (t === 12 || t === 40) x = (mul(mem.s16(a + i * 2), 255 - f) + mul(mem.s16(a + i * 2 + 2), f)) >> 8;
    else if (t === 28) x = (mul(mem.u8(a + i) << 8, 255 - f) + mul(mem.u8(a + i + 1) << 8, f)) >> 8;
    else x = (mul(sq(mem.u8(a + i)), 255 - f) + mul(sq(mem.u8(a + i + 1)), f)) >> 7;
    if (t >= 40) { const e = slope(v, 1, 9, 10, 11, 12, 13); if (e < 0) return; x = mul(e, x) >> 15; }
    pan(v, mul(v[1], x) >> 15);
  };
  const voice = (v) => {
    switch (v[0]) {
      case 12: case 28: case 32: case 40: case 44: case 48: sampler(v); return;
      case 4: {
        const pos = (v[3] + v[4] + v[5]) & MASK; v[3] = pos; const fp = (v[7] + v[8]) & MASK; v[7] = fp;
        let e = (v[14] + v[11]) | 0;
        if (v[12] - e < 0) { if (v[6] & LOOP) e -= v[13]; else { v[0] = -4; return; } }
        v[14] = e; const lev = env(v[10], e), w = mul(mul(wave(v[1], pos), v[6]) >> 15, lev) >> 15;
        v[5] = mul(((mul(lev, v[16]) >> 15) + v[9]) | 0, mem.s32(v[2] + (fp >>> 16) * 4)) >> 7; pan(v, w); return;
      }
      case 8: {
        const pos = (v[3] + v[4] + v[5]) & MASK; v[3] = pos; const fp = (v[7] + v[8]) & MASK; v[7] = fp;
        v[5] = mul(v[9], mem.s32(v[2] + (fp >>> 16) * 4)) >> 7; pan(v, mul(wave(v[1], pos), v[6]) >> 15); return;
      }
      case 16: {
        const old = v[15] >>> 16; v[15] = (v[15] + v[16]) & MASK; v[12] = (v[12] + v[13]) & MASK;
        v[3] = (v[3] + v[4] + v[5]) & MASK; v[7] = (v[7] + v[8] + v[10]) & MASK;
        const x = mul(wave(v[1], v[3]), v[6]) >> 15, m = v[18], a = mem.s32(m + (v[7] >>> 16) * 4), b = mem.s32(m + (v[12] >>> 16) * 4), c = mem.s32(m + (old & 127) * 4);
        const k = (v[9] + v[11]) | 0; v[5] = mul(k, a) >> 7; v[10] = mul(v[17], c) >> 7; v[11] = mul(v[14], b) >> 15; pan(v, x); return;
      }
      case 24: {
        v[3] = (v[3] + v[4]) & MASK; let e = (v[5] + v[7]) | 0;
        if (v[8] - e < 0) { if (v[6] & LOOP) e -= v[9]; else { v[0] = -4; return; } }
        v[5] = e; pan(v, mul(mul(wave(v[1], v[3]), v[6]) >> 15, env(v[2], e)) >> 15); return;
      }
      case 36: {
        v[3] = (v[3] + v[4]) & MASK; const x = wave(v[1], v[3]), e = slope(v, 6, 5, 2, 7, 8, 9); if (e < 0) return;
        pan(v, mul(mul(e, x) >> 15, v[6]) >> 15); return;
      }
      case 20: missing.add(20); return;
    }
  };
  const isS = (t) => SAMPLED.has(t), pitchAt = (t) => (isS(t) ? 3 : t === 20 ? 2 : 4), volAt = (t) => (isS(t) || t === 20 ? 1 : 6);
  const step = () => {                                // one timer interrupt: at most one score event
    time++; if (p * 2 + 1 >= ev.length) return tail < 0 ? 'end' : null;
    if (ev[p * 2] === 0x7fffffff) return 'end';
    if (ev[p * 2] >= time) return null;
    const e = ev[p * 2 + 1]; p++; const vi = (e >>> 26) & 7, v = V[vi];
    if (e & LOOP) {
      if (v[0] !== -4) { v[0] = -4; p--; return null; }   // steal the voice now, start the note on the next tick
      const src = P[(e >>> 21) & 31]; if (!src) return null;
      const f = (e >>> 7) & 0x3fff, a = mul(vol, (e & 127) << 6) >> 15; if (a) volBase[vi] = a;
      v.set(src); const t = v[0]; pitchBase[vi] = f;
      const vo = volAt(t), po = pitchAt(t), fl = v[vo] & (t === 24 || t === 36 ? 0xc0000000 : t === 8 || t === 4 || isS(t) ? LOOP : 0);
      v[vo] = (umul(v[vo], a) >>> 8) | fl; v[po] = isS(t) ? umul(v[po], f) >>> 12 : umul(v[po], f) >>> 4;
      if (t === 4 || t === 8) { if (v[9 - 1] & LOOP) v[8] = umul(v[8], f); }
      if (t === 16) for (const k of [8, 13, 16]) if (v[k] & LOOP) v[k] = umul(v[k], f);
      return null;
    }
    const type = e >>> 29;
    if (type === 0) {
      const t = v[0];
      if (t === 4) { v[6] &= ~LOOP; v[12] = v[15]; } else if (t === 24 || t === 36) { v[6] &= ~LOOP; v[8] = t === 24 ? v[10] : v[8]; }
      else if (isS(t)) { v[1] &= ~LOOP; v[4] = v[8]; } else v[0] = -4;
      return null;
    }
    if (type === 3) {
      if (e & 0x10000000) { if (++loops >= (song.loops ?? 1)) return 'end'; }
      else {
        if (!(e & 15)) { ev[(p - 1) * 2 + 1] = (e & ~15) | ((e >>> 4) & 15); return null; }
        ev[(p - 1) * 2 + 1] = e - 1;
      }
      p += ((e << 4) >> 12); if (p < 0) p = 0; time = ev[p * 2]; return null;
    }
    if (type === 2) {
      const c = (e >>> 15) & 31, x = e & 0x7fff, base = e & 0x100000, t = base ? P[(e >>> 21) & 31] : v; if (!t) return null;
      const ty = t[0]; if (ty <= 0) return null;
      if (c === 9) t[pitchAt(ty)] = base ? x : isS(ty) ? umul(x, pitchBase[vi]) >>> 12 : umul(x, pitchBase[vi]) >>> 4;
      if (c === 7) { const k = volAt(ty); t[k] = (base ? x : umul(x, volBase[vi]) >>> 8) | (t[k] & 0xc0000000); }
      if (c === 10) t[19] = (x << 8) - 1;
    }
    return null;
  };
  while (n < cap) {
    acc += tick;
    while (acc >= rate) { acc -= rate; if (tail < 0 && step() === 'end') tail = Math.round(rate * 2.5); }
    if (tail === 0) break; if (tail > 0) { tail--; if (V.every((v) => v[0] === -4)) tail = Math.min(tail, 200); }
    L = 0; R = 0; for (const v of V) if (v[0] > 0) voice(v);
    if (n * 2 + 2 > out.length) { const o = new Int16Array(out.length * 2); o.set(out); out = o; }
    out[n * 2] = clamp16(mul(vol, L >> 15) >> 15); out[n * 2 + 1] = clamp16(mul(vol, R >> 15) >> 15); n++;
  }
  return { rate: Math.round(rate), channels: 2, pcm: out.slice(0, n * 2), missing: [...missing].map((t) => TYPES[t]) };
}

const vlq = (n) => { const o = [n & 127]; while ((n >>>= 7)) o.unshift((n & 127) | 128); return o; };
/** The score as a MIDI file: right notes and timing; the instruments are the Jaguar's own and don't travel. */
export function toMidi(song) {
  const ev = song.events, rate = sclkRate(song.sclk ?? 19), ppq = Math.max(24, Math.min(32767, Math.round(song.tick / 2))), trk = [], on = new Array(8).fill(null);
  let last = 0; const put = (t, ...b) => { trk.push(...vlq(Math.max(0, t - last)), ...b); last = Math.max(last, t); };
  put(0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20);              // 120 bpm: a carrier for exact timing, not the tune's musical tempo
  let t = 0;
  for (let i = 0; i + 1 < ev.length && ev[i] !== 0x7fffffff; i += 2) {
    t = ev[i]; const e = ev[i + 1], v = (e >>> 26) & 7;
    if (e & LOOP) {
      if (on[v]) put(t, 0x80 | on[v][0], on[v][1], 0);
      const f = (e >>> 7) & 0x3fff, note = Math.round(69 + 12 * Math.log2((f * rate / 32768) / 440)); on[v] = null;
      if (f && note >= 0 && note < 128 && (e & 127)) { on[v] = [((e >>> 21) & 31) % 16, note]; put(t, 0x90 | on[v][0], note, e & 127); }
    } else if (e >>> 29 === 0 && on[v]) { put(t, 0x80 | on[v][0], on[v][1], 0); on[v] = null; }
  }
  for (const x of on) if (x) put(t, 0x80 | x[0], x[1], 0);
  trk.push(0, 0xff, 0x2f, 0);
  const h = Buffer.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, ppq >> 8, ppq & 255, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 0]); h.writeUInt32BE(trk.length, 18);
  return Buffer.concat([h, Buffer.from(trk)]);
}
