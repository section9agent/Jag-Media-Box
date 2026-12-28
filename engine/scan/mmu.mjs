// "MMU2" songs (Ultra Vortek): ProTracker-style patterns with 46-byte instrument records and a sample bank shared by all songs.
// A block is: tag, u32 size, u16 unused, 31 records (32-byte name, u32 length in words, u32 loop start in bytes, u16 loop length in words, u16 volume, u16 tuning), u16 length, 128 orders, patterns.
// A cell is u16 instrument<<11 | period, then u16 effect<<8 | value. Effect 06FF ends the pattern early.
import { probe, render } from '../render/openmpt.mjs';
import { cleanText, reseat } from '../util.mjs';
const HEAD = 0x61e, REC = 46;

function song(b, o) {
  if (o + HEAD > b.length) return null; const size = b.readUInt32BE(o + 4), end = o + 8 + size, body = end - o - HEAD; if (body < 1024 || body % 1024 || end > b.length) return null;
  const len = b.readUInt16BE(o + 0x59c), pats = body / 1024; if (!len || len > 128 || pats > 128) return null;
  const orders = [...b.subarray(o + 0x59e, o + 0x59e + len)]; if (orders.some((x) => x >= pats)) return null;
  const inst = []; for (let i = 0; i < 31; i++) { const p = o + 10 + i * REC; inst.push({ name: cleanText(b.subarray(p, p + 32)), head: b.readUInt16BE(p + 34) * 2, start: b.readUInt16BE(p + 38), loop: b.readUInt16BE(p + 40) * 2, vol: b.readUInt16BE(p + 42) }); }
  return { o, end, len, pats, orders, inst };
}
/** The game's own list says how fast each song runs and which samples it takes: {song, speed, tempo, sample numbers..., FF}. */
function setup(b, base, s) {
  const u = (p) => (p >= 0 && p + 4 <= b.length ? b.readUInt32BE(p) - base : -1), find = (v, from = 0) => { const m = Buffer.alloc(4); m.writeUInt32BE(v + base); return b.indexOf(m, from); };
  for (let r = find(s.o); r >= 0; r = find(s.o, r + 1)) {
    for (const old of [0, 1]) {                                                                 // a beta has no tempo byte, and puts the sample list's address right before the song list
    const speed = b[r + 4], tempo = old ? 0 : b[r + 5], ids = []; if (!speed || speed > 31) continue; for (let p = r + 6 - old; p < b.length && b[p] !== 255 && ids.length < 32; p++) ids.push(b[p]);
    const used = s.inst.filter((i) => i.name); if (ids.length < used.length * 0.6 || ids.length > 31) continue;
    // Somewhere a list holds the address of this record; the list's own address stands right before the sample list's.
    for (let l = find(r); l >= 0; l = find(r, l + 1)) for (let first = l, k = 0; k < 64; k++, first -= 4) for (let h = old ? first : find(first); h >= 0; h = old ? -1 : find(first, h + 1)) {
      const t = u(old ? h - 4 : h + 4); if (t < 0 || t + 4 > b.length) continue;
      const smp = ids.map((i) => { const p = u(t + i * 4); if (p < 0 || p + 4 > b.length) return null; const n = b.readUInt32BE(p); return n > 1 && n < 131072 && p + 4 + n <= b.length ? { p: p + 4, n } : null; });
      if (smp.some((x) => !x)) continue; const good = used.map((i, k) => !!smp[k] && fits(i, smp[k])), n = good.filter(Boolean).length; if (n < used.length * 0.6) continue;
      return { speed, tempo: tempo || 125, smp: used.map((i, k) => (good[k] ? smp[k] : null)), used };
    }
    }
  }
  return null;
}
const fits = (i, x) => (i.loop > 2 ? i.start + i.loop <= x.n + 2 : Math.abs(i.head - x.n) <= 16);
// The driver counts in 20,000 samples a second, but the Jaguar's nearest speed is 20,774. So the game plays everything 3.9% fast:
// in ProTracker terms that is 130 beats a minute for 125, and a finetune of +5 (five eighths of a semitone).
const FAST = 26590906 / 64 / 20 / 20000, TUNE = 5;
/** Rewrite as a plain ProTracker module. */
function toMod(b, s, set) {
  const head = Buffer.alloc(1084), parts = []; let k = 0;
  s.inst.forEach((i, n) => {
    const p = 20 + n * 30; head[p + 29] = 1; if (!i.name) return; const x = set.smp[k++]; if (!x) return; const looped = i.loop > 2; head.write(i.name.slice(0, 22), p, 'latin1');
    const L = Math.min(looped ? i.start + i.loop : x.n, x.n, 131070) & ~1; head.writeUInt16BE(L / 2, p + 22); head[p + 24] = TUNE; head[p + 25] = Math.min(64, i.vol); if (looped) { head.writeUInt16BE(i.start / 2, p + 26); head.writeUInt16BE((L - i.start) / 2, p + 28); }
    parts.push(b.subarray(x.p, x.p + L));
  });
  head[950] = s.len; head[951] = 127; s.orders.forEach((x, i) => { head[952 + i] = x; }); head.write('M.K.', 1080);
  const pat = Buffer.alloc(s.pats * 1024), from = s.o + HEAD;
  for (let q = 0; q < pat.length; q += 4) {
    const w = b.readUInt16BE(from + q); let fx = b[from + q + 2], v = b[from + q + 3]; if (fx === 6 && v === 255) { fx = 13; v = 0; }
    const ins = w >> 11, per = w & 0x7ff; pat[q] = (ins & 0xf0) | (per >> 8); pat[q + 1] = per & 255; pat[q + 2] = ((ins & 15) << 4) | (fx & 15); pat[q + 3] = v;
  }
  const want = [[15, set.speed], [15, Math.round(set.tempo * FAST)]].filter(([, v]) => v !== 6);          // 6 is what players assume anyway
  for (let c = 0; c < 4 && want.length; c++) { const q = s.orders[0] * 1024 + c * 4; if ((pat[q + 2] & 15) === 0 && pat[q + 3] === 0) { const [f, v] = want.shift(); pat[q + 2] |= f; pat[q + 3] = v; } }
  // Measured: the game sends voices 1 and 2 right, 3 and 4 left.
  return reseat(Buffer.concat([head, pat.subarray(0, (Math.max(...s.orders) + 1) * 1024), ...parts]), [2, 3], [0, 1]);
}
export async function scanMmu(src, found) {
  const b = src.buf;
  const songs = []; for (let o = b.indexOf('MMU2', 0, 'latin1'); o >= 0; o = b.indexOf('MMU2', o + 1, 'latin1')) { const s = song(b, o); if (s) songs.push({ s, set: setup(b, src.base, s) }); }
  const known = new Map(); for (const { set } of songs) set?.used.forEach((i, k) => { if (set.smp[k]) known.set(i.name.toLowerCase(), set.smp[k]); });
  // Ultra Vortek's sound menu lists its songs by name, one string after another, in the same order as the songs themselves.
  const menu = b.indexOf('MOSH\0RAVE ME\0', 0, 'latin1'), names = menu < 0 ? [] : b.toString('latin1', menu, menu + 400).split('\0').slice(0, songs.length); let nr = 0;
  for (const { s, set } of songs) {
    const title = songs.length === 11 && names[nr] ? names[nr] : ''; nr++;
    const o = s.o, mended = []; set?.used.forEach((i, k) => { if (set.smp[k]) return; const x = known.get(i.name.toLowerCase()); if (x && fits(i, x)) set.smp[k] = x; mended.push(i.name); });
    const it = { kind: 'module', format: 'MMU2 song, 4 channels (ProTracker in different clothes)', title, source: src, offset: o, size: s.end - o, confidence: 'certain', ext: '.mmu', original: () => b.subarray(s.o, s.end) };
    if (!set) { if (src.kind !== 'ram') found.push({ ...it, playable: false, note: 'The notes are here, but the list that says which samples and speed it uses was not found.' }); continue; }
    const mod = toMod(b, s, set), info = await probe(mod); if (!info) continue;
    found.push({ ...it, duration: info.duration, note: `Its ${set.smp.length} samples come from a bank that all the game's songs share. Saved as an ordinary ProTracker module too.${mended.length ? ` The game's own sample list for this song is out of step with the song (${mended.join(', ')}); those were matched by name instead, so the game itself may sound a little different there.` : ''}`, converted: () => ({ ext: '.mod', data: mod }), render: (x) => render(mod, x) });
  }
}
