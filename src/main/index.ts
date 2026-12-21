// Electron main entry. Only this file (plus licensing/fingerprint) touches
// Electron; the service layer is Electron-free and unit-tested directly.
import { app, BrowserWindow, ipcMain, shell } from 'electron';
import * as path from 'node:path';
import { ZorvianService } from './service';
import { ApiError } from './helpers';
import { verifyLicense, isUsingDevelopmentPublicKey } from './licensing';
import { getDeviceFingerprint, encodeDeviceId, formatDeviceId } from './fingerprint';
import { readDemoFlag } from './demo';

// Demo build detection: the packaged demo app's package.json carries
// "zorvianDemo": true (electron-builder.demo.json extraMetadata), read from
// the app path. ZORVIAN_DEMO=1 works only unpackaged (dev/tests) — a normal
// packaged build has no runtime demo toggle.
const IS_DEMO = readDemoFlag(app.getAppPath(), app.isPackaged);

let service: ZorvianService | null = null;
let mainWindow: BrowserWindow | null = null;

function createService(): ZorvianService {
  const userData = app.getPath('userData');
  return new ZorvianService({
    // Demo data lives in its own database file (and, via the distinct
    // packaged app name, its own userData directory): the normal database
    // is never opened, seeded or reset by the demo.
    // Database filenames are internal identifiers kept stable across the
    // MERQO rebrand: renaming them would orphan existing customer data.
    dbPath: path.join(userData, IS_DEMO ? 'zorvian-demo.db' : 'zorvian.db'),
    dataDir: userData,
    version: app.getVersion(),
    demo: IS_DEMO,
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
    title: IS_DEMO ? 'MERQO Demo' : 'MERQO e-Commerce Suite',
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
  const devUrl = app.isPackaged ? undefined : process.env.VITE_DEV_SERVER_URL;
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
