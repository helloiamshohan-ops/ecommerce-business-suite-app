/**
 * MERQO License Generator — standalone Electron main process.
 *
 * This app is for the vendor (Shohan Khan) ONLY and must never be shipped to
 * customers. It holds the Ed25519 private signing key, encrypted at rest with
 * a passphrase (scrypt + AES-256-GCM) in the OS user-data folder. The
 * decrypted private key exists only in this process's memory while unlocked
 * and is never sent to the renderer; the only way it leaves is an encrypted
 * export file the user explicitly chooses via a save dialog.
 */
import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import {
  decryptPrivateKey,
  encryptPrivateKey,
  generateKeyPair,
  generateLicense,
  parseLicense,
  extractLicenseKey,
  publicKeyFromPrivate,
  verifyLicense,
  type EncryptedPrivateKey,
  type LicensePayload,
} from './licensing';
import { parseDeviceId } from './fingerprint';

const APP_NAME = 'MERQO License Generator';
// Internal identifier kept stable across the rebrand: app.setName() feeds
// the userData path, and renaming it would orphan the owner's encrypted
// signing-key store. Window title/dialogs show APP_NAME (MERQO).
const LEGACY_APP_NAME = 'Zorvian License Generator';

// ---------------------------------------------------------------------------
// Storage (userData/zorvian-license-generator/ — internal path kept stable
// across the rebrand so the owner's key store/history survive the upgrade)
// ---------------------------------------------------------------------------
interface KeyFile {
  format: 'zorvian-license-generator-key';
  v: 1;
  createdAt: string;
  /** Public key is not secret; stored so status/validation work while locked. */
  publicKeyPem: string | null;
  encryptedPrivateKey: EncryptedPrivateKey;
}

interface HistoryEntry {
  licenseId: string;
  businessId: string;
  businessName: string;
  ownerName: string;
  deviceFingerprint: string;
  type: 'lifetime' | 'term';
  issuedAt: string;
  expiresAt: string | null;
  licenseKey: string;
}

