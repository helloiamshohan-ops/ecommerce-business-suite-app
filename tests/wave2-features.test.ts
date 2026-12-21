/**
 * MERQO v1.0.0 Wave-2 competitor features: POS, channel/tags/assignee +
 * targets, delivery zones, templates/follow-ups, khata credit + statements,
 * purchase drafts/partial receiving, pick/dispatch print, day-end Z-report,
 * coupons/wholesale pricing, customer risk + payment-info QR, data health.
 * Core logic + demo read-only + RBAC for every new method family.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ZorvianService } from '../src/main/service';
import { isDemoReadMethod } from '../src/main/demo';
import { SCHEMA_VERSION } from '../src/main/db';
import type { LicensePayload } from '../src/shared/types';

const PAYLOAD: LicensePayload = {
  v: 1, licenseId: 'lic-w2', businessId: 'biz-w2', businessName: 'Wave2 Shop',
  ownerName: 'Owner', deviceFingerprint: 'fp-1', type: 'lifetime',
  issuedAt: new Date().toISOString(), expiresAt: null,
};
const WIDE = { from: '2000-01-01', to: '2100-01-01' };
const today = (): string => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number): string =>
  new Date(Date.now() - n * 86400_000).toISOString().slice(0, 10);

let dir: string;
let svc: ZorvianService;
let token: string;

async function makeService(): Promise<ZorvianService> {
  const s = new ZorvianService({
    dbPath: path.join(dir, 'test.db'), dataDir: dir, version: '1.0.0-test',
    verifyLicense: (key) => key === 'GOOD-KEY'
      ? { valid: true, payload: PAYLOAD } : { valid: false, reason: 'bad key' },
    getFingerprint: async () => ({ fingerprint: 'fp-1', components: {} }),
  });
  await s.dispatch('system.setupBusiness', {
    businessName: 'Wave2 Shop', ownerName: 'Owner', phone: '01700000000',
    adminUsername: 'admin', adminPassword: 'secret1234',
  });
  await s.dispatch('system.activate', { licenseKey: 'GOOD-KEY' });
  const login = await s.dispatch('auth.login',
    { username: 'admin', password: 'secret1234' }) as Any;
  token = login.token as string;
  return s;
}
const call = (method: string, params: Record<string, unknown> = {}): Promise<Any> =>
  svc.dispatch(method, { ...params, _token: token });

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'merqo-w2-'));
  svc = await makeService();
});
afterEach(() => { svc.close(); fs.rmSync(dir, { recursive: true, force: true }); });

async function makeProduct(over: Any = {}): Promise<Any> {
  return call('products.create', { data: {
    name: 'Widget', sku: 'W-1', barcode: 'WID001',
    purchasePricePaisa: 40000, sellingPricePaisa: 100000,
    wholesalePricePaisa: 80000, currentStock: 10, minStock: 2, ...over } });
}
async function makeCustomer(over: Any = {}): Promise<Any> {
  return call('customers.create', { data: {
    name: 'Rahim', phone: '01711111111', address: 'Dhaka', ...over } });
}
async function makeUser(username: string, permissions: Any): Promise<(m: string, p?: Any) => Promise<Any>> {
  const roleName = `Role ${username}`;
  await call('roles.create', { data: { name: roleName, permissions } });
  await call('users.create', { data: {
    username, password: 'password123', name: username, roleName } });
  const login = await svc.dispatch('auth.login',
    { username, password: 'password123' }) as Any;
  return (m: string, p: Any = {}) => svc.dispatch(m, { ...p, _token: login.token });
}

describe('schema v6 + seeds', () => {
  it('fresh database migrates to v6 with seeded zones and EN/BN templates', async () => {
    expect(SCHEMA_VERSION).toBe(6);
    const zones = await call('deliveryZones.list', {});
    expect(zones.rows.length).toBeGreaterThanOrEqual(2);
    expect(zones.rows.filter((z: Any) => z.is_default).length).toBe(1);
    const templates = await call('messageTemplates.list', { limit: 50 });
    expect(templates.rows.length).toBeGreaterThanOrEqual(8);
    for (const kind of ['order_confirm', 'dispatched', 'delivered', 'due_reminder']) {
      expect(templates.rows.some((t: Any) => t.kind === kind && t.lang === 'en')).toBe(true);
      expect(templates.rows.some((t: Any) => t.kind === kind && t.lang === 'bn')).toBe(true);
    }
  });
});

describe('POS / quick sale', () => {
  it('lookup by barcode and SKU (case-insensitive), clean miss', async () => {
    const p = await makeProduct();
    const byBarcode = await call('pos.lookup', { code: 'wid001' });
    expect(byBarcode.found).toBe(true);
    expect(byBarcode.product.id).toBe(p.id);
    expect(byBarcode.product.availableStock).toBe(10);
    const bySku = await call('pos.lookup', { code: 'W-1' });
    expect(bySku.found).toBe(true);
    expect(await call('pos.lookup', { code: 'NOPE' })).toEqual({ found: false, code: 'NOPE' });
  });

  it('split payment sale: delivered, stock deducted, FIFO COGS, revenue once, change', async () => {
    const p = await makeProduct();
    const sale = await call('pos.complete', {
      items: [{ productId: p.id, qty: 2 }],
      payments: [
        { method: 'cash', amountPaisa: 120000 },
        { method: 'bkash', amountPaisa: 80000 },
      ],
      tenderedPaisa: 150000,
    });
    expect(sale.status).toBe('delivered');
    expect(sale.sale_type).toBe('pos');
    expect(sale.channel).toBe('pos');
    expect(sale.total_paisa).toBe(200000);
    expect(sale.paid_paisa).toBe(200000);
    expect(sale.changePaisa).toBe(30000);
    expect(sale.cogs_paisa).toBe(80000);
    const after = await call('products.get', { id: p.id });
    expect(after.current_stock ?? after.currentStock).toBe(8);
    const dash = await call('dashboard.summary', WIDE);
    expect(dash.revenuePaisa ?? dash.totalRevenuePaisa).toBe(200000);
    // Receipt print shows both split payments.
    const receipt = await call('print.render', { kind: 'thermal80', orderId: sale.id });
    expect(receipt.html).toContain('bKash');
  });

  it('underpayment, overpayment and low tendered cash are rejected; stock untouched', async () => {
    const p = await makeProduct();
    await expect(call('pos.complete', {
      items: [{ productId: p.id, qty: 1 }],
      payments: [{ method: 'cash', amountPaisa: 90000 }],
    })).rejects.toThrow(/paid in full/);
    await expect(call('pos.complete', {
      items: [{ productId: p.id, qty: 1 }],
      payments: [{ method: 'cash', amountPaisa: 110000 }],
    })).rejects.toThrow();
    await expect(call('pos.complete', {
      items: [{ productId: p.id, qty: 1 }],
      payments: [{ method: 'cash', amountPaisa: 100000 }],
      tenderedPaisa: 50000,
    })).rejects.toThrow(/Tendered/);
    const after = await call('products.get', { id: p.id });
    expect(after.current_stock ?? after.currentStock).toBe(10);
  });

  it('insufficient stock is blocked', async () => {
    const p = await makeProduct({ currentStock: 1 });
    await expect(call('pos.complete', {
      items: [{ productId: p.id, qty: 5 }],
      payments: [{ method: 'cash', amountPaisa: 500000 }],
    })).rejects.toThrow();
  });
});

describe('channel / tags / assignee / targets / analytics', () => {
  it('persists and filters; invalid channel rejected', async () => {
    const p = await makeProduct();
    const me = await call('auth.me', {});
    const order = await call('orders.create', {
      customer: { name: 'A', phone: '01722222222' },
      items: [{ productId: p.id, qty: 1 }],
      channel: 'facebook', tags: ['eid', 'urgent', 'eid'],
      assignedUserId: me.id ?? me.user?.id, allowDuplicate: true,
    });
    expect(order.channel).toBe('facebook');
    expect(order.tags).toEqual(['eid', 'urgent']);
    const filtered = await call('orders.list', { filters: { channel: 'facebook' } });
    expect(filtered.rows.map((r: Any) => r.id)).toContain(order.id);
    const byTag = await call('orders.list', { filters: { tag: 'urgent' } });
    expect(byTag.rows.map((r: Any) => r.id)).toContain(order.id);
    const none = await call('orders.list', { filters: { channel: 'whatsapp' } });
    expect(none.rows.map((r: Any) => r.id)).not.toContain(order.id);
    await expect(call('orders.create', {
      customer: { name: 'B', phone: '01733333333' },
      items: [{ productId: p.id, qty: 1 }], channel: 'tiktok', allowDuplicate: true,
    })).rejects.toThrow(/channel/i);
  });

  it('sales-by-channel excludes cancelled, revenue only when delivered', async () => {
    const p = await makeProduct();
    const delivered = await call('orders.create', {
      customer: { name: 'A', phone: '01722222222' },
      items: [{ productId: p.id, qty: 1 }], channel: 'whatsapp',
      deliveryChargePaisa: 0, allowDuplicate: true });
    await call('orders.setStatus', { id: delivered.id, status: 'delivered' });
    const cancelled = await call('orders.create', {
      customer: { name: 'B', phone: '01733333333' },
      items: [{ productId: p.id, qty: 1 }], channel: 'whatsapp',
      deliveryChargePaisa: 0, allowDuplicate: true });
    await call('orders.setStatus', { id: cancelled.id, status: 'cancelled' });
    const report = await call('reports.run', { name: 'sales-by-channel', ...WIDE });
    const row = report.rows.find((r: Any) => r.channel === 'whatsapp');
    expect(row).toBeTruthy();
    expect(Number(row.orders)).toBe(1);
    expect(Number(row.delivered)).toBe(1);
    expect(Number(row.revenue_paisa)).toBe(100000);
  });

  it('sales targets upsert/list with actuals and staff-performance report', async () => {
    const p = await makeProduct();
    const me = await call('auth.me', {});
    const myId = me.id ?? me.user?.id;
    const period = today().slice(0, 7);
    await call('salesTargets.upsert', {
      userId: myId, period, targetPaisa: 200000, targetOrders: 5 });
    const order = await call('orders.create', {
      customer: { name: 'A', phone: '01722222222' },
      items: [{ productId: p.id, qty: 1 }], channel: 'phone',
      assignedUserId: myId, deliveryChargePaisa: 0, allowDuplicate: true });
    await call('orders.setStatus', { id: order.id, status: 'delivered' });
    const list = await call('salesTargets.list', { period });
    const mine = list.rows.find((r: Any) => (r.user_id ?? r.userId) === myId);
    expect(Number(mine.target_paisa ?? mine.targetPaisa)).toBe(200000);
    expect(Number(mine.revenue_paisa ?? mine.revenuePaisa)).toBe(100000);
    expect(mine.targetPct).toBe(50);
    const report = await call('reports.run', { name: 'staff-performance', ...WIDE });
    expect(report.rows.length).toBeGreaterThanOrEqual(1);
  });
});

describe('delivery zones', () => {
  it('quote: base charge, free-above equal boundary, weight steps', async () => {
    const zones = await call('deliveryZones.list', {});
    const inside = zones.rows.find((z: Any) => z.is_default) ?? zones.rows[0];
    const base = await call('deliveryZones.quote', {
      zoneId: inside.id, merchandisePaisa: 100000, weightGrams: 500 });
    expect(base.chargePaisa).toBe(Number(inside.charge_paisa));
    expect(base.freeDelivery).toBe(false);
    const free = await call('deliveryZones.quote', {
      zoneId: inside.id, merchandisePaisa: Number(inside.free_above_paisa),
      weightGrams: 500 });
    expect(free.freeDelivery).toBe(true);
    expect(free.chargePaisa).toBe(0);
    const heavy = await call('deliveryZones.quote', {
      zoneId: inside.id, merchandisePaisa: 100000, weightGrams: 2500 });
    expect(heavy.chargePaisa).toBe(
      Number(inside.charge_paisa) + 2 * Number(inside.extra_per_step_paisa));
  });

  it('order auto-applies zone charge; explicit charge is a manual override', async () => {
    const p = await makeProduct();
    const zones = await call('deliveryZones.list', {});
    const zone = zones.rows.find((z: Any) => z.is_default) ?? zones.rows[0];
    const auto = await call('orders.create', {
      customer: { name: 'A', phone: '01722222222' },
      items: [{ productId: p.id, qty: 1 }], deliveryZoneId: zone.id,
      allowDuplicate: true });
    expect(auto.delivery_charge_paisa).toBe(Number(zone.charge_paisa));
    const manual = await call('orders.create', {
      customer: { name: 'B', phone: '01733333333' },
      items: [{ productId: p.id, qty: 1 }], deliveryZoneId: zone.id,
      deliveryChargePaisa: 12345, allowDuplicate: true });
    expect(manual.delivery_charge_paisa).toBe(12345);
  });

  it('setting a new default zone clears the old default', async () => {
    const zones = await call('deliveryZones.list', {});
    const other = zones.rows.find((z: Any) => !z.is_default);
    await call('deliveryZones.update', { id: other.id, data: { isDefault: true } });
    const after = await call('deliveryZones.list', {});
    expect(after.rows.filter((z: Any) => z.is_default).length).toBe(1);
    expect(after.rows.find((z: Any) => z.is_default).id).toBe(other.id);
  });
});

describe('message templates + follow-ups', () => {
  it('renders EN/BN with variables, blank tracking, wa.me link; sends nothing', async () => {
    const p = await makeProduct();
    const order = await call('orders.create', {
      customer: { name: 'Nusrat', phone: '01744444444' },
      items: [{ productId: p.id, qty: 1 }], deliveryChargePaisa: 6000,
      advancePaisa: 10000, allowDuplicate: true });
    const en = await call('templates.render',
      { kind: 'order_confirm', lang: 'en', orderId: order.id });
    expect(en.text).toContain('Nusrat');
    expect(en.text).not.toContain('{');
    expect(en.waLink).toContain('https://wa.me/8801744444444');
    const bn = await call('templates.render',
      { kind: 'order_confirm', lang: 'bn', orderId: order.id });
    expect(bn.text).toMatch(/[ঀ-৿]/);
    expect(bn.text).not.toContain('{tracking}');
  });

  it('follow-up create / complete / reopen', async () => {
    const created = await call('followups.create', { data: {
      entityType: 'customer', dueAt: daysAgo(1), note: 'Call about due' } });
    expect(created.id).toBeTruthy();
    const done = await call('followups.complete', { id: created.id });
    expect(done.done_at ?? done.doneAt).toBeTruthy();
    const reopened = await call('followups.complete', { id: created.id, done: false });
    expect(reopened.done_at ?? reopened.doneAt).toBeFalsy();
    const dash = await call('dashboard.summary', WIDE);
    expect(dash.followupsOverdue).toBeGreaterThanOrEqual(1);
  });
});

describe('khata: credit limit, blacklist, statements', () => {
  it('warn mode requires override reason and audits it', async () => {
    const p = await makeProduct();
    const c = await makeCustomer({ creditLimitPaisa: 50000 });
    await expect(call('orders.create', {
      customerId: c.id, items: [{ productId: p.id, qty: 1 }],
      deliveryChargePaisa: 0, allowDuplicate: true,
    })).rejects.toMatchObject({ code: 'CREDIT_LIMIT_WARNING' });
    const ok = await call('orders.create', {
      customerId: c.id, items: [{ productId: p.id, qty: 1 }],
      deliveryChargePaisa: 0, allowDuplicate: true,
      creditOverrideReason: 'Regular customer, pays on delivery' });
    expect(ok.id).toBeTruthy();
    const audit = await call('audit.list', { limit: 50 });
    expect(audit.some((a: Any) => a.action === 'customer.creditLimitOverride')).toBe(true);
  });

  it('block mode requires customers.approve; plain reason is not enough', async () => {
    await call('settings.update', { data: { creditLimitAction: 'block' } });
    const p = await makeProduct();
    const c = await makeCustomer({ creditLimitPaisa: 50000 });
    const sales = await makeUser('sales1', { orders: ['view', 'create', 'edit'] });
    await expect(sales('orders.create', {
      customerId: c.id, items: [{ productId: p.id, qty: 1 }],
      deliveryChargePaisa: 0, allowDuplicate: true,
      creditOverrideReason: 'please' })).rejects.toMatchObject({ code: 'CREDIT_LIMIT_BLOCKED' });
    const ok = await call('orders.create', {
      customerId: c.id, items: [{ productId: p.id, qty: 1 }],
      deliveryChargePaisa: 0, allowDuplicate: true,
      creditOverrideReason: 'Owner approved' });
    expect(ok.id).toBeTruthy();
  });

  it('blacklisted customer needs approve + reason, audited', async () => {
    const p = await makeProduct();
    const c = await makeCustomer({ riskFlag: 'blacklisted', riskNote: 'Refused COD twice' });
    await expect(call('orders.create', {
      customerId: c.id, items: [{ productId: p.id, qty: 1 }],
      deliveryChargePaisa: 0, allowDuplicate: true,
    })).rejects.toMatchObject({ code: 'CUSTOMER_BLACKLISTED' });
    const ok = await call('orders.create', {
      customerId: c.id, items: [{ productId: p.id, qty: 1 }],
      deliveryChargePaisa: 0, allowDuplicate: true,
      creditOverrideReason: 'Paid in advance this time', advancePaisa: 100000 });
    expect(ok.id).toBeTruthy();
    const audit = await call('audit.list', { limit: 50 });
    expect(audit.some((a: Any) => a.action === 'customer.blacklistOverride')).toBe(true);
  });

  it('customer statement: running balance, courier-held COD not double-counted', async () => {
    const p = await makeProduct();
    const courier = await call('couriers.create', { data: { name: 'Fast', phone: '01900000000' } });
    const c = await makeCustomer();
    const order = await call('orders.create', {
      customerId: c.id, items: [{ productId: p.id, qty: 1 }],
      deliveryChargePaisa: 6000, advancePaisa: 10000, paymentMethod: 'bkash',
      courierId: courier.id, trackingId: 'TRK-W2', allowDuplicate: true });
    await call('orders.setStatus', { id: order.id, status: 'delivered' });
    const st = await call('customers.statement', { id: c.id });
    // Total 106000, advance 10000, COD 96000 held by courier: customer due 0.
    expect(st.closingBalancePaisa).toBe(0);
    expect(st.rows.some((r: Any) => r.type === 'cod_held')).toBe(true);
    const last = st.rows[st.rows.length - 1];
    expect(last.balancePaisa).toBe(st.closingBalancePaisa);
    const print = await call('print.render', {
      kind: 'a4-statement', partyType: 'customer', partyId: c.id });
    expect(print.html).toContain('20mm');
    expect(print.html).toContain('MERQO');
  });

  it('supplier statement uses received value only', async () => {
    const p = await makeProduct({ currentStock: 0 });
    const supplier = await call('suppliers.create',
      { data: { name: 'Supplier A', phone: '01800000000' } });
    const draft = await call('purchases.createDraft', {
      supplierId: supplier.id, status: 'ordered',
      items: [{ productId: p.id, qty: 10, unitCostPaisa: 40000 }] });
    let st = await call('suppliers.statement', { id: supplier.id });
    expect(st.closingBalancePaisa).toBe(0);
    await call('purchases.receive', {
      id: draft.id, items: [{ productId: p.id, qty: 4 }] });
    st = await call('suppliers.statement', { id: supplier.id });
    expect(st.closingBalancePaisa).toBe(160000);
  });
});

describe('purchase drafts + partial receiving', () => {
  it('draft adds no stock/payable; partial receive adds only received; over-receive blocked', async () => {
    const p = await makeProduct({ currentStock: 0 });
    const supplier = await call('suppliers.create',
      { data: { name: 'Supplier A', phone: '01800000000' } });
    const draft = await call('purchases.createDraft', {
      supplierId: supplier.id, status: 'draft',
      items: [{ productId: p.id, qty: 10, unitCostPaisa: 40000 }] });
    expect(draft.status).toBe('draft');
    expect(Number(draft.duePaisa ?? draft.due_paisa)).toBe(0);
    await expect(call('purchases.pay', {
      id: draft.id, amountPaisa: 1000, method: 'cash' })).rejects.toThrow();
    await call('purchases.setStatus', { id: draft.id, status: 'ordered' });
    const partial = await call('purchases.receive', {
      id: draft.id, items: [{ productId: p.id, qty: 4 }] });
    expect(partial.status).toBe('partial');
    expect(Number(partial.received_total_paisa ?? partial.receivedTotalPaisa)).toBe(160000);
    expect(Number(partial.duePaisa ?? partial.due_paisa)).toBe(160000);
    let prod = await call('products.get', { id: p.id });
    expect(prod.current_stock ?? prod.currentStock).toBe(4);
    await expect(call('purchases.receive', {
      id: draft.id, items: [{ productId: p.id, qty: 7 }] }))
      .rejects.toThrow(/Over-receiving/);
    const full = await call('purchases.receive', {
      id: draft.id, items: [{ productId: p.id, qty: 6 }],
      paidPaisa: 400000, method: 'bank' });
    expect(full.status).toBe('received');
    expect(Number(full.duePaisa ?? full.due_paisa)).toBe(0);
    prod = await call('products.get', { id: p.id });
    expect(prod.current_stock ?? prod.currentStock).toBe(10);
    const po = await call('print.render',
      { kind: 'a4-purchase-order', purchaseId: draft.id });
    expect(po.html).toContain('Supplier A');
  });

  it('reorder draft groups by supplier and nets on-order quantity', async () => {
    const supplier = await call('suppliers.create',
      { data: { name: 'Supplier A', phone: '01800000000' } });
    const low = await makeProduct({
      name: 'Low', sku: 'L-1', barcode: 'LOW001', currentStock: 1, minStock: 5,
      supplierId: supplier.id });
    const first = await call('purchases.reorderDraft', {});
    expect(first.count).toBe(1);
    const item = first.drafts[0].items.find((i: Any) =>
      (i.product_id ?? i.productId) === low.id);
    expect(Number(item.qty)).toBe(9); // target 10 - available 1
    // Second run: on-order 9 covers the gap, no new draft.
    const second = await call('purchases.reorderDraft', {});
    expect(second.count).toBe(0);
  });
});

describe('pick list + dispatch sheet + packed', () => {
  it('aggregates quantities, excludes cancelled, COD total correct, pack toggles', async () => {
    const p = await makeProduct();
    const mk = (phone: string, qty: number) => call('orders.create', {
      customer: { name: 'C', phone }, items: [{ productId: p.id, qty }],
      deliveryChargePaisa: 6000, advancePaisa: 10000, allowDuplicate: true });
    const o1 = await mk('01722222222', 2);
    const o2 = await mk('01733333333', 3);
    const o3 = await mk('01744444444', 1);
    await call('orders.setStatus', { id: o3.id, status: 'cancelled' });
    const pick = await call('print.render', {
      kind: 'a4-picklist', orderIds: [o1.id, o2.id, o3.id] });
    expect(pick.html).toContain('Widget');
    expect(pick.html).toMatch(/>\s*5\s*</);
    const dispatch = await call('print.render', {
      kind: 'a4-dispatch', orderIds: [o1.id, o2.id, o3.id] });
    // COD: (200000+6000-10000) + (300000+6000-10000) = 492000 paisa = ৳4,920
    expect(dispatch.html).toContain('4,920');
    const packed = await call('orders.pack', { id: o1.id });
    expect(packed.packed_at ?? packed.packedAt).toBeTruthy();
    const unpacked = await call('orders.pack', { id: o1.id, packed: false });
    expect(unpacked.packed_at ?? unpacked.packedAt).toBeFalsy();
    await expect(call('orders.pack', { id: o3.id })).rejects.toThrow(/packed/);
  });
});

describe('day-end Z-report', () => {
  it('snapshot by channel/method, variance, re-close needs replace, changed-since-close', async () => {
    const p = await makeProduct();
    await call('pos.complete', {
      items: [{ productId: p.id, qty: 1 }],
      payments: [{ method: 'cash', amountPaisa: 100000 }] });
    const summary = await call('dayEnd.summary', { date: today() });
    expect(summary.revenuePaisa).toBe(100000);
    expect(summary.posSales).toBe(1);
    expect(summary.salesByChannel.some((r: Any) => r.channel === 'pos')).toBe(true);
    expect(summary.paymentsByMethod.some((r: Any) =>
      r.method === 'cash' && Number(r.in_paisa) === 100000)).toBe(true);
    const closed = await call('dayEnd.close', {
      date: today(), openingCashPaisa: 50000,
      countedCashPaisa: summary.netCashMovementPaisa + 50000 - 1000 });
    expect(closed.expectedCashPaisa).toBe(50000 + summary.netCashMovementPaisa);
    expect(closed.variancePaisa).toBe(-1000);
    await expect(call('dayEnd.close', {
      date: today(), openingCashPaisa: 0, countedCashPaisa: 0 }))
      .rejects.toMatchObject({ code: 'DAY_ALREADY_CLOSED' });
    // Back-dated edit after close is flagged, not silently absorbed.
    await call('pos.complete', {
      items: [{ productId: p.id, qty: 1 }],
      payments: [{ method: 'cash', amountPaisa: 100000 }] });
    const after = await call('dayEnd.summary', { date: today() });
    expect(after.changedSinceClose).toBe(true);
    const reclosed = await call('dayEnd.close', {
      date: today(), openingCashPaisa: 50000,
      countedCashPaisa: after.netCashMovementPaisa + 50000, replace: true });
    expect(reclosed.variancePaisa).toBe(0);
    const list = await call('dayEnd.list', {});
    expect(list.rows.length).toBe(1);
    const z = await call('print.render', { kind: 'a4-zreport', date: today() });
    expect(z.html).toContain('20mm');
    const zt = await call('print.render', { kind: 'thermal80-zreport', date: today() });
    expect(zt.html.length).toBeGreaterThan(200);
  });
});

describe('coupons + wholesale pricing', () => {
  it('percent cap, fixed, expiry, min order, usage limit, cancel frees use', async () => {
    const p = await makeProduct();
    await call('coupons.create', { data: {
      code: 'eid10', type: 'percent', value: 10, maxDiscountPaisa: 5000,
      usageLimit: 1, active: true } });
    const v = await call('coupons.validate', { code: 'EID10', basisPaisa: 100000 });
    expect(v.valid).toBe(true);
    expect(v.discountPaisa).toBe(5000); // capped, not 10000
    const order = await call('orders.create', {
      customer: { name: 'A', phone: '01722222222' },
      items: [{ productId: p.id, qty: 1 }], deliveryChargePaisa: 0,
      couponCode: 'EID10', allowDuplicate: true });
    expect(order.coupon_discount_paisa).toBe(5000);
    expect(order.total_paisa).toBe(95000);
    await expect(call('orders.create', {
      customer: { name: 'B', phone: '01733333333' },
      items: [{ productId: p.id, qty: 1 }], deliveryChargePaisa: 0,
      couponCode: 'EID10', allowDuplicate: true })).rejects.toThrow(/usage limit/i);
    await call('orders.setStatus', { id: order.id, status: 'cancelled' });
    const again = await call('coupons.validate', { code: 'EID10', basisPaisa: 100000 });
    expect(again.valid).toBe(true);
    await call('coupons.create', { data: {
      code: 'OLD', type: 'fixed', value: 1000, endsAt: daysAgo(1), active: true } });
    const expired = await call('coupons.validate', { code: 'OLD', basisPaisa: 100000 });
    expect(expired.valid).toBe(false);
    await call('coupons.create', { data: {
      code: 'BIG', type: 'fixed', value: 99999999, minOrderPaisa: 500000, active: true } });
    const minOrder = await call('coupons.validate', { code: 'BIG', basisPaisa: 100000 });
    expect(minOrder.valid).toBe(false);
    const capped = await call('coupons.validate', { code: 'BIG', basisPaisa: 600000 });
    expect(capped.discountPaisa).toBe(600000); // never exceeds merchandise
  });

  it('wholesale customer auto-priced; explicit line price wins; zero wholesale falls back', async () => {
    const p = await makeProduct();
    const wholesaler = await makeCustomer({ category: 'wholesale' });
    const order = await call('orders.create', {
      customerId: wholesaler.id, items: [{ productId: p.id, qty: 2 }],
      deliveryChargePaisa: 0, allowDuplicate: true });
    expect(order.total_paisa).toBe(160000); // 2 x 80000 wholesale
    expect(order.price_tier).toBe('wholesale');
    const explicit = await call('orders.create', {
      customerId: wholesaler.id,
      items: [{ productId: p.id, qty: 1, unitPricePaisa: 12345 }],
      deliveryChargePaisa: 0, allowDuplicate: true });
    expect(explicit.total_paisa).toBe(12345);
    const noWholesale = await makeProduct({
      name: 'Plain', sku: 'P-1', barcode: 'PLN001', wholesalePricePaisa: 0 });
    const fallback = await call('orders.create', {
      customerId: wholesaler.id, items: [{ productId: noWholesale.id, qty: 1 }],
      deliveryChargePaisa: 0, allowDuplicate: true });
    expect(fallback.total_paisa).toBe(100000);
  });
});

describe('customer risk + payment-info QR', () => {
  it('return % by phone across duplicate customer rows; high-return report', async () => {
    const p = await makeProduct();
    const c1 = await makeCustomer({ phone: '01799999999' });
    const c2 = await makeCustomer({ name: 'Rahim 2', phone: '01799999999', allowDuplicate: true });
    const delivered = await call('orders.create', {
      customerId: c1.id, items: [{ productId: p.id, qty: 1 }],
      deliveryChargePaisa: 0, allowDuplicate: true });
    await call('orders.setStatus', { id: delivered.id, status: 'delivered' });
    const returned = await call('orders.create', {
      customerId: c2.id, items: [{ productId: p.id, qty: 1 }],
      deliveryChargePaisa: 0, allowDuplicate: true });
    await call('orders.setStatus', { id: returned.id, status: 'delivered' });
    await call('orders.setStatus', { id: returned.id, status: 'returned' });
    const risk = await call('customers.risk', { phone: '01799999999' });
    // Delivered counts kept deliveries; return % = returned/(kept+returned).
    expect(risk.delivered).toBe(1);
    expect(risk.returned).toBe(1);
    expect(risk.returnPct).toBe(50);
    const report = await call('reports.run',
      { name: 'high-return-customers', ...WIDE });
    expect(report.rows.some((r: Any) => r.phone === '01799999999')).toBe(true);
  });

  it('invoice payment-info block only when configured, labelled not official QR', async () => {
    const p = await makeProduct();
    const order = await call('orders.create', {
      customer: { name: 'A', phone: '01722222222' },
      items: [{ productId: p.id, qty: 1 }], allowDuplicate: true });
    let invoice = await call('print.render', { kind: 'a4-invoice', orderId: order.id });
    expect(invoice.html).not.toContain('01712345678');
    await call('settings.update', { data: {
      paymentInfoMethod: 'bkash', paymentInfoNumber: '01712345678',
      paymentInfoName: 'Wave2 Shop' } });
    invoice = await call('print.render', { kind: 'a4-invoice', orderId: order.id });
    expect(invoice.html).toContain('01712345678');
    expect(invoice.html.toLowerCase()).toMatch(/not an official|official payment qr/);
  });
});

describe('settings + health (initiative)', () => {
  it('monthly target persists and validates; credit/payment-info validate', async () => {
    await call('settings.update', { data: { monthlySalesTargetPaisa: 5000000 } });
    const settings = await call('settings.get', {});
    expect(settings.monthlySalesTargetPaisa).toBe(5000000);
    await expect(call('settings.update',
      { data: { monthlySalesTargetPaisa: -5 } })).rejects.toThrow();
    await expect(call('settings.update',
      { data: { monthlySalesTargetPaisa: 1.5 } })).rejects.toThrow();
    await expect(call('settings.update',
      { data: { creditLimitAction: 'maybe' } })).rejects.toThrow();
    const dash = await call('dashboard.summary', WIDE);
    expect(dash.monthlySalesTargetPaisa ?? dash.monthlyTargetPaisa).toBe(5000000);
  });

  it('data health scan reports ok/warn/danger checks read-only', async () => {
    await makeProduct();
    const health = await call('system.health', {});
    expect(Array.isArray(health.checks)).toBe(true);
    const keys = health.checks.map((c: Any) => c.key);
    for (const k of ['stockMismatch', 'orderTotalMismatch', 'backupAge'])
      expect(keys).toContain(k);
    expect(health.checks.find((c: Any) => c.key === 'stockMismatch').count).toBe(0);
    expect(health.counts.products).toBe(1);
  });
});

describe('RBAC fail-closed for new methods', () => {
  it('viewer without permissions cannot mutate or read restricted data', async () => {
    const viewer = await makeUser('viewer1', { orders: ['view'] });
    await expect(viewer('pos.complete', {
      items: [], payments: [{ method: 'cash', amountPaisa: 1 }] }))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(viewer('dayEnd.close', { countedCashPaisa: 0 }))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(viewer('dayEnd.summary', {}))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(viewer('salesTargets.upsert', {
      userId: 'x', period: '2026-12', targetPaisa: 1 }))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(viewer('purchases.receive', { id: 'x', items: [] }))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(viewer('customers.statement', { id: 'x' }))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(viewer('system.health', {}))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(viewer('orders.pack', { id: 'x' }))
      .rejects.toMatchObject({ code: 'FORBIDDEN' });
    // orders.view does allow the read-only lookups.
    await expect(viewer('pos.lookup', { code: 'X' })).resolves.toBeTruthy();
    await expect(viewer('coupons.validate', { code: 'X', basisPaisa: 1 }))
      .resolves.toBeTruthy();
  });
});

describe('demo read-only: wave-2 reads allowed, mutations blocked', () => {
  it('allowlist classification', () => {
    for (const m of ['pos.lookup', 'deliveryZones.quote', 'coupons.validate',
      'templates.render', 'customers.risk', 'customers.statement',
      'suppliers.statement', 'dayEnd.summary', 'salesTargets.list',
      'system.health', 'deliveryZones.list', 'followups.list'])
      expect(isDemoReadMethod(m), m).toBe(true);
    for (const m of ['pos.complete', 'orders.pack', 'followups.complete',
      'followups.create', 'purchases.createDraft', 'purchases.receive',
      'purchases.reorderDraft', 'purchases.setStatus', 'salesTargets.upsert',
      'dayEnd.close', 'deliveryZones.create', 'coupons.create',
      'messageTemplates.create'])
      expect(isDemoReadMethod(m), m).toBe(false);
  });

  it('demo service: reads work on seeded data, mutations rejected server-side', async () => {
    const demoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'merqo-w2-demo-'));
    const demo = new ZorvianService({
      dbPath: path.join(demoDir, 'zorvian-demo.db'), dataDir: demoDir, demo: true,
      verifyLicense: () => ({ valid: false }),
      getFingerprint: async () => { throw new Error('demo must not fingerprint'); },
    });
    try {
      const zones = await demo.dispatch('deliveryZones.list', {}) as Any;
      expect(zones.rows.length).toBeGreaterThanOrEqual(2);
      const quote = await demo.dispatch('deliveryZones.quote',
        { merchandisePaisa: 100000 }) as Any;
      expect(quote.chargePaisa).toBeGreaterThanOrEqual(0);
      const coupon = await demo.dispatch('coupons.validate',
        { code: 'EID10', basisPaisa: 100000 }) as Any;
      expect(coupon.valid).toBe(true);
      const summary = await demo.dispatch('dayEnd.summary', {}) as Any;
      expect(summary.date).toBeTruthy();
      const health = await demo.dispatch('system.health', {}) as Any;
      expect(health.checks.length).toBeGreaterThan(5);
      for (const [method, params] of [
        ['pos.complete', { items: [], payments: [{ method: 'cash', amountPaisa: 1 }] }],
        ['dayEnd.close', { countedCashPaisa: 0 }],
        ['followups.create', { data: { entityType: 'order', dueAt: today(), note: 'x' } }],
        ['purchases.reorderDraft', {}],
        ['salesTargets.upsert', { userId: 'x', period: '2026-12', targetPaisa: 1 }],
        ['coupons.create', { data: { code: 'HACK', type: 'percent', value: 50 } }],
      ] as [string, Any][]) {
        await expect(demo.dispatch(method, params), method).rejects.toThrow(/DEMO|read-only/i);
      }
    } finally {
      demo.close();
      fs.rmSync(demoDir, { recursive: true, force: true });
    }
  });
});
