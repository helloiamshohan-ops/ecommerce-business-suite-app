// Track G: BN digit consistency (owner rule).
// BN mode = Bengali digits (০-৯) for ALL UI numbers/money/dates/counts/
// percents/chart axes/BN print + Bengali month names. Identifiers stay
// Latin/Western (ORD-/MRQ- codes, SKU, phone, tracking). EN = English
// with Western digits throughout.
import { describe, it, expect, afterEach } from 'vitest';
import {
  translate, formatDateBn, formatDateLang, formatTimeLang,
  formatDateTimeLang, formatNumberLang, formatPercentLang,
  localizeDigits, toBengaliDigits, normalizeDigits,
  getCurrentLang, setCurrentLang, setFormatSettings,
  DEFAULT_FORMAT_SETTINGS,
} from '../src/renderer/i18n/translate';
import { bn } from '../src/renderer/i18n/bn';
import {
  fmtMoney, fmtMoneyWhole, fmtMoneyAxis, fmtMoneySigned,
  fmtNum, fmtPercent, fmtDate, fmtTime, fmtDateTime,
} from '../src/renderer/utils';
import {
  renderPrintHtml, fmtPrintMoney, fmtPrintNum, printDigits,
} from '../src/main/print';

const WESTERN = /[0-9]/;

afterEach(() => {
  setCurrentLang('en');
  setFormatSettings({ ...DEFAULT_FORMAT_SETTINGS });
});

describe('money digits', () => {
  it('BN money uses Bengali digits, EN Western (grouping/decimals kept)', () => {
    expect(fmtMoney(123456, { lang: 'bn' })).toBe('৳১,২৩৪.৫৬');
    expect(fmtMoney(123456, { lang: 'en' })).toBe('৳1,234.56');
    expect(fmtMoney(440000, { lang: 'bn' })).toBe('৳৪,৪০০');
    expect(fmtMoney(0, { lang: 'bn' })).toBe('৳০');
    expect(fmtMoney(-123400, { lang: 'bn' })).toBe('-৳১,২৩৪');
    expect(fmtMoney(null, { lang: 'bn' })).toBe('—');
    expect(fmtMoney(123456, { lang: 'bn' })).not.toMatch(WESTERN);
  });

  it('chart-axis / whole / signed money follow the same rule', () => {
    expect(fmtMoneyWhole(1527836, 'bn')).toBe('৳১৫,২৭৮');
    expect(fmtMoneyAxis(1527836, 'en')).toBe('৳15,278');
    expect(fmtMoneySigned(50000, 'out', { lang: 'bn' })).toBe('−৳৫০০');
    expect(fmtMoneySigned(50000, 'in', { lang: 'en' })).toBe('+৳500');
  });

  it('fmtMoney without lang follows the current UI language', () => {
    setCurrentLang('bn');
    expect(getCurrentLang()).toBe('bn');
    expect(fmtMoney(100000)).toBe('৳১,০০০');
    expect(fmtNum(42)).toBe('৪২');
    setCurrentLang('en');
    expect(fmtMoney(100000)).toBe('৳1,000');
    expect(fmtNum(42)).toBe('42');
  });
});

describe('count / percent digits', () => {
  it('counts group South-Asian style in both digit sets', () => {
    expect(fmtNum(100000, 'bn')).toBe('১,০০,০০০');
    expect(fmtNum(100000, 'en')).toBe('1,00,000');
    expect(fmtNum(undefined, 'bn')).toBe('—');
    expect(formatNumberLang('bn', 7)).toBe('৭');
    expect(formatNumberLang('en', 7)).toBe('7');
  });

  it('percents localise digits and keep the % sign', () => {
    expect(fmtPercent(12.5, { decimals: 1, lang: 'bn' })).toBe('১২.৫%');
    expect(fmtPercent(12.5, { decimals: 1, lang: 'en' })).toBe('12.5%');
    expect(fmtPercent(3.26, { lang: 'bn' })).toBe('৩.৩%');
    expect(fmtPercent(0.0326, { ratio: true, lang: 'bn' })).toBe('৩.৩%');
    expect(formatPercentLang('bn', null)).toBe('—');
    expect(fmtPercent(100, { lang: 'bn' })).toBe('১০০%');
  });
});

