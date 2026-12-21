// Pure i18n helpers (no React, no CSS) so tests and non-component code can
// use them. The React provider/hook lives in index.tsx.
//
// Contract for the renderer conversion pass:
//   const { lang, setLang, t } = useI18n();
//   t('orders.new')                      -> "New order" / "নতুন অর্ডার"
//   t('validation.required', {field})    -> "{field} is required" interpolated
// Unknown keys fall back to English, then to the key itself (never throws,
// never renders blank). Missing interpolation vars keep their {placeholder}.
//
// DIGIT RULE (owner, Track G): BN mode renders Bengali digits (০-৯) for
// every UI number — money, counts, dates, times, percents, chart axes
// and BN print. Identifiers stay Latin/Western (ORD-/MRQ- codes, SKU,
// phone, tracking ID, barcode, coupon code, URLs): formatters only
// convert values they format as numbers, never identifier strings.
// EN mode is fully English with Western digits.
import { en, type TranslationKey } from './en';
import { bn } from './bn';

export type Lang = 'en' | 'bn';
export type { TranslationKey };
export const LANGS: Lang[] = ['en', 'bn'];
export const DICTIONARIES: Record<Lang, Record<TranslationKey, string>> = { en, bn };
export const LANG_STORAGE_KEY = 'zorvian.lang';

export function isLang(v: unknown): v is Lang {
  return v === 'en' || v === 'bn';
}

// --- Current-language store ----------------------------------------------
// Formatters without a lang argument (fmtMoney/fmtNum/fmtDate in
// ../utils, used by ~250 call sites incl. chart axes) must follow the
// UI language without every call site threading `lang` through. The
// store lives here (utils imports this module); LanguageProvider
// (index.tsx) is the only writer, seeding from localStorage on mount
// and updating synchronously in setLang before the re-render. The
// initial value also reads localStorage so the first paint (and any
// formatter call before the provider effect) is already correct.
function readStoredLang(): Lang {
  try {
    if (typeof window === 'undefined') return 'en';
    const v = window.localStorage.getItem(LANG_STORAGE_KEY);
    return isLang(v) ? v : 'en';
  } catch {
    return 'en';
  }
}
let currentLang: Lang = readStoredLang();
const langListeners = new Set<() => void>();
export function getCurrentLang(): Lang {
  return currentLang;
}
export function setCurrentLang(lang: Lang): void {
  if (!isLang(lang) || lang === currentLang) return;
  currentLang = lang;
  for (const fn of [...langListeners]) fn();
}
export function subscribeCurrentLang(fn: () => void): () => void {
  langListeners.add(fn);
  return () => { langListeners.delete(fn); };
}

/** Numeric value of a {count} var (accepts fmtNum output "1,001" and
 *  Bengali digits), or null when absent/non-numeric. */
export function countValue(vars?: Record<string, string | number>): number | null {
  const c = vars?.count;
  if (c === undefined || c === null) return null;
  const n = Number(normalizeDigits(String(c)).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

/** CLDR-style plural category used by the dictionaries: 'one' | 'other'.
 *  Bengali classifier phrases (টা) are count-neutral, so BN ".one" strings
 *  usually mirror the base string; EN ".one" carries the singular. */
export function pluralCategory(count: number): 'one' | 'other' {
  return count === 1 ? 'one' : 'other';
}

export function translate(
  lang: Lang,
  key: TranslationKey,
  vars?: Record<string, string | number>,
): string {
  // Pluralisation (DA-038): base key = "other" form; when {count} is
  // exactly 1 and a "<key>.one" singular exists, it wins. Callers keep
  // using the base key — no "(s)" hacks, no call-site changes.
  let effective: TranslationKey = key;
  if (countValue(vars) === 1) {
    const one = `${key}.one` as TranslationKey;
    if (one in en) effective = one;
  }
  const raw = DICTIONARIES[lang]?.[effective] ?? en[effective] ?? key;
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (m, name: string) =>
    vars[name] === undefined ? m : interpolateVar(lang, name, vars[name]),
  );
}

/** Explicit plural helper: plural(lang, 'orders.shown', n) — same
 *  ".one"/base resolution as translate(), with count injected. */
export function plural(
  lang: Lang,
  key: TranslationKey,
  count: number,
  vars?: Record<string, string | number>,
): string {
  return translate(lang, key, { ...vars, count });
}

/** Order-status label in the active language (keys mirror shared/types). */
export function orderStatusLabel(lang: Lang, status: string): string {
  const key = `status.${status.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())}` as TranslationKey;
  return key in en ? translate(lang, key) : status;
}

// --- Numbers -------------------------------------------------------------
// BN mode: Bengali digits for every formatted number (money/count/date/
// percent — see header). EN mode: Western digits. Conversion happens
// only inside number formatters, so identifier strings (order codes,
// SKU, phone, tracking) that never pass through them stay Latin.
// Never convert stored values or inputs that get parsed back — parsing
// accepts both digit sets via normalizeDigits below.
const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
export function toBengaliDigits(v: string | number): string {
  return String(v).replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)]);
}

