import type { Row } from './types';
import {
  normalizeDigits, formatDateLang, formatDateTimeLang, formatTimeLang,
  formatNumberLang, formatPercentLang, localizeDigits, getCurrentLang,
  getFormatSettings, setFormatSettings, subscribeFormatSettings,
  type FormatSettings, type Lang,
} from './i18n/translate';
import { call, getToken } from './api';

export {
  normalizeDigits, localizeDigits, getCurrentLang,
  getFormatSettings, setFormatSettings, subscribeFormatSettings,
};
export type { FormatSettings, Lang };

/** First defined value among candidate keys (tolerates camelCase / snake_case rows). */
export function v(row: Row | null | undefined, ...keys: string[]): any {
  if (!row) return undefined;
  for (const k of keys) if (row[k] !== undefined && row[k] !== null) return row[k];
  return undefined;
}
export const idOf = (r: Row) => v(r, 'id');
export const nameOf = (r: Row | null | undefined, fallback = '—') =>
  String(v(r, 'name', 'fullName', 'full_name', 'title', 'username') ?? fallback);

/** paisa (integer) -> taka number */
export const toTaka = (paisa: any): number => (Number(paisa) || 0) / 100;
/** taka input (string|number) -> integer paisa. Bengali digits (০-৯) accepted. */
export const toPaisa = (taka: any): number =>
  Math.round((parseFloat(normalizeDigits(String(taka ?? '0')).replace(/,/g, '')) || 0) * 100);

/** Integer quantity from user input; Bengali digits accepted, NaN -> 0. */
export const parseQty = (v: any): number => parseInt(normalizeDigits(String(v ?? '')), 10) || 0;
/** Decimal number from user input; Bengali digits accepted, NaN -> 0. */
export const parseNum = (v: any): number => parseFloat(normalizeDigits(String(v ?? '')).replace(/,/g, '')) || 0;
/** Phone input -> Western digits for storage/search (display unchanged until saved). */
export const normalizePhone = (v: any): string => normalizeDigits(String(v ?? ''));

// --- Regional format settings refresh (DA-011) ---------------------------
// App/Admin do not (yet) push settings into the formatters, so utils
// lazily pulls settings.get itself: the first formatter call after login
// (and at most once per 10s thereafter, 5min backoff on failure, e.g. a
// role without settings.view) refreshes the store in i18n/translate.
// LanguageProvider subscribes, so a changed setting re-renders the UI;
// setFormatSettings() is also exported for App/Admin to call directly
// after settings.update (one line) — that remains the cleaner wiring.
let formatRefreshAt = 0;
let formatRefreshInFlight = false;
export function refreshFormatSettings(force = false): void {
  if (typeof window === 'undefined' || formatRefreshInFlight) return;
  const now = Date.now();
  if (!force && now < formatRefreshAt) return;
  let token: string | null = null;
  try { token = getToken(); } catch { return; }
  if (!token) return; // not signed in yet; a later formatter call retries
  formatRefreshInFlight = true;
  formatRefreshAt = now + 10_000;
  call('settings.get', {})
    .then((cfg: any) => { if (cfg && typeof cfg === 'object') setFormatSettings(cfg); })
    .catch(() => { formatRefreshAt = Date.now() + 5 * 60_000; })
    .finally(() => { formatRefreshInFlight = false; });
}

// --- Money (DA-009 / DA-010) ---------------------------------------------
// ONE convention, screen and print alike: sign BEFORE the symbol
// (-৳1,234), South-Asian grouping, and a fixed decimal policy:
//   * whole taka never shows decimals (৳4,400, not ৳4,400.00);
//   * exact paisa shows 2dp (৳1,234.56) when decimalPrecision is 2
//     (the default), and rounds to whole taka when it is 0;
//   * computed non-integer paisa (chart-axis fractions, unrounded
//     averages) always rounds to whole taka, so an axis/average never
//     sits at ৳15,278.36 beside whole-taka figures — use
//     fmtMoneyWhole() for averages/axis/KPI summaries explicitly;
//   * missing data (null/undefined/''/NaN) renders '—', never a fake
//     ৳0 masking an absent aggregate (DA-010). A real zero is ৳0.
export interface FmtMoneyOpts {
  /** Force whole-taka display (axis, averages, summaries). */
  whole?: boolean;
  /** Override the decimal-places setting for this call. */
  decimals?: 0 | 2;
  /** Digit language; defaults to the current UI language (Track G:
   *  BN = Bengali digits ০-৯, EN = Western). Call sites normally omit
   *  this — LanguageProvider keeps the current-language store in sync. */
  lang?: Lang;
}

function moneyValue(paisa: any): number | null {
  if (paisa === null || paisa === undefined || paisa === '' || typeof paisa === 'boolean') {
    return null;
  }
  const n = Number(paisa);
  return Number.isFinite(n) ? n : null;
}

const groupTaka = (taka: number, decimals: 0 | 2): string =>
  taka.toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

