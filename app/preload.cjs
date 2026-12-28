const { contextBridge, ipcRenderer, webUtils } = require('electron');
ipcRenderer.on('port', (e) => window.postMessage('port', '*', e.ports));
const call = (n) => (a) => ipcRenderer.invoke(n, a);
contextBridge.exposeInMainWorld('desk', { pickFile: call('pick-file'), pickFolder: call('pick-folder'), pickBios: call('pick-bios'), settings: call('settings'), showFolder: call('show-folder'), pathOf: (f) => webUtils.getPathForFile(f),
  onOpen: (cb) => ipcRenderer.on('open-file', (_e, f) => cb(f)), onDied: (cb) => ipcRenderer.on('engine-died', () => cb()) });
