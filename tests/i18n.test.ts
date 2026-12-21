// Track E1: dual-language (English / বাংলা) infrastructure.
// Dictionary parity, interpolation, Bengali dates, CSV BOM + formula
// escaping, print font stack, and a full Bengali data round-trip through
// the real service (create -> search -> order -> CSV export -> print).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ZorvianService } from '../src/main/service';
import { toCsv, parseCsv } from '../src/main/helpers';
import { renderPrintHtml } from '../src/main/print';
import { en } from '../src/renderer/i18n/en';
import { bn } from '../src/renderer/i18n/bn';
import {
  translate, formatDateBn, formatDateLang, orderStatusLabel, toBengaliDigits,
  normalizeDigits,
} from '../src/renderer/i18n/translate';
import { en as licenseEn, bn as licenseBn, translateLicense } from '../src/license/i18n';
import type { LicensePayload } from '../src/shared/types';

const BN = /[\u0980-\u09FF]/;

describe('main dictionary parity', () => {
  it('en and bn have exactly the same keys, 400+, no empty values', () => {
    const enKeys = Object.keys(en).sort();
    const bnKeys = Object.keys(bn).sort();
    expect(bnKeys).toEqual(enKeys);
    expect(enKeys.length).toBeGreaterThanOrEqual(400);
    for (const k of enKeys) {
      expect(en[k as keyof typeof en].trim(), `en ${k}`).not.toBe('');
      expect(bn[k as keyof typeof bn].trim(), `bn ${k}`).not.toBe('');
    }
  });

  it('bn values are actually Bengali (except brand/technical terms)', () => {
    const allow = new Set([
      'app.language.en', 'app.language.bn', 'products.sku', 'orders.cod',
      'dashboard.courierPending', 'reports.cod', 'payments.method.bkash',
      'customers.tagVip', 'settings.lan', 'settings.lanHost', 'settings.lanClient',
    ]);
    // dashboard.courierPending etc. contain Bengali + (COD); only pure
    // non-Bengali values need the allowlist check below.
    const offenders = Object.entries(bn)
      .filter(([k, v]) => !BN.test(v) && !allow.has(k))
      .map(([k]) => k);
    expect(offenders).toEqual([]);
  });

  it('placeholders match between en and bn for every key', () => {
    const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const k of Object.keys(en) as (keyof typeof en)[]) {
      expect(vars(bn[k]), k).toEqual(vars(en[k]));
    }
  });
});

describe('license dictionary parity', () => {
  it('en and bn have exactly the same keys, no empty values', () => {
    expect(Object.keys(licenseBn).sort()).toEqual(Object.keys(licenseEn).sort());
    expect(Object.keys(licenseEn).length).toBeGreaterThanOrEqual(150);
    for (const [k, v] of Object.entries(licenseBn)) {
      expect(v.trim(), k).not.toBe('');
    }
  });
  it('translates with interpolation', () => {
    expect(translateLicense('bn', 'gen.issuedFor', { name: 'ঢাকা ফ্যাশন' }))
      .toContain('ঢাকা ফ্যাশন');
    expect(translateLicense('en', 'nav.generate')).toBe('Generate Licence');
    expect(translateLicense('bn', 'nav.generate')).toMatch(BN);
  });
});

describe('translate()', () => {
  it('returns en/bn strings and interpolates {vars}', () => {
    expect(translate('en', 'nav.orders')).toBe('Orders');
    expect(translate('bn', 'nav.orders')).toBe('অর্ডার');
    expect(translate('bn', 'validation.required', { field: 'গ্রাহক' }))
      .toBe('গ্রাহক আবশ্যক');
    expect(translate('en', 'toast.imported', { count: 5 })).toBe('Imported 5 records');
  });
  it('missing vars keep their placeholder; unknown keys never blank', () => {
    expect(translate('en', 'validation.required')).toContain('{field}');
    // @ts-expect-error deliberately unknown key
    expect(translate('bn', 'no.such.key')).toBe('no.such.key');
  });
  it('order status labels follow language', () => {
    expect(orderStatusLabel('en', 'ready_to_ship')).toBe('Ready to Ship');
    expect(orderStatusLabel('bn', 'ready_to_ship')).toMatch(BN);
    expect(orderStatusLabel('bn', 'delivered')).toBe('ডেলিভারি সম্পন্ন');
  });
});

