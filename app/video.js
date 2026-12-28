// Turns a film from a disc into an ordinary MP4: our own Cinepak decoder in front, the H.264 encoder that ships with the window behind.
import { Cinepak } from '../engine/render/cinepak.mjs';
const MOVIE = 90000, bytes = (...a) => { const p = a.map((x) => (typeof x === 'string' ? Uint8Array.from(x, (c) => c.charCodeAt(0)) : x)), o = new Uint8Array(p.reduce((s, x) => s + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
const n8 = (...v) => Uint8Array.from(v), n16 = (...v) => bytes(...v.map((x) => n8((x >> 8) & 255, x & 255))), n32 = (...v) => { const o = new Uint8Array(v.length * 4), d = new DataView(o.buffer); v.forEach((x, i) => d.setUint32(i * 4, x >>> 0)); return o; };
const box = (t, ...b) => { const d = bytes(...b); return bytes(n32(d.length + 8), t, d); }, full = (t, v, f, ...b) => box(t, n32((v << 24) | f), ...b);
const runs = (l) => { const o = []; for (const x of l) if (o.length && o.at(-1)[1] === x) o.at(-1)[0]++; else o.push([1, x]); return o; };
const UNIT = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];

/** tracks: [{ type, entry, scale, chunks: [{ data, time, dur, key }], w, h, skip }], times in the track's own scale and in decoding order. */
export function mp4(tracks) {
  const flat = []; tracks.forEach((t) => t.chunks.forEach((c) => flat.push([c.time / t.scale, t, c]))); flat.sort((a, b) => a[0] - b[0]);
  const head = box('ftyp', 'isom', n32(512), 'isomiso2avc1mp41'), size = flat.reduce((s, [, , c]) => s + c.data.length, 0);
  const moov = (base) => {
    let at = base; for (const [, , c] of flat) { c.at = at; at += c.data.length; } const longest = Math.max(...tracks.map((t) => t.length / t.scale));
    return box('moov', full('mvhd', 0, 0, n32(0, 0, MOVIE, Math.round(longest * MOVIE), 0x10000), n16(0x100, 0), n32(0, 0, ...UNIT, 0, 0, 0, 0, 0, 0, tracks.length + 1)), ...tracks.map((t, k) => {
      const video = t.type === 'vide', dts = t.chunks.map((c) => c.time).sort((a, b) => a - b), len = Math.round(t.length / t.scale * MOVIE), late = t.chunks.map((c, i) => c.time - dts[i]), keys = t.chunks.flatMap((c, i) => (c.key ? [i + 1] : []));
      const table = [full('stsd', 0, 0, n32(1), t.entry), full('stts', 0, 0, ((r) => n32(r.length, ...r.flat()))(runs(dts.map((d, i) => (dts[i + 1] ?? t.length) - d)))), ...(late.some(Boolean) ? [full('ctts', 1, 0, ((r) => n32(r.length, ...r.flat()))(runs(late)))] : []), ...(video ? [full('stss', 0, 0, n32(keys.length, ...keys))] : []), full('stsc', 0, 0, n32(1, 1, 1, 1)), full('stsz', 0, 0, n32(0, t.chunks.length, ...t.chunks.map((c) => c.data.length))), full('stco', 0, 0, n32(t.chunks.length, ...t.chunks.map((c) => c.at)))];
      return box('trak', full('tkhd', 0, 3, n32(0, 0, k + 1, 0, len, 0, 0), n16(0, video ? 0 : 1, video ? 0 : 0x100, 0), n32(...UNIT, (t.w || 0) << 16, (t.h || 0) << 16)), box('edts', full('elst', 0, 0, n32(1, len, t.skip || 0, 0x10000))),
        box('mdia', full('mdhd', 0, 0, n32(0, 0, t.scale, t.length + (t.skip || 0)), n16(0x55c4, 0)), full('hdlr', 0, 0, n32(0), t.type, n32(0, 0, 0), video ? 'Picture\0' : 'Sound\0'), box('minf', video ? full('vmhd', 0, 1, n16(0, 0, 0, 0)) : full('smhd', 0, 0, n32(0)), box('dinf', full('dref', 0, 0, n32(1), full('url ', 0, 1))), box('stbl', ...table))));
    }));
  };
  const m = moov(head.length + moov(0).length + 8); return bytes(head, m, n32(size + 8), 'mdat', ...flat.map(([, , c]) => c.data));
}
const failed = async (enc, job) => { try { await job(); if (enc.oops) throw enc.oops; } finally { if (enc.state !== 'closed') enc.close(); } };

/** v: what the engine's film() gives. Returns the finished file as bytes. */
export async function makeVideo(v, progress = () => {}) {
  const W = v.w * 2, H = v.h * 2, dec = new Cinepak(v.w, v.h), pic = { type: 'vide', scale: MOVIE, w: W, h: H, chunks: [], length: Math.round(v.seconds * MOVIE) }; let avcc; const us = (s) => Math.round(s * 1e6);
  const config = { codec: W * H > 921600 ? 'avc1.640032' : 'avc1.64001f', width: W, height: H, bitrate: Math.round(Math.max(4e6, W * H * 20)), framerate: Math.min(60, Math.round(v.frames.length / v.seconds) || 15), hardwareAcceleration: 'prefer-software', avc: { format: 'avc' } };
  const ve = new VideoEncoder({ output: (c, m) => { if (m?.decoderConfig?.description) { const d = m.decoderConfig.description; avcc = new Uint8Array(d.buffer ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d.slice(0)); } const data = new Uint8Array(c.byteLength); c.copyTo(data); pic.chunks.push({ data, time: Math.round(c.timestamp * MOVIE / 1e6), key: c.type === 'key' }); }, error: (e) => { ve.oops = e; } }); ve.configure(config);
  // Every pixel becomes a 2 x 2 block. MP4 stores color at half size, so this way each original pixel keeps a color of its own.
  const yuv = new Uint8Array(W * H * 3 / 2), U = W * H, V = U + U / 4, n = v.w * v.h, damaged = [];
  await failed(ve, async () => {
    for (let k = 0; k < v.frames.length; k++) {
      const [at, size, start, dur] = v.frames[k]; if (!dec.frame(v.data.subarray(at, at + size))) damaged.push(k); const p = dec.rgba;
      for (let i = 0, y = 0; y < v.h; y++) for (let x = 0; x < v.w; x++, i++) { const r = p[i * 4], g = p[i * 4 + 1], b = p[i * 4 + 2], l = 16.5 + 0.18259 * r + 0.61423 * g + 0.06201 * b, o = (y * W + x) * 2; yuv[o] = yuv[o + 1] = yuv[o + W] = yuv[o + W + 1] = l; yuv[U + i] = 128.5 - 0.10064 * r - 0.33857 * g + 0.43922 * b; yuv[V + i] = 128.5 + 0.43922 * r - 0.39894 * g - 0.04027 * b; }
      const f = new VideoFrame(yuv, { format: 'I420', codedWidth: W, codedHeight: H, timestamp: us(start), duration: us(dur), colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false } }); ve.encode(f, { keyFrame: k % 90 === 0 }); f.close();
      if (ve.oops) throw ve.oops; if (ve.encodeQueueSize > 8) await new Promise((r) => { ve.addEventListener('dequeue', r, { once: true }); }); if (k % 15 === 0) progress(k / v.frames.length * 0.9);
    }
    await ve.flush();
  });
  if (!pic.chunks.length || !avcc) throw new Error('The picture could not be turned into a video.');
  pic.entry = box('avc1', n8(0, 0, 0, 0, 0, 0), n16(1, 0, 0), n32(0, 0, 0), n16(W, H), n32(0x480000, 0x480000, 0), n16(1), new Uint8Array(32), n16(24, 0xffff), box('avcC', avcc), box('colr', 'nclx', n16(1, 1, 1), n8(0)));
  const tracks = [pic]; if (v.audio?.pcm.length) tracks.push(await sound(v.audio)); progress(1); return { data: mp4(tracks), damaged };
}
async function sound({ pcm, rate, channels }) {
  const RATE = 48000, frames = Math.floor(pcm.length / channels), cx = new OfflineAudioContext(2, Math.max(1, Math.ceil(frames / rate * RATE)), RATE), buf = cx.createBuffer(2, frames, rate);
  for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c), s = Math.min(c, channels - 1); for (let i = 0; i < frames; i++) d[i] = pcm[i * channels + s] / 32768; }
  const src = cx.createBufferSource(); src.buffer = buf; src.connect(cx.destination); src.start(); const out = await cx.startRendering(), len = out.length, plain = { sampleRate: RATE, numberOfChannels: 2, bitrate: 160000 };
  const codec = (await AudioEncoder.isConfigSupported({ codec: 'mp4a.40.2', ...plain }).catch(() => null))?.supported ? 'mp4a.40.2' : 'opus';   // AAC where the system has it, Opus elsewhere
  const t = { type: 'soun', scale: RATE, chunks: [], length: len, skip: 0 }; let desc; const ae = new AudioEncoder({ output: (c, m) => { const d = m?.decoderConfig?.description; if (d) desc = new Uint8Array(d.buffer ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d.slice(0)); const data = new Uint8Array(c.byteLength); c.copyTo(data); t.chunks.push({ data, time: 0, key: true }); }, error: (e) => { ae.oops = e; } }); ae.configure({ codec, ...plain });
  await failed(ae, async () => { const step = 4800; for (let i = 0; i < len; i += step) { const n = Math.min(step, len - i), d = new Float32Array(n * 2); for (let c = 0; c < 2; c++) d.set(out.getChannelData(c).subarray(i, i + n), c * n); const a = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(i / RATE * 1e6), data: d }); ae.encode(a); a.close(); } await ae.flush(); });
  const per = codec === 'opus' ? 960 : 1024; t.chunks.forEach((c, i) => { c.time = i * per; }); const head = [n8(0, 0, 0, 0, 0, 0), n16(1), n32(0, 0), n16(2, 16, 0, 0), n32(RATE * 65536)];
  if (codec === 'opus') { t.skip = desc?.length >= 12 ? desc[10] | (desc[11] << 8) : 312; t.entry = box('Opus', ...head, box('dOps', n8(0, 2), n16(t.skip), n32(RATE), n16(0), n8(0))); }
  else { if (!desc) throw new Error('The sound could not be written.'); const tag = (k, ...b) => { const d = bytes(...b); return bytes(n8(k, 0x80, 0x80, 0x80, d.length), d); }; t.entry = box('mp4a', ...head, full('esds', 0, 0, tag(3, n16(2), n8(0), tag(4, n8(0x40, 0x15, 0, 0, 0), n32(160000, 160000), tag(5, desc)), tag(6, n8(2))))); }
  return t;
}

/** Shows a film while its soundtrack plays. */
export class Screen {
  constructor(canvas, v) { this.v = v; this.c = canvas; canvas.width = v.w; canvas.height = v.h; this.dec = new Cinepak(v.w, v.h); this.k = -1; this.g = canvas.getContext('2d'); }
  show(t) {
    const { frames: f, data } = this.v; let a = 0, z = f.length - 1; while (a < z) { const m = (a + z + 1) >> 1; if (f[m][2] <= t) a = m; else z = m - 1; } if (a === this.k) return;
    let from = this.k + 1; if (a < this.k || a - this.k > 30) { let q = a; while (q > 0 && !Cinepak.whole(data.subarray(f[q][0], f[q][0] + f[q][1]))) q--; if (a < this.k || q > this.k) from = q; }
    for (let i = from; i <= a; i++) this.dec.frame(data.subarray(f[i][0], f[i][0] + f[i][1])); this.k = a; this.g.putImageData(new ImageData(this.dec.rgba, this.v.w, this.v.h), 0, 0);
  }
}
