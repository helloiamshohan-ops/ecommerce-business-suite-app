/**
 * MERQO v0.3.0 Track 1 core: rebrand compatibility (MERQ1/ZORV1,
 * MDEV1/ZDEV1, MRQ/ZRV, merqo-/zorvian- backups), license-file parsing,
 * print geometry/brand, logo dimensions, schema v5 indexes, deep LAN.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ZorvianService } from '../src/main/service';
import {
  generateKeyPair, generateLicense, verifyLicense, parseLicense,
  extractLicenseKey, parseLicenseFileContent, LICENSE_PREFIX,
} from '../src/main/licensing';
import { encodeDeviceId, parseDeviceId } from '../src/main/fingerprint';
import {
  openDatabase, SCHEMA_VERSION, trackingSearchTerms,
  legacyInternalTrackingIdForOrderCode,
} from '../src/main/db';
import { renderPrintHtml, renderBarcodeLabelsHtml, brandMarkSvg } from '../src/main/print';
import { logoImageInfo } from '../src/main/branding';
import type { LicensePayload } from '../src/shared/types';

const PAYLOAD: LicensePayload = {
  v: 1, licenseId: 'lic-1', businessId: 'biz-1', businessName: 'Test Shop',
  ownerName: 'Owner', deviceFingerprint: 'fp-1', type: 'lifetime',
  issuedAt: new Date().toISOString(), expiresAt: null,
};

let dir: string;
let svc: ZorvianService;
let token: string;
const extraServices: ZorvianService[] = [];

function stubService(dbName: string, opts: Any = {}): ZorvianService {
  const s = new ZorvianService({
    dbPath: path.join(dir, dbName), dataDir: path.join(dir, dbName + '-data'),
    version: '0.3.0-test',
    verifyLicense: (key: string) => key === 'GOOD-KEY'
      ? { valid: true, payload: PAYLOAD } : { valid: false, reason: 'bad key' },
    getFingerprint: async () => ({ fingerprint: 'fp-1', components: {} }),
    encodeDeviceId: (d: Any) => encodeDeviceId(d),
    ...opts,
  });
  extraServices.push(s);
  return s;
}
async function setupAndLogin(s: ZorvianService, username = 'admin'): Promise<string> {
  await s.dispatch('system.setupBusiness', {
    businessName: 'Test Shop', ownerName: 'Owner', phone: '01700000000',
    adminUsername: username, adminPassword: 'secret1234',
  });
  await s.dispatch('system.activate', { licenseKey: 'GOOD-KEY' });
  const login = await s.dispatch('auth.login',
    { username, password: 'secret1234' }) as Any;
  return login.token as string;
}
const call = (method: string, params: Any = {}, tok: string = token): Promise<Any> =>
  svc.dispatch(method, { ...params, _token: tok }) as Promise<Any>;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'merqo-core-'));
  svc = stubService('test.db');
  token = await setupAndLogin(svc);
});
afterEach(() => {
  for (const s of extraServices.splice(0)) { try { s.close(); } catch { /* closed */ } }
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('MERQ1 licensing + legacy ZORV1', () => {
  const fp = 'a'.repeat(64);
  it('issues MERQ1, verifies legacy ZORV1 with the same key/signature', () => {
    const { publicKeyPem, privateKeyPem } = generateKeyPair();
    const key = generateLicense({
      businessId: 'biz-1', businessName: 'Test Shop', ownerName: 'Owner',
      deviceFingerprint: fp, type: 'lifetime',
    }, privateKeyPem);
    expect(LICENSE_PREFIX).toBe('MERQ1');
    expect(key.startsWith('MERQ1.')).toBe(true);
    expect(verifyLicense(key, fp, { publicKeyPem }).valid).toBe(true);
    // A pre-rebrand key is the identical signed payload under ZORV1.
    const legacy = 'ZORV1.' + key.split('.').slice(1).join('.');
    const res = verifyLicense(legacy, fp, { publicKeyPem });
    expect(res.valid).toBe(true);
    expect(res.payload?.businessId).toBe('biz-1');
    expect(parseLicense(legacy).prefix).toBe('ZORV1');
    expect(parseLicense(key).prefix).toBe('MERQ1');
    // Tampering still fails under either prefix.
    const sigStart = legacy.lastIndexOf('.') + 1;
    const flip = legacy[sigStart] === 'A' ? 'B' : 'A';
    const tampered = legacy.slice(0, sigStart) + flip + legacy.slice(sigStart + 1);
    expect(verifyLicense(tampered, fp, { publicKeyPem }).valid).toBe(false);
  });

  it('device token is MDEV1; legacy ZDEV1 parses identically', () => {
    const device = { fingerprint: fp, components: { systemUuid: 'b'.repeat(64) } };
    const tok = encodeDeviceId(device);
    expect(tok.startsWith('MDEV1.')).toBe(true);
    expect(parseDeviceId(tok)).toEqual(device);
    const legacy = 'ZDEV1.' + tok.split('.')[1];
    expect(parseDeviceId(legacy)).toEqual(device);
  });

  it('extracts keys from license file content (BOM/labels/JSON/wrapped)', () => {
    const { privateKeyPem } = generateKeyPair();
    const key = generateLicense({
      businessId: 'biz-1', businessName: 'Test Shop', ownerName: 'Owner',
      deviceFingerprint: fp, type: 'lifetime',
    }, privateKeyPem);
    expect(extractLicenseKey(key)).toBe(key);
    expect(extractLicenseKey(`\uFEFF  ${key}\n`)).toBe(key);
    expect(extractLicenseKey(
      `MERQO License\nBusiness: Test Shop\nLicense Key: ${key}\nKeep safe.`)).toBe(key);
    expect(extractLicenseKey(JSON.stringify({ licenseKey: key }))).toBe(key);
    expect(extractLicenseKey(JSON.stringify({ nested: { key } }))).toBe(key);
    const wrapped = key.replace(/(.{40})/g, '$1\n');
    expect(extractLicenseKey(wrapped)).toBe(key);
    const legacy = 'ZORV1.' + key.split('.').slice(1).join('.');
    expect(parseLicenseFileContent(`key=${legacy}`))
      .toMatchObject({ licenseKey: legacy, prefix: 'ZORV1', legacy: true });
    expect(extractLicenseKey('no key here')).toBeNull();
    expect(extractLicenseKey('')).toBeNull();
    expect(extractLicenseKey(null)).toBeNull();
  });

  it('license.parseFile previews pre-license; activate accepts file content', async () => {
    const { publicKeyPem, privateKeyPem } = generateKeyPair();
    const key = generateLicense({
      businessId: 'biz-9', businessName: 'File Shop', ownerName: 'Owner',
      deviceFingerprint: fp, type: 'lifetime',
    }, privateKeyPem);
    const s = stubService('file.db', {
      verifyLicense: (k: string, d: Any) => verifyLicense(k, d, { publicKeyPem }),
      getFingerprint: async () => ({ fingerprint: fp, components: {} }),
    });
    // Before setup/activation, no token:
    const parsed = await s.dispatch('license.parseFile', {
      content: JSON.stringify({ licenseKey: key }),
    }) as Any;
    expect(parsed).toMatchObject({
      licenseKey: key, prefix: 'MERQ1', legacy: false, valid: true,
    });
    expect(parsed.license.businessName).toBe('File Shop');
    await expect(s.dispatch('license.parseFile', { content: 'garbage' }))
      .rejects.toMatchObject({ code: 'INVALID_LICENSE_FILE' });
    // Activation straight from labelled file text:
    const status = await s.dispatch('system.activate', {
      content: `License Key:\n${key}\n`,
    }) as Any;
    expect(status.licensed).toBe(true);
    expect(status.deviceId.startsWith('MDEV1.')).toBe(true);
  }, 30000);
});

