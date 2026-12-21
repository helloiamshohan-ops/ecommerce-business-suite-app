/**
 * Regression tests for the SECURITY_REVIEW.md fixes (C1, H2–H6, M1–M3, M5, M7).
 * Each test reproduces the original attack and asserts it now fails.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ZorvianService } from '../src/main/service';
import {
  generateKeyPair, generateLicense, verifyLicense, getEmbeddedPublicKeyPem,
} from '../src/main/licensing';
import { toCsv } from '../src/main/helpers';
import type { LicensePayload } from '../src/shared/types';

const FP = 'a'.repeat(64);
const PAYLOAD: LicensePayload = {
  v: 1, licenseId: 'lic-sec', businessId: 'biz-sec', businessName: 'Sec Shop',
  ownerName: 'Owner', deviceFingerprint: FP, type: 'lifetime',
  issuedAt: new Date().toISOString(), expiresAt: null,
};

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let dir: string;
let svc: ZorvianService;
let token: string;

const call = (method: string, params: Any = {}, tok: string = token): Promise<Any> =>
  svc.dispatch(method, { ...params, _token: tok }) as Promise<Any>;
const db = (): Any => (svc as Any).db;

async function loginAs(username: string, password = 'secret1234'): Promise<string> {
  const login = await svc.dispatch('auth.login', { username, password }) as Any;
  return login.token as string;
}
async function makeUser(username: string, roleName: string): Promise<string> {
  await call('users.create', { data: { username, password: 'secret1234', name: username, roleName } });
  return loginAs(username);
}
async function makeRole(name: string, permissions: Any): Promise<Any> {
  return call('roles.create', { data: { name, permissions } });
}
async function makeProduct(name = 'Widget', stock = 10): Promise<Any> {
  return call('products.create', {
    data: { name, sku: `SKU-${name}`, purchasePricePaisa: 1000, sellingPricePaisa: 2000, currentStock: stock },
  });
}

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvian-sec-'));
  svc = new ZorvianService({
    dbPath: path.join(dir, 'test.db'), dataDir: dir, version: '0.1.0-test',
    verifyLicense: (key) => key === 'GOOD-KEY'
      ? { valid: true, payload: PAYLOAD } : { valid: false, reason: 'bad key' },
    getFingerprint: async () => ({ fingerprint: FP, components: { a: '1', b: '2' } }),
    encodeDeviceId: (d) => `ZDEV1.${d.fingerprint}`,
    formatDeviceId: (fp) => fp.toUpperCase(),
    isUsingDevelopmentPublicKey: () => true,
  });
  await svc.dispatch('system.setupBusiness', {
    businessName: 'Sec Shop', ownerName: 'Owner', phone: '01700000000',
    adminUsername: 'admin', adminPassword: 'secret1234',
  });
  await svc.dispatch('system.activate', { licenseKey: 'GOOD-KEY' });
  token = await loginAs('admin');
});
afterEach(() => { svc.close(); fs.rmSync(dir, { recursive: true, force: true }); });

// ---------------------------------------------------------------------------
describe('C1: LAN idempotency cache requires auth and is scoped', () => {
  it('never caches auth.login: replaying the key with a wrong password fails', async () => {
    const login = await svc.dispatchFromLan('auth.login',
      { username: 'admin', password: 'secret1234', _idem: 'probe-login-1' }, '192.168.1.50') as Any;
    expect(login.token).toMatch(/^[0-9a-f]{64}$/);
    await expect(svc.dispatchFromLan('auth.login',
      { username: 'admin', password: 'wrong-password', _idem: 'probe-login-1' }, '192.168.1.99'))
      .rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    const cached = db().prepare('SELECT COUNT(*) AS n FROM idempotency_keys').get() as Any;
    expect(Number(cached.n)).toBe(0);
    const rows = db().prepare('SELECT response FROM idempotency_keys').all() as Any[];
    expect(JSON.stringify(rows)).not.toContain(login.token);
  });

  it('unauthenticated / forbidden replay of a mutating key is rejected, not served', async () => {
    const p = await makeProduct('IdemItem');
    const params = {
      _token: token, _idem: 'order-key-1', allowDuplicate: true,
      customer: { name: 'LAN', phone: '0178' },
      items: [{ productId: p.id, qty: 1, unitPricePaisa: 1000 }],
    };
    const first = await svc.dispatchFromLan('orders.create', params, '192.168.1.50') as Any;
    // Same user + same payload: idempotent replay returns the same order.
    const replay = await svc.dispatchFromLan('orders.create', params, '192.168.1.50') as Any;
    expect(replay.id).toBe(first.id);
    // No token at all: must not be served from cache.
    await expect(svc.dispatchFromLan('orders.create',
      { ...params, _token: undefined }, '192.168.1.99'))
      .rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    // A user without orders.create: forbidden before cache lookup.
    await makeRole('NoOrders', { dashboard: ['view'] });
    const weak = await makeUser('weak', 'NoOrders');
    await expect(svc.dispatchFromLan('orders.create',
      { ...params, _token: weak }, '192.168.1.99'))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    const orders = await call('orders.list', {});
    expect(orders.total).toBe(1);
  });

  it('scope is per-user, key reuse with a different payload conflicts, entries expire', async () => {
    const p = await makeProduct('ScopeItem');
    const base = {
      _idem: 'shared-key', allowDuplicate: true,
      customer: { name: 'A', phone: '0171' },
      items: [{ productId: p.id, qty: 1, unitPricePaisa: 1000 }],
    };
    const first = await svc.dispatchFromLan('orders.create',
      { ...base, _token: token }, '192.168.1.50') as Any;
    // Different user, same key + payload: executes independently.
    const other = await makeUser('manager1', 'Manager');
    const second = await svc.dispatchFromLan('orders.create',
      { ...base, _token: other }, '192.168.1.51') as Any;
    expect(second.id).not.toBe(first.id);
    // Same user + key, different payload: conflict, no execution.
    await expect(svc.dispatchFromLan('orders.create',
      { ...base, _token: token, items: [{ productId: p.id, qty: 2, unitPricePaisa: 1000 }] },
      '192.168.1.50')).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    // Expired entry is not served: replay executes again.
    db().prepare("UPDATE idempotency_keys SET expires_at = '2000-01-01T00:00:00.000Z'").run();
    const third = await svc.dispatchFromLan('orders.create',
      { ...base, _token: token }, '192.168.1.50') as Any;
    expect(third.id).not.toBe(first.id);
    const orders = await call('orders.list', {});
    expect(orders.total).toBe(3);
  });
});

// ---------------------------------------------------------------------------
describe('H2: permission map fails closed', () => {
  it('Accountant (purchases.view only) cannot pay a supplier', async () => {
    const p = await makeProduct('PayItem', 0);
    const purchase = await call('purchases.create', {
      items: [{ productId: p.id, qty: 2, unitCostPaisa: 1000 }], paidPaisa: 0,
    });
    const accountant = await makeUser('acct', 'Accountant');
    await expect(call('purchases.pay', { id: purchase.id, amountPaisa: 500 }, accountant))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call('purchases.payment', { id: purchase.id, amountPaisa: 500 }, accountant))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    // A role with purchases.edit can pay.
    const manager = await makeUser('mgr', 'Manager');
    const paid = await call('purchases.pay', { id: purchase.id, amountPaisa: 500 }, manager);
    expect(Number(paid.paid_paisa ?? paid.paidPaisa)).toBe(500);
  });

  it('unmapped methods are rejected, never defaulted to view', async () => {
    for (const method of ['purchases.refund', 'orders.void', 'settings.reset', 'backup.delete']) {
      await expect(call(method, {}), method).rejects.toMatchObject({ code: 'UNKNOWN_METHOD' });
    }
  });
});

// ---------------------------------------------------------------------------
describe('H3: CSV import checks the actual entity permission', () => {
  it('products-only role cannot import customers/suppliers', async () => {
    await makeRole('ProdOnly', { products: ['view', 'create'] });
    const t = await makeUser('prodonly', 'ProdOnly');
    await expect(call('import.csv',
      { entity: 'customers', csv: 'name,phone\nSneaky,01700000001\n' }, t))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call('import.csv',
      { entity: 'suppliers', csv: 'name,phone\nSneaky,01700000001\n' }, t))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    const ok = await call('import.csv',
      { entity: 'products', csv: 'name,sku,sellingPrice\nImported,IMP-9,150\n' }, t);
    expect(ok.created).toBe(1);
  });

  it('opening stock via import requires inventory.edit', async () => {
    await makeRole('ProdNoInv', { products: ['view', 'create'] });
    const t = await makeUser('prodnoinv', 'ProdNoInv');
    await expect(call('import.csv',
      { entity: 'products', csv: 'name,sku,sellingPrice,currentStock\nStocked,STK-1,150,5\n' }, t))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

// ---------------------------------------------------------------------------
describe('H4: no privilege escalation via users/roles admin', () => {
  it('users.create-only role cannot mint an Owner or an all-powerful role', async () => {
    await makeRole('UserMaker', { users: ['view', 'create'] });
    const t = await makeUser('maker', 'UserMaker');
    await expect(call('users.create',
      { data: { username: 'evil', password: 'secret1234', roleName: 'Owner' } }, t))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call('users.create',
      { data: { username: 'evil2', password: 'secret1234', roleName: 'Administrator' } }, t))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call('roles.create',
      { data: { name: 'GodMode', permissions: { settings: ['manage'], users: ['manage'] } } }, t))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call('roles.create',
      { data: { name: 'Owner', permissions: {} } }, t))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    // Within its own permissions is fine.
    const ok = await call('roles.create',
      { data: { name: 'MakerSub', permissions: { users: ['view'] } } }, t);
    expect(ok.name).toBe('MakerSub');
  });

  it('users.edit cannot reset the Owner password, edit Owner, or self-promote', async () => {
    await makeRole('UserEditor', { users: ['view', 'edit'] });
    const created = await call('users.create',
      { data: { username: 'editor', password: 'secret1234', name: 'Ed', roleName: 'UserEditor' } });
    const t = await loginAs('editor');
    const users = await call('users.list') as Any[];
    const owner = users.find((u) => u.username === 'admin') as Any;
    await expect(call('users.update', { id: owner.id, data: { password: 'pwned123' } }, t))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call('users.update', { id: owner.id, data: { active: false } }, t))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call('users.update', { id: created.id, data: { roleName: 'Owner' } }, t))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call('users.delete', { id: owner.id }, t))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    // Owner password untouched.
    await expect(loginAs('admin')).resolves.toMatch(/^[0-9a-f]{64}$/);
  });

  it('Owner bypass follows the is_owner flag, not the role name', async () => {
    // A role literally named like an owner variant with no flag/permissions
    // gets no bypass (inserted directly, bypassing the reserved-name guard).
    db().prepare(
      "INSERT INTO roles(id,name,permissions,is_system,is_owner,created_at) VALUES('r-fake','Owner ', '{}',0,0,?)",
    ).run(new Date().toISOString());
    db().prepare(
      `INSERT INTO users(id,username,password_hash,name,role_id,active,created_at)
       SELECT 'u-fake','fakeowner',password_hash,'Fake','r-fake',1,? FROM users WHERE username='admin'`,
    ).run(new Date().toISOString());
    const fake = await loginAs('fakeowner');
    await expect(call('dashboard.summary', {}, fake)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    // Renaming the real Owner role in the DB does not remove the bypass.
    db().prepare("UPDATE roles SET name = 'Boss' WHERE is_owner = 1").run();
    await expect(call('dashboard.summary', {})).resolves.toBeTruthy();
    const me = await call('auth.me');
    expect(me.isOwner).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe('M1: settings.update allowlist', () => {
  it('rejects licensing/internal/arbitrary keys, accepts allowlisted ones', async () => {
    for (const key of ['bound_business_id', 'license_payload', 'license_key',
      'evil_key', 'lan_host_port', 'order_seq', 'customer_seq',
      'autoBackupLastRunAt', 'autoBackupLastError']) {
      await expect(call('settings.update', { data: { [key]: 'x' } }), key)
        .rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
    const bound = db().prepare("SELECT value FROM settings WHERE key='bound_business_id'").get() as Any;
    expect(String(bound.value)).toBe('biz-sec'); // untouched, raw format intact
    const ok = await call('settings.update', { data: { currency: 'BDT', printFooter: 'Thanks!' } });
    expect(ok.currency).toBe('BDT');
    expect(ok.printFooter).toBe('Thanks!');
    expect(ok.bound_business_id).toBeUndefined();
    expect(ok.license_payload).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
describe('M2: system.status over LAN does not leak identity', () => {
  it('unauthenticated LAN status is minimal; local status keeps activation data', async () => {
    const lan = await svc.dispatchFromLan('system.status', {}, '192.168.1.99') as Any;
    expect(lan.licensed).toBe(true);
    expect(lan.business).toBeUndefined();
    expect(lan.license).toBeUndefined();
    expect(lan.deviceId).toBeUndefined();
    expect(lan.deviceComponents).toBeUndefined();
    expect(JSON.stringify(lan)).not.toContain('biz-sec');
    // Authenticated LAN caller gets business + license summary, still no device data.
    const lanAuth = await svc.dispatchFromLan('system.status', { _token: token }, '192.168.1.50') as Any;
    expect(lanAuth.business.name).toBe('Sec Shop');
    expect(lanAuth.license.businessName).toBe('Sec Shop');
    expect(lanAuth.deviceId).toBeUndefined();
    expect(lanAuth.deviceComponents).toBeUndefined();
    // Local renderer status still carries the device token for activation.
    const local = await svc.dispatch('system.status', {}) as Any;
    expect(local.deviceId).toContain('ZDEV1.');
    expect(local.business.name).toBe('Sec Shop');
    expect(local.deviceComponents).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
describe('M7: CSV export formula injection', () => {
  it('neutralises leading = + - @ tab CR in string cells, keeps numbers', () => {
    const csv = toCsv(['name', 'amount'], [
      { name: '=2+5', amount: -500 },
      { name: '@SUM(1+1)', amount: 100 },
      { name: '+cmd', amount: 0 },
      { name: '-cmd', amount: 0 },
      { name: '\t=cmd', amount: 0 },
      { name: '  =cmd', amount: 0 },
      { name: 'Normal Name', amount: -1 },
    ]);
    expect(csv).toContain("'=2+5");
    expect(csv).toContain("'@SUM(1+1)");
    expect(csv).toContain("'+cmd");
    expect(csv).toContain("'-cmd");
    expect(csv).toContain("'  =cmd");
    expect(csv).toContain(',-500'); // genuine negative number untouched
    expect(csv).toContain('Normal Name,-1');
    expect(csv).not.toMatch(/(^|,)=2\+5/m);
  });

  it('orders.exportCsv escapes a formula customer name', async () => {
    const p = await makeProduct('CsvItem');
    await call('orders.create', {
      customer: { name: '@SUM(1+1)', phone: '0172' },
      items: [{ productId: p.id, qty: 1, unitPricePaisa: 1000 }], allowDuplicate: true,
    });
    const out = await call('orders.exportCsv', {});
    expect(out.csv).toContain("'@SUM(1+1)");
  });
});

// ---------------------------------------------------------------------------
describe('M5: no runtime env override of the license public key', () => {
  it('ZORVIAN_LICENSE_PUBLIC_KEY_PEM at runtime is ignored', () => {
    const { publicKeyPem, privateKeyPem } = generateKeyPair();
    const prev = process.env.ZORVIAN_LICENSE_PUBLIC_KEY_PEM;
    process.env.ZORVIAN_LICENSE_PUBLIC_KEY_PEM = publicKeyPem;
    try {
      expect(getEmbeddedPublicKeyPem()).not.toBe(publicKeyPem);
      // A license minted with the attacker's own keypair must not verify.
      const key = generateLicense(PAYLOAD, privateKeyPem);
      const res = verifyLicense(key, { fingerprint: FP, components: { a: '1', b: '2' } });
      expect(res.valid).toBe(false);
    } finally {
      if (prev === undefined) delete process.env.ZORVIAN_LICENSE_PUBLIC_KEY_PEM;
      else process.env.ZORVIAN_LICENSE_PUBLIC_KEY_PEM = prev;
    }
  });
});

// ---------------------------------------------------------------------------
describe('M3: login rate limiting', () => {
  it('5 failures lock that username+source; other sources still work', async () => {
    for (let i = 0; i < 5; i++) {
      await expect(svc.dispatchFromLan('auth.login',
        { username: 'admin', password: 'bad-password' }, '192.168.1.99'))
        .rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    }
    // Even the correct password is refused from the locked source.
    await expect(svc.dispatchFromLan('auth.login',
      { username: 'admin', password: 'secret1234' }, '192.168.1.99'))
      .rejects.toMatchObject({ code: 'LOGIN_LOCKED' });
    // Local sign-in is unaffected (attacker cannot lock out the host PC).
    await expect(loginAs('admin')).resolves.toMatch(/^[0-9a-f]{64}$/);
    const audit = await call('audit.list', { limit: 100 }) as Any[];
    expect(audit.map((a) => a.action)).toContain('auth.login.locked');
  });

  it('a successful login resets the failure counter', async () => {
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < 4; i++) {
        await expect(svc.dispatch('auth.login', { username: 'admin', password: 'bad-password' }))
          .rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
      }
      await expect(loginAs('admin')).resolves.toMatch(/^[0-9a-f]{64}$/);
    }
  });
});

// ---------------------------------------------------------------------------
describe('H5: backups are host-local and carry no live sessions', () => {
  it('backup.create over LAN is refused', async () => {
    await expect(svc.dispatchFromLan('backup.create',
      { _token: token, dir: path.join(dir, 'evil') }, '192.168.1.99'))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(fs.existsSync(path.join(dir, 'evil'))).toBe(false);
  });

  it('backup file contains no session tokens', async () => {
    const backup = await call('backup.create', {});
    const bytes = fs.readFileSync(backup.path);
    expect(bytes.includes(Buffer.from(token))).toBe(false);
    const copy = new DatabaseSync(backup.path, { readOnly: true });
    try {
      const sessions = copy.prepare('SELECT COUNT(*) AS n FROM sessions').get() as Any;
      const idem = copy.prepare('SELECT COUNT(*) AS n FROM idempotency_keys').get() as Any;
      expect(Number(sessions.n)).toBe(0);
      expect(Number(idem.n)).toBe(0);
    } finally { copy.close(); }
    // Live session still works (only the copy was purged).
    await expect(call('auth.me')).resolves.toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
describe('H6: restore verification', () => {
  it('refuses a known backup whose contents no longer match its SHA-256', async () => {
    await makeProduct('ShaItem');
    const backup = await call('backup.create', {});
    // Tamper with the recorded backup file in place.
    const copy = new DatabaseSync(backup.path);
    copy.prepare("UPDATE products SET name = 'Tampered' WHERE name = 'ShaItem'").run();
    copy.close();
    await expect(call('backup.restore', { path: backup.path, confirm: true }))
      .rejects.toThrow(/SHA-256/);
    const list = await call('products.list', { search: 'ShaItem' });
    expect(list.total).toBe(1);
  });

  it('refuses a crafted database with only an orders table', async () => {
    const crafted = path.join(dir, 'crafted.db');
    const c = new DatabaseSync(crafted);
    c.exec('CREATE TABLE orders (id TEXT PRIMARY KEY); PRAGMA user_version = 1;');
    c.close();
    await expect(call('backup.restore', { path: crafted, confirm: true }))
      .rejects.toThrow(/verification failed/);
  });

  it('restore purges planted sessions and preserves the license binding', async () => {
    await makeProduct('RestoreItem');
    const backup = await call('backup.create', {});
    // Attacker copies the backup and plants a session + license reset.
    const planted = path.join(dir, 'planted.db');
    fs.copyFileSync(backup.path, planted);
    const copy = new DatabaseSync(planted);
    const admin = copy.prepare("SELECT id FROM users WHERE username='admin'").get() as Any;
    copy.prepare(
      'INSERT INTO sessions(token,user_id,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?)',
    ).run('f'.repeat(64), admin.id, new Date().toISOString(),
      new Date(Date.now() + 3600_000).toISOString(), new Date().toISOString());
    copy.prepare("UPDATE settings SET value = 'attacker-biz' WHERE key = 'bound_business_id'").run();
    copy.close();

    const restored = await call('backup.restore', { path: planted, confirm: true });
    expect(restored.ok).toBe(true);
    // Planted session is dead; licensing binding is this installation's.
    await expect(call('auth.me', {}, 'f'.repeat(64)))
      .rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    const bound = db().prepare("SELECT value FROM settings WHERE key='bound_business_id'").get() as Any;
    expect(String(bound.value)).toBe('biz-sec');
    const status = await svc.dispatch('system.status', {}) as Any;
    expect(status.licensed).toBe(true);
    // Sidecar restore audit exists outside the DB.
    expect(fs.existsSync(path.join(dir, 'restore-audit.log'))).toBe(true);
  });
});
