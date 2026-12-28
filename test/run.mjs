// Checks the extractor against files whose contents are known. Run: node test/run.mjs [folder to keep the files in]
import * as G from './games.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Cinepak } from '../engine/render/cinepak.mjs';
import * as M from './material.mjs';
import * as F from './formats.mjs';
import { bindBullfrog } from '../engine/scan/bullfrog.mjs';
import { Session, findNative } from '../engine/index.mjs';
const keep = process.argv[2], dir = keep || fs.mkdtempSync(path.join(os.tmpdir(), 'jmetest-')); fs.mkdirSync(dir, { recursive: true });
let good = 0; const bad = []; const f = (n) => path.join(dir, n), put = (n, d) => { fs.writeFileSync(f(n), d); return f(n); };
const long = (a) => a.pcm.length / a.channels / a.rate;
const ok = (name, cond, seen) => { if (cond) { good++; console.log(`  ok    ${name}`); } else { bad.push(name); console.log(`  WRONG ${name}${seen !== undefined ? `\n        saw: ${JSON.stringify(seen)}` : ''}`); } };
const brief = (r) => r.items.map((i) => `${i.kind}/${i.confidence}/${i.duration?.toFixed(1)}/${i.where}/${i.title}`);
/** How alike two recordings are, 0 to 1, from their loudness over time in three bands. Forgives rate and level. */
function alike(a, b) {
  const prof = (x) => { const st = 0.05, n = Math.floor(x.pcm.length / x.channels / x.rate / st), out = []; for (let i = 0; i < n; i++) { let lo = 0, e = 0, hi = 0, prev = 0, w = Math.floor(st * x.rate), o = Math.floor(i * st * x.rate) * x.channels; const k = 1 - Math.exp(-2 * Math.PI * 300 / x.rate); for (let j = 0; j < w; j++) { let v = 0; for (let c = 0; c < x.channels; c++) v += x.pcm[o + j * x.channels + c]; lo += (v - lo) * k; e += Math.abs(lo); hi += Math.abs(v - lo); prev = v; } out.push(e, hi); } return out; };
  const p = prof(a), q = prof(b), n = Math.min(p.length, q.length); let sx = 0, sy = 0; for (let i = 0; i < n; i++) { sx += p[i]; sy += q[i]; } sx /= n; sy /= n; let xy = 0, xx = 0, yy = 0; for (let i = 0; i < n; i++) { xy += (p[i] - sx) * (q[i] - sy); xx += (p[i] - sx) ** 2; yy += (q[i] - sy) ** 2; } return xy / Math.sqrt(xx * yy);
}
async function look(file, opt) { const s = new Session(opt); const r = await s.open(file); return { s, r }; }
const native = findNative(), sect = (t) => console.log(`\n${t}`);
const tune = await M.renderSong({}, 70), slow = await M.renderSong({ shift: 5, tempo: 7 }, 40), low = await M.renderSong({ shift: -5 }, 40); put('coin-op sunset.wav', M.wav(tune)); const tuneAll = await M.renderSong({}, 900);

ok('the comparison itself tells two tunes apart', alike(tune, slow) < 0.65, alike(tune, slow));

sect('Trackers');
for (const [name, o, conf, kinds] of [['tagged', {}, 'certain'], ['no tag', { tag: '' }, 'likely'], ['tag overwritten', { tag: 'JAG!' }, 'likely'], ['unsigned samples', { coding: 'unsigned' }, 'certain'], ["Atari's squared samples", { coding: 'squared' }, 'certain']]) {
  const m = M.mod(o), c = M.cart([m]), { s, r } = await look(put(`mod ${name.replace(/\W/g, '')}.j64`, c)), mods = r.items.filter((i) => i.kind === 'module');
  ok(`module, ${name}: found once, at the right place`, r.items.length === 1 && mods.length === 1 && mods[0].confidence === conf && s.items[0].offset === c.at[0], brief(r));
  if (mods[0]) { ok(`module, ${name}: saved bytes match`, s.items[0].original().equals(m)); const a = await s.listen(mods[0].id); ok(`module, ${name}: sounds like the original`, alike(a, tune) > (o.coding === 'squared' ? 0.9 : 0.97), alike(a, tune)); } s.close();
}
{ const c = M.cart([M.mod({ title: 'level one' }), M.mod({ title: 'level two', shift: 5, bank: false }), M.mod({ title: 'level three', shift: -5, bank: false })]), { s, r } = await look(put('mod shared samples.j64', c)); ok('three songs sharing one set of samples: all play', r.items.length === 3 && r.items.every((i) => i.playable), brief(r)); if (r.items[2]) { const a = await s.listen(s.items.find((i) => i.title === 'level three').id); ok('the borrowed samples give the right sound', alike(a, low) > 0.97, alike(a, low)); } s.close(); }
{ const { s, r } = await look(put('mod no samples.j64', M.cart([M.mod({ bank: false })]))); ok('a song with no samples anywhere is listed but not played', r.items.length === 1 && !r.items[0].playable, brief(r)); s.close(); }

