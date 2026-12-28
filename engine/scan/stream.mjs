// Several songs streamed side by side off a Jaguar CD (Blue Lightning). The disc is read at double speed, 352,800
// bytes a second. Every 16 bytes are one moment at 22,050 Hz: a mark (80 01), then seven stereo pairs of single bytes.
//   pair 1, 2 and 4 = three songs, pair 3 and 5 = four mono sound effects going round and round, pair 6 and 7 = empty.
// A byte is a signed number; the player multiplies it by its own size, so quiet parts keep more detail. The high byte
// goes to the right speaker. A fresh block starts every megabyte with 64 equal bytes that the player waits out.
import crypto from 'node:crypto';
const MARK = 0x8001, RATE = 22050, SONGS = [1, 2, 4], FX = [3, 5];
const big = (v) => (v * Math.abs(v) * 2);
const at = (b, o) => b[o] === 0x80 && b[o + 1] === 0x01;
/** Stretches of marked frames in a track: [{start, end, frames}] with small breaks bridged. */
export function findStreams(b) {
  const out = [];
  for (let o = 0; o + 1024 < b.length; o += 65536) {              // look now and then, then walk to both ends
    let p = -1; for (let k = 0; k < 16 && p < 0; k++) { let ok = true; for (let j = 0; ok && j < 32; j++) ok = at(b, o + k + j * 16); if (ok) p = o + k; }
    if (p < 0) continue;
    let s = p, e = p, gap = 0, frames = 0; const low = out.length ? out.at(-1).end : 0;
    for (let q = p - 16; q >= low && gap < 16; q -= 16) if (at(b, q)) { s = q; gap = 0; } else gap++;
    gap = 0; for (let q = s; q + 16 <= b.length && gap < 16; q += 16) if (at(b, q)) { e = q + 16; frames++; gap = 0; } else gap++;
    if (frames > RATE * 5) out.push({ start: s, end: e, frames }); o = Math.max(o, e - (e % 65536));
  }
  return out;
}
const pull = (b, r, pair, max = Infinity) => {                     // the two bytes of one pair from every marked frame
  const n = Math.min(r.frames, max), o = Buffer.alloc(n * 2); let k = 0; for (let q = r.start; q < r.end && k < n; q += 16) if (at(b, q)) { o[k * 2] = b[q + pair * 2]; o[k * 2 + 1] = b[q + pair * 2 + 1]; k++; }
  return o.subarray(0, k * 2);
};
const trimmed = (d) => { let n = d.length; while (n >= 2 && !d[n - 1] && !d[n - 2]) n -= 2; return d.subarray(0, n); };
export function scanStream(src, found, known = new Map()) {
  if (src.kind !== 'track') return;
  for (const r of findStreams(src.buf)) {
    (src.taken ??= []).push([r.start, r.end]); let song = 0;
    const fx = FX.reduce((s, p) => { const d = pull(src.buf, r, p, RATE * 20); return s + [0, 1].filter((c) => { for (let i = c; i < d.length; i += 2) if (d[i]) return true; return false; }).length; }, 0);
    for (const pair of SONGS) {
      const d = trimmed(pull(src.buf, r, pair)), secs = d.length / 2 / RATE; if (secs < 2) continue;
      const key = crypto.createHash('sha1').update(d).digest('hex'), had = known.get(key);
      if (had) { if (!had.on.includes(src.track)) { had.on.push(src.track); had.note = `${had.plain} The same song is also on track ${had.on.slice(1).join(', ').replace(/, (\d+)$/, ' and $1')}.`; } continue; }
      const item = { kind: 'stream', format: "Song from a multi-song CD stream, 8-bit squared stereo, 22,050 Hz", title: `Track ${String(src.track).padStart(2, '0')}, song ${++song}`, source: src, offset: r.start, size: r.end - r.start, confidence: 'certain', duration: secs, ext: '.raw', on: [src.track],
        plain: `The game reads this track at double speed. It carries three song slots${fx ? ` and ${fx} looping strings of sound effects` : ''} side by side, and the game picks one song at a time.`,
        original: () => trimmed(pull(src.buf, r, pair)), render: async (x = {}) => { const q = trimmed(pull(src.buf, r, pair, x.maxSeconds ? Math.ceil(x.maxSeconds * RATE) : Infinity)), pcm = new Int16Array(q.length); for (let i = 0; i < q.length; i += 2) { pcm[i] = big(q.readInt8(i + 1)); pcm[i + 1] = big(q.readInt8(i)); } return { rate: RATE, channels: 2, pcm }; } };
      item.note = item.plain; known.set(key, item); found.push(item);
    }
  }
}
