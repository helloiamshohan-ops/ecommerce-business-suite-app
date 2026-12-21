// Track A: demo mode — read-only enforcement, seeded sample-data
// consistency, demo-database lifecycle, and normal-mode isolation.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ZorvianService } from '../src/main/service';
import { isDemoBuild, isDemoReadMethod, readDemoFlag } from '../src/main/demo';
import { SCHEMA_VERSION } from '../src/main/db';
import type { LicensePayload } from '../src/shared/types';

const PAYLOAD: LicensePayload = {
  v: 1, licenseId: 'lic-demo-test', businessId: 'biz-demo-test',
  businessName: 'Normal Shop', ownerName: 'Owner', deviceFingerprint: 'fp-1',
  type: 'lifetime', issuedAt: new Date().toISOString(), expiresAt: null,
};

let dir: string;
let svc: ZorvianService;

function makeDemo(dbPath = path.join(dir, 'zorvian-demo.db')): ZorvianService {
  return new ZorvianService({
    dbPath, dataDir: dir, version: '0.1.0-test', demo: true,
    // Demo must never consult licensing or the device fingerprint.
    verifyLicense: () => ({ valid: false, reason: 'demo must not verify licenses' }),
    getFingerprint: async () => { throw new Error('demo must not fingerprint the device'); },
  });
}
const call = (method: string, params: Record<string, unknown> = {}): Promise<any> =>
  svc.dispatch(method, params);
