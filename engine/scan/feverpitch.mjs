// Fever Pitch Soccer: scores laid out like Atari's synth ones ([time, event] pairs) but played on eight sample voices.
// Instrument table, 16-byte records right behind the scores: u32 address, u32 length * 256, u32 loudness, u32 loops. It starts with the address of what follows it. Samples: a sign bit and seven bits that are squared.
// Event: bit 31 = note: 3 bits voice (from bit 28), 5 bits instrument (21), 14 bits speed / 256 (7), 7 bits loudness. Top bits 000 = let go of a voice, 011 = go back: bit 28 for ever, else as often as bits 4-7 say.
import { MASTER_CLOCK } from '../util.mjs';
import { sound, playTicks, measure } from '../render/voices.mjs';
const OUT = MASTER_CLOCK / (76 * 16), TICK = MASTER_CLOCK / (277 * 76), FADE = 256 / OUT, OWN = { 3: 256, 16: 256, 17: 256, 18: 256, 19: 231, 20: 256 }; // the player keeps a few instruments (drums) at one speed
const player = (b, s, bank) => (m) => {
  let p = s.offset, t = 0; const end = s.offset + s.size, left = new Map(), off = Array(8).fill(0), gain = Array(8).fill(0);
  return { hz: TICK, tick() {
    let over = null; off.forEach((f, v) => { if (f > 0) { off[v] = f - 1 / TICK / FADE; const g = gain[v] * Math.max(0, off[v]); m.v[v].l = m.v[v].r = g; if (off[v] <= 0) m.stop(v); } });
    for (let guard = 0; guard < 500; guard++) {
      if (p + 8 > end) return 'end'; const at0 = b.readUInt32BE(p); if (at0 >= 0x7fffffff) return 'end'; if (at0 > t) break; const e = b.readUInt32BE(p + 4); p += 8; const v = (e >>> 26) & 7;
      if (e >>> 31) { const n = (e >>> 21) & 31, q = bank(n), step = OWN[n] ?? ((e >>> 7) & 0x3fff); off[v] = 0; if (!q) { m.stop(v); continue; } gain[v] = (e & 127) / 128 * q.vol; m.start(v, q.snd, step / 256 * OUT); m.v[v].l = m.v[v].r = gain[v]; m.v[v].cl = m.v[v].cr = 0; }
      else if (e >>> 29 === 0) { if (m.v[v].on && !(off[v] > 0)) off[v] = 1; }
      else if (e >>> 29 === 3) { const at = p, back = p + ((e << 4) >> 12) * 8; if (back < s.offset || back >= at) return 'end'; if (e & (1 << 28)) { p = back; t = b.readUInt32BE(p); over = 'loop'; break; } const k = left.get(at) ?? (e & 15); if (k) { left.set(at, k - 1); p = back; t = b.readUInt32BE(p); } else left.delete(at); }
    }
    t++; return over;
  } };
};
export function scanFeverPitch(src, found) {
  const todo = found.filter((i) => i.kind === 'fulsyn' && !i.playable && i.source === src); if (!todo.length || src.kind !== 'rom') return; const b = src.buf, base = src.base >>> 0, last = Math.max(...todo.map((i) => i.offset + i.size));
  let t = -1, n = 0; for (let o = (last - 32) & ~3; o < last + 64 && o + 16 < b.length; o += 4) { n = (b.readUInt32BE(o) - base - o) / 16; if (n >= 8 && n <= 64 && Number.isInteger(n)) { t = o; break; } } if (t < 0) return;
  const memo = new Map(), bank = (k) => {
    if (!memo.has(k)) { let q = null; if (k < n) { const o = t + k * 16, at = b.readUInt32BE(o) - base, len = b.readUInt32BE(o + 4) >>> 8, vol = b.readUInt32BE(o + 8) / 32768; if (len && at > 0 && at + len <= b.length && vol <= 1) { const d = new Int16Array(len); for (let i = 0; i < len; i++) { const x = b[at + i], y = (x & 127) ** 2; d[i] = x & 128 ? -y : y; } q = { vol, snd: sound(d, 0, len, b.readUInt32BE(o + 12) ? [0, len] : null) }; } } memo.set(k, q); }
    return memo.get(k);
  };
  for (const i of todo) { const make = player(b, i, bank); delete i.retime; delete i.live; Object.assign(i, { playable: true, confidence: 'certain', format: 'Score with its own sampled instruments (Fever Pitch Soccer)', duration: measure(make, 8).seconds, note: `${i.notes} notes, played with the samples from the cartridge, in mono like the game does.`, render: async (k = {}) => playTicks(make, 8, k) }); }
}
