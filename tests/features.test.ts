/**
 * Track C: advanced reports, barcode labels, order timeline, export pack,
 * courier-settlement paid_paisa fix, and security items M4/M8/M9.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createHash, scryptSync } from 'node:crypto';
import { ZorvianService, hashSessionToken } from '../src/main/service';
import { hashPassword, verifyPassword, MIN_PASSWORD_LENGTH } from '../src/main/helpers';
import { deviceMatches } from '../src/main/licensing';
import { isDemoReadMethod } from '../src/main/demo';
import type { LicensePayload } from '../src/shared/types';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const PAYLOAD: LicensePayload = {
  v: 1, licenseId: 'lic-feat', businessId: 'biz-feat', businessName: 'Feature Shop',
  ownerName: 'Owner', deviceFingerprint: 'fp-1', type: 'lifetime',
  issuedAt: new Date().toISOString(), expiresAt: null,
};
const WIDE = { from: '2000-01-01', to: '2100-01-01' };
const daysAgo = (n: number): string =>
  new Date(Date.now() - n * 86400_000).toISOString().slice(0, 10);

let dir: string;
let svc: ZorvianService;
let token: string;

async function makeService(): Promise<ZorvianService> {
  const s = new ZorvianService({
    dbPath: path.join(dir, 'test.db'), dataDir: dir, version: '0.1.0-test',
    verifyLicense: (key) => key === 'GOOD-KEY'
      ? { valid: true, payload: PAYLOAD } : { valid: false, reason: 'bad key' },
    getFingerprint: async () => ({ fingerprint: 'fp-1', components: {} }),
  });
  await s.dispatch('system.setupBusiness', {
    businessName: 'Feature Shop', ownerName: 'Owner', phone: '01700000000',
    adminUsername: 'admin', adminPassword: 'secret1234',
  });
  await s.dispatch('system.activate', { licenseKey: 'GOOD-KEY' });
  const login = await s.dispatch('auth.login',
    { username: 'admin', password: 'secret1234' }) as Any;
  token = login.token;
  return s;
}
const call = (method: string, params: Record<string, unknown> = {}): Promise<Any> =>
  svc.dispatch(method, { ...params, _token: token }) as Promise<Any>;
const report = (name: string, extra: Record<string, unknown> = {}): Promise<Any> =>
  call('reports.run', { name, ...WIDE, ...extra });

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvian-feat-'));
  svc = await makeService();
});
afterEach(() => { svc.close(); fs.rmSync(dir, { recursive: true, force: true }); });

/** Category + supplier + courier + 2 products + purchase + delivered COD
 *  order (advance ৳80, COD ৳1000) + old pending due order. */
async function seedShop(): Promise<Any> {
  const category = await call('categories.create', { data: { name: 'Gadgets' } });
  const supplier = await call('suppliers.create',
    { data: { name: 'Supplier A', phone: '01800000000' } });
  const courier = await call('couriers.create',
    { data: { name: 'FastCourier', phone: '01900000000' } });
  const widget = await call('products.create', { data: {
    name: 'Widget', sku: 'W-1', barcode: 'WID001', categoryId: category.id,
    purchasePricePaisa: 40000, sellingPricePaisa: 100000, currentStock: 0, minStock: 3 } });
  const gadget = await call('products.create', { data: {
    name: 'Gadget', sku: 'G-1', barcode: 'GAD001', categoryId: category.id,
    purchasePricePaisa: 20000, sellingPricePaisa: 50000, currentStock: 20, minStock: 5 } });
  // Purchase 10 widgets @৳400, pay ৳2500 of ৳4000 (supplier due ৳1500).
  await call('purchases.create', { supplierId: supplier.id,
    items: [{ productId: widget.id, qty: 10, unitCostPaisa: 40000 }],
    paidPaisa: 250000, method: 'cash' });
  const order = await call('orders.create', {
    customer: { name: 'Nusrat', phone: '01744444444', address: 'Uttara' },
    items: [{ productId: widget.id, qty: 1, unitPricePaisa: 100000 }],
    deliveryChargePaisa: 8000, advancePaisa: 8000, paymentMethod: 'bkash',
    courierId: courier.id, trackingId: 'TRK-F1', courierChargePaisa: 7000,
  });
  await call('orders.setStatus', { id: order.id, status: 'delivered' });
  const dueOrder = await call('orders.create', {
    customer: { name: 'Due Customer', phone: '01755555555', address: 'Mirpur' },
    items: [{ productId: gadget.id, qty: 2, unitPricePaisa: 50000 }],
    deliveryChargePaisa: 6000, advancePaisa: 10000, paymentMethod: 'bkash',
    date: daysAgo(20), allowDuplicate: true,
  });
  return { category, supplier, courier, widget, gadget, order, dueOrder };
}
async function settleAll(courierId: string, amountPaisa: number): Promise<Any> {
  const shipments = await call('courierShipments.list', { courierId });
  const open = shipments.rows.filter((s: Any) => s.settlement_status !== 'settled');
  return call('settlements.create', {
    courierId, amountPaisa, method: 'bank_transfer',
    shipmentIds: open.map((s: Any) => s.id) });
}

