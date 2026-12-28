// Raw sound: decoding by description, and guessing whether unlabelled bytes are sound at all.
import { roughness, leaps } from './util.mjs';
const sq = (x) => { const v = x & 127; return (x & 128 ? -2 : 2) * v * v; };
export const FORMATS = {
  s16be: { bytes: 2, text: '16-bit', get: (b, p) => b.readInt16BE(p) }, s16le: { bytes: 2, text: '16-bit, byte-swapped', get: (b, p) => b.readInt16LE(p) },
  s8: { bytes: 1, text: '8-bit', get: (b, p) => b.readInt8(p) << 8 }, u8: { bytes: 1, text: '8-bit unsigned', get: (b, p) => (b[p] - 128) << 8 }, sq8: { bytes: 1, text: "8-bit in Atari's squared format", get: (b, p) => sq(b[p]) },
};
export function decode(b, fmt, channels, rate, max = Infinity) {
  const f = FORMATS[fmt], n = Math.min(Math.floor(b.length / f.bytes), Math.floor(max * rate) * channels), pcm = new Int16Array(n - (n % channels));
  for (let i = 0; i < pcm.length; i++) pcm[i] = f.get(b, i * f.bytes);
  return { rate, channels, pcm };
}
/** What kind of sound does this block look like? null = doesn't look like sound. */
export function classify(b, o, n) {
  const st = (fmt, step) => {                                 // stereo: both channels have to look like sound
    if (step === 1) return one(fmt, 1, 0); const l = one(fmt, 2, 0), r = one(fmt, 2, 1); return l.quiet ? r : r.quiet ? l : l.r > r.r ? l : r;
  };
  const one = (fmt, step, at) => {
    const f = FORMATS[fmt], m = Math.min(700, Math.floor(n / f.bytes / step) - 2); let mean = 0, abs = 0;
    for (let i = 0; i < m; i++) { const v = f.get(b, o + (i * step + at) * f.bytes); mean += v; abs += Math.abs(v); }
    if (abs / m < 60) return { quiet: true };
    if (Math.abs(mean) > abs * 0.6) return { r: 9 };        // sound swings around zero; pictures and tables don't
    let r = roughness((i) => f.get(b, o + (i * step + at) * f.bytes), m); return { r: r ?? 9, abs: abs / m };
  };
  const a = st('s8', 1), u = st('u8', 1), q = st('sq8', 1), w = st('s16be', 1), l = st('s16le', 1);
  if (w.quiet && a.quiet) return { fmt: 'quiet' };
  const c = [];
  for (const [fmt, x] of [['s8', a], ['u8', u], ['sq8', q], ['s16be', w], ['s16le', l]]) {
    if (x.quiet) continue; c.push({ fmt, ch: 1, r: x.r }); const y = st(fmt, 2); if (!y.quiet) c.push({ fmt, ch: 2, r: y.r });
  }
  if (!c.length) return null;
  // Bytes of an 8-bit sound also look smooth when read as 16-bit, never the other way round, so 8-bit wins ties.
  const eight = c.filter((x) => FORMATS[x.fmt].bytes === 1 && x.r < 0.42).sort((x, y) => x.r - y.r), wide = c.filter((x) => FORMATS[x.fmt].bytes === 2 && x.r < 0.5).sort((x, y) => x.r - y.r);
  if (eight.length > 1 && eight.some((x) => x.fmt !== eight[0].fmt)) {   // which 8-bit reading? the wrong ones leap at every zero crossing
    const k = Math.min(1400, n - 1), g = Object.fromEntries(['s8', 'u8', 'sq8'].map((f) => [f, Math.min(leaps((i) => FORMATS[f].get(b, o + i), k) ?? 9, leaps((i) => FORMATS[f].get(b, o + i * 2), k >> 1) ?? 9)])), top = eight.reduce((x, y) => (g[y.fmt] < g[x.fmt] ? y : x)).fmt; eight.sort((x, y) => (y.fmt === top) - (x.fmt === top) || x.r - y.r);
  }
  const pick = eight.length && (!wide.length || eight[0].r < 0.42) ? eight : wide; if (!pick.length) return null;
  const best = pick[0], mono = pick.find((x) => x.fmt === best.fmt && x.ch === 1);
  return best.ch === 2 && mono && best.r > mono.r * 0.55 ? mono : best;   // skipping every other sample alone roughens mono, so demand a clear win
}
const quietAt = (b, o, n) => { for (let i = 0; i < n; i++) if (b[o + i] > 2 && b[o + i] < 254) return false; return true; };
/** Pictures can be as smooth as sound, but they repeat at one fixed distance: the width of a row. Music doesn't. */
export function looksLikePicture(b, r) {
  if (r.pieces) { const c = Buffer.concat(r.pieces.map(([a, z]) => b.subarray(a, z))); return looksLikePicture(c, { start: 0, end: c.length, fmt: r.fmt, need: 0.33 }); }
  const seen = new Map(), le = r.fmt === 's16le', need = r.need || 0.5; let n = 0;
  for (let k = 0; k < 16; k++) {
    const N = 6000, o = (r.start + Math.floor((r.end - r.start - N * 2) * (k + 0.5) / 16)) & ~1; if (o < r.start) return false;
    const x = new Float32Array(N); let m = 0; for (let i = 0; i < N; i++) m += (x[i] = le ? b.readInt16LE(o + i * 2) : b.readUInt16BE(o + i * 2)); m /= N; let e = 0; for (let i = 0; i < N; i++) { x[i] -= m; e += x[i] * x[i]; } if (!e) continue; n++;
    let best = 0, at = 0, dip = false, low = 9; for (let lag = 16; lag <= 1024; lag++) { let c = 0; for (let i = 0; i < 2400; i++) c += x[i] * x[i + lag]; let e1 = 0; c /= e * 2400 / N; low = Math.min(low, c); if (c < 0.3 || c > low + 0.12) dip = true; if (dip && c > best) { best = c; at = lag; } }
    if (best > need) seen.set(at, (seen.get(at) || 0) + 1);
  }
  return n > 6 && [...seen.keys()].some((k) => k >= 64 && [...seen].reduce((s, [j, c]) => s + (j > k / 2 && Math.abs(j - k * Math.round(j / k)) < 3 ? c : 0), 0) >= n * 0.6);
}
/** Long stretches that behave like sound. Returns [{start, end, fmt, ch, pieces?}] */
export function findSound(b, { from = 0, to = b.length, block = 4096, skip = [], minBytes = 96 * 1024 } = {}) {
  const runs = []; let cur = null; const vote = (c, x) => { const k = x.fmt + x.ch; c.v.set(k, (c.v.get(k) || 0) + 1); };
  const end = (o) => { if (cur && cur.v.size) { const [k, n] = [...cur.v].sort((x, y) => y[1] - x[1])[0]; if (n >= cur.n * 0.6) runs.push({ start: cur.s, end: cur.last, fmt: k.slice(0, -1), ch: +k.slice(-1), sure: n / cur.n }); } cur = null; };
  let sk = 0; const S = [...skip].sort((x, y) => x[0] - y[0]);
  for (let o = from; o + block <= to; o += block) {
    while (sk < S.length && S[sk][1] <= o) sk++; if (sk < S.length && S[sk][0] < o + block) { end(o); continue; }
    const x = classify(b, o, block);
    if (!x) { if (cur && ++cur.miss > 1) end(o); continue; }
    if (x.fmt === 'quiet') { if (cur && ++cur.q > 200) end(o); continue; }
    if (!cur) cur = { s: o, v: new Map(), n: 0, miss: 0, q: 0 }; cur.miss = 0; cur.q = 0; cur.n++; vote(cur, x); cur.last = o + block;
  }
  end(to);
  // The blocks are coarse. Walk each edge outwards in small steps while the sound carries on.
  for (const r of runs) {
    const st = FORMATS[r.fmt], step = 256, fine = (o) => { const z = st.bytes * r.ch; let x = 9; for (let c = 0; c < r.ch; c++) { const g = leaps((i) => st.get(b, o + i * z + c * st.bytes), Math.floor(step / z)); x = c ? Math.max(x, g ?? 0) : g ?? 0; } return x < 0.55; };
    const lim = (o) => S.some(([a, z]) => o < z && o + step > a); while (r.start - step >= from && !lim(r.start - step) && fine(r.start - step)) r.start -= step; while (r.end + step <= to && !lim(r.end) && fine(r.end)) r.end += step;
    while (r.end - r.start > block && !fine(r.start) && !quietAt(b, r.start, step)) r.start += step; while (r.end - r.start > block && !fine(r.end - step) && !quietAt(b, r.end - step, step)) r.end -= step;
  }
  for (let i = 1; i < runs.length; i++) { const p = runs[i - 1], r = runs[i]; if (r.start > p.end) continue; if (r.fmt === p.fmt && r.ch === p.ch) { p.end = Math.max(p.end, r.end); runs.splice(i--, 1); } else r.start = p.end; }
  // Interleaved streams: many short pieces of one kind at a steady beat.
  const out = [], used = new Set();
  for (let i = 0; i < runs.length; i++) {
    if (used.has(i)) continue; const g = [i]; let j = i;
    for (let k = i + 1; k < runs.length && runs[k].start - runs[j].end < 512 * 1024; k++) if (runs[k].fmt === runs[i].fmt && runs[k].ch === runs[i].ch) { g.push(k); j = k; }
    if (g.length >= 6) {
      const gaps = g.slice(1).map((k, n) => runs[k].start - runs[g[n]].start).sort((x, y) => x - y), mid = gaps[gaps.length >> 1], steady = gaps.filter((x) => Math.abs(x - mid) <= mid * 0.35).length / gaps.length;
      const bytes = g.reduce((s, k) => s + runs[k].end - runs[k].start, 0);
      if (steady > 0.6 && bytes >= minBytes) { g.forEach((k) => used.add(k)); out.push({ start: runs[i].start, end: runs[j].end, fmt: runs[i].fmt, ch: runs[i].ch, pieces: g.map((k) => [runs[k].start, runs[k].end]) }); continue; }
    }
    const r = runs[i]; if (r.end - r.start >= minBytes) out.push(r);
  }
  return out;
}
