// Finds scores and instruments for Atari's FULSYN synth.
import { readFileSync } from 'node:fs';
import { Memory, render, toMidi, timerRate, TYPES, SAMPLED } from '../render/fulsyn.mjs';
import { hex, wav, sclkRate, fadeOut } from '../util.mjs';
const WAVES = readFileSync(new URL('../data/jerry-waves.bin', import.meta.url));
const END = 0x7fffffff;

function okEvent(e) {
  if (e & 0x80000000) return true;
  switch (e >>> 29) {
    case 0: return (e & 0x03ffffff) === 0;            // note off carries nothing but the voice
    case 2: { const c = (e >>> 15) & 31; return c === 7 || c === 9 || c === 10 || (c === 15 && (e & 0x100000) !== 0); }  // 15: a mark for the game itself, seen in Fight for Life
    case 3: return true;
    default: return false;
  }
}
export function findScores(b) {
  const out = [], n = b.length;
  for (let ph = 0; ph < 8; ph += 2) {
    let start = -1, prev = 0;
    const close = (end, ended) => { if (start >= 0 && end - start >= 16 * 8) { const s = judge(b, start, end, ended); if (s) out.push(s); } start = -1; };
    for (let o = ph; o + 8 <= n; o += 8) {
      const t = b.readUInt32BE(o);
      if (t === END) { close(o, true); continue; }
      const e = b.readUInt32BE(o + 4);
      const good = t < 0x01000000 && okEvent(e);
      if (start >= 0 && good && t >= prev && t - prev < 0x40000) { prev = t; continue; }
      close(o, false);
      if (good) { start = o; prev = t; }
    }
    close(n - ((n - ph) % 8), false);
  }
  return out.sort((a, c) => a.start - c.start);
}
function judge(b, start, end, ended) {
  // Data in front of a score can pass for a jump or a note off. A tune starts with a note or a controller.
  while (start < end && (b.readUInt32BE(start + 4) & 0x80000000) === 0 && b.readUInt32BE(start + 4) >>> 29 !== 2) start += 8;
  if (end - start < (ended ? 128 : 256)) return null;
  let on = 0, off = 0, ctl = 0, jump = 0, vel = 0, maxP = 0; const freq = new Map(), voices = new Set(), times = new Set(), patches = new Set();
  const open = new Set(); let paired = 0;
  for (let o = start; o < end; o += 8) {
    const e = b.readUInt32BE(o + 4), v = (e >>> 26) & 7; times.add(b.readUInt32BE(o));
    if (e & 0x80000000) { on++; const f = (e >>> 7) & 0x3fff; if (e & 127) vel++; freq.set(f, (freq.get(f) || 0) + 1); voices.add(v); const p = (e >>> 21) & 31; patches.add(p); maxP = Math.max(maxP, p); open.add(v); }
    else if (e >>> 29 === 0) { off++; if (open.delete(v)) paired++; } else if (e >>> 29 === 2) ctl++; else jump++;
  }
  const all = (end - start) / 8, first = b.readUInt32BE(start), last = b.readUInt32BE(end - 8);
  if (all < (ended ? 16 : 32) || on < (ended ? 8 : 16) || on / all < 0.2 || vel / on < 0.9 || freq.size < 3 || times.size < all * 0.15 || last - first < 200 || first > 200000) return null;
  // Real tunes reuse pitches and close the notes they open. Random data does neither.
  const reuse = 1 - freq.size / on; if (off && paired / off < 0.6) return null; if (!off && !ended) return null; if (on > 40 && reuse < 0.15) return null;
  if (jump > all * 0.1) return null;
  return { start, end: ended ? end + 8 : end, ended, on, off, patches: [...patches].sort((a, c) => a - c), maxP, voices: voices.size, ticks: last };
}
/** Runs of 80-byte instrument records. */
const T = new Set(Object.keys(TYPES).map(Number));
function isPatch(b, o) {
    if (o + 80 > b.length) return false;
    const t = b.readUInt32BE(o); if (!T.has(t)) return false;
    if (b.readUInt32BE(o + 76) > 0x7fff) return false;
    const adr = (k) => { const a = b.readUInt32BE(o + k * 4); return (a >= 0x4000 && a < 0x200000) || (a >= 0x800000 && a < 0xe00000) || (a >= 0xf1b000 && a < 0xf1e000); };
    if (SAMPLED.has(t)) return adr(2) && b.readUInt32BE(o + 16) > 0 && b.readUInt32BE(o + 16) < 0x20000000 && b.readUInt32BE(o + 12) < 0x100000;
    return adr(1) && (t === 24 || t === 4 || t === 8 ? adr(t === 4 ? 10 : 2) : true);
}
function* patchStarts(b) { for (let o = 0; o + 80 <= b.length; o += 2) if (!b[o] && !b[o + 1] && !b[o + 2] && T.has(b[o + 3]) && isPatch(b, o)) yield o; }
export function findPatchTables(b) {
  const out = [], rec = (o) => isPatch(b, o);
  for (let o = 0; o + 80 <= b.length; o += 2) {
    if (b[o] || b[o + 1] || b[o + 2] || !T.has(b[o + 3]) || !rec(o)) continue;
    if (out.length && o < out.at(-1).start + out.at(-1).count * 80) continue;
    const gap = (q) => { if (q + 80 > b.length || b.readInt32BE(q) !== -4) return false; for (let k = 4; k < 64; k += 4) if (b.readUInt32BE(q + k)) return false; return true; }, blank = (q) => q + 80 <= b.length && SAMPLED.has(b.readUInt32BE(q)) && !b.readUInt32BE(q + 8) && b.readUInt32BE(q + 16) > 0 && b.readUInt32BE(q + 16) < 0x20000000;   // unused places, and samples the game fills in later
    let n = 1, m = 1; while (m < 32) { if (rec(o + m * 80)) n = ++m; else if (gap(o + m * 80) || blank(o + m * 80)) m++; else break; }
    out.push({ start: o, count: n, declared: o >= 2 && b.readUInt16BE(o - 2) === n });
  }
  return out;
}
export const readPatch = (b, o) => { const p = new Int32Array(20); for (let i = 0; i < 20; i++) p[i] = b.readInt32BE(o + i * 4); return p; };