describe('MRQ tracking + legacy ZRV search', () => {
  it('search terms normalise prefixes and check digits', () => {
    expect(trackingSearchTerms('ZRV-00062-7')).toContain('MRQ-00062');
    expect(trackingSearchTerms('MRQ-00062-9')).toContain('ZRV-00062');
    expect(trackingSearchTerms('0171234')).toEqual(['0171234']);
    expect(legacyInternalTrackingIdForOrderCode('ORD-00062')).toBe('ZRV-00062-7');
  });

  it('new orders are MRQ; ZRV spelling finds them and vice versa', async () => {
    const product = await call('products.create', { data: {
      name: 'Widget', sku: 'SKU-MRQ', purchasePricePaisa: 100,
      sellingPricePaisa: 200, currentStock: 10 } });
    const order = await call('orders.create', {
      customer: { name: 'Cust', phone: '01711111111', address: 'Dhaka' },
      items: [{ productId: product.id, qty: 1, unitPricePaisa: 200 }],
    });
    expect(order.internal_tracking_id).toMatch(/^MRQ-\d{5}-\d$/);
    const legacySpelling = legacyInternalTrackingIdForOrderCode(order.code);
    const found = await call('orders.list', { search: legacySpelling });
    expect(found.rows.map((r: Any) => r.id)).toContain(order.id);
    // Simulate a pre-rebrand order keeping its ZRV id:
    svc.db.prepare('UPDATE orders SET internal_tracking_id = ? WHERE id = ?')
      .run(legacySpelling, order.id);
    const mrqSpelling = order.internal_tracking_id as string;
    const found2 = await call('orders.list', { search: mrqSpelling });
    expect(found2.rows.map((r: Any) => r.id)).toContain(order.id);
    const shipSearch = await call('courierShipments.list', { search: mrqSpelling });
    expect(Array.isArray(shipSearch.rows)).toBe(true);
  }, 30000);
});

