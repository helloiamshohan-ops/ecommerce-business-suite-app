// Pure i18n helpers (no React, no CSS) so tests and non-component code can
// use them. The React provider/hook lives in index.tsx.
//
// Contract for the renderer conversion pass:
//   const { lang, setLang, t } = useI18n();
//   t('orders.new')                      -> "New order" / "নতুন অর্ডার"
//   t('validation.required', {field})    -> "{field} is required" interpolated
// Unknown keys fall back to English, then to the key itself (never throws,
// never renders blank). Missing interpolation vars keep their {placeholder}.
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

export function translate(
  lang: Lang,
  key: TranslationKey,
  vars?: Record<string, string | number>,
): string {
  const raw = DICTIONARIES[lang]?.[key] ?? en[key] ?? key;
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (m, name: string) =>
    vars[name] === undefined ? m : String(vars[name]),
  );
}

/** Order-status label in the active language (keys mirror shared/types). */
export function orderStatusLabel(lang: Lang, status: string): string {
  const key = `status.${status.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())}` as TranslationKey;
  return key in en ? translate(lang, key) : status;
}

// --- Numbers -------------------------------------------------------------
// Western digits are the default everywhere (money, qty, phone, codes) in
// both languages — existing fmtMoney/fmtNum in ../utils already do this with
// en-IN grouping, so they are NOT duplicated here. toBengaliDigits is only
// for optional display (e.g. a Bengali date line), never for stored values
// or inputs that get parsed back.
const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
export function toBengaliDigits(v: string | number): string {
  return String(v).replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)]);
}

/**
 * Bengali digits (০-৯) -> Western digits, for parsing user input.
 * AUDIT FINDING: shared/money.parseAmountToPaisa and renderer utils.toPaisa
 * only accept Western digits, so typing ১২৫০ in an amount field fails today.
 * Conversion pass: run amount/qty/phone inputs through normalizeDigits()
 * before parsing (display stays Western digits).
 */
export function normalizeDigits(v: string): string {
  return String(v).replace(/[\u09E6-\u09EF]/g, (d) => String(BN_DIGITS.indexOf(d)));
}

// --- Dates ---------------------------------------------------------------
export const BN_MONTHS = [
  'জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন',
  'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর',
];
export const BN_WEEKDAYS = ['রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার'];

/**
 * "21 December 2026" -> "21 ডিসেম্বর 2026" (Western digits, Bengali month).
 * Pass { bengaliDigits: true } for "২১ ডিসেম্বর ২০২৬".
 * Invalid/empty input returns '—' (or the raw string), mirroring fmtDate.
 */
export function formatDateBn(
  d: string | number | Date | null | undefined,
  opts: { bengaliDigits?: boolean; weekday?: boolean } = {},
): string {
  if (!d) return '—';
  const dt = d instanceof Date ? d : new Date(d);
  if (isNaN(dt.getTime())) return String(d);
  const base = `${dt.getDate()} ${BN_MONTHS[dt.getMonth()]} ${dt.getFullYear()}`;
  const out = opts.weekday ? `${BN_WEEKDAYS[dt.getDay()]}, ${base}` : base;
  return opts.bengaliDigits ? toBengaliDigits(out) : out;
}

/** Language-aware date: BN month names for 'bn', existing en-GB style for 'en'. */
export function formatDateLang(lang: Lang, d: string | number | Date | null | undefined): string {
  if (lang === 'bn') return formatDateBn(d);
  if (!d) return '—';
  const dt = d instanceof Date ? d : new Date(d);
  if (isNaN(dt.getTime())) return String(d);
  return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

/** Language-aware date+time (Western digits; Bengali month names for 'bn'). */
export function formatDateTimeLang(lang: Lang, d: string | number | Date | null | undefined): string {
  if (!d) return '—';
  const dt = d instanceof Date ? d : new Date(d);
  if (isNaN(dt.getTime())) return String(d);
  const time = dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `${formatDateLang(lang, dt)}, ${time}`;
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
    'bank transfer': 'payments.method.bankTransfer',
    bkash: 'payments.method.bkash',
    nagad: 'payments.method.nagad',
    rocket: 'payments.method.rocket',
    'other mobile banking': 'payments.method.mobileBanking',
    'mobile banking': 'payments.method.mobileBanking',
    card: 'payments.method.card',
    other: 'payments.method.other',
    cod: 'payments.method.cod',
    'cash on delivery': 'payments.method.cod',
  };
  const key = map[raw.toLowerCase()];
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
