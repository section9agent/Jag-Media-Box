// The sound-chip player of Protector (Bethesda-born, finished by Songbird). A song: u8 0, u8 speed, u8 channels, u8 steps, 8 signed key shifts, the step list (phrase numbers, padded to 4), then one address per phrase and channel.
// Track bytes: a note is a signed key, followed by options: 7F instrument, 7E glide (delay, time, keys), 7D balance (from, by, to), 7C arpeggio (two keys), 7B fixed loudness, 80+n length. 7A n rests, 79 n speed, 78 again, 77 channel off, 76 next step, 74 stop.
// Instrument: u32 start, end, loop start (0 none), then attack/loudness, decay and release, two vibratos and a tremolo. 8-bit samples, mixed at 10368 Hz, 50 steps a second.
import { MASTER_CLOCK } from '../util.mjs';
import { sound, playTicks, measure } from '../render/voices.mjs';
const RATE = MASTER_CLOCK / (135 * 19), HZ = MASTER_CLOCK / (131 * 4071), s8 = (x) => (x << 24) >> 24, sine = (p) => Math.sin(p / 64 * Math.PI);
const player = (b, base, song, ins, tab) => (m) => {
  const O = (a) => a - base, C = song.shift.map((t, i) => ({ on: true, p: 0, start: 0, shift: t, speed: song.speed, ins: 0, wait: 0, note: 0, len: 0, per: 0, to: 0, gw: 0, gd: 0, env: [4, 0, 0, 0], q: null, vib: [], arp: 0, a1: 0, a2: 0, pan: 128, pd: 0, pt: 64, i })); let step = 0, over = null, stopped = false;
  const load = () => { const n = b[song.steps + step]; if (step === 0 && started) over = 'loop'; started = true; C.forEach((c, i) => { c.p = c.start = b.readUInt32BE(song.table + (n * C.length + i) * 4); c.on = true; c.wait = 0; }); step = (step + 1) % song.n; }; let started = false; load();
  const T = (n) => tab[Math.max(0, Math.min(tab.length - 1, n))];
  const seq = (c) => {
    if (c.wait && --c.wait) return 0; if (!c.p) return 0; c.gd = 0;
    for (let g = 0; g < 300; g++) {
      let p = O(c.p), x = b[p++]; const save = () => { c.p = p + base; };
      if (x === 0x78) { c.p = c.start; continue; } if (x === 0x77) { c.on = false; m.stop(c.i); return 0; } if (x === 0x76) { load(); return 2; } if (x === 0x74) { stopped = true; return 0; }
      if (x === 0x79) { C.forEach((k) => { k.speed = b[p]; }); p++; save(); continue; } if (x === 0x7a) { c.wait = b[p++] * c.speed; save(); return 0; }
      c.note = s8(x) + c.shift; c.per = T(c.note); let fixed = null;
      for (;;) {
        x = b[p]; if (x === 0x7f) { c.ins = b[p + 1]; p += 2; } else if (x === 0x7e) { c.gw = b[p + 1] * c.speed; const t = T(c.note + s8(b[p + 3])); c.to = t; c.gd = (t - c.per) / Math.max(1, b[p + 2]); p += 4; }
        else if (x === 0x7d) { c.pan = b[p + 1] * 2; c.pd = s8(b[p + 2]); c.pt = b[p + 3]; p += 4; } else if (x === 0x7c) { c.a1 = s8(b[p + 1]); c.a2 = s8(b[p + 2]); c.arp = 3; p += 3; }
        else if (x === 0x7b) { fixed = b[p + 1] * 2; p += 2; } else if (x & 128 && (x & 127) < 64) { c.len = x & 127; p++; } else break;
      }
      c.wait = c.len * c.speed; save(); const q = c.q = ins(c.ins); if (!q) return 1; c.env = fixed === null ? [0, 0, 0x80, q.at * 2] : [4, fixed, 0, 0]; c.vib = q.lfo.map((v) => [...v]); m.start(c.i, q.snd, 0); m.v[c.i].cl = m.v[c.i].cr = 0; return 1;
    }
    return 0;
  };
  const lfo = (v) => { if (v[2]) v[2]--; else v[0] = (v[0] + v[1]) & 127; };
  return { hz: HZ, tick() {
    over = null;
    for (let i = 0; i < C.length; i++) {
      const c = C[i]; if (!c.on) continue;
      if (c.gw) c.gw--; else if (c.gd) { c.per += c.gd; if (c.gd > 0 ? c.per >= c.to : c.per <= c.to) { c.per = c.to; c.gd = 0; } }
      c.vib.forEach(lfo); if (c.arp) c.arp = c.arp === 3 ? 1 : c.arp + 1;
      const e = c.env, q = c.q; if (q && e[0] !== 4) { const was = e[1]; e[1] += e[3]; const to = e[2] * 2; if (e[1] === to || (e[3] && (was - to) * (e[1] - to) < 0)) { e[1] = to; e[0]++; if (e[0] === 1) { e[3] = -q.de * 2; e[2] = q.t1; } else if (e[0] === 2) { e[3] = -q.s1 * 2; e[2] = q.t2; } else if (e[0] === 3) { e[3] = -q.s2 * 2; e[2] = 0; } else e[1] = e[2] = e[3] = 0; } }
      if (c.pd) { c.pan += c.pd; if (c.pan === c.pt * 2) c.pd = 0; }
      if (q) {
        let per = c.per; const t0 = T(c.note); if (c.arp === 2) per += T(c.note + c.a1) - t0; else if (c.arp === 3) per += T(c.note + c.a2) - t0;
        for (const v of c.vib.slice(0, 2)) if (v[3] && !v[2]) per += (T(c.note + v[3]) - t0) * sine(v[0]);
        const t = c.vib[2], tr = t[3] && !t[2] ? t[3] * 2 * (sine(t[0]) + 1) / 2 / 256 : 1, g = Math.max(0, e[1]) / 256 * q.vol / 256 * tr, x = m.v[i]; x.hz = per / 1024 * RATE; x.l = g * c.pan / 256; x.r = g * (256 - c.pan) / 256;
      }
      if (seq(c) === 2) for (const k of C) seq(k); if (stopped) return 'end'; if (over) break;
    }
    return over || (C.every((c) => !c.on) ? 'end' : null);
  } };
};
export function scanProtector(src, found) {
  const b = src.buf; if (src.kind === 'ram') return; let at = -1, code = 0;
  for (let o = b.indexOf(Buffer.from([0x03, 0x20, 0xa4, 0x09])); o >= 0; o = b.indexOf(Buffer.from([0x03, 0x20, 0xa4, 0x09]), o + 2)) if (o > 6 && b[o - 6] === 0x98 && b[o - 5] === 0x19) { at = ((b.readUInt16BE(o - 2) << 16) | b.readUInt16BE(o - 4)) >>> 0; code = o; break; }
  const base = src.base >>> 0, ok = (a) => a > base && a < base + b.length - 32; if (at < 0 || !ok(at)) return;
  // pitch table of the player: 32-bit steps, 1024 = the sample's own speed at 10368 Hz; it rises a semitone at a time
  let tab = null; for (let o = code & ~3; o < Math.min(b.length - 512, code + 0x1000) && !tab; o += 4) { const v = Array.from({ length: 24 }, (_, i) => b.readUInt32BE(o + i * 4)); if (v[0] > 40 && v[23] < 5000 && v.every((x, i) => !i || Math.abs(x / v[i - 1] / 1.05946 - 1) < 0.02)) { tab = []; for (let k = o; k < o + 512; k += 4) { const x = b.readUInt32BE(k); if (tab.length && (x <= tab.at(-1) || x > 0x20000)) break; tab.push(x); } } } if (!tab) return;
  const cache = new Map(), ins = (n) => { if (!cache.has(n)) { let r = null; const p = b.readUInt32BE(at - base + n * 4); if (ok(p)) { const o = p - base, [s, e, l] = [0, 4, 8].map((k) => b.readUInt32BE(o + k)), B = b.subarray(o + 12, o + 32); if (ok(s) && ok(e) && e > s) { const d = new Int8Array(b.buffer, b.byteOffset + s - base, e - s), v = (k) => [B[k], B[k + 1], B[k + 2], B[k + 3]]; r = { snd: sound(d, 0, d.length, l >= s && l < e ? [l - s, e - s] : null), de: B[0], at: B[1], vol: B.readUInt16BE(2), s2: B[4], t2: B[5], s1: B[6], t1: B[7], lfo: [v(8), v(12), [B[16] | 32, B[17], B[18], B[19]]] }; } } cache.set(n, r); } return cache.get(n); };
  for (let o = 0; o + 64 < b.length; o++) {
    if (b[o] || !b[o + 1] || b[o + 1] > 24 || !b[o + 2] || b[o + 2] > 8 || !b[o + 3]) continue; const n = b[o + 3], ch = b[o + 2], steps = o + 12, table = steps + ((n - 1) | 3) + 1; let top = 0; for (let i = 0; i < n; i++) top = Math.max(top, b[steps + i]); const count = (top + 1) * ch; if (count > 1024 || table + count * 4 > b.length || b[table] !== base >>> 24) continue;
    let good = true, lo = Infinity; for (let i = 0; i < count && good; i++) { const a = b.readUInt32BE(table + i * 4); lo = Math.min(lo, a); good = ok(a) && a - base > table && a - base < table + 0x10000; } if (!good || lo - base < table + count * 4 || lo - base > table + count * 4 + ch * 128 || (lo - base - table) % 4) continue;
    const song = { speed: b[o + 1], n, steps, table, shift: Array.from({ length: ch }, (_, i) => s8(b[o + 4 + i])) }, make = player(b, base, song, ins, tab), r = measure(make, ch); let e = 0; for (let i = 0; i < count; i++) e = Math.max(e, b.readUInt32BE(table + i * 4) - base); for (; e < b.length && ![0x76, 0x77, 0x78, 0x74].includes(b[e]); e++);
    found.push({ kind: 'protector', format: 'Track lists played by the sound chip', title: '', source: src, offset: o, size: e + 1 - o, confidence: 'certain', playable: true, ext: '.song', original: () => b.subarray(o, e + 1), duration: r.seconds, note: `${ch} channels, ${n} steps.`, render: async (k = {}) => playTicks(make, ch, k) });
  }
}