describe('date / time digits + Bengali months', () => {
  it('BN dates: Bengali month name and Bengali digits, every pattern', () => {
    expect(formatDateLang('bn', '2026-12-21')).toBe('২১ ডিসেম্বর ২০২৬');
    expect(formatDateLang('bn', '2026-01-05')).toBe('০৫ জানুয়ারি ২০২৬') // DD zero-pads, as EN '05 Jan';
    expect(formatDateLang('bn', '2026-12-21', { dateFormat: 'DD/MM/YYYY' }))
      .toBe('২১/১২/২০২৬');
    expect(formatDateLang('bn', '2026-12-21', { dateFormat: 'YYYY-MM-DD' }))
      .toBe('২০২৬-১২-২১');
    expect(formatDateLang('bn', '2026-12-21')).not.toMatch(WESTERN);
  });

  it('EN dates stay English with Western digits', () => {
    expect(formatDateLang('en', '2026-12-21')).toBe('21 Dec 2026');
    expect(formatDateLang('en', '2026-12-21', { dateFormat: 'DD/MM/YYYY' }))
      .toBe('21/12/2026');
  });

  it('formatDateBn defaults to Bengali digits (dashboard greeting)', () => {
    expect(formatDateBn('2026-12-21')).toBe('২১ ডিসেম্বর ২০২৬');
    expect(formatDateBn('2026-12-21', { bengaliDigits: false }))
      .toBe('21 ডিসেম্বর 2026');
    expect(formatDateBn(null)).toBe('—');
  });

  it('times localise digits in 12h and 24h', () => {
    const dt = new Date(2026, 11, 21, 14, 5);
    expect(formatTimeLang('bn', dt)).toBe('দুপুর ২:০৫');
    expect(formatTimeLang('bn', dt, { timeFormat: '24h' })).toBe('১৪:০৫');
    expect(formatTimeLang('en', dt)).toBe('2:05 PM');
    expect(formatTimeLang('en', dt, { timeFormat: '24h' })).toBe('14:05');
    expect(formatDateTimeLang('bn', dt)).toBe('২১ ডিসেম্বর ২০২৬, দুপুর ২:০৫');
  });

  it('fmtDate/fmtTime/fmtDateTime follow current language by default', () => {
    setCurrentLang('bn');
    expect(fmtDate('2026-12-21')).toBe('২১ ডিসেম্বর ২০২৬');
    expect(fmtDate('2026-12-21', 'en')).toBe('21 Dec 2026');
    expect(fmtTime(new Date(2026, 11, 21, 9, 5))).toBe('সকাল ৯:০৫');
    expect(fmtDateTime(new Date(2026, 11, 21, 9, 5)))
      .toBe('২১ ডিসেম্বর ২০২৬, সকাল ৯:০৫');
  });
});

describe('translate() interpolation digits', () => {
  it('numeric vars become Bengali digits in BN, Western in EN', () => {
    expect(translate('bn', 'toast.imported', { count: 1001 }))
      .toContain('১০০১');
    expect(translate('en', 'toast.imported', { count: 1001 }))
      .toBe('Imported 1001 records');
    // Pre-formatted Western strings under numeric var names convert:
    expect(translate('bn', 'dashboard.ofRevenue', { pct: '12.5%' }))
      .toContain('১২.৫%');
    expect(translate('bn', 'common.recordsCount',
      { count: fmtNum(1001, 'en'), record: 'রেকর্ড' })).toContain('১,০০১');
    expect(translate('bn', 'settings.lanLatencyMs', { ms: 42 }))
      .toContain('৪২');
    // Already-Bengali money passes through unchanged (no double work):
    expect(translate('bn', 'dashboard.goalOf',
      { target: fmtMoney(500000, { lang: 'bn' }) })).toContain('৳৫,০০০');
  });

  it('identifier vars are never converted', () => {
    expect(translate('bn', 'orders.editTitle', { no: 'ORD-1024' }))
      .toContain('ORD-1024');
    expect(translate('bn', 'payments.orderRef', { id: 'MRQ-00062-9' }))
      .toContain('MRQ-00062-9');
    expect(translate('bn', 'pos.notFound', { code: 'SKU-880123' }))
      .toContain('SKU-880123');
    expect(translate('bn', 'pos.couponApplied',
      { code: 'EID10', amount: fmtMoney(10000, { lang: 'en' }) }))
      .toContain('EID10');
  });

  it('BN dictionary literals carry Bengali digits (A4/MERQ1 stay Latin)', () => {
    expect(bn['common.last7Days']).toContain('৭');
    expect(bn['common.last30Days']).toContain('৩০');
    expect(bn['print.thermal58']).toContain('৫৮mm');
    expect(bn['print.a4Slip']).toContain('A4');
    expect(bn['activation.noTokenInFile']).toContain('MERQ1');
    expect(bn['dashboard.goalInvalid']).toContain('৳০');
    const offenders = Object.entries(bn)
      .filter(([, v]) => /[0-9]/.test(v.replace(/A4|MERQ1|ZORV1/g, '')))
      .map(([k]) => k);
    expect(offenders).toEqual([]);
  });
});

