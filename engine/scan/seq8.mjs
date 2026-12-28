// The sound driver that signs itself "v0.8", used by Cybermorph and Attack of the Mutant Penguins. Its songs are MIDI music squeezed into one stream.
// u16 length + 1, u8 volume, u8 n, n bytes, then the stream: 0c note loudness / 1c note / 2c program / 3c volume / 4c speaker place / 5c bend (2 bytes), c being the channel,
// and with the top bit set a wait: 11xxxxxx short, 10xxxxxx xxxxxxxx long, in steps of 1/200 second.
// A bank is a table of addresses, one per program. An instrument is 3 bytes, u8 zones, then per zone: lowest note, highest note, root note, flags, sound to start with, sound to repeat, fade speed.
import { sound, playTicks, measure } from '../render/voices.mjs';
import { hex } from '../util.mjs';
const MARK = Buffer.from('2e387630', 'hex');   // the driver writes its version, "v0.8", into the sound chip
export const hasSeq8 = (b) => b.includes(MARK);
export function readSeq(b, o) {
  const L = b.readUInt16BE(o), n = b[o + 3], start = o + 4 + n, end = start + L - 1; if (n < 1 || n > 16 || L < 40 || end > b.length) return null;
  const prog = new Array(16).fill(-1), used = new Set(), ev = []; let p = start, on = 0, off = 0, t = 0;
  while (p < end) {
    const c = b[p++]; if (c & 128) { const w = c & 64 ? c & 63 : ((c & 63) << 8) | b[p++]; t += w; ev.push([-1, w]); continue; }
    const op = c >> 4, ch = c & 15, x = b[p++]; let y = 0; if (op > 5) return null;
    if (op === 0) { y = b[p++]; if (x > 127 || y > 127 || prog[ch] < 0) return null; used.add(prog[ch] * 256 + x); on++; } else if (op === 1) { if (x > 127) return null; off++; } else if (op === 2) prog[ch] = x; else if (op === 5) y = b[p++];
    ev.push([op, ch, x, y]);
  }
  return p - end > 1 || on < 5 || t < 600 ? null : { start: o, end, vol: b[o + 2], ev, on, used, steps: t };
}
/** at(address) gives {buf, o} for an address of the running game. */
function readHead(at, x) {
  const s = at(x, 12); if (!s) return null; const { buf, o } = s, v = buf.readUInt32BE(o + 4), short = v > 0xffff, rate = short ? v >>> 16 : v, len = short ? buf.readUInt32BE(o + 6) : buf.readUInt32BE(o + 8), from = o + (short ? 10 : 12);
  if (rate < 1500 || rate > 50000 || len < 2 || len > 400000 || from + len > buf.length) return null; return { rate, len, buf, from, early: short };
}
function readInstrument(at, x) {
  const s = at(x, 20); if (!s) return null; const { buf, o } = s, n = buf[o + 3], zones = []; if (!n || n > 32 || o + 4 + n * 16 > buf.length) return null;
  for (let k = 0; k < n; k++) { const q = o + 4 + k * 16, z = { lo: buf[q], hi: buf[q + 1], root: buf[q + 2], flags: buf[q + 3] }; if (z.lo > z.hi || z.hi > 127 || z.root > 127 || z.flags > 15) return null; z.a = readHead(at, buf.readUInt32BE(q + 4)); if (!z.a) return null; const r = buf.readUInt32BE(q + 8); z.b = z.flags & 1 && r ? readHead(at, r) : null; z.fade = Math.min(100, buf.readUInt32BE(q + 12)); zones.push(z); }
  return zones;
}
export function readBank(at, table, programs) { const out = new Map(); for (const p of programs) { const s = at(table + p * 4, 4); if (!s) return null; const x = s.buf.readUInt32BE(s.o); if (!x) continue; const i = readInstrument(at, x); if (!i) return null; out.set(p, i); } return out.size * 2 > programs.length ? out : null; }
const places = (regions) => (a, n) => { for (const r of regions) if (a >= r.start && a + n <= r.start + r.buf.length) return { buf: r.buf, o: a - r.start }; return null; };
/** The share of a song's notes that a bank has a sound for. */
function covers(s, bank) { const down = octave(bank), prog = []; let hit = 0; for (const [op, c, x] of s.ev) { if (op === 2) prog[c] = x; if (op === 0 && bank.get(prog[c])?.some((z) => x - down >= z.lo && x - down <= z.hi)) hit++; } return hit / s.on; }
const octave = (bank) => ([...bank.values()].some((z) => z[0].a.early) ? 12 : 0);
function findBank(regions, programs, s) {
  const at = places(regions), tried = new Set(); let best = null;
  for (const r of regions) { const b = r.buf; for (let o = 0; o + 4 < b.length; o += 2) { if (b[o] !== 0 || b[o + 1] > 0xe0) continue; const p = b.readUInt32BE(o); if (p < 0x2000 || !at(p, 20) || !readInstrument(at, p)) continue;
    for (const first of programs.slice(0, 2)) { const t = o - first * 4; if (t < 0 || tried.has(r.start + t)) continue; tried.add(r.start + t); const k = readBank(at, r.start + t, programs); if (!k) continue; const c = covers(s, k); if (c > 0.5 && c > (best?.c || 0)) best = { bank: k, table: r.start + t, c }; } } }
  return best;
}
// Cybermorph's older build of the driver plays every note an octave lower than the stream says, and its two timers are set one step too long,
// so it runs a little slow and 8% flat. That is how the game sounds, so it stays.
const VOICES = 7, sounds = new WeakMap();
/** The driver squares every sample and keeps its sign, which leaves more room for quiet sounds in 8 bits. */
function build(z) {
  if (sounds.has(z)) return sounds.get(z); const n = z.a.len + (z.b?.len || 0), d = new Int16Array(n); let k = 0; for (const h of [z.a, z.b]) if (h) for (let i = 0; i < h.len; i++) { const x = h.buf.readInt8(h.from + i); d[k++] = Math.min(32767, x * Math.abs(x) * 2); }
  const s = sound(d, 0, n, z.b ? [z.a.len, n] : null); sounds.set(z, s); return s;
}
export const seqPlayer = (s, bank) => (m) => {
  const ch = Array.from({ length: 16 }, () => ({ prog: -1, vol: 127, pan: 64, bend: 0 })), note = Array.from({ length: VOICES }, () => null); const down = octave(bank); let p = 0, wait = 0, age = 0, beat = 0;
  const tune = (n) => { m.v[n.v].hz = (down ? 14501 / 15739 : 1) * n.z.a.rate * 2 ** ((n.key - n.z.root + n.c.bend / 4096) / 12); }, set = (n) => { const g = n.level / 127 * (n.c.vol / 127) * (s.vol / 127) * n.fade, v = m.v[n.v]; v.l = g * (127 - n.c.pan) / 127; v.r = g * n.c.pan / 127; };
  return { hz: down ? 198.25 : 200, tick() {
    if (++beat % 21 === 0) for (const n of note) if (n?.off) { n.fade -= Math.max(0.05, (100 - n.z.fade) * 4 * 127 / 63504 * 127 / 127); if (n.fade <= 0) { m.stop(n.v); note[n.v] = null; } else set(n); }
    if (wait > 0 && --wait > 0) return null;
    while (p < s.ev.length) {
      const e = s.ev[p++], [op, c, , y] = e; if (op < 0) { if (c) { wait = c; return null; } continue; } const k = ch[c], x = op < 2 ? e[2] - down : e[2];
      if (op === 0) {
        const z = bank.get(k.prog)?.find((z) => x >= z.lo && x <= z.hi); if (!z) continue; let v = note.findIndex((n) => !n); if (v < 0) v = note.reduce((a, n, i) => ((n.off ? n.age - 1e9 : n.age) < (note[a].off ? note[a].age - 1e9 : note[a].age) ? i : a), 0);
        const n = { v, key: x, level: y, c: k, z, fade: 1, off: false, age: age++ }; note[v] = n; m.start(v, build(z)); m.v[v].cl = m.v[v].cr = 0; tune(n); set(n);
      } else if (op === 1) { for (const n of note) if (n && n.c === k && n.key === x) n.off = true; } else if (op === 2) k.prog = x; else { if (op === 3) k.vol = x & 127; if (op === 4) k.pan = x & 127; if (op === 5) k.bend = ((x | (y << 8)) << 16) >> 16; for (const n of note) if (n && n.c === k) { tune(n); set(n); } }
    }
    p = 0; wait = 0; return 'loop';
  }, release() { for (const n of note) if (n) n.off = true; } };
};
export async function scanSeq8(src, found) {
  const b = src.buf, base = src.base >>> 0; if (b.length < 60 || !(src.v08 || b.includes(MARK) || src.dsp?.toString('latin1', 0x1fcc, 0x1fcf) === 'v0.')) return;
  for (let o = 0; o + 60 < b.length; o++) {
    const n = b[o + 3]; if (n < 1 || n > 16 || (b[o] === 0 && b[o + 1] < 40) || !(b[o + 4 + n] >> 4 === 2 || b[o + 4 + n] & 128)) continue; const s = readSeq(b, o); if (!s) continue;
    const programs = [...new Set([...s.used].map((x) => x >> 8))], item = { kind: 'seq8', format: 'MIDI-like song of the "v0.8" driver', title: '', source: src, offset: o, size: s.end - o, confidence: 'certain', playable: false, ext: '.seq', original: () => b.subarray(s.start, s.end), duration: s.steps / 200, note: `${s.on} notes.` };
    const use = (bank, how) => { item.playable = true; item.note = `${s.on} notes. ${how}`; item.render = async (o = {}) => playTicks(seqPlayer(s, bank), VOICES, o); };
    const regions = src.kind === 'unpacked' ? [] : [{ start: base, buf: b }, ...(src.extra || [])], hit = regions.length ? findBank(regions, programs, s) : null;
    if (hit) use(hit.bank, ''); else { item.note += ' Its instruments are only put together while the game runs, so run the game once to hear it.'; item.live = (at, table) => { const k = readBank(at, table, programs); if (!k || covers(s, k) < 0.5) return false; use(k, 'Its instruments were read from the running game.'); delete item.live; return true; }; }
    item.converted = () => ({ ext: '.mid', data: toMidi(s) }); found.push(item); o = s.end - 1;
  }
}
/** The driver keeps its version at F1CFCC and the address of the instrument table at F1CF84. */
export function bindSeq8(items, src) {
  if (src.dsp.toString('latin1', 0x1fcc, 0x1fcf) !== 'v0.') return 0; const regions = [{ start: 0, buf: src.buf }, ...(src.extra || [])], at = places(regions), table = src.dsp.readUInt32BE(0x1f84); let n = 0;
  for (const i of items) if (i.kind === 'seq8' && i.live && i.live(at, table)) n++; return n;
}
function toMidi(s) {
  const out = []; let t = 0; const vlq = (n) => { const l = [n & 127]; while ((n >>= 7)) l.unshift((n & 127) | 128); return l; }, put = (...x) => { out.push(...vlq(t), ...x); t = 0; };
  for (const [op, c, x, y] of s.ev) { if (op < 0) t += c; else if (op === 0) put(0x90 | c, x, y || 1); else if (op === 1) put(0x80 | c, x, 0); else if (op === 2) put(0xc0 | c, x & 127); else if (op === 3) put(0xb0 | c, 7, x & 127); else if (op === 4) put(0xb0 | c, 10, x & 127); else { const v = Math.max(0, Math.min(16383, 8192 + Math.round((((x | (y << 8)) << 16) >> 16) / 4096 * 4096))); put(0xe0 | c, v & 127, v >> 7); } }
  put(0xff, 0x2f, 0); const trk = Buffer.from([0, 0xff, 0x51, 3, 7, 0xa1, 0x20, ...out]), h = Buffer.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 100, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 0]); h.writeUInt32BE(trk.length, 18); return Buffer.concat([h, trk]);
}
