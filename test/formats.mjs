// Home-made cartridges in the formats of the wider catalog, each playing one steady note at a known pitch. No game data in here.
import { u32, cart, midi } from './material.mjs';
const u16 = (...x) => { const b = Buffer.alloc(x.length * 2); x.forEach((v, i) => b.writeUInt16BE(v & 65535, i * 2)); return b; }, CART = 0x800000;
/** n bytes of a sine wave with the given period. */
export const wave = (n, period, amp = 100) => Buffer.from(Int8Array.from({ length: n }, (_, i) => Math.round(amp * Math.sin((2 * Math.PI * i) / period))).buffer);
const stored = (d) => Buffer.concat([u32(-d.length), d]);
/** Super Burnout: file table at 2008, everything in "not packed" blocks. One instrument (nr 2), 64 rows, then back to the start. */
export function burnout() {
  const s = wave(1600, 32), delta = Buffer.from(s.map((v, i) => v - (i ? s[i - 1] : 0))), ins = Buffer.concat([u32(0, 0x4000, 1600, 1600), delta]), row = 16 * 7 + 1, m = Buffer.alloc(0x102 + 64 * row), map = Buffer.alloc(256); map[2] = 200; m[0x102] = 13; m[0x103] = 2; m[0x102 + row - 1] = 64 + 13; m[0x102 + 64 * row - 1] = 2;
  const list = Buffer.alloc(0x3fc), parts = [stored(ins)], at = 0x3fc; list.writeUInt32BE(at, 0); list.writeUInt32BE(at, 4); for (let i = 2; i < 255; i++) list.writeUInt32BE(at, i * 4);
  // the map and the module are only looked for in packed form (a positive size), so pack them as plain bytes: a 0 bit and eight more
  const pack = (d) => { const o = Buffer.alloc(Math.ceil(d.length * 9 / 8) + 8); d.forEach((v, i) => { const p = i * 9 + 1; for (let k = 0; k < 8; k++) if ((v >> (7 - k)) & 1) o[(p + k) >> 3] |= 128 >> ((p + k) & 7); }); return Buffer.concat([u32(d.length), o.subarray(0, (Math.ceil(d.length * 9 / 8) + 7) & ~3)]); };
  const b = cart([]); Buffer.concat([list, ...parts]).copy(b, 0x2008); pack(map).copy(b, 0x8000); pack(m).copy(b, 0x9000); return { cart: b, hz: 26590906 / 665 * 41014 / 65536 * 2 / 32, secs: 64 * 14 / (26590906 / 665 / 333) };
}
/** Val d'Isere: loader code with the addresses in it, player tables, one melodic track of four notes that repeats. */
export function valdisere() {
  const b = cart([]), at = 0x3314, put = (o, d) => d.copy(b, o), code = Buffer.from('41f90080357843f900f1b000303c040d22d851c8fffc203900f1b128303c000123c000f1b128203c00807000484023c000f1b3e441f900807200303c00d522d851c8fffc2009484023c000f1b4fc41f900807400303c000522d851c8fffc2009484023c000f1b2484840518051802239', 'hex'); put(at, code);
  put(at + 0x8a, Buffer.concat([u16(0x41f9), u32(CART + 0x7500), u16(0x303c, 3)])); put(0x3578, u32(0xd020e400)); put(0x3578 + 0x880, u32(...Array.from({ length: 12 }, (_, i) => Math.round(0x4000 * 2 ** (i / 12))))); put(0x3578 + 0x8b0, u32(...Array(32).fill(0x4000)));
  const ev = [0, 1, 0, 0]; for (let i = 0; i < 8; i++) ev.push((16 << 3) | 7, 90, 95); ev.push(0); put(0x7000, Buffer.from(ev)); put(0x7100, u16(0x100 | 72, 0, 0, 0)); put(0x7200, u32(1, 120, CART + 0x7100, CART + 0x7100));
  put(0x7400, Buffer.concat([u16(72, 1024, 0x4000, 0x100, 0x6000, 0x400), u32(CART + 0x8000, CART + 0x8000 + 1600, 1600 * 256)])); put(0x8000, wave(1600, 32)); return { cart: b, hz: 1024 * 16384 / 2 ** 14 / 4 / 256 * (26590906 / 1792) / 32, secs: 8 * 95 * 65536 / (120 * 3458) / 60 };
}
/** Fever Pitch: a score in Atari's layout and, right behind it, the table of its samples. */
export function feverPitch(at = 0x4000) {
  const ev = []; for (let i = 0; i < 48; i++) ev.push(i * 600, 0x80000000 | (0 << 21) | ((i === 45 ? 128 : i === 46 ? 192 : 256) << 7) | 127, i * 600 + 500, 0); const back = -(ev.length / 2 + 1); ev.push(48 * 600, (0x70000000 | ((back & 0xffff) << 4) | 15) >>> 0, 0x7fffffff, 0x70);
  const tab = at + ev.length * 4, n = 8, first = tab + n * 16, raw = wave(1600, 32), sq = Buffer.from(raw.map((v) => { const x = v << 24 >> 24, y = Math.round(Math.sqrt(Math.abs(x) * 128)); return Math.min(127, y) | (x < 0 ? 128 : 0); }));
  const t = Buffer.alloc(n * 16); for (let i = 0; i < n; i++) u32(CART + first, 1600 * 256, 0x7000, 1).copy(t, i * 16); return { data: Buffer.concat([u32(...ev), t, sq]), at, hz: 26590906 / 1216 / 32, secs: 48 * 600 / (26590906 / (277 * 76)) };
}
/** Theme Park / Syndicate: MIDI on the cartridge, instrument table and samples in packed files, the pitch table in the program. */
export function bullfrog() {
  const tab = Buffer.alloc(30 * 110); for (let i = 0; i < 110; i++) { tab[i * 30] = 0x5a; tab[i * 30 + 1] = 2; } tab[1] = 0; tab.writeUInt32BE(80, 10); tab.writeUInt32BE(1600, 18); tab.writeUInt32BE(1600, 26);
  const pitch = [367, 389, 412, 437]; for (let k = 4; k < 116; k++) pitch.push(Math.round(367 * 2 ** (k / 12))); const rom = Buffer.concat([Buffer.alloc(256, 1), u32(...pitch)]), smp = Buffer.concat([Buffer.alloc(80), wave(1600, 32), Buffer.alloc(100)]);
  return { rom, blocks: [Object.assign(tab, { at: 0x5000 }), Object.assign(smp, { at: 0x6000 })], midi: midi(), hz: (k) => Math.floor(Math.round(367 * 2 ** (k / 12)) / 87) * 8 / 1024 * (26590906 / 2368) / 32 };
}
/** The "v0.8" driver: one stream of notes, a bank of one instrument, and the driver's own mark. */
export function seq8() { const s = [0x20, 0]; for (let i = 0; i < 12; i++) s.push(0x00, 60, 100, 0xbf & (0x80 | 0), 180, 0x10, 60, 0xc0 | 20); const h = Buffer.concat([u16(s.length + 1), Buffer.from([127, 1, 0]), Buffer.from(s)]); return Buffer.concat([Buffer.from('2e387630', 'hex'), Buffer.alloc(60), h]); }
