// The song format of NBA Jam TE and White Men Can't Jump. A table holds pairs of addresses: song, instruments.
// Song: 8-byte records [wait, what, a, b, c, d, 0, 0] with the wait counted before the record, one wait is 64 output samples (325 a second). What: 0 nothing, 1 note (channel, key, instrument, loudness), 6 end, 7 loop start (slot), 8 loop back (slot, times; 127 = for ever).
// Instrument: u32 address, u32 start, u32 bytes, u16 speaker balance (7FFF = one side), u16 kind (12 = 4-bit IMA ADPCM, high half first). Key: high half octave, low half semitone; 40 plays at half the output rate.
import { MASTER_CLOCK } from '../util.mjs';
import { sound, playTicks, measure } from '../render/voices.mjs';
const OUT = MASTER_CLOCK / (64 * 20), TICK = OUT / 64, IDX = [-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8], STEP = [7]; for (const s of '8 9 10 11 12 13 14 16 17 19 21 23 25 28 31 34 37 41 45 50 55 60 66 73 80 88 97 107 118 130 143 157 173 190 209 230 253 279 307 337 371 408 449 494 544 598 658 724 796 876 963 1060 1166 1282 1411 1552 1707 1878 2066 2272 2499 2749 3024 3327 3660 4026 4428 4871 5358 5894 6484 7132 7845 8630 9493 10442 11487 12635 13899 15289 16818 18500 20350 22385 24623 27086 29794 32767'.split(' ')) STEP.push(+s);
export function ima(b, o, n) { const out = new Int16Array(n * 2); let p = 0, k = 0; for (let i = 0; i < n * 2; i++) { const c = i & 1 ? b[o + (i >> 1)] & 15 : b[o + (i >> 1)] >> 4, s = STEP[k]; let d = s >> 3; if (c & 4) d += s; if (c & 2) d += s >> 1; if (c & 1) d += s >> 2; p = Math.max(-32768, Math.min(32767, c & 8 ? p - d : p + d)); k = Math.max(0, Math.min(88, k + IDX[c])); out[i] = p; } return out; }
function readSong(b, o) {
  const ev = []; let p = o, notes = 0;
  for (;;) { if (p + 8 > b.length || ev.length > 60000) return null; const [w, op, a, k, i, v] = b.subarray(p, p + 6); if (op > 8 || b[p + 6] | b[p + 7]) return null; p += 8;
    if (op === 1) { if (a > 7 || k > 127 || v > 127 || i > 63) return null; notes++; } else if (op > 1 && op < 6) return null; ev.push([w, op, a, k, i, v]); if (op === 6 || (op === 8 && (k === 127 || !k))) break; }
  return notes >= 12 ? { start: o, end: p, ev, notes } : null;
}
const player = (s, bank) => (m) => {
  let i = 0, wait = s.ev[0][0]; const from = {}, left = {};
  return { hz: TICK, tick() {
    for (;;) {
      if (wait > 0) { wait--; return null; } const [, op, a, k, ins, v] = s.ev[i++];
      if (op === 1) { const q = bank[ins]; if (q) { m.start(a, q.snd, OUT / 2 * 2 ** ((k >> 4) - 4 + (k & 15) / 12)); const x = m.v[a]; x.r = v / 127 * q.pan; x.l = v / 127 * (1 - q.pan); x.cl = x.l; x.cr = x.r; } }
      else if (op === 6) return 'end'; else if (op === 7) from[a] = i; else if (op === 8 && from[a] !== undefined) { if (k === 127) { i = from[a]; wait = s.ev[i][0]; return 'loop'; } left[a] = left[a] ?? k; if (!k) return 'end'; if (left[a] > 0) { left[a]--; i = from[a]; } else delete left[a]; }
      if (i >= s.ev.length) return 'end'; wait = s.ev[i][0];
    }
  } };
};
// The sound engine smooths its output and adds a very short negative echo that crosses the speakers, which makes it sound wide.
function room(a) { const { pcm } = a, d = Math.round(128 * a.rate / OUT) * 2, x = new Float32Array(pcm.length), k = (7 / 16) ** (OUT / a.rate); let l = 0, r = 0, pk = 1; for (let i = 0; i < pcm.length; i += 2) { l += (pcm[i] - l) * (1 - k); r += (pcm[i + 1] - r) * (1 - k); x[i] = l - (i >= d ? x[i - d + 1] * 0.4375 : 0); x[i + 1] = r - (i >= d ? x[i - d] * 0.4375 : 0); pk = Math.max(pk, Math.abs(x[i]), Math.abs(x[i + 1])); } for (let i = 0; i < pcm.length; i++) pcm[i] = Math.round(x[i] * 28000 / pk); return a; }
export function scanJam(src, found) {
  const b = src.buf, base = src.base >>> 0; if (src.kind === 'ram' || b.length < 4096) return; const ok = (a) => a >= base && a < base + b.length - 64;
  const insAt = (a) => { const o = a - base; if (!ok(a) || o & 1) return null; const w = [0, 4, 8].map((k) => b.readUInt32BE(o + k)), kind = b.readUInt16BE(o + 14); return ok(w[0]) && w[1] < w[2] && w[2] < 0x40000 && kind < 64 && b.readUInt16BE(o + 12) < 0x8000 ? [...w, b.readUInt16BE(o + 12), kind] : null; };
  for (let t = 0; t + 16 <= b.length; t += 2) {
    if (b[t] !== 0 || b[t + 4] !== 0) continue; const g = (o) => [b.readUInt32BE(o), b.readUInt32BE(o + 4)], one = (o) => { if (o + 8 > b.length) return null; const [s, n] = g(o); if (!ok(s) || !ok(n) || s & 1 || !insAt(n) || !insAt(n + 16)) return null; const q = readSong(b, s - base); return q && { ...q, n }; };
    let s = one(t); if (!s) continue;
    while (s) {
      const bank = [], used = new Set(s.ev.filter((e) => e[1] === 1).map((e) => e[4])); let lost = 0; for (const i of used) { const w = insAt(s.n + i * 16); if (w && w[4] === 12) bank[i] = { snd: sound(ima(b, w[0] - base + w[1], w[2] - w[1])), pan: w[3] / 0x7fff }; else lost++; }
      const make = player(s, bank); if (!found.some((f) => f.kind === 'jam' && f.offset === s.start)) found.push({ kind: 'jam', format: 'Song list with ADPCM instruments, 4 voices', title: '', source: src, offset: s.start, size: s.end - s.start, confidence: 'certain', playable: lost < used.size, ext: '.jam', original: ((q) => () => b.subarray(q.start, q.end))(s), duration: measure(make, 8).seconds, note: `${s.notes} notes, ${used.size} instruments.${lost ? ` ${lost} of them were not found.` : ''}`, render: async (o = {}) => room(playTicks(make, 8, o)) });
      t += 8; s = one(t);
    }
  }
}
