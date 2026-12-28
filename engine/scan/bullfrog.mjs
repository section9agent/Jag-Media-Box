// Theme Park and Syndicate share one player: standard MIDI songs, one voice per MIDI channel (0-10), 11.2 kHz mono, no loudness per note.
// It reads each song two ticks at a time on four out of five screen refreshes, 96 ticks a second, and pays no attention to the tempo in the file. Drum note n on channel 10 is instrument n + 94 at key 60, program p is instrument p + 1.
// Instrument table: records of 30 bytes, byte 0 = 5A, byte 1 = 0 when used, u32 at 10 = place in the sample block, at 18 = length, at 26 = loop. Speed = table[key] / 87 * 8 / 1024.
import { MASTER_CLOCK } from '../util.mjs';
import { readMidi } from './midi.mjs';
import { sound, playTicks, measure } from '../render/voices.mjs';
const REC = 30, OUT = MASTER_CLOCK / (64 * 37), TICKS = 96, PITCH = Buffer.from('0000016f000001850000019c000001b5', 'hex'), HOLD = Buffer.from('52a8001c', 'hex'), VOICES = 11;
const player = (ev, bank, speed, hold) => (m) => {
  const ch = Array.from({ length: 16 }, () => ({ prog: 0, key: -1, n: 0 })); let i = 0, t = -1, back = null, rounds = 0;
  for (const v of m.v) v.l = v.r = v.cl = v.cr = 0.5;
  return { hz: TICKS, release() { for (const v of m.v) v.on = false; }, tick() {
    t++;
    for (;;) {
      if (i >= ev.length) return 'end'; const [, c, op, x, y, at] = ev[i]; if (at > t) return null; i++; if (c < 0) continue; const h = ch[c], v = m.v[c];
      if (op === 12) h.prog = x; else if (op === 11 && x === 116) back = { i, t, left: y }; else if (op === 11 && x === 117 && back) { if (back.left && ++rounds >= back.left) { back = null; continue; } const forever = !back.left; i = back.i; t = back.t; if (forever) return 'loop'; }
      else if (c >= VOICES) continue;
      else if (op === 9 && y) { const s = bank(c === 9 ? x + 94 : h.prog + 1), hz = speed[c === 9 ? 60 : x]; if (hold && v.on) { v.hz = hz; h.n++; } else if (s) { m.start(c, s, hz); h.n = 1; } else if (!hold) m.stop(c); h.key = c === 9 ? 60 : x; }
      else if (op === 8 || op === 9) { if (hold) { if (h.n > 1 && v.on) h.n--; else { m.stop(c); h.n = 0; } } else if (h.key === x) m.stop(c); }
    }
  } };
};
/** items: everything found so far; rom: the cartridge; blocks: what was unpacked from it, each with .at, its place on the cartridge. */
export function bindBullfrog(items, rom, blocks) {
  const songs = items.filter((i) => i.kind === 'midi' && !i.playable && i.original); if (!songs.length) return; const home = [rom, ...blocks].find((b) => b.includes(PITCH)); if (!home) return;
  const p = home.indexOf(PITCH), speed = Array.from({ length: 116 }, (_, k) => Math.floor(home.readUInt32BE(p + k * 4) / 87) * 8 / 1024 * OUT), hold = home.includes(HOLD);
  for (const b of blocks) for (let o = b.indexOf(0x5a); o >= 0 && o + REC * 100 < b.length; o = b.indexOf(0x5a, o + 1)) {
    let n = 0; while (o + (n + 1) * REC <= b.length && b[o + n * REC] === 0x5a && b[o + n * REC + 1] < 4) n++; if (n < 100) continue;
    const rec = (k) => { const q = o + (k - 1) * REC; return k >= 1 && k <= n && !b[q + 1] ? { at: b.readUInt32BE(q + 10), len: b.readUInt32BE(q + 18), loop: b.readUInt32BE(q + 26) } : null; }; let first = Infinity, total = 0; for (let k = 1; k <= n; k++) { const r = rec(k); if (r) { first = Math.min(first, r.at); total = Math.max(total, r.at + r.len); } }
    let data = blocks.find((x) => x !== b && x.length >= total && x.length <= total + 0x800);
    if (!data && b.at) for (let s = b.at - total; s > b.at - total - 0x800 && s >= 0; s--) if (rom[s + first] && rom.subarray(s, s + first).every((x) => !x)) { data = rom.subarray(s, b.at); break; }
    if (!data) { o += n * REC; continue; }
    const pcm = new Int8Array(data.buffer, data.byteOffset, data.length), memo = new Map(), bank = (k) => { if (!memo.has(k)) { const r = rec(k); memo.set(k, r && r.len ? sound(pcm, r.at, r.at + r.len, r.loop ? [r.at, r.at + r.len] : null) : null); } return memo.get(k); };
    for (const it of songs) { const s = readMidi(it.original()); if (!s) continue; const make = player(s.events, bank, speed, hold); Object.assign(it, { playable: true, format: 'MIDI song with the game\'s own instruments', confidence: 'certain', duration: measure(make, 16).seconds, note: 'Played with the sampled instruments from the cartridge, in mono like the game does. The saved MIDI file holds only the notes.', render: async (q = {}) => playTicks(make, 16, q) }); }
    return;
  }
}
