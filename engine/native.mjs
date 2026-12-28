// Runs the native helper (emulator, CHD reader, unpackers).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
export function findNative(dirs = []) {
  const name = process.platform === 'win32' ? 'jagcore.exe' : 'jagcore', here = path.dirname(fileURLToPath(import.meta.url)), plat = `${process.platform}-${process.arch}`;
  for (const d of [...dirs, process.env.JAGCORE_DIR, path.join(here, '..', 'bin', plat)].filter(Boolean)) { const p = path.join(d, name); if (fs.existsSync(p)) return new Native(p); }
  return null;
}
export class Native {
  constructor(exe) { this.exe = exe; }
  run(args, { onLine, signal } = {}) {
    return new Promise((res, rej) => {
      const c = spawn(this.exe, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); const out = []; let err = '', rest = '';
      const stop = () => c.kill(); signal?.addEventListener('abort', stop, { once: true });
      c.stdout.on('data', (d) => { if (!onLine) { out.push(d); return; } rest += d; const l = rest.split('\n'); rest = l.pop(); for (const x of l) onLine(x); });
      c.stderr.on('data', (d) => { err = (err + d).slice(-4000); }); c.on('error', rej);
      c.on('close', (code) => { signal?.removeEventListener('abort', stop); if (signal?.aborted) rej(new Error('Stopped.')); else if (code && !out.length) rej(new Error(err.trim() || `The helper program stopped (code ${code}).`)); else res(Buffer.concat(out).toString()); });
    });
  }
  live(args) { return spawn(this.exe, ['live', ...args], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }); }
}