/** Digits of an already-formatted numeric string in the UI language.
 *  Only call on formatter output (money/count/date/percent) — calling
 *  it on an identifier would corrupt codes/phone/tracking. */
export function localizeDigits(lang: Lang, v: string | number): string {
  return lang === 'bn' ? toBengaliDigits(v) : String(v);
}

function numericValue(n: unknown): number | null {
  if (n === null || n === undefined || n === '' || typeof n === 'boolean') return null;
  const v = Number(n);
  return Number.isFinite(v) ? v : null;
}

/** Count/quantity with South-Asian grouping; missing data is '—'. */
export function formatNumberLang(
  lang: Lang, n: unknown, opts: { decimals?: number } = {},
): string {
  const v = numericValue(n);
  if (v === null) return '—';
  const grouped = opts.decimals === undefined
    ? v.toLocaleString('en-IN')
    : v.toLocaleString('en-IN', {
        minimumFractionDigits: opts.decimals,
        maximumFractionDigits: opts.decimals,
      });
  return localizeDigits(lang, grouped);
}

/** Percent from percent-points (12.5 -> "12.5%" / "১২.৫%"); missing is
 *  '—'. Default precision mirrors the dashboard: whole percent at
 *  >=10%, one decimal below. Pass { ratio: true } for 0..1 fractions. */
export function formatPercentLang(
  lang: Lang, value: unknown,
  opts: { decimals?: number; ratio?: boolean } = {},
): string {
  const v = numericValue(value);
  if (v === null) return '—';
  const pct = opts.ratio ? v * 100 : v;
  const decimals = opts.decimals ?? (Math.abs(pct) >= 10 ? 0 : 1);
  return localizeDigits(lang, `${pct.toFixed(decimals)}%`);
}

// Interpolation vars that carry a quantity rather than an identifier.
// A BN {count}/{pct}/… must show Bengali digits even when the caller
// pre-formatted it as a Western string ("12.5%", "1,001"); identifier
// vars ({no}/{id}/{code}/{phone}/{url}/…) are never touched.
const NUMERIC_VAR_NAMES = new Set([
  'count', 'pct', 'percent', 'ms', 'size', 'min', 'max', 'width',
  'height', 'year', 'days', 'qty', 'total', 'amount', 'target',
]);
const PURE_NUMBER_RE = /^[+\-−]?\d[\d,]*(\.\d+)?%?$/;
function interpolateVar(lang: Lang, name: string, value: string | number): string {
  if (lang !== 'bn') return String(value);
  if (typeof value === 'number') return toBengaliDigits(value);
  // Pre-formatted money ("৳1,234.56") and pure-number strings under a
  // numeric var name convert; anything else (codes, names, queries,
  // phone, tracking, dates already localised) passes through verbatim.
  if (/^[+\-−]?৳[\d,]+(\.\d+)?$/.test(value)) return toBengaliDigits(value);
  if (NUMERIC_VAR_NAMES.has(name) && PURE_NUMBER_RE.test(value.trim())) {
    return toBengaliDigits(value);
  }
  return value;
}

