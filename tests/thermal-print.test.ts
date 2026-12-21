/**
 * Track D thermal print: NO signature provision on any thermal kind
 * (58/80 label/slip, 80mm Z-report) — signature space is A4-only.
 * Thermal content fits the printer printable width exactly
 * (58mm paper -> 48mm/384 dots, 80mm paper -> 72mm/576 dots @203dpi),
 * tracking ID is prominent plain text, long BN/EN strings wrap.
 * See docs/THERMAL_PRINT.md for the printer research.
 */
import { describe, it, expect } from 'vitest';
import { renderPrintHtml, renderDayEndHtml } from '../src/main/print';

const LONG_TRACKING = 'PATHAO-DHAKA-2026-12-21-000123456789-EXTRA-LONG-ID';
const order = {
  code: 'ORD-00062', date: '2026-12-21', phone: '01712345678',
  alt_phone: '01812345678',
  address: 'বাসা ১২৩, রোড ৪৫, ধানমন্ডি, ঢাকা-১২০৫, বাংলাদেশ — ' +
    'House 123, Road 45, Dhanmondi, Dhaka 1205, near the very long ' +
    'landmark name that keeps going without a break ' +
    'SupercalifragilisticexpialidociousLongUnbrokenWordForWrapTesting',
  subtotal_paisa: 123456789, discount_paisa: 1000,
  delivery_charge_paisa: 6000, total_paisa: 123461789, paid_paisa: 0,
  internal_tracking_id: 'MRQ-00062-9', tracking_id: LONG_TRACKING,
  instructions: 'কল করে আসবেন, গেটের সামনে অপেক্ষা করবেন অনুগ্রহ করে',
  notes: 'Long note ' + 'word '.repeat(30),
};
const items = [
  { product_name: 'অত্যন্ত লম্বা পণ্যের নাম যা এক লাইনে ধরবে না কোনোভাবেই ' +
      'Premium Quality Cotton Panjabi With Embroidery Work Size XL',
    qty: 2, unit_price_paisa: 61728394, discount_paisa: 0,
    total_paisa: 123456788 },
  { product_name: 'Widget', qty: 1, unit_price_paisa: 1,
    discount_paisa: 0, total_paisa: 1 },
];
const business = { name: 'ঢাকা অনলাইন শপ Dhaka Online Shop With A Long Name',
  phone: '01700000000', address: 'Dhaka', email: 'shop@example.com' };
const customer = { name: 'মোহাম্মদ আব্দুল করিম চৌধুরী Mohammad Abdul Karim Chowdhury',
  address: order.address };
const courier = { name: 'Pathao Courier Bangladesh Limited' };

const SIGNATURE_RE = /signature|স্বাক্ষর|class="sign"|class="sig"|\.sign\b/i;

describe('thermal print: no signature provision', () => {
  it('thermal58/80 (EN+BN) contain no signature text, line or space', async () => {
    for (const kind of ['thermal58', 'thermal80'] as const) {
      for (const lang of ['en', 'bn'] as const) {
        const html = await renderPrintHtml(kind, order, items, business,
          {}, customer, courier, lang);
        expect(html).not.toMatch(SIGNATURE_RE);
        expect(html).not.toContain('Received by');
        expect(html).not.toContain('গ্রহণকারী');
      }
    }
  });

  it('thermal80 Z-report contains no signature provision (EN+BN)', () => {
    const summary = { date: '2026-12-21', deliveredOrders: 5,
      returnedOrders: 1, posSales: 2, revenuePaisa: 500000,
      paymentsInPaisa: 400000, paymentsOutPaisa: 0, expensesPaisa: 10000,
      incomePaisa: 0, settlementsPaisa: 0, netCashMovementPaisa: 390000,
      salesByChannel: [{ channel: 'Facebook', orders: 5, revenuePaisa: 500000 }],
      paymentsByMethod: [{ method: 'Cash', inPaisa: 400000, outPaisa: 0 }] };
    for (const lang of ['en', 'bn'] as const) {
      const html = renderDayEndHtml(summary, business, {}, lang, true);
      expect(html).not.toMatch(SIGNATURE_RE);
      expect(html).toContain('@page { size: 80mm 297mm; margin: 0; }');
      expect(html).toContain('width: 72mm');
    }
    // A4 Z-report keeps its signature block.
    const a4 = renderDayEndHtml(summary, business, {}, 'en', false);
    expect(a4).toMatch(/signature/i);
    expect(a4).toContain('padding-top: 20mm');
  });

  it('A4 invoice/slip keep generous signature space', async () => {
    for (const kind of ['a4-invoice', 'a4-slip'] as const) {
      const html = await renderPrintHtml(kind, order, items, business,
        {}, customer, courier);
      expect(html).toContain('.sign .sig { flex: 1; min-width: 0; padding-top: 20mm; }');
      expect(html).toMatch(/signature/i);
      const bn = await renderPrintHtml(kind, order, items, business,
        {}, customer, courier, 'bn');
      expect(bn).toContain('স্বাক্ষর');
    }
  });
});

