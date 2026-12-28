// Formats that announce themselves: LSP, Doom WADs, Cinepak films, MIDI, AIFF, WAV, Atari chip music.
import * as lsp from '../render/lsp.mjs';
import * as doom from '../render/doom.mjs';
import { decode, FORMATS } from '../pcm.mjs';
import { hex, sclkRate, wav, leaps, cleanText } from '../util.mjs';
const each = (b, sig, cb) => { for (let i = b.indexOf(sig, 0, 'latin1'); i >= 0; i = b.indexOf(sig, i + 1, 'latin1')) cb(i); };

export function scanLsp(src, found) {
  const b = src.buf;
  each(b, 'LSP1', (o) => {
    const h = lsp.parse(b, o); if (!h) return;
    const idb = Buffer.alloc(4); idb.writeUInt32BE(h.id); let bank = null;
    // In a memory dump the player has already rewritten the sample table: offsets became addresses, and some players count bytes, not words.
    const lows = h.ins.map((i) => i.a), low = Math.min(...lows);
    for (let i = b.indexOf(idb); i >= 0 && !bank; i = b.indexOf(idb, i + 1)) {
      if (i === o + 4) continue; const at = src.base + i, moved = low >= at && low - at < 4096 && at >= 0x1000; if (!moved && low > 4096) continue;
      const starts = [...new Set(lows)].sort((x, y) => x - y), fits = (k) => h.ins.filter((q) => { const n = starts.find((x) => x > q.a); return n !== undefined && q.a + q.len * k === n; }).length, k = moved && fits(0.5) > fits(1) ? 0.5 : 1;
      const ins = h.ins.map((q) => ({ a: q.a - (moved ? at : 0), len: q.len * k, ra: q.ra - (moved ? at : 0), rl: q.rl * k })), need = Math.max(...ins.map((q) => Math.max(q.a + q.len, q.ra + q.rl)));
      if (i + need > b.length + 64) continue; h.ins = ins; bank = b.subarray(i, Math.min(b.length, i + need)); h.moved = moved;
    }
    let end = b.length; if (bank) try { end = lsp.play(b, h, bank, { rate: 1000 }).end; } catch { bank = null; }
    found.push({ kind: 'lsp', format: 'Light Speed Player song, 4 channels', title: '', source: src, offset: o, size: bank ? end - o : 0, confidence: 'certain', duration: h.seconds, ext: '.lsmusic', playable: !!bank,
      note: bank ? 'A module stripped down for speed. It plays in full, but the original module cannot be rebuilt from it.' + (h.moved ? ' This copy came from memory after the game had adjusted its sample table, and the saved file has that undone.' : '') : 'The song is here but its sample bank was not found.',
      original: () => { const d = Buffer.from(b.subarray(o, bank ? end : Math.min(b.length, o + 65536))); if (h.moved) h.ins.forEach((q, n) => { const p = h.tab - o + n * 12; d.writeUInt32BE(q.a, p); d.writeUInt16BE(q.len / 2, p + 4); d.writeUInt32BE(q.ra, p + 6); d.writeUInt16BE(q.rl / 2, p + 10); }); return d; }, extras: () => (bank ? [{ name: 'samples.lsbank', data: bank }] : []), render: bank ? async (x) => lsp.play(b, h, bank, x).audio : undefined });
  });
}
export function scanDoom(src, found, notes) {
  const b = src.buf;
  each(b, 'IWAD', (o) => {
    const w = o + 12 < b.length && doom.readWad(b, o); if (!w) return;
    const ins = doom.instruments(b, w); if (!ins.size) { notes.push(`A Doom-style WAD archive sits at ${hex(o)}, but it has no music instruments.`); return; }
    for (const l of w.lumps) {
      if (!/^(M_|MUS|D_)/.test(l.name) || l.size < 32) continue; const s = doom.lumpData(b, l), c = doom.commands(s); if (!c || !c.some((e) => e.op === 1) || !c.some((e) => e.op === 3 && e.spc)) continue;
      const miss = new Set(c.filter((e) => e.op === 1 && !ins.has(e.ins)).map((e) => e.ins));
      found.push({ kind: 'doom', format: "Doom's own music format", title: l.name.replace(/^M_/, ''), source: src, offset: l.pos, size: l.size, confidence: 'certain', duration: doom.songSeconds(c), ext: '.lmp',
        note: miss.size ? `${miss.size} instrument(s) it asks for are not in the archive.` : '', original: () => s, render: async (x) => doom.render(c, ins, x), group: `wad${o}`,
        extras: () => [...ins].map(([k, i]) => ({ shared: true, name: `Doom instruments/${i.name}.wav`, data: wav(decode(i.data.subarray(0, i.samples), 'u8', 1, 11025)) })) });
    }
  });
}
export function parseFilm(b, o) {
  const u = (p) => b.readUInt32BE(p); if (o + 56 > b.length) return null; const hs = u(o + 4); if (hs < 36 || hs > 4e6 || o + hs > b.length) return null;
  let p = o + 16, fd = null, ad = null, tab = null;
  while (p + 16 <= o + hs) { const t = b.toString('latin1', p, p + 4), n = u(p + 4); if (n < 8) break; if (t === 'FDSC') fd = { codec: b.toString('latin1', p + 8, p + 12), h: u(p + 12), w: u(p + 16) }; else if (t === 'ADSC') ad = { flags: u(p + 8), sclk: u(p + 12), drift: u(p + 16) }; else if (t === 'STAB' || t === 'CTAB') { tab = { t, p, scale: u(p + 8), n: u(p + 12) }; break; } p += n; }
  if (!tab || tab.n > 200000 || !fd) return null;
  const blocks = [], pics = []; let vid = 0, end = o + hs, lost = 0, shifted = 0, time = 0;
  const stab = (q) => {
    if (q + 16 > b.length || b.toString('latin1', q, q + 4) !== 'STAB') return false; const n = u(q + 12), size = u(q + 4), scale = u(q + 8) || 1, data = q + size; if (n > 200000 || q + 16 + n * 16 > b.length) return false; let prev = data;
    for (let i = 0; i < n; i++) { const r = q + 16 + i * 16, z = u(r + 4), t = u(r + 8) & 0x7fffffff; let s = data + u(r);
      // Some films (Battlemorph) give the end of a sound block where its start should be.
      if (t === 0x7fffffff && z && s !== prev && s - z === prev) { s -= z; shifted++; } prev = s + z; if (s + z > b.length) { lost++; continue; } if (t === 0x7fffffff) blocks.push([s, z]); else { vid++; pics.push([s, z, t / scale, u(r + 12) / scale]); time = Math.max(time, (t + u(r + 12)) / scale); } end = Math.max(end, s + z); }
    return true;
  };
  if (tab.t === 'STAB') stab(tab.p);
  else for (let i = 0; i < tab.n; i++) {
    const r = tab.p + 16 + i * 16; if (r + 16 > b.length) break; let q = o + hs + u(r); const sync = b.subarray(r + 12, r + 16);
    if (q + 80 > b.length) { lost++; continue; }
    if (b.subarray(q, q + 4).equals(sync)) q += 64; if (stab(q)) continue;
    let f = -1; for (let d = -64; d <= 256; d += 2) if (q + d >= 0 && b.toString('latin1', q + d, q + d + 4) === 'STAB') { f = q + d; break; }  // tolerate a few stray bytes
    if (f < 0 || !stab(f)) lost++;
  }
  return { fd, ad, blocks, pics, shifted, frames: vid, end, lost, seconds: time, chunks: tab.t === 'CTAB' ? tab.n : 0 };
}
export function scanFilm(src, found, notes) {
  const b = src.buf;
  each(b, 'FILM', (o) => {
    const f = parseFilm(b, o); if (!f) return;
    if (!f.pics.length && !f.blocks.length) return; const pics = f.fd.codec === 'cvid' && f.pics.length && f.fd.w >= 8 && f.fd.h >= 8 && f.fd.w <= 1024 && f.fd.h <= 1024 && !(f.fd.w & 3) && !(f.fd.h & 3) ? f.pics : null;
    const film = (audio) => (pics ? { w: f.fd.w, h: f.fd.h, seconds: f.seconds, count: pics.length, get: async () => ({ w: f.fd.w, h: f.fd.h, seconds: f.seconds, frames: pics.map(([s, z, t, d]) => [s - o, z, t, d]), data: b.subarray(o, f.end), audio: audio ? await audio() : null }) } : null);
    if (!f.blocks.length) { if (!pics) { notes.push(`${src.name}: a silent video sits at ${hex(o)} (${f.fd.w} x ${f.fd.h}, ${f.frames} frames).`); return; }
      found.push({ kind: 'film', format: 'Cinepak video without sound', title: '', source: src, offset: o, size: f.end - o, confidence: 'certain', duration: f.seconds, ext: '.film', span: [o, f.end], silent: true, video: film(), note: `Video is ${f.fd.w} x ${f.fd.h}, ${f.frames} frames.`, original: () => b.subarray(o, f.end), originalOptional: true, render: async () => ({ rate: 8000, channels: 1, pcm: new Int16Array(Math.max(1, Math.round(f.seconds * 8000))) }) }); return; }
    const raw = Buffer.concat(f.blocks.map(([s, n]) => b.subarray(s, s + n))); let ch = 1, fmt, rate = 22050, note = '';
    if (f.ad && f.ad.sclk !== 0xffffffff && f.ad.sclk < 1000) {
      ch = f.ad.flags & 1 ? 2 : 1; const comp = (f.ad.flags >>> 2) & 63, j = sclkRate(f.ad.sclk); rate = j / (1 - f.ad.drift / 4294967296); if (!(rate > j * 0.5 && rate < j * 2)) rate = j;
      fmt = comp === 1 ? 'sq8' : f.ad.flags & 2 ? 's16be' : f.ad.flags >>> 31 ? 's8' : 'u8'; if (comp > 1) note = `It uses compression type ${comp}, which Atari never documented, so the sound is likely wrong. `;
    } else {
      const m = Math.min(20000, raw.length), at = Math.floor((raw.length - m) / 2), r = (k) => leaps((i) => FORMATS[k].get(raw, at + i), m) ?? 9; fmt = r('u8') < r('s8') ? 'u8' : 's8';
      note = "The film doesn't describe its sound, so Atari's documented default is assumed: 8-bit mono at 22,050 Hz. ";
    }
    if (f.shifted) note += "The film's own table points to the end of each sound block instead of its start, and that is corrected here. ";
    if (f.lost) note += `${f.lost} block(s) of the film could not be read, so there may be gaps. `;
    // Without a description the sound runs at whatever makes it end with the picture: Macs of the day recorded at 22,254.5 Hz and called it 22 kHz.
    const at = (r) => raw.length / FORMATS[fmt].bytes / ch / r, mac = 22254.545, inStep = !f.ad && f.seconds && Math.abs(at(mac) - f.seconds) < Math.abs(at(rate) - f.seconds) ? mac : rate;
    rate = Math.round(rate); const secs = raw.length / FORMATS[fmt].bytes / ch / rate;
    found.push({ kind: 'film', format: `Cinepak video with sound, ${FORMATS[fmt].text} ${ch === 2 ? 'stereo' : 'mono'} ${rate} Hz`, title: '', source: src, offset: o, size: f.end - o, confidence: 'certain', duration: secs, ext: '.film', span: [o, f.end],
      note: `${note}Video is ${f.fd.w} x ${f.fd.h}, ${f.frames} frames. The sound is the whole soundtrack, so speech and effects come with it.`.trim(), original: () => b.subarray(o, f.end), originalOptional: true, render: async (x = {}) => decode(raw, fmt, ch, rate, x.maxSeconds), video: film(async () => ({ ...decode(raw, fmt, ch, rate), rate: inStep })), stretch: rate / inStep });
  });
}
export function scanMisc(src, found, notes) {
  const b = src.buf;
  each(b, 'MThd', (o) => {
    if (o + 22 > b.length || b.readUInt32BE(o + 4) !== 6) return; const n = b.readUInt16BE(o + 10); let p = o + 14; if (!n || n > 256) return;
    for (let i = 0; i < n; i++) { if (p + 8 > b.length || b.toString('latin1', p, p + 4) !== 'MTrk') return; p += 8 + b.readUInt32BE(p + 4); } if (p > b.length) return;
    found.push({ kind: 'midi', format: 'Standard MIDI file', title: '', source: src, offset: o, size: p - o, confidence: 'certain', ext: '.mid', playable: false, note: 'Notes only: a MIDI file carries no sounds of its own. Any MIDI player opens it.', original: () => b.subarray(o, p) });
  });
  each(b, 'FORM', (o) => {
    if (o + 12 > b.length) return; const t = b.toString('latin1', o + 8, o + 12), n = b.readUInt32BE(o + 4) + 8; if (!['AIFF', 'AIFC', '8SVX'].includes(t) || o + n > b.length || n < 64) return;
    let p = o + 12, ch = 1, bits = 8, rate = 22050, d = null, codec = 'NONE';
    while (p + 8 <= o + n) { const k = b.toString('latin1', p, p + 4), z = b.readUInt32BE(p + 4), q = p + 8; if (k === 'COMM') { ch = b.readUInt16BE(q); bits = b.readUInt16BE(q + 6); const e = b.readUInt16BE(q + 8) & 0x7fff; rate = b.readUInt32BE(q + 10) * 2 ** (e - 16383 - 31); if (t === 'AIFC') codec = b.toString('latin1', q + 18, q + 22); } if (k === 'VHDR') rate = b.readUInt16BE(q + 12); if (k === 'SSND') d = b.subarray(q + 8, q + z); if (k === 'BODY') d = b.subarray(q, q + z); p = q + z + (z & 1); }
    if (!d || ch < 1 || ch > 2 || !(rate > 1000 && rate < 100000) || !['NONE', 'twos'].includes(codec) || (bits !== 8 && bits !== 16)) return; const fmt = bits === 16 ? 's16be' : 's8';
    if (found.some((f) => f.kind === 'film' && f.offset > o && f.offset < o + n)) return;   // disc tools wrap a whole video in a fake AIFF header so that a CD writer takes it for an audio track
    sound(o, n, t === '8SVX' ? '.8svx' : '.aif', `${t} sound file`, d, fmt, ch, Math.round(rate));
  });
  each(b, 'RIFF', (o) => {
    if (b.toString('latin1', o + 8, o + 16) !== 'WAVEfmt ') return; const n = b.readUInt32LE(o + 4) + 8, ch = b.readUInt16LE(o + 22), rate = b.readUInt32LE(o + 24), bits = b.readUInt16LE(o + 34); if (o + n > b.length || b.readUInt16LE(o + 20) !== 1 || ch > 2 || !ch || (bits !== 8 && bits !== 16)) return;
    const i = b.subarray(o, o + n).indexOf('data'); if (i < 0) return; sound(o, n, '.wav', 'WAV sound file', b.subarray(o + i + 8, Math.min(o + n, o + i + 8 + b.readUInt32LE(o + i + 4))), bits === 16 ? 's16le' : 'u8', ch, rate);
  });
  function sound(o, n, ext, format, d, fmt, ch, rate) {
    const secs = d.length / FORMATS[fmt].bytes / ch / rate; if (secs < 0.05) return;
    found.push({ kind: 'sound', format, title: '', source: src, offset: o, size: n, confidence: 'certain', duration: secs, ext, span: [o, o + n], note: secs < 8 ? 'Short, so more likely a sound effect than music.' : '', original: () => b.subarray(o, o + n), render: async (x = {}) => decode(d, fmt, ch, rate, x.maxSeconds) });
  }
  for (const [sig, at, name, ext] of [['SNDH', 12, 'Atari ST chip music (SNDH)', '.sndh'], ['YM5!LeOnArD!', 0, 'Atari ST chip music (YM5)', '.ym'], ['YM6!LeOnArD!', 0, 'Atari ST chip music (YM6)', '.ym'], ['SC68 Music-file', 0, 'Atari ST chip music (SC68)', '.sc68']])
    each(b, sig, (i) => { const o = i - at; if (o < 0) return; found.push({ kind: 'chip', format: name, title: '', source: src, offset: o, size: 0, confidence: 'likely', ext, playable: false, note: 'Recognised, but this program cannot play it. The saved copy is a generous slice, so it may carry extra bytes at the end.', original: () => b.subarray(o, Math.min(b.length, o + 262144)) }); });
}