/**
 * Bengali digits (০-৯) -> Western digits, for parsing user input.
 * Amount/qty/phone inputs run through normalizeDigits() before parsing,
 * so typing ১২৫০ works in either UI language; stored values stay
 * Western-digit strings and only display localises.
 */
export function normalizeDigits(v: string): string {
  return String(v).replace(/[\u09E6-\u09EF]/g, (d) => String(BN_DIGITS.indexOf(d)));
}


// --- Format settings (DA-011) --------------------------------------------
// Single source of truth for the Regional settings (date format, time
// format, decimal places) so every formatter — screen, chart axis and
// print helpers — follows the user's saved choice. The store lives here
// (not utils.ts) because utils imports this module, not vice versa;
// utils.ts re-exports it and owns the settings.get refresh, and
// context.ts exposes it to React. Persisted per device in localStorage
// (like language/theme) so the first paint after relaunch is already
// correct; the authoritative copy remains the settings table.
export interface FormatSettings {
  /** Token pattern, e.g. 'DD MMM YYYY' | 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD'. */
  dateFormat: string;
  timeFormat: '12h' | '24h';
  /** Max decimal places for money: 0 = whole taka, 2 = paisa when present. */
  decimalPrecision: 0 | 2;
}
export const DEFAULT_FORMAT_SETTINGS: FormatSettings = {
  dateFormat: 'DD MMM YYYY',
  timeFormat: '12h',
  decimalPrecision: 2,
};
export const FORMAT_STORAGE_KEY = 'zorvian.format';
const DATE_FORMATS = ['DD MMM YYYY', 'DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'];

function sanitiseFormat(input: any, base: FormatSettings): FormatSettings {
  const out = { ...base };
  if (input && typeof input === 'object') {
    if (typeof input.dateFormat === 'string' && DATE_FORMATS.includes(input.dateFormat)) {
      out.dateFormat = input.dateFormat;
    }
    if (input.timeFormat === '12h' || input.timeFormat === '24h') out.timeFormat = input.timeFormat;
    else if (input.timeFormat === '12' || input.timeFormat === 12) out.timeFormat = '12h';
    else if (input.timeFormat === '24' || input.timeFormat === 24) out.timeFormat = '24h';
    const dp = input.decimalPrecision ?? input.decimalPlaces;
    if (dp !== undefined && dp !== null && dp !== '') {
      out.decimalPrecision = Number(dp) === 0 ? 0 : 2;
    }
  }
  return out;
}

function readStoredFormat(): FormatSettings {
  try {
    if (typeof window === 'undefined') return { ...DEFAULT_FORMAT_SETTINGS };
    const raw = window.localStorage.getItem(FORMAT_STORAGE_KEY);
    return raw ? sanitiseFormat(JSON.parse(raw), DEFAULT_FORMAT_SETTINGS)
      : { ...DEFAULT_FORMAT_SETTINGS };
  } catch {
    return { ...DEFAULT_FORMAT_SETTINGS };
  }
}

let formatSettings: FormatSettings = readStoredFormat();
const formatListeners = new Set<() => void>();

export function getFormatSettings(): FormatSettings {
  return formatSettings;
}

/** Apply (partial) format settings — accepts a settings.get row verbatim.
 *  No-op (and no re-render) when nothing actually changed. */
export function setFormatSettings(input: Partial<FormatSettings> | Record<string, unknown>): void {
  const next = sanitiseFormat(input, formatSettings);
  if (next.dateFormat === formatSettings.dateFormat
    && next.timeFormat === formatSettings.timeFormat
    && next.decimalPrecision === formatSettings.decimalPrecision) return;
  formatSettings = next;
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(FORMAT_STORAGE_KEY, JSON.stringify(next));
    }
  } catch { /* private mode */ }
  for (const fn of [...formatListeners]) fn();
}

export function subscribeFormatSettings(fn: () => void): () => void {
  formatListeners.add(fn);
  return () => { formatListeners.delete(fn); };
}

