/**
 * Security + QA hardening tests (see docs/SECURITY_REVIEW.md).
 * These assert the *correct* expected behaviour of the current implementation
 * for the highest-value verifiable surfaces: authentication, RBAC denial,
 * license tamper/expiry/device rejection, print HTML escaping, CSV quoting,
 * SQL-injection resistance, backup integrity failure detection, LAN host
 * method blocklist, session invalidation, secret non-disclosure and audit
 * logging. Known weaknesses that would fail such a test are documented in
 * SECURITY_REVIEW.md instead of being codified here.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ZorvianService } from '../src/main/service';
import { generateKeyPair, generateLicense, verifyLicense } from '../src/main/licensing';
import { renderPrintHtml } from '../src/main/print';
import { toCsv, parseCsv, escapeHtml, hashPassword, verifyPassword } from '../src/main/helpers';
import type { LicensePayload } from '../src/shared/types';

const FP = 'a'.repeat(64);
const PAYLOAD: LicensePayload = {
  v: 1, licenseId: 'lic-qa', businessId: 'biz-qa', businessName: 'QA Shop',
  ownerName: 'Owner', deviceFingerprint: FP, type: 'lifetime',
  issuedAt: new Date().toISOString(), expiresAt: null,
};

let dir: string;
let svc: ZorvianService;
let token: string;

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const call = (method: string, params: Any = {}, tok: string = token): Promise<Any> =>
  svc.dispatch(method, { ...params, _token: tok }) as Promise<Any>;

async function makeService(): Promise<ZorvianService> {
  const s = new ZorvianService({
    dbPath: path.join(dir, 'test.db'), dataDir: dir, version: '0.1.0-test',
    verifyLicense: (key) => key === 'GOOD-KEY'
      ? { valid: true, payload: PAYLOAD } : { valid: false, reason: 'bad key' },
    getFingerprint: async () => ({ fingerprint: FP, components: { a: '1', b: '2' } }),
    encodeDeviceId: (d) => `ZDEV1.${d.fingerprint}`,
    formatDeviceId: (fp) => fp.toUpperCase(),
    isUsingDevelopmentPublicKey: () => true,
  });
  await s.dispatch('system.setupBusiness', {
    businessName: 'QA Shop', ownerName: 'Owner', phone: '01700000000',
    adminUsername: 'admin', adminPassword: 'secret1234',
  });
  await s.dispatch('system.activate', { licenseKey: 'GOOD-KEY' });
  const login = await s.dispatch('auth.login', { username: 'admin', password: 'secret1234' }) as Any;
  token = login.token;
  return s;
}

async function loginAs(username: string, password = 'secret1234'): Promise<string> {
  const login = await svc.dispatch('auth.login', { username, password }) as Any;
  return login.token as string;
}

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvian-qa-'));
  svc = await makeService();
});
afterEach(() => { svc.close(); fs.rmSync(dir, { recursive: true, force: true }); });

// ---------------------------------------------------------------------------
describe('authentication & sessions', () => {
  it('rejects missing, bogus and non-string tokens on protected methods', async () => {
    await expect(svc.dispatch('dashboard.summary', {})).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(svc.dispatch('users.list', { _token: 'deadbeef'.repeat(8) }))
      .rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(svc.dispatch('orders.list', { _token: 12345 })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(svc.dispatch('settings.get', { _token: '' })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('issues a 256-bit hex session token and never returns the password hash', async () => {
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    const me = await call('auth.me');
    expect(me.username).toBe('admin');
    expect(JSON.stringify(me)).not.toContain('password');
    const users = await call('users.list');
    expect(JSON.stringify(users)).not.toContain('password_hash');
    expect(JSON.stringify(users)).not.toContain('scrypt:');
  });

  it('stores salted scrypt password hashes, never plaintext', async () => {
    await call('users.create', { data: { username: 'second', password: 'secret1234', name: 'Two', roleName: 'Manager' } });
    const rows = (svc as Any).db
      .prepare('SELECT username, password_hash FROM users ORDER BY username').all() as Any[];
    for (const r of rows) {
      expect(String(r.password_hash)).toMatch(/^scrypt:32768:8:1:[0-9a-f]{32}:[0-9a-f]{128}$/); // M4: params stored
      expect(String(r.password_hash)).not.toContain('secret1234');
    }
    // Same password, different salts => different stored hashes.
    expect(rows[0].password_hash).not.toBe(rows[1].password_hash);
    // Helper-level roundtrip + wrong password.
    const h = hashPassword('correct horse');
    expect(verifyPassword('correct horse', h)).toBe(true);
    expect(verifyPassword('wrong horse', h)).toBe(false);
    expect(verifyPassword('correct horse', 'garbage')).toBe(false);
  });

  it('gives the same generic error for unknown user and wrong password', async () => {
    const e1 = await svc.dispatch('auth.login', { username: 'admin', password: 'nope-nope' })
      .catch((e: Error) => e.message);
    const e2 = await svc.dispatch('auth.login', { username: 'ghost', password: 'nope-nope' })
      .catch((e: Error) => e.message);
    expect(e1).toBe('Invalid username or password.');
    expect(e2).toBe(e1);
  });

  it('logout invalidates the session immediately', async () => {
    const t = await loginAs('admin');
    await expect(call('auth.me', {}, t)).resolves.toBeTruthy();
    await call('auth.logout', {}, t);
    await expect(call('auth.me', {}, t)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('expired sessions are rejected and deleted', async () => {
    const t = await loginAs('admin');
    // Sessions store only the SHA-256 hash of the token (M9).
    const { createHash } = await import('node:crypto');
    const tokenHash = createHash('sha256').update(t).digest('hex');
    (svc as Any).db.prepare("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z' WHERE token = ?").run(tokenHash);
    await expect(call('auth.me', {}, t)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    const left = (svc as Any).db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE token = ?').get(tokenHash) as Any;
    expect(Number(left.n)).toBe(0);
  });

  it('changePassword requires the current password and kills other sessions', async () => {
    const other = await loginAs('admin');
    await expect(call('auth.changePassword', { currentPassword: 'wrong', newPassword: 'newpass123' }))
      .rejects.toThrow(/Current password is incorrect/);
    await call('auth.changePassword', { currentPassword: 'secret1234', newPassword: 'newpass123' });
    await expect(call('auth.me', {}, other)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(call('auth.me')).resolves.toBeTruthy(); // current session survives
    await expect(svc.dispatch('auth.login', { username: 'admin', password: 'secret1234' }))
      .rejects.toThrow(/Invalid username or password/);
    await expect(loginAs('admin', 'newpass123')).resolves.toMatch(/^[0-9a-f]{64}$/);
  });

  it('disabled users cannot sign in and live sessions stop working', async () => {
    const created = await call('users.create', {
      data: { username: 'staff', password: 'secret1234', name: 'Staff', roleName: 'Manager' },
    });
    const t = await loginAs('staff');
    await call('users.update', { id: created.id, data: { active: false } });
    await expect(call('auth.me', {}, t)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(svc.dispatch('auth.login', { username: 'staff', password: 'secret1234' }))
      .rejects.toThrow(/disabled/);
  });
});

// ---------------------------------------------------------------------------
describe('RBAC denial on sensitive methods (server-side)', () => {
  it('a minimal custom role is denied admin/finance/export/backup methods', async () => {
    await call('roles.create', {
      data: { name: 'QA Minimal', permissions: { dashboard: ['view'], orders: ['view'] } },
    });
    const created = await call('users.create', {
      data: { username: 'minimal', password: 'secret1234', name: 'Min', roleName: 'QA Minimal' },
    });
    expect(created.roleName).toBe('QA Minimal');
    const t = await loginAs('minimal');
    await expect(call('dashboard.summary', {}, t)).resolves.toBeTruthy();
    await expect(call('orders.list', {}, t)).resolves.toBeTruthy();

    const denied: [string, Any][] = [
      ['users.list', {}], ['users.create', { data: { username: 'x', password: 'secret1234' } }],
      ['roles.create', { data: { name: 'Evil', permissions: {} } }],
      ['roles.list', {}], ['audit.list', {}],
      ['settings.get', {}], ['settings.update', { data: { currency: 'USD' } }],
      ['backup.create', {}], ['backup.list', {}],
      ['backup.restore', { path: '/tmp/x.db', confirm: true }],
      ['lan.startHost', { port: 0 }], ['lan.connect', { url: 'http://127.0.0.1:1' }],
      ['reports.run', { name: 'profit-loss' }], ['reports.exportCsv', { name: 'sales' }],
      ['orders.exportCsv', {}], ['orders.create', { items: [] }],
      ['print.render', { kind: 'a4-invoice', orderId: 'x' }],
      ['import.csv', { entity: 'products', csv: 'name\nX\n' }],
      ['payments.create', { direction: 'out', amountPaisa: 100 }],
      ['expenses.create', { amountPaisa: 100 }],
      ['inventory.adjust', { productId: 'x', delta: -1 }],
      ['products.create', { data: { name: 'X' } }],
      ['products.delete', { id: 'x' }],
      ['settlements.create', { courierId: 'x', amountPaisa: 1, shipmentIds: ['y'] }],
      ['returns.create', { orderId: 'x', items: [] }],
    ];
    for (const [method, params] of denied) {
      await expect(call(method, params, t), method).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
  });

  it('seed Warehouse Staff cannot reach users, settings, backup or reports export', async () => {
    await call('users.create', {
      data: { username: 'wh', password: 'secret1234', name: 'WH', roleName: 'Warehouse Staff' },
    });
    const t = await loginAs('wh');
    for (const method of ['users.list', 'settings.update', 'backup.create', 'audit.list']) {
      await expect(call(method, { data: {} }, t), method).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
    await expect(call('reports.exportCsv', { name: 'sales' }, t))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('unknown methods are rejected, not silently allowed', async () => {
    await expect(call('system.exec', { cmd: 'id' })).rejects.toMatchObject({ code: 'UNKNOWN_METHOD' });
    await expect(call('db.query', { sql: 'SELECT 1' })).rejects.toMatchObject({ code: 'UNKNOWN_METHOD' });
    await expect(call('users.promote', { id: 'x' })).rejects.toMatchObject({ code: 'UNKNOWN_METHOD' });
  });

  it('settings.get never discloses the stored license key', async () => {
    const settings = await call('settings.get');
    expect(settings.license_key).toBeUndefined();
    expect(settings.license_payload).toBeUndefined();
    expect(JSON.stringify(settings)).not.toContain('GOOD-KEY');
  });

  it('generic CRUD ignores id / stock / balance mass-assignment', async () => {
    const p = await call('products.create', {
      data: {
        id: 'attacker-chosen-id', name: 'MassAssign', sku: 'MA-1',
        purchasePricePaisa: 100, sellingPricePaisa: 200,
        currentStock: 3, reservedStock: 999, deletedAt: '2000-01-01',
      },
    });
    expect(p.id).not.toBe('attacker-chosen-id');
    expect(p.current_stock).toBe(3);
    expect(p.reserved_stock).toBe(0);
    expect(p.deleted_at ?? null).toBeNull();

    const acct = await call('accounts.create', {
      data: { name: 'QA Bank', type: 'bank', openingBalancePaisa: 5000, balancePaisa: 999999999 },
    });
    expect(acct.balance_paisa).toBe(5000);
  });
});

// ---------------------------------------------------------------------------
describe('license gate (real Ed25519 verification)', () => {
  const keys = generateKeyPair();
  const otherKeys = generateKeyPair();
  const device = { fingerprint: FP, components: { systemUuid: 'c'.repeat(64), biosSerial: 'd'.repeat(64) } };
  const base = {
    businessId: 'biz-qa', businessName: 'QA Shop', ownerName: 'Owner',
    deviceFingerprint: FP, deviceComponents: device.components,
  };

  it('accepts a genuine lifetime license for this device', () => {
    const key = generateLicense({ ...base, type: 'lifetime' }, keys.privateKeyPem);
    const res = verifyLicense(key, device, { publicKeyPem: keys.publicKeyPem });
    expect(res.valid).toBe(true);
    expect(res.payload?.businessId).toBe('biz-qa');
  });

  it('rejects a tampered payload (business/device swapped after signing)', () => {
    const key = generateLicense({ ...base, type: 'lifetime' }, keys.privateKeyPem);
    const [, payloadB64, sig] = key.split('.');
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as Any;
    payload.businessName = 'Attacker Shop';
    payload.deviceFingerprint = 'b'.repeat(64);
    const forged = `ZORV1.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${sig}`;
    const res = verifyLicense(forged, device, { publicKeyPem: keys.publicKeyPem });
    expect(res.valid).toBe(false);
    expect(res.reason).toMatch(/signature/i);
  });

  it('rejects a license signed by a different (attacker) keypair', () => {
    const key = generateLicense({ ...base, type: 'lifetime' }, otherKeys.privateKeyPem);
    expect(verifyLicense(key, device, { publicKeyPem: keys.publicKeyPem }).valid).toBe(false);
  });

  it('rejects expired term licenses and accepts unexpired ones', () => {
    const expired = generateLicense(
      { ...base, type: 'term', expiresAt: new Date(Date.now() + 60_000).toISOString() },
      keys.privateKeyPem,
    );
    const later = new Date(Date.now() + 120_000);
    expect(verifyLicense(expired, device, { publicKeyPem: keys.publicKeyPem, now: later }).valid).toBe(false);
    expect(verifyLicense(expired, device, { publicKeyPem: keys.publicKeyPem }).valid).toBe(true);
  });

  it('rejects a license issued for a different device', () => {
    const key = generateLicense(
      { ...base, type: 'lifetime', deviceFingerprint: 'b'.repeat(64), deviceComponents: undefined },
      keys.privateKeyPem,
    );
    const res = verifyLicense(key, device, { publicKeyPem: keys.publicKeyPem });
    expect(res.valid).toBe(false);
    expect(res.reason).toMatch(/different device/);
  });

  it('rejects garbage / truncated license keys', () => {
    for (const bad of ['', 'hello', 'ZORV1.onlytwo', 'ZORV1.!!!.@@@', 'ZORV2.x.y']) {
      expect(verifyLicense(bad, device, { publicKeyPem: keys.publicKeyPem }).valid).toBe(false);
    }
  });

  it('service blocks every non-public method while unlicensed', async () => {
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvian-qa-unlic-'));
    const s2 = new ZorvianService({
      dbPath: path.join(dir2, 't.db'), dataDir: dir2,
      verifyLicense: (key, dev) => verifyLicense(key, dev, { publicKeyPem: keys.publicKeyPem }),
      getFingerprint: async () => device,
    });
    try {
      await s2.dispatch('system.setupBusiness', {
        businessName: 'QA Shop', ownerName: 'Owner',
        adminUsername: 'admin', adminPassword: 'secret1234',
      });
      await expect(s2.dispatch('auth.login', { username: 'admin', password: 'secret1234' }))
        .rejects.toMatchObject({ code: 'UNLICENSED' });
      await expect(s2.dispatch('dashboard.summary', {})).rejects.toMatchObject({ code: 'UNLICENSED' });
      await expect(s2.dispatch('system.activate', { licenseKey: 'ZORV1.forged.key' }))
        .rejects.toMatchObject({ code: 'INVALID_LICENSE' });
      // Genuine key activates, then login works.
      const good = generateLicense({ ...base, type: 'lifetime' }, keys.privateKeyPem);
      const status = await s2.dispatch('system.activate', { licenseKey: good }) as Any;
      expect(status.licensed).toBe(true);
      await expect(s2.dispatch('auth.login', { username: 'admin', password: 'secret1234' }))
        .resolves.toBeTruthy();
    } finally {
      s2.close(); fs.rmSync(dir2, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
describe('print HTML injection', () => {
  const evil = '<script>alert(1)</script><img src=x onerror="alert(2)">';
  const order: Any = {
    code: 'ORD-1', tracking_id: '"><svg onload=alert(3)>', phone: '0170', alt_phone: null,
    address: evil, total_paisa: 10000, paid_paisa: 0, advance_paisa: 0,
    delivery_charge_paisa: 6000, subtotal_paisa: 4000, discount_paisa: 0,
    date: '2026-12-21', instructions: evil, notes: evil, customer_name: evil,
  };
  const items: Any[] = [{
    product_name: evil, qty: 1, unit_price_paisa: 4000, discount_paisa: 0, total_paisa: 4000,
  }];
  const business: Any = { name: evil, phone: '01', address: evil, email: evil, logo: '' };
  const customer: Any = { name: evil, address: evil };
  const courier: Any = { name: evil };
  const settings = { printHeader: evil, printFooter: evil, returnPolicy: evil };

  it('escapes user data in every print format', async () => {
    for (const kind of ['thermal58', 'thermal80', 'a4-slip', 'a4-invoice'] as const) {
      const html = await renderPrintHtml(kind, order, items, business, settings, customer, courier);
      expect(html, kind).not.toContain('<script>alert(1)</script>');
      expect(html, kind).not.toContain('<img src=x onerror=');
      expect(html, kind).not.toContain('"><svg onload=');
      expect(html, kind).toContain('&lt;script&gt;');
      expect(html, kind).toContain('&quot;');
    }
  });

  it('escapeHtml covers all five metacharacters', () => {
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;');
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(42)).toBe('42');
  });

  it('service print.render escapes stored product/customer names', async () => {
    const p = await call('products.create', {
      data: { name: evil, sku: 'EVIL-1', purchasePricePaisa: 100, sellingPricePaisa: 200, currentStock: 2 },
    });
    const order2 = await call('orders.create', {
      customer: { name: evil, phone: '01799999999', address: evil },
      items: [{ productId: p.id, qty: 1, unitPricePaisa: 200 }],
    });
    const out = await call('print.render', { kind: 'a4-invoice', orderId: order2.id });
    expect(out.html).not.toContain('<script>alert(1)</script>');
    expect(out.html).toContain('&lt;script&gt;');
  });
});

// ---------------------------------------------------------------------------
describe('CSV quoting & SQL injection resistance', () => {
  it('toCsv quotes commas, quotes and newlines (RFC4180)', () => {
    const csv = toCsv(['name', 'note'], [
      { name: 'a,b', note: 'say "hi"' },
      { name: 'line1\nline2', note: null },
      { name: 'plain', note: 42 },
    ]);
    expect(csv).toContain('"a,b","say ""hi"""');
    expect(csv).toContain('"line1\nline2",');
    expect(csv).toContain('plain,42');
    const roundtrip = parseCsv(csv);
    expect(roundtrip[0]).toEqual({ name: 'a,b', note: 'say "hi"' });
    expect(roundtrip[1].name).toBe('line1\nline2');
  });

  it('orders CSV export quotes hostile customer names', async () => {
    const p = await call('products.create', {
      data: { name: 'CsvItem', sku: 'CSV-1', purchasePricePaisa: 100, sellingPricePaisa: 200, currentStock: 2 },
    });
    await call('orders.create', {
      customer: { name: 'Doe, "John"', phone: '01711112222' },
      items: [{ productId: p.id, qty: 1, unitPricePaisa: 200 }],
    });
    const out = await call('orders.exportCsv', {});
    expect(out.csv).toContain('"Doe, ""John"""');
  });

  it('search strings are bound parameters, not SQL', async () => {
    await call('products.create', {
      data: { name: "Robert'); DROP TABLE products;--", sku: 'SQL-1', purchasePricePaisa: 1, sellingPricePaisa: 2, currentStock: 1 },
    });
    await call('products.create', {
      data: { name: 'Normal', sku: 'SQL-2', purchasePricePaisa: 1, sellingPricePaisa: 2, currentStock: 1 },
    });
    const injected = await call('products.list', { search: "' OR '1'='1" });
    expect(injected.total).toBe(0);
    const dropped = await call('products.list', { search: 'DROP TABLE' });
    expect(dropped.total).toBe(1); // table still exists, row stored literally
    const all = await call('products.list', {});
    expect(all.total).toBe(2);
    const orderSearch = await call('orders.list', { search: "' OR 1=1 --" });
    expect(orderSearch.total).toBe(0);
  });

  it('filter keys outside the column allowlist are ignored', async () => {
    await call('products.create', {
      data: { name: 'FilterItem', sku: 'FLT-1', purchasePricePaisa: 1, sellingPricePaisa: 2, currentStock: 1 },
    });
    const res = await call('products.list', {
      filters: { 'name = ? OR 1=1 --': 'x', 'id; DROP TABLE products': 'y' },
    });
    expect(res.total).toBe(1);
  });
});

// ---------------------------------------------------------------------------
describe('backup integrity', () => {
  it('restore requires explicit confirmation', async () => {
    const backup = await call('backup.create', {});
    await expect(call('backup.restore', { path: backup.path })).rejects.toThrow(/confirm/);
    await expect(call('backup.restore', { path: backup.path, confirm: 'yes' })).rejects.toThrow(/confirm/);
  });

  it('restore rejects missing and corrupted backup files without touching data', async () => {
    await call('products.create', {
      data: { name: 'KeepMe', sku: 'KEEP-1', purchasePricePaisa: 1, sellingPricePaisa: 2, currentStock: 1 },
    });
    await expect(call('backup.restore', { path: path.join(dir, 'nope.db'), confirm: true }))
      .rejects.toThrow(/verification failed/);

    const garbage = path.join(dir, 'garbage.db');
    fs.writeFileSync(garbage, Buffer.from('this is not a sqlite database at all'.repeat(64)));
    await expect(call('backup.restore', { path: garbage, confirm: true }))
      .rejects.toThrow(/verification failed/);

    const backup = await call('backup.create', {});
    const bytes = fs.readFileSync(backup.path);
    // Corrupt the SQLite header/page structure.
    bytes.fill(0xff, 100, 4096);
    const corrupted = path.join(dir, 'corrupted.db');
    fs.writeFileSync(corrupted, bytes);
    await expect(call('backup.restore', { path: corrupted, confirm: true }))
      .rejects.toThrow(/verification failed/);

    const list = await call('products.list', { search: 'KeepMe' });
    expect(list.total).toBe(1); // current data untouched by failed restores
  });

  it('backup.create records a sha256 and verified flag', async () => {
    const backup = await call('backup.create', {});
    expect(backup.verified).toBe(true);
    expect(backup.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(fs.existsSync(backup.path)).toBe(true);
    const list = await call('backup.list', {});
    expect(list[0].sha256).toBe(backup.sha256);
  });
});

// ---------------------------------------------------------------------------
describe('LAN host surface', () => {
  it('requires auth over HTTP and blocks host-only methods even for the owner', async () => {
    const host = await call('lan.startHost', { port: 0 });
    const url = `http://127.0.0.1:${host.port}/rpc`;
    const post = async (body: Any): Promise<{ status: number; json: Any }> => {
      const res = await fetch(url, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return { status: res.status, json: await res.json() as Any };
    };
    try {
      const health = await fetch(`http://127.0.0.1:${host.port}/health`);
      expect(health.status).toBe(200);

      const unauth = await post({ method: 'dashboard.summary', params: {} });
      expect(unauth.json.ok).toBe(false);
      expect(unauth.json.code).toBe('UNAUTHORIZED');

      const bogus = await post({ method: 'users.list', params: { _token: 'f'.repeat(64) } });
      expect(bogus.json.ok).toBe(false);
      expect(bogus.json.code).toBe('UNAUTHORIZED');

      // Host-only methods are refused over LAN even with a valid owner token.
      for (const method of ['backup.restore', 'system.activate', 'system.setupBusiness', 'lan.stopHost']) {
        const res = await post({ method, params: { _token: token, path: '/tmp/x.db', confirm: true, licenseKey: 'x' } });
        expect(res.status, method).toBe(403);
        expect(res.json.ok, method).toBe(false);
      }

      const notFound = await fetch(`http://127.0.0.1:${host.port}/admin`);
      expect(notFound.status).toBe(404);

      // Authenticated read works over LAN with the same token/RBAC rules.
      const okRes = await post({ method: 'dashboard.summary', params: { _token: token } });
      expect(okRes.json.ok).toBe(true);
    } finally {
      await call('lan.stopHost', {});
    }
  });
});

// ---------------------------------------------------------------------------
describe('audit log', () => {
  it('records login, failed login, mutations and exports', async () => {
    await svc.dispatch('auth.login', { username: 'admin', password: 'bad-password' }).catch(() => undefined);
    await call('products.create', {
      data: { name: 'Audited', sku: 'AUD-1', purchasePricePaisa: 1, sellingPricePaisa: 2, currentStock: 1 },
    });
    await call('orders.exportCsv', {});
    const audit = await call('audit.list', { limit: 100 }) as Any[];
    const actions = audit.map((a) => a.action);
    expect(actions).toContain('auth.login');
    expect(actions).toContain('auth.login.failed');
    expect(actions).toContain('products.create');
    expect(actions).toContain('orders.exportCsv');
    const create = audit.find((a) => a.action === 'products.create');
    expect(create.username).toBe('admin');
    expect(create.created_at).toBeTruthy();
  });
});
