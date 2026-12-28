// The extraction engine. No interface code in here: the desktop app and the command line both use this.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { scanModules, fromBlocks } from './scan/tracker.mjs';
import { probe, render as renderModule } from './render/openmpt.mjs';
import { scanFulsyn, liveClock, bindLive, partOf } from './scan/fulsyn.mjs';
import { scanArt } from './scan/art.mjs';
import { scanSeq8, bindSeq8, hasSeq8 } from './scan/seq8.mjs';
import { scanWolf } from './scan/wolf.mjs';
import { scanJam } from './scan/jam.mjs';
import { scanBrutal } from './scan/brutal.mjs';
import { scanZero5 } from './scan/zero5.mjs';
import { scanProtector } from './scan/protector.mjs';
import { scanPackedXm } from './scan/packedxm.mjs';
import { bindBullfrog } from './scan/bullfrog.mjs';
import { scanFeverPitch } from './scan/feverpitch.mjs';
import { scanValdisere } from './scan/valdisere.mjs';
import { scanBurnout } from './scan/burnout.mjs';
import { scanSynth2 } from './scan/synth2.mjs';
import { scanSng } from './scan/sng.mjs';
import { scanMmu } from './scan/mmu.mjs';
import { scanLsp, scanDoom, scanFilm, scanMisc } from './scan/files.mjs';
import { scanStream } from './scan/stream.mjs';
import { openDisc, readSectors, gameBytes, partitions, DISC_EXT } from './disc.mjs';
import { detect, untangle } from './weave.mjs';
import { unpackKnown } from './lzss.mjs';
import { decode, findSound, looksLikePicture, FORMATS } from './pcm.mjs';
import { findNative, Native } from './native.mjs';
import { wav, wavHeader, hex, safeName, isSilent, seconds, cleanText } from './util.mjs';
export { findNative, Native, FORMATS };
export const VERSION = '1.4.2';
export const ROM_EXT = ['.j64', '.jag', '.rom', '.abs', '.cof', '.zip', '.lha'];
const FLIPPED = new Set(['f8c14fab50ab04a025d15c3410a6698f6e4c61d3']);   // Towers II sends the four module voices to the other speaker than usual (measured)
const hashOf = (b) => crypto.createHash('sha1').update(b).digest('hex');

function unzip(b) {                                   // the first file in a zip that looks like a cartridge
  let e = b.lastIndexOf('PK\x05\x06', undefined, 'latin1'); if (e < 0) throw new Error('This zip file is damaged.');
  let p = b.readUInt32LE(e + 16); const n = b.readUInt16LE(e + 10), all = [];
  for (let i = 0; i < n && b.readUInt32LE(p) === 0x02014b50; i++) { const nl = b.readUInt16LE(p + 28), name = b.toString('utf8', p + 46, p + 46 + nl); all.push({ name, m: b.readUInt16LE(p + 10), cs: b.readUInt32LE(p + 20), size: b.readUInt32LE(p + 24), o: b.readUInt32LE(p + 42) }); p += 46 + nl + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32); }
  const f = all.find((x) => ['.j64', '.jag', '.rom', '.abs', '.cof', '.bin'].includes(path.extname(x.name).toLowerCase()));
  if (!f) throw new Error(all.some((x) => DISC_EXT.includes(path.extname(x.name).toLowerCase())) ? 'This zip holds a disc image. Unzip it first, then open the .cue or .cdi file.' : 'There is no Jaguar cartridge in this zip.');
  if (f.size > 64e6) throw new Error('The file inside this zip is too big for a cartridge.');
  const s = f.o + 30 + b.readUInt16LE(f.o + 26) + b.readUInt16LE(f.o + 28), d = b.subarray(s, s + f.cs); if (f.m !== 0 && f.m !== 8) throw new Error('This zip uses a compression this program cannot read. Unzip it first.');
  return { name: path.basename(f.name), data: f.m ? zlib.inflateRawSync(d) : Buffer.from(d) };
}
/** Sort out how a cartridge dump is laid out: where in the console's memory each byte belongs. */
export function loadCart(file) {
  let b = fs.readFileSync(file), name = path.basename(file); const notes = []; if (/\.zip$/i.test(file)) { const z = unzip(b); b = z.data; name = z.name; }
  if (b.length < 1024) throw new Error('This file is too small to be a Jaguar program.');
  if (b.readUInt16BE(0) === 0x601b || (b.readUInt16BE(0) === 0x0150)) {   // developer executables that load into RAM
    const coff = b.readUInt16BE(0) === 0x0150, base = coff ? b.readUInt32BE(40) : b.readUInt32BE(22), skip = coff ? 168 : 36; if (base < 0x1000000) return { buf: b.subarray(skip), base, name, layout: 'program that loads into RAM', notes, file };
  }
  if (b.length % 0x2000 === 512) { b = b.subarray(512); notes.push('Skipped a 512-byte header left by a copier device.'); }
  const start = (o) => (o + 8 <= b.length ? b.readUInt32BE(o) : 0), okStart = (x) => x >= 0x800000 && x < 0xe00000;
  if (!okStart(start(0x404)) && b.length > 0x2000) { const t = Buffer.from(b.subarray(0x400, 0x410)); t.swap16(); if (okStart(t.readUInt32BE(4)) && t.readUInt32BE(4) % 2 === 0 && !okStart(start(0))) { b = Buffer.from(b.subarray(0, b.length & ~1)); b.swap16(); notes.push('This dump had its bytes swapped in pairs; put back in order.'); } }
  const headerless = !okStart(start(0x404)) && (b.length & 0x1fff) === 0 && (b.length & 0xfffff) === 0xfe000;
  return { buf: b, base: headerless ? 0x802000 : 0x800000, name, layout: headerless ? 'cartridge without its first 8 KB' : 'cartridge', notes, file };
}

