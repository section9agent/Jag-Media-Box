// Light Speed Player ("LSP1"): a module reduced to the exact register writes an Amiga sound chip would get.
const PAL = 3546895;
export function parse(b, o) {
  let p = o + 4; const u16 = () => { p += 2; return b.readUInt16BE(p - 2); }, u32 = () => { p += 4; return b.readUInt32BE(p - 4); };
  if (o + 40 > b.length || b.toString('latin1', o, o + 4) !== 'LSP1') return null;
  const id = u32(), ver = u16(), bpm = u16(), rewind = u16(), setBpm = u16(), ticks = u32(), n = u16();
  if (ver < 0x100 || ver > 0x200 || !n || n > 512 || !ticks || ticks > 5e6 || p + n * 12 + 16 > b.length) return null;
  const tab = p, ins = []; for (let i = 0; i < n; i++) ins.push({ a: u32(), len: u16() * 2, ra: u32(), rl: u16() * 2 });
  const nc = u16(); if (!nc || p + nc * 2 + 12 > b.length) return null;
  const codes = []; for (let i = 0; i < nc; i++) codes.push(u16());
  const ws = u32(), bl = u32(), wl = u32(); if (ws > 4e6 || p + ws > b.length) return null;
  return { id, ver, bpm, rewind, setBpm, ticks, ins, tab, codes, word: p, byte: p + ws, wordLoop: p + wl, byteLoop: p + ws + bl, seconds: ticks * 2.5 / bpm };
}
export function play(b, h, bank, { rate = 44100, maxSeconds = 900 } = {}) {
  const ch = Array.from({ length: 4 }, () => ({ per: 0, vol: 0, pos: 0, end: 0, na: 0, ne: 0, ra: 0, re: 0, on: false }));
  let w = h.word, y = h.byte, bpm = h.bpm, maxW = w, maxB = y; const out = []; let total = 0, err = 0;
  const tick = () => {
    for (let guard = 0; guard < 8; guard++) {
      let c = 0, v; while ((v = b[y++]) === 0) c += 256; c += v; maxB = Math.max(maxB, y);
      const code = h.codes[c] ?? 0;
      if (!code) return;
      if (code === h.rewind) { w = h.wordLoop; y = h.byteLoop; continue; }
      if (code === h.setBpm) { bpm = b[y++] || bpm; continue; }
      for (let i = 3; i >= 0; i--) if (code & (16 << i)) ch[i].vol = Math.min(64, b[y++]);
      for (let i = 3; i >= 0; i--) if (code & (1 << i)) { ch[i].per = b.readUInt16BE(w); w += 2; }
      let r = -12;
      for (let i = 3; i >= 0; i--) {
        const s = ch[i], set = code & (0x200 << i * 2), rst = code & (0x100 << i * 2);
        if (set) {
          r += b.readInt16BE(w); w += 2; const q = h.ins[r / 12]; if (!q) { err++; continue; }
          s.na = q.a; s.ne = q.a + q.len; s.ra = Math.max(q.ra, q.a); s.re = s.ra + q.rl; r += 6;
          if (rst) { s.pos = s.na; s.end = s.ne; s.on = true; }
        } else if (rst) { s.na = s.ra; s.ne = s.re; }
      }
      maxW = Math.max(maxW, w); maxB = Math.max(maxB, y); return;
    }
  };
  for (let t = 0; t < h.ticks && total < maxSeconds * rate; t++) {
    try { tick(); } catch { break; }
    const n = Math.round(rate * 2.5 / bpm), c = new Int16Array(n * 2);
    for (let k = 0; k < 4; k++) {
      const s = ch[k]; if (!s.on || s.per < 50) continue; const inc = PAL / s.per / rate, left = k === 0 || k === 3, gL = (left ? 0.7 : 0.35) * s.vol * 1.9, gR = (left ? 0.35 : 0.7) * s.vol * 1.9;
      for (let i = 0; i < n; i++) {
        if (s.pos >= s.end) { const over = s.pos - s.end; s.pos = s.na; s.end = s.ne; if (s.end - s.pos <= 0) { s.on = false; break; } s.pos += over % (s.end - s.pos); }
        const j = s.pos | 0, f = s.pos - j, a = j < bank.length ? bank.readInt8(j) : 0, z = j + 1 < s.end && j + 1 < bank.length ? bank.readInt8(j + 1) : a, x = a + (z - a) * f;
        c[i * 2] += x * gL; c[i * 2 + 1] += x * gR; s.pos += inc;
      }
    }
    out.push(c); total += n;
  }
  const pcm = new Int16Array(total * 2); let o = 0; for (const c of out) { pcm.set(c, o); o += c.length; }
  return { audio: { rate, channels: 2, pcm }, end: maxB, errors: err };
}