describe('thermal print: printable-width geometry', () => {
  it('58mm: @page 58mm, content exactly 48mm, margins 0, safe padding', async () => {
    const html = await renderPrintHtml('thermal58', order, items, business,
      {}, customer, courier);
    expect(html).toContain('@page { size: 58mm 297mm; margin: 0; }');
    expect(html).toContain('width: 48mm');
    expect(html).toContain('box-sizing: border-box');
    expect(html).toContain('padding: 3mm 1mm'); // internal safe padding
    expect(html).not.toContain('width: 58mm; padding: 3mm 1mm');
  });

  it('80mm: @page 80mm, content exactly 72mm, margins 0, safe padding', async () => {
    const html = await renderPrintHtml('thermal80', order, items, business,
      {}, customer, courier);
    expect(html).toContain('@page { size: 80mm 297mm; margin: 0; }');
    expect(html).toContain('width: 72mm');
    expect(html).toContain('box-sizing: border-box');
    expect(html).toContain('padding: 3mm 1mm');
  });

  it('long tracking ID is plain text (primary), wraps/scales, barcode secondary', async () => {
    for (const kind of ['thermal58', 'thermal80'] as const) {
      const html = await renderPrintHtml(kind, order, items, business,
        {}, customer, courier);
      // Full untruncated plain-text tracking ID, scaled down for length:
      expect(html).toContain(`<div class="val" style="font-size:1em">${LONG_TRACKING}</div>`);
      expect(html).toContain('overflow-wrap: anywhere');
      // Barcode present, full-width within printable area, quiet zone in SVG:
      expect(html).toContain('class="barcode-svg"');
      expect(html).toContain('.barcode-svg { display: block; width: 100%;');
      expect(html).toContain(`<div class="barcode-text">${LONG_TRACKING}</div>`);
      // Internal ID also prints when courier ID differs:
      expect(html).toContain('MRQ-00062-9');
      // Plain text appears before the barcode in document order:
      expect(html.indexOf('class="tracking"'))
        .toBeLessThan(html.indexOf('class="barcode-block"'));
    }
  });

  it('long BN/EN names, addresses, items present and wrap-safe; totals fixed', async () => {
    const html = await renderPrintHtml('thermal58', order, items, business,
      {}, customer, courier, 'bn');
    expect(html).toContain(customer.name);
    expect(html).toContain('SupercalifragilisticexpialidociousLongUnbrokenWordForWrapTesting');
    expect(html).toContain(items[0].product_name);
    // Money rows: label flexes/wraps, amount never wraps or shrinks:
    expect(html).toContain('.row > span:first-child, .item .nm { flex: 1; min-width: 0; overflow-wrap: anywhere; }');
    expect(html).toContain('.amt { flex: none; white-space: nowrap;');
    expect(html).toContain('img, svg { max-width: 100%; }');
    // Logo/brand mark constrained within printable width:
    expect(html).toContain('max-width: 84%');
    expect(html).toContain('max-height: 12mm');
  });

  it('internal-only tracking (no courier ID) still plain text + no signature', async () => {
    const o = { ...order, tracking_id: null };
    const html = await renderPrintHtml('thermal58', o, items, null,
      {}, null, null);
    expect(html).toContain('MRQ-00062-9');
    expect(html).not.toMatch(SIGNATURE_RE);
  });
});
