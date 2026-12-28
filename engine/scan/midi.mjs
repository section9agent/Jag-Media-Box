// Reads a standard MIDI file into a plain list of events: [seconds, channel, command, a, b, ticks].
export function readMidi(b, at = 0) {
  if (b.toString('latin1', at, at + 4) !== 'MThd') return null; const tracks = b.readUInt16BE(at + 10), div = b.readUInt16BE(at + 12); if (!tracks || !div || div & 0x8000) return null;
  const all = []; let p = at + 8 + b.readUInt32BE(at + 4);
  for (let k = 0; k < tracks && p + 8 <= b.length; k++) {
    if (b.toString('latin1', p, p + 4) !== 'MTrk') break; let o = p + 8, t = 0, run = 0; const end = Math.min(b.length, o + b.readUInt32BE(p + 4)); p = end;
    const vlq = () => { let v = 0, c; do { c = b[o++]; v = (v << 7) | (c & 127); } while (c & 128 && o < end); return v; };
    while (o < end) {
      t += vlq(); let s = b[o]; if (s & 128) o++; else s = run; if (s === 255) { const ty = b[o++], n = vlq(); if (ty === 0x51 && n === 3) all.push([t, -1, 0x51, b.readUIntBE(o, 3), 0]); if (ty === 0x2f) { all.push([t, -1, 0x2f, 0, 0]); break; } o += n; continue; }
      if (s >= 0xf0) { o += vlq(); continue; } if (s < 128) return null; run = s; const c = s >> 4, x = b[o++], y = c === 12 || c === 13 ? 0 : b[o++]; all.push([t, s & 15, c, x, y]);
    }
  }
  all.forEach((e, i) => e.push(i)); all.sort((x, y) => x[0] - y[0] || x[5] - y[5]); let sec = 0, last = 0, us = 500000; const out = [];
  for (const e of all) { sec += (e[0] - last) * us / div / 1e6; last = e[0]; if (e[2] === 0x51) us = e[3]; else out.push([sec, e[1], e[2], e[3], e[4], e[0]]); }
  return { events: out, seconds: sec, end: p };
}
