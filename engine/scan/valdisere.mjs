// Val d'Isere: a compact sequencer inside the sound chip. Songs, note patterns, instruments and samples all sit unpacked on the cartridge; the 68000 routine that starts the player holds their addresses.
// Song: track count, tempo, then per track an order list and a repeat list. Order entry: 1xx + pattern offset = notes, start key xx; 00xx + offset = drums; 00FF + n = rest n ticks; 0 = go to the repeat list.
// Pattern: a delay, then events: 1 instrument, 2 loudness, 3 bend, 4-6 ignored, 7 absolute note, 8 and up = key change (-16 + byte / 8) and velocity (byte & 7), then length for notes, then the next delay. 0 ends it.
import { MASTER_CLOCK } from '../util.mjs';
import { sound, playTicks, measure } from '../render/voices.mjs';
const MARK = Buffer.from('41f900803578', 'hex'), OUT = MASTER_CLOCK / (64 * 28), HZ = 60, CART = 0x800000;
/** Walk each track in its own ticks: how long until it starts over, and how long one round is. Returns both for the whole song, in screen refreshes. */
function lengths(b, pat, song) {
  const size = (p) => { let n = 0; const delay = () => { let d = b[p++]; if (d & 128) d = (d & 127) | (b[p++] << 7); n += d; }; delay(); return { run(drum) { for (let guard = 0; guard < 20000; guard++) { const c = b[p++]; if (!c) return n; if (c < 7) p++; else if (!drum || c === 7) { if (c === 7) p += 2; if (b[p++] & 128) p++; } delay(); } return n; } }; };
  const list = (o) => { let n = 0; for (let k = 0; k < 4000; k++, o += 4) { const w = b.readUInt16BE(o), arg = b.readUInt16BE(o + 2); if (!w) return n; n += w & 256 || (w & 255) !== 255 ? size(pat + arg).run(!(w & 256)) : arg; } return n; };
  const all = song.tracks.map((t) => ({ first: list(t.a), again: t.b ? list(t.b) : 0 })), loops = all.filter((x) => x.again); if (!loops.length) return [Infinity, Infinity];
  const gcd = (x, y) => (y ? gcd(y, x % y) : x), most = Math.max(...loops.map((x) => x.again)), lcm = loops.reduce((x, y) => x / gcd(x, y.again) * y.again, 1), once = lcm < most * 4 ? lcm : most, start = Math.max(...all.map((x) => (x.again ? Math.max(0, x.first - x.again) : x.first))), f = 65536 / song.tempo;
  return [Math.round((start + once) * f), Math.round(once * f)];
}
const player = (g, song) => (m) => {
  const { b, pat, ins, drums, tune, bend } = g, T = song.tracks.map((t) => ({ p: -1, o: t.a, back: t.b, left: song.tempo - 1, vol: 127, ins: 0, bend: 64, key: 0, drum: false, dead: false, on: null })); const V = T.map(() => null), [turn, round] = lengths(b, pat, song); let n = 0;
  const run = (t) => {
    if (t.dead) return; t.left -= song.tempo;
    while (t.left < 0) {
      const c = t.p < 0 ? 0 : b[t.p++]; let d = null;
      if (c === 0) {
        let w = b.readUInt16BE(t.o); if (!w) { if (!t.back) { t.dead = true; return; } t.o = t.back; w = b.readUInt16BE(t.o); if (!w) { t.dead = true; return; } }
        const arg = b.readUInt16BE(t.o + 2); t.o += 4; if (w & 256) { t.key = w & 127; t.drum = false; } else if ((w & 255) === 255) { d = arg; t.p = -1; } else t.drum = true; if (d === null) t.p = pat + arg;
      } else if (c === 1) t.ins = b[t.p++]; else if (c === 2) t.vol = b[t.p++]; else if (c === 3) t.bend = b[t.p++]; else if (c < 7) t.p++;
      else if (t.drum && c > 7) t.on = { n: c >> 3, vel: c & 7 }; else { let k = t.key, x = c; if (c === 7) { k = (b[t.p++] + k) & 127; x = b[t.p++]; } t.key = k - 16 + (x >> 3); let len = b[t.p++]; if (len & 128) len |= b[t.p++] << 7; t.on = { n: t.key, vel: x & 7, len }; }
      if (d === null) { d = b[t.p++]; if (d & 128) d = (d & 127) | (b[t.p++] << 7); } t.left += d * 65536;
    }
  };
  return { hz: HZ, tick() {
    let over = null; T.forEach(run); if (T.every((t) => t.dead)) return 'end';
    T.forEach((t, i) => {
      if (t.on) { const o = t.on; t.on = null; V[i] = null;
        if (t.drum) { const q = drums(o.n); if (q) { V[i] = { drum: true, vel: o.vel * 17 }; m.start(i, q.snd, q.step / 256 * OUT); } else m.stop(i); }
        else { const q = ins(t.ins); if (q) { const x = (o.n & 127) - q.root + 48, oct = Math.floor(x / 12), step = q.rate * tune[((x % 12) + 12) % 12] / 2 ** (18 - oct); V[i] = { q, vel: o.vel * 17, env: 0, st: 0, len: o.len * 65536, dec: q.decay, sus: q.sustain, step }; m.start(i, q.snd, 0); } else m.stop(i); }
        m.v[i].cl = m.v[i].cr = 0;
      }
      const v = V[i], x = m.v[i]; if (!v) return; let g;
      if (v.drum) g = v.vel * t.vol * 0x7fff / 16384 / 32768;
      else { if (v.st === 0) { v.env = Math.min(0x7fff, v.env + v.q.attack); if (v.env === 0x7fff) v.st = 1; } else v.env = Math.max(v.env - v.dec, v.sus); if (v.env <= 0) { V[i] = null; m.stop(i); return; } g = v.env * v.vel / 128 * t.vol / 128 / 32768; const z = t.bend; x.hz = v.step * [0x3904, 0x3c68, 0x4000, 0x43ce][z >> 5] / 16384 * bend[z & 31] / 65536 / 256 * OUT; if ((v.len -= song.tempo) < 0) { v.len = Infinity; v.dec = v.q.release; v.sus = 0; v.st = 1; } }
      x.l = g * 64 / 128; x.r = g * 63 / 128;
    });
if (++n >= turn) { over = 'loop'; n -= round; } return over;
  } };
};
export function scanValdisere(src, found) {
  const b = src.buf; if (src.kind === 'ram') return; const at = b.subarray(0, 0x20000).indexOf(MARK); if (at < 0 || b.readUInt16BE(at + 0x26) !== 0x203c || b.readUInt32BE(0x3578) !== 0xd020e400) return;
  const ptr = (o) => b.readUInt32BE(at + o) - CART, pat = ptr(0x28), songs = ptr(0x36), it = ptr(0x50), dr = ptr(0x8c), nI = (b.readUInt16BE(at + 0x56) + 1) / 6, nD = (b.readUInt16BE(at + 0x92) + 1) / 4, count = b.readUInt16BE(at + 0x1e), code = 0x3578; if (![pat, songs, it, dr].every((x) => x > 0 && x < b.length)) return;
  const word = (o) => b.readUInt16BE(o), tune = Array.from({ length: 12 }, (_, i) => b.readUInt32BE(code + 0x880 + i * 4) & 0xffff), bend = Array.from({ length: 32 }, (_, i) => b.readUInt32BE(code + 0x8b0 + i * 4)), sam = new Int8Array(b.buffer, b.byteOffset, b.length), cI = new Map(), cD = new Map();
  const piece = (from, to, loop) => (from >= 0 && to > from && to <= b.length ? sound(sam, from, to, loop && loop <= to - from ? [to - loop, to] : null) : null);
  const ins = (n) => { if (!cI.has(n)) { let q = null; if (n < nI) { const o = it + n * 24, snd = piece(ptrAt(o + 12), ptrAt(o + 16), b.readUInt32BE(o + 20) / 256); if (snd) q = { root: word(o), rate: word(o + 2), attack: word(o + 4), decay: word(o + 6), sustain: word(o + 8), release: word(o + 10), snd }; } cI.set(n, q); } return cI.get(n); }, ptrAt = (o) => b.readUInt32BE(o) - CART;
  const drums = (n) => { if (!cD.has(n)) { let q = null; if (n >= 1 && n <= nD) { const o = dr + (n - 1) * 16, snd = piece(ptrAt(o + 12), ptrAt(o + 8), 0); if (snd) q = { step: b.readUInt32BE(o), snd }; } cD.set(n, q); } return cD.get(n); };
  const g = { b, pat, ins, drums, tune, bend }; let o = songs;
  for (let n = 0; n < count; n++) {
    const k = b.readUInt32BE(o), bpm = b.readUInt32BE(o + 4), start = o; if (k < 1 || k > 12 || bpm > 1000) return; o += 8; const tracks = Array.from({ length: k }, (_, i) => ({ a: ptrAt(o + i * 8), b: b.readUInt32BE(o + i * 8 + 4) ? ptrAt(o + i * 8 + 4) : 0 })); o += k * 8;
    if (tracks.some((t) => t.a <= 0 || t.a >= b.length || t.b < 0 || t.b >= b.length)) continue; const song = { tempo: bpm * 3458, tracks }, make = player(g, song), t = measure(make, k); if (t.seconds < 1) continue;
    found.push({ kind: 'valdisere', format: 'Built-in sequencer (Val d\'Isere)', title: '', source: src, offset: start, size: 8 + k * 8, confidence: 'certain', playable: true, duration: t.seconds, note: `${k} tracks, tempo ${bpm}${t.how === 'loop' ? '' : ', plays once'}. The notes share one block with the other songs, so there is no separate original file.`, render: async (z = {}) => playTicks(make, k, z) });
  }
}