describe('identifier safety of the digit helpers', () => {
  it('localizeDigits only converts what a formatter hands it', () => {
    expect(localizeDigits('bn', '৳1,234.56')).toBe('৳১,২৩৪.৫৬');
    expect(localizeDigits('en', '৳1,234.56')).toBe('৳1,234.56');
    expect(toBengaliDigits('0123456789')).toBe('০১২৩৪৫৬৭৮৯');
    // Input parsing still accepts both digit sets (storage unchanged):
    expect(normalizeDigits('১২৫০.৫০')).toBe('1250.50');
    expect(normalizeDigits('017১১')).toBe('01711');
  });
});

describe('BN print digits', () => {
  const order = {
    code: 'ORD-1024', total_paisa: 106000, paid_paisa: 20000,
    advance_paisa: 20000, subtotal_paisa: 100000, discount_paisa: 0,
    delivery_charge_paisa: 6000, phone: '01712345678',
    address: 'মিরপুর, ঢাকা', date: '2026-12-21',
    customer_name: 'রহিম উদ্দিন', tracking_id: 'TRK123456',
  };
  const items = [{
    product_name: 'ঢাকাই শাড়ি', qty: 2, unit_price_paisa: 50000,
    discount_paisa: 0, total_paisa: 100000,
  }];
  const biz = { name: 'ঢাকা ফ্যাশন হাউস', phone: '01812345678' };

  it('print helpers localise money/count only', () => {
    expect(fmtPrintMoney('bn', 100000)).toBe('৳১,০০০.০০');
    expect(fmtPrintMoney('en', 100000)).toBe('৳1,000.00');
    expect(fmtPrintNum('bn', 12)).toBe('১২');
    expect(printDigits('en', 'ORD-1024')).toBe('ORD-1024');
  });

  it('thermal + A4 BN print: Bengali amounts/date/qty, Latin identifiers', async () => {
    for (const kind of ['thermal58', 'thermal80', 'a4-slip', 'a4-invoice'] as const) {
      const html = await renderPrintHtml(kind, order, items, biz, {},
        { name: 'রহিম উদ্দিন', address: 'মিরপুর, ঢাকা' }, null, 'bn');
      expect(html, kind).toContain('৳১,০৬০.০০'); // grand total
      expect(html, kind).toContain('২১ ডিসেম্বর ২০২৬'); // date
      expect(html, kind).not.toContain('৳1,060.00');
      expect(html, kind).not.toContain('21 ডিসেম্বর 2026');
      // Identifiers untouched:
      expect(html, kind).toContain('ORD-1024');
      expect(html, kind).toContain('01712345678');
      expect(html, kind).toContain('TRK123456');
    }
    const a4 = await renderPrintHtml('a4-invoice', order, items, biz, {},
      null, null, 'bn');
    expect(a4).toContain('<td class="r">২</td>'); // qty
    expect(a4).toContain('<td class="c-num">১</td>'); // row index
  });

  it('EN print is unchanged Western digits', async () => {
    const html = await renderPrintHtml('a4-invoice', order, items, biz, {},
      null, null, 'en');
    expect(html).toContain('৳1,060.00');
    expect(html).toContain('21 Dec 2026');
    expect(html).toContain('ORD-1024');
    expect(html).not.toContain('৳১,০৬০.০০');
  });
});
