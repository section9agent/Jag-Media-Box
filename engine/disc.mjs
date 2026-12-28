// Disc images: CUE/BIN, CDI (DiscJuggler), CHD, CCD (CloneCD), MDS (Alcohol), NRG (Nero).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { detect } from './weave.mjs';
import { classify } from './pcm.mjs';
import { roughness } from './util.mjs';
const SEC = 2352, GAP = 11400;
const ext = (p) => path.extname(p).toLowerCase();
export const DISC_EXT = ['.cue', '.cdi', '.chd', '.ccd', '.mds', '.nrg', '.iso', '.bin', '.img', '.mdf'];

function sibling(file, name) {                        // find a file named in a sheet, whatever the letter case or path style
  const dir = path.dirname(file), want = path.basename(name.replace(/\\/g, '/')); if (fs.existsSync(path.join(dir, want))) return path.join(dir, want);
  const hit = fs.readdirSync(dir).find((f) => f.toLowerCase() === want.toLowerCase()); return hit ? path.join(dir, hit) : null;
}
const msf = (s) => { const [m, a, f] = s.split(':').map(Number); return (m * 60 + a) * 75 + f; };

function readCue(file) {
  const txt = fs.readFileSync(file, 'utf8').replace(/^\ufeff/, ''), tracks = [], warnings = []; let cur = null, bin = null, session = 1, tagged = false, title = '', disc = '';
  for (const raw of txt.split(/\r?\n/)) {
    const l = raw.trim(); let m;
    if ((m = /^REM\s+SESSION\s+(\d+)/i.exec(l))) { session = +m[1]; tagged = true; cur = null; }
    else if ((m = /^FILE\s+(?:"([^"]+)"|(\S+))\s+(\w+)/i.exec(l))) { const n = m[1] || m[2]; bin = sibling(file, n); if (!bin) throw new Error(`The cue sheet asks for "${path.basename(n)}", but that file isn't next to it.`); if (/^wave$/i.test(m[3])) bin = { wav: bin }; else bin = { path: bin }; cur = null; }
    else if ((m = /^TRACK\s+(\d+)\s+(\S+)/i.exec(l))) { if (!bin) throw new Error('This cue sheet lists a track before any file.'); const s = /\/(\d+)$/.exec(m[2]); cur = { num: +m[1], session, mode: /^AUDIO$/i.test(m[2]) ? 'audio' : 'data', sector: s ? +s[1] : SEC, bin, idx: {} }; tracks.push(cur); }
    else if (cur && (m = /^INDEX\s+(\d+)\s+(\d+:\d+:\d+)/i.exec(l))) cur.idx[+m[1]] = msf(m[2]);
    else if ((m = /^TITLE\s+"?([^"]*)"?/i.exec(l))) { if (cur) cur.title = m[1]; else disc = m[1]; }
  }
  if (!tracks.length) throw new Error('This cue sheet lists no tracks.');
  tracks.forEach((t, i) => {
    const size = fs.statSync(t.bin.path || t.bin.wav).size, head = t.bin.wav ? 44 : 0, first = t.idx[0] ?? t.idx[1] ?? 0, one = t.idx[1] ?? first, n = tracks[i + 1];
    const stop = n && n.bin === t.bin ? (n.idx[0] ?? n.idx[1]) : Math.floor((size - head) / t.sector);
    Object.assign(t, { file: t.bin.path || t.bin.wav, offset: head + first * t.sector, sectors: Math.max(0, stop - first), pregap: one - first }); delete t.bin; delete t.idx;
  });
  return { kind: 'CUE/BIN', title: disc, tracks, tagged, warnings };
}
function readCdi(file) {
  const fd = fs.openSync(file, 'r'), size = fs.fstatSync(fd).size, t8 = Buffer.alloc(8); fs.readSync(fd, t8, 0, 8, size - 8);
  const ver = t8.readUInt32LE(0), ho = t8.readUInt32LE(4), start = ver === 0x80000006 ? size - ho : ho; if (![0x80000004, 0x80000005, 0x80000006].includes(ver) || start < 0 || start >= size) { fs.closeSync(fd); throw new Error("This doesn't look like a DiscJuggler image."); }
  const h = Buffer.alloc(size - start); fs.readSync(fd, h, 0, h.length, start); fs.closeSync(fd);
  let p = 0, off = 0; const tracks = [], u16 = () => { p += 2; return h.readUInt16LE(p - 2); }, u32 = (a) => h.readUInt32LE(a);
  const ns = u16();
  for (let s = 0; s < ns; s++) {
    const nt = u16();
    for (let i = 0; i < nt; i++) {
      if (u32(p)) p += 8; p += 4;
      if (h[p + 2] !== 1 || h.readUInt32LE(p + 6) !== 0xffffffff) throw new Error('The track list in this CDI image is damaged or of an unknown version.');
      p += 24; p += 1 + h[p]; p += 19; p += u32(p) === 0x80000000 ? 14 : 6;
      const pre = u32(p), len = u32(p + 4), mode = u32(p + 14), lba = u32(p + 0x1e), tot = u32(p + 0x22) || pre + len, sc = [2048, 2336, 2352, 2368, 2448][u32(p + 0x36)] || SEC; p += 0x57;
      if (ver !== 0x80000004) { p += 5; const m = u32(p); p += 4; if (m === 0xffffffff) p += 78; }
      tracks.push({ num: tracks.length + 1, session: s + 1, mode: mode ? 'data' : 'audio', sector: sc, file, offset: off, sectors: tot, pregap: pre, lba }); off += tot * sc;
    }
    p += ver === 0x80000004 ? 12 : 13;
  }
  return { kind: 'CDI', tracks, tagged: true, warnings: [] };
}
function readCcd(file) {
  const secs = {}; let k = null; for (const l of fs.readFileSync(file, 'latin1').split(/\r?\n/)) { const m = /^\[(.+)\]/.exec(l); if (m) secs[(k = m[1])] = {}; else if (k && l.includes('=')) { const [a, b] = l.split('='); secs[k][a.trim().toLowerCase()] = b.trim(); } }
  const img = sibling(file, path.basename(file, path.extname(file)) + '.img'); if (!img) throw new Error('The .img file that belongs to this .ccd is missing.');
  const e = Object.entries(secs).filter(([n]) => /^Entry/i.test(n)).map(([, v]) => ({ s: +v.session, pt: Number(v.point), lba: +v.plba, ctl: Number(v.control) })), tr = e.filter((x) => x.pt >= 1 && x.pt <= 99).sort((a, b) => a.lba - b.lba), out = (s) => e.find((x) => x.s === s && x.pt === 0xa2)?.lba;
  let shift = 0; const total = Math.floor(fs.statSync(img).size / SEC), breaks = tr.map((t, i) => (i && t.s !== tr[i - 1].s ? t.lba - (out(tr[i - 1].s) ?? t.lba - GAP) : 0)), skipped = breaks.reduce((a, x) => a + x, 0), last = out(tr.at(-1).s);
  const lead = last && Math.abs(last - skipped - total) < 75 ? 0 : 150;   // the file's size tells whether the two seconds before session 2 are stored in it
  const tracks = tr.map((t, i) => { if (breaks[i]) shift += breaks[i] - lead; return { num: t.pt, session: t.s, mode: t.ctl & 4 ? 'data' : 'audio', sector: SEC, file: img, offset: (t.lba - shift) * SEC, pregap: 0, lba: t.lba, end: out(t.s) - shift }; });
  tracks.forEach((t, i) => { const n = tracks[i + 1]; t.sectors = Math.max(0, Math.min(total, n && n.session === t.session ? n.offset / SEC : t.end || total) - t.offset / SEC); });
  return { kind: 'CloneCD', tracks, tagged: true, warnings: [] };
}
function readMds(file) {
  const h = fs.readFileSync(file); if (h.toString('latin1', 0, 16) !== 'MEDIA DESCRIPTOR') throw new Error("This .mds file isn't an Alcohol 120% image description.");
  const mdf = sibling(file, path.basename(file, path.extname(file)) + '.mdf'); if (!mdf) throw new Error('The .mdf file that belongs to this .mds is missing.');
  const ns = h.readUInt16LE(0x14), so = h.readUInt32LE(0x50), tracks = [], size = fs.statSync(mdf).size;
  for (let s = 0; s < ns; s++) { const p = so + s * 24, nb = h[p + 10], to = h.readUInt32LE(p + 20); for (let i = 0; i < nb; i++) { const t = to + i * 80, pt = h[t + 4]; if (pt < 1 || pt > 99) continue; const x = h.readUInt32LE(t + 12); tracks.push({ num: pt, session: h.readUInt16LE(p + 8), mode: (h[t] & 7) === 1 ? 'audio' : 'data', sector: h.readUInt16LE(t + 16), file: mdf, offset: Number(h.readBigUInt64LE(t + 0x28)), sectors: x ? h.readUInt32LE(x + 4) : 0, pregap: 0, lba: h.readUInt32LE(t + 0x24) }); } }
  tracks.forEach((t, i) => { if (!t.sectors) t.sectors = Math.floor(((tracks[i + 1]?.offset ?? size) - t.offset) / t.sector); });
  return { kind: 'MDS/MDF', tracks, tagged: true, warnings: [] };
}
function readNrg(file) {
  const fd = fs.openSync(file, 'r'), size = fs.fstatSync(fd).size, f = Buffer.alloc(12); fs.readSync(fd, f, 0, 12, size - 12);
  const at = f.toString('latin1', 0, 4) === 'NER5' ? Number(f.readBigUInt64BE(4)) : f.toString('latin1', 4, 8) === 'NERO' ? f.readUInt32BE(8) : -1; if (at < 0 || at >= size) { fs.closeSync(fd); throw new Error("This doesn't look like a Nero image."); }
  const h = Buffer.alloc(size - at); fs.readSync(fd, h, 0, h.length, at); fs.closeSync(fd); const tracks = []; let p = 0, s = 0;
  while (p + 8 <= h.length) {
    const id = h.toString('latin1', p, p + 4), n = h.readUInt32BE(p + 4), q = p + 8; if (id === 'END!') break;
    if (id === 'DAOX' || id === 'DAOI') { s++; const w = id === 'DAOX' ? 8 : 4, z = 18 + w * 3, g = (o) => (w === 8 ? Number(h.readBigUInt64BE(o)) : h.readUInt32BE(o)); for (let t = q + 22; t + z <= q + n; t += z) { const sc = h.readUInt16BE(t + 12), a = g(t + 18), b = g(t + 18 + w), c = g(t + 18 + 2 * w), mode = h.readUInt16BE(t + 14) >> 8; tracks.push({ num: tracks.length + 1, session: s, mode: mode === 7 || mode === 16 ? 'audio' : 'data', sector: sc, file, offset: a, sectors: Math.floor((c - a) / sc), pregap: Math.floor((b - a) / sc) }); } }
    if (id === 'ETN2' || id === 'ETNF') { s++; const w = id === 'ETN2' ? 32 : 20; for (let t = q; t + w <= q + n; t += w) { const a = w === 32 ? Number(h.readBigUInt64BE(t)) : h.readUInt32BE(t), b = w === 32 ? Number(h.readBigUInt64BE(t + 8)) : h.readUInt32BE(t + 4), m = h.readUInt32BE(t + (w === 32 ? 16 : 8)); tracks.push({ num: tracks.length + 1, session: s, mode: m === 7 ? 'audio' : 'data', sector: m === 7 ? SEC : m === 3 ? 2336 : 2048, file, offset: a, sectors: Math.floor(b / (m === 7 ? SEC : m === 3 ? 2336 : 2048)), pregap: 0 }); } }
    p = q + n;
  }
  return { kind: 'Nero', tracks, tagged: true, warnings: [] };
}
async function readChd(file, native, tmp) {
  if (!native) throw new Error('CHD images need the native helper, which is missing from this copy of the program.');
  const bin = path.join(tmp, 'chd.bin'), r = JSON.parse(await native.run(['chd', file, bin])); if (r.error) throw new Error(`The CHD could not be read: ${r.error}`);
  let session = 1, tagged = false, off = 0; const tracks = [];
  for (const [tag, v] of r.meta) {
    if (tag === 'CHSE') { session = +(/SESSION:(\d+)/.exec(v)?.[1] ?? session); tagged = true; }
    if (tag !== 'CHT2' && tag !== 'CHTR') continue; const g = (k) => new RegExp(`${k}:(\\S+)`).exec(v)?.[1], fr = +g('FRAMES'), pg = /^V/.test(g('PGTYPE') || '') ? +g('PREGAP') : 0;
    tracks.push({ num: +g('TRACK'), session, mode: g('TYPE') === 'AUDIO' ? 'audio' : 'data', sector: SEC, file: bin, offset: off * SEC, sectors: fr, pregap: pg, be: g('TYPE') === 'AUDIO' }); off += Math.ceil(fr / 4) * 4;
  }
  return { kind: 'CHD', tracks, tagged, warnings: [] };
}

/** Bytes of a track in CUE/BIN order (little-endian audio). from/count in sectors, counted from the start of the track's data in the image. */
export function readSectors(t, from = 0, count = t.sectors - from) {
  count = Math.max(0, Math.min(count, t.sectors - from)); const fd = fs.openSync(t.file, 'r'), buf = Buffer.alloc(count * t.sector); let got = 0;
  try { while (got < buf.length) { const n = fs.readSync(fd, buf, got, Math.min(buf.length - got, 1 << 28), t.offset + from * t.sector + got); if (!n) break; got += n; } } finally { fs.closeSync(fd); }
  let out = buf.subarray(0, got);
  if (t.sector > SEC) { const n = Math.floor(got / t.sector), o = Buffer.alloc(n * SEC); for (let i = 0; i < n; i++) out.copy(o, i * SEC, i * t.sector, i * t.sector + SEC); out = o; }
  if (t.be) out.subarray(0, out.length & ~1).swap16();
  return out;
}
const HEAD = 'ATARI APPROVED DATA HEADER ATRI', TAIL = 'ATARI APPROVED DATA TAILER ATRI';
const swapped = (s) => { const b = Buffer.from(s.length & 1 ? s + ' ' : s, 'latin1'); b.swap16(); return b.subarray(0, s.length & ~1); };
/** How is this track's data stored? 'swap' (normal), 'plain', or 'shift' (off by one byte). */
function layout(b) {
  if (b.indexOf(swapped(HEAD)) >= 0) return { how: 'swap', head: true };
  if (b.indexOf(HEAD, 0, 'latin1') >= 0) return { how: 'plain', head: true };
  if (b.indexOf(swapped(HEAD.slice(1))) >= 0) return { how: 'swap', head: true, odd: true };
  return { how: 'swap', head: false };
}
/** Game-order bytes for a data track */
export function gameBytes(t) { let b = readSectors(t); if (t.layout?.odd) b = b.subarray(1); if ((t.layout?.how ?? 'swap') === 'swap') { b = b.subarray(0, b.length & ~1); b.swap16(); } return b; }
/** 64-byte partition markers: one four-character code repeated sixteen times. */
export function partitions(b) {
  const out = []; let end = b.indexOf(TAIL, 0, 'latin1'); if (end < 0) end = b.length;
  for (let o = 32; o + 8 <= end; o += 32) {
    if (b[o] !== b[o + 4] || b[o + 1] !== b[o + 5] || b[o + 2] !== b[o + 6] || b[o + 3] !== b[o + 7] || b[o] < 32 || b[o] > 126) continue;
    let s = o, e = o + 8; while (s > 0 && b[s - 1] === b[s + 3]) s--; while (e < b.length && b[e] === b[e - 4]) e++;
    const n = e - s; if (n >= 64 && n <= 71) { const k = e - 64, code = b.toString('latin1', k, k + 4); if (/^[\x20-\x7e]{4}$/.test(code) && !/^(.)\1\1\1$/.test(code) && code !== 'ATRI') out.push({ code, start: e }); } o = Math.max(o, e & ~31);
  }
  out.forEach((p, i) => { p.end = i + 1 < out.length ? out[i + 1].start - 64 : end; });
  return out;
}
const rough = (b, be) => { const v = [0, 1].map((c) => roughness((i) => (be ? b.readInt16BE(i * 4 + c * 2) : b.readInt16LE(i * 4 + c * 2)), 580) ?? 0); return Math.max(...v); };
export function describeAudio(t) {                    // quick look at an audio-type track: silence, music, or data in disguise
  const n = t.sectors - t.pregap; let mus = 0, sil = 0, all = 0;
  for (let i = 0; i < 24; i++) { const b = readSectors(t, t.pregap + Math.floor((n - 1) * (i + 0.5) / 24), 1); if (b.length < SEC) continue; all++; if (b.subarray(0, SEC - 64).equals(b.subarray(64)) && b.some((x) => x)) continue; const c = classify(b, 0, SEC); if (c?.fmt === 'quiet') { sil++; continue; } const le = rough(b, false), be = rough(b, true); if (c?.fmt === 's16le' || (le < 1.05 && le < be * 0.85)) mus++; else if (c && c.fmt !== 's16be') mus += 0.25; }
  if (mus < all * 0.7 && sil < all && detect((f, c) => readSectors(t, t.pregap + f, c), n)) mus = all - sil;
  return { music: mus / (all || 1), silence: sil / (all || 1) };
}

export async function openDisc(file, { native, tmp = os.tmpdir() } = {}) {
  let e = ext(file); const warnings = [];
  if (['.bin', '.img', '.mdf'].includes(e)) {
    const base = path.basename(file, path.extname(file)).toLowerCase(), dir = fs.readdirSync(path.dirname(file));
    const sheet = dir.find((f) => ['.cue', '.ccd', '.mds'].includes(ext(f)) && (path.basename(f, path.extname(f)).toLowerCase() === base)) || dir.find((f) => ext(f) === '.cue' && fs.readFileSync(path.join(path.dirname(file), f), 'latin1').toLowerCase().includes(path.basename(file).toLowerCase()));
    if (sheet) { file = path.join(path.dirname(file), sheet); e = ext(file); }
    else { const size = fs.statSync(file).size; if (size % SEC) throw new Error("This image has no cue sheet beside it and isn't made of whole CD sectors, so there is no telling where its tracks are."); warnings.push('There is no cue sheet beside this image, so it is read as one long track.'); const d = { kind: 'bare BIN', tracks: [{ num: 1, session: 1, mode: 'audio', sector: SEC, file, offset: 0, sectors: size / SEC, pregap: 0 }], tagged: false, warnings }; return finish(d, file); }
  }
  if (e === '.iso') throw new Error("An ISO can't hold a Jaguar CD. The game data sits in a second session made of raw sectors, and an ISO keeps neither. Use CUE/BIN (Redump style) or CDI instead.");
  const d = e === '.cue' ? readCue(file) : e === '.cdi' ? readCdi(file) : e === '.ccd' ? readCcd(file) : e === '.mds' ? readMds(file) : e === '.nrg' ? readNrg(file) : e === '.chd' ? await readChd(file, native, tmp) : null;
  if (!d) throw new Error('This disc image type is not supported.'); d.warnings.push(...warnings); return finish(d, file);
}
function finish(d, file) {
  d.file = file; let heads = 0; d.sessions0 = d.tagged ? new Set(d.tracks.map((t) => t.session)).size : 1;
  for (const t of d.tracks) {
    if (!t.sectors) { t.role = 'empty'; continue; }
    const probe = readSectors(t, 0, Math.min(t.sectors, 400)); t.layout = layout(probe); const a = t.mode === 'audio' ? describeAudio(t) : { music: 0, silence: 0 }; t.look = a;
    if (t.layout.head) { heads++; t.role = 'data'; } else if (t.mode === 'data') { t.role = 'data'; t.layout.how = 'plain'; }
    else if (a.silence > 0.95) t.role = 'silent'; else if (t.session === 1 && d.sessions0 > 1) t.role = 'music';   // Atari's first session is always ordinary audio
     else if (a.music > 0.45 || a.music + a.silence > 0.7) t.role = 'music'; else t.role = 'data';
  }
  d.sessions = new Set(d.tracks.map((t) => t.session)).size; const data = d.tracks.some((t) => t.role === 'data');
  d.isJaguar = heads > 0;
  if (!d.tagged && d.sessions === 1 && d.tracks.length > 1 && data) d.warnings.push("This image doesn't say where the second session starts, but the game data is there, so nothing is lost. An emulator may refuse it.");
  else if (!data) d.warnings.push("No game data was found. A Jaguar CD keeps the game, and often much of its sound, in a second session, and this image doesn't have one. If the original disc has a second session, it was lost when the image was made: make a new one as CUE/BIN (Redump style) or CDI.");
  else if (!heads) d.warnings.push("None of the data tracks carries Atari's approved label. That is normal for some homebrew and developer discs, but it can also mean a damaged image.");
  return d;
}
