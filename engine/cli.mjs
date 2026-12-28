#!/usr/bin/env node
// Command line: node engine/cli.mjs <game file> [--save <folder>] [--run [seconds]] [--bios <file>] [--json]
import { Session } from './index.mjs';
const a = process.argv.slice(2), opt = (n) => { const i = a.indexOf(n); return i < 0 ? undefined : a[i + 1] && !a[i + 1].startsWith('--') ? a[i + 1] : true; }, file = a.find((x, i) => !x.startsWith('--') && !(i && ['--save', '--run', '--bios'].includes(a[i - 1])));
if (!file) { console.log('Jag Media Box\n  cli.mjs <game file> [--save <folder>] [--run [seconds]] [--bios <file>] [--json]'); process.exit(2); }
const s = new Session(), say = (p) => process.stderr.isTTY && process.stderr.write(`\r\x1b[K${p.text}${p.done ? ` ${Math.round(p.done * 100)}%` : ''}`);
try {
  let r = await s.open(file, say); const run = opt('--run'); if (run) r = await s.runGame({ seconds: run === true ? 90 : +run, bios: opt('--bios') }, say);
  const out = opt('--save'); let saved; if (out) saved = await s.save(r.items.map((i) => i.id), out === true ? '.' : out, {}, say); if (process.stderr.isTTY) process.stderr.write('\r\x1b[K');
  console.log(opt('--json') ? JSON.stringify(r, null, 1) : s.text([], saved?.problems)); if (saved) console.log(`Saved ${saved.files.length} files in ${saved.dir}`);
} catch (e) { console.error(`\n${e.message}`); if (process.env.DEBUG) console.error(e.stack); process.exitCode = 1; } finally { s.close(); }
