// Application service layer: every CONTRACT.md method, Electron-free.
// The Electron main entry (index.ts) and the LAN host both call dispatch().
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  openDatabase, tx, SCHEMA_VERSION, internalTrackingIdForOrderCode, type Db,
} from './db';
import {
  ApiError, id, nowIso, today, hashPassword, verifyPassword, verifyPasswordDummy,
  assertPasswordPolicy, newToken,
  camelToSnake, pub, pubAll, reqString, optString, intField, toCsv, parseCsv,
} from './helpers';
import {
  runAdvancedReport, ADVANCED_REPORT_NAMES, ORDER_DUE_SQL,
} from './reports';
import { SEED_ROLES, hasPermission, MODULES, ACTIONS } from '../shared/permissions';
import { ORDER_STATUSES, type LicensePayload, type OrderStatus } from '../shared/types';
import { renderPrintHtml, renderBarcodeLabelsHtml, type PrintKind } from './print';
// Track D (branding): business-logo upload/remove/read; logic in branding.ts.
import { readLogoDataUrl, uploadLogo, removeLogo, type BrandingDeps } from './branding';
import { LanHost } from './lan';
// Track A (demo mode): read-only allowlist, demo DB preparation + seeding.
import {
  DEMO_VIEWER_USERNAME, demoReadOnlyError, isDemoReadMethod,
  prepareDemoDatabaseFile, seedDemoData,
} from './demo';

export interface DeviceIdentity { fingerprint: string; components?: Record<string, string> }
export interface ServiceOptions {
  dbPath: string;
  dataDir: string;
  version?: string;
  verifyLicense: (key: string, device: DeviceIdentity) =>
    { valid: boolean; reason?: string; payload?: LicensePayload };
  getFingerprint: () => Promise<DeviceIdentity & { components: Record<string, string> }>;
  /** Encode device identity as the shareable ZDEV1 token (from fingerprint.ts). */
  encodeDeviceId?: (device: DeviceIdentity & { components: Record<string, string> }) => string;
  formatDeviceId?: (fingerprint: string) => string;
  isUsingDevelopmentPublicKey?: () => boolean;
  /** Demo build: read-only sample data, no license/login. The caller must
   *  pass a dedicated demo database path (zorvian-demo.db); the normal
   *  database is never opened in demo mode. Set only from the packaged
   *  `zorvianDemo` flag (or ZORVIAN_DEMO=1 unpackaged) in index.ts. */
  demo?: boolean;
}

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Params = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/**
 * Canonical payment methods (owner contract, v0.2.1): the ONLY values the
 * core stores in payments/expenses/income/settlements.method and (plus the
 * order-only 'cod'/'exchange') orders.payment_method. Renderer/i18n tracks
 * must send these codes and label them via PAYMENT_METHOD_LABELS (BN labels
 * live in the renderer dictionaries). Legacy stored values from older
 * builds ('bank_transfer', 'mobile_banking', 'other', display strings such
 * as 'Bank Transfer'/'bKash') are normalised on input by
 * normalizePaymentMethod, so existing databases keep working — there is no
 * CHECK constraint on any method column, so no migration is required.
 * Internal non-cash codes ('exchange_credit' payments, expense methods
 * 'courier_deduction'/'settlement'/'adjustment') are system-generated only
 * and are rejected from user input.
 */
export const PAYMENT_METHODS = [
  'cash', 'bank', 'card', 'bkash', 'nagad', 'rocket', 'upay', 'other_mfs',
] as const;
export type PaymentMethodCode = (typeof PAYMENT_METHODS)[number];
export const PAYMENT_METHOD_LABELS: Record<PaymentMethodCode, string> = {
  cash: 'Cash', bank: 'Bank', bkash: 'bKash', nagad: 'Nagad',
  rocket: 'Rocket', upay: 'Upay', card: 'Card', other_mfs: 'Other MFS',
};
/** Account `type` each method settles into when no named account matches.
 *  Custom account names/types are kept: a user-renamed account still
 *  receives its method's money via this type fallback. */
export const PAYMENT_METHOD_ACCOUNT_TYPE: Record<PaymentMethodCode, string> = {
  cash: 'cash', bank: 'bank', card: 'bank', bkash: 'mobile_banking',
  nagad: 'mobile_banking', rocket: 'mobile_banking', upay: 'mobile_banking',
  other_mfs: 'mobile_banking',
};
const PAYMENT_METHOD_ALIASES: Record<string, PaymentMethodCode> = {
  cash: 'cash', bank: 'bank', bank_transfer: 'bank', banktransfer: 'bank',
  bkash: 'bkash', nagad: 'nagad', rocket: 'rocket', upay: 'upay',
  card: 'card', other_mfs: 'other_mfs', othermfs: 'other_mfs',
  mobile_banking: 'other_mfs', mobilebanking: 'other_mfs',
  other_mobile_banking: 'other_mfs', other: 'other_mfs',
};
/** Normalise any accepted spelling to the canonical code; throws ApiError
 *  for anything else (fail closed — an unknown method must never silently
 *  land in the cash account). `allowCod` is for orders.payment_method,
 *  where 'cod' (collect on delivery) and the internal 'exchange' are
 *  legitimate non-payment states. */
export function normalizePaymentMethod(
  value: unknown, opts: { allowCod?: boolean } = {},
): PaymentMethodCode | 'cod' | 'exchange' {
  const key = String(value ?? '').trim().toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (opts.allowCod && (key === 'cod' || key === 'cash_on_delivery')) return 'cod';
  if (opts.allowCod && key === 'exchange') return 'exchange';
  const code = PAYMENT_METHOD_ALIASES[key];
  if (!code) {
    throw new ApiError(
      `Invalid payment method: ${String(value ?? '')}. ` +
      `Use one of: ${PAYMENT_METHODS.join(', ')}${opts.allowCod ? ', cod' : ''}.`);
  }
  return code;
}

/** Display label for any stored method value (canonical, legacy or
 *  internal system code) — used by CSV exports so files never leak raw
 *  enum codes (DA-004/DA-007). */
