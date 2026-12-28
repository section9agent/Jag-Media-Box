// Brutal Sports Football plays its songs inside the sound chip itself. The main program hands it two tables: instruments (F1B404) and phrases (F1B408); a song is one long for the speed and six pairs of order lists (first, repeat).
// Order: pairs [n, k]: k 128+ a rest of (k & 127) * 256 + n steps, k 8..127 play phrase n from base note k, k 0 go to the repeat list, 1 instrument n, 2 loudness n.
// Phrase: a wait, then commands each followed by a wait. 0 ends, 1 instrument, 2 loudness, 3 unused, 4-7 move the note by a byte first; 8+ is a note: bits 7-3 say how far from the last note (minus 16), bits 2-0 loudness, then its length. Track six plays drums: bits 7-3 pick the sample.
// Waits and lengths: one byte, or two when bit 7 is set (low part first). Instrument: u32 end, start, loop length, speed when it loops, speed; 8-bit samples.
import { MASTER_CLOCK } from '../util.mjs';
import { sound, playTicks, measure } from '../render/voices.mjs';
const RATE = MASTER_CLOCK / (64 * 19), TICK = RATE / 211, NOTE = [0x4000, 0x43ce, 0x47d6, 0x4c16, 0x50a2, 0x556d, 0x5a82, 0x5fe4, 0x6597, 0x6ba2, 0x7208, 0x78d0];
const CODE = Buffer.from('a79ebf750c9bbf751c9b9816b40c00f1', 'hex');
export function scanBrutal(src, found) {
  const b = src.buf; let c = b.indexOf(CODE); if (c < 0) return;
  // the loader just before the code: lea F1B010,a0 / lea <address of the code>,a1 / ... / move.l #instruments,F1B404 / move.l #phrases,F1B408
  let gap = null, ins = 0, phr = 0; const at = c, from = Math.max(0, c - 0x400);
  for (let o = from; o < c; o += 2) { if (b.readUInt16BE(o) === 0x43f9 && b.readUInt16BE(o - 6) === 0x41f9 && b.readUInt32BE(o - 4) === 0xf1b010) gap = b.readUInt32BE(o + 2) - at; if (b.readUInt16BE(o) === 0x23fc) { const v = b.readUInt32BE(o + 2), d = b.readUInt32BE(o + 6); if (d === 0xf1b404) ins = v; if (d === 0xf1b408) phr = v; } }
  if (gap === null || !ins || !phr) return; const copies = []; if (src.kind !== 'ram') for (let o = 0; o + 12 <= b.length; o += 2) if (b[o] === 0x41 && b[o + 1] === 0xf9 && b[o + 6] === 0x43 && b[o + 7] === 0xf9) { const f = b.readUInt32BE(o + 2) - (src.base >>> 0), t = b.readUInt32BE(o + 8); if (f > 0 && f < b.length && t < 0x200000) copies.push([t, f]); }  // lea <cartridge>,a0 / lea <memory>,a1: where the samples are copied from
  const O = (a) => { if (!copies.length || (a >= phr - 0x4000 && a < ins + 0x400)) return a - gap; let c = null; for (const k of copies) if (k[0] <= a && (!c || k[0] > c[0])) c = k; return c ? a - c[0] + c[1] : a - gap; }, okA = (a) => O(a) > 0 && O(a) + 64 < b.length;
  if (!okA(ins) || !okA(phr)) return; const empty = b.readUInt32BE(O(phr)) - 4, cache = new Map();
  const get = (n) => { if (!cache.has(n)) { const o = O(ins) + n * 20, [end, start, loop, again, step] = [0, 4, 8, 12, 16].map((k) => b.readUInt32BE(o + k)); let r = null; if (end > start && okA(end) && okA(start) && end - start < 0x40000) { const d = new Int8Array(b.buffer, b.byteOffset + O(start), end - start); r = { snd: sound(d, 0, d.length, again && loop && loop <= d.length ? [d.length - loop, d.length] : null), step }; } cache.set(n, r); } return cache.get(n); };
  const songs = []; for (let o = O(phr) - 52; o > 0; o -= 52) { const w = Array.from({ length: 13 }, (_, i) => b.readUInt32BE(o + i * 4)); if (w[0] < 0x1000 || w[0] > 0x200000 || !w.slice(1).every((a) => okA(a) && a >= phr - 0x4000 && a < phr + 0x40000)) break; songs.unshift({ o, w }); }
  songs.forEach((s) => {
    if (s.w.slice(1).every((a) => a === empty)) return; const lost = new Set(); let notes = 0;
    const make = (m) => {
      const T = Array.from({ length: 6 }, (_, i) => ({ d: 0, p: 0, q: O(s.w[1 + i * 2]), again: O(s.w[2 + i * 2]), note: 0, vol: 127, ins: 0, left: 0, on: false, loops: s.w[2 + i * 2] !== empty, been: 0, idle: false })), sp = s.w[0] / 65536; T.forEach((t) => { t.d = -1e-9; });
      const wait = (t) => { let v = b[t.p++]; if (v & 128) v = (v & 127) | (b[t.p++] << 7); return v; };
      const order = (t) => { for (let g = 0; g < 200; g++) { const n = b[t.q++], k = b[t.q++]; if (k & 128) { t.p = 0; return n + ((k & 127) << 8); } if (k >= 8) { t.note = k; t.p = O(b.readUInt32BE(O(phr) + n * 4)); return wait(t); } if (k === 0) { t.q = t.again; t.been++; if (!t.loops) t.idle = true; } else if (k === 1) t.ins = n; else if (k === 2) t.vol = n; } t.idle = true; return 1000; };
      const play = (t, v, x) => { let i, hz, len; const loud = ((x & 7) + 1) * (t.vol + 1) / 1024; if (v === 5) { i = get(-(x >> 3)); len = 1e9; hz = i && (i.step * 0x2000) / 2 ** 18; if (!i) lost.add(-(x >> 3)); } else { t.note += (x >> 3) - 16; len = wait(t); i = get(t.ins); if (!i) lost.add(t.ins); const oct = Math.floor(t.note / 12); hz = i && (i.step * NOTE[((t.note % 12) + 12) % 12]) / 2 ** (24 - oct); } notes++; if (!i) return; m.start(v, i.snd, hz / 256 * RATE); m.v[v].l = m.v[v].r = loud; t.left = len; t.on = true; };
      return { hz: TICK, tick() {
        T.forEach((t, v) => {
          if (t.on) { t.left -= sp; if (t.left < 0) { t.on = false; m.v[v].l = m.v[v].r = 0; } }
          t.d -= sp; for (let g = 0; t.d < 0 && g < 400; g++) {
            if (!t.p) { t.d += order(t); continue; } let x = b[t.p++];
            if (x === 0) { t.p = 0; t.d += order(t); continue; } if (x === 1) t.ins = b[t.p++]; else if (x === 2) t.vol = b[t.p++]; else if (x === 3) t.p++; else { if (x < 8) { t.note = (t.note + b[t.p++]) & 127; x = b[t.p++]; } play(t, v, x); } t.d += wait(t);
          }
        });
        const run = T.filter((t) => t.loops); if (run.length ? run.every((t) => t.been > 0) : T.every((t) => t.idle)) { T.forEach((t) => { t.been = 0; }); return run.length ? 'loop' : 'end'; } return null;
      } };
    };
    const len = measure(make, 6, 900).seconds; if (!notes) return;
    found.push({ kind: 'brutal', format: 'Phrase lists played by the sound chip, 6 voices', title: '', source: src, offset: s.o, size: 52, confidence: 'certain', playable: true, ext: '.song', original: () => { let e = 0; for (let q = O(phr); q + 4 <= b.length; q += 4) { const a = b.readUInt32BE(q); if (!okA(a) || a < phr) break; e = Math.max(e, O(a)); } for (; b[e]; e++); return b.subarray(s.o, e); }, duration: len, note: `${lost.size ? `${lost.size} instruments were not found. ` : ''}The original file starts with the song's order lists, all phrases follow.`, render: async (q = {}) => playTicks(make, 6, q) });
  });
}