/** Some games keep a directory: (address of a name, address of the file). Returns the name for a packed block, if there is one. */
function fileName(src, o) {
  const b = src.buf, k = Buffer.alloc(4); k.writeUInt32BE((src.base + o) >>> 0);
  for (let i = b.indexOf(k); i >= 4; i = b.indexOf(k, i + 1)) { const a = b.readUInt32BE(i - 4) - src.base; if (a < 0 || a + 24 > b.length) continue; const t = b.toString('latin1', a, a + 24).split('\0')[0]; if (/^[A-Za-z0-9_][\w .!-]{2,22}$/.test(t)) return t; }
  return '';
}
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const DRIVERS = [
  ['Digital sound output (Jerry DAC)', (b) => count(b, [0x00, 0xf1, 0xa1, 0x48]) + count(b, [0xa1, 0x48, 0x00, 0xf1])],
];
function count(b, bytes) { const s = Buffer.from(bytes); let n = 0; for (let i = b.indexOf(s); i >= 0; i = b.indexOf(s, i + 1)) n++; return n; }
/** FULSYN starts with a fixed pattern of interrupt entry points. */
function fulsynCode(b) {
  const out = []; const mark = Buffer.from([0xe4, 0, 0xe4, 0, 0xe4, 0, 0xe4, 0]);
  for (let i = b.indexOf(mark); i >= 8; i = b.indexOf(mark, i + 2)) { const o = i - 8; if (b.readUInt16BE(o) === 0x9800 && b.readUInt16BE(o + 4) === 0xf1 && b.readUInt16BE(o + 6) === 0xd000 && b.readUInt16BE(o + 16) === 0x981d && b.readUInt16BE(o + 20) === 0xf1) out.push(o); }
  return out;
}

export class Session {
  constructor({ native = findNative(), tmp } = {}) { this.native = native; this.tmp = tmp || fs.mkdtempSync(path.join(os.tmpdir(), 'jagmusic-')); this.items = []; this.notes = []; this.warnings = []; this.seen = new Map(); this.audio = new Map(); }
  close() { fs.rmSync(this.tmp, { recursive: true, force: true }); }