// --- Dates ---------------------------------------------------------------
export const BN_MONTHS = [
  'জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন',
  'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর',
];
export const BN_WEEKDAYS = ['রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার'];


/**
 * Parse a date input without timezone drift. A date-only string
 * ("2026-12-21", as stored for order/report dates) must mean that
 * calendar day: `new Date('2026-12-21')` is UTC midnight, which is
 * still 20 Dec in timezones west of UTC and would print the wrong
 * day. Date-only strings are therefore built as local dates;
 * datetimes/numbers/Dates keep native parsing.
 */
function parseDateInput(d: string | number | Date): Date {
  if (typeof d === 'string') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d.trim());
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  return d instanceof Date ? d : new Date(d);
}

/**
 * Bengali date line: "২১ ডিসেম্বর ২০২৬" (Bengali month + Bengali digits,
 * Track G). Pass { bengaliDigits: false } only for a deliberate
 * Western-digit variant. Invalid/empty input returns '—' (or the raw
 * string), mirroring fmtDate.
 */
export function formatDateBn(
  d: string | number | Date | null | undefined,
  opts: { bengaliDigits?: boolean; weekday?: boolean } = {},
): string {
  if (!d) return '—';
  const dt = parseDateInput(d);
  if (isNaN(dt.getTime())) return String(d);
  const base = `${dt.getDate()} ${BN_MONTHS[dt.getMonth()]} ${dt.getFullYear()}`;
  const out = opts.weekday ? `${BN_WEEKDAYS[dt.getDay()]}, ${base}` : base;
  return opts.bengaliDigits === false ? out : toBengaliDigits(out);
}

const EN_MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Render a Date with a settings token pattern (DD, D, MMM, MM, M, YYYY).
 *  MMM is the short English month or the full Bengali month name, so
 *  'DD MMM YYYY' reads "21 Dec 2026" / "২১ ডিসেম্বর ২০২৬"; numeric
 *  patterns (DD/MM/YYYY etc.) likewise use Bengali digits in BN mode,
 *  matching money/quantity display (Track G). */
export function formatDatePattern(lang: Lang, dt: Date, pattern: string): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return localizeDigits(lang, pattern.replace(/YYYY|MMM|MM|DD|M|D/g, (tok) => {
    switch (tok) {
      case 'YYYY': return String(dt.getFullYear());
      case 'MMM': return lang === 'bn' ? BN_MONTHS[dt.getMonth()] : EN_MONTHS_SHORT[dt.getMonth()];
      case 'MM': return pad(dt.getMonth() + 1);
      case 'M': return String(dt.getMonth() + 1);
      case 'DD': return pad(dt.getDate());
      default: return String(dt.getDate());
    }
  }));
}

/**
 * Language-aware date honouring the Regional date-format setting
 * (DA-011/DA-012): BN month names + Bengali digits for 'bn' (every
 * pattern), English month + Western digits for 'en'. Pass
 * opts.dateFormat to override the stored setting (e.g. previews).
 */
export function formatDateLang(
  lang: Lang,
  d: string | number | Date | null | undefined,
  opts: { dateFormat?: string } = {},
): string {
  if (!d) return '—';
  const dt = parseDateInput(d);
  if (isNaN(dt.getTime())) return String(d);
  return formatDatePattern(lang, dt, opts.dateFormat ?? formatSettings.dateFormat);
}

const BN_DAY_PERIODS = (h: number): string =>
  h < 4 ? 'রাত' : h < 12 ? 'সকাল' : h < 16 ? 'দুপুর' : h < 19 ? 'বিকেল' : 'রাত';

/** Language-aware time honouring the 12h/24h setting (DA-011).
 *  12h: "2:05 PM" / "দুপুর ২:০৫"; 24h: "14:05" / "১৪:০৫". */