/** Blocks a game copies into DSP memory: {address, length, data}. Envelopes and drawn waveforms live there. */
export function dspBlocks(b) {
  const out = [];
  for (let o = 0; o + 16 <= b.length; o += 2) {
    if (b[o] !== 0 || b[o + 1] !== 0xf1) continue;
    const a = b.readUInt32BE(o), n = b.readUInt32BE(o + 4);
    if (a >= 0xf1b000 && a < 0xf1d000 && !(a & 3) && n >= 64 && n <= 0x2000 && !(n & 3) && a + n <= 0xf1d010 && o + 8 + n <= b.length) out.push({ start: a, buf: b.subarray(o + 8, o + 8 + n), at: o });
  }
  // Stray numbers can look like a load block, so trust the ones that begin the way a real one does.
  const rank = (x) => (x.start === 0xf1bc00 && x.buf.readInt32BE(0) === -4 ? 3 : x.buf.readInt32BE(0) === -4 && x.buf.length >= 160 ? 2 : x.start === 0xf1b000 && (x.buf.readUInt16BE(0) >>> 5) === 0x4c0 ? 1 : 0);
  return out.sort((x, y) => rank(y) - rank(x) || y.buf.length - x.buf.length);
}
/** What the game does to each instrument while loading it into the sound chip: fixed base pitch, doubled volume, samples treated as squared. */
function loaded(b, base, at) {
  const extra = [], pats = at.map((o) => {
    const p = readPatch(b, o), twice = (k) => { p[k] = (p[k] & 0x80000000) | ((p[k] & 0xffff) * 2); };
    if (p[0] === 4) { p[4] = 0x1000; twice(6); } else if (p[0] === 40) { p[0] = 44; p[3] = 0x11a3; twice(1); } else if (p[0] === 12) { p[0] = 32; p[3] = 0x11a3; twice(1); }
    else if (p[0] === 36) { let e = o + 80; for (let k = 0; k < 64 && b.readUInt32BE(e + 4) !== 0x20000; k++) e += 8; const w = 0xf1d000 - p[1] * 0x200; extra.push({ start: w, buf: b.subarray(e + 8, e + 8 + 512) }); p[1] = w; p[5] = (base + o + 80) | 0; twice(6); }
    return p;
  });
  return { pats, extra };
}
/**
 * Kasumi Ninja's way: each song starts with a list of (instrument number, offset into one big pointer table), closed by -1, and
 * the score follows. Returns for each score the instruments it names, or null.
 */
