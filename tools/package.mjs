// Makes the packages people download. Run: node tools/package.mjs [win32-x64] [linux-x64]
// Windows gets one installer .exe (needs NSIS's makensis) and a zip. Linux gets a tar.gz. Everything lands in dist/.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { downloadArtifact } from '@electron/get';
import extract from 'extract-zip';
import * as ResEdit from 'resedit';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), dist = path.join(root, 'dist'), pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const NAME = pkg.productName, V = pkg.version, electron = pkg.devDependencies.electron, run = (c, a, cwd) => execFileSync(c, a, { cwd, stdio: ['ignore', 'inherit', 'inherit'] });
if (!fs.readFileSync(path.join(root, 'engine/index.mjs'), 'utf8').includes(`VERSION = '${V}'`)) throw new Error('package.json and engine/index.mjs disagree about the version.');

/** Puts our name, version and icon into the Windows program, in place of Electron's. */
function brand(exe) {
  const pe = ResEdit.NtExecutable.from(fs.readFileSync(exe)), res = ResEdit.NtExecutableResource.from(pe), icon = ResEdit.Data.IconFile.from(fs.readFileSync(path.join(root, 'app/icon.ico')));
  const group = ResEdit.Resource.IconGroupEntry.fromEntries(res.entries)[0]; ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, icon.icons.map((i) => i.data));
  const vi = ResEdit.Resource.VersionInfo.fromEntries(res.entries)[0], [a, b, c] = V.split('.').map(Number); vi.setFileVersion(a, b, c, 0); vi.setProductVersion(a, b, c, 0);
  for (const l of vi.getAllLanguagesForStringValues()) vi.setStringValues(l, { ProductName: NAME, FileDescription: NAME, CompanyName: NAME, LegalCopyright: 'GPL-3.0-or-later', InternalName: NAME, OriginalFilename: `${NAME}.exe`, FileVersion: V, ProductVersion: V });
  vi.outputToResourceEntries(res.entries); res.outputResource(pe); fs.writeFileSync(exe, Buffer.from(pe.generate()));
}
for (const plat of process.argv.length > 2 ? process.argv.slice(2) : ['win32-x64', 'linux-x64']) {
  const [platform, arch] = plat.split('-'), win = platform === 'win32', folder = path.join(dist, plat, NAME), base = `${pkg.name}-${V}-${plat}`;
  if (!fs.existsSync(path.join(root, 'bin', plat))) throw new Error(`There is no helper program for ${plat}. Build it with native/build.sh.`);
  fs.rmSync(path.join(dist, plat), { recursive: true, force: true }); fs.mkdirSync(folder, { recursive: true });
  await extract(await downloadArtifact({ version: electron, artifactName: 'electron', platform, arch }), { dir: folder });
  fs.rmSync(path.join(folder, 'resources/default_app.asar'));
  const exe = path.join(folder, win ? `${NAME}.exe` : pkg.name); fs.renameSync(path.join(folder, win ? 'electron.exe' : 'electron'), exe); if (win) brand(exe);
  const app = path.join(folder, 'resources/app'), copy = (f, to = path.join(app, f)) => fs.cpSync(path.join(root, f), to, { recursive: true });
  for (const f of ['app', 'engine', 'licences', `bin/${plat}`]) copy(f);
  const { devDependencies, scripts, ...own } = pkg; fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify(own, null, 2));
  fs.renameSync(path.join(folder, 'LICENSE'), path.join(folder, 'LICENSE.electron.txt')); copy('LICENSE', path.join(folder, 'LICENSE')); copy('README.md', path.join(folder, 'README.md'));
  const out = path.join(dist, base + (win ? '.zip' : '.tar.gz')); fs.rmSync(out, { force: true });
  if (!win) { run('tar', ['-czf', out, NAME], path.join(dist, plat)); continue; }
  run('zip', ['-qr', out, NAME], path.join(dist, plat));
  run('makensis', ['-V2', `-DVERSION=${V}`, `-DFOLDER=${folder}`, `-DICON=${path.join(root, 'app/icon.ico')}`, `-DOUT=${path.join(dist, `Jag-Media-Box-Setup-${V}.exe`)}`, path.join(root, 'tools/installer.nsi')]);
}
