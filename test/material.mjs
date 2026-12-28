// Makes every kind of test file from scratch: an original synthwave tune in each format the program knows,
// plus discs, damaged discs and piles of non-music. Nothing in here comes from a commercial game.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { render } from '../engine/render/openmpt.mjs';
import { wav } from '../engine/util.mjs';
let seed = 1984; export const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) / 16777216; export const reseed = (n) => { seed = n; };
export const noise = (n) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b[i] = rnd() * 256; return b; };
export const u32 = (...x) => { const b = Buffer.alloc(x.length * 4); x.forEach((v, i) => b.writeUInt32BE(v >>> 0, i * 4)); return b; };
const u16 = (...x) => { const b = Buffer.alloc(x.length * 2); x.forEach((v, i) => b.writeUInt16BE(v & 65535, i * 2)); return b; };

// ---- the instruments: signed 8-bit, tuned so that 32 samples are one cycle of the lowest octave
const TAU = Math.PI * 2, s8 = (n, f) => { const b = Buffer.alloc(n); for (let i = 0; i < n; i++) b.writeInt8(Math.max(-127, Math.min(127, Math.round(f(i, i / n)))), i); return b; };
const saw = (i, p, k) => { let v = 0; for (let h = 1; h <= k; h++) v += Math.sin(TAU * i * h / p) / h; return v; };
export function samples() {
  reseed(1984); let lp = 0;
  return [
    { name: 'neon bass', data: s8(4096, (i, t) => 88 * saw(i, 32, Math.max(1, Math.round(9 * (1 - t)))) * (1 - t) ** 0.6), vol: 60 },
    { name: 'kick', data: s8(3000, (i, t) => 125 * Math.sin(TAU * 34 * (1 - Math.exp(-i / 420)) * 0.35 + i * 0.022) * (1 - t) ** 1.4), vol: 64 },
    { name: 'gated snare', data: s8(3600, (i, t) => { lp = lp * 0.35 + (rnd() * 2 - 1) * 0.65; return (95 * lp + 40 * Math.sin(i * 0.14) * (1 - t) ** 4) * (t < 0.72 ? 1 - t * 0.35 : Math.max(0, (1 - t) * 1.2)); }), vol: 52 },
    { name: 'hat', data: s8(700, (i, t) => 80 * (rnd() * 2 - 1) * (1 - t) ** 2.5), vol: 26 },
    { name: 'glass arp', data: s8(3200, (i, t) => 80 * (Math.sin(TAU * i / 32 + 1.6 * (1 - t) * Math.sin(TAU * i * 2 / 32))) * (1 - t) ** 1.2), vol: 40 },
    { name: 'sunset lead', data: s8(6400, (i, t) => 60 * (saw(i, 32, 7) + saw(i, 32 * 1.0063, 7)) * 0.62 * Math.min(1, i / 300)), vol: 38, ls: 2560, ll: 3840 },
  ];
}
const PER = [428, 404, 381, 360, 339, 320, 302, 285, 269, 254, 240, 226], per = (n) => Math.round(PER[((n % 12) + 12) % 12] / 2 ** Math.floor(n / 12)); // 0 = C-2
/** The tune: eight patterns of outrun in A minor. shift transposes it so different files hold different music. */
export function song(shift = 0, tempo = 0) {
  const chords = [[-3, 0, 4], [-7, -3, 0], [0, 4, 7], [-5, -1, 2]], lead = [[9, 0, 0, 7, 0, 0, 4, 0, 7, 0, 0, 9, 0, 0, 12, 0], [12, 0, 0, 9, 0, 0, 5, 0, 9, 0, 0, 7, 0, 5, 4, 0], [4, 0, 0, 7, 0, 0, 12, 0, 11, 0, 0, 7, 0, 0, 4, 0], [2, 0, 0, 7, 0, 0, 11, 0, 14, 0, 0, 11, 0, 7, 2, 0]], pats = [];
  for (let p = 0; p < 6; p++) {
    const cells = Array.from({ length: 256 }, () => [0, 0, 0, 0]), put = (r, c, n, s, fx = 0, v = 0) => { cells[r * 4 + c] = [per(n), s, fx, v]; };
    for (let r = 0; r < 64; r++) {
      const ch = chords[r >> 4], q = r & 15;
      if (p !== 0 && q % 2 === 0) put(r, 0, ch[0] - 12 + shift + (q % 4 === 2 ? 12 : 0) , 1);
      if (p > 0) { if (q === 0 || q === 8 || (p > 2 && q === 10)) put(r, 1, 0, 2); else if (q === 4 || q === 12) put(r, 1, 0, 3); else if (q % 2 === 0) put(r, 1, 7, 4, 12, q % 4 ? 16 : 24); }
      if (q % 1 === 0 && p !== 4) put(r, 2, ch[[0, 1, 2, 1][q & 3]] + (q & 4 ? 12 : 0) + shift, 5, 12, [40, 22, 30, 18][q & 3]);
      if (p === 2 || p === 3 || p === 5) { const n = lead[r >> 4][q]; if (n) put(r, 3, n + shift, 6); } else if (p === 4 && q === 0) put(r, 3, ch[1] + shift, 6);
    }
    if (tempo && p === 0) { cells[3] = [cells[3][0], cells[3][1], 15, tempo]; }
    pats.push(cells);
  }
  return { pats, order: [0, 1, 2, 3, 4, 5, 2, 3] };
}
/** opts: tag, coding ('signed' | 'unsigned' | 'squared'), bank: false leaves the samples out */
export function mod({ only, title = 'coin-op sunset', shift = 0, tempo = 0, tag = 'M.K.', coding = 'signed', bank = true, tweak = '' } = {}) {
  const S = samples(), { pats, order } = song(shift, tempo); if (only) for (const p of pats) for (const c of p) if (!only.includes(c[1])) c.fill(0); const h = Buffer.alloc(20 + 31 * 30); h.write(title.slice(0, 20), 0, 'latin1');
  for (let i = 0; i < 31; i++) { const s = S[i], o = 20 + i * 30; if (!s) { h.writeUInt16BE(1, o + 28); continue; } h.write(s.name + tweak, o, 'latin1'); h.writeUInt16BE(s.data.length / 2, o + 22); h[o + 25] = s.vol; h.writeUInt16BE((s.ls || 0) / 2, o + 26); h.writeUInt16BE((s.ll || 2) / 2, o + 28); }
  const ord = Buffer.alloc(130); ord[0] = order.length; ord[1] = 127; order.forEach((x, i) => { ord[2 + i] = x; });
  const body = Buffer.concat(pats.map((c) => Buffer.from(c.flatMap(([p, s, f, v]) => [(s & 0xf0) | (p >> 8), p & 255, ((s & 15) << 4) | f, v])))), smp = Buffer.concat(S.map((s) => s.data));
  if (coding === 'unsigned') for (let i = 0; i < smp.length; i++) smp[i] ^= 128;
  if (coding === 'squared') for (let i = 0; i < smp.length; i++) { const v = smp.readInt8(i); smp[i] = (v < 0 ? 128 : 0) | Math.min(127, Math.round(Math.sqrt(Math.abs(v) * 127))); }
  return Buffer.concat([h, ord, tag ? Buffer.from(tag, 'latin1') : Buffer.alloc(0), body, bank ? smp : Buffer.alloc(0)]);
}