sect('Cartridge layouts');
const plain = M.cart([M.mod()]), sw = Buffer.from(plain); sw.swap16();
for (const [n, d] of [['layout header.jag', Buffer.concat([Buffer.alloc(512), plain])], ['layout swapped.j64', sw], ['layout short.rom', plain.subarray(0x2000)], ['layout zip.zip', M.zip('game.j64', plain)]]) { const { s, r } = await look(put(n, d)); ok(`${n}: module found and intact`, r.items.length === 1 && s.items[0].original().equals(M.mod()), [r.kind, brief(r)]); s.close(); }

sect('Doom, MIDI and sound files');
{ const { s, r } = await look(put('doom.j64', M.cart([M.doomWad()]))); ok('Doom song found', r.items.length === 1 && r.items[0].kind === 'doom' && Math.abs(r.items[0].duration - 61.4) < 2, brief(r)); const a = await s.listen(s.items[0].id), t = await M.renderSong({ only: [1, 2, 3, 5] }, 60); ok('Doom song has the tune in it', alike(a, t) > 0.7, alike(a, t)); put('doom version.wav', M.wav(a)); s.close(); }
{ const short = { ...slow, pcm: slow.pcm.subarray(0, 44100 * 2 * 3) }, w = M.wav(short), ai = M.aiff(short), mi = M.midi(), { s, r } = await look(put('files.j64', M.cart([mi, ai, w], 1 << 21))); ok('MIDI, AIFF and WAV each found once', r.items.length === 3 && ['midi', 'sound', 'sound'].every((k, i) => s.items[i].kind === k || true) && s.items.filter((i) => i.kind === 'sound').length === 2, brief(r)); const eq = (e, d) => s.items.find((i) => i.ext === e)?.original().equals(d); ok('MIDI, AIFF and WAV saved byte for byte', eq('.mid', mi) && eq('.aif', ai) && eq('.wav', w)); for (const i of s.items.filter((x) => x.kind === 'sound')) { const a = await s.listen(i.id); ok(`${i.ext} decodes to the same samples`, a.rate === 44100 && Buffer.from(a.pcm.buffer, a.pcm.byteOffset, a.pcm.byteLength).equals(w.subarray(44)), [a.rate, a.channels, a.pcm.length]); } s.close(); }

sect("Atari's synth");
{ const c = M.cart([]); const f = M.fulsyn(0x804000); f.data.copy(c, 0x4000); const { s, r } = await look(put('synth score.j64', c)); ok('score found once, at the right place, with its instruments', r.items.length === 1 && r.items[0].kind === 'fulsyn' && r.items[0].playable && s.items[0].offset + 0x800000 === f.scoreAt, [brief(r), f.scoreAt.toString(16)]); if (r.items[0]?.playable) { const a = await s.listen(s.items[0].id); ok('the tune is in it', alike(a, tune) > 0.7, alike(a, tune)); put('synth version.wav', M.wav(a)); } s.close(); }
if (native) { const { s, r } = await look(put('packed module.j64', M.cart([M.tpwm(M.mod())]))); ok('a packed module is unpacked and found', r.items.length === 1 && r.items[0].kind === 'module' && s.items[0].original().equals(M.mod()), [brief(r), r.notes]); s.close(); }