  /** Look at everything in a file. progress({text, done?}) is called along the way. */
  async open(file, progress = () => {}) {
    this.items = []; this.notes = []; this.warnings = []; this.seen.clear(); this.audio.clear(); this.file = file; this.disc = null; this.cart = null; this.v08 = false; this.streams = null; this.drivers = [];
    const e = path.extname(file).toLowerCase(); let disc = DISC_EXT.includes(e);
    if (e === '.bin' || e === '.img') {               // could be either: a cartridge says where it starts
      const n = fs.statSync(file).size, h = Buffer.alloc(8); const fd = fs.openSync(file, 'r'); fs.readSync(fd, h, 0, 8, 0x400); fs.closeSync(fd); const s = h.readUInt32BE(4); disc = !(n <= 16 * 1024 * 1024 && ((s >= 0x800000 && s < 0xe00000) || n % 2352)) ;
    }
    if (disc) await this.#openDisc(file, progress); else await this.#openCart(file, progress);
    this.name = this.name || path.basename(file, path.extname(file)); this.#number(); return this.report();
  }
  async #openCart(file, progress) {
    const c = this.cart = loadCart(file); this.kind = c.layout; this.name = path.basename(c.name, path.extname(c.name)); this.notes.push(...c.notes); progress({ text: 'Looking through the cartridge' });
    const src = { name: 'ROM', buf: c.buf, base: c.base, kind: 'rom' }; await this.#scan(src, progress);
    progress({ text: 'Looking for packed data' }); await this.#unpack(src, progress);
    this.#fingerprint(c.buf);
  }
  #fingerprint(b) {
    const f = fulsynCode(b); if (f.length) this.drivers.push({ name: "Atari's FULSYN synth", where: f.map((o) => hex(o)) });
    const dac = DRIVERS[0][1](b); if (dac) this.drivers.push({ name: 'Code that writes to the sound output', where: [`${dac} place(s)`] });
    if (f.length && !this.items.some((i) => i.kind === 'fulsyn')) this.notes.push("The game carries Atari's FULSYN synth, but no score for it could be read. The scores may be packed. Try Run the game.");
    if (!this.items.length) this.notes.push(this.nothing = dac ? 'The game has its own sound code, but its music format was not recognised. That does not mean there is no music. Try Run the game: it can find music the game unpacks for itself, and record what it plays.' : 'Nothing recognisable was found, and no obvious sound code either. The program may be packed. Try Run the game.');
  }
  async #openDisc(file, progress) {
    progress({ text: 'Reading the track list' }); const d = this.disc = await openDisc(file, { native: this.native, tmp: this.tmp }); this.kind = `disc image (${d.kind})`; this.warnings.push(...d.warnings);
    this.name = d.title || path.basename(d.file, path.extname(d.file));
    const lost = d.tracks.filter((t) => t.role === 'empty'); if (lost.length) this.warnings.push(`${lost.length} track(s) in the list have no data behind them.`);
    for (const t of d.tracks) {
      const nn = String(t.num).padStart(2, '0'), secs = (t.sectors - t.pregap) / 75;
      if (t.role === 'music') this.#cdTrack(t, detect((f, c) => readSectors(t, t.pregap + f, c), t.sectors - t.pregap));
      else if (t.role === 'silent') this.notes.push(`Track ${nn} (session ${t.session}) is ${secs.toFixed(0)} seconds of silence.`);
      else if (t.role === 'data') {
        progress({ text: `Searching track ${nn} of ${d.tracks.length}` }); const buf = gameBytes(t); t.parts = partitions(buf); const src = { name: `track ${nn}`, buf, base: 0, kind: 'track', track: t.num, session: t.session, parts: t.parts, big: buf.length > 24e6 };
        const before = this.items.length; await this.#scan(src, progress); await this.#unpack(src, progress);
        progress({ text: `Listening for unlabelled sound in track ${nn}` }); this.#sound(src, before); if (d.isJaguar && t === d.tracks.find((x) => x.role === 'data')) this.#bootInfo(buf);
        if (this.items.length === before && t.mode === 'audio' && !t.parts.length) if (secs < 4) this.notes.push(`Track ${nn} is ${secs.toFixed(1)} seconds of something unlabelled that isn't music.`); else this.#add({ kind: 'redbook', format: 'Unknown track, played as CD audio', title: t.title || `Track ${nn}`, source: { name: `track ${nn}`, kind: 'track' }, track: t.num, session: t.session, offset: 0, size: buf.length, confidence: 'guess', duration: secs, ext: null, direct: t, note: "This track carries no label and doesn't behave like ordinary music, so it is most likely game data. It is listed so you can hear for yourself. Turn the volume down first." });
        await new Promise((r) => setImmediate(r));
      }
    }
    if (!this.items.length) this.notes.push('No music was recognised on this disc.');
  }
  #cdTrack(t, weave) {
    const nn = String(t.num).padStart(2, '0'), secs = (t.sectors - t.pregap) / 75, base = { source: { name: `track ${nn}`, kind: 'track' }, track: t.num, session: t.session, size: (t.sectors - t.pregap) * 2352, ext: null, direct: t, title: t.title || `Track ${nn}` };
    if (!weave) { this.#add({ ...base, kind: 'redbook', format: 'CD audio, 44,100 Hz stereo', offset: 0, confidence: 'certain', duration: secs, note: t.session > 1 ? 'Plain CD audio, though it sits in the second session.' : '' }); return; }
    for (const k of [0, 1]) this.#add({ ...base, kind: 'woven', title: `${base.title}, song ${'AB'[k]}`, format: 'One of two songs woven into a double-speed CD track, 44,100 Hz stereo', offset: k, confidence: weave.manual || weave.sure ? 'likely' : 'guess', duration: secs / 2, weave: { ...weave, song: k },
      note: `Played as an ordinary CD, this track is two songs at half speed${weave.pairing === 'ears' ? ', one in each ear' : ' on top of each other'}. They are pulled apart here and back at normal speed. Left and right may be the wrong way round: nothing on the disc says which is which.`,
      extras: () => (k ? [] : [{ name: 'track as it is on the disc.wav', data: wav(this.#cd(t, 1e9)) }]) });
  }
  #cd(t, secs) { const b = readSectors(t, t.pregap, Math.min(t.sectors - t.pregap, Math.ceil(secs * 75))); return { rate: 44100, channels: 2, pcm: new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + (b.length & ~3))) }; }
  /** The user knows better: treat a CD track as two woven songs, or as plain audio again. */
  setWoven(id, on) {
    const i = this.item(id), t = i.direct; if (!t) throw new Error('Only CD audio tracks can be pulled apart.'); const at = this.items.findIndex((x) => x.direct === t), old = this.items.filter((x) => x.direct === t);
    this.items = this.items.filter((x) => x.direct !== t); for (const [k, v] of this.seen) if (old.includes(v)) this.seen.delete(k);
    const n = this.items.length, d = on ? { pairing: 'ears', phase: 0, ...detect((f, c) => readSectors(t, t.pregap + f, c), t.sectors - t.pregap), manual: true } : null; this.#cdTrack(t, d); this.items.splice(at, 0, ...this.items.splice(n)); return this.report();
  }
  #bootInfo(b) { const i = b.indexOf('ATARI APPROVED DATA HEADER ATRI', 0, 'latin1'); if (i >= 0 && i + 40 < b.length) this.boot = { load: b.readUInt32BE(i + 32), size: b.readUInt32BE(i + 36) }; }
  async #scan(src, progress) {
    const found = []; src.deep = true; src.v08 = src.kind === 'unpacked' ? !!src.parent?.v08 : src.kind === 'ram' ? !!this.v08 : hasSeq8(src.buf); if (src.v08) this.v08 = true; for (const [what, go] of [['song stream', () => scanStream(src, found, this.streams ??= new Map())], ['film', () => scanFilm(src, found, this.notes)], ['Doom', () => scanDoom(src, found, this.notes)], ['LSP', () => scanLsp(src, found)], ['sound file', () => scanMisc(src, found, this.notes)], ['SNG', () => scanSng(src, found)], ['Arch Rivals', () => scanArt(src, found)], ['Wolfenstein songs', () => scanWolf(src, found)], ['NBA Jam songs', () => scanJam(src, found)], ['phrase songs', () => scanBrutal(src, found)], ['packed modules', () => scanZero5(src, found)], ['track lists', () => scanProtector(src, found)], ['bare XM modules', () => scanPackedXm(src, found)], ['built-in sequencer', () => scanValdisere(src, found)], ['16-channel modules', () => scanBurnout(src, found)], ['later synth', () => scanSynth2(src, found)], ['v0.8', () => scanSeq8(src, found)], ['MMU2', () => scanMmu(src, found)], ['tracker', () => scanModules(src, found)], ['FULSYN', () => scanFulsyn(src, found)], ['sampled scores', () => scanFeverPitch(src, found)]]) {
      try { await go(); } catch (e) { if (process.env.DEBUG) console.error(e); this.notes.push(`${src.name}: the ${what} search tripped over something and stopped early (${e.message}). The other searches went on.`); } await new Promise((r) => setImmediate(r));
    }
    const films = found.filter((f) => f.kind === 'film' && f.span), inFilm = (f) => f.kind !== 'film' && films.some(({ span: [x, y] }) => f.offset >= x && f.offset < y);   // compressed pictures can look like anything
    for (const f of found) { if (inFilm(f) || (src.kind === 'ram' && this.disc && f.kind === 'film')) continue;   /* a disc's film in memory is only the piece being played */
      if (src.kind === 'ram' && f.kind === 'fulsyn') { const whole = this.items.find((i) => i.kind === 'fulsyn' && i.original && i.size > f.size * 0.9 && !i.original().equals(f.original()) && partOf(f, i)); if (whole) { if (f.span && f.size > whole.size * 0.9) { whole.spans ??= whole.span ? [whole.span] : []; whole.spans.push(f.span); } continue; } } if (src.kind === 'ram' && f.kind === 'midi' && f.playable === false && this.items.some((i) => i.kind === 'midi' && i.playable && i.original && i.original().subarray(0, 64).equals(f.original().subarray(0, 64)))) continue; if (src.kind === 'ram' && f.kind === 'module' && f.title && this.items.some((i) => i.kind === 'module' && i.playable && i.source.kind !== 'ram' && i.title === f.title && Math.abs(i.duration - f.duration) < 0.5)) continue; if (src.damaged) f.note = `${f.note || ''} The packed block it comes from doesn't match its own checksum, so a few bytes may differ from what the composer made.`.trim(); this.#add(f); }
    if (src.kind === 'ram' && src.dsp) { bindLive(this.items, src); bindSeq8(this.items, src); } return found;
  }
  #sound(src, from) {                                 // unlabelled sound: always a guess, and always says so
    const skip = this.items.slice(from).filter((i) => i.source === src && i.size).map((i) => [i.offset, i.offset + i.size]).concat(src.taken || []);
    for (const r of findSound(src.buf, { skip })) {
      if (!r.pieces && r.end - r.start < 4 << 20) {         // levels on a disc often carry the same sound effects over and over
        const mid = (r.start + r.end) >> 1, probe = src.buf.subarray(mid - 2048, mid + 2048), same = this.items.find((i) => i.kind === 'pcm' && i.source !== src && i.size < 4 << 20 && i.source.buf.subarray(i.offset, i.offset + i.size).includes(probe));
        if (same) { same.copies = (same.copies || 0) + 1; same.plain ??= same.note; same.note = `${same.plain} The same data sits in ${same.copies} other place${same.copies > 1 ? 's' : ''} on the disc, so it is more likely sound effects than music.`; continue; }
      }
      if (looksLikePicture(src.buf, r)) { this.notes.push(`${src.name}: a stretch of ${Math.round((r.end - r.start) / 1024)} KB at ${hex(r.start)} is as smooth as sound but repeats like the rows of a picture, so it was left out.`); continue; }
      const parts = r.pieces || [[r.start, r.end]], n = parts.reduce((s, [a, z]) => s + z - a, 0), cd = r.fmt === 's16be' && r.ch === 2; const rate = cd ? 44100 : 22050;
      this.#add({ kind: 'pcm', format: `Unlabelled sound, looks like ${FORMATS[r.fmt].text} ${r.ch === 2 ? 'stereo' : 'mono'}${r.pieces ? `, in ${r.pieces.length} interleaved pieces` : ''}`, title: '', source: src, offset: r.start, size: r.end - r.start, confidence: 'guess', ext: '.raw', duration: n / FORMATS[r.fmt].bytes / r.ch / rate, tune: { fmt: r.fmt, ch: r.ch, rate },
        note: `Nothing on the disc says this is sound: it was picked out because it behaves like sound. The speed is a guess too${r.pieces ? ', and the joins between pieces may click' : ''}. Listen first, and change the speed if it sounds wrong.`,
        original: () => Buffer.concat(parts.map(([a, z]) => src.buf.subarray(a, z))) });
    }
  }
  async #unpack(src, progress) {
    if (src.depth > 1) return; const mine = unpackKnown(src.buf);
    for (const u of mine) await this.#scan({ name: `${src.name}, ${u.file ? `file ${u.file}` : `unpacked block at ${hex(u.offset)}`}`, buf: u.data, base: 0, kind: 'unpacked', file: u.file, seats: u.seats, depth: (src.depth || 0) + 1, extra: src.kind === 'rom' ? [{ start: src.base, buf: src.buf }] : [], parent: src, at: u.offset, session: src.session, track: src.track }, progress);
    if (mine.length) this.notes.push(`${src.name}: unpacked ${mine.length} ${mine[0].name} block(s), a packer made for this game, and searched inside them.`);
    if (!this.native || src.depth > 1) return; const dir = fs.mkdtempSync(path.join(this.tmp, 'u')), jobs = [];
    if (src.buf.length <= 24e6) jobs.push([0, src.buf]);
    else { const at = new Set(); for (const m of ['RNC\x01', 'RNC\x02', 'ICE!', 'Ice!', 'PP20', 'ATM5', 'Atm5', 'LSD!']) for (let i = src.buf.indexOf(m, 0, 'latin1'); i >= 0 && at.size < 400; i = src.buf.indexOf(m, i + 1, 'latin1')) at.add(i); for (const i of at) jobs.push([i, src.buf.subarray(i, Math.min(src.buf.length, i + 2e6)), true]); }
    let n = 0, names = new Set(); const blocks = [], first = this.items.length;
    for (const [base, data, one] of jobs) {
      const f = path.join(dir, 'in.bin'); fs.writeFileSync(f, one ? data.subarray(0, data.length) : data); let list = []; try { list = JSON.parse(await this.native.run(['unpack', f, dir])); } catch { continue; }
      if (one) list = list.filter((x) => x.offset === 0);
      for (const u of list) { n++; names.add(u.name); const p = path.join(dir, u.file), d = fs.readFileSync(p); fs.rmSync(p); if (d.length < 1 << 20) { d.at = base + u.offset; d.label = one ? '' : fileName(src, u.offset); blocks.push(d); } const s = { name: `${src.name}, unpacked block at ${hex(base + u.offset)}`, buf: d, base: 0, kind: 'unpacked', depth: (src.depth || 0) + 1, extra: src.kind === 'rom' ? [{ start: src.base, buf: src.buf }] : [], parent: src, at: base + u.offset, damaged: u.checksum === false, session: src.session, track: src.track }; await this.#scan(s, progress); }
    }
    for (const i of this.items.slice(first)) if (i.kind === 'module' && !i.playable && i.ext === '.mod') {
      const mod = fromBlocks(i.original(), blocks), info = mod && await probe(mod); if (!info) continue;
      Object.assign(i, { playable: true, format: 'ProTracker module, 4 channels', duration: info.duration, note: 'The game keeps each sample as a packed file of its own. They were matched to the song by length.', converted: () => ({ ext: '.mod', data: mod }), render: (o) => renderModule(mod, o) });
    }
    if (src.kind === 'rom') bindBullfrog(this.items, src.buf, blocks);
    for (const i of this.items) if (i.attach && i.need) { const b = blocks.filter((d) => d.length >= i.need && d.length <= i.need + 16).sort((a, c) => a.length - c.length)[0]; if (b) i.attach(b); }
    fs.rmSync(dir, { recursive: true, force: true }); if (n) this.notes.push(`${src.name}: unpacked ${n} packed block(s) (${[...names].join(', ')}) and searched inside them.`);
  }
  #add(it) {
    let key; if (it.original && it.kind !== 'pcm') { const o = it.original(); key = `${it.kind}:${hashOf(o.subarray(0, 4 << 20))}`; } else key = `${it.kind}:${it.source.name}:${it.offset}`;
    // A score counts its own repeats down while it plays, so the same one can look different each time memory is read.
    if (it.kind === 'fulsyn' && it.source.kind === 'ram') { const k2 = `fulsyn-ram:${it.offset}:${it.notes}`; if (!this.seen.has(key) && this.seen.has(k2)) key = k2; else if (!this.seen.has(k2)) this.seen.set(k2, it); }
    const old = this.seen.get(key); if (old) { if (it.span) { old.spans ??= old.span ? [old.span] : []; old.spans.push(it.span); } if (it.playable !== false && (old.playable === false || (it.patches && old.patches && it.patches.bad.length < old.patches.bad.length))) Object.assign(old, it, { id: old.id, source: it.source }); else (old.copies ??= []).push(`${it.source.name} ${hex(it.offset)}`); return old; }
    this.seen.set(key, it); it.playable = it.playable !== false; const pt = it.source.parts?.findLast((p) => p.start <= it.offset && it.offset < p.end); if (pt) it.part = pt.code; it.session ??= it.source.session; it.track ??= it.source.track; it.id = this.nextId = (this.nextId || 0) + 1; this.items.push(it); return it;
  }
  #number() {
    const base = { module: 'Module', fulsyn: 'Score', doom: 'Song', lsp: 'LSP song', film: 'Video', pcm: 'Sound', midi: 'MIDI', sound: 'Sound file', chip: 'Chip tune', recording: 'Recording' }, n = {};
    for (const i of this.items) if (!i.title || i.auto) { i.auto = true; n[i.kind] = (n[i.kind] || 0) + 1; i.title = `${base[i.kind] || 'Item'} ${String(n[i.kind]).padStart(2, '0')}${i.part && /^[A-Z][A-Z0-9_ ]{3}$/.test(i.part) && !'ATRIATRI'.includes(i.part) ? ` (${i.part.trim()})` : ''}`; }
  }
  item(id) { const i = this.items.find((x) => x.id === id); if (!i) throw new Error('That item is no longer in the list.'); return i; }

  /** Decode an item to sound. opts: {maxSeconds, fmt, ch, rate} */
  async listen(id, opts = {}) {
    const i = this.item(id); if (!i.playable) throw new Error('This item can be saved but not played.');
    if (i.weave) { const t = i.direct, b = readSectors(t, t.pregap, Math.min(t.sectors - t.pregap, Math.ceil((opts.maxSeconds ?? 1e9) * 150))); return { rate: 44100, channels: 2, pcm: untangle(b, i.weave.song, i.weave) }; }
    if (i.direct) return this.#cd(i.direct, opts.maxSeconds ?? 1e9);
    if (i.tune) { Object.assign(i.tune, ...['fmt', 'ch', 'rate'].filter((k) => opts[k]).map((k) => ({ [k]: opts[k] }))); return decode(i.original(), i.tune.fmt, i.tune.ch, i.tune.rate, opts.maxSeconds); }
    if (i.wavFile) { const b = fs.readFileSync(i.wavFile.path), s = 44 + i.wavFile.from, d = b.subarray(s, 44 + i.wavFile.to); return { rate: 48000, channels: 2, pcm: new Int16Array(d.buffer.slice(d.byteOffset, d.byteOffset + (d.length & ~3))) }; }
    return i.render(opts);
  }
  /** A film's pictures, their times and its sound, ready for the window to show or to turn into a video file. */
  film(id) { const i = this.item(id); if (!i.video) throw new Error('There is no video in this item.'); return i.video.get(); }
  /** The window makes the MP4 and hands it back here; it waits in the temporary folder until the next save. */
  keepVideo(id, data) { const i = this.item(id); if (i.mp4) fs.rmSync(i.mp4, { force: true }); i.mp4 = path.join(this.tmp, `video${id}.mp4`); fs.writeFileSync(i.mp4, data); return true; }
  /** Save items. what: {original, listen}. Returns the files written and anything that went wrong. */
  async save(ids, outDir, { original = true, listen = true, extras = true } = {}, progress = () => {}) {
    const dir = path.join(outDir, safeName(this.name)); fs.mkdirSync(dir, { recursive: true }); const files = [], problems = [], taken = new Set(), wrote = [];
    const put = (n, data) => { const p = path.join(dir, n); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); files.push(p); return n; };
    let k = 0;
    for (const id of ids) {
      const i = this.item(id); progress({ text: `Saving ${i.title}`, done: k / ids.length }); k++; const pos = String(this.items.indexOf(i) + 1).padStart(2, '0'); let stem = safeName(`${pos} ${i.title}`); while (taken.has(stem.toLowerCase())) stem += '_'; taken.add(stem.toLowerCase()); const mine = [];
      try {
        if (original && i.original && (!i.originalOptional || original === 'all')) mine.push(put(stem + i.ext, i.original()));
        if (i.converted && (original || !i.playable)) { const c = i.converted(); mine.push(put(`${stem}${c.ext === i.ext ? ' (fixed)' : ''}${c.ext}`, c.data)); }
        if (extras && i.extras) for (const x of i.extras()) { const n = x.shared ? x.name : `${stem} parts/${x.name}`; if (!taken.has(n)) { taken.add(n); put(n, x.data); if (!x.shared) mine.push(n); } }
        if (i.mp4) { const from = i.mp4; i.mp4 = null; const p = path.join(dir, `${stem}.mp4`); fs.copyFileSync(from, p); fs.rmSync(from, { force: true }); files.push(p); mine.push(`${stem}.mp4`); }
        if (listen && i.playable && !i.silent) { const a = await this.listen(id); if (isSilent(a.pcm)) problems.push(`${i.title}: came out silent, so no WAV was written.`); else mine.push(put(`${stem}.wav`, wav(a))); if (a.missing?.length) problems.push(`${i.title}: parts were left out (${a.missing.join(', ')}).`); }
        if (!mine.length) problems.push(`${i.title}: nothing was saved with these settings.`);
      } catch (err) { problems.push(`${i.title}: ${err.message}`); }
      wrote.push([i, mine]); await new Promise((r) => setImmediate(r));
    }
    put('What was found.txt', this.text(wrote, problems)); return { dir, files, problems };
  }
  /** A file the emulator can start: the image itself, or a tidied copy of an odd dump. */
  runnable() {
    if (this.disc) { if (!['CUE/BIN', 'CDI', 'CHD'].includes(this.disc.kind)) throw new Error('The emulator can only start CUE/BIN, CDI and CHD discs.'); return this.disc.file; }
    if (this.cart && (/\.zip$/i.test(this.file) || this.cart.notes.length || this.cart.layout.startsWith('cartridge without'))) { const p = path.join(this.tmp, 'cart.j64'); fs.writeFileSync(p, this.cart.base === 0x802000 ? Buffer.concat([Buffer.alloc(0x2000), this.cart.buf]) : this.cart.buf); return p; }
    if (!this.file) throw new Error('Open a game first.'); return this.file;
  }
  biosDir(file) { const d = path.join(this.tmp, 'bios'); fs.mkdirSync(d, { recursive: true }); fs.copyFileSync(file, path.join(d, 'jagboot.rom')); return d; }
  /** Start the game in the emulator, record it, and search its memory for music it unpacks. */
  async runGame({ seconds: secs = 90, press = true, boot = 'auto', bios, signal } = {}, progress = () => {}) {
    if (!this.native) throw new Error('The emulator helper is missing from this copy of the program.');
    const img = this.runnable(); if (bios) bios = path.join(this.biosDir(bios), 'jagboot.rom');
    const modes = boot !== 'auto' ? [boot] : this.disc ? ['hle'] : ['hle', 'open', ...(bios ? ['custom'] : [])]; let res = null; const tried = [];
    for (const m of modes) {
      const dir = fs.mkdtempSync(path.join(this.tmp, 'run')), w = path.join(dir, 'run.wav'), stat = []; const first = modes.length > 1 && m !== modes.at(-1); const args = ['run', img, '--frames', String(Math.round(secs * 60)), '--wav', w, '--dump', dir, '--dump-every', String(Math.max(300, Math.round(secs * 60 / 12))), '--savedir', dir, '--boot', m]; if (press) args.push('--press-from', '600'); if (bios) args.push('--sysdir', path.dirname(bios));
      const ac = new AbortController(); signal?.addEventListener('abort', () => ac.abort(), { once: true }); let dead = false;
      try { await this.native.run(args, { signal: ac.signal, onLine: (l) => { try { const s = JSON.parse(l); if (s.error) throw new Error(s.error); stat.push(s); progress({ text: 'Running the game', done: s.t / secs, peak: s.peak }); if (first && s.t === 25 && !stat.some((x) => x.peak > 300)) { dead = true; ac.abort(); } } catch { /* log line */ } } }); }
      catch (e) { if (signal?.aborted) throw e; if (!dead) tried.push(`${m}: ${e.message}`); }
      const loud = stat.filter((s) => s.peak > 300).length; if (!res || loud > res.loud) res = { m, dir, w, stat, loud }; if (loud > 3) break;
    }
    progress({ text: 'Searching the memory of the running game' }); const before = this.items.length; let last = '';
    for (const f of fs.readdirSync(res.dir).filter((x) => x.startsWith('ram_')).sort()) {
      const ram = fs.readFileSync(path.join(res.dir, f)), h = hashOf(ram); if (h === last) continue; last = h; const dsp = fs.readFileSync(path.join(res.dir, f.replace('ram_', 'dsp_'))), clock = liveClock(readJson(path.join(res.dir, f.replace('ram_', 'regs_').replace('.bin', '.json')))), at = Math.round(+/\d+/.exec(f)[0] / 60);
      await this.#scan({ name: `memory after ${at} s`, buf: ram, base: 0, kind: 'ram', dsp, clock, seats: this.#seats(), extra: this.cart ? [{ start: this.cart.base, buf: this.cart.buf }] : [] }, progress);
      if (clock) for (const i of this.items) i.retime?.(clock);
    }
    const fromMem = this.items.length - before; if (fromMem) this.notes = this.notes.filter((n) => n !== this.nothing); for (const r of fs.existsSync(res.w) ? splitRecording(res.w) : []) this.#add({ kind: 'recording', format: 'Recording of the running game', title: '', source: { name: 'emulator', kind: 'run' }, offset: r.from, size: r.to - r.from, confidence: 'certain', duration: (r.to - r.from) / 192000, ext: null, wavFile: { path: res.w, ...r }, note: `Recorded ${fmtTime(r.from / 192000)} into the run. It is what the game played at that moment, so sound effects are mixed in and it may start or stop mid-song.` });
    const rec = this.items.length - before - fromMem; this.ran = { boot: res.m, seconds: res.stat.length, heard: res.loud };
    this.notes.push(`Ran the game for ${res.stat.length} seconds: ${res.loud ? `it made sound for about ${res.loud} of them` : 'it stayed silent'}. ${fromMem} new item(s) from its memory, ${rec} recording(s).${tried.length ? ` Start-up trouble: ${tried.join('; ')}` : ''}${!res.loud && !this.disc && !bios ? " Some games only start properly with the console's own BIOS; if you have a dump of yours, choose it in Settings." : ''}`);
    this.#number(); return this.report();
  }
  /** Memory grabbed while someone plays the game in the player window. */
  #seats() { return this.cart && FLIPPED.has(this.cartHash ??= hashOf(this.cart.buf)) ? [[1, 2], [0, 3]] : null; }
  async scanMemory(ram, dsp, at, clock) { const n = this.items.length; await this.#scan({ name: `memory at ${fmtTime(at)}`, buf: ram, base: 0, kind: 'ram', dsp, clock, seats: this.#seats(), extra: this.cart ? [{ start: this.cart.base, buf: this.cart.buf }] : [] }, () => {}); this.#number(); return { added: this.items.length - n, report: this.report() }; }
  addRecording(file, title) { const r = { from: 0, to: fs.statSync(file).size - 44 }; this.#add({ kind: 'recording', format: 'Your recording', title: title || '', source: { name: `player ${file}`, kind: 'run' }, offset: 0, size: r.to, confidence: 'certain', duration: r.to / 192000, ext: null, wavFile: { path: file, ...r }, note: 'Recorded by you in the player, sound effects included.' }); this.#number(); return this.report(); }

  report() {
    return { file: this.file, name: this.name, kind: this.kind, warnings: this.warnings, notes: this.notes.filter((n) => n !== this.nothing || !this.items.some((i) => i.kind !== 'recording')), drivers: this.drivers, disc: this.disc && { kind: this.disc.kind, sessions: this.disc.sessions, tracks: this.disc.tracks.map((t) => ({ num: t.num, session: t.session, role: t.role, seconds: t.sectors / 75, parts: t.parts?.length || 0 })) }, canRun: !!this.native,
      items: this.items.map((i) => ({ id: i.id, kind: i.kind, title: i.title, format: i.format, confidence: i.confidence, duration: i.duration ?? null, note: i.note || '', playable: i.playable, where: i.kind === 'recording' ? 'emulator' : `${i.source.name}${i.direct ? '' : ` at ${hex(i.offset)}`}`, session: i.session ?? null, track: i.track ?? null, part: i.part ?? null, ext: i.ext, size: i.size, tune: i.tune ?? null, copies: i.copies?.length || 0, video: i.video ? { w: i.video.w, h: i.video.h, seconds: i.video.seconds, frames: i.video.count, stretch: i.stretch ?? 1 } : null, woven: i.direct ? !!i.weave : null })) };
  }
  text(wrote, problems) {
    const r = this.report(), l = [`${r.name}`, `${r.kind}`, `Made by Jag Media Box ${VERSION}`, '']; const files = new Map(wrote?.map(([i, f]) => [i.id, f]));
    if (r.disc) { l.push('Tracks'); for (const t of r.disc.tracks) l.push(`  ${String(t.num).padStart(2, '0')}  session ${t.session}  ${{ data: 'game data', music: 'CD audio', silent: 'silence', empty: 'nothing' }[t.role]}  ${fmtTime(t.seconds)}${t.parts ? `  ${t.parts} files inside` : ''}`); l.push(''); }
    for (const w of r.warnings) l.push(`WARNING: ${w}`); if (r.warnings.length) l.push(''); l.push('Music'); if (!r.items.length) l.push('  Nothing recognised.');
    for (const i of r.items) { l.push(`  ${i.title}: ${i.format}${i.duration ? `, ${fmtTime(i.duration)}` : ''}`, `      Found in ${i.where}. How sure: ${{ certain: 'certain', likely: 'likely', guess: 'a guess' }[i.confidence]}.${i.copies ? ` ${i.copies} more identical cop${i.copies > 1 ? 'ies' : 'y'}.` : ''}`); if (i.note) l.push(`      ${i.note}`); if (files.get(i.id)?.length) l.push(`      Saved: ${files.get(i.id).filter((f) => !f.includes(' parts/')).join(', ')}`); }
    if (r.drivers.length) { l.push('', 'Sound code'); for (const d of r.drivers) l.push(`  ${d.name}: ${d.where.join(', ')}`); } if (r.notes.length) { l.push('', 'Notes'); for (const n of r.notes) l.push(`  ${n}`); } if (problems?.length) { l.push('', 'Problems while saving'); for (const p of problems) l.push(`  ${p}`); }
    return l.join('\r\n') + '\r\n';
  }
}
export const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
/** Cut a long recording at silences; keep stretches of 6 seconds or more. */
export function splitRecording(file, { minSeconds = 6, gap = 1.5 } = {}) {
  const b = fs.readFileSync(file), win = 9600, out = []; let s = -1, quiet = 0, last = 0;
  for (let o = 44; o + win <= b.length; o += win) { let pk = 0; for (let i = 0; i < win; i += 8) { const v = Math.abs(b.readInt16LE(o + i)); if (v > pk) pk = v; } if (pk > 160) { if (s < 0) s = o; last = o + win; quiet = 0; } else if (s >= 0 && (quiet += 0.05) > gap) { out.push([s, last]); s = -1; } }
  if (s >= 0) out.push([s, last]); return out.filter(([a, z]) => z - a >= minSeconds * 192000).map(([a, z]) => ({ from: a - 44, to: z - 44 }));
}