export function namedPatches(src, scores) {
  const b = src.buf, base = src.base >>> 0, u = (o) => b.readUInt32BE(o), lists = scores.map((s) => {
    let o = s.start - 4; if (o < 16 || u(o) !== 0xffffffff) return null; const l = []; o -= 8;
    while (o >= 4 && l.length < 32) { const k = u(o), off = u(o + 4); if (k > 31 || off > 0x100000) return null; l.unshift([k, off]); if (k === 0) break; o -= 8; } return l[0]?.[0] === 0 && l.every(([k], i) => k === i) ? l : null;
  });
  if (lists.some((l) => l?.some(([, x]) => x & 3))) for (const l of lists) if (l) for (const e of l) e[1] *= 4;   // some games number their files, others give the place in the list
  const offs = [...new Set(lists.filter(Boolean).flat().map(([, x]) => x))]; if (!offs.length) return null;
  const good = (o) => { if (o < 0 || o + 4 > b.length) return false; const a = u(o) - base; return a >= 0 && !(a & 1) && a + 80 <= b.length && T.has(u(a)) && u(a + 76) <= 0x7fff; };
  for (const t of patchStarts(b)) { const p = Buffer.alloc(4); p.writeUInt32BE((base + t) >>> 0); for (let i = b.indexOf(p); i >= 0; i = b.indexOf(p, i + 1)) for (const x of offs) { const at = i - x; if (offs.every((y) => good(at + y))) return lists.map((l) => l && loaded(b, base, l.map(([, y]) => u(at + y) - base))); } }
  return null;
}
function clockSettings(b) {                           // move.w #x,JPIT / move.l #x,SCLK in the game's 68000 code
  const pit = [], scl = [];
  const f = (hexs, cb) => { const s = Buffer.from(hexs, 'hex'); for (let i = b.indexOf(s); i >= 0; i = b.indexOf(s, i + 1)) cb(i); };
  f('00f10000', (i) => { if (i >= 4 && b.readUInt16BE(i - 4) === 0x33fc) pit.push([0, b.readUInt16BE(i - 2)]); if (i >= 6 && b.readUInt16BE(i - 6) === 0x23fc) pit.push([2, b.readUInt32BE(i - 4)]); });
  f('00f10002', (i) => { if (i >= 4 && b.readUInt16BE(i - 4) === 0x33fc) pit.push([1, b.readUInt16BE(i - 2)]); });
  f('00f1a150', (i) => { if (i >= 6 && b.readUInt16BE(i - 6) === 0x23fc) { const v = b.readUInt32BE(i - 4); if (v >= 4 && v < 200) scl.push(v); } });
  const pre = pit.find((x) => x[0] === 0 && x[1]), div = pit.find((x) => x[0] === 1 && x[1]), both = pit.find((x) => x[0] === 2 && x[1]);
  const t = both ? [both[1] >>> 16, both[1] & 0xffff] : pre && div ? [pre[1], div[1]] : null;
  return { timer: t, sclk: scl.length ? scl.at(-1) : null };
}