describe('courier settlement paid_paisa fix', () => {
  it('settled COD increases paid, clears customer due, no revenue/cash double-count', async () => {
    const { courier, order } = await seedShop();
    let dash = await call('dashboard.summary', WIDE);
    expect(dash.courierPendingPaisa).toBe(100000);
    // Delivered COD is courier-held: not customer due. Only the pending
    // due order (106000 - 10000 advance) counts.
    expect(dash.customerDuePaisa).toBe(96000);
    expect(dash.notifications.map((n: Any) => n.type)).toContain('customer_due');
    const cashBefore = (await call('accounts.list', {})).rows
      .reduce((s: number, a: Any) => s + a.balance_paisa, 0);

    await settleAll(courier.id, 100000);
    const after = await call('orders.get', { id: order.id });
    expect(after.paid_paisa).toBe(108000); // advance + settled COD
    expect(after.codAmountPaisa).toBe(0);
    dash = await call('dashboard.summary', WIDE);
    expect(dash.courierPendingPaisa).toBe(0);
    expect(dash.customerDuePaisa).toBe(96000);
    expect(dash.totalRevenuePaisa).toBe(108000); // unchanged
    const cashAfter = (await call('accounts.list', {})).rows
      .reduce((s: number, a: Any) => s + a.balance_paisa, 0);
    expect(cashAfter - cashBefore).toBe(100000); // cash counted exactly once
    // Print COD is zero after settlement (never collect twice).
    const print = await call('print.render', { kind: 'thermal80', orderId: order.id });
    expect(print.html).toContain('COD Collect: ৳0.00');
  });

  it('shortfall: paid rises by allocation only, customer due stays zero, loss expensed', async () => {
    const { courier, order } = await seedShop();
    await settleAll(courier.id, 95000); // ৳50 short of ৳1000 COD
    const after = await call('orders.get', { id: order.id });
    expect(after.paid_paisa).toBe(8000 + 95000);
    expect(after.codAmountPaisa).toBe(0); // shortfall is courier loss, not customer due
    const dash = await call('dashboard.summary', WIDE);
    expect(dash.customerDuePaisa).toBe(96000);
    expect(dash.courierPendingPaisa).toBe(5000); // still receivable from courier
    expect(dash.totalExpensesPaisa).toBe(7000 + 5000); // courier charge + shortfall
    // A later direct payment keeps cod = settled + unpaid (no corruption).
    await call('payments.create', { direction: 'in', partyType: 'customer',
      orderId: order.id, amountPaisa: 5000, method: 'bkash' });
    const ship = (await call('courierShipments.list', { courierId: courier.id })).rows[0];
    // Receivable shrinks by the direct payment: cod = settled + unpaid.
    expect(ship.cod_amount_paisa).toBe(95000);
    expect(ship.settled_amount_paisa).toBe(95000);
    expect(ship.outstanding_paisa).toBe(0);
  });
});

