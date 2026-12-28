// Songs of Arch Rivals' tracker ("ARTV01"), used by Cannon Fodder, Dragon: The Bruce Lee Story and, signed "ARMED1", Worms. Any number of voices, two effects per note.
// "ARTV01", at 32 the title, at 64 u32 voices, at 68 u32 patterns, at 72 the order list ended by FF, at 328 one speaker place per voice, at 360 u32 instruments
// (all low byte first), then per instrument u32 length, loop start, volume, then for each voice all its patterns: cells of note, instrument, effect, value, effect, value,
// where FF n in front means that the cell lasts n rows. The samples of one song follow each other in a block of their own whose size is the sum of the lengths.
import { sound, playTicks, measure } from '../render/voices.mjs';
import { cleanText } from '../util.mjs';
const BASE = [1712, 1616, 1525, 1440, 1357, 1281, 1209, 1141, 1077, 1017, 961, 907], CLOCK = 3579546;   // from the player's own table
export function readArt(b, o) {
  if (o + 380 > b.length) return null; const voices = b.readUInt32LE(o + 64), count = b.readUInt32LE(o + 68), ni = b.readUInt32LE(o + 360); if (!voices || voices > 32 || !count || count > 256 || !ni || ni > 255) return null;
  const orders = []; for (let i = 0; i < 256 && b[o + 72 + i] !== 255; i++) orders.push(b[o + 72 + i]); if (!orders.length || Math.max(...orders) >= count) return null;
  const inst = []; let total = 0; for (let i = 0; i < ni; i++) { const p = o + 364 + i * 12, x = { at: total, len: b.readUInt32LE(p), loop: b.readUInt32LE(p + 4), vol: b.readUInt32LE(p + 8) }; if (x.len > 4e6 || x.loop > x.len || x.vol > 255) return null; total += x.len; inst.push(x); }
  let p = o + 364 + ni * 12, odd = 0, notes = 0; const pats = [];
  for (let v = 0; v < voices; v++) { const list = []; for (let k = 0; k < count; k++) { const rows = []; while (rows.length < 64) { let n = 1; if (b[p] === 255) { n = b[p + 1]; p += 2; } if (!n || p + 6 > b.length) return null; const c = [...b.subarray(p, p + 6)]; p += 6; if (c[0] > 121) return null; if (c[0]) notes += n; if (c[2] > 15 || c[4] > 15) odd++; for (; n && rows.length < 64; n--) rows.push(c); } list.push(rows); } pats.push(list); }
  return { voices, count, orders, inst, total, pats, notes, odd, end: p, pan: [...b.subarray(o + 328, o + 328 + voices)], title: cleanText(b.subarray(o + 32, o + 64)) };
}
const period = (n) => Math.max(1, BASE[n % 12] >> Math.floor(n / 12));
export const artPlayer = (s, bank) => (m) => {
  const cut = (x, from) => sound(new Int8Array(bank.buffer, bank.byteOffset + x.at, Math.min(x.len, bank.length - x.at)), from, undefined, x.loop ? [Math.max(0, x.loop - 2), x.len] : null), ch = s.pan.map((p) => ({ pan: Math.min(255, p * 16), vol: 0, per: 0, ins: 0, note: 0, port: 0, step: 0, target: 0, vib: false, vs: 0, vd: 0, vp: 0, range: 8 }));
  let speed = 6, tick = 6, order = 0, row = 0; const seen = new Set();
  const setVol = (c, v) => { c.vol = Math.max(0, Math.min(255, v)); }, hit = (i, ins, note, cell) => { const c = ch[i]; if (ins) { c.ins = ins; c.vol = s.inst[ins - 1]?.vol ?? 0; } c.note = Math.max(0, Math.min(119, note)); c.per = period(c.note); const x = s.inst[c.ins - 1]; if (!x || !x.len) return m.stop(i); m.start(i, cut(x, cell[2] === 9 && cell[4] === 9 ? Math.min(x.len, (cell[5] << 8) + cell[3]) : 0)); };
  const rowFx = (i, note, fx, v) => {
    const c = ch[i], hi = v >> 4, lo = v & 15;
    if (fx === 3) { if (v) c.step = v; if (c.step) { if (note > 0) c.target = period(note - 1); c.slide = c.target < c.per ? -Math.abs(c.step) : Math.abs(c.step); } }
    else if (fx === 4) { if (v) { c.vp = 0; if (hi) c.vs = hi * 4; if (lo) c.vd = lo; } c.vib = !!(c.vs && c.vd); } else if (fx === 11) c.pan = Math.min(255, v * 16); else if (fx === 12) setVol(c, v); else if (fx === 13) row = hi * 10 + lo + 63;
    else if (fx === 14) { if (hi === 0) c.range = lo; if (hi === 1) c.per -= lo; if (hi === 2) c.per += lo; if (hi === 10) setVol(c, c.vol + lo * 4); if (hi === 11) setVol(c, c.vol - lo * 4); } else if (fx === 15) speed = v || 1;
  };
  const tickFx = (i, cell, fx, v) => { const c = ch[i], hi = v >> 4, lo = v & 15; if (fx === 1) c.per -= v; else if (fx === 2) c.per += v; else if (fx === 10) setVol(c, c.vol + (hi ? hi * 4 : -lo * 4)); else if (fx === 14 && lo % speed === tick) { if (hi === 9 || hi === 13) hit(i, 0, c.note, cell); if (hi === 12) setVol(c, 0); } };
  const slides = (i, cell) => {
    const c = ch[i]; tickFx(i, cell, cell[2], cell[3]); tickFx(i, cell, cell[4], cell[5]);
    if (c.target) { c.per += c.slide; if ((c.slide > 0 && c.per >= c.target) || (c.slide < 0 && c.per <= c.target)) { c.per = c.target; c.target = 0; } }
    c.bend = 0; if (c.vib) { c.bend = (Math.round(Math.sin((c.vp & 252) / 128 * Math.PI) * 255) * c.vd * c.range) >> 9; c.vp = (c.vp + c.vs) & 255; }
  };
  return { hz: 49.9, tick() {
    let r = null; tick++; if (tick >= speed) {
      tick = 0; while (row > 63) { row -= 64; order++; if (order >= s.orders.length) { order = 0; r = 'loop'; } } const now = row, pat = s.orders[order], at = `${order}:${row}`; if (seen.has(at)) { r = 'loop'; seen.clear(); } seen.add(at);
      for (let i = 0; i < s.voices; i++) {
        const c = ch[i], cell = s.pats[i][pat][now], [note, ins] = cell, port = cell[2] === 3 || cell[4] === 3; c.vib = false; c.bend = 0;
        if (ins || (note && !port)) { if (note && port) hit(i, ins, c.note, cell); else if (note) { const dly = [[cell[2], cell[3]], [cell[4], cell[5]]].some(([f, v]) => f === 14 && v >> 4 === 13 && v & 15); if (dly) { if (ins) { c.ins = ins; c.vol = s.inst[ins - 1]?.vol ?? 0; } c.note = note - 1; } else hit(i, ins, note - 1, cell); } else { c.ins = ins; c.vol = s.inst[ins - 1]?.vol ?? 0; } c.target = 0; }
        if (cell[2]) rowFx(i, note, cell[2], cell[3]); if (cell[4]) rowFx(i, note, cell[4], cell[5]);
      }
      for (let i = 0; i < s.voices; i++) slides(i, s.pats[i][pat][now]); this.pat = pat; this.now = now; row++;
    } else for (let i = 0; i < s.voices; i++) slides(i, s.pats[i][this.pat][this.now]);
    ch.forEach((c, i) => { const v = m.v[i], R = ((c.pan + 1) * c.vol) >> 8; c.per = Math.max(0, Math.min(1712, c.per)); v.hz = c.per + c.bend > 0 ? CLOCK / (c.per + c.bend) : 0; v.l = R / 256; v.r = (c.vol - R) / 256; }); return r;
  } };
};
/** The program may keep a list of {address, size} for its samples: the size that equals this song's total gives the place. If several fit, the closest one. */
function pairedBank(src, o, total) {
  const b = src.buf, base = src.base >>> 0, want = Buffer.alloc(4); let best = null; if (src.kind !== 'rom' || total < 256) return null; want.writeUInt32BE(total);
  for (let i = b.indexOf(want); i >= 4; i = b.indexOf(want, i + 1)) { const at = b.readUInt32BE(i - 4) - base; if (i % 2 || at < 0 || at + total > b.length) continue; const d = Math.abs(at - o); if (!best || d < best.d) best = { d, at }; } return best && b.subarray(best.at, best.at + total);
}
export async function scanArt(src, found) {
  for (const label of ['ARTV01', 'ARMED1']) for (let o = src.buf.indexOf(label); o >= 0; o = src.buf.indexOf(label, o + 6)) {
    const s = readArt(src.buf, o); if (!s || !s.notes || s.odd) continue;
    const item = { kind: 'art', format: `Arch Rivals tracker song, ${s.voices} channels`, title: s.title, source: src, offset: o, size: s.end - o, confidence: 'certain', playable: false, ext: '.art', original: () => src.buf.subarray(o, s.end), note: 'The notes are here, but the samples were not found.' };
    item.need = s.total; item.attach = (bank, where) => { item.playable = true; item.duration = measure(artPlayer(s, bank), s.voices).seconds; item.note = where || 'The game keeps the samples of this song in a packed block of their own. They were matched by size.'; item.render = async (o = {}) => playTicks(artPlayer(s, bank), s.voices, o); item.extras = () => s.inst.map((x, i) => ({ name: `sample ${String(i + 1).padStart(2, '0')}.raw`, data: bank.subarray(x.at, x.at + x.len) })).filter((x) => x.data.length > 2); delete item.attach; };
    const near = pairedBank(src, o, s.total); if (near) item.attach(near, 'Its samples lie in a block of their own in the cartridge.');
    found.push(item);
  }
}