const sqlOne = (sql: string): any => svc.db.prepare(sql).get();
const sqlAll = (sql: string): any[] => svc.db.prepare(sql).all() as any[];
const daysAgo = (n: number): string =>
  new Date(Date.now() - n * 86400_000).toISOString().slice(0, 10);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvian-demo-test-'));
  svc = makeDemo();
});
afterEach(() => {
  try { svc.close(); } catch { /* already closed in lifecycle tests */ }
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('demo build-flag detection', () => {
  it('packaged zorvianDemo flag enables demo; env only works unpackaged', () => {
    expect(isDemoBuild({ zorvianDemo: true }, {}, true)).toBe(true);
    expect(isDemoBuild({ zorvianDemo: true }, {}, false)).toBe(true);
    // Normal packaged build: no runtime toggle, env is ignored.
    expect(isDemoBuild({}, { ZORVIAN_DEMO: '1' }, true)).toBe(false);
    expect(isDemoBuild({ zorvianDemo: false }, { ZORVIAN_DEMO: '1' }, true)).toBe(false);
    expect(isDemoBuild({}, { ZORVIAN_DEMO: '1' }, false)).toBe(true);
    expect(isDemoBuild({}, {}, false)).toBe(false);
    expect(isDemoBuild(null, { ZORVIAN_DEMO: '0' }, false)).toBe(false);
  });

  it('readDemoFlag reads the app package.json', () => {
    fs.writeFileSync(path.join(dir, 'package.json'),
      JSON.stringify({ name: 'zorvian-demo', zorvianDemo: true }));
    expect(readDemoFlag(dir, true, {})).toBe(true);
    fs.writeFileSync(path.join(dir, 'package.json'),
      JSON.stringify({ name: 'zorvian-commerce-suite' }));
    expect(readDemoFlag(dir, true, { ZORVIAN_DEMO: '1' })).toBe(false);
    expect(readDemoFlag(path.join(dir, 'missing'), false, { ZORVIAN_DEMO: '1' })).toBe(true);
  });

  it('allowlist is exactly the read methods from the shared contract', () => {
    for (const m of ['products.list', 'orders.get', 'users.list', 'roles.list',
      'dashboard.summary', 'reports.run', 'reports.exportCsv', 'print.render',
      'settings.get', 'system.status', 'audit.list', 'inventory.movements',
      'backup.list', 'lan.status', 'auth.me']) {
      expect(isDemoReadMethod(m), m).toBe(true);
    }
    for (const m of ['orders.create', 'orders.exportCsv', 'settings.update',
      'settings.uploadLogo', 'settings.removeLogo', 'backup.create',
      'backup.restore', 'lan.startHost', 'lan.connect', 'auth.login',
      'system.activate', 'system.setupBusiness', 'import.csv']) {
      expect(isDemoReadMethod(m), m).toBe(false);
    }
  });
});

describe('demo status, viewer identity and read methods (no token, no license)', () => {
  it('system.status reports licensed demo business, read-only, no setup/login', async () => {
    const status = await call('system.status');
    expect(status.demo).toBe(true);
    expect(status.readOnly).toBe(true);
    expect(status.licensed).toBe(true);
    expect(status.needsSetup).toBe(false);
    expect(status.mode).toBe('standalone');
    expect(status.business.name).toBe('Nokshi Online Shop');
    expect(svc.demo).toBe(true);
  });

  it('auth.me returns the read-only demo viewer without a token', async () => {
    const me = await call('auth.me');
    expect(me.username).toBe('demo');
    expect(me.roleName).toBe('Demo Viewer');
    expect(me.isOwner).toBe(false);
    // Every module is viewable; no create/edit/delete/manage grant anywhere.
    for (const actions of Object.values(me.permissions) as string[][]) {
      expect(actions).toContain('view');
      expect(actions).not.toContain('create');
      expect(actions).not.toContain('edit');
      expect(actions).not.toContain('delete');
      expect(actions).not.toContain('manage');
    }
  });

  it('all read surfaces work without a token', async () => {
    const dash = await call('dashboard.summary', { from: daysAgo(70), to: daysAgo(0) });
    expect(dash.totalOrders).toBeGreaterThanOrEqual(60);
    expect(dash.recentOrders.length).toBeGreaterThan(0);

    for (const entity of ['products', 'customers', 'suppliers', 'couriers',
      'categories', 'expenseCategories', 'incomeCategories', 'accounts',
      'employees', 'notes']) {
      const list = await call(`${entity}.list`, { limit: 5 });
      expect(list.total, entity).toBeGreaterThan(0);
      const got = await call(`${entity}.get`, { id: list.rows[0].id });
      expect(got.id).toBe(list.rows[0].id);
    }
    for (const method of ['orders.list', 'purchases.list', 'payments.list',
      'expenses.list', 'income.list', 'courierShipments.list',
      'settlements.list', 'returns.list', 'users.list', 'roles.list',
      'audit.list', 'backup.list']) {
      const result = await call(method, { limit: 5 });
      const rows = Array.isArray(result) ? result : result.rows;
      expect(Array.isArray(rows), method).toBe(true);
    }
    const orders = await call('orders.list', { limit: 1 });
    const order = await call('orders.get', { id: orders.rows[0].id });
    expect(order.items.length).toBeGreaterThan(0);
    const purchases = await call('purchases.list', { limit: 1 });
    expect((await call('purchases.get', { id: purchases.rows[0].id })).items.length)
      .toBeGreaterThan(0);

    const movements = await call('inventory.movements', { limit: 5 });
    expect(movements.rows.length).toBeGreaterThan(0);
    const settings = await call('settings.get');
    expect(settings.business.name).toBe('Nokshi Online Shop');
    expect(settings.currency).toBe('BDT');
    expect('logoDataUrl' in settings).toBe(true); // Track D logo contract
    const lan = await call('lan.status');
    expect(lan).toMatchObject({ mode: 'standalone', hosting: false, demo: true, readOnly: true });

    const report = await call('reports.run',
      { name: 'profit-loss', from: daysAgo(70), to: daysAgo(0) });
    expect(report.rows.length).toBeGreaterThan(0);
    const csv = await call('reports.exportCsv',
      { name: 'sales', from: daysAgo(70), to: daysAgo(0) });
    expect(csv.csv).toContain('revenue_paisa');

    const print = await call('print.render', { kind: 'thermal80', orderId: order.id });
    expect(print.html).toContain(order.code);
    const invoice = await call('print.render', { kind: 'a4-invoice', orderId: order.id });
    expect(invoice.html).toContain('Nokshi Online Shop');
  });

  it('users/roles are viewable without leaking password hashes', async () => {
    const users = await call('users.list');
    expect(users.length).toBeGreaterThanOrEqual(7);
    expect(JSON.stringify(users)).not.toContain('password');
    const roles = await call('roles.list');
    const names = roles.map((r: any) => r.name);
    expect(names).toContain('Owner');
    expect(names).toContain('Demo Viewer');
  });
});

describe('demo read-only enforcement', () => {
  const MUTATING: [string, Record<string, unknown>][] = [
    ['orders.create', { items: [{ productId: 'x', qty: 1 }] }],
    ['orders.update', { id: 'x', data: { notes: 'n' } }],
    ['orders.setStatus', { id: 'x', status: 'delivered' }],
    ['orders.cancel', { id: 'x' }],
    ['orders.duplicate', { id: 'x' }],
    ['orders.bulkStatus', { ids: ['x'], status: 'confirmed' }],
    ['orders.exportCsv', {}],
    ['products.create', { data: { name: 'X' } }],
    ['products.update', { id: 'x', data: { name: 'Y' } }],
    ['products.delete', { id: 'x' }],
    ['customers.create', { data: { name: 'X' } }],
    ['suppliers.delete', { id: 'x' }],
    ['purchases.create', { items: [{ productId: 'x', qty: 1 }] }],
    ['purchases.pay', { id: 'x', amountPaisa: 100 }],
    ['payments.create', { direction: 'in', amountPaisa: 100 }],
    ['expenses.create', { amountPaisa: 100 }],
    ['income.create', { amountPaisa: 100 }],
    ['courierShipments.create', { orderId: 'x' }],
    ['settlements.create', { courierId: 'x', amountPaisa: 100, shipmentIds: ['y'] }],
    ['returns.create', { orderId: 'x', items: [] }],
    ['inventory.adjust', { productId: 'x', delta: 1 }],
    ['users.create', { username: 'x', password: 'secret1234' }],
    ['users.update', { id: 'x', data: { name: 'Y' } }],
    ['users.delete', { id: 'x' }],
    ['roles.create', { name: 'X', permissions: {} }],
    ['settings.update', { theme: 'dark' }],
    ['settings.uploadLogo', { dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }],
    ['settings.removeLogo', {}],
    ['backup.create', {}],
    ['backup.restore', { path: 'x.db', confirm: true }],
    ['import.csv', { entity: 'products', csv: 'name\nX' }],
    ['lan.startHost', { port: 47821 }],
    ['lan.stopHost', {}],
    ['lan.connect', { url: 'http://192.168.1.10:47821' }],
    ['lan.disconnect', {}],
    ['auth.login', { username: 'demo', password: 'demo1234' }],
    ['auth.logout', {}],
    ['auth.changePassword', { currentPassword: 'a', newPassword: 'secret1234' }],
    ['system.activate', { licenseKey: 'whatever' }],
    ['system.setupBusiness', { businessName: 'X', adminUsername: 'a', adminPassword: 'secret1234' }],
  ];

  it('every mutating method is rejected with DEMO_READ_ONLY before its handler', async () => {
    const ordersBefore = sqlOne('SELECT COUNT(*) AS n FROM orders').n;
    const auditBefore = sqlOne('SELECT COUNT(*) AS n FROM audit_log').n;
    for (const [method, params] of MUTATING) {
      await expect(call(method, params), method).rejects.toMatchObject({ code: 'DEMO_READ_ONLY' });
      await expect(call(method, params), method).rejects.toThrow(/DEMO_READ_ONLY/);
      // A forged token changes nothing: demo has no sessions to honour.
      await expect(svc.dispatch(method, { ...params, _token: 'f'.repeat(64) }), method)
        .rejects.toMatchObject({ code: 'DEMO_READ_ONLY' });
    }
    expect(sqlOne('SELECT COUNT(*) AS n FROM orders').n).toBe(ordersBefore);
    expect(sqlOne('SELECT COUNT(*) AS n FROM audit_log').n).toBe(auditBefore);
    expect(sqlOne('SELECT COUNT(*) AS n FROM sessions').n).toBe(0);
  });

  it('LAN RPC into a demo instance is refused, and auto-backup never runs', async () => {
    await expect(svc.dispatchFromLan('orders.create', { items: [] }, '192.168.1.5'))
      .rejects.toMatchObject({ code: 'DEMO_READ_ONLY' });
    await expect(svc.dispatchFromLan('products.list', {}, '192.168.1.5'))
      .rejects.toMatchObject({ code: 'DEMO_READ_ONLY' });
    expect(svc.runAutoBackupIfDue()).toMatchObject({ ran: false, reason: 'demo-read-only' });
    svc.startAutoBackup(1000); // must be a no-op in demo
    expect(fs.existsSync(path.join(dir, 'backups'))).toBe(false);
  });
});

describe('demo seed contents and internal consistency', () => {
  it('seeds a rich Bangladesh e-commerce dataset across all order statuses', () => {
    const count = (t: string): number => sqlOne(`SELECT COUNT(*) AS n FROM ${t}`).n;
    expect(count('products')).toBe(24);
    expect(count('customers')).toBeGreaterThanOrEqual(40);
    expect(count('orders')).toBeGreaterThanOrEqual(60);
    expect(count('suppliers')).toBeGreaterThanOrEqual(5);
    expect(count('couriers')).toBeGreaterThanOrEqual(3);
    expect(count('purchases')).toBeGreaterThanOrEqual(12);
    expect(count('settlements')).toBeGreaterThanOrEqual(5);
    expect(count('returns')).toBeGreaterThanOrEqual(4);
    expect(count('expenses')).toBeGreaterThanOrEqual(40);
    expect(count('income')).toBeGreaterThanOrEqual(3);
    expect(count('product_images')).toBe(24);
    expect(count('product_variants')).toBeGreaterThanOrEqual(20);
    expect(count('employees')).toBeGreaterThanOrEqual(5);
    expect(count('notes')).toBeGreaterThanOrEqual(3);
    expect(count('audit_log')).toBeGreaterThanOrEqual(50);

    const statuses = sqlAll('SELECT status, COUNT(*) AS n FROM orders GROUP BY status');
    expect(statuses.map((r) => r.status).sort()).toEqual([
      'cancelled', 'confirmed', 'delivered', 'in_transit', 'pending',
      'processing', 'ready_to_ship', 'returned', 'shipped',
    ]);
    for (const r of statuses) expect(r.n, r.status).toBeGreaterThan(0);

    // Dates spread over roughly the last 60 days, with recent activity.
    const range = sqlOne('SELECT MIN(date) AS lo, MAX(date) AS hi FROM orders');
    expect(range.lo <= daysAgo(45)).toBe(true);
    expect(range.hi >= daysAgo(2)).toBe(true);
    // BDT paisa integers everywhere.
    expect(sqlOne(`SELECT COUNT(*) AS n FROM orders
      WHERE total_paisa != CAST(total_paisa AS INTEGER)`).n).toBe(0);
  });

  it('dashboard totals are sane and alive', async () => {
    const dash = await call('dashboard.summary', { from: daysAgo(70), to: daysAgo(0) });
    expect(dash.totalRevenuePaisa).toBeGreaterThan(0);
    expect(dash.cogsPaisa).toBeGreaterThan(0);
    expect(dash.grossProfitPaisa).toBeGreaterThan(0);
    expect(dash.netProfitPaisa).toBeGreaterThan(0);
    expect(dash.totalExpensesPaisa).toBeGreaterThan(0);
    expect(dash.dailySeries.length).toBeGreaterThanOrEqual(20);
    expect(dash.lowStock).toBeGreaterThan(0);
    expect(dash.outOfStock).toBeGreaterThan(0);
    expect(dash.courierPendingPaisa).toBeGreaterThan(0);
    expect(dash.supplierDuePaisa).toBeGreaterThan(0);
    const types = dash.notifications.map((n: any) => n.type);
    expect(types).toContain('low_stock');
    expect(types).toContain('pending_orders');
    expect(types).toContain('courier_pending');
  });

  it('money, stock, FIFO, COD and ledger rows reconcile', async () => {
    // Order arithmetic and payment bounds.
    expect(sqlOne(`SELECT COUNT(*) AS n FROM orders
      WHERE total_paisa != subtotal_paisa - discount_paisa + delivery_charge_paisa`).n).toBe(0);
    expect(sqlOne('SELECT COUNT(*) AS n FROM orders WHERE paid_paisa > total_paisa').n).toBe(0);
    expect(sqlOne('SELECT COUNT(*) AS n FROM orders WHERE advance_paisa > paid_paisa').n).toBe(0);
    expect(sqlOne(`SELECT COUNT(*) AS n FROM order_items
      WHERE total_paisa != qty * unit_price_paisa - discount_paisa`).n).toBe(0);

    // Advance + COD = total wherever only the advance has been paid.
    const sampled = sqlAll(`SELECT o.advance_paisa, o.total_paisa, s.cod_amount_paisa
      FROM orders o JOIN shipments s ON s.order_id = o.id
      WHERE o.paid_paisa = o.advance_paisa`);
    expect(sampled.length).toBeGreaterThanOrEqual(10);
    for (const r of sampled) {
      expect(r.advance_paisa + r.cod_amount_paisa).toBe(r.total_paisa);
    }
    // Every shipment COD (original receivable) equals settled + unpaid
    // balance: paid_paisa includes settled COD (Track C settlement fix).
    expect(sqlOne(`SELECT COUNT(*) AS n FROM shipments s JOIN orders o ON o.id = s.order_id
      WHERE s.cod_amount_paisa != s.settled_amount_paisa + MAX(o.total_paisa - o.paid_paisa, 0)`).n).toBe(0);
    // Courier receivable on the dashboard equals unsettled delivered COD.
    const dash = await call('dashboard.summary', { from: daysAgo(70), to: daysAgo(0) });
    const receivable = sqlOne(`SELECT COALESCE(SUM(cod_amount_paisa - settled_amount_paisa),0) AS n
      FROM shipments WHERE status='delivered' AND settlement_status != 'settled'`).n;
    expect(dash.courierPendingPaisa).toBe(receivable);
    // Settlement allocation never exceeds COD.
    expect(sqlOne('SELECT COUNT(*) AS n FROM shipments WHERE settled_amount_paisa > cod_amount_paisa').n).toBe(0);

    // Stock never negative; reservations match open orders; FIFO layers
    // cover physical stock plus shipped-not-yet-delivered units.
    expect(sqlOne('SELECT COUNT(*) AS n FROM products WHERE current_stock < 0 OR reserved_stock < 0').n).toBe(0);
    expect(sqlOne('SELECT COUNT(*) AS n FROM products WHERE reserved_stock > current_stock').n).toBe(0);
    expect(sqlOne('SELECT COUNT(*) AS n FROM stock_layers WHERE qty_remaining < 0 OR qty_remaining > qty_original').n).toBe(0);
    const layerGap = sqlOne(`SELECT COALESCE(SUM(qty_remaining),0) AS layers FROM stock_layers`).layers
      - sqlOne('SELECT COALESCE(SUM(current_stock),0) AS n FROM products').n;
    const inTransitQty = sqlOne(`SELECT COALESCE(SUM(oi.qty),0) AS n FROM order_items oi
      JOIN orders o ON o.id = oi.order_id WHERE o.status IN ('shipped','in_transit')`).n;
    expect(layerGap).toBe(inTransitQty);
    const reservedQty = sqlOne(`SELECT COALESCE(SUM(oi.qty),0) AS n FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      WHERE o.status IN ('pending','confirmed','processing','ready_to_ship')`).n;
    expect(sqlOne('SELECT COALESCE(SUM(reserved_stock),0) AS n FROM products').n).toBe(reservedQty);

    // Purchases reconcile with items; supplier due is real.
    expect(sqlOne(`SELECT COUNT(*) AS n FROM purchases p
      WHERE p.subtotal_paisa != (SELECT COALESCE(SUM(total_paisa),0) FROM purchase_items WHERE purchase_id = p.id)
         OR p.total_paisa != p.subtotal_paisa - p.discount_paisa
         OR p.paid_paisa > p.total_paisa`).n).toBe(0);

    // Account balances equal opening + ledger net, and none is negative.
    const accounts = sqlAll(`SELECT a.name, a.balance_paisa,
        a.opening_balance_paisa + COALESCE(SUM(CASE WHEN l.direction='in'
          THEN l.amount_paisa ELSE -l.amount_paisa END),0) AS expected
      FROM accounts a LEFT JOIN ledger_entries l ON l.account_id = a.id GROUP BY a.id`);
    for (const a of accounts) {
      expect(a.balance_paisa, a.name).toBe(a.expected);
      expect(a.balance_paisa, a.name).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('demo database lifecycle', () => {
  it('reopening keeps the same seeded dataset (no duplicate seed)', async () => {
    const businessId = (await call('system.status')).business.id;
    const orders = sqlOne('SELECT COUNT(*) AS n FROM orders').n;
    svc.close();
    svc = makeDemo();
    expect((await call('system.status')).business.id).toBe(businessId);
    expect(sqlOne('SELECT COUNT(*) AS n FROM orders').n).toBe(orders);
  });

  it('corrupt demo database is reset and reseeded cleanly', async () => {
    svc.close();
    const dbPath = path.join(dir, 'zorvian-demo.db');
    for (const suffix of ['-wal', '-shm']) fs.rmSync(dbPath + suffix, { force: true });
    fs.writeFileSync(dbPath, Buffer.from('this is not a sqlite database at all'));
    svc = makeDemo();
    const status = await call('system.status');
    expect(status.business.name).toBe('Nokshi Online Shop');
    expect(sqlOne('SELECT COUNT(*) AS n FROM orders').n).toBeGreaterThanOrEqual(60);
  });

  it('schema-version or seed-version mismatch reseeds cleanly', async () => {
    const dbPath = path.join(dir, 'zorvian-demo.db');
    svc.close();
    let raw = new DatabaseSync(dbPath);
    raw.exec('PRAGMA user_version = 1');
    raw.close();
    svc = makeDemo();
    expect(sqlOne('PRAGMA user_version').user_version).toBe(SCHEMA_VERSION);
    expect(sqlOne('SELECT COUNT(*) AS n FROM products').n).toBe(24);
    svc.close();
    raw = new DatabaseSync(dbPath);
    raw.prepare("UPDATE settings SET value = '0' WHERE key = 'demo_seed_version'").run();
    raw.close();
    svc = makeDemo();
    expect(sqlOne('SELECT COUNT(*) AS n FROM products').n).toBe(24);
    expect((await call('system.status')).demo).toBe(true);
    // Two full reseeds (incl. scrypt user hashing) exceed the 5s default
    // under parallel test load.
  }, 30000);

  it('never touches the normal database file', async () => {
    const normalPath = path.join(dir, 'zorvian.db');
    fs.writeFileSync(normalPath, 'sentinel-normal-database');
    svc.close();
    svc = makeDemo();
    await call('dashboard.summary', {});
    svc.close();
    expect(fs.readFileSync(normalPath, 'utf8')).toBe('sentinel-normal-database');
    svc = makeDemo(); // leave a live service for afterEach
  });
});

describe('normal mode is unaffected', () => {
  it('requires license + auth, reports demo:false, and mutations work', async () => {
    svc.close();
    const normal = new ZorvianService({
      dbPath: path.join(dir, 'zorvian.db'), dataDir: dir, version: '0.1.0-test',
      verifyLicense: (key) => key === 'GOOD-KEY'
        ? { valid: true, payload: PAYLOAD } : { valid: false, reason: 'bad key' },
      getFingerprint: async () => ({ fingerprint: 'fp-1', components: { a: '1', b: '2' } }),
    });
    svc = normal;
    expect(normal.demo).toBe(false);
    const before = await normal.dispatch('system.status', {}) as any;
    expect(before).toMatchObject({ demo: false, readOnly: false, licensed: false, needsSetup: true });
    await expect(normal.dispatch('products.create', { data: { name: 'X' } }))
      .rejects.toThrow(/not licensed/);

    await normal.dispatch('system.setupBusiness', {
      businessName: 'Normal Shop', ownerName: 'Owner',
      adminUsername: 'admin', adminPassword: 'secret1234',
    });
    await normal.dispatch('system.activate', { licenseKey: 'GOOD-KEY' });
    // Mutations still require a session token in normal mode.
    await expect(normal.dispatch('products.create', { data: { name: 'X' } }))
      .rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    const login = await normal.dispatch('auth.login',
      { username: 'admin', password: 'secret1234' }) as any;
    const product = await normal.dispatch('products.create', {
      _token: login.token,
      data: { name: 'Widget', purchasePricePaisa: 50000, sellingPricePaisa: 80000, currentStock: 5 },
    }) as any;
    expect(product.name).toBe('Widget');
    const status = await normal.dispatch('system.status', {}) as any;
    expect(status).toMatchObject({ demo: false, readOnly: false, licensed: true });
    expect(status.business.name).toBe('Normal Shop');
  });
});
