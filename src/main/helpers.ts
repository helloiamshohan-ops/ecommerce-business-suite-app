import { randomUUID, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

export class ApiError extends Error {
  code?: string; matches?: unknown[];
  constructor(message: string, code?: string, matches?: unknown[]) {
    super(message); this.code = code; this.matches = matches;
  }
}
export const id = (): string => randomUUID();
export const nowIso = (): string => new Date().toISOString();
export const today = (): string => new Date().toISOString().slice(0, 10);

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64);
  return `scrypt:${salt.toString('hex')}:${hash.toString('hex')}`;
}
export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const expected = Buffer.from(parts[2], 'hex');
  const actual = scryptSync(password, Buffer.from(parts[1], 'hex'), expected.length);
  return timingSafeEqual(actual, expected);
}
export const newToken = (): string => randomBytes(32).toString('hex');

export const camelToSnake = (s: string): string =>
  s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2').toLowerCase();
export const snakeToCamel = (s: string): string =>
  s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

type Row = Record<string, unknown>;
/** Public row: keep snake_case keys, add camelCase aliases, parse JSON columns. */
export function pub(row: Row | undefined | null): Row | null {
  if (!row) return null;
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    let value = v;
    if (typeof v === 'string' && (k === 'permissions' || k === 'custom_fields' || k === 'tags' || k === 'attributes' || k === 'details')) {
      try { value = JSON.parse(v); } catch { /* keep raw */ }
    }
    out[k] = value;
    const camel = snakeToCamel(k);
    if (camel !== k) out[camel] = value;
  }
  return out;
}
export const pubAll = (rows: Row[]): Row[] => rows.map((r) => pub(r) as Row);

export function reqString(v: unknown, field: string): string {
  if (typeof v !== 'string' || v.trim() === '') throw new ApiError(`${field} is required`);
  return v.trim();
}
export function optString(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}
export function intField(v: unknown, field: string, def = 0, min?: number): number {
  if (v === undefined || v === null || v === '') return def;
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || !Number.isInteger(n)) {
    throw new ApiError(`${field} must be an integer`);
  }
  if (min !== undefined && n < min) throw new ApiError(`${field} must be at least ${min}`);
  return n;
}
export function escapeHtml(s: unknown): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// --- CSV (RFC4180-ish) ---
export function toCsv(columns: string[], rows: Record<string, unknown>[]): string {
  const esc = (v: unknown): string => {
    let s = v === null || v === undefined ? '' : String(v);
    // CSV formula injection (SECURITY_REVIEW M7): a *string* cell starting
    // with = + - @ (optionally after whitespace) or a tab/CR is executed as
    // a formula by Excel/Sheets. Neutralise with a leading apostrophe.
    // Genuine numbers (e.g. -500) are left untouched.
    if (typeof v === 'string' && (/^[\t\r]/.test(s) || /^\s*[=+\-@]/.test(s))) {
      s = "'" + s;
    }
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return [columns.map((c) => esc(c)).join(','), ...rows.map((r) => columns.map((c) => esc(r[c])).join(','))].join('\r\n') + '\r\n';
}
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', inQuotes = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') { if (src[i + 1] === '"') { field += '"'; i++; } else inQuotes = false; }
      else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((c) => c !== '')) rows.push(row);
  if (rows.length === 0) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => { obj[h] = (r[i] ?? '').trim(); });
    return obj;
  });
}