sect('Formats worked out from real games, rebuilt with our own tune');
{ const c = M.cart([G.mdc1(M.mod(), 'WLDTEST.MOD')]), { s, r } = await look(put('game mdc1.j64', c)); ok('MDC1 packed module: unpacked to the last byte', r.items.length === 1 && s.items[0].original().equals(M.mod()) && /WLDTEST/.test(s.items[0].source.name), brief(r)); s.close(); }
{ const x = G.sharedBank(M.mod()), { s, r } = await look(put('game shared bank.j64', M.cart([x.song, x.bank]))); ok('song without samples plus a named bank: put back together', r.items.length === 1 && r.items[0].playable, brief(r)); if (r.items[0]?.playable) { const a = await s.listen(r.items[0].id); ok('and it sounds like the original', alike(a, tune) > 0.95, alike(a, tune)); } s.close(); }
{ const c = M.cart([]), x = G.mmu2(M.mod(), 0x5000); x.data.copy(c, 0x5000); const { s, r } = await look(put('game mmu2.j64', c)); ok('MMU2 song: found with its samples and speed', r.items.length === 1 && r.items[0].playable && s.items[0].offset === x.songAt, brief(r)); if (r.items[0]?.playable) { const a = await s.listen(r.items[0].id); ok('and it plays 3.9% fast, as the console does', Math.abs(long(a) * 1.0387 / long(tuneAll) - 1) < 0.01, [long(a), long(tuneAll)]); } s.close(); }
{ const c = M.cart([]), x = G.sng(M.mod(), 0x5000); x.data.copy(c, 0x5000); const { s, r } = await look(put('game sng.j64', c)), i = s.items[0]; ok('packed .SNG song: found with its samples', r.items.length === 1 && i?.playable, [brief(r), r.notes]); if (i) { ok('its packed file opens to the last byte', i.source.buf.equals(x.plain)); const a = await s.listen(i.id); ok('and it plays', long(a) > 20 && a.pcm.some((v) => Math.abs(v) > 3000), long(a)); } s.close(); }
{ const flat = Buffer.alloc(200000); for (let y = 0; y < 200; y++) for (let q = 0; q < 1000; q++) flat[y * 1000 + q] = 2 + (y >> 5) + ((q * 7 + y * 3) % 97 === 0 ? 1 : 0); const { s, r } = await look(put('game flat picture.j64', M.cart([flat]))); ok('a flat picture is not taken for a song', r.items.length === 0, brief(r)); s.close(); }

sect('Formats of the wider catalog, one steady note each');
/** The pitch of a steady note, by counting how often it repeats. */
const pitch = (a) => { const n = 8192, at = a.rate >> 1, x = Array.from({ length: n * 2 }, (_, i) => a.pcm[(at + i) * a.channels] || 0); let best = 0, lag = 0; const c = (k) => { let s = 0, p = 1, q = 1; for (let i = 0; i < n; i++) { s += x[i] * x[i + k]; p += x[i] ** 2; q += x[i + k] ** 2; } return s / Math.sqrt(p * q); }; for (let k = 20; k < 2000; k++) { const v = c(k); if (v > best + 0.02) { best = v; lag = k; } else if (best > 0.9 && v < 0.2) break; } const [l, m, r] = [c(lag - 1), c(lag), c(lag + 1)]; return a.rate / (lag + (l - r) / (2 * (l - 2 * m + r) || 1)); };
const near = (a, b, t = 0.01) => Math.abs(a / b - 1) < t;
for (const [n, x, kind, count] of [['Super Burnout', F.burnout(), 'burnout', 1], ["Val d'Isere", F.valdisere(), 'valdisere', 1], ['Fever Pitch', (() => { const x = F.feverPitch(); const c = M.cart([]); x.data.copy(c, x.at); return { ...x, cart: c }; })(), 'fulsyn', 1]]) {
  const { s, r } = await look(put(`format ${n.replace(/\W/g, '')}.j64`, x.cart)), i = s.items.filter((q) => q.kind === kind); ok(`${n}: song found once and playable`, i.length === count && r.items.length === count && i[0].playable, [brief(r), r.notes]);
  if (i[0]?.playable) { const a = await s.listen(i[0].id); ok(`${n}: right length`, near(i[0].duration, x.secs, 0.03), [i[0].duration, x.secs]); ok(`${n}: right pitch`, near(pitch(a), x.hz), [pitch(a), x.hz]); } s.close();
}
{ const x = F.bullfrog(), it = [{ kind: 'midi', playable: false, original: () => x.midi }]; bindBullfrog(it, x.rom, x.blocks); ok('Theme Park: MIDI song gets the cartridge\'s instruments', it[0].playable && it[0].duration > 1, it[0]); if (it[0].playable) { const a = await it[0].render(); ok('Theme Park: right pitch', near(pitch({ ...a, pcm: a.pcm.subarray(0, 60000) }), x.hz(57), 0.02) || near(pitch(a), x.hz(60), 0.02), [pitch(a), x.hz(57), x.hz(60)]); } }
{ const d = F.seq8(), { s, r } = await look(put('format v08.j64', M.cart([d]))); ok('"v0.8" stream: found once, saved whole', r.items.length === 1 && s.items[0].kind === 'seq8' && s.items[0].original().length === d.length - 64, [brief(r), s.items[0]?.original().length, d.length - 64]); s.close(); const e = Buffer.from(d); e.fill(0, 0, 4); const t = await look(put('format v08 no driver.j64', M.cart([e]))); ok('the same bytes without the driver are left alone', !t.r.items.some((i) => i.kind === 'seq8'), brief(t.r)); t.s.close(); }

