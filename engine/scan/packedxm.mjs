// Battle Sphere keeps its songs as XM modules with the wrapping taken off: a 20-letter title, u32 length, restart, channels, patterns, instruments, speed, BPM, 256 order bytes, then per pattern u32 rows, u32 size and packed XM rows (loudness is 0..255 here).
// The instruments sit once, in a module called SAMPLES: u32 1, length, loop start, loop length, loudness, loop type, then 8-bit samples.
import { MASTER_CLOCK } from '../util.mjs';
import { sound, playTicks, measure } from '../render/voices.mjs';
const OUT = MASTER_CLOCK / (64 * 21), TICK = 100;
function readModule(b, t) {
  if (t + 304 > b.length) return null; const h = Array.from({ length: 7 }, (_, i) => b.readUInt32BE(t + 20 + i * 4)), [len, , ch, pats, , speed, bpm] = h; if (!len || len > 256 || !ch || ch > 32 || !pats || pats > 256 || !speed || speed > 31 || bpm < 32 || bpm > 255) return null;
  const orders = [...b.subarray(t + 48, t + 48 + len)]; if (orders.some((x) => x >= pats)) return null; let o = t + 304; const P = [];
  for (let p = 0; p < pats; p++) { if (o + 8 > b.length) return null; const rows = b.readUInt32BE(o), size = b.readUInt32BE(o + 4); if (!rows || rows > 256 || size > 0x8000 || o + 8 + size > b.length) return null; let k = o + 8; const R = []; for (let n = 0; n < rows * ch; n++) { const f = b[k]; let c = [0, 0, -1, 0, 0]; if (f & 128) { k++; for (let i = 0; i < 5; i++) if ((f >> i) & 1) c[i] = b[k++]; } else { c = [...b.subarray(k, k + 5)]; k += 5; } R.push(c); } if (k > o + 8 + size + 1) return null; P.push({ rows, R }); o += 8 + size; }
  return { len, ch, speed, bpm, orders, P, start: t, end: o, title: b.toString('latin1', t, t + 20).trim() };
}
function bankAt(b, o) { const out = []; for (; out.length < 128; ) { if (o + 28 > b.length || b.readUInt32BE(o) !== 1) break; const len = b.readUInt32BE(o + 4), ls = b.readUInt32BE(o + 8), ll = b.readUInt32BE(o + 12), vol = b.readUInt32BE(o + 16), kind = b.readUInt32BE(o + 20); if (len > 0x40000 || vol > 64 || kind > 2 || o + 24 + len > b.length) break; out.push(len ? { data: b.subarray(o + 24, o + 24 + len), ls, ll, vol, kind } : null); o += 24 + len; } return out; }
/** A plain XM file, so that any tracker can open the song (its loudness has 65 steps, so quiet notes are rounded). */
export function toXm(s, bank) {
  const parts = [], head = Buffer.alloc(336); head.write('Extended Module: ', 0, 'latin1'); head.write(s.title.slice(0, 20).padEnd(20), 17, 'latin1'); head[37] = 0x1a; head.write('Jaguar Music Extractr', 38, 20, 'latin1'); head.writeUInt16LE(0x104, 58); head.writeUInt32LE(276, 60); [s.len, 0, s.ch, s.P.length, bank.length, 0, s.speed, s.bpm].forEach((v, i) => head.writeUInt16LE(v, 64 + i * 2)); s.orders.forEach((v, i) => { head[80 + i] = v; }); parts.push(head);
  for (const p of s.P) { const d = []; for (const c of p.R) { const v = c[2] < 0 ? 0 : 0x10 + Math.round(c[2] * 64 / 255); d.push(0x80 | (c[0] ? 1 : 0) | (c[1] ? 2 : 0) | (v ? 4 : 0) | (c[3] ? 8 : 0) | (c[4] ? 16 : 0)); if (c[0]) d.push(c[0]); if (c[1]) d.push(c[1]); if (v) d.push(v); if (c[3]) d.push(c[3]); if (c[4]) d.push(c[4]); } const h = Buffer.alloc(9); h.writeUInt32LE(9, 0); h.writeUInt16LE(p.rows, 5); h.writeUInt16LE(d.length, 7); parts.push(h, Buffer.from(d)); }
  bank.forEach((q, i) => { const h = Buffer.alloc(q ? 263 : 29); h.writeUInt32LE(h.length, 0); h.write(`instrument ${i + 1}`, 4, 'latin1'); h.writeUInt16LE(q ? 1 : 0, 27); if (q) h.writeUInt32LE(40, 29); parts.push(h); if (!q) return; const k = Buffer.alloc(40); k.writeUInt32LE(q.data.length, 0); k.writeUInt32LE(q.ls, 4); k.writeUInt32LE(q.kind ? q.ll : 0, 8); k[12] = q.vol; k[14] = q.kind; k[15] = 128; const d = Buffer.alloc(q.data.length); let old = 0; for (let j = 0; j < d.length; j++) { d[j] = (q.data[j] - old) & 255; old = q.data[j]; } parts.push(k, d); });
  return Buffer.concat(parts);
}
// The game counts whole rows a second and whole 1/100 s a row, so most songs run a little slower than their BPM says.
const player = (s, snds, tab) => (m) => {
  let pos = 0, row = -1, t = 0; const dur = Math.floor(TICK / Math.max(1, Math.floor(Math.floor(s.bpm * 0.4) / s.speed))) / TICK, seen = new Set(), ch = Array.from({ length: s.ch }, () => ({ i: 0, vol: 0 }));
  return { hz: TICK, tick() {
    t -= 1 / TICK; if (t > 1e-9) return null; t += dur; let r = null;
    row++; if (row >= s.P[s.orders[pos]].rows) { row = 0; pos++; if (pos >= s.len) pos = 0; } const key = pos * 256 + row; if (seen.has(key)) { r = 'loop'; seen.clear(); } seen.add(key);
    const P = s.P[s.orders[pos]]; let to = -1;
    for (let v = 0; v < s.ch; v++) { const [n, i, vol, fx, x] = P.R[row * s.ch + v], c = ch[v]; if (i) c.i = i; if (n === 97) m.stop(v); else if (n) { const q = snds[c.i - 1]; if (q) { m.start(v, q.snd, (tab[n] ?? 0) / 256 * OUT); if (i) c.vol = q.vol * 255 / 64; } else m.stop(v); } if (vol >= 0) c.vol = vol; const V = m.v[v]; V.l = v & 1 ? 0 : c.vol / 255; V.r = v & 1 ? c.vol / 255 : 0; if (fx === 11) to = x; }
    if (to >= 0) { pos = to < s.len ? to - 1 : s.len - 1; row = 255; } return r;
  } };
};
export function scanPackedXm(src, found) {
  const b = src.buf, at = b.indexOf('SAMPLES             '); if (at < 0 || src.kind === 'ram') return; const home = readModule(b, at); if (!home) return; const bank = bankAt(b, home.end); if (!bank.length) return;
  // pitch table: 16-bit steps, 256 = the output rate; it stands in front of the samples
  let tab = null; for (let o = at - 2; o > at - 0x400; o -= 2) { if (b.readUInt16BE(o) !== 428) continue; const near = (k, w) => Math.abs(b.readUInt16BE(o + k * 2) / 428 - w) < 0.01; if (near(12, 2) && near(-12, 0.5) && near(7, 1.4983)) { tab = Array.from({ length: 97 }, (_, n) => { const a = o + (n - 73) * 2; return n < 49 - 7 ? Math.floor(b.readUInt16BE(a + 48) / 4) : a < at ? b.readUInt16BE(a) : 0; }); break; } } if (!tab) return;
  const snds = bank.map((q) => { if (!q) return null; const d = new Int8Array(b.buffer, b.byteOffset + b.indexOf(q.data, 0), q.data.length); return { vol: q.vol, snd: sound(d, 0, q.kind ? q.ls + q.ll : d.length, q.kind ? [q.ls, q.ls + q.ll] : null) }; });
  for (let o = home.end; o + 304 < b.length; o++) {
    if (b[o] < 0x20 || b[o] > 0x7e || b[o + 20] || b[o + 21] || b[o + 22] || !b[o + 23] || b[o + 28] || b[o + 29] || b[o + 44] || b[o + 45]) continue; if (!/^[ -~]{20}$/.test(b.toString('latin1', o, o + 20))) continue; const s = readModule(b, o); if (!s) continue;
    const make = player(s, snds, tab), used = new Set(s.P.flatMap((p) => p.R.map((c) => c[1]))), xm = () => toXm(s, bank.map((q, i) => (used.has(i + 1) ? q : null)));
    found.push({ kind: 'packedxm', format: 'XM module without its wrapping', title: s.title, source: src, offset: o, size: s.end - o, confidence: 'certain', playable: true, ext: '.xm', original: xm, duration: measure(make, s.ch).seconds, note: `${s.ch} channels, ${s.len} patterns long. The original is put back together as a standard XM file.`, render: async (k = {}) => playTicks(make, s.ch, k) }); o = s.end - 1;
  }
}
