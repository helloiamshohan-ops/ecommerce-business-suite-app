import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ZorvianService } from '../src/main/service';
import { formatBDT, parseAmountToPaisa, takaToPaisa } from '../src/shared/money';
import type { LicensePayload } from '../src/shared/types';

const PAYLOAD: LicensePayload = {
  v: 1, licenseId: 'lic-1', businessId: 'biz-1', businessName: 'Test Shop',
  ownerName: 'Owner', deviceFingerprint: 'fp-1', type: 'lifetime',
  issuedAt: new Date().toISOString(), expiresAt: null,
};

let dir: string;
let svc: ZorvianService;
let token: string;

async function makeService(): Promise<ZorvianService> {
  const s = new ZorvianService({
    dbPath: path.join(dir, 'test.db'), dataDir: dir, version: '0.1.0-test',
    verifyLicense: (key) => key === 'GOOD-KEY'
      ? { valid: true, payload: PAYLOAD } : { valid: false, reason: 'bad key' },
    getFingerprint: async () => ({ fingerprint: 'fp-1', components: { a: '1', b: '2' } }),
    encodeDeviceId: (d) => `ZDEV1.${d.fingerprint}`,
    formatDeviceId: (fp) => fp.toUpperCase(),
    isUsingDevelopmentPublicKey: () => true,
  });
  await s.dispatch('system.setupBusiness', {
    businessName: 'Test Shop', ownerName: 'Owner', phone: '01700000000',
    adminUsername: 'admin', adminPassword: 'secret1234',
  });
  await s.dispatch('system.activate', { licenseKey: 'GOOD-KEY' });
  const login = await s.dispatch('auth.login', { username: 'admin', password: 'secret1234' }) as any;
  token = login.token;
  return s;
}
const call = (method: string, params: Record<string, unknown> = {}): Promise<any> =>
  svc.dispatch(method, { ...params, _token: token });

