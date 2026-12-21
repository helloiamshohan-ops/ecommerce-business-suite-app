/**
 * Internal tracking IDs. Every order gets an MRQ-… internal (legacy
 * ZRV-… IDs on pre-rebrand orders stay valid and searchable).
 * tracking ID at creation so a courier slip always has a Tracking ID;
 * a courier-issued tracking_id supplements it, never overwrites it.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ZorvianService } from '../src/main/service';
import {
  openDatabase, SCHEMA_VERSION, internalTrackingIdForOrderCode,
} from '../src/main/db';
import type { LicensePayload } from '../src/shared/types';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const PAYLOAD: LicensePayload = {
  v: 1, licenseId: 'lic-track', businessId: 'biz-track',
  businessName: 'Tracking Shop', ownerName: 'Owner',
  deviceFingerprint: 'fp-1', type: 'lifetime',
  issuedAt: new Date().toISOString(), expiresAt: null,
};

let dir: string;
let svc: ZorvianService;
let token: string;

async function makeService(): Promise<ZorvianService> {
  const s = new ZorvianService({
    dbPath: path.join(dir, 'test.db'), dataDir: dir, version: '0.2.1-test',
    verifyLicense: (key) => key === 'GOOD-KEY'
      ? { valid: true, payload: PAYLOAD } : { valid: false, reason: 'bad key' },
    getFingerprint: async () => ({ fingerprint: 'fp-1', components: {} }),
  });
  await s.dispatch('system.setupBusiness', {
    businessName: 'Tracking Shop', ownerName: 'Owner', phone: '01700000000',
    adminUsername: 'admin', adminPassword: 'secret1234',
  });
  await s.dispatch('system.activate', { licenseKey: 'GOOD-KEY' });
  const login = await s.dispatch('auth.login',
    { username: 'admin', password: 'secret1234' }) as Any;
  token = login.token;
  return s;
}
const call = (method: string, params: Record<string, unknown> = {}): Promise<Any> =>
  svc.dispatch(method, { ...params, _token: token });

let phoneSeq = 0;
async function makeOrder(extra: Record<string, unknown> = {}): Promise<Any> {
  phoneSeq += 1;
  const product = await call('products.create', { data: {
    name: `Widget ${phoneSeq}`, sku: `SKU-TRK-${phoneSeq}`,
    purchasePricePaisa: 50000, sellingPricePaisa: 80000, currentStock: 10,
  } });
  return call('orders.create', {
    customer: { name: `Customer ${phoneSeq}`, phone: `017100000${String(phoneSeq).padStart(2, '0')}`,
      address: 'Dhaka' },
    items: [{ productId: product.id, qty: 1, unitPricePaisa: 80000 }],
    deliveryChargePaisa: 6000, allowDuplicate: true, ...extra,
  });
}

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvian-tracking-'));
  svc = await makeService();
});
afterEach(() => { svc.close(); fs.rmSync(dir, { recursive: true, force: true }); });

/** Independent recomputation of the documented check digit. */
function expectedCheckDigit(payload: string): number {
  let sum = 0;
  for (const ch of payload) {
    if (ch >= '0' && ch <= '9') sum += Number(ch);
    else if (ch >= 'A' && ch <= 'Z') sum += ch.charCodeAt(0) - 55; // A=10…Z=35
    else sum += 36; // '-'
  }
  return sum % 10;
}

describe('internal tracking ID generation', () => {
  it('format, documented example, check digit, Code39 charset', () => {
    expect(internalTrackingIdForOrderCode('ORD-00062')).toBe('MRQ-00062-9');
    expect(internalTrackingIdForOrderCode('ORD-00001')).toBe('MRQ-00001-2');
    for (const n of [1, 9, 62, 999, 12345, 100000, 987654]) {
      const code = `ORD-${String(n).padStart(5, '0')}`;
      const id = internalTrackingIdForOrderCode(code);
      expect(id).toMatch(/^MRQ-\d+-\d$/);
      expect(id).toMatch(/^[A-Z0-9-]+$/); // Code 39-safe
      const payload = id.slice(0, -2);
      expect(Number(id.slice(-1))).toBe(expectedCheckDigit(payload));
      // Deterministic: same code, same ID (migration backfill relies on it).
      expect(internalTrackingIdForOrderCode(code)).toBe(id);
    }
  });

  it('is injective: unique per order code, robust for non-standard codes', () => {
    const codes: string[] = [];
    for (let n = 1; n <= 2000; n++) codes.push(`ORD-${String(n).padStart(5, '0')}`);
    // Legacy/imported oddities must not collide with standard codes or
    // with each other (padding/case/prefix variants included).
    codes.push('ORD-62', 'ord-00062', 'INV-00062', 'LEGACY/ABC', 'LEGACY-ABC',
      'XYZ', '', 'ORD-00062-A', 'ঢাকা-১২৩');
    const ids = codes.map(internalTrackingIdForOrderCode);
    expect(new Set(ids).size).toBe(codes.length);
    for (const id of ids) expect(id).toMatch(/^[A-Z0-9-]+$/);
    // Non-standard codes use the hex fallback, disjoint from standard form.
    expect(internalTrackingIdForOrderCode('INV-00062')).toMatch(/^MRQ-H[0-9A-F]+-\d$/);
  });
});