function storeDir(): string {
  const dir = path.join(app.getPath('userData'), 'zorvian-license-generator');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
const keyFilePath = () => path.join(storeDir(), 'signing-key.json');
const historyPath = () => path.join(storeDir(), 'history.json');

function readKeyFile(): KeyFile | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(keyFilePath(), 'utf8')) as KeyFile;
    if (parsed?.format !== 'zorvian-license-generator-key' || !parsed.encryptedPrivateKey) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function readHistory(): HistoryEntry[] {
  try {
    const parsed = JSON.parse(fs.readFileSync(historyPath(), 'utf8')) as unknown;
    return Array.isArray(parsed) ? (parsed as HistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function writeJsonAtomic(file: string, value: unknown): void {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, file);
}

// Decrypted private key: main-process memory only, cleared on lock/quit.
let unlockedPrivateKeyPem: string | null = null;
let unlockedPublicKeyPem: string | null = null;

function keyStatus() {
  const keyFile = readKeyFile();
  return {
    hasKey: keyFile !== null,
    unlocked: unlockedPrivateKeyPem !== null,
    publicKeyPem: unlockedPublicKeyPem ?? keyFile?.publicKeyPem ?? null,
    createdAt: keyFile?.createdAt ?? null,
    historyCount: readHistory().length,
  };
}

function requireUnlocked(): string {
  if (!unlockedPrivateKeyPem) throw new Error('Signing key is locked. Unlock it first.');
  return unlockedPrivateKeyPem;
}

function str(params: Record<string, unknown>, name: string): string {
  const value = params[name];
  return typeof value === 'string' ? value.trim() : '';
}

// ---------------------------------------------------------------------------
// IPC methods
// ---------------------------------------------------------------------------
type Handler = (params: Record<string, unknown>) => unknown | Promise<unknown>;

const handlers: Record<string, Handler> = {
  'key.status': () => keyStatus(),

  'key.create': (params) => {
    if (readKeyFile()) {
      throw new Error('A signing key already exists. Import replaces it only via the import flow with confirmation.');
    }
    const passphrase = str(params, 'passphrase');
    const { publicKeyPem, privateKeyPem } = generateKeyPair();
    const keyFile: KeyFile = {
      format: 'zorvian-license-generator-key',
      v: 1,
      createdAt: new Date().toISOString(),
      publicKeyPem,
      encryptedPrivateKey: encryptPrivateKey(privateKeyPem, passphrase),
    };
    writeJsonAtomic(keyFilePath(), keyFile);
    unlockedPrivateKeyPem = privateKeyPem;
    unlockedPublicKeyPem = publicKeyPem;
    return keyStatus();
  },

  'key.unlock': (params) => {
    const keyFile = readKeyFile();
    if (!keyFile) throw new Error('No signing key exists yet. Create or import one first.');
    const pem = decryptPrivateKey(keyFile.encryptedPrivateKey, str(params, 'passphrase'));
    unlockedPrivateKeyPem = pem;
    unlockedPublicKeyPem = publicKeyFromPrivate(pem);
    if (!keyFile.publicKeyPem) {
      writeJsonAtomic(keyFilePath(), { ...keyFile, publicKeyPem: unlockedPublicKeyPem });
    }
    return keyStatus();
  },

  'key.lock': () => {
    unlockedPrivateKeyPem = null;
    unlockedPublicKeyPem = null;
    return keyStatus();
  },

  /** Import an encrypted key file chosen via open dialog. */
  'key.import': async (params) => {
    const passphrase = str(params, 'passphrase');
    const replace = params.replace === true;
    if (readKeyFile() && !replace) {
      throw new Error('A signing key already exists. Confirm replacement to import a different key — licenses signed with the old key will no longer be issuable.');
    }
    const result = await dialog.showOpenDialog({
      title: 'Import encrypted signing key',
      filters: [{ name: 'MERQO key file', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (result.canceled || result.filePaths.length === 0) return { cancelled: true };
    const raw = fs.readFileSync(result.filePaths[0], 'utf8');
    const parsed = JSON.parse(raw) as Partial<KeyFile> & Partial<EncryptedPrivateKey>;
    const encrypted: EncryptedPrivateKey =
      parsed.format === 'zorvian-license-generator-key' && parsed.encryptedPrivateKey
        ? parsed.encryptedPrivateKey
        : (parsed as EncryptedPrivateKey);
    // Verify the passphrase now so a bad import never replaces a good key.
    const pem = decryptPrivateKey(encrypted, passphrase);
    const publicKeyPem = publicKeyFromPrivate(pem);
    writeJsonAtomic(keyFilePath(), {
      format: 'zorvian-license-generator-key',
      v: 1,
      createdAt: new Date().toISOString(),
      publicKeyPem,
      encryptedPrivateKey: encrypted,
    } satisfies KeyFile);
    unlockedPrivateKeyPem = pem;
    unlockedPublicKeyPem = publicKeyPem;
    return { cancelled: false, ...keyStatus() };
  },

  /** Export the ENCRYPTED key file (backup / move to another PC). */
  'key.exportEncrypted': async () => {
    const keyFile = readKeyFile();
    if (!keyFile) throw new Error('No signing key exists yet.');
    const result = await dialog.showSaveDialog({
      title: 'Export encrypted signing key (keep this file private)',
      defaultPath: 'merqo-signing-key.encrypted.json',
      filters: [{ name: 'MERQO key file', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) return { cancelled: true };
    fs.writeFileSync(result.filePath, JSON.stringify(keyFile, null, 2), 'utf8');
    return { cancelled: false, path: result.filePath };
  },

  'key.exportPublic': async () => {
    const status = keyStatus();
    if (!status.publicKeyPem) throw new Error('No public key available yet.');
    const result = await dialog.showSaveDialog({
      title: 'Export public key PEM',
      defaultPath: 'merqo-license-public-key.pem',
      filters: [{ name: 'PEM public key', extensions: ['pem'] }],
    });
    if (result.canceled || !result.filePath) return { cancelled: true };
    fs.writeFileSync(result.filePath, status.publicKeyPem, 'utf8');
    return { cancelled: false, path: result.filePath };
  },

  'business.newId': () => ({ businessId: `biz_${randomUUID()}` }),

  'license.generate': (params) => {
    const privateKeyPem = requireUnlocked();
    const deviceInput = str(params, 'deviceId');
    const device = parseDeviceId(deviceInput);
    if (!device) {
      throw new Error(
        'Device ID is not recognised. Paste the full MDEV1.… token (legacy ZDEV1.… also works, or a 64-character fingerprint) shown by the customer app — a short grouped display ID is not enough.',
      );
    }
    const type = params.type === 'term' ? 'term' : 'lifetime';
    const expiresAt = type === 'term' ? str(params, 'expiresAt') || null : null;
    const licenseKey = generateLicense(
      {
        businessId: str(params, 'businessId'),
        businessName: str(params, 'businessName'),
        ownerName: str(params, 'ownerName'),
        deviceFingerprint: device.fingerprint,
        deviceComponents:
          Object.keys(device.components).length > 0 ? device.components : undefined,
        type,
        expiresAt: expiresAt ? new Date(`${expiresAt}T23:59:59.999Z`).toISOString() : null,
      },
      privateKeyPem,
    );
    const { payload } = parseLicense(licenseKey);
    const entry: HistoryEntry = {
      licenseId: payload.licenseId,
      businessId: payload.businessId,
      businessName: payload.businessName,
      ownerName: payload.ownerName,
      deviceFingerprint: payload.deviceFingerprint,
      type: payload.type,
      issuedAt: payload.issuedAt,
      expiresAt: payload.expiresAt,
      licenseKey,
    };
    writeJsonAtomic(historyPath(), [entry, ...readHistory()]);
    return { licenseKey, payload };
  },

  'license.validate': (params) => {
    // Accept a pasted key OR whole license-file content (.lic/.json text).
    const rawKey = str(params, 'licenseKey');
    const key = extractLicenseKey(rawKey) ?? rawKey;
    const deviceInput = str(params, 'deviceId');
    const device = deviceInput ? parseDeviceId(deviceInput) : null;
    if (deviceInput && !device) {
      throw new Error('Device ID is not recognised (expected MDEV1.… / legacy ZDEV1.… token or 64-character fingerprint).');
    }
    const publicKeyPem = keyStatus().publicKeyPem ?? undefined;
    const result = verifyLicense(
      key,
      device ? { fingerprint: device.fingerprint, components: device.components } : null,
      publicKeyPem ? { publicKeyPem } : {},
    );
    let payload: LicensePayload | null = result.payload ?? null;
    if (!payload) {
      try {
        payload = parseLicense(key).payload;
      } catch {
        payload = null;
      }
    }
    return {
      valid: result.valid,
      reason: result.reason ?? null,
      deviceChecked: device !== null,
      verifiedAgainst: publicKeyPem ? 'generator-key' : 'embedded-development-key',
      payload,
    };
  },

  'license.export': async (params) => {
    const rawKey = str(params, 'licenseKey');
    const licenseKey = extractLicenseKey(rawKey) ?? rawKey;
    if (!licenseKey) throw new Error('No license key to export.');
    const { payload } = parseLicense(licenseKey);
    const safeName = payload.businessName.replace(/[^\w-]+/g, '_').slice(0, 40) || 'business';
    const result = await dialog.showSaveDialog({
      title: 'Export license file',
      defaultPath: `${safeName}.merqlicense`,
      filters: [{ name: 'MERQO license', extensions: ['merqlicense', 'lic', 'zorvlicense'] }],
    });
    if (result.canceled || !result.filePath) return { cancelled: true };
    fs.writeFileSync(result.filePath, `${licenseKey}\n`, 'utf8');
    return { cancelled: false, path: result.filePath };
  },

  'history.list': () => ({ entries: readHistory() }),

  'history.delete': (params) => {
    const licenseId = str(params, 'licenseId');
    writeJsonAtomic(
      historyPath(),
      readHistory().filter((e) => e.licenseId !== licenseId),
    );
    return { entries: readHistory() };
  },
};

ipcMain.handle('license:invoke', async (_event, method: string, params: unknown) => {
  try {
    const handler = handlers[method];
    if (!handler) throw new Error(`Unknown method: ${method}`);
    const data = await handler((params ?? {}) as Record<string, unknown>);
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------
function createWindow(): void {
  const win = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 900,
    minHeight: 600,
    title: APP_NAME,
    autoHideMenuBar: true,
    backgroundColor: '#04241c', // emerald-950: no navy flash (DA-051)
    webPreferences: {
      preload: path.join(__dirname, 'license-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const devUrl = process.env.ZORVIAN_LICENSE_DEV_URL;
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    // dist-electron/main/license-index.js -> ../../dist/license.html
    void win.loadFile(path.join(__dirname, '..', '..', 'dist', 'license.html'));
  }
}

app.setName(LEGACY_APP_NAME);
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.whenReady().then(createWindow).catch((err) => {
    console.error('Failed to start License Generator', err);
    app.quit();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => {
    unlockedPrivateKeyPem = null;
    unlockedPublicKeyPem = null;
  });
}
