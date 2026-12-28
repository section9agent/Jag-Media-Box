// A small sampler shared by the players of games that bring their own music format: voices that play 8 or 16 bit samples at a given speed and loudness.
import { clamp16 } from '../util.mjs';
export const RATE = 44100;
/** One sound: data is an Int8Array or Int16Array; loop [from, to) in samples, or none. */
export const sound = (data, from = 0, to = data.length, loop = null) => ({ data, from, to, loop: loop && loop[1] > loop[0] ? loop : null, unit: data instanceof Int8Array ? 256 : 1 });
export class Mixer {
  constructor(voices, { deaf = false } = {}) { this.v = Array.from({ length: voices }, () => ({ on: false, s: null, pos: 0, hz: 0, l: 0, r: 0, cl: 0, cr: 0 })); this.deaf = deaf; }
  start(i, s, hz, at = 0) { const v = this.v[i]; v.s = s; v.pos = s.from + at; if (hz !== undefined) v.hz = hz; v.on = !!s && v.pos < s.to; }
  stop(i) { this.v[i].on = false; }
  mix(A, n) {
    if (this.deaf) return;
    for (const v of this.v) {
      if (!v.on || !v.s) continue; const { data, unit, loop } = v.s, step = v.hz / RATE, end = loop ? loop[1] : v.s.to, back = loop ? loop[1] - loop[0] : 0; let p = v.pos;
      if (!(step > 0)) continue;
      for (let i = 0; i < n; i++) {
        v.cl += (v.l - v.cl) * 0.02; v.cr += (v.r - v.cr) * 0.02;                                        // half a millisecond of glide keeps volume changes from clicking
        const k = p | 0, a = data[k], b = k + 1 < end ? data[k + 1] : loop ? data[loop[0]] : a, x = (a + (b - a) * (p - k)) * unit;
        A[i * 2] += x * v.cl; A[i * 2 + 1] += x * v.cr; p += step;
        if (p >= end) { if (!back) { v.on = false; break; } p = loop[0] + (p - end) % back; }
      }
      v.pos = p;
    }
  }
}
/** make(mixer) gives { hz, tick() }: tick returns 'loop' when the song starts over, 'end' when it is done. */
export function playTicks(make, voices, { maxSeconds = 600, loops = 1, tail = 1.5 } = {}) {
  const m = new Mixer(voices), s = make(m), parts = []; let t = 0, frames = 0, round = 0, left = Infinity;
  while (frames < maxSeconds * RATE && left > 0) {
    const r = left === Infinity ? s.tick() : null; if (r === 'end') left = tail; if (r === 'loop' && ++round >= loops) { left = tail; if (s.release) s.release(); else for (const v of m.v) if (v.s?.loop) v.l = v.r = 0; }
    t += RATE / s.hz; const n = Math.floor(t - frames), out = new Float32Array(n * 2); m.mix(out, n); parts.push(out); frames += n; if (left !== Infinity) { left -= n / RATE; if (!m.v.some((v) => v.on && (v.l || v.r))) break; }
  }
  let pk = 1; for (const p of parts) for (const x of p) { if (x > pk) pk = x; else if (-x > pk) pk = -x; } const g = 28000 / pk, pcm = new Int16Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of parts) for (const x of p) pcm[o++] = clamp16(x * g); return { rate: RATE, channels: 2, pcm };
}
/** How long the song lasts before it starts over, without making any sound. */
export function measure(make, voices, max = 1200) { const m = new Mixer(voices, { deaf: true }), s = make(m); let t = 0, r = null; while (t < max && !(r = s.tick())) t += 1 / s.hz; return { seconds: t, how: r }; }