describe('backup/export rebrand', () => {
  it('manual backup is merqo-*; legacy zorvian-* backup restores', async () => {
    const backup = await call('backup.create', {});
    expect(path.basename(backup.path)).toMatch(/^merqo-backup-.*\.db$/);
    const legacyPath = path.join(dir, 'zorvian-backup-2026-01-01.db');
    fs.copyFileSync(backup.path, legacyPath);
    const restored = await call('backup.restore',
      { path: legacyPath, confirm: true });
    expect(restored.ok).toBe(true);
    expect(path.basename(restored.safetyCopy)).toMatch(/^merqo-pre-restore-/);
  }, 30000);

  it('export pack carries a merqo pack name, stable inner CSV names', async () => {
    const pack = await call('reports.exportPack', {});
    expect(pack.packName).toMatch(/^merqo-export-pack-\d{4}-\d{2}-\d{2}$/);
    expect(pack.folderName).toBe(pack.packName);
    expect(Object.keys(pack.files)).toContain('orders.csv');
  });
});

describe('print geometry + MERQO brand', () => {
  const order = {
    code: 'ORD-00062', date: '2026-12-21', phone: '01712345678',
    subtotal_paisa: 100000, discount_paisa: 0, delivery_charge_paisa: 6000,
    total_paisa: 106000, paid_paisa: 0, internal_tracking_id: 'MRQ-00062-9',
    tracking_id: null,
  };
  const items = [{ product_name: 'Widget', qty: 1, unit_price_paisa: 100000,
    discount_paisa: 0, total_paisa: 100000 }];

  it('thermal 58/80 exact widths, mono M, plain-text tracking primary', async () => {
    const h58 = await renderPrintHtml('thermal58', order, items, null, {}, null, null);
    expect(h58).toContain('@page { size: 58mm 297mm; margin: 0; }');
    expect(h58).toContain('width: 48mm');
    expect(h58).toContain('Merqo ES'); // fallback lockup
    expect(h58).toContain('MRQ-00062-9');
    expect(h58).toContain('stroke="#111827"'); // grayscale-safe solid ribbon
    expect(h58).not.toContain('rgb('); // no gradient segment colours
    expect(h58).toContain('.sign .sig { padding-top: 14mm; }');
    expect(h58).toContain('Received by (signature & date)');
    expect(h58).toContain('A Product Of MERQO Online.');
    expect(h58).not.toMatch(/Zorvian/);
    const h80 = await renderPrintHtml('thermal80', order, items, null, {}, null, null);
    expect(h80).toContain('@page { size: 80mm 297mm; margin: 0; }');
    expect(h80).toContain('width: 72mm');
  });

  it('A4 explicit 210x297, 12mm margins, emerald/gold gradient M, serif stack', async () => {
    for (const kind of ['a4-slip', 'a4-invoice'] as const) {
      const html = await renderPrintHtml(kind, order, items, null, {}, null, null);
      expect(html).toContain('@page { size: 210mm 297mm; margin: 12mm; }');
      // Owner-selected v3 Ascending Ribbon segment geometry/colours:
      expect(html).toContain('M 96.0 398.0');
      expect(html).toContain('rgb(171, 236, 224)'); // mint start
      expect(html).toContain('rgb(223, 182, 61)'); // gold end
      expect(html).not.toContain('#38BDF8'); // no sky/violet/magenta
      // 20mm clear signing space, kept with totals:
      expect(html).toContain('.sign .sig { flex: 1; min-width: 0; padding-top: 20mm; }');
      expect(html).toContain('totals-sign-keep');
      expect(html).toContain("'Source Serif 4'");
      expect(html).toContain("'Hind Siliguri'");
      expect(html).toContain('MRQ-00062-9');
      expect(html).toContain('A Product Of MERQO Online.');
    }
    const labels = renderBarcodeLabelsHtml(
      [{ name: 'Widget', sku: 'SKU-1', barcode: '880123', pricePaisa: 1000 }],
      null, {});
    expect(labels).toContain('@page { size: 210mm 297mm; margin: 10mm; }');
    expect(labels).toContain('Merqo ES');
    expect(brandMarkSvg('', 'mono')).not.toContain('rgb(');
    expect(brandMarkSvg('x')).toContain('rgb(171, 236, 224)');
    expect((brandMarkSvg().match(/<path /g) ?? []).length).toBe(44);
  });
});