// ---- a cartridge: start address, a sound-output write, things placed at chosen spots, filler between
export function cart(items, size = 1 << 20) {
  reseed(7); const b = Buffer.alloc(size, 0xff); noise(0x2000).copy(b, 0); b.writeUInt32BE(0x04040404, 0x400); b.writeUInt32BE(0x00802000, 0x404); b.writeUInt32BE(0, 0x408);
  Buffer.from('33c000f1a148', 'hex').copy(b, 0x2010); let o = 0x3000; const at = [];
  for (const it of items) { noise(1000 + Math.floor(rnd() * 900) * 2).copy(b, o); o += 3000; at.push(o); it.copy(b, o); o += it.length + (it.length & 1); } b.at = at; return b;
}
/** The tune as a score for Atari's synth: (time, event) pairs, 80-byte instruments, squared samples. at = where it will sit in the cartridge. */
export function fulsyn(at) {
  const S = samples(), { pats, order } = song(), out = [], u = (...x) => out.push(u32(...x)); let len = 0; const addr = S.map((s) => { const a = at + len; len += s.data.length; return a; });
  const smp = Buffer.concat(S.map((s) => s.data)), patches = Buffer.concat(S.map((s, i) => { const n = s.data.length; return Buffer.concat([u32(28, s.ls ? 0x80000100 : 0x100, addr[i], 0x1000, ((s.ls || n) - (s.ls ? 0 : 2)) << 8 || n << 8, (s.ll || n) << 8, 0, 0, (n - 2) << 8), Buffer.alloc(40), u32(0x3fff)]); }));
  if (S.some((s) => s.ls)) { const k = S.findIndex((s) => s.ls), o = k * 80; u32((S[k].data.length - 2) << 8, S[k].ll << 8).copy(patches, o + 16); }
  let row = 0; for (const p of order) for (let r = 0; r < 64; r++, row++) for (let c = 0; c < 4; c++) { const [pr, s] = pats[p][r * 4 + c]; if (!pr) continue; const f = Math.min(16383, Math.round(7093789.2 / (pr * 2) / 20776.5 * 256)); u(200 + row * 132 + c, (0x80000000 | (c << 26) | ((s - 1) << 21) | (f << 7) | [120, 127, 110, 40, 60, 70][s - 1]) >>> 0); }
  for (let c = 0; c < 4; c++) u(200 + row * 132 + c, c << 26); u(0x7fffffff, 0x7fffffff);
  const p2 = Buffer.concat([u16(0, S.length), patches]); return { data: Buffer.concat([smp, p2, Buffer.concat(out)]), scoreAt: at + smp.length + p2.length };
}
/** A plain packer in the TPWM layout: short back-references and single bytes. */
export function tpwm(d) {
  const out = [Buffer.from('TPWM'), u32(d.length)], last = new Map(); let i = 0;
  while (i < d.length) { let bits = 0; const b = []; for (let k = 7; k >= 0 && i < d.length; k--) { const key = d.toString('latin1', i, i + 3), j = last.get(key); let n = 0; if (j !== undefined && i - j < 4096) while (n < 18 && i + n < d.length && d[j + n] === d[i + n]) n++; const step = n >= 3 ? n : 1; if (n >= 3) { bits |= 1 << k; const x = i - j; b.push(((x >> 4) & 0xf0) | (n - 3), x & 255); } else b.push(d[i]); for (let q = 0; q < step; q++) last.set(d.toString('latin1', i + q, i + q + 3), i + q); i += step; } out.push(Buffer.from([bits, ...b])); }
  return Buffer.concat(out);
}
// ---- Doom's format
export function doomWad() {
  const S = samples(), lumps = [], add = (name, data) => lumps.push([name, data]), dc = (s) => Buffer.from(s.data.map((x) => x ^ 128));
  add('INSTSTRT', Buffer.alloc(0)); const inst = (n, s) => { const d = dc(s); return Buffer.concat([u32(d.length, s.ls || 0, (s.ls || 0) + (s.ll || 0), s.ls ? 2 : 0, 0, 0, 0), d]); };
  add('I_038', inst('b', S[0])); add('P_035', inst('k', S[1])); add('P_040', inst('s', S[2])); add('I_010', inst('a', S[4])); lumps.forEach((l) => { l[0] = l[0].replace(/^([IP])_/, '$1'); }); add('INSTEND', Buffer.alloc(0));
  const ev = [], { pats, order } = song(0), mapI = { 1: [0, 38], 2: [1, 128 + 35], 3: [1, 128 + 40], 5: [2, 10] }; let delay = 0;
  const out = (...b) => { ev.push(Buffer.from([delay, ...b])); delay = 0; }; out(0x30, ...u32(176)); 
  for (const p of order) for (let r = 0; r < 64; r++) { for (let c = 0; c < 4; c++) { const [pr, s] = pats[p][r * 4 + c], m = mapI[s]; if (!pr || !m) continue; const st = Math.round(7093789.2 / (pr * 2) / 22050 * 65536); out(0x10 | m[0], m[1], [90, 120, 100, 0, 50][s - 1] ?? 60, 0, st >> 16, (st >> 8) & 255, st & 255); } delay += 15; }
  add('M_NEON', Buffer.concat([...ev, Buffer.from([delay])])); add('E1M1', noise(3000));
  let o = 12; const dir = [], body = []; for (const [n, d] of lumps) { const pad = (4 - (d.length & 3)) & 3; dir.push([o, d.length, n]); body.push(d, Buffer.alloc(pad)); o += d.length + pad; }
  return Buffer.concat([Buffer.from('IWAD'), u32(lumps.length, o), ...body, ...dir.map(([p, n, name]) => { const e = Buffer.alloc(16); u32(p, n).copy(e); e.write(name, 8, 'latin1'); return e; })]);
}
// ---- Cinepak film: a drawn sunset over a moving grid, and a real soundtrack. chunky splits it the way CD films are.
const W = 320, H = 240, SUN = Array.from({ length: 10 }, (_, i) => [200 - i * 9, -60 + i * 9, 40 + i * 3]), SKY = Array.from({ length: 16 }, (_, i) => [24 + i * 5, 28 - i, 6 + i * 3]);
/** The color of one 2 x 2 tile, as brightness and two color differences. */
function tile(x, y, f) {
  if (y < 60) { const d = Math.hypot(x - 80, y - 44); if (d < 30 && !(y > 40 && (y + (f >> 1)) % 6 < 2)) return SUN[Math.min(9, Math.max(0, (y - 14) >> 2))]; return (x * 73 + y * 151) % 997 < 4 && y < 40 && (x + f) % 9 ? [230, 0, 0] : SKY[Math.min(15, y >> 2)]; }
  const z = 60 / (y - 58), line = Math.floor(z * 6 + f / 6) !== Math.floor(60 / (y - 57) * 6 + f / 6), up = Math.abs(((x - 80) * z / 6) % 5) < z / 5; return line || up ? [150, 40, 60] : [18, 14, 6];
}
const CL = (v) => Math.max(0, Math.min(255, v));
/** What a decoder has to show for frame f, as rows of r, g, b. */
export function picture(f) { const o = Buffer.alloc(W * H * 3); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const [l, u, v] = tile(x >> 1, y >> 1, f), p = (y * W + x) * 3; o[p] = CL(l + 2 * v); o[p + 1] = CL(l - (u >> 1) - v); o[p + 2] = CL(l + 2 * u); } return o; }
function cinepak(f) {
  const strips = [], first = f % 24 === 0;
  for (let s = 0; s < 2; s++) {
    const book = [], num = new Map(), of = (x, y, g) => { const c = tile(x, y, g), k = c.join(); if (!num.has(k)) { num.set(k, book.length); book.push(c); } return num.get(k); }, out = []; let word = null, left = 0; const bit = (b) => { if (!left) { word = Buffer.alloc(4); out.push(word); left = 32; } left--; if (b) word.writeUInt32BE((word.readUInt32BE() | (1 << left)) >>> 0); };
    const blocks = []; for (let y = s * 60; y < s * 60 + 60; y += 2) for (let x = 0; x < 160; x += 2) { const at = [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]]; blocks.push([at.map(([a, b]) => of(a, b, f)), !first && at.every(([a, b]) => tile(a, b, f).join() === tile(a, b, f - 1).join())]); }
    for (const [t, same] of blocks) { if (!first) { bit(!same); if (same) continue; } const flat = t.every((k) => k === t[0]); bit(!flat); out.push(Buffer.from(flat ? [t[0]] : t)); }
    if (book.length > 256) throw new Error('too many colors'); const c = Buffer.concat(book.map(([l, u, v]) => Buffer.from([l, l, l, l, u & 255, v & 255]))), chunk = (id, d) => Buffer.concat([u16(id, d.length + 4), d]);
    const part = Buffer.concat(Array.from({ length: 8 }, (_, k) => { const m = Array.from({ length: 32 }, (_, i) => (k * 32 + i < book.length ? 1 : 0)), a = c.subarray(k * 192, Math.min(c.length, k * 192 + 192)); return Buffer.concat([u32(m.reduce((q, b) => ((q << 1) | b) >>> 0, 0)), a]); }));
    const pics = Buffer.concat(out), body = first ? [chunk(0x2000, c), chunk(0x2200, c), chunk(0x3000, pics)] : [chunk(0x2100, part), chunk(0x2300, part), chunk(0x3100, pics)], d = Buffer.concat(body); strips.push(Buffer.concat([u16(first ? 0x1000 : 0x1100, d.length + 12, 0, 0, 120, W), d]));
  }
  const d = Buffer.concat(strips), h = u32(d.length + 10); h[0] = first ? 0 : 1; return Buffer.concat([h, u16(W, H, 2), d]);
}
export function film(pcm, { chunky = false, sclk = 18, bits16 = true, stereo = true, squared = false, adsc = true, sound = true, late = false } = {}) {
  const fps = 12, rate = 26593900 / (64 * (sclk + 1)), bps = (bits16 ? 2 : 1) * (stereo ? 2 : 1), secs = pcm.pcm.length / 2 / pcm.rate, n = Math.floor(secs * fps), blocks = []; let from = 0; reseed(3);
  const sample = (k, c) => { const x = k * pcm.rate / rate, i = Math.floor(x), f = x - i, g = (j) => pcm.pcm[j * 2 + c] ?? 0; return g(i) * (1 - f) + g(i + 1) * f; };
  for (let f = 0; f < n; f++) {
    const to = Math.floor((f + 1) / fps * rate) & ~3, a = Buffer.alloc((to - from) * bps); let p = 0;
    for (let k = from; k < to; k++) for (let c = 0; c < (stereo ? 2 : 1); c++) { const v = Math.max(-32768, Math.min(32767, stereo ? sample(k, c) : (sample(k, 0) + sample(k, 1)) / 2)); if (bits16) { a.writeInt16BE(v | 0, p); p += 2; } else if (squared) { a[p++] = (v < 0 ? 128 : 0) | Math.min(127, Math.round(Math.sqrt(Math.abs(v) / 2))); } else a[p++] = (v / 256) + 128; }
    from = to; if (sound) blocks.push([0x7fffffff, 1, a]); const v = cinepak(f); blocks.push([(f ? 0x80000000 : 0) | (f * 50), 50, v]);
  }
  const fd = Buffer.concat([Buffer.from('FDSC'), u32(20), Buffer.from('cvid'), u32(H, W)]), ad = adsc ? Buffer.concat([Buffer.from('ADSC'), u32(20, (squared ? 4 : 0) | (bits16 ? 2 : 0) | (stereo ? 1 : 0), sclk, 0)]) : Buffer.alloc(0);
  const stab = (bl) => { let o = 0; const r = bl.map(([t, d, x]) => { const e = u32(o + (late && t === 0x7fffffff ? x.length : 0), x.length, t, d); o += x.length; return e; }); return Buffer.concat([Buffer.from('STAB'), u32(16 + r.length * 16, 600, r.length), ...r]); };
  const head = (tab) => { const inner = Buffer.concat([fd, ad, tab]); return Buffer.concat([Buffer.from('FILM'), u32(16 + inner.length, 0x01000000, 0), inner]); };
  if (!chunky) return Buffer.concat([head(stab(blocks)), ...blocks.map((x) => x[2])]);
  const groups = []; for (let i = 0; i < blocks.length; i += 24) groups.push(blocks.slice(i, i + 24)); let o = 0; const sync = Buffer.from('SyNc'), chunks = groups.map((g) => { const c = Buffer.concat([Buffer.from('SyNc'.repeat(16)), stab(g), ...g.map((x) => x[2])]); return Buffer.concat([c, Buffer.alloc((2352 - (c.length % 2352)) % 2352)]); });
  const rec = chunks.map((c, i) => { const e = Buffer.concat([u32(o, c.length, i * 600), sync]); o += c.length; return e; });
  return Buffer.concat([head(Buffer.concat([Buffer.from('CTAB'), u32(16 + rec.length * 16, 600, rec.length), ...rec])), ...chunks]);
}
export function midi() { const t = [0, 0xff, 0x51, 3, 7, 0xa1, 0x20]; for (const n of [57, 60, 64, 69, 64, 60]) t.push(0, 0x90, n, 90, 48, 0x80, n, 0); t.push(0, 0xff, 0x2f, 0); return Buffer.concat([Buffer.from('MThd'), u32(6), u16(0, 1, 96), Buffer.from('MTrk'), u32(t.length), Buffer.from(t)]); }
export function aiff(a) { const n = a.pcm.length / a.channels, d = Buffer.alloc(a.pcm.length * 2); a.pcm.forEach((v, i) => d.writeInt16BE(v, i * 2)); const e = Math.floor(Math.log2(a.rate)), comm = Buffer.concat([Buffer.from('COMM'), u32(18), u16(a.channels), u32(n), u16(16, 16383 + e), u32(a.rate * 2 ** (31 - e)), u32(0)]), ss = Buffer.concat([Buffer.from('SSND'), u32(d.length + 8, 0, 0), d]); return Buffer.concat([Buffer.from('FORM'), u32(4 + comm.length + ss.length), Buffer.from('AIFF'), comm, ss]); }

