// The engine's side of the wire: takes requests from the window, answers with results and progress.
import fs from 'node:fs';
import path from 'node:path';
import { Session } from '../engine/index.mjs';
import { wavHeader } from '../engine/util.mjs';
let port, s = new Session(), stop = null, live = null; const say = (ev, x = {}) => port.postMessage({ ev, ...x });
let last = 0; const progress = (p) => { const n = Date.now(); if (n - last > 60 || !p.done) { last = n; say('progress', p); } };

class Live {                                          // one running game: ask for a frame, get a picture and its sound
  constructor(img, args) {
    this.c = s.native.live([img, ...args]); this.buf = []; this.size = 0; this.want = null; this.rec = null; this.c.on('exit', () => { this.dead = true; this.want?.rej(new Error('The game stopped by itself.')); }); this.c.stdin.on('error', () => {});
    this.c.stdout.on('data', (d) => { this.buf.push(d); this.size += d.length; this.pump(); });
  }
  take(n) { if (this.size < n) return null; const all = this.buf.length > 1 ? Buffer.concat(this.buf) : this.buf[0], r = all.subarray(0, n), rest = all.subarray(n); this.buf = rest.length ? [rest] : []; this.size = rest.length; return r; }
  pump() {
    if (!this.want) return; if (!this.head) { const h = this.take(8); if (!h) return; this.head = { tag: h.toString('latin1', 0, 4), a: h.readUInt32LE(4) }; }
    const h = this.head; let r;
    if (h.tag === 'JGRM') { r = this.take(h.a); if (!r) return; }
    else { if (!h.b) { const x = this.take(8); if (!x) return; h.b = { h: x.readUInt32LE(0), n: x.readUInt32LE(4) }; } const v = h.a * h.b.h * 4, a = h.b.n * 4, d = this.take(v + a); if (!d) return; r = { w: h.a, h: h.b.h, video: d.subarray(0, v), audio: d.subarray(v) }; }
    this.head = null; const w = this.want; this.want = null; w.res(r);
  }
  ask(cmd, pad) { const r = (this.line ?? Promise.resolve()).catch(() => {}).then(() => this.ask1(cmd, pad)); this.line = r; return r; }
  ask1(cmd, pad = 0) { if (this.dead) return Promise.reject(new Error('The game stopped by itself.')); const q = Buffer.alloc(8); q.writeUInt32LE(pad >>> 0, 0); q[4] = cmd; return new Promise((res, rej) => { this.want = { res, rej }; this.c.stdin.write(q); this.pump(); }); }
  async frames(pad, n) { const out = []; let f; for (let i = 0; i < n; i++) { f = await this.ask(0, pad); this.t = (this.t || 0) + 1; out.push(Buffer.from(f.audio)); if (this.rec) { fs.writeSync(this.rec.fd, f.audio); this.rec.n += f.audio.length; } } return { w: f.w, h: f.h, video: new Uint8Array(f.video), audio: new Uint8Array(Buffer.concat(out)), t: this.t / 60, rec: this.rec ? this.rec.n / 192000 : null }; }
  record(on) {
    if (on && !this.rec) { const p = path.join(s.tmp, `take${Date.now()}.wav`); this.rec = { p, fd: fs.openSync(p, 'w'), n: 0 }; fs.writeSync(this.rec.fd, wavHeader(48000, 2, 16, 0)); return null; }
    if (!on && this.rec) { const r = this.rec; this.rec = null; fs.writeSync(r.fd, wavHeader(48000, 2, 16, r.n), 0, 44, 0); fs.closeSync(r.fd); return r.n > 48000 ? s.addRecording(r.p) : null; }
    return null;
  }
  quit() { this.rec && this.record(false); this.dead = true; this.c.kill(); }
}
const api = {
  async open({ file }) { live?.quit(); live = null; return s.open(file, progress); },
  report: () => s.report(),
  listen: async ({ id, opts }) => { const a = await s.listen(id, opts); const r = { rate: a.rate, channels: a.channels, pcm: a.pcm, item: s.report().items.find((i) => i.id === id) }; return r; },
  film: async ({ id }) => { const v = await s.film(id); return { ...v, data: new Uint8Array(v.data) }; },
  keepVideo: ({ id, data }) => s.keepVideo(id, data),
  woven: ({ id, on }) => s.setWoven(id, on),
  save: ({ ids, dir, what }) => s.save(ids, dir, what, progress),
  run: async (o) => { stop = new AbortController(); try { return await s.runGame({ ...o, signal: stop.signal }, progress); } finally { stop = null; } },
  stop: () => { stop?.abort(); },
  liveStart: ({ boot, bios }) => { live?.quit(); const img = s.runnable(), a = ['--boot', boot, '--savedir', s.tmp]; if (bios) a.push('--sysdir', s.biosDir(bios)); live = new Live(img, a); return true; },
  frame: ({ pad, n }) => { if (!live) throw new Error('No game is running.'); return live.frames(pad, n); },
  record: ({ on }) => live?.record(on), reset: () => live?.ask(3).then(() => true),
  grab: async () => { const m = await live.ask(1), r = s.report().items.length; const x = await s.scanMemory(Buffer.from(m.subarray(0, 0x200000)), Buffer.from(m.subarray(0x200000)), live.t / 60); return x; },
  liveStop: () => { const r = live?.rec ? live.record(false) : null; live?.quit(); live = null; return s.report(); },
};
process.parentPort.once('message', (e) => {
  port = e.ports[0]; port.on('message', async ({ data: { id, cmd, args } }) => { try { port.postMessage({ id, result: await api[cmd](args || {}) }); } catch (err) { port.postMessage({ id, error: err.message || String(err) }); } });
  port.start(); say('ready', { canRun: !!s.native });
});
process.on('exit', () => { live?.quit(); s.close(); });