describe('logo dimensions/aspect/alpha', () => {
  it('parses PNG/JPEG/WebP headers; rejects headerless magic-only files', async () => {
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
      'base64');
    expect(logoImageInfo(png)).toMatchObject({
      kind: 'png', width: 1, height: 1, aspectRatio: 1, hasAlpha: true,
    });
    const jpeg = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
      Buffer.from('JFIF\0', 'ascii'), Buffer.alloc(9),
      Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0xa0, 0x01, 0x40, 0x03]),
      Buffer.alloc(9), Buffer.from([0xff, 0xd9]),
    ]);
    expect(logoImageInfo(jpeg)).toMatchObject({
      kind: 'jpeg', width: 320, height: 160, aspectRatio: 2, hasAlpha: false,
    });
    const webp = Buffer.concat([
      Buffer.from('RIFF', 'ascii'), Buffer.from([0x16, 0, 0, 0]),
      Buffer.from('WEBPVP8X', 'ascii'), Buffer.from([0x0a, 0, 0, 0]),
      Buffer.from([0x10, 0, 0, 0, 199, 0, 0, 99, 0, 0]),
    ]);
    expect(logoImageInfo(webp)).toMatchObject({
      kind: 'webp', width: 200, height: 100, aspectRatio: 2, hasAlpha: true,
    });
    // Magic bytes only, no dimension header: rejected on upload.
    const fakeJpeg = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32)]);
    expect(logoImageInfo(fakeJpeg)).toBeNull();
    await expect(call('settings.uploadLogo', {
      dataUrl: `data:image/jpeg;base64,${fakeJpeg.toString('base64')}`,
    })).rejects.toThrow(/header is unreadable/);
    // Upload + settings expose logoInfo.
    const up = await call('settings.uploadLogo', {
      dataUrl: `data:image/png;base64,${png.toString('base64')}` });
    expect(up.logoInfo).toMatchObject({ width: 1, height: 1, hasAlpha: true });
    const settings = await call('settings.get');
    expect(settings.logoInfo).toMatchObject({ kind: 'png', aspectRatio: 1 });
  }, 30000);
});

describe('schema v5 migration', () => {
  it('v4 -> v5 adds indexes, preserves legacy ZRV ids and data', () => {
    const migDir = fs.mkdtempSync(path.join(os.tmpdir(), 'merqo-mig-'));
    try {
      const dbPath = path.join(migDir, 'old.db');
      let db = openDatabase(dbPath);
      expect(SCHEMA_VERSION).toBe(6);
      db.prepare(
        `INSERT INTO orders(id,code,status,date,internal_tracking_id,created_at,updated_at)
         VALUES('o1','ORD-00062','pending','2026-01-01','ZRV-00062-7','2026-01-01','2026-01-01')`).run();
      // Simulate v4: drop v5 indexes, rewind.
      const idx = db.prepare(
        `SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%'`)
        .all() as Any[];
      for (const r of idx) {
        if (['idx_orders_created', 'idx_orders_delivered', 'idx_ledger_created']
          .includes(String(r.name))) db.exec(`DROP INDEX ${r.name}`);
      }
      db.exec('PRAGMA user_version = 4');
      db.close();
      db = openDatabase(dbPath);
      expect((db.prepare('PRAGMA user_version').get() as Any).user_version).toBe(6);
      const row = db.prepare(
        'SELECT internal_tracking_id FROM orders WHERE id=?').get('o1') as Any;
      expect(row.internal_tracking_id).toBe('ZRV-00062-7'); // never rewritten
      const names = new Set((db.prepare(
        `SELECT name FROM sqlite_master WHERE type='index'`).all() as Any[])
        .map((r) => String(r.name)));
      for (const name of ['idx_orders_created', 'idx_orders_status_created',
        'idx_orders_date_status', 'idx_orders_delivered', 'idx_products_stock',
        'idx_shipments_order_status_cod', 'idx_ledger_created',
        'idx_payments_date_created', 'idx_audit_entity']) {
        expect(names.has(name), name).toBe(true);
      }
      const plan = (db.prepare(
        `EXPLAIN QUERY PLAN SELECT * FROM orders WHERE deleted_at IS NULL
         ORDER BY created_at DESC LIMIT 200`).all() as Any[])
        .map((r) => String(r.detail)).join(' | ');
      expect(plan).toContain('idx_orders_created');
      db.close();
    } finally {
      fs.rmSync(migDir, { recursive: true, force: true });
    }
  });
});

