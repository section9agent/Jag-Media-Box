// Home-made cartridges in the formats that were worked out from real games. No game data in here: the tune is this program's own.
import { u32 } from './material.mjs';
const PERIODS = [0, 856, 808, 762, 720, 678, 640, 604, 570, 538, 508, 480, 453, 428, 404, 381, 360, 339, 320, 302, 285, 269, 254, 240, 226, 214, 202, 190, 180, 170, 160, 151, 143, 135, 127, 120, 113];
const u16 = (...x) => { const b = Buffer.alloc(x.length * 2); x.forEach((v, i) => b.writeUInt16BE(v & 65535, i * 2)); return b; };
class Bits { constructor() { this.a = []; this.n = 0; } put(v, k) { for (let i = k - 1; i >= 0; i--, this.n++) { if (!(this.n & 7)) this.a.push(0); this.a[this.n >> 3] |= ((v >> i) & 1) << (7 - (this.n & 7)); } } get buf() { return Buffer.from(this.a); } }
function parts(m) {
  const ins = [], len = m[950], orders = [...m.subarray(952, 952 + len)], n = Math.max(...m.subarray(952, 1080)) + 1; let p = 1084 + n * 1024;
  for (let i = 0; i < 31; i++) { const o = 20 + i * 30, L = m.readUInt16BE(o + 22) * 2; if (!L) continue; ins.push({ i, name: `part${i + 1}.snd`, vol: m[o + 25], ls: m.readUInt16BE(o + 26) * 2, ll: m.readUInt16BE(o + 28) * 2, data: m.subarray(p, p + L) }); p += L; }
  return { ins, orders, n, pats: m.subarray(1084, 1084 + n * 1024) };
}
/** Atari Karts' packer: real copies for repeats, plain bytes for the rest. */
export function mdc1(d, name = 'TUNE.MOD') {
  const w = new Bits(), seen = new Map(); let i = 0;
  while (i < d.length) {
    const k = i + 3 <= d.length ? d.readUIntBE(i, 3) : -1, j = seen.get(k); let n = 0; if (j !== undefined && i - j < 8000) while (n < 18 && i + n < d.length && d[j + n] === d[i + n] && j + n < i) n++;
    const at = j !== undefined ? (j + 1) & 8191 : 0; if (n >= 3 && at) { w.put(0, 1); w.put(at, 13); w.put(n - 3, 4); } else { n = 1; w.put(1, 1); w.put(d[i], 8); }
    for (let q = 0; q < n; q++, i++) if (i + 3 <= d.length) seen.set(d.readUIntBE(i, 3), i);
  }
  w.put(0, 14); const label = Buffer.alloc(12); label.write(name); return Buffer.concat([label, u32(0), Buffer.from('MDC1'), u32(d.length), w.buf]);
}
/** One bank of named samples, and songs that only carry the names. */
export function sharedBank(mod) {
  const p = parts(mod), names = Buffer.from(p.ins.map((x) => `${x.i + 1}x\0`).join('')), pad = Buffer.alloc((4 - (names.length & 3)) & 3), N = 8 + (p.ins.length + 1) * 4; let o = N + names.length + pad.length; const off = p.ins.map((x) => { const a = o; o += x.data.length; return a; });
  const song = Buffer.from(mod.subarray(0, 1084 + p.n * 1024)); for (const x of p.ins) { song.fill(0, 20 + x.i * 30, 42 + x.i * 30); song.write(`${x.i + 1}x`, 20 + x.i * 30); }
  return { bank: Buffer.concat([u32(p.ins.length, N, ...off, o), names, pad, ...p.ins.map((x) => x.data)]), song };
}
/** Ultra Vortek's layout: song block, sample bank with sizes, and the lists that tie them together. at = where it sits in the cartridge. */
export function mmu2(mod, at) {
  const p = parts(mod), recs = Buffer.alloc(31 * 46), pat = Buffer.alloc(p.pats.length); for (let i = 0; i < 31; i++) recs.writeUInt16BE(1, i * 46 + 40);
  for (const x of p.ins) { const o = x.i * 46, looped = x.ll > 2; recs.write(x.name, o); recs.writeUInt16BE((looped ? x.ls : x.data.length) / 2, o + 34); if (looped) { recs.writeUInt16BE(x.ls, o + 38); recs.writeUInt16BE(x.ll / 2, o + 40); } recs.writeUInt16BE(x.vol, o + 42); recs.writeUInt16BE(8363, o + 44); }
  for (let q = 0; q < pat.length; q += 4) { const b = p.pats; pat.writeUInt16BE((((b[q] & 0xf0) | (b[q + 2] >> 4)) << 11) | ((b[q] & 7) << 8) | b[q + 1], q); pat[q + 2] = b[q + 2] & 15; pat[q + 3] = b[q + 3]; }
  const ord = Buffer.alloc(128); p.orders.forEach((v, i) => { ord[i] = v; }); const body = Buffer.concat([u16(0), recs, u16(p.orders.length), ord, pat]), block = Buffer.concat([Buffer.from('MMU2'), u32(body.length), body]);
  const base = 0x800000 + at, rec = 12, list = rec + 6 + 32, smp = list + 4, first = smp + p.ins.length * 4; let o = first; const adr = p.ins.map((x) => { const a = o; o += 4 + x.data.length; return a; });
  const record = Buffer.concat([u32(base + o), Buffer.from([6, 0]), Buffer.from(p.ins.map((_, i) => i)), Buffer.from([255])]), pad = Buffer.alloc(38 - record.length);
  return { data: Buffer.concat([u32(base + list, base + smp, 0), record, pad, u32(base + rec), u32(...adr.map((a) => base + a)), ...p.ins.flatMap((x) => [u32(x.data.length), x.data]), block]), songAt: at + o };
}
/** Pinball Fantasies: the row format, its packer with three code tables, and the code that names the bank. */
export function sng(mod, at) {
  const p = parts(mod), n = Math.max(...p.ins.map((x) => x.i)) + 1, adr = Buffer.alloc(128), ins = Buffer.alloc(n * 8); let o = 0;
  for (const x of p.ins) { adr.writeUInt32BE(o, x.i * 4); const q = x.i * 8; ins.writeUInt16BE(x.data.length / 2, q); ins[q + 3] = x.vol; const looped = x.ll > 2; ins.writeUInt16BE(looped ? x.ls / 2 : 0, q + 4); ins.writeUInt16BE(looped ? x.ll / 2 : 1, q + 6); o += x.data.length; }
  const pats = []; for (let k = 0; k < p.n; k++) { const out = []; for (let q = 0; q < 1024; q += 4) { const b = p.pats, z = k * 1024 + q, s = (b[z] & 0xf0) | (b[z + 2] >> 4), note = Math.max(0, PERIODS.indexOf(((b[z] & 15) << 8) | b[z + 1])), fx = b[z + 2] & 15; let v = b[z + 3]; if (fx === 15 && v > 1) v--; if (!s && !note && !fx && !v) { out.push(255); continue; } const w = (s << 10) | (note << 4) | fx; out.push((w >> 8) | (v ? 128 : 0), w & 255); if (v) out.push(v); } pats.push(Buffer.from(out)); }
  const ord = Buffer.from([...p.orders, 255]), tab = 14 + n * 8, head = Buffer.alloc(14); head.writeUInt16BE(n, 0); head.writeUInt32BE(tab + p.n * 2, 2); let a = tab + p.n * 2 + ord.length; const pos = pats.map((x) => { const v = a; a += x.length; return v; });
  const plain = Buffer.concat([adr, head, ins, u16(...pos), ord, ...pats]);
  // Packing: runs of 1 to 7 plain bytes, then a copy of 2 or more; every table is made of 3-bit codes.
  const w = new Bits(), gamma = (v) => (v < 2 ? [v, 0, 0] : [32 - Math.clz32(v), v - (1 << (31 - Math.clz32(v))), 31 - Math.clz32(v)]), put = (v, bits) => { const [c, x, k] = gamma(v); w.put(c, bits); if (k) w.put(x, k); };
  const seen = new Map(); let i = 0; const find = (q) => { const j = q + 3 <= plain.length ? seen.get(plain.readUIntBE(q, 3)) : undefined; if (j === undefined || q - j > 16000) return null; let k = 0; while (k < 60 && q + k < plain.length && plain[j + k] === plain[q + k]) k++; return k >= 3 ? [q - j, k] : null; };
  const mark = (q) => { if (q + 3 <= plain.length) seen.set(plain.readUIntBE(q, 3), q); };
  while (i < plain.length) { const from = i; let hit = null; while (i < plain.length && i - from < 100000 && !(hit = find(i))) mark(i++); put(i - from, 4); for (let q = from; q < i; q++) w.put(plain[q], 8); if (i >= plain.length) break; put(hit[1] - 2, 4); put(hit[0] - 1, 4); for (let q = 0; q < hit[1]; q++) mark(i++); }
  const book = Buffer.from([14 | 0x40, ...Array(8).fill(0x44)].slice(0, 9)), name = Buffer.from('C:\\TUNE.SNG'); name[name.length - 1] |= 128;
  const le = (v) => Buffer.from([v & 255, (v >> 8) & 255, v >> 16]), body = Buffer.concat([book, book, book, w.buf]), file = Buffer.concat([Buffer.from([0x16]), le(body.length + 3), name, le(plain.length), body]);
  const code = Buffer.concat([Buffer.from('2218d2bc', 'hex'), u32(0x800000 + at + 14), Buffer.from('22c151c8fff4', 'hex')]);
  return { data: Buffer.concat([code, ...p.ins.map((x) => x.data), file]), plain };
}
