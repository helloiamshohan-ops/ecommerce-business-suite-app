// Integer-paisa money helpers. Never use floats for stored money.
import type { Paisa } from './types';

/** Convert taka (may be fractional from UI input) to integer paisa, rounding half up. */
export function takaToPaisa(taka: number): Paisa {
  if (!Number.isFinite(taka)) throw new Error('Invalid amount');
  return Math.round(taka * 100);
}
export function paisaToTaka(paisa: Paisa): number { return paisa / 100; }

/** Parse a user-entered amount string like "1,250.50" or "৳1250" into paisa. */
export function parseAmountToPaisa(input: string): Paisa {
  const cleaned = String(input).replace(/[৳,\s]/g, '');
  if (!/^-?\d*(\.\d{0,2})?$/.test(cleaned) || cleaned === '' || cleaned === '-') {
    throw new Error(`Invalid amount: ${input}`);
  }
  const neg = cleaned.startsWith('-');
  const [whole, frac = ''] = cleaned.replace('-', '').split('.');
  const paisa = Number(whole || '0') * 100 + Number((frac + '00').slice(0, 2));
  return neg ? -paisa : paisa;
}

/** Format paisa as BDT, e.g. 123456 -> "৳1,234.56" (Indian/BD digit grouping). */
export function formatBDT(paisa: Paisa, opts: { decimals?: boolean; symbol?: boolean } = {}): string {
  const decimals = opts.decimals ?? true;
  const symbol = opts.symbol ?? true;
  const sign = paisa < 0 ? '-' : '';
  const abs = Math.abs(Math.round(paisa));
  const taka = Math.floor(abs / 100);
  const rem = abs % 100;
  // South-Asian grouping: last 3 digits, then pairs.
  const s = String(taka);
  let grouped = s;
  if (s.length > 3) {
    const tail = s.slice(-3);
    let head = s.slice(0, -3);
    const parts: string[] = [];
    while (head.length > 2) { parts.unshift(head.slice(-2)); head = head.slice(0, -2); }
    if (head) parts.unshift(head);
    grouped = [...parts, tail].join(',');
  }
  return `${sign}${symbol ? '৳' : ''}${grouped}${decimals ? '.' + String(rem).padStart(2, '0') : ''}`;
}

export function assertPaisa(value: unknown, field: string, opts: { min?: number } = {}): Paisa {
  const n = typeof value === 'string' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n) || !Number.isInteger(n)) {
    throw new Error(`${field} must be an integer amount in paisa`);
  }
  if (opts.min !== undefined && n < opts.min) throw new Error(`${field} must be at least ${opts.min} paisa`);
  return n;
}
