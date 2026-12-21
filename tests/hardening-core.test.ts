import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ZorvianService } from '../src/main/service';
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

async function makeProduct(name: string, stock = 10, cost = 30000, price = 60000): Promise<any> {
  return call('products.create', { data: {
    name, sku: `SKU-${name}`, purchasePricePaisa: cost, sellingPricePaisa: price,
    currentStock: stock, minStock: 1 } });
}
async function cashTotal(): Promise<number> {
  const accounts = await call('accounts.list', {});
  return accounts.rows.reduce((s: number, a: any) => s + a.balance_paisa, 0);
}
async function dashboard(): Promise<any> {
  return call('dashboard.summary', { from: '2000-01-01', to: '2100-01-01' });
}

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvian-hardening-'));
  svc = await makeService();
});
afterEach(() => { svc.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('exchange credit applied as non-cash advance', () => {
  it('equal-value exchange: replacement fully covered, no cash moves, revenue not double-counted', async () => {
    const a = await makeProduct('Alpha', 5, 30000, 60000);
    const b = await makeProduct('Beta', 5, 35000, 60000);
    const order = await call('orders.create', {
      customer: { name: 'Karim', phone: '01711111111' },
      items: [{ productId: a.id, qty: 1, unitPricePaisa: 60000 }],
      advancePaisa: 60000, paymentMethod: 'cash',
    });
    await call('orders.setStatus', { id: order.id, status: 'delivered' });
    const cashBefore = await cashTotal();

    const full = await call('orders.get', { id: order.id });
    const ret = await call('returns.create', {
      orderId: order.id, type: 'exchange', reason: 'Wrong size', restock: true,
      items: [{ orderItemId: full.items[0].id, qty: 1 }],
      exchangeItems: [{ productId: b.id, qty: 1, unitPricePaisa: 60000 }],
    });
    expect(ret.exchangeAdvancePaisa).toBe(60000);
    expect(ret.exchangeRemainderRefundPaisa).toBe(0);
    expect(ret.exchangeOrder.paid_paisa).toBe(60000);
    expect(ret.exchangeOrder.advance_paisa).toBe(60000);
    expect(ret.exchangeOrder.codAmountPaisa).toBe(0);
    // Credit is non-cash: account balances unchanged by the exchange.
    expect(await cashTotal()).toBe(cashBefore);
    // Payment row exists and is clearly marked non-cash.
    const pays = await call('payments.list', { orderId: ret.exchangeOrder.id });
    expect(pays.rows).toHaveLength(1);
    expect(pays.rows[0].method).toBe('exchange_credit');
    expect(pays.rows[0].account_id).toBeNull();

    await call('orders.setStatus', { id: ret.exchangeOrder.id, status: 'delivered' });
    const dash = await dashboard();
    // Revenue: original 60000 - return 60000 + replacement 60000.
    expect(dash.totalRevenuePaisa).toBe(60000);
    // COGS: original reversed on restock, replacement cost recognised.
    expect(dash.cogsPaisa).toBe(35000);
    expect(dash.customerDuePaisa).toBe(0);
    // Cash-flow report must not show the credit as cash in.
    const cf = await call('reports.run', { name: 'cash-flow', from: '2000-01-01', to: '2100-01-01' });
    expect(cf.totals.cash_in_paisa).toBe(60000); // only the original advance
  });

  it('cheaper replacement: surplus credit is refunded in cash, no phantom due', async () => {
    const a = await makeProduct('Alpha2', 5, 30000, 60000);
    const b = await makeProduct('Beta2', 5, 20000, 40000);
    const order = await call('orders.create', {
      customer: { name: 'Rahim', phone: '01722222222' },
      items: [{ productId: a.id, qty: 1, unitPricePaisa: 60000 }],
      advancePaisa: 60000, paymentMethod: 'cash',
    });
    await call('orders.setStatus', { id: order.id, status: 'delivered' });
    const cashBefore = await cashTotal();
    const full = await call('orders.get', { id: order.id });
    const ret = await call('returns.create', {
      orderId: order.id, type: 'exchange', restock: true,
      items: [{ orderItemId: full.items[0].id, qty: 1 }],
      exchangeItems: [{ productId: b.id, qty: 1, unitPricePaisa: 40000 }],
    });
    expect(ret.exchangeAdvancePaisa).toBe(40000);
    expect(ret.exchangeRemainderRefundPaisa).toBe(20000);
    expect(ret.refund_paisa).toBe(20000);
    expect(ret.exchangeOrder.paid_paisa).toBe(40000);
    expect(await cashTotal()).toBe(cashBefore - 20000); // surplus actually paid out
    const dash = await dashboard();
    expect(dash.customerDuePaisa).toBe(0);
  });

  it('pricier replacement: customer owes only the difference', async () => {
    const a = await makeProduct('Alpha3', 5, 30000, 60000);
    const b = await makeProduct('Beta3', 5, 50000, 90000);
    const order = await call('orders.create', {
      customer: { name: 'Nusrat', phone: '01733333333' },
      items: [{ productId: a.id, qty: 1, unitPricePaisa: 60000 }],
      advancePaisa: 60000, paymentMethod: 'cash',
    });
    await call('orders.setStatus', { id: order.id, status: 'delivered' });
    const full = await call('orders.get', { id: order.id });
    const ret = await call('returns.create', {
      orderId: order.id, type: 'exchange', restock: true,
      items: [{ orderItemId: full.items[0].id, qty: 1 }],
      exchangeItems: [{ productId: b.id, qty: 1, unitPricePaisa: 90000 }],
      exchangeDeliveryChargePaisa: 6000,
    });
    expect(ret.exchangeAdvancePaisa).toBe(60000);
    expect(ret.exchangeOrder.total_paisa).toBe(96000);
    expect(ret.exchangeOrder.codAmountPaisa).toBe(36000);
    await call('orders.setStatus', { id: ret.exchangeOrder.id, status: 'delivered' });
    const dash = await dashboard();
    expect(dash.totalRevenuePaisa).toBe(96000); // 60000 - 60000 + 96000
    expect(dash.customerDuePaisa).toBe(36000);
  });

  it('partially-paid original: surplus offsets original due before any cash refund', async () => {
    const a = await makeProduct('Alpha4', 5, 30000, 60000);
    const b = await makeProduct('Beta4', 5, 20000, 40000);
    const order = await call('orders.create', {
      customer: { name: 'Y', phone: '01744444444' },
      items: [{ productId: a.id, qty: 1, unitPricePaisa: 60000 }],
      advancePaisa: 20000, paymentMethod: 'cash', // 40000 still owed
    });
    await call('orders.setStatus', { id: order.id, status: 'delivered' });
    const cashBefore = await cashTotal();
    const full = await call('orders.get', { id: order.id });
    const ret = await call('returns.create', {
      orderId: order.id, type: 'exchange', restock: true,
      items: [{ orderItemId: full.items[0].id, qty: 1 }],
      exchangeItems: [{ productId: b.id, qty: 1, unitPricePaisa: 40000 }],
    });
    // Credit 60000: 40000 to replacement, remaining 20000 offsets original due.
    expect(ret.exchangeAdvancePaisa).toBe(40000);
    expect(ret.exchangeOffsetPaisa).toBe(20000);
    expect(ret.exchangeRemainderRefundPaisa).toBe(0);
    expect(await cashTotal()).toBe(cashBefore); // no cash refunded
    const dash = await dashboard();
    // Customer paid 20000, owes 20000 more = 40000 replacement price. Correct.
    expect(dash.customerDuePaisa).toBe(20000);
  });
});

describe('scheduled automatic backup', () => {
  it('does nothing while disabled; runs when enabled and rotates only auto-backups', async () => {
    expect(svc.runAutoBackupIfDue()).toMatchObject({ ran: false, reason: 'disabled' });

    const backupDir = path.join(dir, 'backups');
    fs.mkdirSync(backupDir, { recursive: true });
    // Pre-existing files: 3 old auto-backups + 1 manual + 1 unrelated.
    const old = Date.now() - 10 * 86400_000;
    for (let i = 0; i < 3; i++) {
      const f = path.join(backupDir, `zorvian-auto-backup-old${i}.db`);
      fs.writeFileSync(f, 'x');
      fs.utimesSync(f, new Date(old + i * 1000), new Date(old + i * 1000));
    }
    fs.writeFileSync(path.join(backupDir, 'zorvian-backup-manual.db'), 'x');
    fs.writeFileSync(path.join(backupDir, 'notes.txt'), 'x');

    // Enabling via settings triggers an immediate due run (keep = 2).
    await call('settings.update', { data: {
      backupDir, autoBackup: true, autoBackupIntervalHours: 24, autoBackupKeep: 2 } });

    const files = fs.readdirSync(backupDir).sort();
    const autos = files.filter((f) => /^(merqo|zorvian)-auto-backup-/.test(f));
    expect(autos).toHaveLength(2); // newest legacy + the new merqo- one
    expect(autos.some((f) => f.startsWith('merqo-auto-backup-'))).toBe(true);
    expect(files).toContain('zorvian-backup-manual.db'); // manual preserved
    expect(files).toContain('notes.txt'); // unrelated preserved
    const created = autos.find((f) => f.startsWith('merqo-')) as string;
    expect(fs.statSync(path.join(backupDir, created)).size).toBeGreaterThan(0);
    const list = await call('backup.list', {});
    expect(list.some((b: any) => b.path.endsWith(created) && b.verified === 1)).toBe(true);

    // Not due again within the interval.
    expect(svc.runAutoBackupIfDue()).toMatchObject({ ran: false, reason: 'not-due' });
    // Due after the interval.
    const later = new Date(Date.now() + 25 * 3600_000);
    expect(svc.runAutoBackupIfDue(later)).toMatchObject({ ran: true });
  });

  it('failure is captured, audited and notified — never thrown', async () => {
    const blocker = path.join(dir, 'not-a-directory');
    fs.writeFileSync(blocker, 'x');
    // Bypass the settings.update immediate run by enabling first with a good
    // dir, then pointing backupDir at a file and forcing a due run.
    await call('settings.update', { data: { autoBackup: true, backupDir: path.join(dir, 'ok') } });
    await call('settings.update', { data: { backupDir: blocker } });
    const res = svc.runAutoBackupIfDue(new Date(Date.now() + 48 * 3600_000));
    expect(res.ran).toBe(false);
    expect(res.reason).toBe('failed');
    expect(String(res.error)).toBeTruthy();

    const dash = await dashboard();
    expect(dash.notifications.some((n: any) => n.type === 'auto_backup_failed')).toBe(true);
    const audit = await call('audit.list', { limit: 50 });
    expect(audit.some((a: any) => a.action === 'backup.auto.failed')).toBe(true);

    // Recovery clears the error notification.
    await call('settings.update', { data: { backupDir: path.join(dir, 'ok2') } });
    const ok = svc.runAutoBackupIfDue(new Date(Date.now() + 96 * 3600_000));
    expect(ok.ran).toBe(true);
    const dash2 = await dashboard();
    expect(dash2.notifications.some((n: any) => n.type === 'auto_backup_failed')).toBe(false);
  });

  it('rotation keeps newest N by mtime and ignores manual backups', () => {
    const backupDir = path.join(dir, 'rotate');
    fs.mkdirSync(backupDir, { recursive: true });
    const base = Date.now() - 86400_000;
    for (let i = 0; i < 5; i++) {
      const f = path.join(backupDir, `zorvian-auto-backup-${i}.db`);
      fs.writeFileSync(f, 'x');
      fs.utimesSync(f, new Date(base + i * 60_000), new Date(base + i * 60_000));
    }
    fs.writeFileSync(path.join(backupDir, 'zorvian-backup-keep.db'), 'x');
    const deleted = svc.rotateAutoBackups(backupDir, 2);
    expect(deleted).toHaveLength(3);
    expect(fs.readdirSync(backupDir).sort()).toEqual([
      'zorvian-auto-backup-3.db', 'zorvian-auto-backup-4.db', 'zorvian-backup-keep.db',
    ]);
  });
});

describe('valuation method honesty', () => {
  it('no valuationMethod setting is exposed; non-FIFO is rejected', async () => {
    const settings = await call('settings.get', {});
    expect(settings.valuationMethod).toBeUndefined();
    expect(settings.autoBackup).toBe(false);
    expect(settings.autoBackupIntervalHours).toBe(24);
    expect(settings.autoBackupKeep).toBe(14);
    await expect(call('settings.update', { data: { valuationMethod: 'weighted_average' } }))
      .rejects.toThrow(/FIFO/);
    const after = await call('settings.get', {});
    expect(after.valuationMethod).toBeUndefined();
  });
});
