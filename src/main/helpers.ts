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

/** Minimum length for NEW/changed passwords (SECURITY_REVIEW M4). Existing
 *  passwords keep working at login; the policy only bites when a password
 *  is set (setup, user create, admin reset, change password). */
export const MIN_PASSWORD_LENGTH = 10;
export function assertPasswordPolicy(password: string, label = 'Password'): void {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new ApiError(`${label} must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
}

// scrypt parameters for new hashes. N=32768 doubles the old default work
// factor; parameters are stored in the hash string so they can be raised
// again later without invalidating existing hashes:
//   scrypt:<N>:<r>:<p>:<saltHex>:<hashHex>
// Legacy hashes (scrypt:<saltHex>:<hashHex>, Node defaults N=16384,r=8,p=1)
// still verify, so existing logins are unaffected.
const SCRYPT_N = 32768, SCRYPT_R = 8, SCRYPT_P = 1, SCRYPT_KEYLEN = 64;
function scrypt(password: string, salt: Buffer, n: number, r: number, p: number): Buffer {
  // maxmem must cover ~128*N*r bytes (32 MiB at N=32768) plus overhead.
  return scryptSync(password, salt, SCRYPT_KEYLEN,
    { N: n, r, p, maxmem: 128 * n * r + 16 * 1024 * 1024 });
}
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scrypt(password, salt, SCRYPT_N, SCRYPT_R, SCRYPT_P);
  return `scrypt:${SCRYPT_N}:${SCRYPT_R}:${SCRYPT_P}:${salt.toString('hex')}:${hash.toString('hex')}`;
}
export function verifyPassword(password: string, stored: string): boolean {
  const parts = String(stored ?? '').split(':');
  if (parts[0] !== 'scrypt') return false;
  let n = 16384, r = 8, p = 1, saltHex: string, hashHex: string;
  if (parts.length === 3) { // legacy format, implicit default parameters
    [, saltHex, hashHex] = parts;
  } else if (parts.length === 6) {
    n = Number(parts[1]); r = Number(parts[2]); p = Number(parts[3]);
    saltHex = parts[4]; hashHex = parts[5];
    // Bound stored parameters: a tampered DB must not be able to make
    // verification allocate unbounded memory/time or use a trivial N.
    if (!Number.isInteger(n) || n < 1024 || n > 262144 || (n & (n - 1)) !== 0) return false;
    if (!Number.isInteger(r) || r < 1 || r > 32) return false;
    if (!Number.isInteger(p) || p < 1 || p > 16) return false;
  } else return false;
  if (!/^[0-9a-f]+$/i.test(saltHex) || saltHex.length < 32 || saltHex.length > 128) return false;
  // Require the full 64-byte hash: deriving at a truncated stored length
  // would let a shortened hash in a tampered DB verify (M4).
  if (!/^[0-9a-f]{128}$/i.test(hashHex)) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scrypt(password, Buffer.from(saltHex, 'hex'), n, r, p);
  return timingSafeEqual(actual, expected);
}
/** Precomputed hash of a random password, for timing-equalised verification
 *  when the username does not exist (M4 username-enumeration oracle). */
let dummyHash: string | null = null;
export function verifyPasswordDummy(password: string): void {
  if (!dummyHash) dummyHash = hashPassword(randomBytes(24).toString('hex'));
  verifyPassword(password, dummyHash);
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
// Exports start with a UTF-8 BOM (\uFEFF) so Excel on Windows detects UTF-8
// and Bengali names/addresses render instead of mojibake. parseCsv strips
// the BOM on import, so our own exports round-trip. NOTE for the renderer:
// downloadText() in src/renderer/utils.ts also prepends a BOM — it must
// become conditional (skip when text already starts with \uFEFF) or files
// saved from orders/reports export will carry a double BOM.
export function toCsv(columns: string[], rows: Record<string, unknown>[],
  headers?: string[]): string {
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
  const head = (headers ?? columns).map((c) => esc(c)).join(',');
  return '\uFEFF' + [head, ...rows.map((r) => columns.map((c) => esc(r[c])).join(','))].join('\r\n') + '\r\n';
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