describe('schema v4 tracking backfill (+ v5 indexes)', () => {
  it('backfills existing orders + shipments deterministically, unique index enforced', () => {
    const migDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvian-track-mig-'));
    try {
      const dbPath = path.join(migDir, 'old.db');
      let db = openDatabase(dbPath);
      expect(SCHEMA_VERSION).toBe(6);
      // Simulate a v3 database: drop the v4 columns/indexes, seed legacy
      // orders (one with a courier ID, one non-standard code), rewind.
      db.exec('DROP INDEX idx_orders_internal_tracking');
      db.exec('DROP INDEX idx_shipments_internal_tracking');
      db.exec('ALTER TABLE orders DROP COLUMN internal_tracking_id');
      db.exec('ALTER TABLE shipments DROP COLUMN internal_tracking_id');
      const insOrder = db.prepare(
        `INSERT INTO orders(id,code,status,date,tracking_id,created_at,updated_at)
         VALUES(?,?,'shipped','2026-01-01',?,'2026-01-01','2026-01-01')`);
      insOrder.run('o1', 'ORD-00062', null);
      insOrder.run('o2', 'ORD-00063', 'PTH123456');
      insOrder.run('o3', 'LEGACY/ABC', null);
      db.prepare(
        `INSERT INTO shipments(id,order_id,tracking_id,created_at,updated_at)
         VALUES('s2','o2','PTH123456','2026-01-01','2026-01-01')`).run();
      db.exec('PRAGMA user_version = 3');
      db.close();

      db = openDatabase(dbPath);
      const version = (db.prepare('PRAGMA user_version').get() as Any).user_version;
      expect(version).toBe(6);
      const rows = db.prepare(
        'SELECT code, tracking_id, internal_tracking_id FROM orders ORDER BY code')
        .all() as Any[];
      const byCode = new Map(rows.map((r) => [r.code, r]));
      // Backfilled after the rebrand: new MRQ- form.
      expect(byCode.get('ORD-00062').internal_tracking_id).toBe('MRQ-00062-9');
      expect(byCode.get('ORD-00063').internal_tracking_id)
        .toBe(internalTrackingIdForOrderCode('ORD-00063'));
      expect(byCode.get('ORD-00063').tracking_id).toBe('PTH123456'); // untouched
      expect(byCode.get('LEGACY/ABC').internal_tracking_id)
        .toBe(internalTrackingIdForOrderCode('LEGACY/ABC'));
      const ship = db.prepare(
        'SELECT tracking_id, internal_tracking_id FROM shipments WHERE id=?')
        .get('s2') as Any;
      expect(ship.internal_tracking_id).toBe(byCode.get('ORD-00063').internal_tracking_id);
      expect(ship.tracking_id).toBe('PTH123456');
      // Unique index really enforces uniqueness.
      expect(() => db.prepare(
        `INSERT INTO orders(id,code,status,date,internal_tracking_id,created_at,updated_at)
         VALUES('o9','ORD-99999','pending','2026-01-01','MRQ-00062-9','2026-01-01','2026-01-01')`)
        .run()).toThrow(/UNIQUE/i);
      db.close();
    } finally {
      fs.rmSync(migDir, { recursive: true, force: true });
    }
  });
});

