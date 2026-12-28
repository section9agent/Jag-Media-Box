import { Screen, makeVideo } from './video.js';
// The window. It knows nothing about music formats: it shows what the engine reports.
const $ = (id) => document.getElementById(id), el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter((k) => k != null)); return e; };
const mmss = (s) => (s == null ? '' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`), SURE = { certain: 'Certain', likely: 'Likely', guess: 'A guess' };
let port, seq = 0, rep = null, sel = null, picked = new Set(), cfg = {}, ready; const waits = new Map(), up = new Promise((r) => { ready = r; });
const ask = (cmd, args) => up.then(() => new Promise((res, rej) => { const id = ++seq; waits.set(id, { res, rej }); port.postMessage({ id, cmd, args }); }));
window.addEventListener('message', (e) => { if (e.data !== 'port' || !e.ports[0]) return; port = e.ports[0]; port.onmessage = ({ data: d }) => { if (d.id) { const w = waits.get(d.id); waits.delete(d.id); d.error ? w.rej(new Error(d.error)) : w.res(d.result); } else if (d.ev === 'progress') progress(d); else if (d.ev === 'ready') ready(); }; });
desk.onDied(() => { for (const w of waits.values()) w.rej(new Error('The search crashed on this file. The program is fine, so you can open another one.')); waits.clear(); });

// ---- busy screen
function progress(p) { $('busy-text').textContent = p.text; if (p.done != null) $('busy-bar').value = p.done; else $('busy-bar').removeAttribute('value'); $('busy-sub').textContent = p.peak == null ? '' : p.peak > 300 ? 'It is making noise. Good sign.' : 'Silent so far.'; }
async function busy(text, job, { stop = false } = {}) { const was = document.activeElement; $('busy-stop').hidden = !stop; progress({ text }); $('busy').hidden = false; try { return await job(); } finally { $('busy').hidden = true; was?.focus?.(); } }

// ---- opening
async function open(file) {
  if (!file) return; pause(); $('fail').textContent = '';
  try { film = null; filmJob++; rep = await busy('Opening', () => ask('open', { file })); } catch (e) { rep = null; $('empty').hidden = false; $('result').hidden = true; $('player').hidden = true; $('game').textContent = ''; $('run').disabled = $('play-game').disabled = true; $('fail').textContent = e.message; return; }
  sel = null; track = null; $('player').hidden = true; picked = new Set(rep.items.filter((i) => i.confidence !== 'guess').map((i) => i.id)); $('empty').hidden = true; $('result').hidden = false; show(); if (rep.items.length) select(rep.items[0].id);
}
$('open').onclick = $('open2').onclick = async () => open(await desk.pickFile()); desk.onOpen(open);
addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('over'); }); addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('over'); });
addEventListener('drop', (e) => { e.preventDefault(); document.body.classList.remove('over'); const f = e.dataTransfer.files[0]; if (f && !document.querySelector('dialog[open]') && $('busy').hidden) open(desk.pathOf(f)); });

// ---- the list
function show() {
  $('game').textContent = `${rep.name}, ${rep.kind}`; $('run').disabled = $('play-game').disabled = !rep.canRun;
  $('warn').replaceChildren(...rep.warnings.map((w) => el('p', { textContent: w }))); $('list').hidden = !rep.items.length; $('none').hidden = !!rep.items.length; $('bar').hidden = !rep.items.length;
  if (!rep.items.length) $('none').replaceChildren(el('h2', { textContent: 'No music recognised yet' }), ...rep.notes.map((n) => el('p', { textContent: n })), el('p', {}, el('button', { className: 'main', textContent: 'Run the game', onclick: () => $('run').click(), disabled: !rep.canRun })));
  $('list').replaceChildren(...rep.items.map(row)); count(); info();
}
function row(i) {
  const box = el('input', { type: 'checkbox', checked: picked.has(i.id), ariaLabel: `Save ${i.title}`, tabIndex: -1 }); box.onchange = () => { box.checked ? picked.add(i.id) : picked.delete(i.id); li.classList.toggle('off', !box.checked); count(); };
  const go = el('button', { className: 'go', textContent: '▶', ariaLabel: `Play ${i.title}`, disabled: !i.playable, tabIndex: -1, onclick: () => { select(i.id); play(i.id); } });
  const li = el('li', { id: `i${i.id}`, role: 'option' }, box, go, el('div', {}, el('b', { textContent: i.title }), el('small', { textContent: `${i.format}` })), el('span', { className: `sure ${i.confidence}`, textContent: SURE[i.confidence] }), el('span', { className: 't', textContent: mmss(i.duration) }));
  li.classList.toggle('off', !picked.has(i.id)); li.onclick = (e) => { if (e.target !== box) select(i.id); }; li.ondblclick = () => i.playable && play(i.id); return li;
}
function count() { const n = rep.items.filter((i) => picked.has(i.id)).length; $('count').textContent = `${n} of ${rep.items.length} chosen`; $('all').checked = n === rep.items.length; $('all').indeterminate = n > 0 && n < rep.items.length; $('save').disabled = !n; }
$('all').onchange = () => { picked = new Set($('all').checked ? rep.items.map((i) => i.id) : []); show(); mark(); };
function mark() { document.querySelectorAll('#list li').forEach((l) => { const on = l.id === `i${sel}`; l.classList.toggle('sel', on); l.setAttribute('aria-selected', on); if (on) l.scrollIntoView({ block: 'nearest' }); }); $('list').setAttribute('aria-activedescendant', `i${sel}`); }
function select(id) { sel = id; mark(); info(); }
$('list').onkeydown = (e) => { const k = rep.items.findIndex((i) => i.id === sel), to = { ArrowDown: k + 1, ArrowUp: k - 1, Home: 0, End: rep.items.length - 1 }[e.key]; if (to !== undefined) { e.preventDefault(); if (rep.items[to]) select(rep.items[to].id); } else if (e.key === 'Enter' && rep.items[k]?.playable) play(sel); else if (e.key === ' ') { e.preventDefault(); $(`i${sel}`)?.querySelector('input').click(); } };

// ---- details
const pairs = (o) => el('dl', {}, ...Object.entries(o).filter(([, v]) => v != null && v !== '').flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v })]));
const kb = (n) => (n > 1e6 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
function info() {
  const i = rep.items.find((x) => x.id === sel), out = [];
  if (i) {
    out.push(el('h3', { textContent: i.title }), pairs({ Format: i.format, 'How sure': SURE[i.confidence], Found: i.where, 'CD session': i.session, Size: i.kind === 'recording' || !i.size ? null : kb(i.size), 'Same file again': i.copies ? `${i.copies} more time${i.copies > 1 ? 's' : ''}` : null })); if (i.note) out.push(el('p', { textContent: i.note }));
    if (i.video) { out.splice(1, 0, screen); watch(i); }
    if (i.tune) out.push(tuner(i));
    if (i.woven != null) out.push(el('p', { textContent: i.woven ? 'Sounds wrong? Put it back the way it is on the disc.' : 'Does it sound like two songs crawling along, one in each ear? Some discs weave two songs into one track.' }), el('button', { textContent: i.woven ? 'Treat as ordinary CD audio' : 'Pull two songs apart', onclick: async () => { const was = i.track; pause(); rep = await ask('woven', { id: i.id, on: !i.woven }); const mine = rep.items.filter((x) => x.track === was); mine.forEach((x) => picked.add(x.id)); show(); select(mine[0].id); play(mine[0].id); } }));
  }
  if (rep.disc) out.push(el('h3', { textContent: 'On the disc' }), el('ul', {}, ...rep.disc.tracks.map((t) => el('li', { textContent: `Track ${t.num}, session ${t.session}: ${{ data: 'game data', music: 'CD audio', silent: 'silence', empty: 'nothing' }[t.role]}, ${mmss(t.seconds)}` }))));
  if (rep.drivers.length) out.push(el('h3', { textContent: 'Sound code in the game' }), el('ul', {}, ...rep.drivers.map((d) => el('li', { textContent: `${d.name}: ${d.where.join(', ')}` })))); if (rep.items.length && rep.notes.length) out.push(el('h3', { textContent: 'Notes' }), ...rep.notes.map((n) => el('p', { textContent: n })));
  $('info').replaceChildren(...out);
}
// ---- films: the picture follows the sound, wherever that is
const screen = el('canvas', { id: 'film', title: 'Click to play, double-click for full screen', width: 320, height: 240 }); let film = null, filmJob = 0;
async function watch(i) {
  if (film?.id === i.id) return; const me = ++filmJob; film = null; screen.width = i.video.w; screen.height = i.video.h;
  try { const v = await ask('film', { id: i.id }); if (me !== filmJob) return; film = { id: i.id, screen: new Screen(screen, v), stretch: i.video.stretch }; frame(); } catch { /* the sound still plays */ }
}
function frame() { if (film) film.screen.show(track?.id === film.id ? pos() * film.stretch : 0); }
screen.onclick = (e) => { if (e.detail < 2) play(sel); }; screen.ondblclick = () => { document.fullscreenElement ? document.exitFullscreen() : screen.requestFullscreen(); if (!playing) play(sel); };
function tuner(i) {
  const s = (v, o) => { const x = el('select', {}, ...o.map(([k, t]) => el('option', { value: k, textContent: t }))); if (!o.some(([k]) => String(k) === String(v))) x.append(el('option', { value: v, textContent: v })); x.value = v; x.onchange = go; return x; };
  const fmt = s(i.tune.fmt, [['s16be', '16-bit'], ['s16le', '16-bit, bytes swapped'], ['s8', '8-bit'], ['u8', '8-bit unsigned'], ['sq8', "8-bit, Atari's squared"]]), ch = s(i.tune.ch, [[1, 'Mono'], [2, 'Stereo']]), rate = s(i.tune.rate, [8000, 11025, 15745, 16000, 20777, 22050, 24000, 32000, 44100, 48000, 88200].map((r) => [r, `${r.toLocaleString('en-US')} Hz`]));
  function go() { play(i.id, { fmt: fmt.value, ch: +ch.value, rate: +rate.value }); } return el('div', { className: 'tune' }, el('label', {}, 'Read it as', fmt), el('label', {}, 'Channels', ch), el('label', {}, 'Speed', rate));
}

// ---- playing
let ctx, gain, node = null, track = null, at = 0, began = 0, playing = false, job = 0; const cx = () => { if (!ctx) { ctx = new AudioContext({ sampleRate: 48000 }); gain = ctx.createGain(); gain.gain.value = $('gain').value ** 2; gain.connect(ctx.destination); } return ctx; };
$('gain').oninput = () => { if (gain) gain.gain.value = $('gain').value ** 2; }; const pos = () => (playing ? Math.min(track.buf.duration, at + ctx.currentTime - began) : at);
async function play(id, opts) {
  if (!opts && track?.id === id) return toggle(); pause(); const me = ++job; $('player').hidden = false; $('pt').textContent = rep.items.find((i) => i.id === id).title; $('ps').textContent = 'Getting it ready'; $('pp').disabled = true; track = null; draw();
  try {
    const a = await ask('listen', { id, opts }); if (me !== job) return; const k = rep.items.findIndex((i) => i.id === id); if (a.item && k >= 0) { rep.items[k] = a.item; $(`i${id}`)?.querySelector('.t') && ($(`i${id}`).querySelector('.t').textContent = mmss(a.item.duration)); }
    const n = Math.floor(a.pcm.length / a.channels); if (!n) throw new Error('There is no sound in it.'); const buf = cx().createBuffer(a.channels, n, a.rate); for (let c = 0; c < a.channels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < n; i++) d[i] = a.pcm[i * a.channels + c] / 32768; }
    const bars = 900, peaks = new Float32Array(bars); for (let b = 0; b < bars; b++) { const s = Math.floor(b * n / bars) * a.channels, e = Math.floor((b + 1) * n / bars) * a.channels, st = Math.max(1, Math.floor((e - s) / 400)); let m = 0; for (let i = s; i < e; i += st) m = Math.max(m, Math.abs(a.pcm[i])); peaks[b] = m / 32768; }
    track = { id, buf, peaks }; at = 0; $('ps').textContent = `${a.rate.toLocaleString('en-US')} Hz ${a.channels === 2 ? 'stereo' : 'mono'}`; $('pp').disabled = false; toggle();
  } catch (e) { if (me === job) $('ps').textContent = e.message; }
}
function toggle() { if (!track) return; if (playing) return pause(); if (at >= track.buf.duration - 0.05) at = 0; cx().resume(); node = ctx.createBufferSource(); node.buffer = track.buf; node.connect(gain); const mine = node; node.onended = () => { if (node === mine) { pause(); at = 0; draw(); } }; node.start(0, at); began = ctx.currentTime; playing = true; face(); }
function pause() { if (playing) at = pos(); playing = false; const n = node; node = null; try { n?.stop(); } catch { /* already over */ } face(); }
function face() { $('pp').textContent = playing ? '❚❚' : '▶'; $('pp').ariaLabel = playing ? 'Pause' : 'Play'; document.querySelectorAll('#list .go').forEach((g) => { g.textContent = playing && g.closest('li').id === `i${track?.id}` ? '❚❚' : '▶'; }); }
$('pp').onclick = toggle; const seek = (t) => { if (!track) return; const go = playing; pause(); at = Math.max(0, Math.min(track.buf.duration - 0.02, t)); if (go) toggle(); draw(); frame(); };
$('wave').onpointerdown = (e) => { const r = $('wave').getBoundingClientRect(); if (track) seek((e.clientX - r.left) / r.width * track.buf.duration); }; $('wave').onkeydown = (e) => { const d = { ArrowRight: 5, ArrowLeft: -5 }[e.key]; if (d) seek(pos() + d); else if (e.key === ' ') { e.preventDefault(); toggle(); } };
function draw() {
  const c = $('wave'), w = c.clientWidth, g = c.getContext('2d'), z = devicePixelRatio; if (c.width !== Math.round(w * z)) { c.width = Math.round(w * z); c.height = 56 * z; } g.setTransform(z, 0, 0, z, 0, 0); g.clearRect(0, 0, w, 56); if (!track) { $('time').textContent = ''; return; }
  const p = pos() / track.buf.duration, n = Math.floor(w / 3), gr = g.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, '#35c8ff'); gr.addColorStop(1, '#ff4fa3'); for (let i = 0; i < n; i++) { const a = Math.floor(i * 900 / n), b = Math.max(a + 1, Math.floor((i + 1) * 900 / n)); let v = 0; for (let k = a; k < b; k++) v = Math.max(v, track.peaks[k]); const h = Math.max(2, v * 52); g.fillStyle = i / n < p ? gr : '#3a3585'; g.fillRect(i * 3, 28 - h / 2, 2, h); } $('time').textContent = `${mmss(pos())} / ${mmss(track.buf.duration)}`;
}
(function loop() { if (playing) { draw(); frame(); } requestAnimationFrame(loop); })(); addEventListener('resize', draw);

// ---- saving
$('save').onclick = async () => {
  const dir = await desk.pickFolder(cfg.dir); if (!dir) return; cfg = await desk.settings({ dir }); await saveTo(dir);
};
let stopVideos = null;
async function saveTo(dir) {
  const ids = rep.items.filter((i) => picked.has(i.id)).map((i) => i.id);
  try {
    const films = cfg.video ? rep.items.filter((i) => ids.includes(i.id) && i.video) : [], bad = []; let quit = false; pause();
    const r = await busy(films.length ? 'Making the videos' : 'Saving', async () => {
      stopVideos = () => { quit = true; }; for (const [k, i] of films.entries()) { if (quit) break; const say = (d) => progress({ text: `Making video ${k + 1} of ${films.length}`, done: (k + d) / films.length }); say(0); try { const m = await makeVideo(await ask('film', { id: i.id }), say); if (m.damaged.length) bad.push(`${i.title}: ${m.damaged.length} damaged picture(s) in the video.`); await ask('keepVideo', { id: i.id, data: m.data }); } catch (e) { bad.push(`${i.title}: no video file. ${e.message}`); } }
      stopVideos = null; $('busy-stop').hidden = true; if (quit) bad.push('You stopped before every video was made.'); return ask('save', { ids, dir, what: { original: cfg.orig, listen: cfg.wav, extras: cfg.parts } });
    }, { stop: films.length > 1 }); r.problems.unshift(...bad); $('done-title').textContent = r.problems.length ? 'Saved, with a few hiccups' : 'Saved'; $('done-text').textContent = `${r.files.length} files are in ${r.dir}.`; $('done-bad').replaceChildren(...r.problems.map((p) => el('li', { textContent: p }))); $('done-show').hidden = false; $('done-show').onclick = () => desk.showFolder(r.dir); }
  catch (e) { $('done-title').textContent = "That didn't save"; $('done-text').textContent = e.message; $('done-bad').replaceChildren(); $('done-show').hidden = true; } $('dlg-done').showModal();
}
window.jme = { open, saveTo, ask, only: (f) => { picked = new Set(rep.items.filter(f).map((i) => i.id)); count(); }, shown: () => film?.screen.k };                   // used by the automatic check in test/app.mjs

// ---- running the game
$('run').onclick = () => $('dlg-run').showModal(); document.querySelectorAll('[data-close]').forEach((b) => { b.onclick = () => b.closest('dialog').close(); });
$('run-go').onclick = async () => {
  $('dlg-run').close(); pause(); const had = new Set(rep.items.map((i) => i.id)); try { rep = await busy('Starting the game', () => ask('run', { seconds: +$('run-secs').value, press: $('run-press').checked, bios: cfg.bios || undefined }), { stop: true }); } catch (e) { rep = await ask('report'); if (e.message !== 'Stopped.') rep.notes.push(e.message); }
  const fresh = rep.items.filter((i) => !had.has(i.id)); fresh.forEach((i) => picked.add(i.id)); show(); if (fresh[0]) select(fresh[0].id); else mark();
}; $('busy-stop').onclick = () => (stopVideos ? stopVideos() : ask('stop'));

// ---- playing it yourself
const KEY = { ArrowUp: 4, ArrowDown: 5, ArrowLeft: 6, ArrowRight: 7, KeyZ: 8, KeyX: 0, KeyC: 1, KeyP: 2, Enter: 3, Digit0: 9, Digit1: 10, Digit2: 11, Digit3: 12, Digit4: 13, Digit5: 14, Digit6: 15 };
let pad = 0, on = false, recording = false, next = 0, before;
const g2 = $('screen').getContext('2d'); let img = null;
function key(e, down) { if (!on) return; const b = KEY[e.code.replace('Numpad', 'Digit')]; if (b === undefined || (e.target.tagName === 'BUTTON' && e.code === 'Enter')) return; e.preventDefault(); pad = down ? pad | (1 << b) : pad & ~(1 << b); }
addEventListener('keydown', (e) => key(e, true)); addEventListener('keyup', (e) => key(e, false)); addEventListener('blur', () => { pad = 0; });
$('play-game').onclick = async () => {
  pause(); before = new Set(rep.items.map((i) => i.id)); $('live-msg').textContent = ''; pad = 0; try { await ask('liveStart', { boot: cfg.bios ? 'custom' : 'hle', bios: cfg.bios || undefined }); } catch (e) { $('done-title').textContent = "The game won't start"; $('done-text').textContent = e.message; $('done-bad').replaceChildren(); $('done-show').hidden = true; $('dlg-done').showModal(); return; }
  on = true; recording = false; face2(); $('dlg-live').showModal(); $('screen').focus?.(); cx().resume(); next = ctx.currentTime + 0.1; tick();
};
async function tick() {
  while (on) {
    if (next - ctx.currentTime > 0.12) { await new Promise((r) => setTimeout(r, 8)); continue; }
    let f; try { f = await ask('frame', { pad, n: 2 }); } catch (e) { if (on) $('live-msg').textContent = e.message; return; } if (!on) return;
    if (f.w && f.h) { if (!img || img.width !== f.w || img.height !== f.h) { $('screen').width = f.w; $('screen').height = f.h; img = g2.createImageData(f.w, f.h); } img.data.set(f.video); g2.putImageData(img, 0, 0); }
    const n = f.audio.length >> 2; if (n) { const v = new Int16Array(f.audio.buffer.slice(f.audio.byteOffset, f.audio.byteOffset + n * 4)), b = ctx.createBuffer(2, n, 48000), l = b.getChannelData(0), r = b.getChannelData(1); for (let i = 0; i < n; i++) { l[i] = v[i * 2] / 32768; r[i] = v[i * 2 + 1] / 32768; } const s = ctx.createBufferSource(); s.buffer = b; s.connect(gain); if (next < ctx.currentTime) next = ctx.currentTime + 0.03; s.start(next); next += n / 48000; } else next += 1 / 30;
    $('live-state').textContent = f.rec != null ? `Recording ${mmss(f.rec)}` : `Playing for ${mmss(f.t)}`;
  }
}
function face2() { $('rec').textContent = recording ? 'Stop recording' : 'Record'; $('rec').classList.toggle('on', recording); }
$('rec').onclick = async () => { recording = !recording; face2(); const r = await ask('record', { on: recording }); if (r) { rep = r; $('live-msg').textContent = 'Recording kept. It is in your list.'; } $('rec').blur(); };
$('grab').onclick = async () => { $('live-msg').textContent = 'Looking'; $('grab').disabled = true; try { const r = await ask('grab'); rep = r.report; $('live-msg').textContent = r.added ? `Found ${r.added} new item${r.added > 1 ? 's' : ''}.` : 'Nothing new in memory right now. Try again when other music plays.'; } catch (e) { $('live-msg').textContent = e.message; } $('grab').disabled = false; $('grab').blur(); };
$('l-reset').onclick = () => { ask('reset'); $('l-reset').blur(); }; const leave = async () => { if (!on) return; on = false; recording = false; rep = await ask('liveStop'); $('dlg-live').close(); const fresh = rep.items.filter((i) => !before.has(i.id)); fresh.forEach((i) => picked.add(i.id)); show(); if (fresh[0]) select(fresh[0].id); else mark(); }; $('l-quit').onclick = leave; $('dlg-live').addEventListener('cancel', (e) => { e.preventDefault(); leave(); });

// ---- settings
const setUi = () => { $('set-orig').checked = cfg.orig; $('set-wav').checked = cfg.wav; $('set-parts').checked = cfg.parts; $('set-video').checked = cfg.video; $('bios-name').textContent = cfg.bios ? cfg.bios.split(/[\\/]/).pop() : 'None chosen'; $('bios-clear').disabled = !cfg.bios; };
(async () => { cfg = { orig: true, wav: true, parts: true, video: true, ...(await desk.settings()) }; setUi(); })(); const put = async (x) => { cfg = { ...cfg, ...(await desk.settings(x)) }; setUi(); };
$('settings').onclick = () => $('dlg-set').showModal(); $('set-orig').onchange = (e) => put({ orig: e.target.checked }); $('set-wav').onchange = (e) => put({ wav: e.target.checked }); $('set-parts').onchange = (e) => put({ parts: e.target.checked }); $('set-video').onchange = (e) => put({ video: e.target.checked }); $('bios-pick').onclick = async () => { const f = await desk.pickBios(); if (f) put({ bios: f }); }; $('bios-clear').onclick = () => put({ bios: '' });