export function formatTimeLang(
  lang: Lang,
  d: string | number | Date | null | undefined,
  opts: { timeFormat?: '12h' | '24h' } = {},
): string {
  if (!d) return '—';
  const dt = parseDateInput(d);
  if (isNaN(dt.getTime())) return String(d);
  const pad = (n: number) => String(n).padStart(2, '0');
  const h = dt.getHours();
  if ((opts.timeFormat ?? formatSettings.timeFormat) === '24h') {
    return localizeDigits(lang, `${pad(h)}:${pad(dt.getMinutes())}`);
  }
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return lang === 'bn'
    ? `${BN_DAY_PERIODS(h)} ${toBengaliDigits(`${h12}:${pad(dt.getMinutes())}`)}`
    : `${h12}:${pad(dt.getMinutes())} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Language-aware date+time, both halves following Regional settings. */
export function formatDateTimeLang(
  lang: Lang,
  d: string | number | Date | null | undefined,
  opts: { dateFormat?: string; timeFormat?: '12h' | '24h' } = {},
): string {
  if (!d) return '—';
  const dt = parseDateInput(d);
  if (isNaN(dt.getTime())) return String(d);
  return `${formatDateLang(lang, dt, opts)}, ${formatTimeLang(lang, dt, opts)}`;
}

/** Print dates use exactly the screen format (DA-012) — never raw ISO.
 *  Print templates (src/main/print.ts, Track H4) should call the same
 *  pattern/settings instead of printing the stored ISO string. */
export const formatPrintDate = formatDateLang;
export const formatPrintDateTime = formatDateTimeLang;

/**
 * Native <input type="date"> renders in the element's lang, not the app
 * language (DA-012: US MM/DD/YYYY inside a DD MMM YYYY UI). Spread this
 * onto date inputs: <input type="date" {...dateInputProps(lang)} />.
 * Chromium then shows DD/MM/YYYY (en-GB / bn-BD) to match the UI.
 */
export function dateInputLang(lang: Lang): string {
  return lang === 'bn' ? 'bn-BD' : 'en-GB';
}
export function dateInputProps(lang: Lang): { lang: string } {
  return { lang: dateInputLang(lang) };
}

// --- Enum / stored-value labels -------------------------------------------
// Stored values stay English in the DB (status codes, payment methods);
// only their display label follows the UI language. Unknown / user-defined
// values fall back to a title-cased form of the raw value.
const camel = (s: string) => s.replace(/[_-]+([a-z])/g, (_, c: string) => c.toUpperCase());
const titleish = (s: string) =>
  s.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

function labelFrom(lang: Lang, prefix: string, value: unknown): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '—';
  const key = `${prefix}.${camel(raw.toLowerCase())}` as TranslationKey;
  return key in en ? translate(lang, key) : titleish(raw);
}

/** Any status pill value (order, shipment, user, return type, …). */
export function statusLabel(lang: Lang, status: unknown): string {
  return labelFrom(lang, 'status', status);
}

/** Stored payment-method value ("Cash", "Bank Transfer", "bKash", …) -> label. */
export function paymentMethodLabel(lang: Lang, method: unknown): string {
  const raw = String(method ?? '').trim();
  if (!raw) return '—';
  const map: Record<string, TranslationKey> = {
    cash: 'payments.method.cash',
    bank: 'payments.method.bank',
    'bank transfer': 'payments.method.bankTransfer',
    bkash: 'payments.method.bkash',
    nagad: 'payments.method.nagad',
    rocket: 'payments.method.rocket',
    upay: 'payments.method.upay',
    card: 'payments.method.card',
    'other mfs': 'payments.method.otherMfs',
    'other mobile banking': 'payments.method.mobileBanking',
    'mobile banking': 'payments.method.mobileBanking',
    other: 'payments.method.other',
    cod: 'payments.method.cod',
    'cash on delivery': 'payments.method.cod',
  };
  // Stored values may be snake_case codes (bank_transfer, other_mfs, …)
  // or display text ("Bank Transfer") — normalise both to the same key.
  const key = map[raw.toLowerCase().replace(/[_-]+/g, ' ')];
  return key ? translate(lang, key) : raw;
}

/** Permission-module key -> nav label. */
export function moduleLabel(lang: Lang, module: unknown): string {
  return labelFrom(lang, 'nav', module);
}

/** Permission-action key -> label. */
export function permActionLabel(lang: Lang, action: unknown): string {
  return labelFrom(lang, 'perm', action);
}

/** Generic enum (movement/account/party/category/mode/licence type, …). */
export function enumLabel(lang: Lang, value: unknown): string {
  return labelFrom(lang, 'enum', value);
}

/** Report column header (core snake_case column name) -> translated label.
 *  Strips the _paisa suffix; unknown columns fall back to title case. */
export function columnLabel(lang: Lang, column: string): string {
  const base = column.replace(/_paisa$/i, '');
  const key = `col.${camel(base.toLowerCase())}` as TranslationKey;
  return key in en ? translate(lang, key) : titleish(base);
}

/** Known English P&L line labels returned as data by the core -> label. */
export function pnlItemLabel(lang: Lang, item: unknown): string {
  const map: Record<string, TranslationKey> = {
    'Sales revenue (delivered, net of returns)': 'pnl.revenue',
    'Cost of goods sold (FIFO)': 'pnl.cogs',
    'Gross profit': 'pnl.grossProfit',
    'Operating expenses (incl. courier charges, damage)': 'pnl.expenses',
    'Other income': 'pnl.otherIncome',
    'Net profit': 'pnl.netProfit',
  };
  const key = map[String(item ?? '')];
  return key ? translate(lang, key) : String(item ?? '—');
}

/** Core dashboard notification (src/main/service.ts dashboard.summary). */
export interface CoreNotification {
  type?: string;
  message?: string;
  count?: number;
}

/**
 * Localise a core notification body. The main process returns fixed
 * English messages ("Products at or below minimum stock", …) with a
 * stable `type`; the renderer currently prints `message` verbatim, so
 * BN mode showed English bodies under a Bengali heading. This maps by
 * `type` first, then by exact English message (older payloads), and
 * translates the "Automatic backup failed: …" prefix while keeping
 * the core's detail text. Unknown messages pass through unchanged.
 * Wiring: Dashboard.tsx / Admin.tsx Notifications should render
 * notificationLabel(lang, n) instead of n.message.
 */
const NOTIFICATION_BN: Record<string, string> = {
  low_stock: 'মিনিমাম স্টকে বা তার নিচে থাকা পণ্য',
  out_of_stock: 'স্টক শেষ পণ্য',
  pending_orders: 'কনফার্মের অপেক্ষায় থাকা অর্ডার',
  courier_pending: 'ডেলিভারি হয়েছে, কুরিয়ার সেটেলমেন্ট বাকি এমন পার্সেল',
  failed_delivery: 'ফেরত আসা পার্সেল',
  customer_due: 'বাকি থাকা কাস্টমার (বাকি আদায়ের রিমাইন্ডার রিপোর্ট দেখুন)',
};
const NOTIFICATION_MESSAGE_BN: Record<string, string> = {
  'Products at or below minimum stock': NOTIFICATION_BN.low_stock,
  'Products out of stock': NOTIFICATION_BN.out_of_stock,
  'Orders pending confirmation': NOTIFICATION_BN.pending_orders,
  'Delivered parcels awaiting courier settlement': NOTIFICATION_BN.courier_pending,
  'Returned parcels': NOTIFICATION_BN.failed_delivery,
  'Customers with outstanding due (see customer-due-reminders report)':
    NOTIFICATION_BN.customer_due,
};
export function notificationLabel(
  lang: Lang,
  n: CoreNotification | string | null | undefined,
): string {
  const message = typeof n === 'string' ? n : (n?.message ?? '');
  if (lang !== 'bn') return message;
  const type = typeof n === 'string' ? undefined : n?.type;
  if (type && NOTIFICATION_BN[type]) return NOTIFICATION_BN[type];
  if (NOTIFICATION_MESSAGE_BN[message]) return NOTIFICATION_MESSAGE_BN[message];
  const backup = /^Automatic backup failed:\s*(.*)$/.exec(message);
  if (backup) return `অটো ব্যাকআপ ফেল হয়েছে: ${backup[1]}`;
  return message;
}