describe('order/shipment lifecycle', () => {
  it('order creation assigns internal ID; detail/list expose snake + camel fields', async () => {
    const order = await makeOrder();
    expect(order.code).toMatch(/^ORD-\d{5}$/);
    expect(order.internal_tracking_id).toBe(internalTrackingIdForOrderCode(order.code));
    expect(order.internalTrackingId).toBe(order.internal_tracking_id);
    expect(order.tracking_id ?? null).toBeNull();

    const detail = await call('orders.get', { id: order.id });
    expect(detail.internal_tracking_id).toBe(order.internal_tracking_id);
    const list = await call('orders.list', {});
    const row = list.rows.find((r: Any) => r.id === order.id);
    expect(row.internal_tracking_id).toBe(order.internal_tracking_id);
    expect(row.internalTrackingId).toBe(order.internal_tracking_id);

    // Duplicate order is a new order with its own internal ID.
    const dup = await call('orders.duplicate', { id: order.id });
    expect(dup.internal_tracking_id).not.toBe(order.internal_tracking_id);
    expect(dup.internal_tracking_id).toBe(internalTrackingIdForOrderCode(dup.code));
  });

  it('shipment creation mirrors internal ID; shipments list exposes + searches it', async () => {
    const courier = await call('couriers.create',
      { data: { name: 'Pathao', phone: '09610000000' } });
    const order = await makeOrder();
    const ship = await call('courierShipments.create',
      { orderId: order.id, courierId: courier.id });
    expect(ship.internal_tracking_id).toBe(order.internal_tracking_id);
    expect(ship.internalTrackingId).toBe(order.internal_tracking_id);
    expect(ship.tracking_id ?? null).toBeNull();

    const list = await call('courierShipments.list',
      { search: order.internal_tracking_id });
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0].internal_tracking_id).toBe(order.internal_tracking_id);

    const detail = await call('orders.get', { id: order.id });
    expect(detail.shipments[0].internal_tracking_id).toBe(order.internal_tracking_id);
  });

  it('manual courier tracking ID supplements, never overwrites, the internal ID', async () => {
    const courier = await call('couriers.create',
      { data: { name: 'Steadfast', phone: '09620000000' } });
    const order = await makeOrder({ courierId: courier.id });
    const internal = order.internal_tracking_id;

    // Via order update.
    let updated = await call('orders.update',
      { id: order.id, data: { trackingId: 'STF-998877' } });
    expect(updated.tracking_id).toBe('STF-998877');
    expect(updated.internal_tracking_id).toBe(internal);
    expect(updated.shipments[0].tracking_id).toBe('STF-998877');
    expect(updated.shipments[0].internal_tracking_id).toBe(internal);

    // Via shipment update, including a (ignored) attempt to set internal.
    const shipId = updated.shipments[0].id;
    const ship = await call('courierShipments.update',
      { id: shipId, data: { trackingId: 'STF-111222', internalTrackingId: 'HACKED' } });
    expect(ship.tracking_id).toBe('STF-111222');
    expect(ship.internal_tracking_id).toBe(internal);

    // Order-level internal also refuses client edits.
    updated = await call('orders.update',
      { id: order.id, data: { internalTrackingId: 'HACKED' } });
    expect(updated.internal_tracking_id).toBe(internal);
  });

  it('search matches internal ID and courier ID (orders list = global search)', async () => {
    const a = await makeOrder();
    const b = await makeOrder();
    await call('orders.update', { id: b.id, data: { trackingId: 'RDX-555000' } });

    let res = await call('orders.list', { search: a.internal_tracking_id });
    expect(res.rows.map((r: Any) => r.id)).toEqual([a.id]);
    // Case-insensitive partial (staff keying from a slip).
    res = await call('orders.list',
      { search: a.internal_tracking_id.toLowerCase().slice(0, 9) });
    expect(res.rows.map((r: Any) => r.id)).toContain(a.id);
    // Courier ID still finds its order; internal still finds it too.
    res = await call('orders.list', { search: 'RDX-555000' });
    expect(res.rows.map((r: Any) => r.id)).toEqual([b.id]);
    res = await call('orders.list', { search: b.internal_tracking_id });
    expect(res.rows.map((r: Any) => r.id)).toEqual([b.id]);
    // A courier ID recorded only on the shipment row is searchable too.
    const detail = await call('orders.get', { id: b.id });
    await call('courierShipments.update',
      { id: detail.shipments[0].id, data: { trackingId: 'RDX-SHIPONLY' } });
    res = await call('orders.list', { search: 'RDX-SHIPONLY' });
    expect(res.rows.map((r: Any) => r.id)).toEqual([b.id]);
  });

  it('CSV exports include internal_tracking_id', async () => {
    const order = await makeOrder();
    const out = await call('orders.exportCsv', {});
    expect(out.csv.split('\n')[0]).toContain('Internal Tracking ID');
    expect(out.csv).toContain(order.internal_tracking_id);
    const pack = await call('reports.exportPack', {});
    expect(pack.files['orders.csv'].split('\n')[0]).toContain('Internal Tracking ID');
    expect(pack.files['orders.csv']).toContain(order.internal_tracking_id);
  });
});