describe('Bengali dates / digits', () => {
  it('formatDateBn uses Bengali month names and Bengali digits by default', () => {
    expect(formatDateBn('2026-12-21')).toMatch(/২১ ডিসেম্বর ২০২৬/);
    expect(formatDateBn('2026-01-05')).toMatch(/জানুয়ারি/);
    expect(formatDateBn('2026-12-21', { bengaliDigits: true })).toMatch(/২০২৬/);
    expect(formatDateBn(null)).toBe('—');
    expect(formatDateLang('en', '2026-12-21')).toMatch(/Dec/);
    expect(formatDateLang('bn', '2026-12-21')).toMatch(BN);
  });
  it('toBengaliDigits converts only digits', () => {
    expect(toBengaliDigits('৳1,250')).toBe('৳১,২৫০');
    expect(normalizeDigits('১২৫০.৫০')).toBe('1250.50');
    expect(normalizeDigits('017১১')).toBe('01711');
  });
});

describe('CSV Bengali + BOM', () => {
  it('toCsv starts with UTF-8 BOM and keeps Bengali + formula escaping', () => {
    const csv = toCsv(['name', 'note'], [
      { name: 'রহিম উদ্দিন', note: 'ঢাকা, বাংলাদেশ' },
      { name: '=SUM(1+1)', note: 'x' },
      { name: 'ঢাকাই শাড়ি', note: -500 },
    ]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('রহিম উদ্দিন');
    expect(csv).toContain("'=SUM(1+1)"); // formula injection still neutralised
    expect(csv).toContain(',-500'); // genuine number untouched
    const rows = parseCsv(csv); // import strips BOM, round-trips Bengali
    expect(rows[0]).toEqual({ name: 'রহিম উদ্দিন', note: 'ঢাকা, বাংলাদেশ' });
    expect(rows[2].name).toBe('ঢাকাই শাড়ি');
  });
  it('parseCsv accepts an Excel-style BOM file', () => {
    const rows = parseCsv('\uFEFFname,phone\r\nআয়েশা,01700000000\r\n');
    expect(rows).toEqual([{ name: 'আয়েশা', phone: '01700000000' }]);
  });
});

describe('print HTML Bengali font stack', () => {
  it('thermal and A4 templates include Nirmala UI / Hind Siliguri', async () => {
    const order = {
      code: 'ORD-1', total_paisa: 100000, paid_paisa: 20000, advance_paisa: 20000,
      subtotal_paisa: 100000, discount_paisa: 0, delivery_charge_paisa: 6000,
      phone: '01700000000', address: 'মিরপুর, ঢাকা', date: '2026-12-21',
      customer_name: 'রহিম উদ্দিন',
    };
    const items = [{
      product_name: 'ঢাকাই শাড়ি', qty: 1, unit_price_paisa: 100000,
      discount_paisa: 0, total_paisa: 100000,
    }];
    for (const kind of ['thermal58', 'thermal80', 'a4-slip', 'a4-invoice'] as const) {
      const html = await renderPrintHtml(kind, order, items,
        { name: 'ঢাকা ফ্যাশন হাউস', phone: '01800000000' }, {},
        { name: 'রহিম উদ্দিন', address: 'মিরপুর, ঢাকা' }, null);
      expect(html, kind).toContain('Nirmala UI');
      expect(html, kind).toContain('Hind Siliguri');
      expect(html, kind).toContain('রহিম উদ্দিন');
      expect(html, kind).toContain('ঢাকাই শাড়ি');
    }
  });
});

// --- Full Bengali round-trip through the service (harness mirrors core.test) ---
const PAYLOAD: LicensePayload = {
  v: 1, licenseId: 'lic-1', businessId: 'biz-1', businessName: 'Test Shop',
  ownerName: 'Owner', deviceFingerprint: 'fp-1', type: 'lifetime',
  issuedAt: new Date().toISOString(), expiresAt: null,
};
let dir: string; let svc: ZorvianService; let token: string;
const call = (method: string, params: Record<string, unknown> = {}): Promise<any> =>
  svc.dispatch(method, { ...params, _token: token });

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zorvian-i18n-'));
  svc = new ZorvianService({
    dbPath: path.join(dir, 'test.db'), dataDir: dir, version: '0.1.0-test',
    verifyLicense: (key) => key === 'GOOD-KEY'
      ? { valid: true, payload: PAYLOAD } : { valid: false, reason: 'bad key' },
    getFingerprint: async () => ({ fingerprint: 'fp-1', components: { a: '1', b: '2' } }),
    encodeDeviceId: (d) => `ZDEV1.${d.fingerprint}`,
    formatDeviceId: (fp) => fp.toUpperCase(),
    isUsingDevelopmentPublicKey: () => true,
  });
  await svc.dispatch('system.setupBusiness', {
    businessName: 'ঢাকা ফ্যাশন হাউস', ownerName: 'শোহান খান', phone: '01700000000',
    adminUsername: 'admin', adminPassword: 'secret1234',
  });
  await svc.dispatch('system.activate', { licenseKey: 'GOOD-KEY' });
  const login = await svc.dispatch('auth.login',
    { username: 'admin', password: 'secret1234' }) as any;
  token = login.token;
});
afterEach(() => { svc.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('Bengali data round-trip (SQLite LIKE search + CSV + print)', () => {
  it('creates Bengali customer/product, finds them by Bengali search', async () => {
    const customer = await call('customers.create', {
      data: { name: 'রহিম উদ্দিন', phone: '01711111111', address: 'মিরপুর ১০, ঢাকা' },
    });
    expect(customer.name).toBe('রহিম উদ্দিন');
    const product = await call('products.create', {
      data: {
        name: 'ঢাকাই শাড়ি', sku: 'SARI-1', purchasePricePaisa: 50000,
        sellingPricePaisa: 90000, currentStock: 5,
      },
    });
    expect(product.name).toBe('ঢাকাই শাড়ি');

    const custSearch = await call('customers.list', { search: 'রহিম' });
    expect(custSearch.total).toBe(1);
    const prodSearch = await call('products.list', { search: 'শাড়ি' });
    expect(prodSearch.total).toBe(1);
    // Mixed-language search still works (English SKU).
    expect((await call('products.list', { search: 'SARI' })).total).toBe(1);

    const order = await call('orders.create', {
      customer: { name: 'রহিম উদ্দিন', phone: '01711111111', address: 'মিরপুর ১০, ঢাকা' },
      items: [{ productId: product.id, qty: 1, unitPricePaisa: 90000 }],
      deliveryChargePaisa: 6000, advancePaisa: 10000, paymentMethod: 'bkash',
      allowDuplicate: true,
    });
    const orderSearch = await call('orders.list', { search: 'রহিম' });
    expect(orderSearch.total).toBe(1);

    const out = await call('orders.exportCsv', {});
    expect(out.csv.charCodeAt(0)).toBe(0xfeff); // UTF-8 BOM for Excel
    expect(out.csv).toContain('রহিম উদ্দিন');

    const printed = await call('print.render', { kind: 'thermal80', orderId: order.id });
    expect(printed.html).toContain('Nirmala UI');
    expect(printed.html).toContain('রহিম উদ্দিন');
    expect(printed.html).toContain('ঢাকাই শাড়ি');
  });

  it('imports Bengali products from a BOM CSV', async () => {
    const res = await call('import.csv', {
      entity: 'products',
      csv: '\uFEFFname,sku,purchasePrice,sellingPrice,currentStock\n' +
        'পাঞ্জাবি,PNJ-1,400,750,3\n',
    });
    expect(res.created).toBe(1);
    expect((await call('products.list', { search: 'পাঞ্জাবি' })).total).toBe(1);
  });
});