export function fmtMoney(paisa: any, opts: FmtMoneyOpts = {}): string {
  refreshFormatSettings();
  const n = moneyValue(paisa);
  if (n === null) return '—';
  const lang = opts.lang ?? getCurrentLang();
  const precision = opts.decimals ?? getFormatSettings().decimalPrecision;
  const whole = opts.whole === true || precision === 0 || !Number.isInteger(n);
  if (whole) {
    const taka = Math.round(Math.abs(n) / 100);
    return localizeDigits(lang, `${n < 0 && taka !== 0 ? '-' : ''}৳${groupTaka(taka, 0)}`);
  }
  const abs = Math.abs(n);
  const taka = Math.floor(abs / 100);
  const rem = abs % 100;
  const sign = n < 0 ? '-' : '';
  return localizeDigits(lang, rem === 0
    ? `${sign}৳${groupTaka(taka, 0)}`
    : `${sign}৳${groupTaka(taka, 0)}.${String(rem).padStart(2, '0')}`);
}

/** Whole-taka money for chart axes, averages and summary KPIs (DA-009).
 *  Axis labels therefore follow the digit rule with no call-site change. */
export const fmtMoneyWhole = (paisa: any, lang?: Lang): string =>
  fmtMoney(paisa, { whole: true, lang });
/** Alias for chart axis labels. */
export const fmtMoneyAxis = fmtMoneyWhole;

/** Signed money with the sign before ৳ (+৳1,234 / −৳1,234); missing
 *  data stays a bare '—' (no dangling +/−). For in/out ledgers. */
export function fmtMoneySigned(
  paisa: any, direction?: 'in' | 'out' | string, opts: FmtMoneyOpts = {},
): string {
  const n = moneyValue(paisa);
  if (n === null) return '—';
  if (direction === 'out') return `−${fmtMoney(Math.abs(n), opts)}`;
  if (direction === 'in') return `+${fmtMoney(Math.abs(n), opts)}`;
  return n < 0 ? `−${fmtMoney(Math.abs(n), opts)}` : `+${fmtMoney(n, opts)}`;
}

/** Count/quantity display; missing data is '—', not a fake 0.
 *  Bengali digits in BN mode, Western in EN (Track G). */
export const fmtNum = (n: any, lang: Lang = getCurrentLang()): string =>
  formatNumberLang(lang, n);

/** Percent display (percent-points; { ratio: true } for 0..1).
 *  Use instead of raw toFixed()+'%' so BN shows ১২.৫% (Track G). */
export const fmtPercent = (
  value: any,
  opts: { decimals?: number; ratio?: boolean; lang?: Lang } = {},
): string => formatPercentLang(opts.lang ?? getCurrentLang(), value, opts);

// --- Dates (DA-011 / DA-012 / Track G) -----------------------------------
// Screen dates follow the Regional date/time-format settings AND the
// UI language via i18n/translate: BN = Bengali month names + Bengali
// digits, EN = English + Western digits. The lang argument is optional
// (defaults to the current UI language) so existing call sites need
// no change; components may still pass lang explicitly.
export function fmtDate(d: any, lang: Lang = getCurrentLang()): string {
  refreshFormatSettings();
  return formatDateLang(lang, d);
}
export function fmtTime(d: any, lang: Lang = getCurrentLang()): string {
  refreshFormatSettings();
  return formatTimeLang(lang, d);
}
export function fmtDateTime(d: any, lang: Lang = getCurrentLang()): string {
  refreshFormatSettings();
  return formatDateTimeLang(lang, d);
}
export const todayISO = () => { const d=new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }; // local date (Dhaka mornings)
export function daysAgoISO(days: number): string {
  const d = new Date(); d.setDate(d.getDate() - days); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
export const titleCase = (s: any) =>
  String(s ?? '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

export function downloadText(filename: string, text: string, mime = 'text/csv;charset=utf-8') {
  // Conditional BOM: core CSV exports already carry one — never double it.
  const body = text.startsWith('\ufeff') ? text : '\ufeff' + text;
  const blob = new Blob([body], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function rowsToCsv(columns: string[], rows: Row[]): string {
  // Mirrors core toCsv (src/main/helpers.ts): CSV formula-injection escaping
  // for string cells starting with = + - @ (after optional whitespace) or
  // tab/CR; genuine numbers untouched. BOM is added by downloadText.
  const esc = (x: any): string => {
    let s = x === null || x === undefined ? '' : String(x);
    if (typeof x === 'string' && (/^[\t\r]/.test(s) || /^\s*[=+\-@]/.test(s))) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return [columns.map(esc).join(','), ...rows.map((r) => columns.map((c) => esc(r[c])).join(','))].join('\r\n') + '\r\n';
}

/** Normalise list responses: array | {rows} | {items} | {data} */
export function asRows(data: any): Row[] {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.rows)) return data.rows;
  if (Array.isArray(data?.items)) return data.items;
  if (Array.isArray(data?.data)) return data.data;
  return [];
}

/** Permission check tolerant of several permission shapes. */
export function canDo(permissions: any, role: any, module: string, action = 'view'): boolean {
  const roleName = typeof role === 'string' ? role : role?.name;
  if (roleName && /owner/i.test(roleName)) return true;
  if (!permissions) return true; // server still enforces; don't lock UI out on unknown shape
  if (Array.isArray(permissions)) {
    return permissions.includes('*') || permissions.includes(`${module}.${action}`) ||
      permissions.includes(`${module}.*`) || permissions.includes(module);
  }
  if (typeof permissions === 'object') {
    const m = permissions[module];
    if (m === true || m === '*') return true;
    if (Array.isArray(m)) return m.includes(action) || m.includes('*');
    if (m && typeof m === 'object') return !!(m[action] ?? m['*']);
    if (permissions['*']) return true;
    return false;
  }
  return true;
}
