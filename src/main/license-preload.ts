/**
 * Preload for the License Generator window only.
 * Exposes a single narrow bridge: window.licenseApi.invoke(method, params).
 * The private signing key never crosses this bridge.
 */
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('licenseApi', {
  invoke: (method: string, params?: Record<string, unknown>) =>
    ipcRenderer.invoke('license:invoke', method, params ?? {}),
});
