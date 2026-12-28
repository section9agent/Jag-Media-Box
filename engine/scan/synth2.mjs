// The later synth that Atari built after FULSYN, used by Iron Soldier 2 and Skyhammer. A score is a list of pairs:
// u32 time (28 bits, 1/16 steps; the top bits mark a note), u32 event. Event: 1 loudness(7) pitch(17) instrument(7) starts a note; the same with the top byte 0 ends it;
// 001 is a jump (18 bits distance in pairs, 5 bits times already taken, 5 bits how often, 31 = for ever); 010 sends a value to one voice, which this player leaves out.
// The list ends with 0FFFFFE0 3FFFFFFF. An instrument is 21 longs: routine list, flags, sample, speed, position, loop length, loop end, end, ..., levels for the two speakers at 18 and 19, loudness at 20.
import { sound, playTicks, measure } from '../render/voices.mjs';
import { sclkRate } from '../util.mjs';
import { timerRate } from '../render/fulsyn.mjs';
const END = Buffer.from('0fffffe03fffffff', 'hex'), VOICES = 14;
function readTunes(b, end) {
  const at = (o) => [(b.readUInt32BE(o) & 0x0fffffff) >>> 4, b.readUInt32BE(o + 4)], fine = (o) => { const [, e] = at(o), top = b[o] >> 4; return e >>> 31 ? (top & 8) !== 0 : (e >>> 29) < 4 && !(e >>> 29 === 0 && e >>> 24); };
  let o = end; const stops = []; while (o >= 8 && fine(o - 8)) { const [t, e] = at(o - 8); const next = at(o)[0]; if (o !== end && t > next) { const j = e >>> 29 === 1; if (!j) break; stops.push(o); } else if (o !== end && next - t > 40000) break; o -= 8; }
  const cuts = [o, ...stops.reverse(), end], tunes = [];
  for (let i = 0; i + 1 < cuts.length; i++) { const ev = []; for (let p = cuts[i]; p < cuts[i + 1]; p += 8) { const [t, e] = at(p); if (e >>> 31) ev.push([t, 0, e & 0xffffff, (e >>> 24) & 127]); else if (e >>> 29 === 0) ev.push([t, 1, e & 0xffffff]); else if (e >>> 29 === 1) ev.push([t, 2, e & 31, i32(e << 4) >> 14, 0]); else ev.push([t, 3]); }
    const on = ev.filter((x) => x[1] === 0).length; if (on >= 16) tunes.push({ start: cuts[i], end: cuts[i + 1], ev, on, used: new Set(ev.filter((x) => x[1] === 0).map((x) => x[2] & 127)) }); }
  return tunes;
}
const i32 = (x) => x | 0, S = 84;
/** Whether 21 longs can be an instrument of this synth. */
function patchAt(b, o) { if (o < 0 || o + S > b.length) return null; const p = new Uint32Array(21); for (let i = 0; i < 21; i++) p[i] = b.readUInt32BE(o + i * 4); return p[0] >= 0xf1c900 && p[0] < 0xf1ca00 && p[3] < 0x10000 && (p[6] <= p[7] || p[6] === p[5]) && p[7] > 0x1000 && p[7] < 0x20000000 && p[5] <= p[6] && p[18] < 128 && p[19] < 128 && p[20] >>> 16 === (p[20] & 0xffff) ? p : null; }
export function findBanks2(b) { const out = []; for (let o = 0; o + S <= b.length; o += 2) { if (b[o] !== 0 || b[o + 1] !== 0xf1 || b[o + 2] !== 0xc9) continue; if (!patchAt(b, o)) continue; const list = []; let p = o; for (let q; (q = patchAt(b, p)); p += S) list.push(q); if (list.length > 1) out.push({ at: o, list }); o = p - 2; } return out; }
const places = (regions) => (a, n) => { for (const r of regions) if (a >= r.start && a + n <= r.start + r.buf.length) return { buf: r.buf, o: a - r.start }; return null; };
function build(p, at) {
  const n = p[7] >>> 12, small = (p[1] >>> 21) & 1, s = at(p[2], small ? n : n * 2); if (!s) return null; const d = new Int16Array(n);
  for (let i = 0; i < n; i++) if (small) { const x = s.buf.readInt8(s.o + i), v = x >> 1; d[i] = (x & 1 ? -v * v : v * v) * 2; } else d[i] = s.buf.readInt16BE(s.o + i * 2);
  const L = p[5] >>> 12, e = p[6] >>> 12; return { p, d, hold: p[6] !== p[7] && L > 1 && L <= e ? sound(d, 0, e, [e - L, e]) : null, once: sound(d, 0, n) };
}
const player = (s, bank, tick, rate) => (m) => {
  const note = Array.from({ length: VOICES }, () => null), taken = new Map(); let i = 0, now = 0, blocks = 0, age = 0; const end = s.ev.at(-1)[0];
  const level = (n) => { const v = m.v[n.v]; v.l = n.amp * n.a / 127; v.r = n.amp * (n.wave ? 0.5 + 0.5 * Math.sin(2 * Math.PI * n.t * n.wave) : n.b / 127); };
  return { hz: tick, tick() {
    now++; for (const n of note) if (n?.wave) { n.t += 1 / tick; if (!(now & 15)) level(n); }
    for (let guard = 0; guard < 20000; guard++) {
      if (i >= s.ev.length) return 'end'; const x = s.ev[i]; if (x[0] >= now) return null; i++;
      if (x[1] === 0) {
        const q = bank.get(x[2] & 127); if (!q) continue; const { p } = q; let v = note.findIndex((n, k) => !n || !m.v[k].on); if (v < 0) v = note.reduce((a, n, k) => ((n.off ? n.age - 1e9 : n.age) < (note[a].off ? note[a].age - 1e9 : note[a].age) ? k : a), 0);
        const amp = (p[20] & 0xffff) / 32768 * (p[1] & 4 ? x[3] / 127 : 1), n = { v, id: x[2], q, off: false, age: age++, amp, a: p[18], b: p[1] & 8 ? x[3] : p[19], t: 0, wave: p[11] === 0xf1d200 && p[12] && p[1] & 8 ? p[12] / 524288 * rate / 8 : 0 };
        const pitch = p[1] & 1 ? (p[3] * (x[2] >>> 7)) / 1024 : p[3]; note[v] = n; m.start(v, q.hold || q.once, pitch / 4096 * rate); m.v[v].cl = m.v[v].cr = 0; level(n);
      } else if (x[1] === 1) { const n = note.find((n) => n && !n.off && n.id === x[2]); if (n) { n.off = true; if (n.q.hold) { const v = m.v[n.v]; if (v.on) { const at = v.pos; v.s = n.q.once; v.pos = at; } } } }
      else if (x[1] === 2) { if (x[2] === 31) { const to = i + x[3]; if (to < 0 || to >= s.ev.length) return 'end'; i = to; now = s.ev[to][0]; return 'loop'; } const c = (taken.get(x) ?? x[2]); if (c > 0) { taken.set(x, c - 1); i += x[3]; now = s.ev[i]?.[0] ?? end; } else taken.delete(x); }
    }
    return 'end';
  } };
};
export async function scanSynth2(src, found) {
  const b = src.buf, base = src.base >>> 0; let banks = null;
  for (let e = b.indexOf(END); e >= 0; e = b.indexOf(END, e + 8)) for (const s of readTunes(b, e)) {
    banks ??= findBanks2(b); const last = s.ev.at(-1)[0] - s.ev[0][0], clk = { tick: src.clock?.timer ? timerRate(...src.clock.timer) : timerRate(256, 105), sclk: src.clock?.sclk ?? 19 };
    const item = { kind: 'synth2', format: "Atari's later synth, 14 voices", title: '', source: src, offset: s.start, size: s.end - s.start, confidence: 'certain', playable: false, ext: '.score', original: () => b.subarray(s.start, s.end), duration: last / clk.tick, note: `${s.on} notes. The program builds its instruments in memory, so run the game once to hear it.` };
    const at = places([{ start: base, buf: b }, ...(src.extra || [])]); let best = null;
    for (const k of banks) { const bank = new Map(); for (const u of s.used) { const p = k.list[u], q = p && build(p, at); if (q) bank.set(u, q); } if (bank.size > (best?.size || 0)) best = bank; }
    if (best && best.size >= s.used.size * 0.6) { let make; item.retime = (c) => { if (c?.timer) clk.tick = timerRate(...c.timer); if (c?.sclk != null) clk.sclk = c.sclk; make = player(s, best, clk.tick, sclkRate(clk.sclk)); item.duration = measure(make, VOICES).seconds; }; item.retime(null); item.playable = true; item.note = `${s.on} notes.${best.size < s.used.size ? ` ${s.used.size - best.size} of ${s.used.size} instruments were not found and stay silent.` : ''}`; item.render = async (o = {}) => playTicks(make, VOICES, o); }
    found.push(item);
  }
}