async function makeProduct(name = 'Widget', stock = 10, cost = 50000, price = 80000): Promise<any> {
  return call('products.create', { data: {
    name, sku: `SKU-${name}`, purchasePricePaisa: cost, sellingPricePaisa: price,
    currentStock: stock, minStock: 2 } });
}

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvian-test-'));
  svc = await makeService();
});
afterEach(() => { svc.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('money', () => {
  it('formats BDT with BD grouping and parses amounts', () => {
    expect(formatBDT(123456)).toBe('৳1,234.56');
    expect(formatBDT(123456789)).toBe('৳12,34,567.89');
    expect(formatBDT(-5000)).toBe('-৳50.00');
    expect(parseAmountToPaisa('1,250.50')).toBe(125050);
    expect(parseAmountToPaisa('৳99')).toBe(9900);
    expect(takaToPaisa(10.005)).toBe(1001);
    expect(() => parseAmountToPaisa('abc')).toThrow();
  });
});

describe('licensing gate + status', () => {
  it('exposes ZDEV1 device id and dev-key warning; blocks unlicensed use', async () => {
    const status = await svc.dispatch('system.status', {}) as any;
    expect(status.licensed).toBe(true);
    expect(status.deviceId).toBe('ZDEV1.fp-1');
    expect(status.developmentKeyWarning).toBe(true);
    expect(status.business.id).toBe('biz-1'); // bound to license business identity

    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvian-unlic-'));
    const s2 = new ZorvianService({
      dbPath: path.join(dir2, 't.db'), dataDir: dir2,
      verifyLicense: () => ({ valid: false, reason: 'no' }),
      getFingerprint: async () => ({ fingerprint: 'x', components: {} }),
    });
    await expect(s2.dispatch('auth.login', { username: 'a', password: 'b' })).rejects.toThrow(/not licensed/);
    await expect(s2.dispatch('dashboard.summary', {})).rejects.toThrow(/not licensed/);
    s2.close(); fs.rmSync(dir2, { recursive: true, force: true });
  });
});

describe('order lifecycle: stock reserve/deduct + FIFO COGS + finance', () => {
  it('reserves on pending, deducts on ship, FIFO COGS on delivery', async () => {
    const p = await makeProduct('Widget', 0);
    // Two purchase layers at different costs: 5 @ ৳500, 5 @ ৳600.
    const supplier = await call('suppliers.create', { data: { name: 'Supplier A', phone: '018' } });
    await call('purchases.create', { supplierId: supplier.id, items: [{ productId: p.id, qty: 5, unitCostPaisa: 50000 }], paidPaisa: 250000, method: 'cash' });
    await call('purchases.create', { supplierId: supplier.id, items: [{ productId: p.id, qty: 5, unitCostPaisa: 60000 }], paidPaisa: 0 });
    let prod = await call('products.get', { id: p.id });
    expect(prod.current_stock).toBe(10);

    const order = await call('orders.create', {
      customer: { name: 'Karim', phone: '01711111111', address: 'Dhaka' },
      items: [{ productId: p.id, qty: 7, unitPricePaisa: 80000 }],
      deliveryChargePaisa: 6000, advancePaisa: 100000, paymentMethod: 'bkash',
    });
    expect(order.total_paisa).toBe(7 * 80000 + 6000);
    expect(order.paid_paisa).toBe(100000);
    prod = await call('products.get', { id: p.id });
    expect(prod.current_stock).toBe(10);       // still physical
    expect(prod.reserved_stock).toBe(7);       // reserved
    expect(prod.availableStock).toBe(3);

    await call('orders.setStatus', { id: order.id, status: 'shipped' });
    prod = await call('products.get', { id: p.id });
    expect(prod.current_stock).toBe(3);
    expect(prod.reserved_stock).toBe(0);

    const delivered = await call('orders.setStatus', { id: order.id, status: 'delivered' });
    // FIFO: 5×50000 + 2×60000 = 370000
    expect(delivered.cogs_paisa).toBe(370000);
    expect(delivered.revenue_recognized).toBe(1);

    const dash = await call('dashboard.summary', { from: '2000-01-01', to: '2100-01-01' });
    expect(dash.totalRevenuePaisa).toBe(566000);
    expect(dash.cogsPaisa).toBe(370000);
    expect(dash.grossProfitPaisa).toBe(196000);
    expect(dash.supplierDuePaisa).toBe(300000); // second purchase unpaid
    expect(dash.customerDuePaisa).toBe(566000 - 100000);
  });

  it('cancel releases reservation; insufficient stock is rejected', async () => {
    const p = await makeProduct('Gadget', 3);
    await expect(call('orders.create', {
      customer: { name: 'A', phone: '0172' }, items: [{ productId: p.id, qty: 4, unitPricePaisa: 1000 }],
    })).rejects.toThrow(/Insufficient/);
    const order = await call('orders.create', {
      customer: { name: 'A', phone: '0172' }, items: [{ productId: p.id, qty: 3, unitPricePaisa: 1000 }],
    });
    await call('orders.cancel', { id: order.id });
    const prod = await call('products.get', { id: p.id });
    expect(prod.reserved_stock).toBe(0);
    expect(prod.current_stock).toBe(3);
  });
});

describe('duplicate detection', () => {
  it('warns on duplicate order and duplicate customer phone', async () => {
    const p = await makeProduct('Dup', 20);
    const payload = {
      customer: { name: 'Rahim', phone: '01733333333', address: 'Mirpur' },
      items: [{ productId: p.id, qty: 1, unitPricePaisa: 50000 }], deliveryChargePaisa: 6000,
    };
    await call('orders.create', payload);
    await expect(call('orders.create', payload)).rejects.toMatchObject({ code: 'DUPLICATE_WARNING' });
    const ok = await call('orders.create', { ...payload, allowDuplicate: true });
    expect(ok.code).toBeTruthy();
    await expect(call('customers.create', { data: { name: 'Other', phone: '01733333333' } }))
      .rejects.toMatchObject({ code: 'DUPLICATE_WARNING' });
  });
});

describe('COD + courier settlement: no double counting', () => {
  it('settlement converts receivable to cash without new revenue', async () => {
    const p = await makeProduct('Parcel', 5, 40000, 100000);
    const courier = await call('couriers.create', { data: { name: 'Pathao-like', phone: '01' } });
    const order = await call('orders.create', {
      customer: { name: 'Nusrat', phone: '01744444444', address: 'Uttara' },
      items: [{ productId: p.id, qty: 1, unitPricePaisa: 100000 }],
      deliveryChargePaisa: 8000, advancePaisa: 8000, paymentMethod: 'bkash',
      courierId: courier.id, trackingId: 'TRK1', courierChargePaisa: 7000,
    });
    await call('orders.setStatus', { id: order.id, status: 'delivered' });
    let dash = await call('dashboard.summary', { from: '2000-01-01', to: '2100-01-01' });
    expect(dash.totalRevenuePaisa).toBe(108000);
    expect(dash.courierPendingPaisa).toBe(100000); // COD owed by courier
    expect(dash.totalExpensesPaisa).toBe(7000);    // courier charge expensed once
    const cashBefore = (await call('accounts.list', {})).rows
      .reduce((s: number, a: any) => s + a.balance_paisa, 0);

    const shipments = await call('courierShipments.list', { courierId: courier.id });
    const settlement = await call('settlements.create', {
      courierId: courier.id, amountPaisa: 100000, method: 'bank_transfer',
      shipmentIds: [shipments.rows[0].id],
    });
    expect(settlement.difference_paisa).toBe(0);
    dash = await call('dashboard.summary', { from: '2000-01-01', to: '2100-01-01' });
    expect(dash.courierPendingPaisa).toBe(0);
    expect(dash.totalRevenuePaisa).toBe(108000); // unchanged: no double count
    expect(dash.netProfitPaisa).toBe(108000 - 40000 - 7000);
    const cashAfter = (await call('accounts.list', {})).rows
      .reduce((s: number, a: any) => s + a.balance_paisa, 0);
    expect(cashAfter - cashBefore).toBe(100000);
  });

  it('settlement shortfall is recorded as an expense once', async () => {
    const p = await makeProduct('Short', 2, 10000, 50000);
    const courier = await call('couriers.create', { data: { name: 'C2' } });
    const order = await call('orders.create', {
      customer: { name: 'X', phone: '0175' }, items: [{ productId: p.id, qty: 1, unitPricePaisa: 50000 }],
      courierId: courier.id,
    });
    await call('orders.setStatus', { id: order.id, status: 'delivered' });
    const shipments = await call('courierShipments.list', { courierId: courier.id });
    const s = await call('settlements.create', {
      courierId: courier.id, amountPaisa: 48000, shipmentIds: [shipments.rows[0].id],
    });
    expect(s.difference_paisa).toBe(2000);
    const dash = await call('dashboard.summary', { from: '2000-01-01', to: '2100-01-01' });
    expect(dash.totalExpensesPaisa).toBe(2000);
    expect(dash.courierPendingPaisa).toBe(2000); // still outstanding on shipment
  });
});

describe('returns / refund / restock', () => {
  it('restocks, reverses COGS proportionally and refunds cash', async () => {
    const p = await makeProduct('Ret', 5, 30000, 60000);
    const order = await call('orders.create', {
      customer: { name: 'Y', phone: '0176' }, items: [{ productId: p.id, qty: 2, unitPricePaisa: 60000 }],
      advancePaisa: 120000, paymentMethod: 'cash',
    });
    await call('orders.setStatus', { id: order.id, status: 'delivered' });
    const full = await call('orders.get', { id: order.id });
    const ret = await call('returns.create', {
      orderId: order.id, type: 'return', reason: 'Changed mind', restock: true,
      items: [{ orderItemId: full.items[0].id, qty: 1 }], refundPaisa: 60000, method: 'cash',
    });
    expect(ret.value_paisa).toBe(60000);
    const prod = await call('products.get', { id: p.id });
    expect(prod.current_stock).toBe(4); // 5 - 2 sold + 1 restocked
    const dash = await call('dashboard.summary', { from: '2000-01-01', to: '2100-01-01' });
    expect(dash.totalRevenuePaisa).toBe(60000); // 120000 - 60000 returned
    expect(dash.cogsPaisa).toBe(30000);         // one unit COGS reversed
    expect(dash.netProfitPaisa).toBe(30000);
  });
});

describe('RBAC', () => {
  it('denies restricted role server-side', async () => {
    await call('users.create', { data: { username: 'warehouse', password: 'secret1234', name: 'WH', roleName: 'Warehouse Staff' } });
    const login = await svc.dispatch('auth.login', { username: 'warehouse', password: 'secret1234' }) as any;
    const asWh = (m: string, params: Record<string, unknown> = {}): Promise<any> =>
      svc.dispatch(m, { ...params, _token: login.token });
    await expect(asWh('expenses.create', { amountPaisa: 1000 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(asWh('users.list', {})).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(asWh('dashboard.summary', {})).resolves.toBeTruthy();
    await expect(svc.dispatch('dashboard.summary', { _token: 'bogus' })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });
});

describe('backup / restore', () => {
  it('creates verified backup and restores it', async () => {
    await makeProduct('BackupItem', 1);
    const backup = await call('backup.create', {});
    expect(backup.verified).toBe(true);
    expect(fs.existsSync(backup.path)).toBe(true);
    await makeProduct('AfterBackup', 1);
    let list = await call('products.list', { search: 'AfterBackup' });
    expect(list.total).toBe(1);
    await expect(call('backup.restore', { path: backup.path })).rejects.toThrow(/confirm/);
    const restored = await call('backup.restore', { path: backup.path, confirm: true });
    expect(restored.ok).toBe(true);
    // Sessions were in the restored DB; sign in again.
    const login = await svc.dispatch('auth.login', { username: 'admin', password: 'secret1234' }) as any;
    token = login.token;
    list = await call('products.list', { search: 'AfterBackup' });
    expect(list.total).toBe(0);
    list = await call('products.list', { search: 'BackupItem' });
    expect(list.total).toBe(1);
  });
});

describe('reports, print, import, LAN idempotency', () => {
  it('runs P&L report and renders print HTML', async () => {
    const p = await makeProduct('Rep', 3, 20000, 50000);
    const order = await call('orders.create', {
      customer: { name: 'Z', phone: '0177', address: 'Banani' },
      items: [{ productId: p.id, qty: 1, unitPricePaisa: 50000 }], advancePaisa: 10000,
    });
    await call('orders.setStatus', { id: order.id, status: 'delivered' });
    const pnl = await call('reports.run', { name: 'profit-loss', from: '2000-01-01', to: '2100-01-01' });
    expect(pnl.rows.find((r: any) => r.item === 'Net profit').amount_paisa).toBe(30000);
    const csv = await call('reports.exportCsv', { name: 'sales-by-product', from: '2000-01-01', to: '2100-01-01' });
    expect(csv.csv).toContain('Rep');
    for (const kind of ['thermal58', 'thermal80', 'a4-slip', 'a4-invoice']) {
      const out = await call('print.render', { kind, orderId: order.id });
      expect(out.html).toContain(order.code);
      expect(out.html).toContain('COD');
    }
  });

  it('imports products from CSV with taka prices', async () => {
    const res = await call('import.csv', {
      entity: 'products',
      csv: 'name,sku,purchasePrice,sellingPrice,currentStock\nImported A,IMP-1,100,150,4\nImported B,IMP-2,200,260,0\n',
    });
    expect(res.created).toBe(2);
    expect(res.errors).toEqual([]);
    const list = await call('products.list', { search: 'Imported A' });
    expect(list.rows[0].selling_price_paisa).toBe(15000);
    expect(list.rows[0].current_stock).toBe(4);
  });

  it('LAN host serves RPC and idempotency prevents duplicate orders', async () => {
    const p = await makeProduct('LanItem', 5);
    const host = await call('lan.startHost', { port: 0 });
    expect(host.port).toBeGreaterThan(0);
    const payload = {
      method: 'orders.create',
      params: { _token: token, _idem: 'test-idem-1',
        customer: { name: 'LAN', phone: '0178' },
        items: [{ productId: p.id, qty: 1, unitPricePaisa: 1000 }], allowDuplicate: true },
    };
    const url = `http://127.0.0.1:${host.port}/rpc`;
    const r1 = await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })).json() as any;
    const r2 = await (await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })).json() as any;
    expect(r1.ok).toBe(true);
    expect(r2.data.id).toBe(r1.data.id); // same order, not a duplicate
    const orders = await call('orders.list', {});
    expect(orders.total).toBe(1);
    await call('lan.stopHost', {});
  });
});