describe('advanced reports', () => {
  it('sales by product/category/courier + profit by order (underscore names too)', async () => {
    const { courier } = await seedShop();
    await settleAll(courier.id, 100000);

    const byProduct = await report('sales_by_product');
    const widget = byProduct.rows.find((r: Any) => r.product_name === 'Widget');
    expect(widget).toMatchObject({ sku: 'W-1', category: 'Gadgets', orders: 1,
      qty_sold: 1, revenue_paisa: 100000, cogs_paisa: 40000, gross_profit_paisa: 60000 });

    const byCategory = await report('sales_by_category');
    expect(byCategory.rows[0]).toMatchObject({ category: 'Gadgets',
      revenue_paisa: 100000, gross_profit_paisa: 60000 });

    const byCourier = await report('sales_by_courier');
    expect(byCourier.rows[0]).toMatchObject({ courier_name: 'FastCourier', orders: 1,
      revenue_paisa: 108000, courier_charge_paisa: 7000, cod_paisa: 100000,
      settled_paisa: 100000, outstanding_paisa: 0 });

    const profit = await report('profit_by_order');
    expect(profit.rows).toHaveLength(1);
    expect(profit.rows[0]).toMatchObject({ revenue_paisa: 108000, cogs_paisa: 40000,
      courier_charge_paisa: 7000, profit_paisa: 108000 - 40000 - 7000,
      paid_paisa: 108000, due_paisa: 0 });

    const csv = await call('reports.exportCsv', { name: 'profit_by_order', ...WIDE });
    expect(csv.csv).toContain('order_code');
    expect(csv.csv).toContain('61000');
  });

  it('customer and supplier ledgers carry running balances', async () => {
    const { courier, supplier } = await seedShop();
    await settleAll(courier.id, 100000);

    const cust = await report('customer_ledger');
    const nusrat = cust.rows.filter((r: Any) => r.customer_name === 'Nusrat');
    expect(nusrat.map((r: Any) => r.type)).toEqual(['order', 'payment', 'cod_settlement']);
    expect(nusrat[nusrat.length - 1].balance_paisa).toBe(0);
    const due = cust.rows.filter((r: Any) => r.customer_name === 'Due Customer');
    expect(due[due.length - 1].balance_paisa).toBe(96000);
    // Filtered ledger + opening balance carried into a later window.
    const customers = await call('customers.list', { search: 'Nusrat' });
    const filtered = await report('customer-ledger',
      { filters: { customerId: customers.rows[0].id } });
    expect(filtered.rows.every((r: Any) => r.customer_name === 'Nusrat')).toBe(true);
    await expect(report('customer-ledger', { filters: { customerId: 'nope' } }))
      .rejects.toThrow(/Customer not found/);

    const sup = await report('supplier_ledger', { filters: { supplierId: supplier.id } });
    expect(sup.rows.map((r: Any) => r.type)).toEqual(['purchase', 'payment']);
    expect(sup.rows[sup.rows.length - 1].balance_paisa).toBe(150000);
  });

  it('stock aging buckets, reorder suggestions, courier performance, due reminders', async () => {
    const { courier, widget } = await seedShop();
    // Age the widget FIFO layer by 100 days.
    (svc as Any).db.prepare(
      "UPDATE stock_layers SET created_at = ? WHERE product_id = ?")
      .run(new Date(Date.now() - 100 * 86400_000).toISOString(), widget.id);
    const aging = await report('stock_aging');
    const w = aging.rows.find((r: Any) => r.product_name === 'Widget');
    expect(w.qty_91_180).toBe(9); // 10 purchased - 1 delivered
    expect(w.stock_value_paisa).toBe(9 * 40000);
    expect(aging.totals.stock_value_paisa).toBeGreaterThan(0);

    const reorder = await report('reorder_suggestions',
      { filters: { days: 30, leadDays: 14 } });
    // Gadget: available 18 after reserving 2, min 5, no delivered sales yet
    // but available > min -> not suggested. Widget sells 1/30d, available 9.
    expect(reorder.rows.find((r: Any) => r.product_name === 'Gadget')).toBeUndefined();
    // Force low stock: suggest reorder from velocity + min stock.
    (svc as Any).db.prepare(
      'UPDATE products SET current_stock = 1, reserved_stock = 0 WHERE id = ?')
      .run(widget.id);
    const reorder2 = await report('reorder-suggestions',
      { filters: { days: 30, leadDays: 14 } });
    const rw = reorder2.rows.find((r: Any) => r.product_name === 'Widget');
    expect(rw.qty_sold_window).toBe(1);
    expect(rw.suggested_order_qty).toBe(Math.ceil((1 / 30) * 14) + 3 - 1);

    await settleAll(courier.id, 95000); // shortfall 5000
    const perf = await report('courier_performance');
    expect(perf.rows[0]).toMatchObject({ courier_name: 'FastCourier', parcels: 1,
      delivered: 1, delivery_rate_pct: 100, cod_outstanding_paisa: 5000,
      settlement_shortfall_paisa: 5000 });

    const reminders = await report('customer_due_reminders');
    expect(reminders.rows).toHaveLength(1); // Nusrat's COD is courier-held
    expect(reminders.rows[0]).toMatchObject({ customer_name: 'Due Customer',
      phone: '01755555555', due_paisa: 96000 });
    expect(reminders.rows[0].days_overdue).toBeGreaterThanOrEqual(19);
    expect(reminders.totals.due_paisa).toBe(96000);
  });
});