describe('LAN deep: host + 2 clients', () => {
  it('concurrency, stock contention, payments, idempotency, RBAC, reconnect, restart', async () => {
    const startedAll = Date.now();
    // Host data: scarce product (5) + plentiful product.
    const scarce = await call('products.create', { data: {
      name: 'Scarce', sku: 'SKU-SCARCE', purchasePricePaisa: 100,
      sellingPricePaisa: 200, currentStock: 5 } });
    const plenty = await call('products.create', { data: {
      name: 'Plenty', sku: 'SKU-PLENTY', purchasePricePaisa: 100,
      sellingPricePaisa: 200, currentStock: 100 } });
    await call('users.create', { data: {
      username: 'warehouse', password: 'secret1234', name: 'WH',
      roleName: 'Warehouse Staff' } });
    const host = await call('lan.startHost', { port: 0 });
    const url = `http://127.0.0.1:${host.port}`;
    expect(host).toMatchObject({
      mode: 'host', hosting: true, connected: true,
      trustedNetworkWarning: true, transport: 'http-plaintext',
    });

    // Two client PCs, each with its own DB + own device license.
    const clientA = stubService('client-a.db');
    const clientB = stubService('client-b.db');
    const localTokA = await setupAndLogin(clientA, 'locala');
    const localTokB = await setupAndLogin(clientB, 'localb');
    for (const [c, localTok] of [[clientA, localTokA], [clientB, localTokB]] as const) {
      const st = await c.dispatch('lan.connect', { url, _token: localTok }) as Any;
      expect(st).toMatchObject({ mode: 'client', connected: true, host: url });
      expect(typeof st.latencyMs).toBe('number');
      expect(st.warning).toMatch(/trusted private network/);
    }
    // Staff log in against the HOST (sessions live there).
    const loginA = await clientA.dispatch('auth.login',
      { username: 'admin', password: 'secret1234' }) as Any;
    const loginB = await clientB.dispatch('auth.login',
      { username: 'admin', password: 'secret1234' }) as Any;
    const tokA = loginA.token as string;
    const tokB = loginB.token as string;
    const viaA = (m: string, p: Any = {}): Promise<Any> =>
      clientA.dispatch(m, { ...p, _token: tokA }) as Promise<Any>;
    const viaB = (m: string, p: Any = {}): Promise<Any> =>
      clientB.dispatch(m, { ...p, _token: tokB }) as Promise<Any>;

    // Stock contention: 10 concurrent orders for 5 units across 2 clients.
    const attempts = Array.from({ length: 10 }, (_, i) => {
      const via = i % 2 === 0 ? viaA : viaB;
      return via('orders.create', {
        customer: { name: `Buyer ${i}`, phone: `017200000${String(i).padStart(2, '0')}`,
          address: 'Dhaka' },
        items: [{ productId: scarce.id, qty: 1, unitPricePaisa: 200 }],
        allowDuplicate: true,
      }).then((o: Any) => ({ ok: true, o }), (e: Any) => ({ ok: false, e }));
    });
    const t0 = Date.now();
    const results = await Promise.all(attempts);
    const contentionMs = Date.now() - t0;
    expect(results.filter((r) => r.ok)).toHaveLength(5); // no oversell
    expect(results.filter((r) => !r.ok)).toHaveLength(5);
    const scarceNow = await call('products.get', { id: scarce.id });
    expect(scarceNow.reservedStock ?? scarceNow.reserved_stock).toBe(5);

    // Concurrent orders + payments on the plentiful product: no lost update.
    const orders = await Promise.all(Array.from({ length: 8 }, (_, i) =>
      (i % 2 === 0 ? viaA : viaB)('orders.create', {
        customer: { name: `Payer ${i}`, phone: `017300000${String(i).padStart(2, '0')}`,
          address: 'Dhaka' },
        items: [{ productId: plenty.id, qty: 1, unitPricePaisa: 200 }],
        allowDuplicate: true,
      })));
    expect(new Set(orders.map((o: Any) => o.code)).size).toBe(8);
    await Promise.all(orders.map((o: Any, i: number) =>
      (i % 2 === 0 ? viaB : viaA)('payments.create', {
        direction: 'in', orderId: o.id, amountPaisa: 200, method: 'cash',
      })));
    for (const o of orders) {
      const got = await call('orders.get', { id: o.id });
      expect(got.paidPaisa ?? got.paid_paisa).toBe(200);
    }

    // Idempotency: same _idem twice -> one order.
    const idemParams = {
      _idem: 'merqo-test-idem-1', allowDuplicate: true,
      customer: { name: 'Idem', phone: '01740000001', address: 'Dhaka' },
      items: [{ productId: plenty.id, qty: 1, unitPricePaisa: 200 }],
    };
    const first = await viaA('orders.create', idemParams);
    const retry = await viaA('orders.create', idemParams);
    expect(retry.id).toBe(first.id);

    // RBAC over LAN: warehouse user cannot create expenses/users.
    const whLogin = await clientA.dispatch('auth.login',
      { username: 'warehouse', password: 'secret1234' }) as Any;
    await expect(clientA.dispatch('expenses.create',
      { amountPaisa: 100, _token: whLogin.token }))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(clientA.dispatch('users.list', { _token: whLogin.token }))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });

    // Per-device license: an unlicensed client PC cannot forward at all.
    const clientC = stubService('client-c.db');
    await clientC.dispatch('system.setupBusiness', {
      businessName: 'Test Shop', ownerName: 'Owner',
      adminUsername: 'localc', adminPassword: 'secret1234',
    });
    // (no activation) connect is a local settings method gated by license:
    await expect(clientC.dispatch('lan.connect', { url, _token: tokA }))
      .rejects.toMatchObject({ code: 'UNLICENSED' });

    // Status/latency while connected.
    const status = await clientA.dispatch('lan.status', { _token: tokA }) as Any;
    expect(status).toMatchObject({ mode: 'client', connected: true, host: url });
    expect(status.latencyMs).toBeGreaterThanOrEqual(0);
    expect(status.lastError).toBeNull();

    // Disconnect: host stops -> clear error + disconnected status;
    // host restarts on the same port (same DB) -> client recovers
    // without manual reconnect, data persisted.
    const port = host.port as number;
    await call('lan.stopHost', {});
    await expect(viaA('orders.list', {}))
      .rejects.toMatchObject({ code: 'HOST_UNREACHABLE' });
    const down = await clientA.dispatch('lan.status', { _token: tokA }) as Any;
    expect(down.connected).toBe(false);
    expect(down.lastError).toMatch(/Cannot reach MERQO LAN host/);

    const hostSvc2 = stubService('test.db'); // same host DB file, reopened
    const tok2 = await (async () => {
      const login = await hostSvc2.dispatch('auth.login',
        { username: 'admin', password: 'secret1234' }) as Any;
      return login.token as string;
    })();
    await hostSvc2.dispatch('lan.startHost', { port, _token: tok2 });
    const recovered = await viaA('orders.list', { limit: 5 });
    expect(recovered.total).toBeGreaterThanOrEqual(14); // 5 + 8 + 1 idem
    const up = await clientA.dispatch('lan.status', { _token: tokA }) as Any;
    expect(up.connected).toBe(true);
    expect(up.lastError).toBeNull();
    await hostSvc2.dispatch('lan.stopHost', { _token: tok2 });

    // eslint-disable-next-line no-console
    console.log(
      `[lan-deep] contention 10 orders: ${contentionMs}ms; ` +
      `status latencyMs=${status.latencyMs}; total ${Date.now() - startedAll}ms`);
  }, 120000);
});