/** Which of the used instruments point at memory nobody has given us. */
const badPatches = (pats, used, mem) => used.filter((k) => { const p = pats[k]; const a = SAMPLED.has(p[0]) ? [[p[2], 16]] : [[p[1], 4]]; if (p[0] === 4) a.push([p[2], 4], [p[10], 8]); if (p[0] === 24) a.push([p[2], 8]); if (p[0] === 36) a.push([p[5], 8]); if (p[0] >= 40 && p[0] <= 44) a.push([p[9], 8]); return a.some(([x, n]) => !mem.has(x, n)); });
/** While a game runs, the synth's own memory points at the score and the instruments in use. Joins them up for every score the program knows. */
export function bindLive(items, src) {
  const dsp = src.dsp, regs = [{ start: 0, buf: src.buf }, { start: 0xf1d000, buf: WAVES }, { start: 0xf1b000, buf: dsp }, ...(src.extra || [])], mem = new Memory(regs), ptr = new Set(); for (let o = 0; o + 4 <= dsp.length; o += 4) ptr.add(dsp.readUInt32BE(o));
  const wide = items.some((i) => i.wants && !i.fromChip) ? findPatchTables(src.buf).sort((x, y) => y.count - x.count)[0] : null;
  if (wide) for (const i of items) if (i.kind === 'fulsyn' && i.wants && !i.fromChip && i.live && Math.max(...i.wants) < wide.count && i.wants.length >= i.exact) i.live([{ pats: i.wants.map((k) => readPatch(src.buf, wide.start + k * 80)) }], regs, 'chip');
  // A song that isn't playing: if memory holds one table with exactly as many instruments as it uses, that is its table. Addresses may go through a list on the cartridge.
  for (const i of items) if (i.kind === 'fulsyn' && !i.playable && i.live && i.exact > 3) {
    const own = findPatchTables(src.buf).filter((t) => t.count === i.exact); if (own.length !== 1) continue;
    const pats = Array.from({ length: i.exact }, (_, k) => { const p = readPatch(src.buf, own[0].start + k * 80); if (SAMPLED.has(p[0]) && p[2] >= 0x800000 && mem.has(p[2], 4)) { const a = mem.s32(p[2]); if (a >= 0x800000 && a < 0xe00000) p[2] = a; } return p; }); i.live([{ pats }], regs);
  }
  // A song that sits in memory, ready to play, uses the table that is in the sound chip.
  const chip = findPatchTables(dsp).map((t) => ({ pats: Array.from({ length: t.count }, (_, k) => readPatch(dsp, t.start + k * 80)) }));
  if (chip.length) for (const i of items) if (i.kind === 'fulsyn' && (!i.playable || i.guessed) && i.live && i.size > 128) { const part = i.original().subarray(64, 128); if (src.buf.includes(part) && i.live(chip, regs, i.guessed ? 'chip' : true) && i.guessed) { delete i.guessed; delete i.fromChip; i.note = i.note.replace(/ They are the set of .* for this one\./, ''); } }
  // Two songs stored back to back share one set of instruments.
  for (const i of items) if (i.kind === 'fulsyn' && !i.playable && i.live && i.span) { const next = items.find((j) => j.kind === 'fulsyn' && j.patches && j.span && [j.span, ...(j.spans || [])].some((x) => Math.abs(x[1] - i.span[0]) <= 8 || Math.abs(x[0] - i.span[1]) <= 8)); if (next && i.live([next.patches], regs, true)) i.note += ' They are the ones of the song stored right next to it, which is a good guess rather than a certainty.'; }
  const here = (i, p) => p[0] >= 0x200000 || (p[0] + 160 < src.buf.length && src.buf.subarray(p[0] + 64, p[0] + 128).equals(i.original().subarray(64, 128)));   // games reuse the same memory for the next song
  // The song that is playing right now uses the instruments that are in the sound chip, with the loudness the game gave them.
  for (const i of items) if (i.kind === 'fulsyn' && i.live && chip.length && [i.span, ...(i.spans || [])].filter(Boolean).some((p) => here(i, p) && [...ptr].some((v) => v > p[0] && v <= p[1]))) {
    const t = chip.find((t) => t.pats.length >= i.exact); if (!t) continue; const seen = (i.seen ??= new Map()), key = t.pats.slice(0, i.exact).map((p) => [p[0], p[1] & 0x7fffffff, p[2], p[4]].join()).join('|'), n = (seen.get(key) || 0) + 1; seen.set(key, n);   // a game can be caught in the middle of loading: go by what is seen most
    if (n >= Math.max(...seen.values()) && i.chipKey !== key && i.live([t], regs, 'chip')) i.chipKey = key;
  }
  const todo = items.filter((i) => i.kind === 'fulsyn' && i.live && (!i.playable || i.patches?.bad.length) && [...ptr].some((v) => [i.span, ...(i.spans || [])].filter(Boolean).some((p) => v >= p[0] && v <= p[1]))); 
  const tables = [], at = (v) => { const pats = []; for (let n = 0; n < 32; n++, v += 80) { if (!mem.has(v, 80) || !T.has(mem.s32(v))) break; const p = new Int32Array(20); for (let i = 0; i < 20; i++) p[i] = mem.s32(v + i * 4); pats.push(p); } if (pats.length) tables.push({ pats }); };
  for (const v of ptr) if (v > 0x2000 && v % 2 === 0) at(v); for (let v = 0xf1b800; v < 0xf1d000; v += 4) at(v);
  const done = todo.filter((i) => i.live(tables, regs)).length;
  // Songs that never played: when all the others share one set of instruments, theirs is that one too.
  const known = items.filter((i) => i.kind === 'fulsyn' && i.patches && i.live && /running game/.test(i.note) && !/good guess/.test(i.note)), like = (a, b) => { let n = 0, all = 0; a.pats.forEach((p, k) => { const q = b.pats[k]; if (!q) return; all++; if (p[0] === q[0] && (p[2] === q[2] || SAMPLED.has(p[0]))) n++; }); return n >= all * 0.8; };
  if (known.length) { const best = known.map((i) => i.patches).sort((a, b) => b.pats.length - a.pats.length)[0]; if (known.every((i) => like(i.patches, best))) for (const i of items) if (i.kind === 'fulsyn' && !i.playable && i.live && i.live([best], regs, true)) { i.guessed = true; i.note += ` They are the set of ${known.length > 1 ? `the ${known.length} songs` : 'the one song'} heard in the game, a good guess for this one.`; } }
  return done;
}
/** The settings of the running game, as the emulator reports them: {timer1: [a, b], timer2: [a, b], sclk}. FULSYN usually counts in steps of 276+1. */
export function liveClock(regs) {
  if (!regs) return null; const ok = (t) => { if (!t || (!t[0] && !t[1])) return false; const r = timerRate(...t); return r > 60 && r < 4000; }, two = [regs.timer1, regs.timer2].filter(ok);
  const timer = two.find((t) => t[0] === 276) || two[0]; return timer ? { timer, sclk: regs.sclk > 3 ? regs.sclk : null } : null;
}
export async function scanFulsyn(src, found) {
  const b = src.buf, scores = findScores(b); if (!scores.length) return;
  const tables = findPatchTables(b), clk = src.clock || clockSettings(b), blocks = dspBlocks(b);
  const regions = [{ start: src.base >>> 0, buf: b }, { start: 0xf1d000, buf: WAVES }, ...(src.dsp ? [{ start: 0xf1b000, buf: src.dsp }] : blocks), ...(src.extra || [])];
  const tick = clk.timer ? timerRate(...clk.timer) : timerRate(0x114, 0x56), sclk = clk.sclk ?? 19;
  const named = tables.some((t) => scores.some((x) => t.count > x.maxP)) ? null : namedPatches(src, scores);
  scores.forEach((s, i) => {
    const need = s.maxP + 1, cand = tables.filter((t) => t.count >= need).sort((x, y) => Number(y.declared) - Number(x.declared) || y.count - x.count);
    const ev = new Uint32Array((s.end - s.start) / 4); for (let k = 0; k < ev.length; k++) ev[k] = b.readUInt32BE(s.start + k * 4);
    const item = { kind: 'fulsyn', format: "Atari's own synth (FULSYN)", title: '', source: src, offset: s.start, size: s.end - s.start, ext: '.fulsyn', original: () => b.subarray(s.start, s.end), duration: s.ticks / tick, confidence: s.ended ? 'certain' : 'likely', notes: s.on };
    const notes = [`${s.on} notes on ${s.voices} voices.`], base = { events: ev, sclk, tick };
    const T0 = "The game's tempo setting wasn't found, so the speed is Atari's example setting and may be off.", R0 = `The output rate wasn't found either; ${Math.round(sclkRate(19))} Hz is assumed, which affects pitch.`;
    if (!clk.timer) notes.push("The game's tempo setting wasn't found, so the speed is Atari's example setting and may be off.");
    if (!clk.sclk) notes.push(`The output rate wasn't found either; ${Math.round(sclkRate(19))} Hz is assumed, which affects pitch.`);
    let me = item;                                       // the list may keep an earlier copy of this score, so the later steps work on the one they are called on
    if (!clk.timer) item.retime = function (c) { me = this || me; base.tick = timerRate(...c.timer); if (c.sclk) base.sclk = c.sclk; me.duration = s.ticks / base.tick; me.note = me.note.replace(T0, 'Its speed was read from the running game.').replace(` ${R0}`, ''); delete me.retime; };
    item.converted = () => ({ ext: '.mid', data: toMidi(base) });
    let best = null;
    for (const t of cand.slice(0, 6)) {
      const mem = new Memory(regions), pats = Array.from({ length: Math.min(32, t.count) }, (_, k) => readPatch(b, t.start + k * 80));
      const bad = badPatches(pats, s.patches, mem);
      if (!best || bad.length < best.bad.length) best = { t, pats, bad };
    }
    if (!best && named?.[i] && named[i].pats.length > s.maxP) { best = { pats: named[i].pats, extra: named[i].extra, bad: [], named: true }; notes.push('Its instruments were found through the list in front of the song.'); }
    const lost = "Its instruments weren't found here, so it is saved as a score and a MIDI file. Running the game usually finds them.";
    const attach = (best, regs) => {
      const say = []; if (best.bad.length) say.push(`${best.bad.length} of ${s.patches.length} instruments point at data that isn't in this file, so they stay silent. Running the game usually finds them.`);
      if (s.patches.some((k) => best.pats[k][0] === 20)) say.push('It uses wavetable voices, which this player leaves out.');
      me.patches = best; me.playable = true; me.confidence = s.ended ? 'certain' : 'likely';
      me.render = async (o = {}) => render({ ...base, patches: best.pats, mem: new Memory([...(best.extra || []), ...regs]), loops: o.loops ?? 1, maxSeconds: o.maxSeconds ?? 600 });
      me.extras = () => sampleFiles(best.pats, new Memory(regs), s.patches, base.sclk); return say;
    };
    if (best && best.bad.length < s.patches.length) notes.push(...attach(best, regions));
    else { item.playable = false; item.confidence = s.ended ? 'likely' : 'guess'; notes.push(lost); }
    if (src.kind !== 'unpacked') item.span = [((src.base >>> 0) + s.start) >>> 0, ((src.base >>> 0) + s.end) >>> 0];
    item.wants = picks(b, s.start); item.exact = need; item.live = function (tables, regs, all) { me = this || me;                 // the running game points at this score right now: take the instruments it points at too
      let win = null; for (const t of tables) { if (t.pats.length <= s.maxP) continue; const mem = new Memory(regs), bad = badPatches(t.pats, s.patches, mem); if (!win || bad.length < win.bad.length) win = { pats: t.pats, bad }; if (process.env.DEBUGP && all === 'chip') console.log(me.title, t.pats.length, bad); }
      if (!win || (me.playable && all !== 'chip' && me.patches.bad.length <= win.bad.length) || win.bad.length >= (all ? 1 : s.patches.length)) return false;
      if (all === 'chip') me.fromChip = true; const say = attach(win, regs); me.note = [...me.note.replace(lost, '').replace(/ ?\d+ of \d+ instruments point at.*usually finds them\./, '').trim().split('\n'), ...(me.note.includes('read from the running game.') && me.note.includes('Its instruments were read') ? [] : ['Its instruments were read from the running game.']), ...say].join(' '); return true;
    };
    item.note = notes.join(' '); found.push(item);
  });
}
/** Zoop's way: a number, then which instruments of the game's one big table the song uses, closed by FFFF, right in front of the score. */
function picks(b, at) {
  let o = at - 2, n = 0; while (o > 2 && n < 4 && b.readUInt16BE(o) === 0) { o -= 2; n++; } if (o < 4 || b.readUInt16BE(o) !== 0xffff) return null; const l = []; o -= 2;
  while (o >= 0 && l.length < 32) { const v = b.readUInt16BE(o); if (v > 63) return v === 0x5f && l.length > 1 ? l : null; l.unshift(v); o -= 2; } return null;
}
/** The instrument samples as WAV files at the speed they play for a neutral note. */
function sampleFiles(pats, mem, used, sclk) {
  const out = [], rate = sclkRate(sclk);
  for (const k of used) {
    const p = pats[k]; if (!SAMPLED.has(p[0])) continue; const n = Math.min((p[8] || p[4]) >>> 8, 1 << 21); if (!mem.has(p[2], Math.max(1, n))) continue;
    const pcm = new Int16Array(n);
    for (let i = 0; i < n; i++) { const a = p[2]; if (p[0] === 12 || p[0] === 40) pcm[i] = mem.s16(a + i * 2); else if (p[0] === 28) pcm[i] = (mem.u8(a + i) << 24) >> 16; else { const x = mem.u8(a + i), v = x & 127; pcm[i] = (x & 128 ? -2 : 2) * v * v; } }
    out.push({ name: `instrument ${String(k).padStart(2, '0')}.wav`, data: wav({ rate: Math.round(rate), channels: 1, pcm }) });
  }
  return out;
}

/** Is this score a piece of one that is already known? Games unpack or stream scores through memory, so parts of them turn up there. */
export function partOf(a, b) {
  const set = b.pairs ??= pairs(b), mine = pairs(a); let n = 0; for (const x of mine) if (set.has(x)) n++; return mine.size > 0 && n >= mine.size * 0.9;
}
const pairs = (i) => { const d = i.original(), out = new Set(); for (let o = 0; o + 8 <= d.length; o += 8) if (d[o + 4] & 0x80) out.add(`${d.readUInt32BE(o)}:${d.readUInt32BE(o + 4)}`); return out; };
