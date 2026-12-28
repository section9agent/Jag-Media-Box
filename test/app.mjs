// Drives the real window: opens a file, plays, saves, runs a game, and takes pictures. Needs Electron.
//   node test/app.mjs <electron program> <picture folder> <game file> [second file to run]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const [exe, out, file, game] = process.argv.slice(2), root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jmeapp-')), PORT = 9333; fs.mkdirSync(out, { recursive: true });
const app = spawn(exe, [...(process.env.PACKED ? [] : [root]), '--no-sandbox', '--disable-gpu', `--remote-debugging-port=${PORT}`, `--user-data-dir=${path.join(tmp, 'profile')}`, '--autoplay-policy=no-user-gesture-required'], { stdio: ['ignore', 'inherit', 'pipe'] }); let log = ''; app.stderr.on('data', (d) => { log += d; });
const errs = [];
setTimeout(() => { console.log('took too long', log.slice(-3000), errs); app.kill(); process.exit(1); }, (process.env.LIMIT || 100) * 1000).unref();
const nap = (ms) => new Promise((r) => setTimeout(r, ms)); let ws, id = 0; const wait = new Map();
for (let i = 0; i < 60 && !ws; i++) { await nap(300); try { const t = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((x) => x.type === 'page'); if (t) ws = new WebSocket(t.webSocketDebuggerUrl); } catch { /* not up yet */ } }
if (!ws) { console.log('the window never opened', log.slice(-1500)); app.kill(); process.exit(1); }
await new Promise((r) => { ws.onopen = r; }); ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { wait.get(d.id)(d); wait.delete(d.id); } else if (d.method === 'Runtime.exceptionThrown') errs.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text); else if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') errs.push(d.params.entry.text); };
const send = (method, params = {}) => new Promise((r) => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })); }), js = async (e) => { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || 'script error'); return r.result.result.value; };
const shot = async (n) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(out, `${n}.png`), Buffer.from(r.result.data, 'base64')); }; let bad = 0; const ok = (n, c, x) => { console.log(`  ${c ? 'ok   ' : 'WRONG'} ${n}${c ? '' : ` ${JSON.stringify(x)}`}`); if (!c) bad++; };
await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable'); await nap(1200);
try {
  await shot('1 start'); await js(`jme.open(${JSON.stringify(path.join(root, 'package.json'))})`); ok('a wrong file gets an explanation', (await js("document.getElementById('fail').textContent")).length > 10);
  await js(`jme.open(${JSON.stringify(path.resolve(file))})`); const n = await js("document.querySelectorAll('#list li').length"); ok('music is listed', n > 0, n); await js("document.querySelector('#list .go').click()"); await nap(2500);
  const t = await js("document.getElementById('time').textContent"); ok('it plays', /^0:0[1-3]/.test(t), t); await shot('2 list'); const dir = path.join(tmp, 'saved'); fs.mkdirSync(dir); await js(`jme.saveTo(${JSON.stringify(dir)})`); await shot('3 saved'); const f = fs.readdirSync(dir, { recursive: true }).filter((x) => /\.wav$/.test(x)); ok('WAV files are written', f.length > 0, f); await js("document.querySelector('#dlg-done [data-close]').click()");
  await js("[...document.querySelectorAll('#list li')].at(-1).click()"); await shot('4 last item'); await js("document.getElementById('settings').click()"); await shot('5 settings'); await js("document.querySelector('#dlg-set [data-close]').click()");
  if (game) {
    await js(`jme.open(${JSON.stringify(path.resolve(game))})`); await shot('6 nothing found'); await js("document.getElementById('play-game').click()"); await nap(9000); const s = await js("document.getElementById('live-state').textContent"); ok('the game runs at about full speed', +(/0:(\d+)/.exec(s)?.[1] ?? 0) >= 6, s); await js("document.getElementById('rec').click()"); await nap(4000); await js("document.getElementById('rec').click()"); await js("document.getElementById('grab').click()"); for (let i = 0; i < 40 && (await js("document.getElementById('grab').disabled")); i++) await nap(300); await shot('7 playing'); console.log('       ', await js("document.getElementById('live-msg').textContent")); await js("document.getElementById('l-quit').click()"); await nap(800); ok('the recording is in the list', (await js("document.getElementById('list').textContent")).includes('Your recording')); await shot('8 after playing');
    await js("document.getElementById('run').click()"); await shot('9 run'); await js("document.getElementById('run-secs').value='45'; document.getElementById('run-go').click()"); await nap(2500); await shot('10 running'); for (let i = 0; i < 150 && !(await js("document.getElementById('busy').hidden")); i++) await nap(300); ok('Run the game finishes with something', (await js("document.querySelectorAll('#list li').length")) > 1); await shot('11 after running');
  }
} catch (e) { ok('no crash', false, e.message); }
ok('no errors in the window', !errs.length, errs); ws.close(); app.kill(); await nap(500); fs.rmSync(tmp, { recursive: true, force: true }); console.log(bad ? `${bad} wrong` : 'all right'); process.exit(bad ? 1 : 0);