describe('print contract (Track F)', () => {
  it('without courier ID: slip Tracking ID + barcode use the internal ID', async () => {
    const order = await makeOrder();
    const print = await call('print.render', { kind: 'a4-slip', orderId: order.id });
    expect(print.trackingId ?? null).toBeNull();
    expect(print.internalTrackingId).toBe(order.internal_tracking_id);
    expect(print.html).toContain('Tracking ID');
    expect(print.html).toContain(order.internal_tracking_id);
    expect(print.html).toContain('<svg'); // barcode of the displayed ID
    const thermal = await call('print.render', { kind: 'thermal80', orderId: order.id });
    expect(thermal.html).toContain(order.internal_tracking_id);
    expect(thermal.html).toContain('<svg');
  });

  it('with courier ID: both IDs print, labelled; response carries both fields', async () => {
    const order = await makeOrder();
    await call('orders.update', { id: order.id, data: { trackingId: 'PTH-424242' } });
    const print = await call('print.render', { kind: 'a4-slip', orderId: order.id });
    expect(print.trackingId).toBe('PTH-424242');
    expect(print.internalTrackingId).toBe(order.internal_tracking_id);
    expect(print.html).toContain('Tracking ID');
    expect(print.html).toContain('PTH-424242');
    expect(print.html).toContain('Internal ID');
    expect(print.html).toContain(order.internal_tracking_id);
    expect(print.html).toContain('<svg');
  });

  it('backfill-on-print: legacy order with NULL internal ID gets one at print', async () => {
    const order = await makeOrder();
    svc.db.prepare('UPDATE orders SET internal_tracking_id=NULL WHERE id=?')
      .run(order.id);
    const print = await call('print.render', { kind: 'a4-slip', orderId: order.id });
    expect(print.internalTrackingId).toBe(order.internal_tracking_id);
    expect(print.html).toContain(order.internal_tracking_id);
    const row = svc.db.prepare(
      'SELECT internal_tracking_id FROM orders WHERE id=?').get(order.id) as Any;
    expect(row.internal_tracking_id).toBe(order.internal_tracking_id);
  });
});

describe('demo seed', () => {
  it('demo orders/shipments all carry mirrored internal tracking IDs', async () => {
    const demoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvian-track-demo-'));
    const demo = new ZorvianService({
      dbPath: path.join(demoDir, 'zorvian-demo.db'), dataDir: demoDir,
      version: '0.2.1-test', demo: true,
      verifyLicense: () => ({ valid: false, reason: 'demo' }),
      getFingerprint: async () => { throw new Error('demo must not fingerprint'); },
    });
    try {
      const missing = demo.db.prepare(
        `SELECT COUNT(*) AS n FROM orders
         WHERE internal_tracking_id IS NULL OR internal_tracking_id=''`).get() as Any;
      expect(Number(missing.n)).toBe(0);
      const mismatched = demo.db.prepare(
        `SELECT COUNT(*) AS n FROM shipments s JOIN orders o ON o.id=s.order_id
         WHERE s.internal_tracking_id IS NULL
            OR s.internal_tracking_id <> o.internal_tracking_id`).get() as Any;
      expect(Number(mismatched.n)).toBe(0);
      const sample = demo.db.prepare(
        'SELECT code, internal_tracking_id FROM orders LIMIT 1').get() as Any;
      expect(sample.internal_tracking_id)
        .toBe(internalTrackingIdForOrderCode(sample.code));
      const res = await demo.dispatch('orders.list',
        { search: sample.internal_tracking_id }) as Any;
      expect(res.rows).toHaveLength(1);
      expect(res.rows[0].code).toBe(sample.code);
    } finally {
      demo.close();
      fs.rmSync(demoDir, { recursive: true, force: true });
    }
  });
});