describe('order timeline, export pack, barcode labels, settings', () => {
  it('timeline merges status, payments, shipment, settlement chronologically', async () => {
    const { courier, order } = await seedShop();
    await settleAll(courier.id, 100000);
    const tl = await call('orders.getTimeline', { id: order.id });
    expect(tl.orderCode).toBe(order.code);
    const types = tl.events.map((e: Any) => e.type);
    expect(types[0]).toBe('created');
    expect(types).toContain('status');
    expect(types).toContain('payment');
    expect(types).toContain('shipment');
    expect(types).toContain('cod_settlement');
    const ats = tl.events.map((e: Any) => e.at);
    expect([...ats].sort()).toEqual(ats);
    await expect(call('orders.getTimeline', { id: 'missing' }))
      .rejects.toThrow(/Order not found/);
    expect(isDemoReadMethod('orders.getTimeline')).toBe(true);
  });

  it('export pack returns CSVs for all entities and is demo-allowlisted', async () => {
    await seedShop();
    const pack = await call('reports.exportPack', {});
    expect(Object.keys(pack.files).sort()).toEqual([
      'customers.csv', 'expenses.csv', 'orders.csv', 'payments.csv',
      'products.csv', 'suppliers.csv']);
    expect(pack.files['products.csv']).toContain('Widget');
    expect(pack.files['orders.csv']).toContain('Due (৳)'); // DA-007 human headers/taka
    expect(pack.files['orders.csv']).not.toContain('_paisa');
    expect(pack.counts['orders.csv']).toBe(2);
    expect(isDemoReadMethod('reports.exportPack')).toBe(true);
    // Date filter narrows dated entities only.
    const filtered = await call('reports.exportPack',
      { from: daysAgo(1), to: daysAgo(0) });
    expect(filtered.counts['orders.csv']).toBe(1);
    expect(filtered.counts['products.csv']).toBe(2);
  });

  it('barcode-labels sheet + compact invoice + language setting', async () => {
    const { widget, gadget, order } = await seedShop();
    const sheet = await call('print.render', { kind: 'barcode-labels',
      items: [{ productId: widget.id, qty: 2 }, { productId: gadget.id, qty: 1 }] });
    expect(sheet.labelCount).toBe(3);
    expect(sheet.html).toContain('WID001');
    expect(sheet.html).toContain('<svg');
    expect(sheet.html.match(/class="label"/g)).toHaveLength(3);
    const byIds = await call('print.render',
      { kind: 'barcode-labels', productIds: [widget.id] });
    expect(byIds.labelCount).toBe(1);
    await expect(call('print.render', { kind: 'barcode-labels', items: [] }))
      .rejects.toThrow(/requires items/);

    await call('settings.update', { language: 'bn', invoiceTemplate: 'compact' });
    const settings = await call('settings.get', {});
    expect(settings.language).toBe('bn');
    expect(settings.invoiceTemplate).toBe('compact');
    const invoice = await call('print.render', { kind: 'a4-invoice', orderId: order.id });
    expect(invoice.html).toContain('class="compact"');
    await expect(call('settings.update', { language: 'fr' }))
      .rejects.toThrow(/language must be/);
    await expect(call('settings.update', { invoiceTemplate: 'fancy' }))
      .rejects.toThrow(/invoiceTemplate must be/);
  });

  it('permissions: reports.view can run reports but not export pack/timeline', async () => {
    const { order } = await seedShop();
    await call('roles.create', { data: { name: 'Report Viewer',
      permissions: { reports: ['view'] } } });
    await call('users.create', { data: { username: 'viewer',
      password: 'viewerpass1', name: 'Viewer', roleName: 'Report Viewer' } });
    const login = await svc.dispatch('auth.login',
      { username: 'viewer', password: 'viewerpass1' }) as Any;
    const asViewer = (m: string, p: Any = {}): Promise<Any> =>
      svc.dispatch(m, { ...p, _token: login.token }) as Promise<Any>;
    await expect(asViewer('reports.run', { name: 'profit-by-order', ...WIDE }))
      .resolves.toBeTruthy();
    await expect(asViewer('reports.exportPack', {}))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(asViewer('reports.exportCsv', { name: 'sales', ...WIDE }))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(asViewer('orders.getTimeline', { id: order.id }))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('demo mode: new reads work, mutations still blocked', () => {
  it('advanced reports, timeline and export pack run read-only in demo', async () => {
    const demoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvian-feat-demo-'));
    const demo = new ZorvianService({
      dbPath: path.join(demoDir, 'zorvian-demo.db'), dataDir: demoDir, demo: true,
      verifyLicense: () => ({ valid: false }),
      getFingerprint: async () => { throw new Error('demo must not fingerprint'); },
    });
    try {
      for (const name of ['sales-by-courier', 'customer-ledger', 'supplier-ledger',
        'stock-aging', 'reorder-suggestions', 'courier-performance',
        'profit-by-order', 'customer-due-reminders']) {
        const r = await demo.dispatch('reports.run', { name, ...WIDE }) as Any;
        expect(r.name, name).toBe(name);
        expect(Array.isArray(r.rows)).toBe(true);
      }
      const orders = await demo.dispatch('orders.list', { limit: 1 }) as Any;
      const tl = await demo.dispatch('orders.getTimeline',
        { id: orders.rows[0].id }) as Any;
      expect(tl.events.length).toBeGreaterThan(0);
      const pack = await demo.dispatch('reports.exportPack', {}) as Any;
      expect(pack.files['products.csv']).toContain('Product Name');
      const products = await demo.dispatch('products.list', { limit: 1 }) as Any;
      const sheet = await demo.dispatch('print.render',
        { kind: 'barcode-labels', productIds: [products.rows[0].id] }) as Any;
      expect(sheet.labelCount).toBe(1);
      await expect(demo.dispatch('orders.create', { items: [] }))
        .rejects.toMatchObject({ code: 'DEMO_READ_ONLY' });
    } finally {
      demo.close(); fs.rmSync(demoDir, { recursive: true, force: true });
    }
  });
});

describe('M4 password policy + hashing', () => {
  it('new hashes store scrypt params; legacy hashes still verify; truncated fails', () => {
    const h = hashPassword('correct horse battery');
    expect(h).toMatch(/^scrypt:32768:8:1:[0-9a-f]{32}:[0-9a-f]{128}$/);
    expect(verifyPassword('correct horse battery', h)).toBe(true);
    expect(verifyPassword('wrong', h)).toBe(false);
    // Legacy format (Node defaults N=16384, no stored params).
    const salt = Buffer.from('0123456789abcdef0123456789abcdef', 'hex');
    const legacy = `scrypt:${salt.toString('hex')}:${
      scryptSync('old-password', salt, 64).toString('hex')}`;
    expect(verifyPassword('old-password', legacy)).toBe(true);
    expect(verifyPassword('old-password', legacy.slice(0, -8))).toBe(false);
    expect(verifyPassword('x', 'scrypt:999999999:8:1:aa:bb')).toBe(false);
    expect(MIN_PASSWORD_LENGTH).toBe(10);
  });

  it('short passwords rejected at setup/create/change; existing login unaffected', async () => {
    await expect(call('users.create', { data: { username: 'shorty',
      password: 'short123', roleName: 'Manager' } }))
      .rejects.toThrow(/at least 10 characters/);
    await expect(call('auth.changePassword',
      { currentPassword: 'secret1234', newPassword: 'short123' }))
      .rejects.toThrow(/at least 10 characters/);
    // Unknown user and wrong password give the identical generic error.
    const e1 = await svc.dispatch('auth.login',
      { username: 'ghost', password: 'whatever123' }).catch((e: Any) => e);
    const e2 = await svc.dispatch('auth.login',
      { username: 'admin', password: 'whatever123' }).catch((e: Any) => e);
    expect(e1.code).toBe('INVALID_CREDENTIALS');
    expect(e1.message).toBe(e2.message);
    // A pre-policy (short) password hash in the DB still logs in.
    (svc as Any).db.prepare('UPDATE users SET password_hash = ? WHERE username = ?')
      .run(hashPassword('short1'), 'admin');
    await expect(svc.dispatch('auth.login',
      { username: 'admin', password: 'short1' })).resolves.toBeTruthy();
  });
});

describe('M8 fuzzy fingerprint', () => {
  const H = (c: string): string => c.repeat(64).slice(0, 64);
  const payload = (components: Any): LicensePayload => ({
    ...PAYLOAD, deviceFingerprint: H('f'), deviceComponents: components });
  const device = (components: Any): Any => ({ fingerprint: H('e'), components });

  it('requires >=2 distinct strong component types matching by name', () => {
    const licensed = { systemUuid: H('a'), motherboardSerial: H('b'), biosSerial: H('c') };
    expect(deviceMatches(payload(licensed),
      device({ systemUuid: H('a'), motherboardSerial: H('b') }))).toBe(true);
    // One match only (bios changed, motherboard gone): fail.
    expect(deviceMatches(payload(licensed),
      device({ systemUuid: H('a'), biosSerial: H('d') }))).toBe(false);
    // Single-component license can never fuzzy-pass.
    expect(deviceMatches(payload({ systemUuid: H('a') }),
      device({ systemUuid: H('a') }))).toBe(false);
    // Cross-name matches do not count.
    expect(deviceMatches(payload(licensed),
      device({ systemUuid: H('b'), motherboardSerial: H('a') }))).toBe(false);
    // Duplicate hash under two names counts once.
    expect(deviceMatches(
      payload({ systemUuid: H('a'), motherboardSerial: H('a') }),
      device({ systemUuid: H('a'), motherboardSerial: H('a') }))).toBe(false);
    // Weak identifiers (CPU model / hostname) do not count.
    expect(deviceMatches(
      payload({ processorId: H('a'), hostFallback: H('b'), systemUuid: H('c') }),
      device({ processorId: H('a'), hostFallback: H('b'), systemUuid: H('c') })))
      .toBe(false);
    // Bare hash list: deduped, needs 2 distinct strong matches.
    expect(deviceMatches(payload([H('a'), H('a')]),
      device({ systemUuid: H('a'), motherboardSerial: H('b') }))).toBe(false);
    expect(deviceMatches(payload([H('a'), H('b')]),
      device({ systemUuid: H('a'), motherboardSerial: H('b') }))).toBe(true);
    // Exact fingerprint still passes.
    expect(deviceMatches(payload(licensed),
      { fingerprint: H('f'), components: {} })).toBe(true);
  });

  it('placeholder-serial hashes are ignored', () => {
    const placeholderHash = createHash('sha256')
      .update('zorvian-component:motherboardSerial:to be filled by o.e.m.')
      .digest('hex');
    const licensed = { systemUuid: H('a'), motherboardSerial: placeholderHash };
    expect(deviceMatches(payload(licensed),
      device({ systemUuid: H('a'), motherboardSerial: placeholderHash }))).toBe(false);
    // Empty / junk hashes never count.
    expect(deviceMatches(payload({ systemUuid: '', motherboardSerial: 'xyz' }),
      device({ systemUuid: '', motherboardSerial: 'xyz' }))).toBe(false);
  });
});

describe('M9 hashed sessions + idle timeout', () => {
  it('DB stores only the token hash; idle sessions expire; activity refreshes', async () => {
    const rows = (svc as Any).db.prepare('SELECT token FROM sessions').all() as Any[];
    expect(rows.map((r) => r.token)).toContain(hashSessionToken(token));
    expect(rows.map((r) => r.token)).not.toContain(token);

    // Idle > 12h (absolute expiry still in future) -> rejected + deleted.
    (svc as Any).db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token = ?')
      .run(new Date(Date.now() - 13 * 3600_000).toISOString(), hashSessionToken(token));
    await expect(call('auth.me', {})).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    const left = (svc as Any).db.prepare(
      'SELECT COUNT(*) AS n FROM sessions WHERE token = ?')
      .get(hashSessionToken(token)) as Any;
    expect(Number(left.n)).toBe(0);

    // Fresh login works and last_seen_at refreshes on use.
    const login = await svc.dispatch('auth.login',
      { username: 'admin', password: 'secret1234' }) as Any;
    (svc as Any).db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token = ?')
      .run(new Date(Date.now() - 3600_000).toISOString(), hashSessionToken(login.token));
    await svc.dispatch('auth.me', { _token: login.token });
    const row = (svc as Any).db.prepare(
      'SELECT last_seen_at FROM sessions WHERE token = ?')
      .get(hashSessionToken(login.token)) as Any;
    expect(Date.now() - Date.parse(row.last_seen_at)).toBeLessThan(60_000);
    // Logout by raw token deletes the hashed row.
    await svc.dispatch('auth.logout', { _token: login.token });
    await expect(svc.dispatch('auth.me', { _token: login.token }))
      .rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('migration v3 hashes pre-existing plaintext session tokens in place', async () => {
    const { openDatabase, SCHEMA_VERSION } = await import('../src/main/db');
    expect(SCHEMA_VERSION).toBe(6);
    const migDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvian-mig-'));
    try {
      const dbPath = path.join(migDir, 'old.db');
      const db = openDatabase(dbPath);
      // Simulate a v2 database with a plaintext token.
      db.exec('PRAGMA user_version = 2');
      db.prepare(`INSERT INTO roles(id,name,permissions,is_system,is_owner,created_at)
                  VALUES('r1','Owner','{}',1,1,'2026-01-01')`).run();
      db.prepare(`INSERT INTO users(id,username,password_hash,name,role_id,active,created_at)
                  VALUES('u1','admin','x','Admin','r1',1,'2026-01-01')`).run();
      const raw = 'a'.repeat(64);
      db.prepare(`INSERT INTO sessions(token,user_id,created_at,expires_at,last_seen_at)
                  VALUES(?,'u1','2026-01-01','2100-01-01','2026-01-01')`).run(raw);
      db.close();
      const migrated = openDatabase(dbPath);
      const row = migrated.prepare('SELECT token FROM sessions').get() as Any;
      expect(row.token).toBe(createHash('sha256').update(raw).digest('hex'));
      migrated.close();
    } finally {
      fs.rmSync(migDir, { recursive: true, force: true });
    }
  });
});

describe('payment methods (owner contract) + H4 core fixes', () => {
  it('every canonical method round-trips payment + named account balance', async () => {
    const methods: Array<[string, string]> = [
      ['cash', 'Cash'], ['bank', 'Bank'], ['bkash', 'bKash'], ['nagad', 'Nagad'],
      ['rocket', 'Rocket'], ['upay', 'Upay'], ['card', 'Card'],
      ['other_mfs', 'Other MFS'],
    ];
    const before = new Map((await call('accounts.list', {})).rows
      .map((a: Any) => [a.name, a.balance_paisa]));
    for (const [method] of methods) {
      const pay = await call('payments.create', {
        direction: 'in', partyType: 'customer', amountPaisa: 1000, method,
        note: `method ${method}`,
      });
      expect(pay.method).toBe(method);
    }
    const after = new Map((await call('accounts.list', {})).rows
      .map((a: Any) => [a.name, a.balance_paisa]));
    for (const [, account] of methods) {
      expect(after.get(account) - (before.get(account) ?? 0), account).toBe(1000);
    }
  });

  it('legacy spellings normalise; invalid methods are rejected everywhere', async () => {
    const legacy = await call('payments.create', {
      direction: 'in', partyType: 'customer', amountPaisa: 500,
      method: 'Bank Transfer',
    });
    expect(legacy.method).toBe('bank');
    const mfs = await call('payments.create', {
      direction: 'in', partyType: 'customer', amountPaisa: 500,
      method: 'mobile_banking',
    });
    expect(mfs.method).toBe('other_mfs');
    await expect(call('payments.create', {
      direction: 'in', partyType: 'customer', amountPaisa: 500, method: 'bitcoin',
    })).rejects.toThrow(/Invalid payment method/);
    await expect(call('expenses.create', {
      data: { amountPaisa: 500, method: 'paypal' },
    })).rejects.toThrow(/Invalid payment method/);
    await expect(call('income.create', {
      data: { amountPaisa: 500, method: 'exchange_credit' },
    })).rejects.toThrow(/Invalid payment method/);
    const product = await call('products.create', { data: {
      name: 'Method Widget', sku: 'MW-1', purchasePricePaisa: 100,
      sellingPricePaisa: 200, currentStock: 5 } });
    await expect(call('orders.create', {
      customer: { name: 'Bad Method', phone: '01766666666' },
      items: [{ productId: product.id, qty: 1 }], paymentMethod: 'venmo',
    })).rejects.toThrow(/Invalid payment method/);
    const upayOrder = await call('orders.create', {
      customer: { name: 'Upay Customer', phone: '01777777777' },
      items: [{ productId: product.id, qty: 1 }],
      advancePaisa: 100, paymentMethod: 'upay',
    });
    expect(upayOrder.payment_method).toBe('upay');
  });

  it('DA-010: customers list carries real totals; DA-042: income rejects expense category', async () => {
    const { dueOrder } = await seedShop();
    const customers = await call('customers.list', {});
    const due = customers.rows.find((c: Any) => c.name === 'Due Customer');
    expect(due.totalPurchasePaisa).toBe(dueOrder.total_paisa);
    expect(due.duePaisa).toBeGreaterThan(0);
    const expenseCats = await call('expenseCategories.list', {});
    const incomeCats = await call('incomeCategories.list', {});
    expect(incomeCats.rows.map((c: Any) => c.name)).toContain('Commission');
    await expect(call('income.create', {
      data: { amountPaisa: 1000, method: 'upay',
        categoryId: expenseCats.rows[0].id },
    })).rejects.toThrow(/not an income category/);
    const income = await call('income.create', {
      data: { amountPaisa: 1000, method: 'upay',
        categoryId: incomeCats.rows[0].id, note: 'Upay income' },
    });
    expect(income.method).toBe('upay');
  });

  it('DA-007: CSV import accepts human headers with taka prices', async () => {
    const res = await call('import.csv', {
      entity: 'products',
      csv: 'Product Name,SKU,Purchase Price (৳),Selling Price (৳),Current Stock\n' +
        'Human Widget,HW-1,400,750.50,3\n',
    });
    expect(res.created).toBe(1);
    const found = await call('products.list', { search: 'Human Widget' });
    expect(found.rows[0].purchase_price_paisa).toBe(40000);
    expect(found.rows[0].selling_price_paisa).toBe(75050);
  });

  it('DA-011/048/050: print honours settings, BN labels, one COD figure', async () => {
    const { order } = await seedShop();
    await call('settings.update', { data: {
      printFontSize: 15, printAlignment: 'left', printMarginMm: 8,
      thermalWidth: 58, dateFormat: 'DD MMM YYYY',
    } });
    const thermal = await call('print.render',
      { kind: 'thermal', orderId: order.id, lang: 'bn' });
    expect(thermal.kind).toBe('thermal58'); // default thermal width consumed
    expect(thermal.html).toContain('font-size: 15px');
    expect(thermal.html).toContain('text-align: left');
    expect(thermal.html).toContain('COD আদায়');
    expect(thermal.html).toContain('পরিশোধিত');
    expect(thermal.html).not.toContain('Advance / Paid');
    const slip = await call('print.render',
      { kind: 'a4-slip', orderId: order.id, lang: 'en' });
    expect(slip.html).toContain('@page { size: 210mm 297mm; margin: 8mm; }');
    expect(slip.html).toContain('COD Collection Amount');
    expect(slip.html).not.toContain('Remaining (COD)');
    expect(slip.html).not.toContain('- ৳');
    const invoice = await call('print.render',
      { kind: 'a4-invoice', orderId: order.id, invoiceTemplate: 'compact' });
    expect(invoice.html).toContain('class="compact"');
    expect(invoice.html).toContain('Remaining (COD)');
    expect(invoice.html).not.toContain('COD Collection Amount');
  });
});