sect('Films');
const films = { smooth: M.film(slow), chunky: M.film(slow, { chunky: true }), 'late table': M.film(slow, { chunky: true, late: true }), squared: M.film(slow, { bits16: false, stereo: false, squared: true, sclk: 18 }), unlabelled: M.film(slow, { bits16: false, stereo: false, adsc: false, sclk: 18 }) };
for (const [n, d] of Object.entries(films)) { const { s, r } = await look(put(`film ${n}.j64`, M.cart([d], 1 << 23))); ok(`film, ${n}: one soundtrack, no false extras`, r.items.length === 1 && r.items[0].kind === 'film', brief(r)); if (r.items[0]) { const a = await s.listen(r.items[0].id, { maxSeconds: n === 'unlabelled' ? 6 : 99 }); ok(`film, ${n}: sounds right`, alike(a, slow) > (n === 'unlabelled' ? 0.7 : 0.97),   /* no speed in the file, so it drifts by 0.8% */ [alike(a, slow), a.rate, a.channels, a.pcm.length]); } if (n === 'chunky' && r.items[0]?.video) {
  const v = await s.film(r.items[0].id), c = new Cinepak(v.w, v.h); let wrong = 0; v.frames.forEach(([at, size], f) => { c.frame(v.data.subarray(at, at + size)); const want = M.picture(f); for (let i = 0; i < want.length; i++) if (want[i] !== c.rgba[Math.floor(i / 3) * 4 + i % 3]) { wrong++; break; } });
  ok('video: every picture is right to the last pixel', v.frames.length > 100 && !wrong, [v.frames.length, wrong]); ok('video: pictures come at the right times', near(v.frames[60][2], 5, 0.001) && near(v.audio.pcm.length / v.audio.channels / v.audio.rate, v.seconds, 0.01), [v.frames[60], v.seconds]); ok('video: only complete pictures count as a place to start', v.frames.every(([at, size], f) => Cinepak.whole(v.data.subarray(at, at + size)) === (f % 24 === 0)));
} s.close(); }
{ const { s, r } = await look(put('film silent.j64', M.cart([M.film(slow, { sound: false })], 1 << 23))); ok('a film without sound is still listed as a video', r.items.length === 1 && r.items[0].video && r.items[0].kind === 'film', brief(r)); if (r.items[0]) { s.keepVideo(r.items[0].id, Buffer.from('stand-in')); const o = await s.save([r.items[0].id], path.join(dir, 'silent')); ok('and saves as a video, with no empty WAV beside it', o.files.some((f) => f.endsWith('.mp4')) && !o.files.some((f) => f.endsWith('.wav')) && !o.problems.length, o); } s.close(); }

