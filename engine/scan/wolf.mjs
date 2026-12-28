// Wolfenstein 3D keeps standard MIDI songs in its WAD (packed), next to its own 8-bit instruments: I014 is program 13, P035 is drum note 35.
// Instrument: u32 length, u32 loop start (-1 none), u32 loop end, u32 key at which it plays at its own speed (+128: no loop), then unsigned samples.
import { readWad, lumpData } from '../render/doom.mjs';
import { readMidi } from './midi.mjs';
import { MASTER_CLOCK } from '../util.mjs';
import { sound, playTicks, measure } from '../render/voices.mjs';
const VOICES = 16, HZ = 480, OWN = MASTER_CLOCK / (64 * 19), LAG = OWN / 22050; // written for 22050 Hz, played at the 21865 Hz the console can do, so songs run 0.8 % slow
export function wolfBank(b, wad) {
  const out = new Map();
  for (const l of wad.lumps) { const m = /^([IP])(\d\d\d)$/.exec(l.name); if (!m || l.size < 32) continue; const d = lumpData(b, l), n = Math.min(d.readUInt32BE(0), d.length - 16), key = d.readUInt32BE(12), a = d.readInt32BE(4), z = Math.min(d.readInt32BE(8), n), pcm = new Int8Array(n); for (let i = 0; i < n; i++) pcm[i] = d[16 + i] - 128;
    out.set((m[1] === 'P' ? 1000 : -1) + +m[2], { snd: sound(pcm, 0, n, key & 128 || a < 0 || z - a < 8 ? null : [a, z]), key: key & 127 }); }
  return out;
}
export const midiPlayer = (song, bank, { keep = false } = {}) => (m) => {
  const E = song.events, ch = Array.from({ length: 16 }, () => ({ prog: 0, vol: 100, pan: 64, bend: 0 })), note = Array(VOICES).fill(null); let i = 0, t = 0, age = 0;
  const level = (n) => { const c = ch[n.c], v = m.v[n.v], g = c.vol / 127 * n.vel / 127 * n.fade, p = c.pan / 127; v.l = g * Math.min(1, 2 - 2 * p); v.r = g * Math.min(1, 2 * p); }, speed = (n) => { m.v[n.v].hz = OWN * 2 ** ((n.k - n.i.key + ch[n.c].bend) / 12); };
  return { hz: HZ, tick() {
    t += LAG / HZ; for (const n of note) if (n?.off && n.fade > 0) { n.fade = Math.max(0, n.fade - 1 / (HZ * 0.06)); level(n); if (!n.fade) { m.stop(n.v); note[n.v] = null; } }
    for (;;) {
      if (i >= E.length) return 'end'; const [at, c, op, x, y] = E[i]; if (at > t) return null; i++; if (c < 0) { return 'loop'; }
      if (op === 9 && y) { const ins = bank.get(c === 9 ? 1000 + x : ch[c].prog); if (!ins) continue; let v = note.findIndex((n, k) => !n || !m.v[k].on); if (v < 0) v = note.reduce((a, n, k) => (n.age < note[a].age ? k : a), 0); const n = note[v] = { v, c, k: x, vel: y, i: ins, age: age++, fade: 1, off: false }; m.start(v, ins.snd, 0); m.v[v].cl = m.v[v].cr = 0; speed(n); level(n); }
      else if (op === 8 || op === 9) { const n = note.find((n) => n && !n.off && n.c === c && n.k === x); if (n && !(keep && c === 9)) n.off = c !== 9 ; }
      else if (op === 12) ch[c].prog = x; else if (op === 14) { ch[c].bend = (((y << 7) | x) - 8192) / 4096; for (const n of note) if (n?.c === c) speed(n); }
      else if (op === 11 && (x === 7 || x === 10)) { ch[c][x === 7 ? 'vol' : 'pan'] = y; for (const n of note) if (n?.c === c) level(n); }
    }
  } };
};
export function scanWolf(src, found) {
  const b = src.buf;
  for (let o = b.indexOf('IWAD'); o >= 0; o = b.indexOf('IWAD', o + 4)) {
    if (b.readUInt32BE(o + 4) <= 20000) continue; const wad = readWad(b, o); if (!wad) continue; const bank = wolfBank(b, wad); if (!bank.size) continue;
    for (const l of wad.lumps) {
      if (l.size < 64 || l.name.length < 3) continue; const d = lumpData(b, l); if (d.toString('latin1', 0, 4) !== 'MThd') continue; const s = readMidi(d); if (!s) continue;
      const lost = new Set(); const prog = Array(16).fill(0); for (const e of s.events) { if (e[2] === 12) prog[e[1]] = e[3]; if (e[2] === 9 && e[4]) { const k = e[1] === 9 ? 1000 + e[3] : prog[e[1]]; if (!bank.has(k)) lost.add(k); } }
      const make = midiPlayer(s, bank), title = l.name.replace(/^0/, '').replace(/F$/, '');
      found.push({ kind: 'midi', format: 'MIDI song with the game\'s own instruments', title, source: src, offset: l.pos, size: l.size, confidence: 'certain', playable: true, ext: '.mid', original: () => d, duration: measure(make, VOICES).seconds, note: `Played with the sampled instruments from the cartridge.${lost.size ? ` ${lost.size} instruments were not found.` : ''}`, render: async (q = {}) => playTicks(make, VOICES, q) });
    }
  }
}
