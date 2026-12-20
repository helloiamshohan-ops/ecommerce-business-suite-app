import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('api', {
  invoke: (method: string, params?: Record<string, unknown>) =>
    ipcRenderer.invoke('api:invoke', method, params ?? {}),
  platform: process.platform,
});