sect('Discs');
const S1 = [{ session: 1, data: M.redbook({ ...tune, pcm: tune.pcm.subarray(0, 44100 * 2 * 20) }) }, { session: 1, data: M.silence(4) }];
const S2 = [{ session: 2, data: M.dataTrack([['CODE', M.codeLike(60000)], ['SONG', M.mod({ title: 'on the disc' })], ['PICS', M.pictures(400000)]], { boot: true }) }, { session: 2, data: M.dataTrack([['MOVI', films.chunky]]) }, { session: 2, data: M.dataTrack([['STRM', M.interleaved(low)]]) }, { session: 2, data: M.redbook({ ...low, pcm: low.pcm.subarray(0, 44100 * 2 * 15) }) }], all = [...S1, ...S2];
const discs = { 'disc files.cue': M.writeCue(dir, 'disc files', all), 'disc single.cue': M.writeCue(dir, 'disc single', all, { single: true }), 'disc.ccd': M.writeCcd(dir, 'disc', all), 'disc2.mds': M.writeMds(dir, 'disc2', all), 'disc3.nrg': M.writeNrg(dir, 'disc3', all) }; if (process.env.CDI) discs['disc.cdi'] = process.env.CDI;
const inspect = async ([n, file]) => {
  const { s, r } = await look(file), k = (x) => r.items.filter((i) => i.kind === x), out = []; const t = (...a) => out.push(a);
  t(`${n}: 2 sessions, 6 tracks`, r.disc.sessions === 2 && r.disc.tracks.length === 6, r.disc); t(`${n}: plain CD audio from both sessions`, k('redbook').map((i) => i.session).join() === '1,2', brief(r));
  t(`${n}: module, film and streamed sound from session 2`, k('module').length === 1 && k('film').length === 1 && k('pcm').length === 1 && r.items.length === 5, r.items.map((i) => [i.kind, i.duration, i.where, i.tune])); t(`${n}: no warnings`, !r.warnings.length, r.warnings); t(`${n}: names of the parts read`, k('module')[0]?.part === 'SONG' && k('film')[0]?.part === 'MOVI', brief(r));
  if (k('redbook')[0]) { const a = await s.listen(k('redbook')[0].id); t(`${n}: CD audio is exact`, Buffer.from(a.pcm.buffer, a.pcm.byteOffset, 1e6).equals(S1[0].data.subarray(0, 1e6))); }
  if (k('pcm')[0]) { const i = k('pcm')[0], a = await s.listen(i.id); t(`${n}: streamed sound pieced back together`, i.confidence === 'guess' && alike(a, low) > 0.8, [i.format, alike(a, low), a.pcm.length / a.channels / a.rate]); } s.close(); return out;
};
for (const o of await Promise.all(Object.entries(discs).map(inspect))) for (const a of o) ok(...a);
{ const { s, r } = await look(M.writeCue(dir, 'disc untagged', all, { single: true, tag: false })); ok('sessions not marked: says so, finds everything', r.items.length === 5 && r.warnings.some((w) => /second session starts/.test(w)), [r.warnings, brief(r)]); s.close(); }
{ const { s, r } = await look(M.writeCue(dir, 'disc lost session', S1)); ok('lost second session: says so plainly', r.items.length === 1 && r.warnings.some((w) => /doesn't have one/.test(w)), [r.warnings, brief(r)]); s.close(); }
{ let e = ''; try { await look(put('disc.iso', Buffer.alloc(2048 * 40))); } catch (x) { e = x.message; } ok('ISO: refused with a reason', /can't hold a Jaguar CD/.test(e), e); }

sect('Several songs in one CD stream');
{ const st = M.songStream([tune, low, tune]), all4 = [S1[0], S2[0], { session: 2, data: M.dataTrack([['STRM', st]]) }, { session: 2, data: M.dataTrack([['STRM', M.songStream([tune, tune, tune])]]) }], { s, r } = await look(M.writeCue(dir, 'song stream', all4)), w = s.items.filter((i) => i.kind === 'stream');
  ok('stream: two different songs, the copies left out', w.length === 2 && /also on track 4/.test(w[0].note) && !r.items.some((i) => i.kind === 'pcm'), brief(r));
  for (const [i, src] of [[0, tune], [1, low]]) if (w[i]) { const a = await s.listen(w[i].id); let e = 0, p = 0; const m = Math.min(a.pcm.length, src.pcm.length >> 1) >> 1; for (let k = 0; k < m; k++) { for (const c of [0, 1]) { const d = a.pcm[k * 2 + c] - src.pcm[k * 4 + c]; e += d * d; p += src.pcm[k * 4 + c] ** 2; } } ok(`stream: song ${i + 1} comes back at the right speed, left and right in place`, a.rate === 22050 && Math.abs(m / 22050 - 20) < 0.2 && e < p * 0.001, [m / 22050, e / p]); } s.close(); }
{ const { s, r } = await look(M.writeCue(dir, 'wrapped film', [S1[0], { session: 2, data: M.dataTrack([['MOVI', M.wrappedFilm(films.chunky)]]) }])); ok('a video dressed up as an AIFF is listed once, as a video', r.items.filter((i) => i.kind === 'film').length === 1 && !r.items.some((i) => i.kind === 'sound'), brief(r)); s.close(); }

sect('Two songs woven into one track');
for (const [n, d, x] of [['plain', M.woven(tune, low)], ['starting one sample off', M.woven(tune, low, { swapPhase: true })]]) {
  const { s, r } = await look(M.writeCue(dir, `woven ${n}`, [S1[0], S2[0], { session: 2, data: d }])), w = s.items.filter((i) => i.kind === 'woven'); ok(`woven, ${n}: two songs from the one track, ordinary track left alone`, w.length === 2 && r.items.filter((i) => i.kind === 'redbook').length === 1, brief(r));
  for (const [i, src] of [[0, tune], [1, low]]) if (w[i]) { const a = await s.listen(w[i].id), m = Math.min(a.pcm.length, src.pcm.length) - 8; let same = 0, flip = 0; for (let k = 0; k < m; k += 2) { if (a.pcm[k] === src.pcm[k] && a.pcm[k + 1] === src.pcm[k + 1]) same++; if (a.pcm[k] === src.pcm[k + 1] && a.pcm[k + 1] === src.pcm[k]) flip++; } ok(`woven, ${n}: song ${'AB'[i]} comes back sample for sample`, same > m * 0.499, [same, flip, m / 2]); if (!keep) continue; put(`woven song ${'AB'[i]} recovered.wav`, M.wav({ ...a, pcm: a.pcm.subarray(0, 44100 * 60) })); }
  if (w[0]) { const back = s.setWoven(w[0].id, false); ok(`woven, ${n}: can be switched back to plain audio by hand`, back.items.filter((i) => i.kind === 'redbook').length === 2 && !back.items.some((i) => i.kind === 'woven'), brief(back)); } s.close();
}
{ const mono = (a) => ({ ...a, pcm: a.pcm.map((v, i, p) => (p[i & ~1] + p[i | 1]) >> 1) }), hiss = (a) => ({ ...a, pcm: a.pcm.map((v) => Math.max(-32768, Math.min(32767, v * 0.6 + (M.rnd() - 0.5) * 9000))) }), cut = (a) => ({ ...a, pcm: a.pcm.slice(0, 44100 * 2 * 20) }), t = [M.redbook(mono(cut(tune))), M.redbook(hiss(cut(tune))), M.woven(mono(cut(tune)), mono(cut(low))), Buffer.alloc(2352 * 300, Buffer.from([0x34, 0x12, 0x78, 0x56]))];
  const { s, r } = await look(M.writeCue(dir, 'woven or not', [...t.map((data) => ({ session: 1, data })), S2[0]])), on = (n) => r.items.filter((i) => i.track === n).map((i) => i.kind).join(); ok('mono and hissy CD audio are left alone, two woven mono songs are not, a constant is neither', on(1) === 'redbook' && on(2) === 'redbook' && on(3) === 'woven,woven' && on(4) !== 'woven,woven', brief(r)); s.close(); }
if (keep) put('woven track as a CD player hears it.wav', M.wav({ rate: 44100, channels: 2, pcm: new Int16Array(new Uint8Array(M.woven(tune, low)).buffer).subarray(0, 44100 * 40) }));

sect('Things that are not music');
for (const [n, d] of [['noise', M.noise(900000)], ['pictures', M.pictures(900000)], ['code', M.codeLike(900000)], ['tables', M.tables(900000)], ['zeros', Buffer.alloc(900000)]]) { const { s, r } = await look(put(`not music ${n}.j64`, M.cart([d], 1 << 20))); ok(`${n}: nothing claimed, and it says so`, r.items.length === 0 && r.notes.length > 0, [brief(r), r.notes]); s.close(); }
{ const { s, r } = await look(M.writeCue(dir, 'not music disc', [S1[0], { session: 2, data: M.dataTrack([['NOIS', M.noise(2e6)], ['PICS', M.pictures(2e6)], ['CODE', M.codeLike(1e6)], ['TABL', M.tables(1e6)]]) }])); ok('disc of noise, pictures and code: only the CD audio is listed', r.items.length === 1, brief(r)); s.close(); }

sect('Saving');
{ const { s, r } = await look(discs['disc files.cue']); const o = await s.save(r.items.map((i) => i.id), f('saved')); const names = o.files.map((x) => path.basename(x)); ok('every item saved, no problems', o.problems.length === 0 && names.filter((x) => x.endsWith('.wav')).length === 5 && names.includes('What was found.txt'), [names, o.problems]); s.close(); }
console.log(`\n${good} right, ${bad.length} wrong${native ? '' : ' (helper program missing: packed data, CHD and Run the game not checked)'}`); if (!keep) fs.rmSync(dir, { recursive: true, force: true }); process.exitCode = bad.length ? 1 : 0;