// ---- discs
const SEC = 2352, whole = (b) => Buffer.concat([b, Buffer.alloc((SEC - (b.length % SEC)) % SEC)]), swap = (b) => { const c = Buffer.from(b); c.swap16(); return c; };
export const redbook = (a) => whole(Buffer.from(a.pcm.buffer, a.pcm.byteOffset, a.pcm.byteLength)), silence = (s) => Buffer.alloc(Math.round(s * 75) * SEC);
/** A Jaguar data track: ATRI marker, header, parts with 64-byte markers, trailer, all byte-swapped as on a real disc. */
export function dataTrack(parts, { header = true, boot = false } = {}) {
  const out = [Buffer.alloc(SEC * 2)]; if (header) out.push(Buffer.from('ATRI'.repeat(16)), Buffer.from('ATARI APPROVED DATA HEADER ATRI '), ...(boot ? [u32(0x4000, 8192)] : []));
  for (const [code, d] of parts) out.push(Buffer.alloc((64 - (Buffer.concat(out).length & 63)) & 63), Buffer.from(code.repeat(16)), d, Buffer.alloc((4 - (d.length & 3)) & 3));
  if (header) out.push(Buffer.from('ATARI APPROVED DATA TAILER ATRI ')); return swap(whole(Buffer.concat([...out, Buffer.alloc(SEC)])));
}
/** Sound cut into pieces with other data between them, the way games stream music and pictures together. */
export function interleaved(a, piece = 32768, other = 49152) { reseed(11); const d = Buffer.alloc(a.pcm.length * 2); a.pcm.forEach((v, i) => d.writeInt16BE(v, i * 2)); const out = []; for (let o = 0; o < d.length; o += piece) out.push(d.subarray(o, o + piece), noise(other)); return Buffer.concat(out); }
/** Two songs woven for double-speed reading: left words carry one, right words the other. */
export function woven(a, b, { swapPhase = false } = {}) { const n = Math.min(a.pcm.length, b.pcm.length) >> 1, o = new Int16Array(n * 4 + 4); const s = swapPhase ? 2 : 0; for (let i = 0; i < n; i++) { o[s + i * 4] = a.pcm[i * 2]; o[s + i * 4 + 1] = b.pcm[i * 2]; o[s + i * 4 + 2] = a.pcm[i * 2 + 1]; o[s + i * 4 + 3] = b.pcm[i * 2 + 1]; } return whole(Buffer.from(o.buffer)); }
/** Three song slots and four strings of effects side by side, one frame per 16 bytes at 22,050 Hz, a marker every megabyte. */
export function songStream(songs, { seconds = 20 } = {}) {
  const root = (v) => Math.sign(v) * Math.min(127, Math.round(Math.sqrt(Math.abs(v) / 2))), n = seconds * 22050, out = [Buffer.alloc(65536)]; reseed(5);
  for (let i = 0, room = 61434; i < n; i += room, room = 65532) {
    const m = Math.min(room, n - i), b = Buffer.alloc(m * 16);
    for (let k = 0; k < m; k++) { const o = k * 16, t = i + k; b[o] = 0x80; b[o + 1] = 1; [1, 2, 4].forEach((slot, j) => { const a = songs[j].pcm, q = t * 4; if (q + 1 < a.length) { b.writeInt8(root(a[q + 1]), o + slot * 2); b.writeInt8(root(a[q]), o + slot * 2 + 1); } }); b.writeInt8(Math.round(60 * Math.sin((t % 9000) ** 1.3 / 40)), o + 6); }
    out.push(b, Buffer.alloc(64, '1'));
  }
  return Buffer.concat(out);
}
/** A whole video in a fake AIFF header, as Atari's disc tools wrap it. */
export const wrappedFilm = (f) => { const n = f.length + (-f.length & 3), c = Buffer.concat([Buffer.from('COMM'), u32(18), u16(2), u32(n >> 2), u16(16, 16398), u32(44100 * 65536, 0)]); return Buffer.concat([Buffer.from('FORM'), u32(4 + c.length + 16 + n), Buffer.from('AIFF'), c, Buffer.from('SSND'), u32(n + 8, 0, 0), f, Buffer.alloc(n - f.length)]); };
const msf = (n) => [Math.floor(n / 4500), Math.floor(n / 75) % 60, n % 75].map((x) => String(x).padStart(2, '0')).join(':');
/** tracks: [{session, data}]. style 'multi' = one file per track, 'single' = one file, session tag optional */
export function writeCue(dir, name, tracks, { single = false, tag = true } = {}) {
  let cue = '', ses = 0, off = 0; if (single) { fs.writeFileSync(path.join(dir, `${name}.bin`), Buffer.concat(tracks.map((t) => t.data))); cue += `FILE "${name}.bin" BINARY\r\n`; }
  tracks.forEach((t, i) => { const n = String(i + 1).padStart(2, '0'); if (tag && t.session !== ses) cue += `REM SESSION ${String(ses = t.session).padStart(2, '0')}\r\n`; if (!single) { fs.writeFileSync(path.join(dir, `${name} (Track ${n}).bin`), t.data); cue += `FILE "${name} (Track ${n}).bin" BINARY\r\n`; } cue += `  TRACK ${n} AUDIO\r\n    INDEX 01 ${msf(off)}\r\n`; if (single) off += t.data.length / SEC; });
  fs.writeFileSync(path.join(dir, `${name}.cue`), cue); return path.join(dir, `${name}.cue`);
}
const lbas = (tracks) => { let l = 0, s = 1; return tracks.map((t) => { if (t.session !== s) { l += 11400; s = t.session; } const r = l; l += t.data.length / SEC; return { lba: r, end: l }; }); };
export function writeCcd(dir, name, tracks) {
  const L = lbas(tracks), e = []; for (const s of [1, 2]) { const k = tracks.map((t, i) => i).filter((i) => tracks[i].session === s); e.push([s, 0xa2, L[k.at(-1)].end, 0], ...k.map((i) => [s, i + 1, L[i].lba, 0])); }
  fs.writeFileSync(path.join(dir, `${name}.ccd`), `[CloneCD]\r\nVersion=3\r\n[Disc]\r\nTocEntries=${e.length}\r\nSessions=2\r\n` + e.map(([s, p, l, c], i) => `[Entry ${i}]\r\nSession=${s}\r\nPoint=0x${p.toString(16)}\r\nADR=0x01\r\nControl=0x0${c}\r\nPLBA=${l}\r\n`).join(''));
  fs.writeFileSync(path.join(dir, `${name}.img`), Buffer.concat(tracks.map((t) => t.data))); return path.join(dir, `${name}.ccd`);
}
export function writeMds(dir, name, tracks) {
  const h = Buffer.alloc(0x58 + 48 + tracks.length * 88), L = lbas(tracks); h.write('MEDIA DESCRIPTOR', 0, 'latin1'); h[16] = 1; h[17] = 3; h.writeUInt16LE(2, 0x14); h.writeUInt32LE(0x58, 0x50); let tb = 0x58 + 48, k = 0, off = 0; const ex = tb + tracks.length * 80;
  for (const s of [1, 2]) { const p = 0x58 + (s - 1) * 24, own = tracks.filter((t) => t.session === s); h.writeUInt16LE(s, p + 8); h[p + 10] = own.length; h.writeUInt32LE(tb, p + 20); for (const t of own) { h[tb] = 0xa9; h[tb + 4] = k + 1; h.writeUInt32LE(ex + k * 8, tb + 12); h.writeUInt16LE(SEC, tb + 16); h.writeUInt32LE(L[k].lba, tb + 0x24); h.writeBigUInt64LE(BigInt(off), tb + 0x28); h.writeUInt32LE(t.data.length / SEC, ex + k * 8 + 4); off += t.data.length; tb += 80; k++; } }
  fs.writeFileSync(path.join(dir, `${name}.mds`), h); fs.writeFileSync(path.join(dir, `${name}.mdf`), Buffer.concat(tracks.map((t) => t.data))); return path.join(dir, `${name}.mds`);
}
export function writeNrg(dir, name, tracks) {
  const q = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; }, ch = []; let off = 0;
  for (const s of [1, 2]) { const own = tracks.filter((t) => t.session === s), r = own.map((t) => { const a = off; off += t.data.length; return Buffer.concat([Buffer.alloc(12), u16(SEC, 0x0700, 1), q(a), q(a), q(off)]); }), b = Buffer.concat([Buffer.alloc(22), ...r]); ch.push(Buffer.from('DAOX'), u32(b.length), b); }
  ch.push(Buffer.from('END!'), u32(0)); fs.writeFileSync(path.join(dir, `${name}.nrg`), Buffer.concat([...tracks.map((t) => t.data), ...ch, Buffer.from('NER5'), q(off)])); return path.join(dir, `${name}.nrg`);
}
export function zip(name, data) {
  const c = zlib.deflateRawSync(data), n = Buffer.from(name), crc = zlib.crc32(data), f = (sig, extra) => { const b = Buffer.alloc(extra ? 46 : 30); b.writeUInt32LE(sig, 0); const o = extra ? 6 : 4; b.writeUInt16LE(20, o); b.writeUInt16LE(8, o + 4); b.writeUInt32LE(crc, o + 10); b.writeUInt32LE(c.length, o + 14); b.writeUInt32LE(data.length, o + 18); b.writeUInt16LE(n.length, o + 22); return b; };
  const l = Buffer.concat([f(0x04034b50, false), n, c]), d = Buffer.concat([f(0x02014b50, true), n]), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(1, 8); e.writeUInt16LE(1, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(l.length, 16); return Buffer.concat([l, d, e]);
}
// ---- things that are not music
export function pictures(n) { reseed(5); const b = Buffer.alloc(n); for (let y = 0, o = 0; o + 640 <= n; y++) for (let x = 0; x < 320; x++, o += 2) b.writeUInt16BE(((Math.floor(x / 10) & 31) << 11) | ((Math.floor(y / 4) & 31) << 6) | ((x ^ y) & 31), o); return b; }
export function codeLike(n) { reseed(6); const ops = [0x4e71, 0x2079, 0x00f0, 0x33fc, 0x4e75, 0x303c, 0x51c8, 0xfffc, 0x0000, 0x0001, 0x7000, 0x4eb9, 0x0080, 0x2a00], b = Buffer.alloc(n); for (let o = 0; o + 2 <= n; o += 2) b.writeUInt16BE(rnd() < 0.8 ? ops[Math.floor(rnd() * ops.length)] : Math.floor(rnd() * 65536), o); return b; }
export const tables = (n) => { const b = Buffer.alloc(n); for (let o = 0; o + 4 <= n; o += 4) b.writeUInt32BE(0x802000 + (o * 13) % 90000, o); return b; };
export const renderSong = (o, secs) => render(mod(o), { maxSeconds: secs });
export { wav };
