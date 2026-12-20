import type { Row } from './types';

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
/** taka input (string|number) -> integer paisa */
export const toPaisa = (taka: any): number => Math.round((parseFloat(String(taka ?? '0').replace(/,/g, '')) || 0) * 100);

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
  const blob = new Blob(['\ufeff' + text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function rowsToCsv(columns: string[], rows: Row[]): string {
  const esc = (x: any) => `"${String(x ?? '').replace(/"/g, '""')}"`;
  return [columns.map(esc).join(','), ...rows.map((r) => columns.map((c) => esc(r[c])).join(','))].join('\n');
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
