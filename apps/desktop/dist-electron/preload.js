import { contextBridge, ipcRenderer } from 'electron';
contextBridge.exposeInMainWorld('voxDesktop', {
    getAppInfo: () => ipcRenderer.invoke('app:get-info'),
});
//# sourceMappingURL=preload.js.map