export function paymentMethodDisplayLabel(value: unknown): string {
  const raw = String(value ?? '').trim();
  try {
    return PAYMENT_METHOD_LABELS[normalizePaymentMethod(raw) as PaymentMethodCode];
  } catch { /* internal/legacy code below */ }
  const internal: Record<string, string> = {
    cod: 'Cash on Delivery', exchange: 'Exchange', exchange_credit: 'Exchange Credit',
    courier_deduction: 'Courier Deduction', settlement: 'Settlement',
    adjustment: 'Adjustment',
  };
  return internal[raw.toLowerCase()] ??
    raw.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

type CsvColumn = { key: string; label: string; money?: boolean; method?: boolean };
/** DA-007: core CSV exports use human headers and taka amounts (never
 *  `*_paisa` columns or raw method codes). Money cells are plain taka
 *  numbers (e.g. 1250.5) so spreadsheets can sum them. */
function humanCsv(columns: CsvColumn[], rows: Row[]): string {
  const mapped = rows.map((r) => {
    const out: Row = {};
    for (const c of columns) {
      const v = r[c.key];
      out[c.key] = c.money
        ? (v === null || v === undefined ? '' : Number(v) / 100)
        : c.method ? paymentMethodDisplayLabel(v)
        : v;
    }
    return out;
  });
  return toCsv(columns.map((c) => c.key), mapped,
    columns.map((c) => c.label));
}

/** Deterministic JSON (sorted keys) for request hashing. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj).sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
function stripTransportKeys(params: Params): Params {
  const { _token, _idem, ...rest } = params;
  void _token; void _idem;
  return rest;
}
/** True if a response carries a session token anywhere (never cache those). */
function containsToken(value: unknown, depth = 0): boolean {
  if (depth > 6 || !value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((v) => containsToken(v, depth + 1));
  return Object.entries(value as Record<string, unknown>).some(([k, v]) =>
    (k === 'token' && typeof v === 'string' && v.length >= 32) || containsToken(v, depth + 1));
}

const PUBLIC_METHODS = new Set(['system.status', 'system.activate', 'system.setupBusiness', 'auth.login']);

/** Session policy (SECURITY_REVIEW M9): 24 h absolute lifetime, 12 h idle
 *  timeout. Only the SHA-256 hash of the bearer token is stored. */
export const SESSION_ABSOLUTE_MS = 24 * 3600_000;
export const SESSION_IDLE_MS = 12 * 3600_000;
export const hashSessionToken = (token: string): string =>
  createHash('sha256').update(token).digest('hex');

/** How a call reached the service. `viaLan` calls come from the embedded
 *  HTTP host (another PC); local calls come from this PC's renderer via IPC. */
export interface DispatchContext { viaLan?: boolean; remoteAddress?: string }

// Exhaustive method -> required [module, action] map (SECURITY_REVIEW H2).
// Fail closed: a method absent from this table is rejected as unknown before
// routing, so a future method can never fall through to a permissive default
// (previously purchases.pay fell through to purchases.view). `null` means
// "authenticated self-service / public" (auth.me, logout, changePassword,
// system.* pre-login methods); authentication is still enforced for the
// non-public ones.
const ENTITY_MODULE: Record<string, string> = {
  products: 'products', customers: 'customers', suppliers: 'suppliers', couriers: 'couriers',
  categories: 'products', expenseCategories: 'expenses', incomeCategories: 'income',
  accounts: 'accounting', employees: 'users', notes: 'dashboard',
};
const METHOD_PERMISSIONS: Record<string, [string, string] | null> = {
  'system.status': null, 'system.activate': null, 'system.setupBusiness': null,
  'auth.login': null, 'auth.logout': null, 'auth.me': null, 'auth.changePassword': null,
  'dashboard.summary': ['dashboard', 'view'],
  'orders.list': ['orders', 'view'], 'orders.get': ['orders', 'view'],
  'orders.create': ['orders', 'create'], 'orders.update': ['orders', 'edit'],
  'orders.setStatus': ['orders', 'edit'], 'orders.duplicate': ['orders', 'create'],
  'orders.cancel': ['orders', 'edit'], 'orders.bulkStatus': ['orders', 'edit'],
  'orders.exportCsv': ['orders', 'export'],
  // Track C: read-only order timeline (demo-allowlisted explicitly).
  'orders.getTimeline': ['orders', 'view'],
  'purchases.list': ['purchases', 'view'], 'purchases.get': ['purchases', 'view'],
  'purchases.create': ['purchases', 'create'],
  // Paying a supplier moves money out: requires edit, never view (H2).
  'purchases.pay': ['purchases', 'edit'], 'purchases.payment': ['purchases', 'edit'],
  'payments.list': ['payments', 'view'], 'payments.create': ['payments', 'create'],
  'expenses.list': ['expenses', 'view'], 'expenses.create': ['expenses', 'create'],
  'expenses.update': ['expenses', 'edit'], 'expenses.delete': ['expenses', 'delete'],
  'income.list': ['income', 'view'], 'income.create': ['income', 'create'],
  'income.update': ['income', 'edit'], 'income.delete': ['income', 'delete'],
  'courierShipments.list': ['couriers', 'view'], 'courierShipments.create': ['couriers', 'create'],
  'courierShipments.update': ['couriers', 'edit'],
  'settlements.list': ['couriers', 'view'], 'settlements.create': ['couriers', 'create'],
  'returns.list': ['returns', 'view'], 'returns.create': ['returns', 'create'],
  'inventory.adjust': ['inventory', 'edit'], 'inventory.movements': ['inventory', 'view'],
  'reports.run': ['reports', 'view'], 'reports.exportCsv': ['reports', 'export'],
  // Track C: full CSV export pack (read-only; demo-allowlisted explicitly).
  'reports.exportPack': ['reports', 'export'],
  'users.list': ['users', 'view'], 'users.create': ['users', 'create'],
  'users.update': ['users', 'edit'], 'users.delete': ['users', 'delete'],
  'roles.list': ['users', 'view'], 'roles.create': ['users', 'create'],
  'roles.update': ['users', 'edit'], 'roles.delete': ['users', 'delete'],
  'settings.get': ['settings', 'view'], 'settings.update': ['settings', 'manage'],
  // Track D: logo changes are settings mutations (same gate as settings.update).
  'settings.uploadLogo': ['settings', 'manage'], 'settings.removeLogo': ['settings', 'manage'],
  'backup.create': ['settings', 'manage'], 'backup.list': ['settings', 'view'],
  'backup.restore': ['settings', 'manage'],
  'lan.startHost': ['settings', 'manage'], 'lan.stopHost': ['settings', 'manage'],
  'lan.connect': ['settings', 'manage'], 'lan.disconnect': ['settings', 'manage'],
  'lan.status': ['settings', 'view'],
  'audit.list': ['users', 'manage'],
  'print.render': ['orders', 'print'],
  // Baseline only; importCsv additionally requires <entity>.create (H3).
  'import.csv': ['products', 'create'],
};
for (const [entity, module] of Object.entries(ENTITY_MODULE)) {
  METHOD_PERMISSIONS[`${entity}.list`] = [module, 'view'];
  METHOD_PERMISSIONS[`${entity}.get`] = [module, 'view'];
  METHOD_PERMISSIONS[`${entity}.create`] = [module, 'create'];
  METHOD_PERMISSIONS[`${entity}.update`] = [module, 'edit'];
  METHOD_PERMISSIONS[`${entity}.delete`] = [module, 'delete'];
}
function requiredPermission(method: string): [string, string] | null | undefined {
  return Object.prototype.hasOwnProperty.call(METHOD_PERMISSIONS, method)
    ? METHOD_PERMISSIONS[method] : undefined;
}

interface EntityCfg {
  table: string; columns: string[]; search: string[]; softDelete: boolean; orderBy?: string;
}
const ENTITIES: Record<string, EntityCfg> = {
  products: { table: 'products', softDelete: true, search: ['name', 'sku', 'barcode'],
    columns: ['sku', 'barcode', 'name', 'category_id', 'subcategory', 'description',
      'purchase_price_paisa', 'selling_price_paisa', 'wholesale_price_paisa', 'retail_price_paisa',
      'supplier_id', 'status', 'min_stock', 'size', 'color', 'model', 'custom_fields'] },
  customers: { table: 'customers', softDelete: true, search: ['name', 'phone', 'alt_phone', 'code'],
    columns: ['code', 'name', 'phone', 'alt_phone', 'address', 'category', 'tags', 'notes'] },
  suppliers: { table: 'suppliers', softDelete: true, search: ['name', 'phone', 'company'],
    columns: ['name', 'phone', 'alt_phone', 'address', 'company', 'email', 'notes'] },
  couriers: { table: 'couriers', softDelete: true, search: ['name', 'phone'],
    columns: ['name', 'phone', 'address', 'notes'] },
  categories: { table: 'categories', softDelete: true, search: ['name'], columns: ['name', 'parent_id'] },
  expenseCategories: { table: 'expense_categories', softDelete: true, search: ['name'], columns: ['name'] },
  incomeCategories: { table: 'income_categories', softDelete: true, search: ['name'], columns: ['name'] },
  accounts: { table: 'accounts', softDelete: true, search: ['name', 'type'],
    columns: ['name', 'type', 'opening_balance_paisa'],
    // Owner display order: Cash, Bank, Card, bKash, Nagad, Rocket, Upay, Other MFS
    orderBy: `CASE lower(name) WHEN 'cash' THEN 0 WHEN 'bank' THEN 1 WHEN 'card' THEN 2
      WHEN 'bkash' THEN 3 WHEN 'nagad' THEN 4 WHEN 'rocket' THEN 5 WHEN 'upay' THEN 6
      WHEN 'other mfs' THEN 7 ELSE 8 END, created_at` },
  employees: { table: 'employees', softDelete: true, search: ['name', 'phone', 'role_title'],
    columns: ['name', 'phone', 'role_title', 'salary_paisa', 'joined_at', 'active', 'notes'] },
  notes: { table: 'notes', softDelete: true, search: ['title', 'body'], columns: ['title', 'body'] },
};

export class ZorvianService {
  db: Db;
  private opts: ServiceOptions;
  mode: 'standalone' | 'host' | 'client' = 'standalone';
  hostUrl: string | null = null;
  private lanHost: LanHost | null = null;
  private deviceCache: (DeviceIdentity & { components: Record<string, string> }) | null = null;
  private autoBackupTimer: ReturnType<typeof setInterval> | null = null;
  private autoBackupRunning = false;
  /** True only in the demo build. Fixed at construction; no runtime toggle. */
  readonly demo: boolean;

  constructor(opts: ServiceOptions) {
    this.opts = opts;
    this.demo = opts.demo === true;
    fs.mkdirSync(opts.dataDir, { recursive: true });
    // Demo database is disposable sample data in its own file: reset it if
    // corrupt / schema-mismatched / seeded by an older seed version, then
    // seed on first run. The normal database path is never touched here.
    if (this.demo) prepareDemoDatabaseFile(opts.dbPath);
    this.db = openDatabase(opts.dbPath);
    if (this.demo) {
      try { seedDemoData(this.db); }
      catch (err) { try { this.db.close(); } catch { /* ignore */ } throw err; }
    }
  }
  close(): void {
    this.stopAutoBackup();
    try { this.db.close(); } catch { /* already closed */ }
  }

  // ---------- low-level helpers ----------
  private one(sql: string, ...args: unknown[]): Row | undefined {
    return this.db.prepare(sql).get(...(args as never[])) as Row | undefined;
  }
  private all(sql: string, ...args: unknown[]): Row[] {
    return this.db.prepare(sql).all(...(args as never[])) as Row[];
  }
  private run(sql: string, ...args: unknown[]): void {
    this.db.prepare(sql).run(...(args as never[]));
  }
  private setting(key: string): string | null {
    const r = this.one('SELECT value FROM settings WHERE key = ?', key);
    return r ? String(r.value) : null;
  }
  private setSetting(key: string, value: string): void {
    this.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, value);
  }
  /** Read a JSON-encoded setting with a fallback (settings are stored JSON). */
  private settingJson<T>(key: string, fallback: T): T {
    const raw = this.setting(key);
    if (raw === null) return fallback;
    try { return JSON.parse(raw) as T; } catch { return fallback; }
  }
  private audit(userId: string | null, action: string, entity?: string, entityId?: string, details?: unknown): void {
    try {
      this.run('INSERT INTO audit_log(id,user_id,action,entity,entity_id,details,created_at) VALUES(?,?,?,?,?,?,?)',
        id(), userId, action, entity ?? null, entityId ?? null,
        details === undefined ? null : JSON.stringify(details).slice(0, 2000), nowIso());
    } catch { /* audit must never break the operation */ }
  }
  private business(): Row | null { return this.one('SELECT * FROM businesses LIMIT 1') ?? null; }

  private async device(): Promise<DeviceIdentity & { components: Record<string, string> }> {
    if (!this.deviceCache) this.deviceCache = await this.opts.getFingerprint();
    return this.deviceCache;
  }
  private async licenseState(): Promise<{ licensed: boolean; payload: LicensePayload | null; reason?: string }> {
    const key = this.setting('license_key');
    if (!key) return { licensed: false, payload: null, reason: 'No license activated on this device' };
    const dev = await this.device();
    const res = this.opts.verifyLicense(key, dev);
    if (!res.valid || !res.payload) return { licensed: false, payload: res.payload ?? null, reason: res.reason };
    if (res.payload.expiresAt && new Date(res.payload.expiresAt).getTime() < Date.now()) {
      return { licensed: false, payload: res.payload, reason: 'License has expired' };
    }
    return { licensed: true, payload: res.payload };
  }

  // ---------- dispatch ----------
  /** License gate + authentication + RBAC. Returns the user (null for public
   *  methods). Throws ApiError on any failure. Used by dispatch() and by the
   *  LAN idempotency layer, which must authenticate BEFORE serving a cache. */
  /** The seeded read-only viewer identity demo calls act as (no token, no
   *  license). Permissions are view/print/export only; dispatch additionally
   *  hard-blocks every non-read method, so this role can never mutate. */
  private demoUser(): Row {
    const row = this.one(
      `SELECT u.*, r.name AS role_name, r.permissions, r.is_owner AS role_is_owner
       FROM users u JOIN roles r ON r.id = u.role_id
       WHERE u.username = ? AND u.deleted_at IS NULL`, DEMO_VIEWER_USERNAME);
    if (!row) {
      return { id: 'demo-viewer', username: DEMO_VIEWER_USERNAME, name: 'Demo Viewer',
        role_id: null, role_name: 'Demo Viewer', role_is_owner: 0, permissions: {}, active: 1 };
    }
    try { row.permissions = JSON.parse(String(row.permissions)); } catch { row.permissions = {}; }
    return row;
  }

  private async authorize(method: string, params: Params): Promise<Row | null> {
    if (this.demo) {
      // Read-only enforcement BEFORE any handler, license or auth check:
      // only allowlisted read methods run, as the demo viewer, with no
      // token and no activation. Everything else (including LAN host/
      // connect, backup create/restore, logo upload, login) is rejected.
      if (!isDemoReadMethod(method)) throw demoReadOnlyError(method);
      if (requiredPermission(method) === undefined) {
        throw new ApiError(`Unknown method: ${method}`, 'UNKNOWN_METHOD');
      }
      return this.demoUser();
    }
    const perm = requiredPermission(method);
    if (perm === undefined) throw new ApiError(`Unknown method: ${method}`, 'UNKNOWN_METHOD');
    const lic = await this.licenseState();
    if (!lic.licensed && !['system.status', 'system.activate', 'system.setupBusiness'].includes(method)) {
      throw new ApiError('This device is not licensed. Activate a license first.', 'UNLICENSED');
    }
    if (PUBLIC_METHODS.has(method)) return null;
    const user = this.authenticate(params._token);
    // Owner bypass is keyed on the is_owner flag, never the role name (H4):
    // a renamed/duplicated role cannot inherit it.
    if (perm && Number(user.role_is_owner) !== 1 && !hasPermission(user.permissions, perm[0], perm[1])) {
      throw new ApiError(`Permission denied: ${perm[0]}.${perm[1]}`, 'FORBIDDEN');
    }
    return user;
  }

  async dispatch(method: string, params: Params = {}, ctx: DispatchContext = {}): Promise<unknown> {
    // Demo mode never serves or joins a LAN: host start/connect are already
    // rejected as mutations, and any RPC arriving over HTTP is refused too.
    if (this.demo && ctx.viaLan) throw demoReadOnlyError(method);
    // LAN client mode: forward everything except local system/lan methods.
    if (!this.demo && !ctx.viaLan && this.mode === 'client' && this.hostUrl &&
        !method.startsWith('lan.') && method !== 'system.status' &&
        method !== 'system.activate' && method !== 'system.setupBusiness') {
      const lic = await this.licenseState();
      if (!lic.licensed) throw new ApiError('This device is not licensed. Activate a license first.', 'UNLICENSED');
      return this.forwardToHost(method, params);
    }
    const user = await this.authorize(method, params);
    const result = await this.route(method, params, user, ctx);
    // Demo reads must not write anything, not even audit rows.
    if (!this.demo && user && !/\.(list|get|getTimeline|summary|run|status|movements)$/.test(method) && method !== 'auth.me') {
      this.audit(user.id, method, method.split('.')[0], (params.id as string) ?? undefined);
    }
    return result;
  }

  private async forwardToHost(method: string, params: Params): Promise<unknown> {
    const body = { method, params: { ...params, _idem: params._idem ?? id() } };
    let res: Response;
    try {
      res = await fetch(`${this.hostUrl}/rpc`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new ApiError(`Cannot reach LAN host at ${this.hostUrl}. Check the host PC is on and on the same network.`, 'HOST_UNREACHABLE');
    }
    const json = (await res.json()) as { ok: boolean; data?: unknown; error?: string; code?: string; matches?: unknown[] };
    if (!json.ok) throw new ApiError(json.error ?? 'Host error', json.code, json.matches);
    return json.data;
  }

  /** Entry point used by the LAN host HTTP server (idempotency-aware).
   *
   *  SECURITY (C1): the cache is consulted only AFTER license/auth/RBAC,
   *  is scoped to (user, method, key), binds the key to a hash of the
   *  request payload, expires after 72 h, is size-capped, and never stores
   *  auth.* or any response containing a session token. */
  async dispatchFromLan(method: string, params: Params, remoteAddress?: string): Promise<unknown> {
    const ctx: DispatchContext = { viaLan: true, remoteAddress };
    const idem = typeof params._idem === 'string' && params._idem ? params._idem : null;
    const cacheable = !!idem && !method.startsWith('auth.') && !method.startsWith('system.') &&
      !method.startsWith('backup.') &&
      // Reads/exports are never cached (exportPack/exportCsv carry bulk data).
      !/\.(list|get|getTimeline|summary|run|status|movements|exportCsv|exportPack)$/.test(method);
    if (!cacheable) return this.dispatch(method, params, ctx);

    const user = await this.authorize(method, params); // auth first, always
    if (!user) return this.dispatch(method, params, ctx); // public method: never cache
    this.pruneIdempotencyKeys();
    const scopeKey = createHash('sha256')
      .update(`${user.id}\0${method}\0${idem}`).digest('hex');
    const requestHash = createHash('sha256')
      .update(stableStringify(stripTransportKeys(params))).digest('hex');
    const existing = this.one(
      'SELECT request_hash, response FROM idempotency_keys WHERE scope_key = ? AND expires_at > ?',
      scopeKey, nowIso());
    if (existing) {
      if (String(existing.request_hash) !== requestHash) {
        throw new ApiError('Idempotency key was already used with a different request.', 'IDEMPOTENCY_CONFLICT');
      }
      return JSON.parse(String(existing.response));
    }
    const result = await this.dispatch(method, params, ctx);
    if (!containsToken(result)) {
      const now = Date.now();
      this.run(
        `INSERT OR REPLACE INTO idempotency_keys
           (scope_key,key,user_id,method,request_hash,response,created_at,expires_at)
         VALUES(?,?,?,?,?,?,?,?)`,
        scopeKey, idem, user.id, method, requestHash, JSON.stringify(result ?? null),
        new Date(now).toISOString(), new Date(now + 72 * 3600_000).toISOString());
      this.pruneIdempotencyKeys();
    }
    return result;
  }

  private pruneIdempotencyKeys(): void {
    try {
      this.run('DELETE FROM idempotency_keys WHERE expires_at <= ?', nowIso());
      // Size cap: keep the newest 5000 entries.
      this.run(`DELETE FROM idempotency_keys WHERE scope_key IN
        (SELECT scope_key FROM idempotency_keys ORDER BY created_at DESC LIMIT -1 OFFSET 5000)`);
    } catch { /* cache maintenance must never break a request */ }
  }

  private authenticate(token: unknown): Row {
    if (typeof token !== 'string' || !token) throw new ApiError('Not signed in', 'UNAUTHORIZED');
    // M9: sessions store only the SHA-256 hash of the bearer token.
    const tokenHash = hashSessionToken(token);
    const row = this.one(
      `SELECT u.*, r.name AS role_name, r.permissions AS permissions, r.is_owner AS role_is_owner,
              s.expires_at AS session_expires, s.created_at AS session_created, s.last_seen_at AS session_last_seen
       FROM sessions s JOIN users u ON u.id = s.user_id JOIN roles r ON r.id = u.role_id
       WHERE s.token = ? AND u.active = 1 AND u.deleted_at IS NULL`, tokenHash);
    if (!row) throw new ApiError('Session is invalid. Please sign in again.', 'UNAUTHORIZED');
    const now = Date.now();
    if (new Date(String(row.session_expires)).getTime() < now) {
      this.run('DELETE FROM sessions WHERE token = ?', tokenHash);
      throw new ApiError('Session expired. Please sign in again.', 'UNAUTHORIZED');
    }
    // Idle timeout: last activity (falling back to creation) older than
    // SESSION_IDLE_MS ends the session even inside the absolute lifetime.
    const lastSeen = Date.parse(String(row.session_last_seen ?? row.session_created));
    if (Number.isFinite(lastSeen) && now - lastSeen > SESSION_IDLE_MS) {
      this.run('DELETE FROM sessions WHERE token = ?', tokenHash);
      throw new ApiError('Session expired after inactivity. Please sign in again.', 'UNAUTHORIZED');
    }
    // Refresh activity at most once a minute to avoid a write per RPC.
    if (!Number.isFinite(lastSeen) || now - lastSeen > 60_000) {
      try { this.run('UPDATE sessions SET last_seen_at = ? WHERE token = ?', nowIso(), tokenHash); }
      catch { /* activity tracking must never break a request */ }
    }
    try { row.permissions = JSON.parse(String(row.permissions)); } catch { row.permissions = {}; }
    return row;
  }

  // ---------- routing ----------
  private async route(method: string, p: Params, user: Row | null, ctx: DispatchContext = {}): Promise<unknown> {
    const [prefix, action] = method.split('.');
    if (ENTITIES[prefix] && ['list', 'get', 'create', 'update', 'delete'].includes(action)) {
      return this.genericCrud(prefix, action, p, user);
    }
    switch (method) {
      case 'system.status': return this.systemStatus(ctx, p);
      case 'system.activate': return this.activate(p);
      case 'system.setupBusiness': return this.setupBusiness(p);
      case 'auth.login': return this.login(p, ctx);
      case 'auth.logout':
        if (typeof p._token === 'string') {
          this.run('DELETE FROM sessions WHERE token = ?', hashSessionToken(p._token));
        }
        return { ok: true };
      case 'auth.me': return this.publicUser(user as Row);
      case 'auth.changePassword': return this.changePassword(p, user as Row);
      case 'dashboard.summary': return this.dashboard(p);
      case 'orders.list': return this.ordersList(p);
      case 'orders.get': return this.orderGet(reqString(p.id, 'id'));
      case 'orders.create': return this.orderCreate(p, user as Row);
      case 'orders.update': return this.orderUpdate(p, user as Row);
      case 'orders.setStatus': return this.orderSetStatus(p, user as Row);
      case 'orders.duplicate': return this.orderDuplicate(p, user as Row);
      case 'orders.cancel': return this.orderSetStatus({ ...p, status: 'cancelled' }, user as Row);
      case 'orders.bulkStatus': return this.ordersBulkStatus(p, user as Row);
      case 'orders.exportCsv': return { csv: this.ordersCsv(p) };
      case 'orders.getTimeline': return this.orderTimeline(reqString(p.id ?? p.orderId, 'id'));
      case 'purchases.list': return this.purchasesList(p);
      case 'purchases.get': return this.purchaseGet(reqString(p.id, 'id'));
      case 'purchases.create': return this.purchaseCreate(p, user as Row);
      case 'purchases.pay': case 'purchases.payment': return this.purchasePay(p, user as Row);
      case 'payments.list': return this.paymentsList(p);
      case 'payments.create': return this.paymentCreate(p, user as Row);
      case 'expenses.list': return this.ledgerList('expenses', p);
      case 'expenses.create': return this.expenseIncomeCreate('expenses', p, user as Row);
      case 'expenses.update': return this.expenseIncomeUpdate('expenses', p, user as Row);
      case 'expenses.delete': return this.expenseIncomeDelete('expenses', p, user as Row);
      case 'income.list': return this.ledgerList('income', p);
      case 'income.create': return this.expenseIncomeCreate('income', p, user as Row);
      case 'income.update': return this.expenseIncomeUpdate('income', p, user as Row);
      case 'income.delete': return this.expenseIncomeDelete('income', p, user as Row);
      case 'courierShipments.list': return this.shipmentsList(p);
      case 'courierShipments.create': return this.shipmentCreate(p, user as Row);
      case 'courierShipments.update': return this.shipmentUpdate(p, user as Row);
      case 'settlements.list': return this.settlementsList(p);
      case 'settlements.create': return this.settlementCreate(p, user as Row);
      case 'returns.list': return this.returnsList(p);
      case 'returns.create': return this.returnCreate(p, user as Row);
      case 'inventory.adjust': return this.inventoryAdjust(p, user as Row);
      case 'inventory.movements': return this.inventoryMovements(p);
      case 'reports.run': return this.reportRun(p);
      case 'reports.exportCsv': { const r = this.reportRun(p); return { csv: toCsv(r.columns, r.rows) }; }
      case 'reports.exportPack': return this.exportPack(p);
      case 'users.list': return pubAll(this.all(
        `SELECT u.id,u.username,u.name,u.role_id,u.active,u.created_at,r.name AS role_name
         FROM users u JOIN roles r ON r.id=u.role_id WHERE u.deleted_at IS NULL ORDER BY u.name`));
      case 'users.create': return this.userCreate(p, user as Row);
      case 'users.update': return this.userUpdate(p, user as Row);
      case 'users.delete': return this.userDelete(p, user as Row);
      case 'roles.list': return pubAll(this.all('SELECT * FROM roles ORDER BY is_system DESC, name'));
      case 'roles.create': return this.roleUpsert(p, true, user as Row);
      case 'roles.update': return this.roleUpsert(p, false, user as Row);
      case 'roles.delete': return this.roleDelete(p, user as Row);
      case 'settings.get': return this.settingsGet();
      case 'settings.update': return this.settingsUpdate(p);
      // Track D (branding)
      case 'settings.uploadLogo': return uploadLogo(this.brandingDeps(), p.dataUrl);
      case 'settings.removeLogo': return removeLogo(this.brandingDeps());
      case 'backup.create': return this.backupCreate(p, ctx);
      case 'backup.list': return pubAll(this.all('SELECT * FROM backups ORDER BY created_at DESC'));
      case 'backup.restore': return this.backupRestore(p);
      case 'lan.startHost': return this.lanStart(p);
      case 'lan.stopHost': return this.lanStop();
      case 'lan.connect': return this.lanConnect(p);
      case 'lan.disconnect': this.mode = this.lanHost ? 'host' : 'standalone'; this.hostUrl = null; return this.lanStatus();
      case 'lan.status': return this.lanStatus();
      case 'audit.list': return pubAll(this.all(
        `SELECT a.*, u.username FROM audit_log a LEFT JOIN users u ON u.id=a.user_id
         ORDER BY a.created_at DESC LIMIT ?`, Math.min(intField(p.limit, 'limit', 200), 1000)));
      case 'print.render': return this.printRender(p);
      case 'import.csv': return this.importCsv(p, user as Row);
      default: throw new ApiError(`Unknown method: ${method}`, 'UNKNOWN_METHOD');
    }
  }

  // ---------- system / auth ----------
  private async systemStatus(ctx: DispatchContext = {}, p: Params = {}): Promise<unknown> {
    const biz = this.business();
    const version = this.opts.version ?? '0.1.0';
    if (this.demo) {
      // Demo: no activation, no device fingerprint, no login. The renderer
      // uses demo/readOnly to skip login and disable editing controls.
      if (ctx.viaLan) {
        return { licensed: true, demo: true, readOnly: true,
          needsSetup: !biz, version, mode: 'standalone' };
      }
      return {
        licensed: true, demo: true, readOnly: true,
        license: { businessName: biz ? String(biz.name) : 'Zorvian Demo',
          type: 'demo', expiresAt: null },
        deviceId: 'DEMO', deviceDisplayId: 'DEMO',
        developmentKeyWarning: false,
        mode: 'standalone', hostUrl: null,
        business: biz ? pub(biz) : null, needsSetup: !biz,
        version,
      };
    }
    const lic = await this.licenseState();
    if (ctx.viaLan) {
      // SECURITY (M2): over the LAN, unauthenticated callers learn only that
      // this is a Zorvian host and whether it is licensed/set up. Business
      // identity, license payload and device components require a session.
      let authed = false;
      try { this.authenticate(p._token); authed = true; } catch { authed = false; }
      if (!authed) {
        return { licensed: lic.licensed, demo: false, readOnly: false,
          needsSetup: !biz, version, mode: 'host' };
      }
      return {
        licensed: lic.licensed, demo: false, readOnly: false,
        needsSetup: !biz, version, mode: 'host',
        business: biz ? pub(biz) : null,
        license: lic.payload ? {
          businessName: lic.payload.businessName, type: lic.payload.type,
          expiresAt: lic.payload.expiresAt,
        } : null,
      };
    }
    // Local IPC (this PC's own renderer): the activation screen needs the
    // full ZDEV1 device token pre-license, and the login/setup screens need
    // business + needsSetup. Device component hashes are not exposed.
    const dev = await this.device();
    return {
      licensed: lic.licensed, demo: false, readOnly: false,
      license: lic.payload, licenseReason: lic.reason,
      deviceId: this.opts.encodeDeviceId ? this.opts.encodeDeviceId(dev) : dev.fingerprint,
      deviceDisplayId: this.opts.formatDeviceId ? this.opts.formatDeviceId(dev.fingerprint) : dev.fingerprint,
      developmentKeyWarning: this.opts.isUsingDevelopmentPublicKey
        ? this.opts.isUsingDevelopmentPublicKey() : false,
      mode: this.mode, hostUrl: this.hostUrl,
      business: biz ? pub(biz) : null, needsSetup: !biz,
      version,
    };
  }

  private async activate(p: Params): Promise<unknown> {
    const key = reqString(p.licenseKey ?? p.key, 'licenseKey');
    const dev = await this.device();
    const res = this.opts.verifyLicense(key, dev);
    if (!res.valid || !res.payload) throw new ApiError(res.reason ?? 'Invalid license key', 'INVALID_LICENSE');
    const payload = res.payload;
    const bound = this.setting('bound_business_id');
    if (bound && bound !== payload.businessId) {
      throw new ApiError('This license belongs to a different business than the one bound to this installation.', 'BUSINESS_MISMATCH');
    }
    tx(this.db, () => {
      this.setSetting('license_key', key);
      this.setSetting('license_payload', JSON.stringify(payload));
      this.setSetting('bound_business_id', payload.businessId);
      const biz = this.business();
      if (biz && biz.id !== payload.businessId) {
        // First activation binds the local business record to the licensed
        // business identity so all PCs of the business share one identity.
        this.run('UPDATE businesses SET id = ? WHERE id = ?', payload.businessId, biz.id);
      }
    });
    this.audit(null, 'system.activate', 'license', payload.licenseId, { businessId: payload.businessId });
    return this.systemStatus();
  }

  private setupBusiness(p: Params): unknown {
    if (this.business()) throw new ApiError('Business is already set up on this installation.');
    const businessName = reqString(p.businessName, 'businessName');
    const adminUsername = reqString(p.adminUsername, 'adminUsername').toLowerCase();
    const adminPassword = reqString(p.adminPassword, 'adminPassword');
    assertPasswordPolicy(adminPassword, 'Admin password');
    const boundId = this.setting('bound_business_id');
    const bizId = boundId ?? id();
    tx(this.db, () => {
      this.run('INSERT INTO businesses(id,name,owner_name,phone,email,address,logo,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',
        bizId, businessName, optString(p.ownerName) ?? '', optString(p.phone), optString(p.email),
        optString(p.address), optString(p.logo), nowIso(), nowIso());
      for (const role of SEED_ROLES) {
        this.run('INSERT OR IGNORE INTO roles(id,name,permissions,is_system,is_owner,created_at) VALUES(?,?,?,?,?,?)',
          id(), role.name, JSON.stringify(role.permissions), 1, role.name === 'Owner' ? 1 : 0, nowIso());
      }
      const owner = this.one('SELECT id FROM roles WHERE is_owner = 1') as Row;
      this.run('INSERT INTO users(id,username,password_hash,name,role_id,active,created_at) VALUES(?,?,?,?,?,1,?)',
        id(), adminUsername, hashPassword(adminPassword), optString(p.ownerName) ?? 'Owner', owner.id, nowIso());
      const accounts: [string, string][] = [['Cash', 'cash'], ['Bank', 'bank'], ['Card', 'bank'],
        ['bKash', 'mobile_banking'], ['Nagad', 'mobile_banking'], ['Rocket', 'mobile_banking'],
        ['Upay', 'mobile_banking'], ['Other MFS', 'mobile_banking']];
      for (const [name, type] of accounts) {
        this.run('INSERT INTO accounts(id,name,type,opening_balance_paisa,balance_paisa,created_at) VALUES(?,?,?,?,0,?)',
          id(), name, type, 0, nowIso());
      }
      for (const name of ['Product Purchase', 'Packaging', 'Labeling', 'Courier', 'Delivery', 'Salary',
        'Rent', 'Electricity', 'Internet', 'Transportation', 'Advertising', 'Marketing', 'Damage',
        'Returns', 'Printing', 'Maintenance', 'Settlement Difference', 'Other']) {
        this.run('INSERT OR IGNORE INTO expense_categories(id,name,created_at) VALUES(?,?,?)', id(), name, nowIso());
      }
      // DA-042: income has its own category set (never expense categories).
      for (const name of ['Sales', 'Delivery Charge', 'Commission', 'Supplier Cashback',
        'Other Income', 'Settlement Difference']) {
        this.run('INSERT OR IGNORE INTO income_categories(id,name,created_at) VALUES(?,?,?)', id(), name, nowIso());
      }
      const defaults: Record<string, unknown> = {
        currency: 'BDT', currencySymbol: '৳', dateFormat: 'DD MMM YYYY', theme: 'light',
        printHeader: '', printFooter: 'Thank you for your order.', returnPolicy: '',
        lowStockThreshold: 5, backupDir: '', autoBackup: false,
        autoBackupIntervalHours: 24, autoBackupKeep: 14,
      };
      for (const [k, v] of Object.entries(defaults)) this.setSetting(k, JSON.stringify(v));
      this.setSetting('order_seq', '0'); this.setSetting('customer_seq', '0');
    });
    this.audit(null, 'system.setupBusiness', 'business', bizId);
    return { business: pub(this.business()) };
  }

  private publicUser(u: Row): Row {
    return { id: u.id, username: u.username, name: u.name, roleId: u.role_id,
      roleName: u.role_name, isOwner: Number(u.role_is_owner) === 1,
      permissions: u.permissions, active: u.active };
  }
  private login(p: Params, ctx: DispatchContext = {}): unknown {
    const username = reqString(p.username, 'username').toLowerCase();
    const password = reqString(p.password, 'password');
    // SECURITY (M3): per-username+source throttling. 5 failures locks that
    // source for 5 minutes, doubling per further failure (cap 60 min). The
    // lock is scoped by source so a LAN attacker cannot lock out the local
    // PC, and it persists across restarts (login_attempts table).
    const source = (ctx.remoteAddress ?? 'local').replace(/^::ffff:/, '');
    const attempt = this.one(
      'SELECT failures, locked_until FROM login_attempts WHERE username = ? AND source = ?',
      username, source);
    if (attempt?.locked_until && new Date(String(attempt.locked_until)).getTime() > Date.now()) {
      const mins = Math.max(1, Math.ceil(
        (new Date(String(attempt.locked_until)).getTime() - Date.now()) / 60_000));
      this.audit(null, 'auth.login.locked', 'user', undefined, { username, source });
      throw new ApiError(
        `Too many failed sign-in attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`,
        'LOGIN_LOCKED');
    }
    const row = this.one(
      `SELECT u.*, r.name AS role_name, r.permissions, r.is_owner AS role_is_owner
       FROM users u JOIN roles r ON r.id=u.role_id
       WHERE u.username = ? AND u.deleted_at IS NULL`, username);
    // M4: unknown usernames still pay the scrypt cost (dummy verify) so
    // response timing does not reveal whether the account exists.
    if (!row) verifyPasswordDummy(password);
    if (!row || !verifyPassword(password, String(row.password_hash))) {
      const failures = Number(attempt?.failures ?? 0) + 1;
      const lockMinutes = failures >= 5 ? Math.min(60, 5 * 2 ** (failures - 5)) : 0;
      const lockedUntil = lockMinutes
        ? new Date(Date.now() + lockMinutes * 60_000).toISOString() : null;
      this.run(
        `INSERT INTO login_attempts(username,source,failures,locked_until,last_failed_at)
         VALUES(?,?,?,?,?)
         ON CONFLICT(username,source) DO UPDATE SET failures=excluded.failures,
           locked_until=excluded.locked_until, last_failed_at=excluded.last_failed_at`,
        username, source, failures, lockedUntil, nowIso());
      this.audit(row?.id ?? null, 'auth.login.failed', 'user', row?.id,
        { username, source, failures, lockedUntil });
      throw new ApiError('Invalid username or password.', 'INVALID_CREDENTIALS');
    }
    if (!row.active) throw new ApiError('This user account is disabled.', 'USER_DISABLED');
    this.run('DELETE FROM login_attempts WHERE username = ? AND source = ?', username, source);
    const token = newToken();
    const expires = new Date(Date.now() + SESSION_ABSOLUTE_MS).toISOString();
    // M9: store only the token hash; the raw token exists solely in the
    // login response / client.
    this.run('INSERT INTO sessions(token,user_id,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?)',
      hashSessionToken(token), row.id, nowIso(), expires, nowIso());
    try { row.permissions = JSON.parse(String(row.permissions)); } catch { row.permissions = {}; }
    this.audit(row.id, 'auth.login', 'user', row.id);
    return { token, user: this.publicUser(row), expiresAt: expires };
  }
  private changePassword(p: Params, user: Row): unknown {
    const current = reqString(p.currentPassword, 'currentPassword');
    const next = reqString(p.newPassword, 'newPassword');
    assertPasswordPolicy(next, 'New password');
    if (!verifyPassword(current, String(user.password_hash))) throw new ApiError('Current password is incorrect.');
    this.run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(next), user.id);
    this.run('DELETE FROM sessions WHERE user_id = ? AND token != ?', user.id,
      typeof p._token === 'string' ? hashSessionToken(p._token) : '');
    return { ok: true };
  }

  // ---------- generic CRUD ----------
  private genericCrud(entity: string, action: string, p: Params, user: Row | null): unknown {
    const cfg = ENTITIES[entity];
    if (action === 'list') {
      const limit = Math.min(intField(p.limit, 'limit', 200), 1000);
      const offset = intField(p.offset, 'offset', 0);
      const where: string[] = cfg.softDelete ? ['deleted_at IS NULL'] : [];
      const args: unknown[] = [];
      if (p.search) {
        where.push('(' + cfg.search.map((c) => `${c} LIKE ?`).join(' OR ') + ')');
        for (const _c of cfg.search) args.push(`%${String(p.search)}%`);
      }
      if (p.filters && typeof p.filters === 'object') {
        for (const [k, v] of Object.entries(p.filters as Params)) {
          const col = camelToSnake(k);
          if (cfg.columns.includes(col) || col === 'id') { where.push(`${col} = ?`); args.push(v); }
        }
      }
      const sql = `SELECT * FROM ${cfg.table} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                   ORDER BY ${cfg.orderBy ?? 'rowid DESC'} LIMIT ? OFFSET ?`;
      const rows = this.all(sql, ...args, limit, offset);
      const total = this.one(`SELECT COUNT(*) AS n FROM ${cfg.table} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`, ...args);
      const out = pubAll(rows) as Row[];
      // DA-010: list rows carry real aggregates (the customers/suppliers
      // tables render Total purchases / Due from the list DTO; without
      // these every row showed ৳0). One grouped query for the page.
      if ((entity === 'customers' || entity === 'suppliers') && out.length) {
        const ids = out.map((r) => String(r.id));
        const marks = ids.map(() => '?').join(',');
        const agg = entity === 'customers'
          ? this.all(`SELECT o.customer_id AS pid, COUNT(*) AS orders,
                COALESCE(SUM(o.total_paisa),0) AS total_value,
                COALESCE(SUM(o.paid_paisa),0) AS paid,
                COALESCE(SUM(CASE WHEN o.status NOT IN ('cancelled','returned')
                  THEN ${ORDER_DUE_SQL} ELSE 0 END),0) AS due
              FROM orders o WHERE o.deleted_at IS NULL AND o.customer_id IN (${marks})
              GROUP BY o.customer_id`, ...ids)
          : this.all(`SELECT pu.supplier_id AS pid, COUNT(*) AS orders,
                COALESCE(SUM(pu.total_paisa),0) AS total_value,
                COALESCE(SUM(pu.paid_paisa),0) AS paid,
                COALESCE(SUM(pu.total_paisa-pu.paid_paisa),0) AS due
              FROM purchases pu WHERE pu.supplier_id IN (${marks})
              GROUP BY pu.supplier_id`, ...ids);
        const byId = new Map(agg.map((a) => [String(a.pid), a]));
        for (const r of out) {
          const a = byId.get(String(r.id));
          const totalValue = Number(a?.total_value ?? 0);
          const due = Number(a?.due ?? 0);
          r.totalOrders = Number(a?.orders ?? 0);
          r.totalPurchasePaisa = totalValue;
          r.totalPurchaseValuePaisa = totalValue;
          r.paidPaisa = Number(a?.paid ?? 0);
          r.duePaisa = due;
          r.outstandingDuePaisa = due;
        }
      }
      return { rows: out, total: Number(total?.n ?? rows.length) };
    }
    if (action === 'get') {
      const row = this.one(`SELECT * FROM ${cfg.table} WHERE id = ?`, reqString(p.id, 'id'));
      if (!row || (cfg.softDelete && row.deleted_at)) throw new ApiError(`${entity} record not found`);
      const out = pub(row) as Row;
      if (entity === 'products') {
        out.variants = pubAll(this.all('SELECT * FROM product_variants WHERE product_id=? AND deleted_at IS NULL', p.id));
        out.images = pubAll(this.all('SELECT * FROM product_images WHERE product_id=? ORDER BY sort_order', p.id));
        out.availableStock = Number(row.current_stock) - Number(row.reserved_stock);
      }
      if (entity === 'customers') Object.assign(out, this.customerStats(String(p.id)));
      if (entity === 'suppliers') Object.assign(out, this.supplierStats(String(p.id)));
      return out;
    }
    const data = (p.data ?? p) as Params;
    if (action === 'create') return this.entityCreate(entity, cfg, data, user);
    if (action === 'update') return this.entityUpdate(entity, cfg, reqString(p.id, 'id'), data, user);
    // delete
    const rowId = reqString(p.id, 'id');
    const row = this.one(`SELECT * FROM ${cfg.table} WHERE id = ?`, rowId);
    if (!row) throw new ApiError(`${entity} record not found`);
    if (cfg.softDelete) {
      const hasDeleted = this.all(`PRAGMA table_info(${cfg.table})`).some((c) => c.name === 'deleted_at');
      if (hasDeleted) this.run(`UPDATE ${cfg.table} SET deleted_at = ? WHERE id = ?`, nowIso(), rowId);
      else this.run(`DELETE FROM ${cfg.table} WHERE id = ?`, rowId);
    } else this.run(`DELETE FROM ${cfg.table} WHERE id = ?`, rowId);
    return { ok: true, id: rowId };
  }

  private mapData(cfg: EntityCfg, data: Params): Row {
    const out: Row = {};
    for (const [k, v] of Object.entries(data)) {
      if (['id', '_token', '_idem', 'allowDuplicate'].includes(k)) continue;
      const col = camelToSnake(k);
      if (!cfg.columns.includes(col)) continue;
      out[col] = (col === 'custom_fields' || col === 'tags') && typeof v === 'object'
        ? JSON.stringify(v) : (v === '' ? null : v);
    }
    return out;
  }

  private entityCreate(entity: string, cfg: EntityCfg, data: Params, user: Row | null): unknown {
    return tx(this.db, () => {
      const cols = this.mapData(cfg, data);
      if (entity === 'products') reqString(cols.name, 'name');
      if (['customers', 'suppliers', 'couriers', 'categories', 'expenseCategories', 'incomeCategories', 'accounts', 'employees'].includes(entity)) {
        reqString(cols.name, 'name');
      }
      if (entity === 'customers' && cols.phone && !data.allowDuplicate) {
        const dup = this.all('SELECT * FROM customers WHERE phone = ? AND deleted_at IS NULL', cols.phone);
        if (dup.length) throw new ApiError('A customer with this phone number already exists.', 'DUPLICATE_WARNING', pubAll(dup));
      }
      const newId = id();
      const tableCols = this.all(`PRAGMA table_info(${cfg.table})`).map((c) => String(c.name));
      if (tableCols.includes('created_at')) cols.created_at = nowIso();
      if (tableCols.includes('updated_at')) cols.updated_at = nowIso();
      if (entity === 'customers' && !cols.code) cols.code = this.nextCode('customer_seq', 'CUS-');
      if (entity === 'accounts') {
        cols.opening_balance_paisa = intField(cols.opening_balance_paisa, 'openingBalancePaisa', 0);
        cols.balance_paisa = cols.opening_balance_paisa;
      }
      const keys = Object.keys(cols);
      this.run(`INSERT INTO ${cfg.table}(id${keys.length ? ',' + keys.join(',') : ''})
                VALUES(?${keys.map(() => ',?').join('')})`, newId, ...keys.map((k) => cols[k]));
      if (entity === 'products') {
        const initial = intField(data.currentStock ?? data.stock ?? data.initialStock, 'currentStock', 0, 0);
        if (initial > 0) {
          const cost = intField(cols.purchase_price_paisa, 'purchasePricePaisa', 0, 0);
          this.addStock(newId, initial, cost, 'opening', newId, user?.id ?? null, 'Opening stock');
        }
        this.syncProductChildren(newId, data);
      }
      return pub(this.one(`SELECT * FROM ${cfg.table} WHERE id = ?`, newId));
    });
  }

  private entityUpdate(entity: string, cfg: EntityCfg, rowId: string, data: Params, user: Row | null): unknown {
    return tx(this.db, () => {
      const existing = this.one(`SELECT * FROM ${cfg.table} WHERE id = ?`, rowId);
      if (!existing || (cfg.softDelete && existing.deleted_at)) throw new ApiError(`${entity} record not found`);
      const cols = this.mapData(cfg, data);
      const tableCols = this.all(`PRAGMA table_info(${cfg.table})`).map((c) => String(c.name));
      if (tableCols.includes('updated_at')) cols.updated_at = nowIso();
      const keys = Object.keys(cols);
      if (keys.length) {
        this.run(`UPDATE ${cfg.table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`,
          ...keys.map((k) => cols[k]), rowId);
      }
      if (entity === 'products') {
        if (data.currentStock !== undefined) {
          const target = intField(data.currentStock, 'currentStock', 0, 0);
          const delta = target - Number(existing.current_stock);
          if (delta > 0) this.addStock(rowId, delta, intField(cols.purchase_price_paisa ?? existing.purchase_price_paisa, 'purchasePricePaisa', 0, 0), 'adjustment', rowId, user?.id ?? null, 'Stock correction');
          else if (delta < 0) this.removeStock(rowId, -delta, 'adjustment', rowId, user?.id ?? null, 'Stock correction');
        }
        if (data.variants !== undefined || data.images !== undefined) this.syncProductChildren(rowId, data);
      }
      return pub(this.one(`SELECT * FROM ${cfg.table} WHERE id = ?`, rowId));
    });
  }

  private syncProductChildren(productId: string, data: Params): void {
    if (Array.isArray(data.variants)) {
      this.run('UPDATE product_variants SET deleted_at = ? WHERE product_id = ? AND deleted_at IS NULL', nowIso(), productId);
      for (const v of data.variants as Params[]) {
        this.run('INSERT INTO product_variants(id,product_id,name,sku,barcode,attributes,price_paisa,stock) VALUES(?,?,?,?,?,?,?,?)',
          id(), productId, reqString(v.name, 'variant name'), optString(v.sku), optString(v.barcode),
          JSON.stringify(v.attributes ?? {}), intField(v.pricePaisa, 'pricePaisa', 0, 0), intField(v.stock, 'stock', 0, 0));
      }
    }
    if (Array.isArray(data.images)) {
      this.run('DELETE FROM product_images WHERE product_id = ?', productId);
      (data.images as unknown[]).forEach((img, i) => {
        const pth = typeof img === 'string' ? img : String((img as Params).path ?? (img as Params).dataUrl ?? '');
        if (pth) this.run('INSERT INTO product_images(id,product_id,path,sort_order) VALUES(?,?,?,?)', id(), productId, pth, i);
      });
    }
  }

  private nextCode(settingKey: string, prefix: string): string {
    const next = Number(this.setting(settingKey) ?? '0') + 1;
    this.setSetting(settingKey, String(next));
    return prefix + String(next).padStart(5, '0');
  }
  private customerStats(customerId: string): Row {
    const r = this.one(`SELECT COUNT(*) AS orders, COALESCE(SUM(o.total_paisa),0) AS total_value,
      COALESCE(SUM(CASE WHEN o.status NOT IN ('cancelled','returned') THEN ${ORDER_DUE_SQL} ELSE 0 END),0) AS due
      FROM orders o WHERE o.customer_id=? AND o.deleted_at IS NULL`, customerId) as Row;
    const returns = this.one('SELECT COUNT(*) AS n FROM returns r JOIN orders o ON o.id=r.order_id WHERE o.customer_id=?', customerId) as Row;
    return { totalOrders: Number(r.orders), totalPurchaseValuePaisa: Number(r.total_value),
      totalPurchasePaisa: Number(r.total_value),
      outstandingDuePaisa: Number(r.due), duePaisa: Number(r.due),
      returnCount: Number(returns.n),
      recentOrders: pubAll(this.all('SELECT * FROM orders WHERE customer_id=? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 20', customerId)) };
  }
  private supplierStats(supplierId: string): Row {
    const r = this.one(`SELECT COUNT(*) AS purchases, COALESCE(SUM(total_paisa),0) AS total,
      COALESCE(SUM(total_paisa-paid_paisa),0) AS due FROM purchases WHERE supplier_id=?`, supplierId) as Row;
    return { totalPurchases: Number(r.purchases), totalPurchasePaisa: Number(r.total),
      totalPurchaseValuePaisa: Number(r.total),
      outstandingDuePaisa: Number(r.due), duePaisa: Number(r.due) };
  }

  // ---------- inventory / FIFO ----------
  private product(productId: string): Row {
    const p = this.one('SELECT * FROM products WHERE id = ? AND deleted_at IS NULL', productId);
    if (!p) throw new ApiError(`Product not found: ${productId}`);
    return p;
  }
  private movement(productId: string, type: string, delta: number, reservedDelta: number,
    unitCost: number | null, refType: string, refId: string | null, userId: string | null, reason?: string): void {
    this.run(`INSERT INTO stock_movements(id,product_id,type,delta,reserved_delta,unit_cost_paisa,ref_type,ref_id,reason,user_id,created_at)
              VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      id(), productId, type, delta, reservedDelta, unitCost, refType, refId, reason ?? null, userId, nowIso());
  }
  /** Add physical stock + a FIFO cost layer. Caller must be in a transaction. */
  private addStock(productId: string, qty: number, unitCost: number, source: string,
    refId: string | null, userId: string | null, reason?: string): void {
    this.run('UPDATE products SET current_stock = current_stock + ?, updated_at = ? WHERE id = ?', qty, nowIso(), productId);
    this.run(`INSERT INTO stock_layers(id,product_id,qty_original,qty_remaining,unit_cost_paisa,source_type,source_id,created_at)
              VALUES(?,?,?,?,?,?,?,?)`, id(), productId, qty, qty, unitCost, source, refId, nowIso());
    this.movement(productId, source === 'return' ? 'return_in' : 'in', qty, 0, unitCost, source, refId, userId, reason);
  }
  /** Consume FIFO layers; returns total cost. Shortfall valued at purchase price. */
  private consumeFifo(productId: string, qty: number): number {
    let remaining = qty, cost = 0;
    const layers = this.all(
      'SELECT * FROM stock_layers WHERE product_id = ? AND qty_remaining > 0 ORDER BY created_at, rowid', productId);
    for (const layer of layers) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, Number(layer.qty_remaining));
      cost += take * Number(layer.unit_cost_paisa);
      this.run('UPDATE stock_layers SET qty_remaining = qty_remaining - ? WHERE id = ?', take, layer.id);
      remaining -= take;
    }
    if (remaining > 0) {
      const p = this.product(productId);
      cost += remaining * Number(p.purchase_price_paisa);
    }
    return cost;
  }
  /** Remove physical stock (adjustment/damage). Returns FIFO cost of removed units. */
  private removeStock(productId: string, qty: number, type: string, refId: string | null,
    userId: string | null, reason?: string): number {
    const p = this.product(productId);
    if (Number(p.current_stock) < qty) throw new ApiError(`Insufficient stock for ${p.name}: have ${p.current_stock}, need ${qty}`);
    const cost = this.consumeFifo(productId, qty);
    this.run('UPDATE products SET current_stock = current_stock - ?, updated_at = ? WHERE id = ?', qty, nowIso(), productId);
    this.movement(productId, type, -qty, 0, qty ? Math.round(cost / qty) : 0, type, refId, userId, reason);
    return cost;
  }
  private reserveStock(productId: string, qty: number, orderId: string, userId: string | null): void {
    const p = this.product(productId);
    const available = Number(p.current_stock) - Number(p.reserved_stock);
    if (available < qty) {
      throw new ApiError(`Insufficient available stock for ${p.name}: available ${available}, need ${qty}`, 'INSUFFICIENT_STOCK');
    }
    this.run('UPDATE products SET reserved_stock = reserved_stock + ? WHERE id = ?', qty, productId);
    this.movement(productId, 'reserve', 0, qty, null, 'order', orderId, userId);
  }
  private releaseReservation(productId: string, qty: number, orderId: string, userId: string | null): void {
    this.run('UPDATE products SET reserved_stock = MAX(reserved_stock - ?, 0) WHERE id = ?', qty, productId);
    this.movement(productId, 'release', 0, -qty, null, 'order', orderId, userId);
  }

  private inventoryAdjust(p: Params, user: Row): unknown {
    const productId = reqString(p.productId, 'productId');
    const delta = intField(p.delta, 'delta', 0);
    if (delta === 0) throw new ApiError('delta must not be zero');
    const type = String(p.type ?? (delta > 0 ? 'correction' : 'damage'));
    return tx(this.db, () => {
      const prod = this.product(productId);
      if (delta > 0) {
        const cost = intField(p.unitCostPaisa, 'unitCostPaisa', Number(prod.purchase_price_paisa), 0);
        this.addStock(productId, delta, cost, 'adjustment', null, user.id,
          optString(p.reason) ?? (type === 'correction' ? 'Stock correction' : 'Stock adjustment'));
      } else {
        const cost = this.removeStock(productId, -delta, type, null, user.id,
          optString(p.reason) ?? (type === 'damage' ? 'Damaged stock'
            : type === 'lost' ? 'Lost stock' : 'Stock adjustment'));
        if ((type === 'damage' || type === 'lost') && cost > 0) {
          // Damage/loss is a real expense at FIFO cost (no cash movement).
          const cat = this.one("SELECT id FROM expense_categories WHERE name='Damage' AND deleted_at IS NULL");
          this.run(`INSERT INTO expenses(id,category_id,amount_paisa,account_id,method,date,note,ref_type,ref_id,user_id,created_at)
                    VALUES(?,?,?,NULL,'adjustment',?,?,?,?,?,?)`,
            id(), cat?.id ?? null, cost, today(),
            `${type === 'lost' ? 'Lost' : 'Damaged'}: ${prod.name} × ${-delta}`,
            'inventory', productId, user.id, nowIso());
        }
      }
      return pub(this.product(productId));
    });
  }
  private inventoryMovements(p: Params): unknown {
    const limit = Math.min(intField(p.limit, 'limit', 200), 1000);
    const rows = p.productId
      ? this.all(`SELECT m.*, pr.name AS product_name FROM stock_movements m JOIN products pr ON pr.id=m.product_id
                  WHERE m.product_id=? ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?`, p.productId, limit)
      : this.all(`SELECT m.*, pr.name AS product_name FROM stock_movements m JOIN products pr ON pr.id=m.product_id
                  ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?`, limit);
    return { rows: pubAll(rows) };
  }

  // ---------- money / ledger ----------
  private defaultAccountId(method?: string): string | null {
    // Canonical code first (legacy spellings normalise); unknown/internal
    // codes fall back to cash rather than throwing inside money posting.
    let code: PaymentMethodCode = 'cash';
    try { code = normalizePaymentMethod(method ?? 'cash') as PaymentMethodCode; }
    catch { code = 'cash'; }
    // Prefer the account named for the method (bKash/Nagad/Rocket/Upay/
    // Card/Other MFS/Bank/Cash — seeded names; a renamed account simply
    // misses here and is found by type below, so custom naming is kept).
    const named = this.one(
      'SELECT id FROM accounts WHERE lower(name)=lower(?) AND deleted_at IS NULL ORDER BY created_at LIMIT 1',
      PAYMENT_METHOD_LABELS[code]);
    if (named) return String(named.id);
    const type = PAYMENT_METHOD_ACCOUNT_TYPE[code];
    const a = this.one('SELECT id FROM accounts WHERE type=? AND deleted_at IS NULL ORDER BY created_at LIMIT 1', type)
      ?? this.one('SELECT id FROM accounts WHERE deleted_at IS NULL ORDER BY created_at LIMIT 1');
    return a ? String(a.id) : null;
  }
  /** Post a cash movement: account balance + ledger entry. In a transaction. */
  private postLedger(direction: 'in' | 'out', amount: number, accountId: string | null,
    category: string, refType: string, refId: string | null, note: string | null,
    date: string, userId: string | null): void {
    if (amount <= 0) return;
    if (accountId) {
      this.run('UPDATE accounts SET balance_paisa = balance_paisa + ? WHERE id = ?',
        direction === 'in' ? amount : -amount, accountId);
    }
    this.run(`INSERT INTO ledger_entries(id,account_id,direction,amount_paisa,category,ref_type,ref_id,note,date,user_id,created_at)
              VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      id(), accountId, direction, amount, category, refType, refId, note, date, userId, nowIso());
  }
  private recordPayment(opts: {
    direction: 'in' | 'out'; partyType: string; partyId?: string | null; orderId?: string | null;
    purchaseId?: string | null; amount: number; method: string; accountId?: string | null;
    note?: string | null; date: string; userId: string | null; refType?: string; refId?: string | null;
    ledgerCategory: string;
    /** Non-cash credit (e.g. exchange value applied as advance): the payment
     *  row settles order due, but no money moves, so no account/ledger entry
     *  is posted — posting one would double-count cash already received. */
    nonCash?: boolean;
    /** Refunds settle returned value, they do not un-pay the order: leaving
     *  paid_paisa untouched keeps customer due = total - paid correct after
     *  a partial return/exchange instead of resurrecting a phantom due. */
    affectsOrderPaid?: boolean;
  }): string {
    const payId = id();
    // Every cash payment stores a canonical method code; the internal
    // non-cash 'exchange_credit' is the only exception. Unknown user
    // methods are rejected here, covering order advance, purchase
    // payment, payments.create, refunds and settlement allocations.
    const method = opts.nonCash && opts.method === 'exchange_credit'
      ? opts.method
      : normalizePaymentMethod(opts.method) as PaymentMethodCode;
    const accountId = opts.nonCash ? null : (opts.accountId ?? this.defaultAccountId(method));
    this.run(`INSERT INTO payments(id,direction,party_type,party_id,order_id,purchase_id,amount_paisa,method,account_id,note,date,ref_type,ref_id,user_id,created_at)
              VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      payId, opts.direction, opts.partyType, opts.partyId ?? null, opts.orderId ?? null,
      opts.purchaseId ?? null, opts.amount, method, accountId, opts.note ?? null, opts.date,
      opts.refType ?? null, opts.refId ?? null, opts.userId, nowIso());
    if (!opts.nonCash) {
      this.postLedger(opts.direction, opts.amount, accountId, opts.ledgerCategory,
        opts.refType ?? 'payment', opts.refId ?? payId, opts.note ?? null, opts.date, opts.userId);
    }
    if (opts.orderId && opts.affectsOrderPaid !== false) {
      this.run('UPDATE orders SET paid_paisa = paid_paisa + ? WHERE id = ?',
        opts.direction === 'in' ? opts.amount : -opts.amount, opts.orderId);
    }
    if (opts.purchaseId) {
      this.run('UPDATE purchases SET paid_paisa = paid_paisa + ? WHERE id = ?',
        opts.direction === 'out' ? opts.amount : -opts.amount, opts.purchaseId);
    }
    return payId;
  }

  // ---------- orders ----------
  private orderRow(orderId: string): Row {
    const o = this.one(
      `SELECT o.*, c.name AS customer_name, cu.name AS courier_name FROM orders o
       LEFT JOIN customers c ON c.id=o.customer_id LEFT JOIN couriers cu ON cu.id=o.courier_id
       WHERE o.id=? AND o.deleted_at IS NULL`, orderId);
    if (!o) throw new ApiError('Order not found');
    return o;
  }
  private orderItems(orderId: string): Row[] {
    return this.all('SELECT * FROM order_items WHERE order_id=? ORDER BY rowid', orderId);
  }
  private ordersList(p: Params): unknown {
    const limit = Math.min(intField(p.limit, 'limit', 200), 1000);
    const offset = intField(p.offset, 'offset', 0);
    const where = ['o.deleted_at IS NULL']; const args: unknown[] = [];
    const f = (p.filters ?? {}) as Params;
    const status = p.status ?? f.status;
    if (status) { where.push('o.status = ?'); args.push(status); }
    if (p.from ?? f.from) { where.push('o.date >= ?'); args.push(String(p.from ?? f.from).slice(0, 10)); }
    if (p.to ?? f.to) { where.push('o.date <= ?'); args.push(String(p.to ?? f.to).slice(0, 10)); }
    if (p.courierId ?? f.courierId) { where.push('o.courier_id = ?'); args.push(p.courierId ?? f.courierId); }
    if (p.search) {
      // Code, phone, customer, courier tracking ID and the always-present
      // internal tracking ID (Track G) — the topbar global search rides on
      // this same list query. EXISTS also matches a courier ID recorded
      // only on the shipment row.
      where.push(`(o.code LIKE ? OR o.phone LIKE ? OR o.tracking_id LIKE ?
        OR o.internal_tracking_id LIKE ? OR c.name LIKE ?
        OR EXISTS (SELECT 1 FROM shipments s WHERE s.order_id = o.id
                   AND (s.tracking_id LIKE ? OR s.internal_tracking_id LIKE ?)))`);
      for (let i = 0; i < 7; i++) args.push(`%${String(p.search)}%`);
    }
    const rows = this.all(
      `SELECT o.*, c.name AS customer_name, cu.name AS courier_name FROM orders o
       LEFT JOIN customers c ON c.id=o.customer_id LEFT JOIN couriers cu ON cu.id=o.courier_id
       WHERE ${where.join(' AND ')} ORDER BY o.created_at DESC LIMIT ? OFFSET ?`, ...args, limit, offset);
    const total = this.one(`SELECT COUNT(*) AS n FROM orders o LEFT JOIN customers c ON c.id=o.customer_id
                            WHERE ${where.join(' AND ')}`, ...args);
    return { rows: pubAll(rows), total: Number(total?.n ?? 0) };
  }
  private orderGet(orderId: string): unknown {
    const o = pub(this.orderRow(orderId)) as Row;
    o.items = pubAll(this.orderItems(orderId));
    o.history = pubAll(this.all('SELECT * FROM order_status_history WHERE order_id=? ORDER BY created_at', orderId));
    o.payments = pubAll(this.all('SELECT * FROM payments WHERE order_id=? ORDER BY created_at', orderId));
    o.shipments = pubAll(this.all(
      `SELECT s.*, COALESCE(s.internal_tracking_id, ?) AS internal_tracking_id
       FROM shipments s WHERE s.order_id=? ORDER BY s.created_at`,
      o.internal_tracking_id ?? null, orderId));
    // Amount still to collect FROM THE CUSTOMER: delivered COD held by the
    // courier is not collectable again (customer already paid at the door).
    const courierHeld = (o.shipments as Row[])
      .filter((sh) => sh.status === 'delivered')
      .reduce((sum, sh) => sum + Math.max(0, Number(sh.cod_amount_paisa) - Number(sh.settled_amount_paisa)), 0);
    o.codAmountPaisa = Math.max(0, Number(o.total_paisa) - Number(o.paid_paisa) - courierHeld);
    o.duePaisa = o.codAmountPaisa;
    return o;
  }

  private resolveCustomer(p: Params): { customerId: string | null; phone: string | null; address: string | null } {
    if (p.customerId) {
      const c = this.one('SELECT * FROM customers WHERE id=? AND deleted_at IS NULL', p.customerId);
      if (!c) throw new ApiError('Customer not found');
      return { customerId: String(c.id), phone: optString(p.phone) ?? c.phone, address: optString(p.address) ?? c.address };
    }
    if (p.customer && typeof p.customer === 'object') {
      const c = p.customer as Params;
      const phone = optString(c.phone) ?? optString(p.phone);
      if (phone) {
        const existing = this.one('SELECT * FROM customers WHERE phone=? AND deleted_at IS NULL', phone);
        if (existing) return { customerId: String(existing.id), phone, address: optString(p.address) ?? optString(c.address) ?? existing.address };
      }
      const newId = id();
      this.run(`INSERT INTO customers(id,code,name,phone,alt_phone,address,category,tags,notes,created_at,updated_at)
                VALUES(?,?,?,?,?,?,?,'[]',?,?,?)`,
        newId, this.nextCode('customer_seq', 'CUS-'), reqString(c.name, 'customer name'), phone,
        optString(c.altPhone), optString(c.address) ?? optString(p.address),
        optString(c.category) ?? 'regular', optString(c.notes), nowIso(), nowIso());
      return { customerId: newId, phone, address: optString(p.address) ?? optString(c.address) };
    }
    return { customerId: null, phone: optString(p.phone), address: optString(p.address) };
  }

  /** Track G: guarantee the order has its internal tracking ID (and that
   *  its shipments mirror it), backfilling deterministically from the
   *  order code for any legacy row that predates schema v4 / was inserted
   *  outside orderCreate. Returns the ID; never touches the courier
   *  tracking_id. Caller may be inside a transaction. */
  private ensureInternalTrackingId(order: Row): string {
    const existing = typeof order.internal_tracking_id === 'string'
      ? order.internal_tracking_id.trim() : '';
    const internalId = existing || internalTrackingIdForOrderCode(String(order.code));
    if (!existing) {
      this.run('UPDATE orders SET internal_tracking_id=? WHERE id=?', internalId, order.id);
      order.internal_tracking_id = internalId;
    }
    this.run(`UPDATE shipments SET internal_tracking_id=?
              WHERE order_id=? AND (internal_tracking_id IS NULL OR internal_tracking_id='')`,
      internalId, order.id);
    return internalId;
  }

  private orderCreate(p: Params, user: Row): unknown {
    const itemsIn = p.items as Params[] | undefined;
    if (!Array.isArray(itemsIn) || itemsIn.length === 0) throw new ApiError('Order must contain at least one item');
    const status = String(p.status ?? 'pending') as OrderStatus;
    if (!ORDER_STATUSES.includes(status)) throw new ApiError(`Invalid order status: ${status}`);
    return tx(this.db, () => {
      const { customerId, phone, address } = this.resolveCustomer(p);
      let subtotal = 0, discountTotal = intField(p.discountPaisa, 'discountPaisa', 0, 0);
      const lines = itemsIn.map((it) => {
        const product = this.product(reqString(it.productId, 'productId'));
        const qty = intField(it.qty, 'qty', 0, 1);
        const unitPrice = intField(it.unitPricePaisa, 'unitPricePaisa', Number(product.selling_price_paisa), 0);
        const discount = intField(it.discountPaisa, 'discountPaisa', 0, 0);
        const total = qty * unitPrice - discount;
        if (total < 0) throw new ApiError('Item discount exceeds item total');
        subtotal += qty * unitPrice; discountTotal += discount;
        return { product, qty, unitPrice, discount, total };
      });
      const delivery = intField(p.deliveryChargePaisa, 'deliveryChargePaisa', 0, 0);
      const total = subtotal - discountTotal + delivery;
      if (total < 0) throw new ApiError('Order total cannot be negative');
      const advance = intField(p.advancePaisa, 'advancePaisa', 0, 0);
      if (advance > total) throw new ApiError('Advance payment exceeds order total');

      if (!p.allowDuplicate && phone) {
        const since = new Date(Date.now() - 7 * 86400 * 1000).toISOString();
        const candidates = this.all(
          `SELECT * FROM orders WHERE phone=? AND total_paisa=? AND status NOT IN ('cancelled','returned')
           AND created_at >= ? AND deleted_at IS NULL`, phone, total, since);
        const productIds = new Set(lines.map((l) => String(l.product.id)));
        const matches = candidates.filter((o) => {
          const its = this.orderItems(String(o.id));
          return its.length === lines.length && its.every((i) => productIds.has(String(i.product_id)));
        });
        if (matches.length) {
          throw new ApiError('Possible duplicate order: same phone, products and amount within 7 days.',
            'DUPLICATE_WARNING', pubAll(matches));
        }
      }

      const orderId = id();
      const code = this.nextCode('order_seq', 'ORD-');
      const date = optString(p.date) ?? today();
      this.run(`INSERT INTO orders(id,code,customer_id,status,date,phone,alt_phone,address,subtotal_paisa,
                discount_paisa,delivery_charge_paisa,total_paisa,advance_paisa,paid_paisa,payment_method,
                courier_id,tracking_id,internal_tracking_id,notes,instructions,user_id,created_at,updated_at)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?,?,?)`,
        orderId, code, customerId, 'pending', date, phone, optString(p.altPhone), address,
        subtotal, discountTotal, delivery, total, advance,
        normalizePaymentMethod(optString(p.paymentMethod) ?? 'cod', { allowCod: true }),
        optString(p.courierId), optString(p.trackingId),
        // Internal tracking ID from birth (Track G): a slip can always
        // print a Tracking ID, courier ID or not.
        internalTrackingIdForOrderCode(code), optString(p.notes),
        optString(p.instructions), user.id, nowIso(), nowIso());
      for (const l of lines) {
        this.run(`INSERT INTO order_items(id,order_id,product_id,product_name,qty,unit_price_paisa,discount_paisa,total_paisa)
                  VALUES(?,?,?,?,?,?,?,?)`,
          id(), orderId, l.product.id, l.product.name, l.qty, l.unitPrice, l.discount, l.total);
        this.reserveStock(String(l.product.id), l.qty, orderId, user.id);
      }
      this.run('INSERT INTO order_status_history(id,order_id,from_status,to_status,user_id,created_at) VALUES(?,?,NULL,?,?,?)',
        id(), orderId, 'pending', user.id, nowIso());
      if (advance > 0) {
        const advanceMethod = normalizePaymentMethod(
          optString(p.paymentMethod) ?? 'cash', { allowCod: true });
        this.recordPayment({ direction: 'in', partyType: 'customer', partyId: customerId, orderId,
          // A COD order's advance was still received somehow; cash is the
          // honest default when no channel was named. 'exchange' advances
          // are recorded by the returns flow, never here.
          amount: advance,
          method: advanceMethod === 'cod' || advanceMethod === 'exchange' ? 'cash' : advanceMethod,
          accountId: optString(p.accountId),
          note: `Advance for ${code}`, date, userId: user.id, ledgerCategory: 'advance' });
      }
      if (p.courierId || p.trackingId) this.ensureShipment(orderId, p, user);
      if (status !== 'pending') this.applyStatus(orderId, status, user);
      return this.orderGet(orderId);
    });
  }

  private ensureShipment(orderId: string, p: Params, user: Row): Row {
    const existing = this.one('SELECT * FROM shipments WHERE order_id=? ORDER BY created_at DESC LIMIT 1', orderId);
    const order = this.orderRow(orderId);
    // Shipment rows mirror the order's internal tracking ID (Track G);
    // a courier trackingId here supplements it, never overwrites it.
    const internalId = this.ensureInternalTrackingId(order);
    // cod_amount is the ORIGINAL receivable; orders.paid_paisa includes
    // settled COD, so re-derive as settled + still-unpaid balance.
    const cod = Number(existing?.settled_amount_paisa ?? 0) +
      Math.max(0, Number(order.total_paisa) - Number(order.paid_paisa));
    if (existing) {
      this.run(`UPDATE shipments SET courier_id=COALESCE(?,courier_id), tracking_id=COALESCE(?,tracking_id),
                internal_tracking_id=?, courier_charge_paisa=?, cod_amount_paisa=?, updated_at=? WHERE id=?`,
        optString(p.courierId), optString(p.trackingId), internalId,
        intField(p.courierChargePaisa, 'courierChargePaisa', Number(existing.courier_charge_paisa), 0),
        cod, nowIso(), existing.id);
      return this.one('SELECT * FROM shipments WHERE id=?', existing.id) as Row;
    }
    const shipId = id();
    this.run(`INSERT INTO shipments(id,order_id,courier_id,tracking_id,internal_tracking_id,
              delivery_charge_paisa,courier_charge_paisa,
              cod_amount_paisa,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      shipId, orderId, optString(p.courierId) ?? order.courier_id, optString(p.trackingId) ?? order.tracking_id,
      internalId,
      Number(order.delivery_charge_paisa), intField(p.courierChargePaisa, 'courierChargePaisa', 0, 0),
      cod, 'pending', nowIso(), nowIso());
    void user;
    return this.one('SELECT * FROM shipments WHERE id=?', shipId) as Row;
  }

  /** Stock/finance effects of a status transition. Caller in transaction. */
  private applyStatus(orderId: string, to: OrderStatus, user: Row): void {
    const order = this.orderRow(orderId);
    const from = String(order.status) as OrderStatus;
    if (from === to) return;
    const RESERVED: OrderStatus[] = ['pending', 'confirmed', 'processing', 'ready_to_ship'];
    const DEDUCTED: OrderStatus[] = ['shipped', 'in_transit', 'delivered'];
    const cat = (s: OrderStatus): string => RESERVED.includes(s) ? 'reserved' : DEDUCTED.includes(s) ? 'deducted' : 'released';
    const items = this.orderItems(orderId);
    const fromCat = cat(from), toCat = cat(to);

    if (from === 'delivered' && to !== 'delivered') this.reverseDelivery(order, items, user);
    if (fromCat === 'reserved' && toCat === 'deducted') {
      for (const it of items) {
        if (!it.product_id) continue;
        const prod = this.product(String(it.product_id));
        if (Number(prod.current_stock) < Number(it.qty)) throw new ApiError(`Insufficient stock for ${prod.name}`);
        this.run('UPDATE products SET current_stock=current_stock-?, reserved_stock=MAX(reserved_stock-?,0) WHERE id=?',
          it.qty, it.qty, it.product_id);
        this.movement(String(it.product_id), 'sale_out', -Number(it.qty), -Number(it.qty), null, 'order', orderId, user.id);
      }
    } else if (fromCat === 'released' && toCat === 'reserved') {
      for (const it of items) if (it.product_id) this.reserveStock(String(it.product_id), Number(it.qty), orderId, user.id);
    } else if (fromCat === 'released' && toCat === 'deducted') {
      for (const it of items) {
        if (!it.product_id) continue;
        const prod = this.product(String(it.product_id));
        if (Number(prod.current_stock) - Number(prod.reserved_stock) < Number(it.qty)) {
          throw new ApiError(`Insufficient available stock for ${prod.name}`, 'INSUFFICIENT_STOCK');
        }
        this.run('UPDATE products SET current_stock=current_stock-? WHERE id=?', it.qty, it.product_id);
        this.movement(String(it.product_id), 'sale_out', -Number(it.qty), 0, null, 'order', orderId, user.id);
      }
    } else if (fromCat === 'reserved' && toCat === 'released') {
      for (const it of items) if (it.product_id) this.releaseReservation(String(it.product_id), Number(it.qty), orderId, user.id);
    } else if (fromCat === 'deducted' && toCat === 'released') {
      for (const it of items) {
        if (!it.product_id) continue;
        this.run('UPDATE products SET current_stock=current_stock+? WHERE id=?', it.qty, it.product_id);
        this.movement(String(it.product_id), 'return_in', Number(it.qty), 0, null, 'order', orderId, user.id);
      }
    } else if (fromCat === 'deducted' && toCat === 'reserved') {
      for (const it of items) {
        if (!it.product_id) continue;
        this.run('UPDATE products SET current_stock=current_stock+?, reserved_stock=reserved_stock+? WHERE id=?',
          it.qty, it.qty, it.product_id);
        this.movement(String(it.product_id), 'return_in', Number(it.qty), Number(it.qty), null, 'order', orderId, user.id);
      }
    }

    this.run('UPDATE orders SET status=?, updated_at=? WHERE id=?', to, nowIso(), orderId);
    this.run('INSERT INTO order_status_history(id,order_id,from_status,to_status,user_id,created_at) VALUES(?,?,?,?,?,?)',
      id(), orderId, from, to, user.id, nowIso());

    // Shipment status mirrors order for courier tracking.
    const shipStatus: Partial<Record<OrderStatus, string>> = {
      shipped: 'shipped', in_transit: 'in_transit', delivered: 'delivered',
      returned: 'returned', cancelled: 'cancelled',
    };
    if (shipStatus[to]) {
      this.run('UPDATE shipments SET status=?, updated_at=? WHERE order_id=?', shipStatus[to], nowIso(), orderId);
    }
    if (to === 'shipped' || to === 'in_transit') {
      this.run('UPDATE shipments SET shipped_at=COALESCE(shipped_at,?) WHERE order_id=?', nowIso(), orderId);
    }
    if (to === 'delivered') this.recogniseDelivery(orderId, user);
  }

  private recogniseDelivery(orderId: string, user: Row): void {
    const order = this.orderRow(orderId);
    if (Number(order.revenue_recognized) === 1) return;
    let totalCogs = 0;
    for (const it of this.orderItems(orderId)) {
      if (!it.product_id) continue;
      const cogs = this.consumeFifo(String(it.product_id), Number(it.qty));
      totalCogs += cogs;
      this.run('UPDATE order_items SET cogs_paisa=? WHERE id=?', cogs, it.id);
    }
    this.run('UPDATE orders SET revenue_recognized=1, delivered_at=?, cogs_paisa=? WHERE id=?',
      nowIso(), totalCogs, orderId);
    // Courier: COD receivable = unpaid balance; courier charge expensed once.
    const fresh = this.orderRow(orderId);
    const shipment = this.one('SELECT * FROM shipments WHERE order_id=? ORDER BY created_at DESC LIMIT 1', orderId)
      ?? (fresh.courier_id ? this.ensureShipment(orderId, {}, user) : null);
    if (shipment) {
      const outstanding = Math.max(0, Number(fresh.total_paisa) - Number(fresh.paid_paisa));
      const cod = Number(shipment.settled_amount_paisa ?? 0) + outstanding;
      this.run(`UPDATE shipments SET cod_amount_paisa=?, status='delivered', delivered_at=?,
                collection_status=CASE WHEN ? > 0 THEN 'pending' ELSE 'collected' END, updated_at=? WHERE id=?`,
        cod, nowIso(), outstanding, nowIso(), shipment.id);
      const charge = Number(shipment.courier_charge_paisa);
      if (charge > 0) {
        const already = this.one("SELECT id FROM expenses WHERE ref_type='shipment' AND ref_id=? AND deleted_at IS NULL", shipment.id);
        if (!already) {
          const cat = this.one("SELECT id FROM expense_categories WHERE name='Courier' AND deleted_at IS NULL");
          this.run(`INSERT INTO expenses(id,category_id,amount_paisa,account_id,method,date,note,ref_type,ref_id,user_id,created_at)
                    VALUES(?,?,?,NULL,'courier_deduction',?,?,?,?,?,?)`,
            id(), cat?.id ?? null, charge, today(), `Courier charge for ${fresh.code}`, 'shipment', shipment.id, user.id, nowIso());
        }
      }
    }
  }

  private reverseDelivery(order: Row, items: Row[], user: Row): void {
    if (Number(order.revenue_recognized) !== 1) return;
    for (const it of items) {
      if (it.product_id && Number(it.cogs_paisa) > 0 && Number(it.qty) > 0) {
        // Recreate a cost layer at the original unit COGS so FIFO stays whole.
        const unit = Math.round(Number(it.cogs_paisa) / Number(it.qty));
        this.run(`INSERT INTO stock_layers(id,product_id,qty_original,qty_remaining,unit_cost_paisa,source_type,source_id,created_at)
                  VALUES(?,?,?,?,?,'reversal',?,?)`, id(), it.product_id, it.qty, it.qty, unit, order.id, nowIso());
      }
      this.run('UPDATE order_items SET cogs_paisa=0 WHERE id=?', it.id);
    }
    this.run('UPDATE orders SET revenue_recognized=0, delivered_at=NULL, cogs_paisa=0 WHERE id=?', order.id);
    const shipment = this.one('SELECT * FROM shipments WHERE order_id=? ORDER BY created_at DESC LIMIT 1', order.id);
    if (shipment) {
      this.run("UPDATE expenses SET deleted_at=? WHERE ref_type='shipment' AND ref_id=? AND deleted_at IS NULL", nowIso(), shipment.id);
    }
    void user;
  }

  private orderSetStatus(p: Params, user: Row): unknown {
    const orderId = reqString(p.id, 'id');
    const status = String(p.status ?? '') as OrderStatus;
    if (!ORDER_STATUSES.includes(status)) throw new ApiError(`Invalid order status: ${status}`);
    return tx(this.db, () => { this.applyStatus(orderId, status, user); return this.orderGet(orderId); });
  }
  private ordersBulkStatus(p: Params, user: Row): unknown {
    const ids = p.ids as string[] | undefined;
    if (!Array.isArray(ids) || ids.length === 0) throw new ApiError('ids array is required');
    const status = String(p.status ?? '') as OrderStatus;
    if (!ORDER_STATUSES.includes(status)) throw new ApiError(`Invalid order status: ${status}`);
    const results: { id: string; ok: boolean; error?: string }[] = [];
    for (const oid of ids) {
      try { tx(this.db, () => this.applyStatus(String(oid), status, user)); results.push({ id: String(oid), ok: true }); }
      catch (err) { results.push({ id: String(oid), ok: false, error: err instanceof Error ? err.message : String(err) }); }
    }
    return { results, updated: results.filter((r) => r.ok).length };
  }
  private orderUpdate(p: Params, user: Row): unknown {
    const orderId = reqString(p.id, 'id');
    const data = (p.data ?? p) as Params;
    return tx(this.db, () => {
      const order = this.orderRow(orderId);
      // trackingId = courier ID (supplements the internal ID, Track G);
      // internalTrackingId is system-generated and never client-editable.
      const editable = ['phone', 'altPhone', 'address', 'notes', 'instructions', 'trackingId', 'courierId', 'paymentMethod'];
      const cols: Row = {};
      for (const k of editable) if (data[k] !== undefined) cols[camelToSnake(k)] = optString(data[k]);
      if (cols.payment_method !== undefined && cols.payment_method !== null) {
        cols.payment_method = normalizePaymentMethod(cols.payment_method, { allowCod: true });
      }
      if (data.deliveryChargePaisa !== undefined) {
        if (Number(order.revenue_recognized) === 1) throw new ApiError('Cannot change delivery charge after delivery');
        const delivery = intField(data.deliveryChargePaisa, 'deliveryChargePaisa', 0, 0);
        cols.delivery_charge_paisa = delivery;
        cols.total_paisa = Number(order.subtotal_paisa) - Number(order.discount_paisa) + delivery;
      }
      const keys = Object.keys(cols);
      if (keys.length) {
        this.run(`UPDATE orders SET ${keys.map((k) => `${k}=?`).join(', ')}, updated_at=? WHERE id=?`,
          ...keys.map((k) => cols[k]), nowIso(), orderId);
      }
      if (data.courierId !== undefined || data.trackingId !== undefined || data.courierChargePaisa !== undefined) {
        this.ensureShipment(orderId, data, user);
      }
      if (data.status && data.status !== order.status) this.applyStatus(orderId, data.status as OrderStatus, user);
      return this.orderGet(orderId);
    });
  }
  private orderDuplicate(p: Params, user: Row): unknown {
    const src = this.orderRow(reqString(p.id, 'id'));
    const items = this.orderItems(String(src.id)).map((it) => ({
      productId: it.product_id, qty: it.qty, unitPricePaisa: it.unit_price_paisa, discountPaisa: it.discount_paisa,
    }));
    return this.orderCreate({
      customerId: src.customer_id, phone: src.phone, altPhone: src.alt_phone, address: src.address,
      items, deliveryChargePaisa: src.delivery_charge_paisa, advancePaisa: 0,
      paymentMethod: src.payment_method, courierId: src.courier_id, notes: src.notes,
      instructions: src.instructions, allowDuplicate: true,
    }, user);
  }
  private ordersCsv(p: Params): string {
    const { rows } = this.ordersList({ ...p, limit: 1000 }) as { rows: Row[] };
    return humanCsv([
      { key: 'code', label: 'Order No' }, { key: 'date', label: 'Date' },
      { key: 'customer_name', label: 'Customer' }, { key: 'phone', label: 'Phone' },
      { key: 'status', label: 'Status' },
      { key: 'total_paisa', label: 'Total (\u09F3)', money: true },
      { key: 'paid_paisa', label: 'Paid (\u09F3)', money: true },
      { key: 'advance_paisa', label: 'Advance (\u09F3)', money: true },
      { key: 'delivery_charge_paisa', label: 'Delivery Charge (\u09F3)', money: true },
      { key: 'tracking_id', label: 'Courier Tracking ID' },
      { key: 'internal_tracking_id', label: 'Internal Tracking ID' },
    ], rows);
  }

  // ---------- purchases ----------
  private purchasesList(p: Params): unknown {
    const limit = Math.min(intField(p.limit, 'limit', 200), 1000);
    const rows = this.all(
      `SELECT pu.*, s.name AS supplier_name, (pu.total_paisa-pu.paid_paisa) AS due_paisa
       FROM purchases pu LEFT JOIN suppliers s ON s.id=pu.supplier_id
       ORDER BY pu.created_at DESC LIMIT ? OFFSET ?`, limit, intField(p.offset, 'offset', 0));
    return { rows: pubAll(rows), total: rows.length };
  }
  private purchaseGet(purchaseId: string): unknown {
    const pu = this.one(`SELECT pu.*, s.name AS supplier_name FROM purchases pu
                         LEFT JOIN suppliers s ON s.id=pu.supplier_id WHERE pu.id=?`, purchaseId);
    if (!pu) throw new ApiError('Purchase not found');
    const out = pub(pu) as Row;
    out.items = pubAll(this.all(
      `SELECT pi.*, pr.name AS product_name FROM purchase_items pi JOIN products pr ON pr.id=pi.product_id
       WHERE pi.purchase_id=?`, purchaseId));
    out.duePaisa = Number(pu.total_paisa) - Number(pu.paid_paisa);
    return out;
  }
  private purchaseCreate(p: Params, user: Row): unknown {
    const itemsIn = p.items as Params[] | undefined;
    if (!Array.isArray(itemsIn) || itemsIn.length === 0) throw new ApiError('Purchase must contain at least one item');
    return tx(this.db, () => {
      const supplierId = optString(p.supplierId);
      if (supplierId && !this.one('SELECT id FROM suppliers WHERE id=? AND deleted_at IS NULL', supplierId)) {
        throw new ApiError('Supplier not found');
      }
      let subtotal = 0;
      const lines = itemsIn.map((it) => {
        const product = this.product(reqString(it.productId, 'productId'));
        const qty = intField(it.qty, 'qty', 0, 1);
        const unitCost = intField(it.unitCostPaisa ?? it.purchasePricePaisa, 'unitCostPaisa', Number(product.purchase_price_paisa), 0);
        subtotal += qty * unitCost;
        return { product, qty, unitCost };
      });
      const discount = intField(p.discountPaisa, 'discountPaisa', 0, 0);
      const total = subtotal - discount;
      if (total < 0) throw new ApiError('Purchase total cannot be negative');
      const paid = intField(p.paidPaisa, 'paidPaisa', 0, 0);
      if (paid > total) throw new ApiError('Paid amount exceeds purchase total');
      const purchaseId = id();
      const date = optString(p.date) ?? today();
      this.run(`INSERT INTO purchases(id,supplier_id,date,subtotal_paisa,discount_paisa,total_paisa,paid_paisa,status,notes,user_id,created_at)
                VALUES(?,?,?,?,?,?,0,'received',?,?,?)`,
        purchaseId, supplierId, date, subtotal, discount, total, optString(p.notes), user.id, nowIso());
      for (const l of lines) {
        this.run('INSERT INTO purchase_items(id,purchase_id,product_id,qty,unit_cost_paisa,total_paisa) VALUES(?,?,?,?,?,?)',
          id(), purchaseId, l.product.id, l.qty, l.unitCost, l.qty * l.unitCost);
        this.addStock(String(l.product.id), l.qty, l.unitCost, 'purchase', purchaseId, user.id);
        this.run('UPDATE products SET purchase_price_paisa=? WHERE id=?', l.unitCost, l.product.id);
      }
      if (paid > 0) {
        this.recordPayment({ direction: 'out', partyType: 'supplier', partyId: supplierId, purchaseId,
          amount: paid, method: optString(p.method ?? p.paymentMethod) ?? 'cash',
          accountId: optString(p.accountId), note: 'Purchase payment', date, userId: user.id,
          ledgerCategory: 'purchase' });
      }
      return this.purchaseGet(purchaseId);
    });
  }
  private purchasePay(p: Params, user: Row): unknown {
    const purchaseId = reqString(p.id ?? p.purchaseId, 'purchaseId');
    const amount = intField(p.amountPaisa, 'amountPaisa', 0, 1);
    return tx(this.db, () => {
      const pu = this.one('SELECT * FROM purchases WHERE id=?', purchaseId);
      if (!pu) throw new ApiError('Purchase not found');
      const due = Number(pu.total_paisa) - Number(pu.paid_paisa);
      if (amount > due) throw new ApiError(`Payment exceeds supplier due (${due} paisa)`);
      this.recordPayment({ direction: 'out', partyType: 'supplier', partyId: pu.supplier_id, purchaseId,
        amount, method: optString(p.method) ?? 'cash', accountId: optString(p.accountId),
        note: optString(p.note) ?? 'Supplier payment', date: optString(p.date) ?? today(),
        userId: user.id, ledgerCategory: 'supplier_payment' });
      return this.purchaseGet(purchaseId);
    });
  }

  // ---------- payments ----------
  private paymentsList(p: Params): unknown {
    const limit = Math.min(intField(p.limit, 'limit', 200), 1000);
    const where: string[] = []; const args: unknown[] = [];
    if (p.orderId) { where.push('order_id=?'); args.push(p.orderId); }
    if (p.partyType) { where.push('party_type=?'); args.push(p.partyType); }
    if (p.from) { where.push('date>=?'); args.push(String(p.from).slice(0, 10)); }
    if (p.to) { where.push('date<=?'); args.push(String(p.to).slice(0, 10)); }
    const rows = this.all(`SELECT * FROM payments ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                           ORDER BY date DESC, created_at DESC LIMIT ?`, ...args, limit);
    return { rows: pubAll(rows), total: rows.length };
  }
  private paymentCreate(p: Params, user: Row): unknown {
    const direction = String(p.direction ?? 'in');
    if (direction !== 'in' && direction !== 'out') throw new ApiError("direction must be 'in' or 'out'");
    const amount = intField(p.amountPaisa, 'amountPaisa', 0, 1);
    return tx(this.db, () => {
      const orderId = optString(p.orderId);
      const purchaseId = optString(p.purchaseId);
      if (orderId) this.orderRow(orderId);
      if (purchaseId && !this.one('SELECT id FROM purchases WHERE id=?', purchaseId)) throw new ApiError('Purchase not found');
      const payId = this.recordPayment({
        direction: direction as 'in' | 'out', partyType: optString(p.partyType) ?? 'customer',
        partyId: optString(p.partyId), orderId, purchaseId, amount,
        method: optString(p.method) ?? 'cash', accountId: optString(p.accountId),
        note: optString(p.note), date: optString(p.date) ?? today(), userId: user.id,
        ledgerCategory: optString(p.category) ?? (direction === 'in' ? 'collection' : 'payment'),
      });
      // Keep shipment COD in sync: cod = settled + still-unpaid balance
      // (paid_paisa includes settled COD, so a direct payment must not
      // erase the already-settled part of the receivable).
      if (orderId) {
        const o = this.orderRow(orderId);
        this.run(`UPDATE shipments SET cod_amount_paisa =
                    settled_amount_paisa + ?, updated_at=? WHERE order_id=?
                  AND settlement_status != 'settled'`,
          Math.max(0, Number(o.total_paisa) - Number(o.paid_paisa)), nowIso(), orderId);
      }
      return pub(this.one('SELECT * FROM payments WHERE id=?', payId));
    });
  }

  // ---------- expenses / income (ledger-backed) ----------
  private ledgerList(table: 'expenses' | 'income', p: Params): unknown {
    const limit = Math.min(intField(p.limit, 'limit', 200), 1000);
    const catTable = table === 'expenses' ? 'expense_categories' : 'income_categories';
    const where = ['e.deleted_at IS NULL']; const args: unknown[] = [];
    if (p.from) { where.push('e.date>=?'); args.push(String(p.from).slice(0, 10)); }
    if (p.to) { where.push('e.date<=?'); args.push(String(p.to).slice(0, 10)); }
    if (p.categoryId) { where.push('e.category_id=?'); args.push(p.categoryId); }
    const rows = this.all(
      `SELECT e.*, c.name AS category_name, a.name AS account_name FROM ${table} e
       LEFT JOIN ${catTable} c ON c.id=e.category_id LEFT JOIN accounts a ON a.id=e.account_id
       WHERE ${where.join(' AND ')} ORDER BY e.date DESC, e.created_at DESC LIMIT ?`, ...args, limit);
    const total = rows.reduce((s, r) => s + Number(r.amount_paisa), 0);
    return { rows: pubAll(rows), totalPaisa: total };
  }
  /** DA-042: a category id must belong to the entry's own kind — an
   *  expense category can never categorise income (and vice versa). */
  private assertCategoryKind(table: 'expenses' | 'income', categoryId: string | null): void {
    if (!categoryId) return;
    const catTable = table === 'expenses' ? 'expense_categories' : 'income_categories';
    if (!this.one(`SELECT id FROM ${catTable} WHERE id=? AND deleted_at IS NULL`, categoryId)) {
      throw new ApiError(table === 'income'
        ? 'Category is not an income category. Pick an income category.'
        : 'Category is not an expense category. Pick an expense category.');
    }
  }
  private expenseIncomeCreate(table: 'expenses' | 'income', p: Params, user: Row): unknown {
    const data = (p.data ?? p) as Params;
    const amount = intField(data.amountPaisa, 'amountPaisa', 0, 1);
    const direction = table === 'expenses' ? 'out' : 'in';
    const method = normalizePaymentMethod(optString(data.method) ?? 'cash') as PaymentMethodCode;
    return tx(this.db, () => {
      this.assertCategoryKind(table, optString(data.categoryId));
      const entryId = id();
      const accountId = optString(data.accountId) ?? this.defaultAccountId(method);
      const date = optString(data.date) ?? today();
      this.run(`INSERT INTO ${table}(id,category_id,amount_paisa,account_id,method,date,note,user_id,created_at)
                VALUES(?,?,?,?,?,?,?,?,?)`,
        entryId, optString(data.categoryId), amount, accountId,
        method, date, optString(data.note), user.id, nowIso());
      this.postLedger(direction, amount, accountId, table === 'expenses' ? 'expense' : 'income',
        table, entryId, optString(data.note), date, user.id);
      return pub(this.one(`SELECT * FROM ${table} WHERE id=?`, entryId));
    });
  }
  private expenseIncomeUpdate(table: 'expenses' | 'income', p: Params, user: Row): unknown {
    const entryId = reqString(p.id, 'id');
    const data = (p.data ?? p) as Params;
    return tx(this.db, () => {
      const existing = this.one(`SELECT * FROM ${table} WHERE id=? AND deleted_at IS NULL`, entryId);
      if (!existing) throw new ApiError('Entry not found');
      // Reverse old cash effect, apply new one (amount/account may change).
      const direction = table === 'expenses' ? 'out' : 'in';
      const reverse = direction === 'out' ? 'in' : 'out';
      this.postLedger(reverse, Number(existing.amount_paisa), existing.account_id,
        'reversal', table, entryId, 'Edit reversal', today(), user.id);
      const amount = data.amountPaisa !== undefined ? intField(data.amountPaisa, 'amountPaisa', 0, 1) : Number(existing.amount_paisa);
      const accountId = optString(data.accountId) ?? existing.account_id;
      const date = optString(data.date) ?? String(existing.date);
      // Legacy/internal methods on system rows (courier_deduction etc.)
      // survive an edit that does not touch the method; a supplied method
      // must be canonical.
      const method = data.method !== undefined
        ? normalizePaymentMethod(optString(data.method) ?? 'cash') as PaymentMethodCode
        : String(existing.method);
      this.assertCategoryKind(table, optString(data.categoryId) ?? existing.category_id);
      this.run(`UPDATE ${table} SET category_id=?, amount_paisa=?, account_id=?, method=?, date=?, note=? WHERE id=?`,
        optString(data.categoryId) ?? existing.category_id, amount, accountId,
        method, date,
        data.note !== undefined ? optString(data.note) : existing.note, entryId);
      this.postLedger(direction, amount, accountId, table === 'expenses' ? 'expense' : 'income',
        table, entryId, optString(data.note) ?? existing.note, date, user.id);
      return pub(this.one(`SELECT * FROM ${table} WHERE id=?`, entryId));
    });
  }
  private expenseIncomeDelete(table: 'expenses' | 'income', p: Params, user: Row): unknown {
    const entryId = reqString(p.id, 'id');
    return tx(this.db, () => {
      const existing = this.one(`SELECT * FROM ${table} WHERE id=? AND deleted_at IS NULL`, entryId);
      if (!existing) throw new ApiError('Entry not found');
      const reverse = table === 'expenses' ? 'in' : 'out';
      // Non-cash entries (courier deduction / damage adjustment) never hit an
      // account; only reverse when an account was actually affected.
      if (existing.account_id) {
        this.postLedger(reverse, Number(existing.amount_paisa), existing.account_id,
          'reversal', table, entryId, 'Delete reversal', today(), user.id);
      }
      this.run(`UPDATE ${table} SET deleted_at=? WHERE id=?`, nowIso(), entryId);
      return { ok: true, id: entryId };
    });
  }

  // ---------- courier shipments & settlements ----------
  private shipmentsList(p: Params): unknown {
    const limit = Math.min(intField(p.limit, 'limit', 200), 1000);
    const where: string[] = []; const args: unknown[] = [];
    if (p.courierId) { where.push('s.courier_id=?'); args.push(p.courierId); }
    if (p.status) { where.push('s.status=?'); args.push(p.status); }
    if (p.settlementStatus) { where.push('s.settlement_status=?'); args.push(p.settlementStatus); }
    if (p.search) {
      where.push(`(o.code LIKE ? OR s.tracking_id LIKE ? OR o.tracking_id LIKE ?
        OR s.internal_tracking_id LIKE ? OR o.internal_tracking_id LIKE ?)`);
      for (let i = 0; i < 5; i++) args.push(`%${String(p.search)}%`);
    }
    const rows = this.all(
      `SELECT s.*, COALESCE(s.internal_tracking_id, o.internal_tracking_id) AS internal_tracking_id,
              o.code AS order_code, o.phone, c.name AS customer_name, cu.name AS courier_name,
              (s.cod_amount_paisa - s.settled_amount_paisa) AS outstanding_paisa
       FROM shipments s JOIN orders o ON o.id=s.order_id
       LEFT JOIN customers c ON c.id=o.customer_id LEFT JOIN couriers cu ON cu.id=s.courier_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY s.created_at DESC LIMIT ?`, ...args, limit);
    return { rows: pubAll(rows), total: rows.length };
  }
  private shipmentCreate(p: Params, user: Row): unknown {
    const data = (p.data ?? p) as Params;
    const orderId = reqString(data.orderId, 'orderId');
    return tx(this.db, () => {
      const order = this.orderRow(orderId);
      if (data.courierId || data.trackingId) {
        this.run('UPDATE orders SET courier_id=COALESCE(?,courier_id), tracking_id=COALESCE(?,tracking_id) WHERE id=?',
          optString(data.courierId), optString(data.trackingId), orderId);
      }
      const ship = this.ensureShipment(orderId, data, user);
      if (data.status) this.run('UPDATE shipments SET status=? WHERE id=?', String(data.status), ship.id);
      void order;
      return pub(this.one('SELECT * FROM shipments WHERE id=?', ship.id));
    });
  }
  private shipmentUpdate(p: Params, user: Row): unknown {
    const shipId = reqString(p.id, 'id');
    const data = (p.data ?? p) as Params;
    return tx(this.db, () => {
      const ship = this.one('SELECT * FROM shipments WHERE id=?', shipId);
      if (!ship) throw new ApiError('Shipment not found');
      // Manual courier tracking ID supplements the internal ID (Track G):
      // guarantee the mirror exists, and internal_tracking_id is
      // deliberately not in the editable list below.
      this.ensureInternalTrackingId(this.orderRow(String(ship.order_id)));
      const cols: Row = {};
      for (const k of ['trackingId', 'status', 'collectionStatus', 'notes']) {
        if (data[k] !== undefined) cols[camelToSnake(k)] = optString(data[k]);
      }
      if (data.courierChargePaisa !== undefined) cols.courier_charge_paisa = intField(data.courierChargePaisa, 'courierChargePaisa', 0, 0);
      if (data.codAmountPaisa !== undefined) cols.cod_amount_paisa = intField(data.codAmountPaisa, 'codAmountPaisa', 0, 0);
      const keys = Object.keys(cols);
      if (keys.length) {
        this.run(`UPDATE shipments SET ${keys.map((k) => `${k}=?`).join(', ')}, updated_at=? WHERE id=?`,
          ...keys.map((k) => cols[k]), nowIso(), shipId);
      }
      void user;
      return pub(this.one('SELECT * FROM shipments WHERE id=?', shipId));
    });
  }
  private settlementsList(p: Params): unknown {
    const rows = this.all(
      `SELECT s.*, c.name AS courier_name FROM settlements s LEFT JOIN couriers c ON c.id=s.courier_id
       ${p.courierId ? 'WHERE s.courier_id=?' : ''} ORDER BY s.created_at DESC LIMIT ?`,
      ...(p.courierId ? [p.courierId] : []), Math.min(intField(p.limit, 'limit', 200), 1000));
    return { rows: pubAll(rows), total: rows.length };
  }
  private settlementCreate(p: Params, user: Row): unknown {
    const courierId = reqString(p.courierId, 'courierId');
    const amount = intField(p.amountPaisa, 'amountPaisa', 0, 0);
    const shipmentIds = p.shipmentIds as string[] | undefined;
    if (!Array.isArray(shipmentIds) || shipmentIds.length === 0) throw new ApiError('shipmentIds array is required');
    return tx(this.db, () => {
      const ships = shipmentIds.map((sid) => {
        const s = this.one('SELECT * FROM shipments WHERE id=?', String(sid));
        if (!s) throw new ApiError(`Shipment not found: ${sid}`);
        if (String(s.courier_id) !== courierId) throw new ApiError('Shipment belongs to a different courier');
        if (s.settlement_status === 'settled') throw new ApiError('Shipment is already settled');
        return s;
      });
      const expected = ships.reduce((sum, s) => sum + Math.max(0, Number(s.cod_amount_paisa) - Number(s.settled_amount_paisa)), 0);
      const difference = expected - amount; // >0 shortfall, <0 overpayment
      const settlementId = id();
      const date = optString(p.date) ?? today();
      const method = normalizePaymentMethod(optString(p.method) ?? 'cash') as PaymentMethodCode;
      const accountId = optString(p.accountId) ?? this.defaultAccountId(method);
      this.run(`INSERT INTO settlements(id,courier_id,amount_paisa,expected_paisa,difference_paisa,method,account_id,date,note,user_id,created_at)
                VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
        settlementId, courierId, amount, expected, difference, method, accountId, date,
        optString(p.note), user.id, nowIso());
      // Allocate received cash across shipments in order.
      let remaining = amount;
      for (const s of ships) {
        const outstanding = Math.max(0, Number(s.cod_amount_paisa) - Number(s.settled_amount_paisa));
        const alloc = Math.min(remaining, outstanding);
        remaining -= alloc;
        this.run('INSERT INTO settlement_items(id,settlement_id,shipment_id,amount_paisa) VALUES(?,?,?,?)',
          id(), settlementId, s.id, alloc);
        const newSettled = Number(s.settled_amount_paisa) + alloc;
        const fully = newSettled >= Number(s.cod_amount_paisa);
        this.run(`UPDATE shipments SET settled_amount_paisa=?, settlement_status=?,
                  collection_status=CASE WHEN ? THEN 'collected' ELSE collection_status END, updated_at=? WHERE id=?`,
          newSettled, fully ? 'settled' : 'partial', fully ? 1 : 0, nowIso(), s.id);
        if (alloc > 0) {
          // COD cash arriving from courier: cash movement only, NOT revenue
          // (revenue was recognised on delivery). It IS money received
          // toward the order, so paid_paisa rises by the allocation —
          // otherwise dashboard customer-due keeps counting settled COD as
          // still owed by the customer. Shortfall (expected - amount) is
          // not added: it is expensed below, and the unsettled remainder
          // keeps customer-due at zero via ORDER_DUE_SQL.
          this.run('UPDATE orders SET paid_paisa = paid_paisa + ? WHERE id = ?',
            alloc, s.order_id);
          // Payment row records the courier as payer (not the customer).
          this.run(`INSERT INTO payments(id,direction,party_type,party_id,order_id,amount_paisa,method,account_id,note,date,ref_type,ref_id,user_id,created_at)
                    VALUES(?,'in','courier',?,?,?,?,?,?,?,?,?,?,?)`,
            id(), courierId, s.order_id, alloc, method, accountId,
            'Courier COD settlement', date, 'settlement', settlementId, user.id, nowIso());
        }
      }
      if (amount > 0) {
        this.postLedger('in', amount, accountId, 'courier_settlement', 'settlement', settlementId,
          optString(p.note) ?? 'Courier COD settlement', date, user.id);
      }
      if (difference !== 0) {
        // Shortfall is a real loss; overpayment is other income. Recorded once.
        if (difference > 0) {
          const cat = this.one("SELECT id FROM expense_categories WHERE name='Settlement Difference' AND deleted_at IS NULL");
          this.run(`INSERT INTO expenses(id,category_id,amount_paisa,account_id,method,date,note,ref_type,ref_id,user_id,created_at)
                    VALUES(?,?,?,NULL,'settlement',?,?,?,?,?,?)`,
            id(), cat?.id ?? null, difference, date, 'Courier settlement shortfall', 'settlement', settlementId, user.id, nowIso());
        } else {
          const cat = this.one("SELECT id FROM income_categories WHERE name='Settlement Difference' AND deleted_at IS NULL");
          this.run(`INSERT INTO income(id,category_id,amount_paisa,account_id,method,date,note,ref_type,ref_id,user_id,created_at)
                    VALUES(?,?,?,NULL,'settlement',?,?,?,?,?,?)`,
            id(), cat?.id ?? null, -difference, date, 'Courier settlement overpayment', 'settlement', settlementId, user.id, nowIso());
        }
      }
      const out = pub(this.one('SELECT * FROM settlements WHERE id=?', settlementId)) as Row;
      out.items = pubAll(this.all('SELECT * FROM settlement_items WHERE settlement_id=?', settlementId));
      return out;
    });
  }

  // ---------- returns / refunds / exchanges ----------
  private returnsList(p: Params): unknown {
    const rows = this.all(
      `SELECT r.*, o.code AS order_code FROM returns r JOIN orders o ON o.id=r.order_id
       ${p.orderId ? 'WHERE r.order_id=?' : ''} ORDER BY r.created_at DESC LIMIT ?`,
      ...(p.orderId ? [p.orderId] : []), Math.min(intField(p.limit, 'limit', 200), 1000));
    return { rows: pubAll(rows), total: rows.length };
  }
  private returnCreate(p: Params, user: Row): unknown {
    const orderId = reqString(p.orderId, 'orderId');
    const type = String(p.type ?? 'return');
    if (!['return', 'exchange', 'refund'].includes(type)) throw new ApiError(`Invalid return type: ${type}`);
    const itemsIn = (p.items ?? []) as Params[];
    return tx(this.db, () => {
      const order = this.orderRow(orderId);
      const orderItems = this.orderItems(orderId);
      let value = 0;
      const lines = itemsIn.map((it) => {
        const oi = orderItems.find((x) => x.id === it.orderItemId || x.product_id === it.productId);
        if (!oi) throw new ApiError('Returned item is not part of this order');
        const qty = intField(it.qty, 'qty', 0, 1);
        if (qty > Number(oi.qty)) throw new ApiError('Return quantity exceeds ordered quantity');
        const unitPrice = Number(oi.unit_price_paisa);
        value += qty * unitPrice;
        return { oi, qty, unitPrice, condition: optString(it.condition) ?? 'resalable' };
      });
      const refund = intField(p.refundPaisa, 'refundPaisa', type === 'exchange' ? 0 : value, 0);
      const restock = p.restock === false ? 0 : 1;
      const returnId = id();
      const date = optString(p.date) ?? today();
      this.run(`INSERT INTO returns(id,order_id,type,reason,value_paisa,refund_paisa,restock,date,user_id,created_at)
                VALUES(?,?,?,?,?,?,?,?,?,?)`,
        returnId, orderId, type, optString(p.reason), value, refund, restock, date, user.id, nowIso());
      for (const l of lines) {
        this.run('INSERT INTO return_items(id,return_id,order_item_id,product_id,qty,unit_price_paisa,condition) VALUES(?,?,?,?,?,?,?)',
          id(), returnId, l.oi.id, l.oi.product_id, l.qty, l.unitPrice, l.condition);
        if (restock && l.condition === 'resalable' && l.oi.product_id) {
          // Restock at original unit COGS so FIFO valuation is restored.
          const unitCogs = Number(l.oi.qty) > 0 ? Math.round(Number(l.oi.cogs_paisa) / Number(l.oi.qty)) : 0;
          const prod = this.product(String(l.oi.product_id));
          this.addStock(String(l.oi.product_id), l.qty, unitCogs || Number(prod.purchase_price_paisa),
            'return', returnId, user.id, optString(p.reason) ?? 'Customer return');
          // Reverse the proportional COGS recognised on delivery.
          const cogsReversed = unitCogs * l.qty;
          this.run('UPDATE order_items SET cogs_paisa=MAX(cogs_paisa-?,0) WHERE id=?', cogsReversed, l.oi.id);
          this.run('UPDATE orders SET cogs_paisa=MAX(cogs_paisa-?,0) WHERE id=?', cogsReversed, orderId);
        } else if (l.condition === 'damaged' && l.oi.product_id) {
          const unitCogs = Number(l.oi.qty) > 0 ? Math.round(Number(l.oi.cogs_paisa) / Number(l.oi.qty)) : 0;
          if (unitCogs * l.qty > 0) {
            const cat = this.one("SELECT id FROM expense_categories WHERE name='Damage' AND deleted_at IS NULL");
            this.run(`INSERT INTO expenses(id,category_id,amount_paisa,account_id,method,date,note,ref_type,ref_id,user_id,created_at)
                      VALUES(?,?,?,NULL,'adjustment',?,?,?,?,?,?)`,
              id(), cat?.id ?? null, unitCogs * l.qty, date, 'Damaged return', 'return', returnId, user.id, nowIso());
          }
        }
      }
      if (refund > 0) {
        this.recordPayment({ direction: 'out', partyType: 'customer', partyId: order.customer_id, orderId,
          amount: refund, method: optString(p.method) ?? 'cash', accountId: optString(p.accountId),
          note: `Refund for ${order.code}`, date, userId: user.id, refType: 'return', refId: returnId,
          ledgerCategory: 'refund', affectsOrderPaid: false });
      }
      let exchangeOrderId: string | null = null;
      let exchangeAdvance = 0, exchangeOffset = 0, exchangeRemainderRefund = 0;
      if (type === 'exchange') {
        // The returned value is customer credit, not new cash: the customer
        // already paid (or still owes) for the original order, and revenue
        // is netted via returns.value in financials(). So the credit is
        // applied as a NON-CASH advance on the replacement order (no ledger
        // entry — posting cash-in would double-count money already held).
        // Any credit left after covering the replacement first offsets what
        // the customer still owes on the original order; only a true surplus
        // is refunded in cash. Total credit allocated never exceeds
        // value - refund already paid out above.
        let credit = Math.max(0, value - refund);
        if (Array.isArray(p.exchangeItems) && p.exchangeItems.length) {
          const created = this.orderCreate({
            customerId: order.customer_id, phone: order.phone, address: order.address,
            items: p.exchangeItems, deliveryChargePaisa: intField(p.exchangeDeliveryChargePaisa, 'exchangeDeliveryChargePaisa', 0, 0),
            advancePaisa: 0, paymentMethod: 'exchange', allowDuplicate: true,
            notes: `Exchange for ${order.code}`,
          }, user) as Row;
          exchangeOrderId = String(created.id);
          this.run('UPDATE returns SET exchange_order_id=? WHERE id=?', exchangeOrderId, returnId);
          exchangeAdvance = Math.min(credit, Number(created.total_paisa));
          credit -= exchangeAdvance;
          if (exchangeAdvance > 0) {
            this.recordPayment({ direction: 'in', partyType: 'customer', partyId: order.customer_id,
              orderId: exchangeOrderId, amount: exchangeAdvance, method: 'exchange_credit',
              note: `Exchange credit from ${order.code}`, date, userId: user.id,
              refType: 'return', refId: returnId, ledgerCategory: 'exchange_credit', nonCash: true });
            this.run(`UPDATE orders SET advance_paisa=?, payment_method=? WHERE id=?`,
              exchangeAdvance,
              exchangeAdvance >= Number(created.total_paisa) ? 'exchange' : 'cod',
              exchangeOrderId);
          }
        }
        if (credit > 0) {
          const fresh = this.orderRow(orderId);
          const due = Math.max(0, Number(fresh.total_paisa) - Number(fresh.paid_paisa));
          exchangeOffset = Math.min(credit, due);
          credit -= exchangeOffset;
          if (exchangeOffset > 0) {
            this.recordPayment({ direction: 'in', partyType: 'customer', partyId: order.customer_id,
              orderId, amount: exchangeOffset, method: 'exchange_credit',
              note: `Exchange credit offset against ${order.code}`, date, userId: user.id,
              refType: 'return', refId: returnId, ledgerCategory: 'exchange_credit', nonCash: true });
          }
        }
        if (credit > 0) {
          exchangeRemainderRefund = credit;
          this.recordPayment({ direction: 'out', partyType: 'customer', partyId: order.customer_id,
            orderId, amount: exchangeRemainderRefund, method: optString(p.method) ?? 'cash',
            accountId: optString(p.accountId),
            note: `Exchange surplus refund for ${order.code}`, date, userId: user.id,
            refType: 'return', refId: returnId, ledgerCategory: 'refund', affectsOrderPaid: false });
          this.run('UPDATE returns SET refund_paisa = refund_paisa + ? WHERE id=?',
            exchangeRemainderRefund, returnId);
        }
      }
      // Full return of every item flips the order to returned (revenue is
      // netted in reports via returns.value; status change here must not
      // double-reverse, so only set the flag directly).
      const totalQty = orderItems.reduce((s, i) => s + Number(i.qty), 0);
      const returnedQty = lines.reduce((s, l) => s + l.qty, 0);
      if (type === 'return' && returnedQty >= totalQty && order.status === 'delivered') {
        this.run("UPDATE orders SET status='returned', updated_at=? WHERE id=?", nowIso(), orderId);
        this.run('INSERT INTO order_status_history(id,order_id,from_status,to_status,user_id,created_at) VALUES(?,?,?,?,?,?)',
          id(), orderId, order.status, 'returned', user.id, nowIso());
        this.run("UPDATE shipments SET status='returned' WHERE order_id=?", orderId);
      }
      const out = pub(this.one('SELECT * FROM returns WHERE id=?', returnId)) as Row;
      out.items = pubAll(this.all('SELECT * FROM return_items WHERE return_id=?', returnId));
      if (type === 'exchange') {
        out.exchangeAdvancePaisa = exchangeAdvance;
        out.exchangeOffsetPaisa = exchangeOffset;
        out.exchangeRemainderRefundPaisa = exchangeRemainderRefund;
        out.exchangeOrder = exchangeOrderId ? this.orderGet(exchangeOrderId) : null;
      }
      return out;
    });
  }

  // ---------- dashboard & reports ----------
  private range(p: Params): { from: string; to: string } {
    const now = new Date();
    const defFrom = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
    return { from: String(p.from ?? defFrom).slice(0, 10), to: String(p.to ?? today()).slice(0, 10) };
  }
  /** Revenue/COGS/expense aggregates. Revenue recognised on delivery, net of returns. */
  private financials(from: string, to: string): Row {
    const rev = this.one(
      `SELECT COALESCE(SUM(total_paisa),0) AS revenue, COALESCE(SUM(cogs_paisa),0) AS cogs
       FROM orders WHERE revenue_recognized=1 AND date(delivered_at) BETWEEN ? AND ? AND deleted_at IS NULL`,
      from, to) as Row;
    const ret = this.one(
      `SELECT COALESCE(SUM(value_paisa),0) AS value FROM returns WHERE date BETWEEN ? AND ?`, from, to) as Row;
    const exp = this.one(
      `SELECT COALESCE(SUM(amount_paisa),0) AS total FROM expenses
       WHERE deleted_at IS NULL AND date BETWEEN ? AND ?`, from, to) as Row;
    const inc = this.one(
      `SELECT COALESCE(SUM(amount_paisa),0) AS total FROM income
       WHERE deleted_at IS NULL AND date BETWEEN ? AND ?`, from, to) as Row;
    const revenue = Number(rev.revenue) - Number(ret.value);
    const cogs = Number(rev.cogs);
    const expenses = Number(exp.total);
    const otherIncome = Number(inc.total);
    return { revenue, cogs, expenses, otherIncome, returnsValue: Number(ret.value),
      grossProfit: revenue - cogs, netProfit: revenue - cogs - expenses + otherIncome };
  }
  private dashboard(p: Params): unknown {
    const { from, to } = this.range(p);
    const fin = this.financials(from, to);
    const byStatus: Record<string, number> = {};
    for (const s of ORDER_STATUSES) byStatus[s] = 0;
    for (const r of this.all(
      `SELECT status, COUNT(*) AS n FROM orders WHERE deleted_at IS NULL AND date BETWEEN ? AND ? GROUP BY status`, from, to)) {
      byStatus[String(r.status)] = Number(r.n);
    }
    const prod = this.one(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN current_stock > 0 AND current_stock <= min_stock THEN 1 ELSE 0 END) AS low,
              SUM(CASE WHEN current_stock <= 0 THEN 1 ELSE 0 END) AS out
       FROM products WHERE deleted_at IS NULL AND status='active'`) as Row;
    const courierPending = this.one(
      `SELECT COALESCE(SUM(cod_amount_paisa - settled_amount_paisa),0) AS total FROM shipments
       WHERE status='delivered' AND settlement_status != 'settled'`) as Row;
    // Customer due excludes delivered COD held by couriers (receivable,
    // shown separately as courierPending) — counting both double-counts.
    const customerDue = this.one(
      `SELECT COALESCE(SUM(${ORDER_DUE_SQL}),0) AS total FROM orders o
       WHERE o.deleted_at IS NULL AND o.status NOT IN ('cancelled','returned')`) as Row;
    const supplierDue = this.one(
      'SELECT COALESCE(SUM(total_paisa-paid_paisa),0) AS total FROM purchases') as Row;
    const dailySeries = this.all(
      `SELECT date(delivered_at) AS date, SUM(total_paisa) AS sales_paisa, COUNT(*) AS orders
       FROM orders WHERE revenue_recognized=1 AND date(delivered_at) BETWEEN ? AND ?
       GROUP BY date(delivered_at) ORDER BY date`, from, to)
      .map((r) => ({ date: r.date, salesPaisa: Number(r.sales_paisa), orders: Number(r.orders) }));
    const notifications: { type: string; message: string; count: number }[] = [];
    const push = (type: string, message: string, count: number): void => {
      if (count > 0) notifications.push({ type, message, count });
    };
    push('low_stock', 'Products at or below minimum stock', Number(prod.low ?? 0));
    push('out_of_stock', 'Products out of stock', Number(prod.out ?? 0));
    push('pending_orders', 'Orders pending confirmation', byStatus.pending);
    push('courier_pending', 'Delivered parcels awaiting courier settlement',
      Number((this.one(`SELECT COUNT(*) AS n FROM shipments WHERE status='delivered'
                         AND settlement_status!='settled' AND cod_amount_paisa>settled_amount_paisa`) as Row).n));
    push('failed_delivery', 'Returned parcels', byStatus.returned);
    push('customer_due', 'Customers with outstanding due',
      Number((this.one(`SELECT COUNT(*) AS n FROM (
                          SELECT COALESCE(o.customer_id, o.phone) AS party
                          FROM orders o
                          WHERE o.deleted_at IS NULL
                            AND o.status NOT IN ('cancelled','returned')
                          GROUP BY party HAVING SUM(${ORDER_DUE_SQL}) > 0)`) as Row).n));
    const autoErr = this.settingJson<{ at: string; message: string } | null>('autoBackupLastError', null);
    if (autoErr?.message) {
      notifications.push({ type: 'auto_backup_failed',
        message: `Automatic backup failed: ${autoErr.message}`, count: 1 });
    }
    return {
      from, to,
      totalSalesPaisa: fin.revenue, totalRevenuePaisa: fin.revenue,
      totalOrders: Object.values(byStatus).reduce((a, b) => a + b, 0),
      ordersByStatus: byStatus,
      pendingOrders: byStatus.pending,
      processingOrders: byStatus.confirmed + byStatus.processing + byStatus.ready_to_ship,
      deliveredOrders: byStatus.delivered, cancelledOrders: byStatus.cancelled,
      returnedOrders: byStatus.returned,
      totalProducts: Number(prod.total), lowStock: Number(prod.low ?? 0), outOfStock: Number(prod.out ?? 0),
      totalExpensesPaisa: fin.expenses, otherIncomePaisa: fin.otherIncome,
      cogsPaisa: fin.cogs, grossProfitPaisa: fin.grossProfit, netProfitPaisa: fin.netProfit,
      courierPendingPaisa: Number(courierPending.total),
      customerDuePaisa: Number(customerDue.total), supplierDuePaisa: Number(supplierDue.total),
      recentOrders: pubAll(this.all(
        `SELECT o.*, c.name AS customer_name FROM orders o LEFT JOIN customers c ON c.id=o.customer_id
         WHERE o.deleted_at IS NULL ORDER BY o.created_at DESC LIMIT 10`)),
      recentTransactions: pubAll(this.all(
        'SELECT * FROM ledger_entries ORDER BY created_at DESC LIMIT 10')),
      dailySeries, notifications,
      business: this.business() ? pub(this.business()) : null,
    };
  }

  private reportRun(p: Params): { name: string; columns: string[]; rows: Row[]; totals: Record<string, number> } {
    const name = String(p.name ?? '').toLowerCase().replace(/_/g, '-');
    const { from, to } = this.range(p);
    // Track C advanced reports (src/main/reports.ts).
    const advanced = runAdvancedReport(
      { all: (sql, ...args) => this.all(sql, ...args),
        one: (sql, ...args) => this.one(sql, ...args) },
      name, p, from, to);
    if (advanced) return advanced;
    const mk = (columns: string[], rows: Row[], totalCols: string[] = []): { name: string; columns: string[]; rows: Row[]; totals: Record<string, number> } => {
      const totals: Record<string, number> = {};
      for (const c of totalCols) totals[c] = rows.reduce((s, r) => s + Number(r[c] ?? 0), 0);
      return { name, columns, rows, totals };
    };
    switch (name) {
      case 'sales': case 'daily-sales': case 'sales-by-day':
        return mk(['date', 'orders', 'revenue_paisa', 'cogs_paisa', 'gross_profit_paisa'],
          this.all(`SELECT date(delivered_at) AS date, COUNT(*) AS orders, SUM(total_paisa) AS revenue_paisa,
                    SUM(cogs_paisa) AS cogs_paisa, SUM(total_paisa-cogs_paisa) AS gross_profit_paisa
                    FROM orders WHERE revenue_recognized=1 AND date(delivered_at) BETWEEN ? AND ?
                    GROUP BY date(delivered_at) ORDER BY date`, from, to),
          ['orders', 'revenue_paisa', 'cogs_paisa', 'gross_profit_paisa']);
      case 'weekly-sales':
        return mk(['week', 'orders', 'revenue_paisa', 'cogs_paisa'],
          this.all(`SELECT strftime('%Y-W%W', delivered_at) AS week, COUNT(*) AS orders,
                    SUM(total_paisa) AS revenue_paisa, SUM(cogs_paisa) AS cogs_paisa
                    FROM orders WHERE revenue_recognized=1 AND date(delivered_at) BETWEEN ? AND ?
                    GROUP BY week ORDER BY week`, from, to), ['orders', 'revenue_paisa']);
      case 'monthly-sales':
        return mk(['month', 'orders', 'revenue_paisa', 'cogs_paisa'],
          this.all(`SELECT strftime('%Y-%m', delivered_at) AS month, COUNT(*) AS orders,
                    SUM(total_paisa) AS revenue_paisa, SUM(cogs_paisa) AS cogs_paisa
                    FROM orders WHERE revenue_recognized=1 AND date(delivered_at) BETWEEN ? AND ?
                    GROUP BY month ORDER BY month`, from, to), ['orders', 'revenue_paisa']);
      case 'yearly-sales':
        return mk(['year', 'orders', 'revenue_paisa', 'cogs_paisa'],
          this.all(`SELECT strftime('%Y', delivered_at) AS year, COUNT(*) AS orders,
                    SUM(total_paisa) AS revenue_paisa, SUM(cogs_paisa) AS cogs_paisa
                    FROM orders WHERE revenue_recognized=1 AND date(delivered_at) BETWEEN ? AND ?
                    GROUP BY year ORDER BY year`, from, to), ['orders', 'revenue_paisa']);
      case 'sales-by-product': case 'product-sales':
        return mk(['product_name', 'sku', 'category', 'orders', 'qty_sold', 'revenue_paisa',
            'cogs_paisa', 'gross_profit_paisa'],
          this.all(`SELECT oi.product_name, pr.sku, COALESCE(c.name,'Uncategorised') AS category,
                    COUNT(DISTINCT o.id) AS orders, SUM(oi.qty) AS qty_sold,
                    SUM(oi.total_paisa) AS revenue_paisa, SUM(oi.cogs_paisa) AS cogs_paisa,
                    SUM(oi.total_paisa - oi.cogs_paisa) AS gross_profit_paisa
                    FROM order_items oi JOIN orders o ON o.id=oi.order_id
                    LEFT JOIN products pr ON pr.id=oi.product_id
                    LEFT JOIN categories c ON c.id=pr.category_id
                    WHERE o.revenue_recognized=1 AND date(o.delivered_at) BETWEEN ? AND ?
                    GROUP BY oi.product_id, oi.product_name ORDER BY revenue_paisa DESC`, from, to),
          ['orders', 'qty_sold', 'revenue_paisa', 'cogs_paisa', 'gross_profit_paisa']);
      case 'sales-by-category': case 'category-sales':
        return mk(['category', 'orders', 'qty_sold', 'revenue_paisa', 'cogs_paisa', 'gross_profit_paisa'],
          this.all(`SELECT COALESCE(c.name,'Uncategorised') AS category,
                    COUNT(DISTINCT o.id) AS orders, SUM(oi.qty) AS qty_sold,
                    SUM(oi.total_paisa) AS revenue_paisa, SUM(oi.cogs_paisa) AS cogs_paisa,
                    SUM(oi.total_paisa - oi.cogs_paisa) AS gross_profit_paisa
                    FROM order_items oi
                    JOIN orders o ON o.id=oi.order_id LEFT JOIN products pr ON pr.id=oi.product_id
                    LEFT JOIN categories c ON c.id=pr.category_id
                    WHERE o.revenue_recognized=1 AND date(o.delivered_at) BETWEEN ? AND ?
                    GROUP BY category ORDER BY revenue_paisa DESC`, from, to),
          ['orders', 'qty_sold', 'revenue_paisa', 'cogs_paisa', 'gross_profit_paisa']);
      case 'purchases':
        return mk(['date', 'supplier_name', 'total_paisa', 'paid_paisa', 'due_paisa'],
          this.all(`SELECT pu.date, s.name AS supplier_name, pu.total_paisa, pu.paid_paisa,
                    (pu.total_paisa-pu.paid_paisa) AS due_paisa FROM purchases pu
                    LEFT JOIN suppliers s ON s.id=pu.supplier_id
                    WHERE pu.date BETWEEN ? AND ? ORDER BY pu.date`, from, to),
          ['total_paisa', 'paid_paisa', 'due_paisa']);
      case 'inventory': case 'stock':
        return mk(['name', 'sku', 'current_stock', 'reserved_stock', 'available_stock', 'min_stock', 'stock_value_paisa'],
          this.all(`SELECT pr.name, pr.sku, pr.current_stock, pr.reserved_stock,
                    (pr.current_stock-pr.reserved_stock) AS available_stock, pr.min_stock,
                    COALESCE((SELECT SUM(qty_remaining*unit_cost_paisa) FROM stock_layers WHERE product_id=pr.id),0) AS stock_value_paisa
                    FROM products pr WHERE pr.deleted_at IS NULL ORDER BY pr.name`),
          ['current_stock', 'stock_value_paisa']);
      case 'stock-movements': case 'stock-movement':
        return mk(['created_at', 'product_name', 'type', 'delta', 'reserved_delta', 'reason'],
          this.all(`SELECT m.created_at, pr.name AS product_name, m.type, m.delta, m.reserved_delta, m.reason
                    FROM stock_movements m JOIN products pr ON pr.id=m.product_id
                    WHERE date(m.created_at) BETWEEN ? AND ? ORDER BY m.created_at`, from, to));
      case 'customers':
        return mk(['name', 'phone', 'category', 'orders', 'total_value_paisa', 'due_paisa'],
          this.all(`SELECT c.name, c.phone, c.category, COUNT(o.id) AS orders,
                    COALESCE(SUM(o.total_paisa),0) AS total_value_paisa,
                    COALESCE(SUM(CASE WHEN o.status NOT IN ('cancelled','returned')
                      THEN ${ORDER_DUE_SQL} ELSE 0 END),0) AS due_paisa
                    FROM customers c LEFT JOIN orders o ON o.customer_id=c.id AND o.deleted_at IS NULL
                    WHERE c.deleted_at IS NULL GROUP BY c.id ORDER BY total_value_paisa DESC`),
          ['orders', 'total_value_paisa', 'due_paisa']);
      case 'suppliers':
        return mk(['name', 'phone', 'purchases', 'total_paisa', 'paid_paisa', 'due_paisa'],
          this.all(`SELECT s.name, s.phone, COUNT(pu.id) AS purchases,
                    COALESCE(SUM(pu.total_paisa),0) AS total_paisa, COALESCE(SUM(pu.paid_paisa),0) AS paid_paisa,
                    COALESCE(SUM(pu.total_paisa-pu.paid_paisa),0) AS due_paisa
                    FROM suppliers s LEFT JOIN purchases pu ON pu.supplier_id=s.id
                    WHERE s.deleted_at IS NULL GROUP BY s.id ORDER BY total_paisa DESC`),
          ['total_paisa', 'due_paisa']);
      case 'courier': case 'couriers':
        return mk(['courier_name', 'parcels', 'delivered', 'pending', 'returned', 'cod_paisa', 'settled_paisa', 'outstanding_paisa'],
          this.all(`SELECT COALESCE(cu.name,'—') AS courier_name, COUNT(s.id) AS parcels,
                    SUM(CASE WHEN s.status='delivered' THEN 1 ELSE 0 END) AS delivered,
                    SUM(CASE WHEN s.status IN ('pending','shipped','in_transit') THEN 1 ELSE 0 END) AS pending,
                    SUM(CASE WHEN s.status='returned' THEN 1 ELSE 0 END) AS returned,
                    COALESCE(SUM(s.cod_amount_paisa),0) AS cod_paisa,
                    COALESCE(SUM(s.settled_amount_paisa),0) AS settled_paisa,
                    COALESCE(SUM(CASE WHEN s.status='delivered' THEN s.cod_amount_paisa-s.settled_amount_paisa ELSE 0 END),0) AS outstanding_paisa
                    FROM shipments s LEFT JOIN couriers cu ON cu.id=s.courier_id
                    GROUP BY s.courier_id`),
          ['parcels', 'cod_paisa', 'outstanding_paisa']);
      case 'courier-pending': case 'cod':
        return mk(['order_code', 'courier_name', 'tracking_id', 'internal_tracking_id', 'cod_amount_paisa', 'settled_amount_paisa', 'outstanding_paisa', 'settlement_status'],
          this.all(`SELECT o.code AS order_code, cu.name AS courier_name, s.tracking_id,
                    COALESCE(s.internal_tracking_id, o.internal_tracking_id) AS internal_tracking_id,
                    s.cod_amount_paisa,
                    s.settled_amount_paisa, (s.cod_amount_paisa-s.settled_amount_paisa) AS outstanding_paisa,
                    s.settlement_status FROM shipments s JOIN orders o ON o.id=s.order_id
                    LEFT JOIN couriers cu ON cu.id=s.courier_id
                    WHERE s.status='delivered' AND s.settlement_status!='settled' ORDER BY s.created_at`),
          ['cod_amount_paisa', 'outstanding_paisa']);
      case 'advance-payments': case 'advances':
        return mk(['date', 'order_code', 'method', 'amount_paisa'],
          this.all(`SELECT p.date, o.code AS order_code, p.method, p.amount_paisa FROM payments p
                    LEFT JOIN orders o ON o.id=p.order_id
                    WHERE p.direction='in' AND p.party_type='customer' AND p.method != 'exchange_credit' AND p.date BETWEEN ? AND ?
                    ORDER BY p.date`, from, to), ['amount_paisa']);
      case 'expenses': case 'expense':
        return mk(['date', 'category_name', 'amount_paisa', 'method', 'note'],
          this.all(`SELECT e.date, c.name AS category_name, e.amount_paisa, e.method, e.note
                    FROM expenses e LEFT JOIN expense_categories c ON c.id=e.category_id
                    WHERE e.deleted_at IS NULL AND e.date BETWEEN ? AND ? ORDER BY e.date`, from, to),
          ['amount_paisa']);
      case 'income':
        return mk(['date', 'category_name', 'amount_paisa', 'method', 'note'],
          this.all(`SELECT e.date, c.name AS category_name, e.amount_paisa, e.method, e.note
                    FROM income e LEFT JOIN income_categories c ON c.id=e.category_id
                    WHERE e.deleted_at IS NULL AND e.date BETWEEN ? AND ? ORDER BY e.date`, from, to),
          ['amount_paisa']);
      case 'profit-loss': case 'pnl': case 'profit': {
        const fin = this.financials(from, to);
        const rows = [
          { item: 'Sales revenue (delivered, net of returns)', amount_paisa: fin.revenue },
          { item: 'Cost of goods sold (FIFO)', amount_paisa: -fin.cogs },
          { item: 'Gross profit', amount_paisa: fin.grossProfit },
          { item: 'Operating expenses (incl. courier charges, damage)', amount_paisa: -fin.expenses },
          { item: 'Other income', amount_paisa: fin.otherIncome },
          { item: 'Net profit', amount_paisa: fin.netProfit },
        ];
        return mk(['item', 'amount_paisa'], rows, []);
      }
      case 'cash-flow': case 'cashflow':
        return mk(['date', 'cash_in_paisa', 'cash_out_paisa', 'net_paisa'],
          this.all(`SELECT date,
                    SUM(CASE WHEN direction='in' THEN amount_paisa ELSE 0 END) AS cash_in_paisa,
                    SUM(CASE WHEN direction='out' THEN amount_paisa ELSE 0 END) AS cash_out_paisa,
                    SUM(CASE WHEN direction='in' THEN amount_paisa ELSE -amount_paisa END) AS net_paisa
                    FROM ledger_entries WHERE date BETWEEN ? AND ? GROUP BY date ORDER BY date`, from, to),
          ['cash_in_paisa', 'cash_out_paisa', 'net_paisa']);
      case 'customer-due':
        return mk(['name', 'phone', 'due_paisa'],
          this.all(`SELECT c.name, c.phone, SUM(${ORDER_DUE_SQL}) AS due_paisa
                    FROM orders o JOIN customers c ON c.id=o.customer_id
                    WHERE o.deleted_at IS NULL AND o.status NOT IN ('cancelled','returned')
                    GROUP BY c.id HAVING due_paisa > 0 ORDER BY due_paisa DESC`), ['due_paisa']);
      case 'supplier-due':
        return mk(['name', 'phone', 'due_paisa'],
          this.all(`SELECT s.name, s.phone, SUM(pu.total_paisa-pu.paid_paisa) AS due_paisa
                    FROM purchases pu JOIN suppliers s ON s.id=pu.supplier_id
                    GROUP BY s.id HAVING due_paisa > 0 ORDER BY due_paisa DESC`), ['due_paisa']);
      case 'returns': case 'refunds':
        return mk(['date', 'order_code', 'type', 'value_paisa', 'refund_paisa', 'reason'],
          this.all(`SELECT r.date, o.code AS order_code, r.type, r.value_paisa, r.refund_paisa, r.reason
                    FROM returns r JOIN orders o ON o.id=r.order_id
                    WHERE r.date BETWEEN ? AND ? ORDER BY r.date`, from, to),
          ['value_paisa', 'refund_paisa']);
      case 'user-activity': case 'employee-activity':
        return mk(['username', 'action', 'count', 'last_at'],
          this.all(`SELECT u.username, a.action, COUNT(*) AS count, MAX(a.created_at) AS last_at
                    FROM audit_log a LEFT JOIN users u ON u.id=a.user_id
                    WHERE date(a.created_at) BETWEEN ? AND ? GROUP BY a.user_id, a.action
                    ORDER BY count DESC`, from, to), ['count']);
      default:
        throw new ApiError(`Unknown report: ${name}. Available: sales, weekly-sales, monthly-sales, yearly-sales, ` +
          'sales-by-product, sales-by-category, purchases, inventory, stock-movements, customers, suppliers, ' +
          'courier, courier-pending, cod, advance-payments, expenses, income, profit-loss, cash-flow, ' +
          'customer-due, supplier-due, returns, refunds, user-activity, ' +
          ADVANCED_REPORT_NAMES.join(', '));
    }
  }

  // ---------- users / roles / settings ----------
  // SECURITY (H4): privilege-escalation guards. Only an Owner (is_owner flag)
  // may create/edit/delete Owner accounts or the Owner role; a non-Owner can
  // never grant a role/permissions beyond their own, edit a user/role that
  // outranks them, change their own role, or reset another user's password
  // without users.manage.
  private isOwnerActor(actor: Row): boolean { return Number(actor.role_is_owner) === 1; }
  private parsePermissions(raw: unknown): Record<string, string[]> {
    let obj: unknown = raw;
    if (typeof raw === 'string') {
      try { obj = JSON.parse(raw); } catch { throw new ApiError('Permissions must be valid JSON.'); }
    }
    if (Array.isArray(obj)) {
      // Legacy stored form: ["module:action", ...]
      const legacy: Record<string, string[]> = {};
      for (const entry of obj) {
        const [module, action] = String(entry).split(':');
        if (!(MODULES as readonly string[]).includes(module) ||
            !(ACTIONS as readonly string[]).includes(action)) {
          throw new ApiError(`Unknown permission: ${String(entry)}`);
        }
        (legacy[module] ??= []).push(action);
      }
      return legacy;
    }
    if (!obj || typeof obj !== 'object') {
      throw new ApiError('Permissions must be an object of module -> actions.');
    }
    const out: Record<string, string[]> = {};
    for (const [module, actions] of Object.entries(obj as Record<string, unknown>)) {
      if (!(MODULES as readonly string[]).includes(module)) {
        throw new ApiError(`Unknown permission module: ${module}`);
      }
      const list = Array.isArray(actions) ? actions
        : (actions && typeof actions === 'object'
          ? Object.entries(actions as Record<string, unknown>).filter(([, v]) => v === true).map(([k]) => k)
          : null);
      if (!list) throw new ApiError(`Permissions for ${module} must be a list of actions.`);
      for (const a of list) {
        if (typeof a !== 'string' || !(ACTIONS as readonly string[]).includes(a)) {
          throw new ApiError(`Unknown permission action: ${module}.${String(a)}`);
        }
      }
      out[module] = [...new Set(list as string[])];
    }
    return out;
  }
  /** True when every permission in `perms` is also held by the actor. */
  private permsWithinActor(actor: Row, perms: Record<string, string[]>): boolean {
    if (this.isOwnerActor(actor)) return true;
    let actorPerms: Record<string, string[]>;
    try { actorPerms = this.parsePermissions(actor.permissions); } catch { return false; }
    return Object.entries(perms).every(([module, actions]) =>
      actions.every((action) => action === 'manage'
        // hasPermission treats manage as a wildcard; require the literal grant.
        ? (actorPerms[module] ?? []).includes('manage')
        : hasPermission(actor.permissions, module, action)));
  }
  private assertCanGrantRole(actor: Row, role: Row): void {
    if (Number(role.is_owner) === 1 && !this.isOwnerActor(actor)) {
      throw new ApiError('Only the Owner can assign the Owner role.', 'FORBIDDEN');
    }
    if (!this.permsWithinActor(actor, this.parsePermissions(role.permissions))) {
      throw new ApiError('You cannot assign a role with permissions beyond your own.', 'FORBIDDEN');
    }
  }
  private roleByRef(data: Params): Row {
    const role = data.roleId
      ? this.one('SELECT * FROM roles WHERE id=?', data.roleId)
      : this.one('SELECT * FROM roles WHERE name=?', optString(data.roleName) ?? 'Sales Executive');
    if (!role) throw new ApiError('Role not found');
    return role;
  }
  private userCreate(p: Params, actor: Row): unknown {
    const data = (p.data ?? p) as Params;
    const username = reqString(data.username, 'username').toLowerCase();
    const password = reqString(data.password, 'password');
    assertPasswordPolicy(password);
    const role = this.roleByRef(data);
    this.assertCanGrantRole(actor, role);
    const userId = id();
    try {
      this.run('INSERT INTO users(id,username,password_hash,name,role_id,active,created_at) VALUES(?,?,?,?,?,1,?)',
        userId, username, hashPassword(password), optString(data.name) ?? username, role.id, nowIso());
    } catch { throw new ApiError('Username already exists'); }
    return { id: userId, username, name: optString(data.name) ?? username, roleId: role.id, roleName: role.name };
  }
  private userUpdate(p: Params, actor: Row): unknown {
    const userId = reqString(p.id, 'id');
    const data = (p.data ?? p) as Params;
    const existing = this.one(
      `SELECT u.*, r.name AS role_name, r.permissions AS role_permissions, r.is_owner AS role_is_owner
       FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=? AND u.deleted_at IS NULL`, userId);
    if (!existing) throw new ApiError('User not found');
    const actorIsOwner = this.isOwnerActor(actor);
    if (Number(existing.role_is_owner) === 1 && !actorIsOwner) {
      throw new ApiError('Only the Owner can edit an Owner account.', 'FORBIDDEN');
    }
    if (!actorIsOwner && userId !== actor.id &&
        !this.permsWithinActor(actor, this.parsePermissions(existing.role_permissions))) {
      throw new ApiError('You cannot edit a user whose role has permissions beyond your own.', 'FORBIDDEN');
    }
    if (data.roleId || optString(data.roleName)) {
      if (!actorIsOwner && userId === actor.id) {
        throw new ApiError('You cannot change your own role.', 'FORBIDDEN');
      }
      const role = this.roleByRef(data);
      this.assertCanGrantRole(actor, role);
      this.run('UPDATE users SET role_id=? WHERE id=?', role.id, userId);
    }
    if (data.password) {
      if (userId === actor.id && !actorIsOwner) {
        throw new ApiError('Use Change Password to change your own password.', 'FORBIDDEN');
      }
      if (userId !== actor.id && !actorIsOwner && !hasPermission(actor.permissions, 'users', 'manage')) {
        throw new ApiError('Only the Owner or a user manager can reset another user\'s password.', 'FORBIDDEN');
      }
      assertPasswordPolicy(String(data.password));
      this.run('UPDATE users SET password_hash=? WHERE id=?', hashPassword(String(data.password)), userId);
      this.run('DELETE FROM sessions WHERE user_id=?', userId);
      this.run('DELETE FROM login_attempts WHERE username = ?', existing.username);
    }
    if (data.name !== undefined) this.run('UPDATE users SET name=? WHERE id=?', optString(data.name) ?? existing.name, userId);
    if (data.active !== undefined) {
      if (!actorIsOwner && userId === actor.id && !data.active) {
        throw new ApiError('You cannot disable your own account.', 'FORBIDDEN');
      }
      this.run('UPDATE users SET active=? WHERE id=?', data.active ? 1 : 0, userId);
      if (!data.active) this.run('DELETE FROM sessions WHERE user_id=?', userId);
    }
    const row = this.one(`SELECT u.id,u.username,u.name,u.role_id,u.active,r.name AS role_name
                          FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=?`, userId);
    return pub(row);
  }
  private userDelete(p: Params, actor: Row): unknown {
    const userId = reqString(p.id, 'id');
    if (userId === actor.id) throw new ApiError('You cannot delete your own account.');
    const target = this.one(
      `SELECT u.*, r.name AS role_name, r.permissions AS role_permissions, r.is_owner AS role_is_owner
       FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=? AND u.deleted_at IS NULL`, userId);
    if (!target) throw new ApiError('User not found');
    if (Number(target.role_is_owner) === 1) {
      if (!this.isOwnerActor(actor)) {
        throw new ApiError('Only the Owner can delete an Owner account.', 'FORBIDDEN');
      }
      const owners = this.one(`SELECT COUNT(*) AS n FROM users u JOIN roles r ON r.id=u.role_id
                               WHERE r.is_owner=1 AND u.deleted_at IS NULL AND u.active=1`) as Row;
      if (Number(owners.n) <= 1) throw new ApiError('Cannot delete the last Owner account.');
    } else if (!this.permsWithinActor(actor, this.parsePermissions(target.role_permissions))) {
      throw new ApiError('You cannot delete a user whose role has permissions beyond your own.', 'FORBIDDEN');
    }
    this.run('UPDATE users SET deleted_at=?, active=0 WHERE id=?', nowIso(), userId);
    this.run('DELETE FROM sessions WHERE user_id=?', userId);
    return { ok: true, id: userId };
  }
  private roleUpsert(p: Params, create: boolean, actor: Row): unknown {
    const data = (p.data ?? p) as Params;
    const name = optString(data.name);
    if (name && name.toLowerCase() === 'owner') {
      throw new ApiError('The name "Owner" is reserved for the system Owner role.', 'FORBIDDEN');
    }
    if (create) {
      const perms = this.parsePermissions(data.permissions ?? {});
      if (!this.permsWithinActor(actor, perms)) {
        throw new ApiError('You cannot create a role with permissions beyond your own.', 'FORBIDDEN');
      }
      const roleId = id();
      try {
        this.run('INSERT INTO roles(id,name,permissions,is_system,is_owner,created_at) VALUES(?,?,?,0,0,?)',
          roleId, reqString(data.name, 'name'), JSON.stringify(perms), nowIso());
      } catch { throw new ApiError('A role with this name already exists'); }
      return pub(this.one('SELECT * FROM roles WHERE id=?', roleId));
    }
    const roleId = reqString(p.id, 'id');
    const existing = this.one('SELECT * FROM roles WHERE id=?', roleId);
    if (!existing) throw new ApiError('Role not found');
    if (Number(existing.is_owner) === 1) {
      throw new ApiError('The Owner role always has full permissions and cannot be edited.', 'FORBIDDEN');
    }
    if (!this.permsWithinActor(actor, this.parsePermissions(existing.permissions))) {
      throw new ApiError('You cannot edit a role with permissions beyond your own.', 'FORBIDDEN');
    }
    let permissions = String(existing.permissions);
    if (data.permissions !== undefined) {
      const perms = this.parsePermissions(data.permissions);
      if (!this.permsWithinActor(actor, perms)) {
        throw new ApiError('You cannot grant permissions beyond your own.', 'FORBIDDEN');
      }
      permissions = JSON.stringify(perms);
    }
    this.run('UPDATE roles SET name=?, permissions=? WHERE id=?',
      name ?? existing.name, permissions, roleId);
    return pub(this.one('SELECT * FROM roles WHERE id=?', roleId));
  }
  private roleDelete(p: Params, actor: Row): unknown {
    const roleId = reqString(p.id, 'id');
    const role = this.one('SELECT * FROM roles WHERE id=?', roleId);
    if (!role) throw new ApiError('Role not found');
    if (role.is_system || Number(role.is_owner) === 1) {
      throw new ApiError('System roles cannot be deleted.');
    }
    if (!this.permsWithinActor(actor, this.parsePermissions(role.permissions))) {
      throw new ApiError('You cannot delete a role with permissions beyond your own.', 'FORBIDDEN');
    }
    const inUse = this.one('SELECT COUNT(*) AS n FROM users WHERE role_id=? AND deleted_at IS NULL', roleId) as Row;
    if (Number(inUse.n) > 0) throw new ApiError('Role is assigned to users and cannot be deleted.');
    this.run('DELETE FROM roles WHERE id=?', roleId);
    return { ok: true, id: roleId };
  }
  // SECURITY (M1): only these keys may be written via settings.update.
  // Licensing state (license_key/license_payload/bound_business_id), sequence
  // counters, LAN host port and internal auto-backup bookkeeping are never
  // writable through the API, and arbitrary keys are rejected outright.
  private static readonly WRITABLE_SETTINGS = new Set([
    'currency', 'currencySymbol', 'dateFormat', 'timeFormat', 'decimalPrecision',
    'theme', 'printHeader', 'printFooter', 'headerText', 'footerText',
    'returnPolicy', 'printFontSize', 'printAlignment', 'printMarginMm',
    'thermalWidth', 'lowStockThreshold', 'backupDir', 'autoBackup',
    // Track C/E1: UI language persistence + invoice template variant.
    'language', 'invoiceTemplate',
    'autoBackupIntervalHours', 'autoBackupKeep',
    // Business-profile fields (also mirrored onto the businesses row):
    'businessName', 'name', 'ownerName', 'phone', 'email', 'website', 'logo', 'address',
  ]);
  private settingsGet(): unknown {
    const out: Row = {};
    for (const r of this.all('SELECT key, value FROM settings')) {
      // Only allowlisted keys are exposed (never license/internal state).
      if (!ZorvianService.WRITABLE_SETTINGS.has(String(r.key))) continue;
      try { out[String(r.key)] = JSON.parse(String(r.value)); } catch { out[String(r.key)] = r.value; }
    }
    out.business = this.business() ? pub(this.business()) : null;
    // Track D: current business logo as a data URL (null when unset).
    out.logoDataUrl = readLogoDataUrl(this.brandingDeps());
    return out;
  }
  // Track D (branding): dependencies for src/main/branding.ts.
  private brandingDeps(): BrandingDeps {
    return {
      dataDir: this.opts.dataDir,
      getSetting: (k) => this.setting(k),
      setSetting: (k, v) => this.setSetting(k, v),
      deleteSetting: (k) => this.run('DELETE FROM settings WHERE key = ?', k),
      getLegacyLogo: () => {
        const biz = this.business();
        return (biz?.logo as string | null) ?? this.settingJson<string | null>('logo', null);
      },
      clearLegacyLogo: () => {
        this.run("DELETE FROM settings WHERE key = 'logo'");
        this.run('UPDATE businesses SET logo = NULL');
      },
    };
  }
  private settingsUpdate(p: Params): unknown {
    const data = (p.data ?? p) as Params;
    // FIFO is the only valuation method implemented; refuse to store a
    // setting that would advertise behaviour the core does not have.
    if (data.valuationMethod !== undefined && data.valuationMethod !== 'fifo') {
      throw new ApiError('Only FIFO inventory valuation is supported.');
    }
    for (const k of Object.keys(data)) {
      if (['_token', '_idem', 'business', 'valuationMethod'].includes(k)) continue;
      if (!ZorvianService.WRITABLE_SETTINGS.has(k)) {
        throw new ApiError(`Setting is not writable: ${k}`, 'FORBIDDEN');
      }
    }
    if (data.autoBackupIntervalHours !== undefined &&
        !(typeof data.autoBackupIntervalHours === 'number' && data.autoBackupIntervalHours > 0)) {
      throw new ApiError('autoBackupIntervalHours must be a positive number');
    }
    if (data.autoBackupKeep !== undefined &&
        !(Number.isInteger(data.autoBackupKeep) && (data.autoBackupKeep as number) >= 1)) {
      throw new ApiError('autoBackupKeep must be a positive integer');
    }
    if (data.backupDir !== undefined && typeof data.backupDir !== 'string') {
      throw new ApiError('backupDir must be a string');
    }
    if (data.autoBackup !== undefined && typeof data.autoBackup !== 'boolean') {
      throw new ApiError('autoBackup must be a boolean');
    }
    if (data.language !== undefined && !['en', 'bn'].includes(String(data.language))) {
      throw new ApiError("language must be 'en' or 'bn'");
    }
    if (data.invoiceTemplate !== undefined &&
        !['standard', 'compact'].includes(String(data.invoiceTemplate))) {
      throw new ApiError("invoiceTemplate must be 'standard' or 'compact'");
    }
    tx(this.db, () => {
      for (const [k, v] of Object.entries(data)) {
        if (!ZorvianService.WRITABLE_SETTINGS.has(k)) continue;
        this.setSetting(k, JSON.stringify(v));
      }
      const biz = (data.business ?? data) as Params;
      const existing = this.business();
      if (existing && (biz.businessName || biz.name || biz.phone !== undefined || biz.address !== undefined ||
          biz.email !== undefined || biz.logo !== undefined || biz.ownerName !== undefined)) {
        this.run(`UPDATE businesses SET name=?, owner_name=?, phone=?, email=?, address=?, logo=?, updated_at=? WHERE id=?`,
          optString(biz.businessName ?? biz.name) ?? existing.name,
          optString(biz.ownerName) ?? existing.owner_name,
          biz.phone !== undefined ? optString(biz.phone) : existing.phone,
          biz.email !== undefined ? optString(biz.email) : existing.email,
          biz.address !== undefined ? optString(biz.address) : existing.address,
          biz.logo !== undefined ? optString(biz.logo) : existing.logo,
          nowIso(), existing.id);
      }
    });
    // Enabling auto-backup takes effect immediately if a run is due
    // (failures are captured inside, never thrown to the caller).
    if (this.settingJson<boolean>('autoBackup', false)) this.runAutoBackupIfDue();
    return this.settingsGet();
  }

  // ---------- backup / restore ----------
  private backupDir(): string {
    const configured = this.settingJson<string>('backupDir', '');
    return configured && configured.trim() ? configured.trim()
      : path.join(this.opts.dataDir, 'backups');
  }
  /** Remove live credentials from a backup copy and VACUUM so the deleted
   *  pages (session tokens, cached responses, login state) are not merely
   *  marked free but physically gone from the file (SECURITY_REVIEW H5). */
  private purgeSecretsFromBackupFile(file: string): void {
    const copy = new DatabaseSync(file);
    try {
      const tables = new Set((copy.prepare(
        "SELECT name FROM sqlite_master WHERE type='table'").all() as Row[])
        .map((r) => String(r.name)));
      for (const t of ['sessions', 'idempotency_keys', 'login_attempts']) {
        if (tables.has(t)) copy.exec(`DELETE FROM ${t}`);
      }
      copy.exec('VACUUM');
    } finally { copy.close(); }
  }

  /** Create one verified backup file. Throws on failure. */
  private createBackup(dir: string, prefix: string): Row {
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    let file = path.join(dir, `${prefix}-${stamp}.db`);
    for (let n = 1; fs.existsSync(file); n++) {
      file = path.join(dir, `${prefix}-${stamp}-${n}.db`);
    }
    this.db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    try {
      this.purgeSecretsFromBackupFile(file);
    } catch (err) {
      try { fs.rmSync(file); } catch { /* ignore */ }
      throw err;
    }
    const check = this.verifyBackupFile(file);
    const sha = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    const size = fs.statSync(file).size;
    const backupId = id();
    this.run('INSERT INTO backups(id,path,size_bytes,sha256,verified,created_at) VALUES(?,?,?,?,?,?)',
      backupId, file, size, sha, check.ok ? 1 : 0, nowIso());
    if (!check.ok) throw new ApiError(`Backup created but integrity check failed: ${check.detail}`);
    return { id: backupId, path: file, sizeBytes: size, sha256: sha, verified: true };
  }
  private backupCreate(p: Params, ctx: DispatchContext = {}): unknown {
    // SECURITY (H5): backups are host-local only. A LAN caller must not be
    // able to write a full database copy to an arbitrary host directory.
    // (lan.ts also blocklists backup.create; this is defence in depth.)
    if (ctx.viaLan) {
      throw new ApiError('Backups can only be created on the host PC itself.', 'FORBIDDEN');
    }
    return this.createBackup(optString(p.dir) ?? this.backupDir(), 'zorvian-backup');
  }

  /**
   * Delete all but the newest `keep` automatic backups in `dir`.
   * Only files this app created as auto-backups (zorvian-auto-backup-*.db)
   * are ever touched; manual backups and unrelated files are preserved.
   * Returns the deleted file paths.
   */
  rotateAutoBackups(dir: string, keep: number): string[] {
    const keepN = Math.max(1, Math.min(365, Math.floor(keep) || 14));
    let names: string[];
    try { names = fs.readdirSync(dir); } catch { return []; }
    const autos = names
      .filter((n) => /^zorvian-auto-backup-.*\.db$/.test(n))
      .map((n) => {
        const full = path.join(dir, n);
        let mtime = 0;
        try { mtime = fs.statSync(full).mtimeMs; } catch { /* vanished */ }
        return { name: n, full, mtime };
      })
      .sort((a, b) => b.mtime - a.mtime || b.name.localeCompare(a.name));
    const deleted: string[] = [];
    for (const old of autos.slice(keepN)) {
      try {
        fs.rmSync(old.full);
        this.run('DELETE FROM backups WHERE path = ?', old.full);
        deleted.push(old.full);
      } catch { /* a locked/vanished file must not break rotation */ }
    }
    return deleted;
  }

  /**
   * Run a scheduled backup if enabled and due. Never throws: failures are
   * audited and surfaced as a dashboard notification instead of crashing
   * the app. LAN clients never auto-backup (the host owns the database).
   */
  runAutoBackupIfDue(now: Date = new Date()): Row {
    if (this.demo) return { ran: false, reason: 'demo-read-only' };
    if (this.autoBackupRunning) return { ran: false, reason: 'already-running' };
    if (this.mode === 'client') return { ran: false, reason: 'lan-client' };
    if (!this.business()) return { ran: false, reason: 'not-set-up' };
    if (!this.settingJson<boolean>('autoBackup', false)) return { ran: false, reason: 'disabled' };
    const minutesSetting = this.settingJson<number | null>('autoBackupIntervalMinutes', null);
    const intervalMs = minutesSetting && minutesSetting > 0
      ? Math.max(1, minutesSetting) * 60_000
      : Math.max(0.01, this.settingJson<number>('autoBackupIntervalHours', 24) || 24) * 3600_000;
    const lastRun = this.settingJson<string | null>('autoBackupLastRunAt', null);
    if (lastRun && now.getTime() - new Date(lastRun).getTime() < intervalMs) {
      return { ran: false, reason: 'not-due' };
    }
    this.autoBackupRunning = true;
    try {
      const dir = this.backupDir();
      const backup = this.createBackup(dir, 'zorvian-auto-backup');
      const keep = this.settingJson<number>('autoBackupKeep', 14);
      const deleted = this.rotateAutoBackups(dir, keep);
      this.setSetting('autoBackupLastRunAt', JSON.stringify(now.toISOString()));
      this.run("DELETE FROM settings WHERE key = 'autoBackupLastError'");
      this.audit(null, 'backup.auto', 'backup', String(backup.id),
        { path: backup.path, rotated: deleted.length });
      return { ran: true, path: backup.path, rotated: deleted.length };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      try {
        this.setSetting('autoBackupLastError',
          JSON.stringify({ at: now.toISOString(), message }));
      } catch { /* DB itself may be the problem; audit below is best-effort */ }
      this.audit(null, 'backup.auto.failed', 'backup', undefined, { message });
      return { ran: false, reason: 'failed', error: message };
    } finally {
      this.autoBackupRunning = false;
    }
  }

  /** Start the periodic auto-backup check (settings are re-read each tick,
   *  so enabling/disabling in Settings takes effect without a restart). */
  startAutoBackup(checkIntervalMs = 60_000): void {
    if (this.demo || this.autoBackupTimer) return;
    const tick = (): void => {
      try { this.runAutoBackupIfDue(); } catch { /* runAutoBackupIfDue never throws; belt and braces */ }
    };
    tick();
    this.autoBackupTimer = setInterval(tick, Math.max(1000, checkIntervalMs));
    this.autoBackupTimer.unref?.();
  }
  stopAutoBackup(): void {
    if (this.autoBackupTimer) { clearInterval(this.autoBackupTimer); this.autoBackupTimer = null; }
  }

  /** Core tables every Zorvian database (schema v1+) must contain. */
  private static readonly REQUIRED_TABLES = [
    'businesses', 'settings', 'roles', 'users', 'sessions', 'categories',
    'suppliers', 'products', 'product_variants', 'product_images',
    'stock_layers', 'stock_movements', 'customers', 'accounts', 'purchases',
    'purchase_items', 'couriers', 'orders', 'order_items',
    'order_status_history', 'payments', 'ledger_entries', 'expense_categories',
    'income_categories', 'expenses', 'income', 'shipments', 'settlements',
    'settlement_items', 'returns', 'return_items', 'employees', 'notes',
    'audit_log', 'backups', 'idempotency_keys',
  ];
  private verifyBackupFile(file: string): { ok: boolean; detail: string } {
    if (!fs.existsSync(file)) return { ok: false, detail: 'File does not exist' };
    let db: DatabaseSync | null = null;
    try {
      db = new DatabaseSync(file, { readOnly: true });
      const integrity = db.prepare('PRAGMA integrity_check').get() as Row;
      const result = String(Object.values(integrity)[0]);
      if (result !== 'ok') return { ok: false, detail: `integrity_check: ${result}` };
      const version = Number((db.prepare('PRAGMA user_version').get() as Row).user_version);
      if (version < 1 || version > SCHEMA_VERSION) {
        return { ok: false, detail: `Backup schema v${version} is not supported by this app (v${SCHEMA_VERSION})` };
      }
      // SECURITY (H6): require the full Zorvian schema, not just `orders`.
      const tables = new Set((db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table'").all() as Row[])
        .map((r) => String(r.name)));
      const missing = ZorvianService.REQUIRED_TABLES.filter((t) => !tables.has(t));
      if (missing.length) {
        return { ok: false, detail: `Not a Zorvian database (missing tables: ${missing.join(', ')})` };
      }
      return { ok: true, detail: 'ok' };
    } catch (err) {
      return { ok: false, detail: err instanceof Error ? err.message : String(err) };
    } finally { try { db?.close(); } catch { /* ignore */ } }
  }
  private backupRestore(p: Params): unknown {
    const file = reqString(p.path, 'path');
    if (p.confirm !== true) throw new ApiError('Restore replaces current data. Pass confirm: true to proceed.', 'CONFIRM_REQUIRED');
    const check = this.verifyBackupFile(file);
    if (!check.ok) throw new ApiError(`Backup verification failed: ${check.detail}`);

    // SECURITY (H6): if this file is a backup we recorded, its SHA-256 must
    // still match the record — a tampered/replaced file is refused.
    const resolved = path.resolve(file);
    const known = this.all('SELECT path, sha256 FROM backups WHERE sha256 IS NOT NULL')
      .find((r) => path.resolve(String(r.path)) === resolved);
    if (known) {
      const actual = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
      if (actual !== String(known.sha256)) {
        throw new ApiError('Backup verification failed: file contents do not match the recorded SHA-256 checksum. The file may have been modified.');
      }
    }
    // A backup of a different business must not silently replace this one.
    const boundBusinessId = this.setting('bound_business_id');
    const currentBusiness = this.business();
    const expectedBusinessId = boundBusinessId ?? (currentBusiness ? String(currentBusiness.id) : null);
    if (expectedBusinessId) {
      const probe = new DatabaseSync(file, { readOnly: true });
      let backupBusinessId: string | null = null;
      try {
        const row = probe.prepare('SELECT id FROM businesses LIMIT 1').get() as Row | undefined;
        backupBusinessId = row ? String(row.id) : null;
      } finally { probe.close(); }
      if (backupBusinessId && backupBusinessId !== expectedBusinessId) {
        throw new ApiError('Backup verification failed: this backup belongs to a different business.');
      }
    }
    // Preserve this installation's licensing binding across the restore so a
    // crafted database cannot reset/replace it.
    const preservedLicense: Record<string, string | null> = {
      license_key: this.setting('license_key'),
      license_payload: this.setting('license_payload'),
      bound_business_id: boundBusinessId,
    };

    // Safety copy of the current database before replacing it.
    const safetyDir = path.join(this.opts.dataDir, 'backups');
    fs.mkdirSync(safetyDir, { recursive: true });
    const safety = path.join(safetyDir, `pre-restore-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
    this.db.exec(`VACUUM INTO '${safety.replace(/'/g, "''")}'`);
    try { this.purgeSecretsFromBackupFile(safety); } catch { /* safety copy still usable */ }

    // Stage the restored DB beside the live one, verify the staged copy,
    // then atomically rename it into place. Any failure rolls back to the
    // safety copy (H6).
    const staged = `${this.opts.dbPath}.restore-tmp-${id()}`;
    fs.copyFileSync(file, staged);
    const stagedCheck = this.verifyBackupFile(staged);
    if (!stagedCheck.ok) {
      try { fs.rmSync(staged); } catch { /* ignore */ }
      throw new ApiError(`Backup verification failed: ${stagedCheck.detail}`);
    }
    this.db.close();
    try {
      fs.renameSync(staged, this.opts.dbPath);
      for (const suffix of ['-wal', '-shm']) {
        const side = this.opts.dbPath + suffix;
        if (fs.existsSync(side)) fs.rmSync(side);
      }
      this.db = openDatabase(this.opts.dbPath);
      // Never resurrect sessions/idempotency entries planted in the backup,
      // and re-apply this installation's licensing binding.
      this.run('DELETE FROM sessions');
      this.run('DELETE FROM idempotency_keys');
      try { this.run('DELETE FROM login_attempts'); } catch { /* pre-v2 backup migrated on open */ }
      for (const [k, v] of Object.entries(preservedLicense)) {
        if (v !== null) this.setSetting(k, v);
        else this.run('DELETE FROM settings WHERE key = ?', k);
      }
    } catch (err) {
      // Roll back to the safety copy.
      try { this.db.close(); } catch { /* may not be open */ }
      try {
        fs.copyFileSync(safety, this.opts.dbPath);
        for (const suffix of ['-wal', '-shm']) {
          const side = this.opts.dbPath + suffix;
          if (fs.existsSync(side)) fs.rmSync(side);
        }
      } catch { /* nothing more we can do; surface original error */ }
      this.db = openDatabase(this.opts.dbPath);
      throw new ApiError(
        `Restore failed and the previous database was rolled back: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      try { if (fs.existsSync(staged)) fs.rmSync(staged); } catch { /* ignore */ }
    }
    this.audit(null, 'backup.restore', 'backup', undefined, { from: file, safetyCopy: safety });
    // Sidecar audit that survives the restore itself (the DB audit log is
    // rolled back to the backup's state).
    try {
      fs.appendFileSync(path.join(this.opts.dataDir, 'restore-audit.log'),
        JSON.stringify({ at: nowIso(), action: 'backup.restore', from: file, safetyCopy: safety }) + '\n');
    } catch { /* best effort */ }
    return { ok: true, restoredFrom: file, safetyCopy: safety };
  }

  // ---------- LAN ----------
  private async lanStart(p: Params): Promise<unknown> {
    const port = intField(p.port, 'port', 47821);
    if (this.lanHost) await this.lanHost.stop();
    this.lanHost = new LanHost((method, params, remote) => this.dispatchFromLan(method, params, remote));
    const actual = await this.lanHost.start(port);
    this.mode = 'host';
    this.setSetting('lan_host_port', String(actual));
    return { ...this.lanStatus(), port: actual };
  }
  private async lanStop(): Promise<unknown> {
    if (this.lanHost) { await this.lanHost.stop(); this.lanHost = null; }
    if (this.mode === 'host') this.mode = 'standalone';
    return this.lanStatus();
  }
  private async lanConnect(p: Params): Promise<unknown> {
    let url = reqString(p.url, 'url').replace(/\/+$/, '');
    if (!/^https?:\/\//.test(url)) url = `http://${url}`;
    let res: Response;
    try {
      res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(5000) });
    } catch { throw new ApiError(`Cannot reach host at ${url}. Check the host PC, port and firewall.`, 'HOST_UNREACHABLE'); }
    if (!res.ok) throw new ApiError(`Host at ${url} responded with HTTP ${res.status}`);
    const info = (await res.json()) as Row;
    if (info.app !== 'zorvian') throw new ApiError('That address is not a Zorvian LAN host.');
    this.hostUrl = url;
    this.mode = 'client';
    return { ...this.lanStatus(), host: info };
  }
  private lanStatus(): Row {
    return { mode: this.mode, hostUrl: this.hostUrl,
      hostPort: this.lanHost?.port ?? null, hosting: !!this.lanHost,
      demo: this.demo, readOnly: this.demo };
  }

  // ---------- order timeline & export pack (Track C) ----------
  /** Chronological merged event stream for one order: creation, status
   *  changes, payments (incl. courier COD settlements), shipments,
   *  returns/exchanges and audit entries that reference the order. */
  private orderTimeline(orderId: string): unknown {
    const order = this.orderRow(orderId);
    interface Event { at: string; type: string; title: string; detail?: string | null;
      amountPaisa?: number; status?: string; user?: string | null }
    const events: Event[] = [];
    const usernames = new Map(this.all('SELECT id, username FROM users')
      .map((u) => [String(u.id), String(u.username)]));
    const userOf = (uid: unknown): string | null =>
      uid ? usernames.get(String(uid)) ?? null : null;
    events.push({ at: String(order.created_at), type: 'created',
      title: `Order ${order.code} created`, amountPaisa: Number(order.total_paisa),
      user: userOf(order.user_id) });
    for (const h of this.all(
      'SELECT * FROM order_status_history WHERE order_id=? ORDER BY created_at, rowid', orderId)) {
      if (!h.from_status) continue; // creation covered above
      events.push({ at: String(h.created_at), type: 'status',
        title: `Status ${h.from_status} → ${h.to_status}`, status: String(h.to_status),
        detail: h.note, user: userOf(h.user_id) });
    }
    for (const pay of this.all(
      'SELECT * FROM payments WHERE order_id=? ORDER BY created_at, rowid', orderId)) {
      const settlement = pay.party_type === 'courier';
      events.push({ at: String(pay.created_at),
        type: settlement ? 'cod_settlement' : pay.direction === 'in' ? 'payment' : 'refund',
        title: settlement ? 'Courier COD settlement received'
          : pay.direction === 'in' ? `Payment received (${pay.method})`
          : `Refund / payment out (${pay.method})`,
        detail: pay.note, amountPaisa: Number(pay.amount_paisa),
        user: userOf(pay.user_id) });
    }
    for (const sh of this.all(
      `SELECT s.*, cu.name AS courier_name FROM shipments s
       LEFT JOIN couriers cu ON cu.id=s.courier_id WHERE s.order_id=? ORDER BY s.created_at`, orderId)) {
      const shipInternal = sh.internal_tracking_id ?? order.internal_tracking_id ?? null;
      const trackingDetail = sh.tracking_id && shipInternal && sh.tracking_id !== shipInternal
        ? `Tracking ${sh.tracking_id} · Internal ${shipInternal}`
        : (sh.tracking_id ?? shipInternal) ? `Tracking ${sh.tracking_id ?? shipInternal}` : null;
      events.push({ at: String(sh.created_at), type: 'shipment',
        title: `Shipment created${sh.courier_name ? ` via ${sh.courier_name}` : ''}`,
        detail: trackingDetail,
        amountPaisa: Number(sh.cod_amount_paisa) });
      if (sh.shipped_at) events.push({ at: String(sh.shipped_at), type: 'shipment',
        title: 'Parcel shipped', detail: trackingDetail });
      if (sh.delivered_at) events.push({ at: String(sh.delivered_at), type: 'shipment',
        title: 'Parcel delivered', amountPaisa: Number(sh.cod_amount_paisa) });
      for (const si of this.all(
        `SELECT si.amount_paisa, st.created_at, st.date FROM settlement_items si
         JOIN settlements st ON st.id=si.settlement_id WHERE si.shipment_id=?
         ORDER BY st.created_at`, sh.id)) {
        events.push({ at: String(si.created_at), type: 'settlement',
          title: 'Included in courier settlement',
          amountPaisa: Number(si.amount_paisa) });
      }
    }
    for (const r of this.all(
      'SELECT * FROM returns WHERE order_id=? ORDER BY created_at, rowid', orderId)) {
      events.push({ at: String(r.created_at), type: String(r.type),
        title: `${String(r.type)[0].toUpperCase()}${String(r.type).slice(1)} recorded`,
        detail: r.reason, amountPaisa: Number(r.refund_paisa) || Number(r.value_paisa),
        user: userOf(r.user_id) });
    }
    for (const a of this.all(
      `SELECT * FROM audit_log WHERE entity_id=? AND entity='orders'
       ORDER BY created_at, rowid`, orderId)) {
      events.push({ at: String(a.created_at), type: 'audit',
        title: String(a.action), user: userOf(a.user_id) });
    }
    events.sort((a, b) => a.at.localeCompare(b.at));
    return { orderId, orderCode: order.code, status: order.status,
      trackingId: order.tracking_id ?? null,
      internalTrackingId: order.internal_tracking_id ?? null,
      totalPaisa: Number(order.total_paisa), paidPaisa: Number(order.paid_paisa),
      events };
  }

  /** Full data export pack: one CSV per core entity, returned in-memory for
   *  the renderer to save (no server-side file write). Read-only, so it is
   *  demo-allowlisted; permission reports.export. Optional from/to filters
   *  apply to dated entities (orders/payments/expenses). */
  private exportPack(p: Params): unknown {
    const from = optString(p.from)?.slice(0, 10);
    const to = optString(p.to)?.slice(0, 10);
    const dated = (col: string): { sql: string; args: string[] } => {
      const cond: string[] = []; const args: string[] = [];
      if (from) { cond.push(`${col} >= ?`); args.push(from); }
      if (to) { cond.push(`${col} <= ?`); args.push(to); }
      return { sql: cond.length ? `WHERE ${cond.join(' AND ')}` : '', args };
    };
    const pack: Record<string, { columns: CsvColumn[]; rows: Row[] }> = {
      'products.csv': { columns: [
          { key: 'name', label: 'Product Name' }, { key: 'sku', label: 'SKU' },
          { key: 'barcode', label: 'Barcode' }, { key: 'category', label: 'Category' },
          { key: 'supplier', label: 'Supplier' },
          { key: 'purchase_price_paisa', label: 'Purchase Price (\u09F3)', money: true },
          { key: 'selling_price_paisa', label: 'Selling Price (\u09F3)', money: true },
          { key: 'current_stock', label: 'Current Stock' },
          { key: 'reserved_stock', label: 'Reserved Stock' },
          { key: 'min_stock', label: 'Minimum Stock' },
          { key: 'status', label: 'Status' }],
        rows: this.all(`SELECT pr.name, pr.sku, pr.barcode, c.name AS category,
            s.name AS supplier, pr.purchase_price_paisa, pr.selling_price_paisa,
            pr.current_stock, pr.reserved_stock, pr.min_stock, pr.status
          FROM products pr LEFT JOIN categories c ON c.id=pr.category_id
          LEFT JOIN suppliers s ON s.id=pr.supplier_id
          WHERE pr.deleted_at IS NULL ORDER BY pr.name`) },
      'customers.csv': { columns: [
          { key: 'code', label: 'Customer Code' }, { key: 'name', label: 'Name' },
          { key: 'phone', label: 'Phone' }, { key: 'alt_phone', label: 'Alt Phone' },
          { key: 'address', label: 'Address' }, { key: 'category', label: 'Category' },
          { key: 'orders', label: 'Orders' },
          { key: 'total_value_paisa', label: 'Total Purchases (\u09F3)', money: true },
          { key: 'due_paisa', label: 'Due (\u09F3)', money: true }],
        rows: this.all(`SELECT c.code, c.name, c.phone, c.alt_phone, c.address, c.category,
            COUNT(o.id) AS orders, COALESCE(SUM(o.total_paisa),0) AS total_value_paisa,
            COALESCE(SUM(CASE WHEN o.status NOT IN ('cancelled','returned')
              THEN ${ORDER_DUE_SQL} ELSE 0 END),0) AS due_paisa
          FROM customers c LEFT JOIN orders o ON o.customer_id=c.id AND o.deleted_at IS NULL
          WHERE c.deleted_at IS NULL GROUP BY c.id ORDER BY c.name`) },
      'suppliers.csv': { columns: [
          { key: 'name', label: 'Name' }, { key: 'phone', label: 'Phone' },
          { key: 'company', label: 'Company' }, { key: 'address', label: 'Address' },
          { key: 'purchases', label: 'Purchases' },
          { key: 'total_paisa', label: 'Total Purchases (\u09F3)', money: true },
          { key: 'paid_paisa', label: 'Paid (\u09F3)', money: true },
          { key: 'due_paisa', label: 'Due (\u09F3)', money: true }],
        rows: this.all(`SELECT s.name, s.phone, s.company, s.address,
            COUNT(pu.id) AS purchases, COALESCE(SUM(pu.total_paisa),0) AS total_paisa,
            COALESCE(SUM(pu.paid_paisa),0) AS paid_paisa,
            COALESCE(SUM(pu.total_paisa-pu.paid_paisa),0) AS due_paisa
          FROM suppliers s LEFT JOIN purchases pu ON pu.supplier_id=s.id
          WHERE s.deleted_at IS NULL GROUP BY s.id ORDER BY s.name`) },
      'orders.csv': { columns: [
          { key: 'code', label: 'Order No' }, { key: 'date', label: 'Date' },
          { key: 'customer_name', label: 'Customer' }, { key: 'phone', label: 'Phone' },
          { key: 'status', label: 'Status' },
          { key: 'subtotal_paisa', label: 'Subtotal (\u09F3)', money: true },
          { key: 'discount_paisa', label: 'Discount (\u09F3)', money: true },
          { key: 'delivery_charge_paisa', label: 'Delivery Charge (\u09F3)', money: true },
          { key: 'total_paisa', label: 'Total (\u09F3)', money: true },
          { key: 'advance_paisa', label: 'Advance (\u09F3)', money: true },
          { key: 'paid_paisa', label: 'Paid (\u09F3)', money: true },
          { key: 'due_paisa', label: 'Due (\u09F3)', money: true },
          { key: 'courier_name', label: 'Courier' },
          { key: 'tracking_id', label: 'Courier Tracking ID' },
          { key: 'internal_tracking_id', label: 'Internal Tracking ID' }],
        rows: (() => { const d = dated('o.date');
          return this.all(`SELECT o.code, o.date, c.name AS customer_name, o.phone, o.status,
              o.subtotal_paisa, o.discount_paisa, o.delivery_charge_paisa, o.total_paisa,
              o.advance_paisa, o.paid_paisa, ${ORDER_DUE_SQL} AS due_paisa,
              cu.name AS courier_name, o.tracking_id, o.internal_tracking_id
            FROM orders o LEFT JOIN customers c ON c.id=o.customer_id
            LEFT JOIN couriers cu ON cu.id=o.courier_id
            ${d.sql ? d.sql + ' AND' : 'WHERE'} o.deleted_at IS NULL
            ORDER BY o.date, o.created_at`, ...d.args); })() },
      'payments.csv': { columns: [
          { key: 'date', label: 'Date' }, { key: 'direction', label: 'Direction' },
          { key: 'party_type', label: 'Party Type' },
          { key: 'order_code', label: 'Order No' },
          { key: 'amount_paisa', label: 'Amount (\u09F3)', money: true },
          { key: 'method', label: 'Payment Method', method: true },
          { key: 'note', label: 'Note' }],
        rows: (() => { const d = dated('pay.date');
          return this.all(`SELECT pay.date, pay.direction, pay.party_type,
              o.code AS order_code, pay.amount_paisa, pay.method, pay.note
            FROM payments pay LEFT JOIN orders o ON o.id=pay.order_id
            ${d.sql} ORDER BY pay.date, pay.created_at`, ...d.args); })() },
      'expenses.csv': { columns: [
          { key: 'date', label: 'Date' }, { key: 'category_name', label: 'Category' },
          { key: 'amount_paisa', label: 'Amount (\u09F3)', money: true },
          { key: 'method', label: 'Payment Method', method: true },
          { key: 'note', label: 'Note' }],
        rows: (() => { const d = dated('e.date');
          return this.all(`SELECT e.date, c.name AS category_name, e.amount_paisa,
              e.method, e.note FROM expenses e
            LEFT JOIN expense_categories c ON c.id=e.category_id
            ${d.sql ? d.sql + ' AND' : 'WHERE'} e.deleted_at IS NULL
            ORDER BY e.date, e.created_at`, ...d.args); })() },
    };
    const files: Record<string, string> = {};
    const counts: Record<string, number> = {};
    for (const [fileName, { columns, rows }] of Object.entries(pack)) {
      files[fileName] = humanCsv(columns, rows);
      counts[fileName] = rows.length;
    }
    return { files, counts, generatedAt: nowIso() };
  }

  // ---------- print & import ----------
  private async printRender(p: Params): Promise<unknown> {
    const settings = this.settingsGet() as Row;
    // DA-011: the Settings "default thermal width" is consumed here — a
    // bare 'thermal' kind (or no kind with p.thermal) resolves to the
    // configured 58/80mm. Explicit kinds always win.
    let kind = String(p.kind ?? 'a4-invoice') as PrintKind;
    if ((kind as string) === 'thermal') {
      kind = Number(settings.thermalWidth) === 58 ? 'thermal58' : 'thermal80';
    }
    if (!['thermal58', 'thermal80', 'a4-slip', 'a4-invoice', 'barcode-labels'].includes(kind)) {
      throw new ApiError(`Invalid print kind: ${kind}`);
    }
    // DA-048: print language — explicit p.lang from the renderer wins,
    // then the persisted UI language setting, then English.
    const lang = (p.lang === 'bn' || p.lang === 'en') ? p.lang
      : settings.language === 'bn' ? 'bn' : 'en';
    // DA-050: compact invoice is reachable per-request (print menu) as
    // well as via the persisted invoiceTemplate setting.
    const tpl = p.invoiceTemplate ?? p.template;
    if (tpl === 'compact' || tpl === 'standard') settings.invoiceTemplate = tpl;
    if (kind === 'barcode-labels') {
      // { items: [{productId, qty}] } or { productIds: [...] } or { productId }
      const itemsIn: Params[] = Array.isArray(p.items) ? p.items
        : Array.isArray(p.productIds) ? p.productIds.map((productId: unknown) => ({ productId }))
        : p.productId ? [{ productId: p.productId, qty: p.qty }] : [];
      if (!itemsIn.length) throw new ApiError('barcode-labels requires items or productIds');
      if (itemsIn.length > 200) throw new ApiError('Too many label items (max 200)');
      let totalLabels = 0;
      const labels = itemsIn.map((it) => {
        const prod = this.product(reqString(it.productId ?? it.id, 'productId'));
        const qty = intField(it.qty ?? it.copies, 'qty', 1, 1);
        totalLabels += qty;
        if (totalLabels > 1000) throw new ApiError('Too many labels (max 1000 per sheet)');
        return { name: String(prod.name), sku: prod.sku, barcode: prod.barcode,
          pricePaisa: Number(prod.selling_price_paisa), qty };
      });
      const html = renderBarcodeLabelsHtml(labels, this.business(), settings, lang);
      return { html, kind, labelCount: totalLabels };
    }
    const order = this.orderRow(reqString(p.orderId ?? p.id, 'orderId'));
    // Backfill-on-print (Track G): a legacy order that somehow has no
    // internal tracking ID gets one now, so the slip always carries a
    // Tracking ID. No-op for orders created since schema v4.
    const internalTrackingId = this.ensureInternalTrackingId(order);
    const customer = order.customer_id
      ? this.one('SELECT * FROM customers WHERE id=?', order.customer_id) ?? null : null;
    const courier = order.courier_id
      ? this.one('SELECT * FROM couriers WHERE id=?', order.courier_id) ?? null : null;
    // COD to collect excludes delivered COD already held by the courier:
    // present paid as total - collectable so labels/invoices never ask the
    // customer to pay twice after delivery/settlement.
    const courierHeld = Number((this.one(
      `SELECT COALESCE(SUM(MAX(cod_amount_paisa-settled_amount_paisa,0)),0) AS held
       FROM shipments WHERE order_id=? AND status='delivered'`, order.id) as Row).held);
    const collectable = Math.max(0,
      Number(order.total_paisa) - Number(order.paid_paisa) - courierHeld);
    // Print contract (with Track F): the order object carries BOTH
    // tracking_id (courier's, may be null) and internal_tracking_id
    // (always present). The slip shows Tracking ID = courier if present
    // else internal, both labelled when both exist and differ, and the
    // barcode encodes the displayed Tracking ID.
    const printOrder = { ...order,
      tracking_id: order.tracking_id ?? null,
      internal_tracking_id: internalTrackingId,
      paid_paisa: Math.max(Number(order.paid_paisa), Number(order.total_paisa) - collectable) };
    const html = await renderPrintHtml(kind, printOrder, this.orderItems(String(order.id)),
      this.business(), settings, customer, courier, lang);
    return { html, kind, orderCode: order.code,
      trackingId: printOrder.tracking_id, internalTrackingId };
  }
  private importCsv(p: Params, user: Row): unknown {
    const entity = reqString(p.entity, 'entity');
    const csv = reqString(p.csv, 'csv');
    if (!['products', 'customers', 'suppliers'].includes(entity)) {
      throw new ApiError('CSV import supports: products, customers, suppliers');
    }
    // SECURITY (H3): import requires create permission for the *actual*
    // entity being imported, not just the products baseline in dispatch.
    if (Number(user.role_is_owner) !== 1 && !hasPermission(user.permissions, entity, 'create')) {
      throw new ApiError(`Permission denied: ${entity}.create`, 'FORBIDDEN');
    }
    if (csv.length > 5 * 1024 * 1024) throw new ApiError('CSV file is too large (max 5 MB).');
    const rows = parseCsv(csv);
    if (rows.length > 10000) throw new ApiError('CSV import is limited to 10000 rows at a time.');
    // Opening stock via import is an inventory change (H3).
    if (entity === 'products' && Number(user.role_is_owner) !== 1 &&
        !hasPermission(user.permissions, 'inventory', 'edit')) {
      const hasStock = rows.some((r) => Object.entries(r).some(([k, v]) =>
        ['currentstock', 'stock', 'initialstock'].includes(k.trim().toLowerCase().replace(/[\s_-]/g, '')) &&
        Number(v) > 0));
      if (hasStock) {
        throw new ApiError('Permission denied: inventory.edit (required to import opening stock)', 'FORBIDDEN');
      }
    }
    let created = 0;
    const errors: { row: number; error: string }[] = [];
    rows.forEach((raw, i) => {
      try {
        const data: Params = {};
        for (const [k, v] of Object.entries(raw)) {
          if (v === '') continue;
          // DA-007: accept human headers as exported ('Purchase Price (\u09F3)',
          // 'Product Name', 'Current Stock') alongside the legacy camelCase /
          // snake_case schema names. Currency markers are stripped; price
          // columns are taka (converted below), never paisa, unless the
          // header explicitly says Paisa.
          const clean = k.trim().replace(/\((?:\u09F3|BDT|taka|Tk\.?)\)/gi, '').trim();
          const camel = clean.replace(/[\s-]+(.)/g, (_, c: string) => c.toUpperCase())
            .replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())
            .replace(/^[A-Z]/, (c: string) => c.toLowerCase());
          const aliases: Record<string, string> = {
            productName: 'name', customerCode: 'code', altPhone: 'altPhone',
            minimumStock: 'minStock', stock: 'currentStock',
          };
          data[aliases[camel] ?? camel] = v;
        }
        // Taka-denominated price columns are converted to paisa.
        for (const field of ['purchasePrice', 'sellingPrice', 'wholesalePrice', 'retailPrice']) {
          if (data[field] !== undefined && data[field + 'Paisa'] === undefined) {
            data[field + 'Paisa'] = Math.round(
              Number(String(data[field]).replace(/[,\u09F3]/g, '').trim()) * 100);
            delete data[field];
          }
        }
        for (const k of Object.keys(data)) {
          if (k.endsWith('Paisa') || ['currentStock', 'minStock', 'stock'].includes(k)) data[k] = Number(data[k]);
        }
        if (entity === 'customers') data.allowDuplicate = p.allowDuplicate === true;
        this.genericCrud(entity, 'create', { data }, user);
        created++;
      } catch (err) {
        errors.push({ row: i + 2, error: err instanceof Error ? err.message : String(err) });
      }
    });
    return { created, errors, total: rows.length };
  }
}
