// Electron main entry. Only this file (plus licensing/fingerprint) touches
// Electron; the service layer is Electron-free and unit-tested directly.
import { app, BrowserWindow, ipcMain, shell } from 'electron';
import * as path from 'node:path';
import { ZorvianService } from './service';
import { ApiError } from './helpers';
import { verifyLicense, isUsingDevelopmentPublicKey } from './licensing';
import { getDeviceFingerprint, encodeDeviceId, formatDeviceId } from './fingerprint';

let service: ZorvianService | null = null;
let mainWindow: BrowserWindow | null = null;

function createService(): ZorvianService {
  const userData = app.getPath('userData');
  return new ZorvianService({
    dbPath: path.join(userData, 'zorvian.db'),
    dataDir: userData,
    version: app.getVersion(),
    // Fuzzy component matching happens inside verifyLicense.
    verifyLicense: (key, device) => verifyLicense(key, device),
    getFingerprint: () => getDeviceFingerprint(),
    encodeDeviceId: (device) => encodeDeviceId(device),
    formatDeviceId: (fp) => formatDeviceId(fp),
    isUsingDevelopmentPublicKey: () => isUsingDevelopmentPublicKey(),
  });
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1400, height: 900, minWidth: 1024, minHeight: 640,
    title: 'Zorvian Commerce Suite',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('mailto:')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) void mainWindow.loadURL(devUrl);
  else void mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
  mainWindow.on('closed', () => { mainWindow = null; });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
  });
  void app.whenReady().then(() => {
    service = createService();
    service.startAutoBackup();
    ipcMain.handle('api:invoke', async (_event, method: string, params: Record<string, unknown>) => {
      try {
        const data = await (service as ZorvianService).dispatch(method, params ?? {});
        return { ok: true, data };
      } catch (err) {
        if (err instanceof ApiError) {
          return { ok: false, error: err.message, code: err.code, matches: err.matches };
        }
        console.error(`[api] ${method} failed:`, err);
        return { ok: false, error: err instanceof Error ? err.message : 'Unexpected error' };
      }
    });
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('before-quit', () => { service?.close(); });
}
