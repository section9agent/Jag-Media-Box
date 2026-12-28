// Opens the window and starts the engine in a process of its own, so a long search never freezes the buttons.
import { app, BrowserWindow, dialog, ipcMain, MessageChannelMain, session, shell, utilityProcess, Menu } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)); let win, worker; const file = () => path.join(app.getPath('userData'), 'settings.json');
const settings = () => { try { return JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { return {}; } };
for (const f of ['disable-component-update', 'disable-background-networking', 'disable-domain-reliability', 'no-pings']) app.commandLine.appendSwitch(f);   // this program has no business on the network
const TYPES = [{ name: 'Jaguar games and discs', extensions: ['j64', 'jag', 'rom', 'abs', 'cof', 'zip', 'cue', 'cdi', 'chd', 'ccd', 'mds', 'nrg', 'bin', 'img', 'iso'] }, { name: 'All files', extensions: ['*'] }];
const given = (argv) => argv.slice(app.isPackaged ? 1 : 2).find((a) => !a.startsWith('-') && fs.existsSync(a) && fs.statSync(a).isFile());

function startWorker() {
  worker?.kill(); worker = utilityProcess.fork(path.join(here, 'worker.mjs'), [], { serviceName: 'engine', stdio: 'inherit' });
  const { port1, port2 } = new MessageChannelMain(); worker.postMessage('port', [port1]); win.webContents.postMessage('port', null, [port2]);
  const mine = worker, born = Date.now(); worker.on('exit', () => { if (Date.now() - born < 2000) return; if (mine === worker && !win?.isDestroyed()) { win.webContents.send('engine-died'); worker = null; startWorker(); } });
}
app.whenReady().then(() => {
  const own = session.defaultSession; own.setSpellCheckerLanguages([]); own.setSpellCheckerEnabled(false); own.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (_d, go) => go({ cancel: true }));   // or Chromium fetches a dictionary
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
  win = new BrowserWindow({ width: 1240, height: 820, minWidth: 900, minHeight: 600, backgroundColor: '#0a0822', title: 'Jag Media Box', icon: path.join(here, 'icon.png'), webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false } });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('did-finish-load', () => { startWorker(); const f = given(process.argv); if (f) win.webContents.send('open-file', path.resolve(f)); }); win.loadFile(path.join(here, 'index.html'));
});
app.on('window-all-closed', () => app.quit()); app.on('will-quit', () => { const w = worker; worker = null; w?.kill(); });
ipcMain.handle('pick-file', async () => (await dialog.showOpenDialog(win, { title: 'Open a Jaguar game or disc', properties: ['openFile'], filters: TYPES })).filePaths[0] || null);
ipcMain.handle('pick-folder', async (_e, from) => (await dialog.showOpenDialog(win, { title: 'Where should the music go?', defaultPath: from || app.getPath('music'), properties: ['openDirectory', 'createDirectory'] })).filePaths[0] || null);
ipcMain.handle('pick-bios', async () => (await dialog.showOpenDialog(win, { title: "Your console's BIOS file", properties: ['openFile'], filters: [{ name: 'BIOS dump', extensions: ['rom', 'bin', 'j64'] }, { name: 'All files', extensions: ['*'] }] })).filePaths[0] || null);
ipcMain.handle('settings', (_e, next) => { const s = settings(); if (next) { Object.assign(s, next); fs.mkdirSync(path.dirname(file()), { recursive: true }); fs.writeFileSync(file(), JSON.stringify(s, null, 1)); } return s; });
const made = new Set(); ipcMain.handle('show-folder', (_e, dir) => { if (fs.existsSync(dir) && fs.statSync(dir).isDirectory()) return shell.openPath(dir); });
