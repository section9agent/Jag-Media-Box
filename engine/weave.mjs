// Two songs woven into one CD track. Read at double speed, the left samples carry one stereo song and the right
// samples another: left word = A-left, A-right, A-left... Played as an ordinary CD each ear gets a song at half speed.
/** Measure 16-bit little-endian stereo sound. Returns {woven, pairing: 'ears' | 'frames', phase, sure} or null when it can't tell. */
export function measure(b) {
  const n = Math.floor(b.length / 4) - 4; if (n < 2000) return null; const w = (i) => b.readInt16LE(i * 2);
  if (b.subarray(0, b.length - 64).equals(b.subarray(64))) return null;      // a label or filler repeated over and over
  let one = 0, two = 0, even = 0, odd = 0, loud = 0; const c = { ears: [0, 0, 0, 0, 0], frames: [0, 0, 0, 0, 0] };
  const corr = (s, x, y) => { s[0] += x * y; s[1] += x * x; s[2] += y * y; };
  for (let f = 0; f + 4 < n; f += 2) for (let e = 0; e < 2; e++) {
    const a = w(f * 2 + e), z = w((f + 1) * 2 + e), a2 = w((f + 2) * 2 + e), z2 = w((f + 3) * 2 + e), d = Math.abs(z - a), g = Math.abs(a2 - z);
    even += d; odd += g; one += d + g; two += Math.abs(a2 - a) + Math.abs(z2 - z); loud += Math.abs(a);
    corr(c.ears, a, z); if (!e) { corr(c.frames, w(f * 2), w(f * 2 + 1)); corr(c.frames, w((f + 1) * 2), w((f + 1) * 2 + 1)); }
  }
  if (loud / n < 60 || one + two < loud * 0.004) return null;
  const r = (s) => s[0] / Math.sqrt(s[1] * s[2] + 1);
  // In ordinary sound a sample is nearer to its neighbour than to the one after, and even and odd steps are alike.
  const jump = one / (two + 1), tilt = Math.min(even, odd) / (Math.max(even, odd) + 1); const smooth = two / (loud * 2 + 1), woven = smooth < 0.9 && (jump > 1.15 || tilt < 0.8);
  return { woven, pairing: tilt < 0.8 || r(c.ears) > r(c.frames) ? 'ears' : 'frames', phase: odd < even ? 1 : 0, smooth, jump, tilt, sure: jump > 1.5 || tilt < 0.6 };
}
/** Look at many spots of a track. read(from, count) gives sectors. */
export function detect(read, sectors) {
  if (sectors < 150) return null;
  const v = []; for (let i = 0; i < 24; i++) { const m = measure(read(Math.floor(Math.max(0, sectors - 6) * (i + 0.5) / 24), 6)); if (m) v.push(m); }
  const yes = v.filter((x) => x.woven); if (v.length < 3 || yes.length < v.length * 0.7) return null;
  const most = (k, x) => yes.filter((m) => m[k] === x).length * 2 >= yes.length;
  return { pairing: most('pairing', 'ears') ? 'ears' : 'frames', phase: most('phase', 1) ? 1 : 0, sure: yes.filter((x) => x.sure).length > yes.length / 2 };
}
/** Pull song 0 or 1 out as normal-speed stereo. */
export function untangle(b, song, { pairing = 'ears', phase = 0 } = {}) {
  const n = Math.floor((b.length / 2 - phase * 2) / 4), out = new Int16Array(n * 2), at = pairing === 'ears' ? [song, song + 2] : [song * 2, song * 2 + 1], p0 = pairing === 'ears' ? phase * 2 : 0;
  for (let i = 0; i < n; i++) { out[i * 2] = b.readInt16LE((p0 + i * 4 + at[0]) * 2); out[i * 2 + 1] = b.readInt16LE((p0 + i * 4 + at[1]) * 2); }
  return out;
}
