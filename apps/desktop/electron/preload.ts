import { contextBridge, ipcRenderer } from 'electron';

export interface DesktopAppInfo {
  version: string;
  platform: string;
  deviceId: string;
}

contextBridge.exposeInMainWorld('voxDesktop', {
  getAppInfo: (): Promise<DesktopAppInfo> => ipcRenderer.invoke('app:get-info'),
});
