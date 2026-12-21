/**
 * Track E — core dashboard data semantics.
 *
 * One explicit basis per KPI: ordersCreated (order-date cohort in the
 * period), deliveredInPeriod (delivered_at in the period, same basis as
 * recognised revenue), pendingNow / processingNow (current queue,
 * all-time). Legacy aliases must mirror those fields, ordersByStatus is
 * the creation cohort by current status (sums to ordersCreated), and
 * courierCodItems (codDue = total - advance - collected, top 8) must
 * reconcile with courierPendingPaisa.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ZorvianService } from '../src/main/service';
import type { LicensePayload } from '../src/shared/types';

const PAYLOAD: LicensePayload = {
  v: 1, licenseId: 'lic-dash', businessId: 'biz-dash', businessName: 'Dash Shop',
  ownerName: 'Owner', deviceFingerprint: 'fp-1', type: 'lifetime',
  issuedAt: new Date().toISOString(), expiresAt: null,
};
const today = (): string => new Date().toISOString().slice(0, 10);
const daysAgo = (n: number): string =>
  new Date(Date.now() - n * 86400_000).toISOString().slice(0, 10);

let dir: string;
let svc: ZorvianService;
let token: string;
let productId: string;
let phoneSeq = 0;

async function makeService(): Promise<ZorvianService> {
  const s = new ZorvianService({
    dbPath: path.join(dir, 'test.db'), dataDir: dir, version: '1.0.0-test',
    verifyLicense: (key) => key === 'GOOD-KEY'
      ? { valid: true, payload: PAYLOAD } : { valid: false, reason: 'bad key' },
    getFingerprint: async () => ({ fingerprint: 'fp-1', components: {} }),
  });
  await s.dispatch('system.setupBusiness', {
    businessName: 'Dash Shop', ownerName: 'Owner', phone: '01700000000',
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
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'merqo-dash-'));
  svc = await makeService();
  const p = await call('products.create', { data: {
    name: 'Widget', sku: 'W-1', purchasePricePaisa: 40000,
    sellingPricePaisa: 100000, currentStock: 500, minStock: 2 } });
  productId = p.id;
});
afterEach(() => { svc.close(); fs.rmSync(dir, { recursive: true, force: true }); });

async function makeOrder(over: Any = {}): Promise<Any> {
  phoneSeq += 1;
  return call('orders.create', {
    customer: { name: `Cust ${phoneSeq}`, phone: `0171000${String(phoneSeq).padStart(4, '0')}`,
      address: 'Dhaka' },
    items: [{ productId, qty: 1, unitPricePaisa: 100000 }],
    allowDuplicate: true,
    ...over,
  });
}
const deliver = (id: string): Promise<Any> =>
  call('orders.setStatus', { id, status: 'delivered' });
const dash = (from: string, to: string): Promise<Any> =>
  call('dashboard.summary', { from, to });

describe('KPI semantics', () => {
  it('separates created-in-period, delivered-in-period and current queue', async () => {
    const past = daysAgo(10);
    // Created 10 days ago, still pending / processing now.
    await makeOrder({ date: past });
    const processing = await makeOrder({ date: past });
    await call('orders.setStatus', { id: processing.id, status: 'confirmed' });
    // Created 10 days ago, delivered today (revenue lands today).
    const oldDelivered = await makeOrder({ date: past });
    await deliver(oldDelivered.id);
    // Created today: one pending, one delivered, one cancelled.
    await makeOrder({ date: today() });
    const newDelivered = await makeOrder({ date: today() });
    await deliver(newDelivered.id);
    const cancelled = await makeOrder({ date: today() });
    await call('orders.setStatus', { id: cancelled.id, status: 'cancelled' });

    const d = await dash(today(), today());
    // Creation cohort today: pending + delivered + cancelled.
    expect(d.ordersCreated).toBe(3);
    expect(d.totalOrders).toBe(d.ordersCreated);
    // byStatus is that cohort by current status and sums to it — its
    // delivered cell (1) is NOT deliveredInPeriod (2).
    const byStatusSum = Object.values(d.ordersByStatus as Record<string, number>)
      .reduce((a, b) => a + b, 0);
    expect(byStatusSum).toBe(d.ordersCreated);
    expect(d.ordersByStatus.pending).toBe(1);
    expect(d.ordersByStatus.delivered).toBe(1);
    expect(d.ordersByStatus.cancelled).toBe(1);
    expect(d.cancelledOrders).toBe(1);
    // Delivered today regardless of creation date; revenue matches.
    expect(d.deliveredInPeriod).toBe(2);
    expect(d.deliveredOrders).toBe(d.deliveredInPeriod);
    expect(d.totalRevenuePaisa).toBe(200000);
    // Current queue is all-time, not period-filtered.
    expect(d.pendingNow).toBe(2);
    expect(d.pendingOrders).toBe(d.pendingNow);
    expect(d.processingNow).toBe(1);
    expect(d.processingOrders).toBe(d.processingNow);
    const pendingNote = d.notifications.find((n: Any) => n.type === 'pending_orders');
    expect(pendingNote?.count).toBe(2);

    // The past period sees its own cohort, no deliveries, same queue.
    const old = await dash(past, past);
    expect(old.ordersCreated).toBe(3);
    expect(old.ordersByStatus.pending).toBe(1);
    expect(old.ordersByStatus.confirmed).toBe(1);
    expect(old.ordersByStatus.delivered).toBe(1); // cohort, delivered later
    expect(old.deliveredInPeriod).toBe(0);
    expect(old.deliveredOrders).toBe(0);
    expect(old.totalRevenuePaisa).toBe(0);
    expect(old.pendingNow).toBe(2);
    expect(old.processingNow).toBe(1);
  });
});

describe('hourlySeries', () => {
  it('always returns 24 buckets summing to delivered revenue for the period', async () => {
    const a = await makeOrder({ channel: 'facebook' });
    const deliveredA = await deliver(a.id);
    const b = await makeOrder({ channel: 'whatsapp',
      items: [{ productId, qty: 1, unitPricePaisa: 50000 }] });
    await deliver(b.id);
    // A pending order contributes nothing.
    await makeOrder({});

    const d = await dash(today(), today());
    expect(d.hourlySeries).toHaveLength(24);
    expect(d.hourlySeries.map((h: Any) => h.hour))
      .toEqual(Array.from({ length: 24 }, (_, i) => i));
    expect(d.hourlySeries[0].label).toBe('00:00');
    expect(d.hourlySeries[23].label).toBe('23:00');
    const revenueSum = d.hourlySeries.reduce(
      (s: number, h: Any) => s + h.revenuePaisa, 0);
    const ordersSum = d.hourlySeries.reduce(
      (s: number, h: Any) => s + h.orders, 0);
    expect(revenueSum).toBe(150000);
    expect(ordersSum).toBe(2);
    // Same gross basis as dailySeries.
    const dailySum = d.dailySeries.reduce(
      (s: number, r: Any) => s + r.salesPaisa, 0);
    expect(revenueSum).toBe(dailySum);
    // The delivery lands in its local wall-clock hour bucket.
    const bucket = d.hourlySeries[new Date(deliveredA.delivered_at).getHours()];
    expect(bucket.orders).toBeGreaterThanOrEqual(1);
    expect(bucket.revenuePaisa).toBeGreaterThan(0);
    // topChannel stays an object.
    expect(d.topChannel).toEqual(
      { channel: 'facebook', orders: 1, revenuePaisa: 100000 });

    // Empty period: still 24 zero buckets.
    const empty = await dash(daysAgo(30), daysAgo(30));
    expect(empty.hourlySeries).toHaveLength(24);
    expect(empty.hourlySeries.every(
      (h: Any) => h.revenuePaisa === 0 && h.orders === 0)).toBe(true);
    expect(empty.topChannel).toBeNull();
  });
});

describe('courierCodItems', () => {
  it('codDue = total - advance - collected, > 0 only, reconciles with courierPendingPaisa', async () => {
    const courierA = await call('couriers.create', { data: { name: 'Courier A' } });
    const courierB = await call('couriers.create', { data: { name: 'Courier B' } });

    // 100000 total, 20000 advance -> 80000 held by courier A.
    const cod1 = await makeOrder({ courierId: courierA.id, advancePaisa: 20000,
      paymentMethod: 'bkash' });
    await deliver(cod1.id);
    // 50000 total, no advance, 10000 collected directly after delivery
    // -> 40000 held by courier B.
    const cod2 = await makeOrder({ courierId: courierB.id,
      items: [{ productId, qty: 1, unitPricePaisa: 50000 }] });
    await deliver(cod2.id);
    await call('payments.create', { direction: 'in', partyType: 'customer',
      orderId: cod2.id, amountPaisa: 10000, method: 'cash' });
    // Fully prepaid delivered courier order: nothing due, excluded.
    const prepaid = await makeOrder({ courierId: courierA.id,
      advancePaisa: 100000, paymentMethod: 'cash' });
    await deliver(prepaid.id);
    // Delivered without a courier: customer due, not courier COD.
    const direct = await makeOrder({});
    await deliver(direct.id);
    // Shipped but not delivered: not yet awaiting settlement.
    const shipped = await makeOrder({ courierId: courierA.id });
    await call('orders.setStatus', { id: shipped.id, status: 'shipped' });

    let d = await dash(today(), today());
    expect(d.courierCodItems).toEqual([
      { code: cod1.code, courierName: 'Courier A', codDuePaisa: 80000 },
      { code: cod2.code, courierName: 'Courier B', codDuePaisa: 40000 },
    ]);
    expect(d.courierCodItems.every((i: Any) => i.codDuePaisa > 0)).toBe(true);
    expect(d.courierPendingPaisa).toBe(120000);
    expect(d.courierCodItems.reduce(
      (s: number, i: Any) => s + i.codDuePaisa, 0)).toBe(d.courierPendingPaisa);

    // Partial settlement of 30000 is a collection: codDue falls to
    // 50000 and the total still reconciles exactly.
    const shipments = await call('courierShipments.list', { courierId: courierA.id });
    const ship1 = shipments.rows.find((r: Any) => r.order_id === cod1.id);
    await call('settlements.create', { courierId: courierA.id,
      amountPaisa: 30000, method: 'bank_transfer', shipmentIds: [ship1.id] });
    d = await dash(today(), today());
    expect(d.courierCodItems).toEqual([
      { code: cod1.code, courierName: 'Courier A', codDuePaisa: 50000 },
      { code: cod2.code, courierName: 'Courier B', codDuePaisa: 40000 },
    ]);
    expect(d.courierPendingPaisa).toBe(90000);
  });

  it('caps at the top 8 by codDue while courierPendingPaisa covers all', async () => {
    const courier = await call('couriers.create', { data: { name: 'Bulk Courier' } });
    // 10 delivered COD orders, codDue 10000..100000.
    for (let i = 1; i <= 10; i++) {
      const o = await makeOrder({ courierId: courier.id,
        items: [{ productId, qty: 1, unitPricePaisa: i * 10000 }] });
      await deliver(o.id);
    }
    const d = await dash(today(), today());
    expect(d.courierCodItems).toHaveLength(8);
    expect(d.courierCodItems.map((i: Any) => i.codDuePaisa))
      .toEqual([100000, 90000, 80000, 70000, 60000, 50000, 40000, 30000]);
    expect(d.courierCodItems.every(
      (i: Any) => i.courierName === 'Bulk Courier' && i.codDuePaisa > 0)).toBe(true);
    // All 10 orders: 10000 + ... + 100000.
    expect(d.courierPendingPaisa).toBe(550000);
    const itemsSum = d.courierCodItems.reduce(
      (s: number, i: Any) => s + i.codDuePaisa, 0);
    expect(itemsSum).toBeLessThan(d.courierPendingPaisa);
  });
});

describe('monthlyDaily / projection', () => {
  it('cumulative net revenue, run-rate projection and per-day remainder', async () => {
    // Delivered today: 2 x 100000, then one unit returned today.
    // Monthly revenue is net of the return; hourly stays gross.
    const o = await makeOrder({ advancePaisa: 200000, paymentMethod: 'cash',
      items: [{ productId, qty: 2, unitPricePaisa: 100000 }] });
    await deliver(o.id);
    const full = await call('orders.get', { id: o.id });
    await call('returns.create', { orderId: o.id, type: 'return',
      reason: 'Changed mind', restock: true,
      items: [{ orderItemId: full.items[0].id, qty: 1 }],
      refundPaisa: 100000, method: 'cash' });

    const now = new Date();
    const dayOfMonth = now.getUTCDate();
    const daysInMonth = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();

    const d = await dash(today(), today());
    expect(d.monthlyDaily).toHaveLength(dayOfMonth);
    expect(d.monthlyDaily[0].date).toBe(`${today().slice(0, 8)}01`);
    expect(d.monthlyDaily[dayOfMonth - 1].date).toBe(today());
    // Cumulative is the running sum of daily revenue.
    let running = 0;
    for (const row of d.monthlyDaily) {
      running += row.revenuePaisa;
      expect(row.cumulativePaisa).toBe(running);
    }
    expect(running).toBe(100000); // 200000 delivered - 100000 returned
    expect(d.monthlyDaily[dayOfMonth - 1].revenuePaisa).toBe(100000);
    expect(d.monthlyRevenuePaisa).toBe(100000);
    expect(d.monthRevenuePaisa).toBe(100000);
    expect(d.monthlyProjectedPaisa)
      .toBe(Math.round(100000 / dayOfMonth * daysInMonth));
    // No target set yet.
    expect(d.monthlyRemainingPerDayPaisa).toBeNull();
    // Hourly/daily series remain gross delivered revenue.
    expect(d.hourlySeries.reduce(
      (s: number, h: Any) => s + h.revenuePaisa, 0)).toBe(200000);

    // Target needing exactly 10000/day over the remaining days
    // (today included).
    const remainingDays = daysInMonth - dayOfMonth + 1;
    await call('settings.update', { data: {
      monthlySalesTargetPaisa: 100000 + remainingDays * 10000 } });
    const withTarget = await dash(today(), today());
    expect(withTarget.monthlyRemainingPerDayPaisa).toBe(10000);

    // Target already reached -> nothing more needed per day.
    await call('settings.update', { data: { monthlySalesTargetPaisa: 50000 } });
    const reached = await dash(today(), today());
    expect(reached.monthlyRemainingPerDayPaisa).toBe(0);
  });
});
