// Pinball Fantasies' songs (.SNG): ProTracker music squeezed into a packed row format, with one sample bank in the cartridge for all songs.
// 31 u32 sample addresses within the bank, 4 bytes, then: u16 number of samples, u32 position of the order list, 8 bytes unused,
// {u16 length, u8 finetune, u8 volume, u16 loop start, u16 loop length} per sample (words), u16 pattern positions, orders ended by FF, patterns.
// A cell is FF for nothing, or 1 bit "has a value", 5 bits sample, 6 bits note, 4 bits effect, and then the value byte.
// One file holds a table's main tunes and all its jingles, each ending in a jump back to its own start.
import { probe, render } from '../render/openmpt.mjs';
import { reseat } from '../util.mjs';
const PERIODS = [0, 856, 808, 762, 720, 678, 640, 604, 570, 538, 508, 480, 453, 428, 404, 381, 360, 339, 320, 302, 285, 269, 254, 240, 226, 214, 202, 190, 180, 170, 160, 151, 143, 135, 127, 120, 113], P = 128;

function read(b) {
  if (b.length < P + 200) return null; const n = b.readUInt16BE(P), at = P + b.readUInt32BE(P + 2), tab = P + 14 + n * 8; if (!n || n > 31 || at <= tab || at + 4 > b.length || at - tab > 256 || (at - tab) & 1) return null;
  const inst = []; for (let i = 0; i < n; i++) { const p = P + 14 + i * 8, x = { addr: b.readUInt32BE(i * 4), len: b.readUInt16BE(p), tune: b[p + 2], vol: b[p + 3], start: b.readUInt16BE(p + 4), loop: b.readUInt16BE(p + 6) }; if (x.tune > 15 || x.vol > 64 || x.start > x.len) return null; inst.push(x); }
  const orders = []; for (let p = at; b[p] < 128; p++) orders.push(b[p]); if (b[at + orders.length] !== 255 || !orders.length || orders.length > 128) return null;
  const count = (at - tab) / 2, pats = []; if (Math.max(...orders) >= count) return null;
  for (let k = 0; k < count; k++) {
    let p = P + b.readUInt16BE(tab + k * 2); const rows = [];
    for (let r = 0; r < 64; r++) {
      const row = []; let stop = false;
      for (let c = 0; c < 4; c++) { if (p >= b.length) return null; const hi = b[p++]; if (hi === 255) { row.push(null); continue; } const w = ((hi & 127) << 8) | b[p++], v = hi & 128 ? b[p++] : 0, x = { ins: w >> 10, note: (w >> 4) & 63, fx: w & 15, v }; if (x.note > 36 || x.ins > n) return null; if (x.fx === 11 || x.fx === 13) stop = true; row.push(x); }
      rows.push(row); if (stop) break;
    }
    pats.push(rows);
  }
  return { inst, orders, pats };
}
/** Follow the music from one place in the order list until it starts to repeat, or runs into a tune that is already listed. */
function follow(s, from, known) {
  const path = [], seen = new Map(); let at = from, speed = 6, secs = 0, notes = 0;
  while (at < s.orders.length && !seen.has(at) && !known.has(at)) {
    seen.set(at, path.length); let next = at + 1, jump = false;
    for (const row of s.pats[s.orders[at]]) { for (const c of row) { if (c?.fx === 15 && c.v) speed = c.v; if (c?.note) notes++; if (c?.fx === 11) { next = c.v & 127; jump = true; } } secs += (speed + 1) / 60; }
    path.push({ at, next, jump }); at = next;
  }
  return { path, secs, notes, loop: seen.get(at) ?? 0 };
}
/** The tunes and jingles in the file: wherever the order list can't be reached from what came before, something new starts. */
function pieces(s) { const out = [], seen = new Set(); for (let i = 0; i < s.orders.length; i++) { if (seen.has(i)) continue; const f = follow(s, i, seen); f.path.forEach((x) => seen.add(x.at)); if (f.notes && f.secs > 0.7) out.push({ from: i, ...f }); } return out; }
/** An ordinary ProTracker module of one piece. The game adds one to every speed and runs at 60 steps a second (150 beats a minute). */
function toMod(s, f, bank, title) {
  const head = Buffer.alloc(1084), smp = [], used = new Set(f.path.flatMap((o) => s.pats[s.orders[o.at]].flat().map((c) => c?.ins))); head.write(title.slice(0, 20), 0, 'latin1');
  for (let i = 0; i < 31; i++) {
    const p = 20 + i * 30, x = s.inst[i]; head[p + 29] = 1; if (!x || !used.has(i + 1)) continue; const looped = x.start || x.loop > 1, L = looped ? x.start + x.loop : x.len, a = bank.at + x.addr; if (a + L * 2 > bank.buf.length) continue;
    head.writeUInt16BE(L, p + 22); head[p + 24] = x.tune; head[p + 25] = x.vol; if (looped) { head.writeUInt16BE(x.start, p + 26); head.writeUInt16BE(x.loop, p + 28); } smp.push(bank.buf.subarray(a, a + L * 2));
  }
  const made = new Map(), pats = []; head[950] = f.path.length; head[951] = 127; head.write('M.K.', 1080);
  f.path.forEach((o, i) => {
    const to = i + 1 < f.path.length ? i + 1 : f.loop, n = s.orders[o.at], key = `${n}:${o.jump ? to : ''}:${i === 0}`; if (!made.has(key)) {
      const d = Buffer.alloc(1024); made.set(key, pats.length); pats.push(d);
      s.pats[n].forEach((row, r) => row.forEach((c, k) => { const q = r * 16 + k * 4; if (!c) return; const per = PERIODS[c.note]; let v = c.v; if (c.fx === 11) v = to; if (c.fx === 15 && v) v = Math.min(31, v + 1); d[q] = (c.ins & 16) | (per >> 8); d[q + 1] = per & 255; d[q + 2] = ((c.ins & 15) << 4) | c.fx; d[q + 3] = v; }));
      if (i === 0) for (let r = 0, done = false; r < 64 && !done; r++) for (let k = 3; k >= 0; k--) { const q = r * 16 + k * 4; if (!(d[q + 2] & 15) && !d[q + 3]) { d[q + 2] |= 15; d[q + 3] = 150; done = true; break; } }
    }
    head[952 + i] = made.get(key);
  });
  return reseat(Buffer.concat([head, ...pats, ...smp]), [0, 1], [2, 3]);                          // measured: the game sends voices 1 and 2 left, 3 and 4 right
}
/** The program adds the bank's address to each sample address: add.l #bank,d1 / move.l d1,(a1)+ / dbra d0. */
function findBank(src, s) {
  const roms = [src, src.parent].filter(Boolean).map((x) => ({ buf: x.buf, base: x.base })).concat((src.extra || []).map((x) => ({ buf: x.buf, base: x.start }))), code = Buffer.from([0x22, 0xc1, 0x51, 0xc8]);
  const need = Math.max(...s.inst.map((x) => x.addr + (x.start + x.loop > 1 && x.loop > 1 ? x.start + x.loop : x.len) * 2));
  for (const r of roms) for (let i = r.buf.indexOf(code); i >= 6; i = r.buf.indexOf(code, i + 2)) { if (r.buf.readUInt16BE(i - 6) !== 0xd2bc) continue; const at = r.buf.readUInt32BE(i - 4) - r.base; if (at > 0 && at + need <= r.buf.length) return { buf: r.buf, at }; }
  return null;
}
const TABLES = { PARTY: 'Party Land', SPEED: 'Speed Devils', BILLION: 'Billion Dollar Gameshow', STONES: "Stones 'n' Bones", INTRO: 'Intro', SELECT: 'Table select' };
const join = (list) => { const gap = 44100, n = list.reduce((a, x) => a + x.pcm.length + gap, 0), pcm = new Int16Array(n); let o = 0; for (const x of list) { pcm.set(x.pcm, o); o += x.pcm.length + gap; } return { rate: 44100, channels: 2, pcm }; };
export async function scanSng(src, found) {
  if (!/\.SNG$/.test(src.file || '')) return; const s = read(src.buf); if (!s) return;
  const bank = findBank(src, s), file = src.file.replace(/^.*[\\:]|\.SNG$/g, ''), name = TABLES[file] || file, all = pieces(s), base = { kind: 'module', source: src, size: src.buf.length, confidence: 'certain' }; if (!all.length) return;
  if (!bank) { found.push({ ...base, format: 'Pinball Fantasies song', title: name, offset: 0, playable: false, ext: '.sng', original: () => src.buf, note: 'The notes are here, but the samples were not found.' }); return; }
  const tunes = all.filter((f) => f.secs >= 6), jingles = all.filter((f) => f.secs < 6), from = 'Its samples come from one bank in the cartridge that all songs share.'; let k = 0;
  for (const f of tunes) {
    k++; const title = tunes.length > 1 ? `${name} tune ${k}` : name, mod = toMod(s, f, bank, title), info = await probe(mod); if (!info) continue;
    found.push({ ...base, format: 'Pinball Fantasies song (ProTracker inside), 4 channels', title, offset: f.from, duration: info.duration, ext: '.mod', note: `${from} Rebuilt as an ordinary ProTracker module.`, original: () => mod, render: (o) => render(mod, o) });
  }
  if (jingles.length) {
    const mods = jingles.map((f, i) => ({ f, mod: toMod(s, f, bank, `${name} jingle ${i + 1}`) }));
    found.push({ ...base, format: 'Pinball Fantasies jingles (ProTracker inside), 4 channels', title: `${name} jingles`, offset: jingles[0].from, duration: jingles.reduce((a, f) => a + f.secs + 0.5, 0), ext: '.sng', note: `${jingles.length} short pieces for bonuses and events, played here one after another. ${from}`, original: () => src.buf,
      extras: () => mods.map((m, i) => ({ name: `jingle ${String(i + 1).padStart(2, '0')}.mod`, data: m.mod })), render: async (o) => { const l = []; let left = o?.maxSeconds ?? 1e9; for (const m of mods) { if (left <= 0) break; const a = await render(m.mod, { ...o, maxSeconds: Math.min(left, 30) }); left -= a.pcm.length / 88200 + 0.5; l.push(a); } return join(l); } });
  }
}
