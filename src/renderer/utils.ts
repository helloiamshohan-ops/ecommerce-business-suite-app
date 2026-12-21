import type { Row } from './types';
import { normalizeDigits } from './i18n/translate';

export { normalizeDigits };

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

export function fmtMoney(paisa: any): string {
  const t = toTaka(paisa);
  return '৳' + t.toLocaleString('en-IN', { minimumFractionDigits: t % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 });
}
export const fmtNum = (n: any) => (Number(n) || 0).toLocaleString('en-IN');

export function fmtDate(d: any): string {
  if (!d) return '—';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return String(d);
  return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
export function fmtDateTime(d: any): string {
  if (!d) return '—';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return String(d);
  return dt.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
export const todayISO = () => new Date().toISOString().slice(0, 10);
export function daysAgoISO(days: number): string {
  const d = new Date(); d.setDate(d.getDate() - days); return d.toISOString().slice(0, 10);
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
