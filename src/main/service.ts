// Application service layer: every CONTRACT.md method, Electron-free.
// The Electron main entry (index.ts) and the LAN host both call dispatch().
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  openDatabase, tx, SCHEMA_VERSION, internalTrackingIdForOrderCode,
  trackingSearchTerms, type Db,
} from './db';
import { extractLicenseKey, parseLicenseFileContent } from './licensing';
import {
  ApiError, id, nowIso, today, hashPassword, verifyPassword, verifyPasswordDummy,
  assertPasswordPolicy, newToken,
  camelToSnake, pub, pubAll, reqString, optString, intField, toCsv, parseCsv,
} from './helpers';
import {
  runAdvancedReport, ADVANCED_REPORT_NAMES, ORDER_DUE_SQL,
} from './reports';
import { SEED_ROLES, hasPermission, MODULES, ACTIONS } from '../shared/permissions';
import {
  ORDER_STATUSES, ORDER_CHANNELS, TEMPLATE_KINDS,
  type LicensePayload, type OrderStatus,
} from '../shared/types';
import {
  renderPrintHtml, renderBarcodeLabelsHtml, renderStatementHtml,
  renderPickDispatchHtml, renderDayEndHtml, renderPurchaseOrderHtml,
  type PrintKind,
} from './print';
import { formatBDT } from '../shared/money';
// Track D (branding): business-logo upload/remove/read; logic in branding.ts.
import {
  readLogoDataUrl, readLogoInfo, uploadLogo, removeLogo, type BrandingDeps,
} from './branding';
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
  /** Encode device identity as the shareable MDEV1 token (from fingerprint.ts;
   *  legacy ZDEV1 tokens still parse in the License Generator). */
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

const PUBLIC_METHODS = new Set([
  'system.status', 'system.activate', 'system.setupBusiness', 'auth.login',
  // Pure license-file parsing for the pre-activation screen: extracts and
  // previews a key, mutates nothing, safe before licensing / in demo.
  'license.parseFile',
]);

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
  // Wave-2 entities (generic CRUD; validation hooks in entityCreate/Update):
  deliveryZones: 'settings', messageTemplates: 'settings', coupons: 'settings',
  followups: 'orders',
};
const METHOD_PERMISSIONS: Record<string, [string, string] | null> = {
  'system.status': null, 'system.activate': null, 'system.setupBusiness': null,
  'license.parseFile': null,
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
  'system.health': ['settings', 'view'],
  'print.render': ['orders', 'print'],
  // Baseline only; importCsv additionally requires <entity>.create (H3).
  'import.csv': ['products', 'create'],
  // ---- Wave-2 competitor features (fail-closed table entries) ----
  'pos.lookup': ['orders', 'view'], 'pos.complete': ['orders', 'create'],
  'orders.pack': ['orders', 'edit'],
  'deliveryZones.quote': ['orders', 'view'],
  'coupons.validate': ['orders', 'view'],
  'templates.render': ['orders', 'view'],
  'followups.complete': ['orders', 'edit'],
  'customers.risk': ['customers', 'view'],
  'customers.statement': ['customers', 'view'],
  'suppliers.statement': ['suppliers', 'view'],
  'purchases.createDraft': ['purchases', 'create'],
  'purchases.reorderDraft': ['purchases', 'create'],
  'purchases.receive': ['purchases', 'edit'],
  'purchases.setStatus': ['purchases', 'edit'],
  'salesTargets.list': ['reports', 'view'],
  'salesTargets.upsert': ['settings', 'manage'],
  'dayEnd.summary': ['accounting', 'view'],
  'dayEnd.close': ['accounting', 'approve'],
  'dayEnd.list': ['accounting', 'view'],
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
      'supplier_id', 'status', 'min_stock', 'size', 'color', 'model', 'custom_fields', 'weight_grams'] },
  customers: { table: 'customers', softDelete: true, search: ['name', 'phone', 'alt_phone', 'code'],
    columns: ['code', 'name', 'phone', 'alt_phone', 'address', 'category', 'tags', 'notes',
      'credit_limit_paisa', 'risk_flag', 'risk_note'] },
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
  deliveryZones: { table: 'delivery_zones', softDelete: true, search: ['name_en', 'name_bn'],
    columns: ['name_en', 'name_bn', 'charge_paisa', 'free_above_paisa', 'weight_step_grams',
      'extra_per_step_paisa', 'is_default', 'active'],
    orderBy: 'is_default DESC, charge_paisa, created_at' },
  messageTemplates: { table: 'message_templates', softDelete: true, search: ['name', 'kind'],
    columns: ['name', 'kind', 'lang', 'body'], orderBy: 'kind, lang, name' },
  coupons: { table: 'coupons', softDelete: true, search: ['code'],
    columns: ['code', 'type', 'value', 'min_order_paisa', 'max_discount_paisa',
      'starts_at', 'ends_at', 'usage_limit', 'active'],
    orderBy: 'active DESC, code' },
  followups: { table: 'followups', softDelete: false, search: ['note', 'entity_type'],
    columns: ['entity_type', 'entity_id', 'due_at', 'note', 'assigned_user_id', 'done_at'],
    orderBy: 'done_at IS NOT NULL, due_at' },
};

/**
 * Core service. Class name is an internal identifier kept stable across
 * the MERQO rebrand (imports/tests); MerqoService alias below is the
 * preferred name for new code. User-visible strings say MERQO.
 */
export class ZorvianService {
  db: Db;
  private opts: ServiceOptions;
  mode: 'standalone' | 'host' | 'client' = 'standalone';
  hostUrl: string | null = null;
  private lanHost: LanHost | null = null;
  // LAN client connection state (surfaced via lan.status for the UI).
  private lanConnected = false;
  private lanLatencyMs: number | null = null;
  private lanLastError: string | null = null;
  private lanLastCheckedAt: string | null = null;
  private lanHostInfo: Row | null = null;
  private lanReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private lanReconnectDelayMs = 1000;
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
    this.stopLanReconnect();
    if (this.lanHost) { void this.lanHost.stop(); this.lanHost = null; }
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

  private async authorize(
    method: string, params: Params, ctx: DispatchContext = {},
  ): Promise<Row | null> {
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
    if (!lic.licensed &&
        !['system.status', 'system.activate', 'system.setupBusiness',
          'license.parseFile'].includes(method)) {
      throw new ApiError('This device is not licensed. Activate a license first.', 'UNLICENSED');
    }
    if (PUBLIC_METHODS.has(method)) return null;
    let user: Row;
    try {
      user = this.authenticate(params._token);
    } catch (err) {
      // LAN client UI holds a HOST session token after login, which does
      // not exist in this PC's local DB. lan.status / lan.disconnect are
      // local-IPC-only (the HTTP host blocklists lan.*), so in client
      // mode they must work with the host token or the connection
      // indicator / disconnect button can never function.
      if (!ctx.viaLan && this.mode === 'client' &&
          (method === 'lan.status' || method === 'lan.disconnect')) {
        return null;
      }
      throw err;
    }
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
        method !== 'system.activate' && method !== 'system.setupBusiness' &&
        method !== 'license.parseFile') {
      const lic = await this.licenseState();
      if (!lic.licensed) throw new ApiError('This device is not licensed. Activate a license first.', 'UNLICENSED');
      return this.forwardToHost(method, params);
    }
    const user = await this.authorize(method, params, ctx);
    const result = await this.route(method, params, user, ctx);
    // Demo reads must not write anything, not even audit rows.
    if (!this.demo && user && !/\.(list|get|getTimeline|summary|run|status|movements|parseFile)$/.test(method) && method !== 'auth.me') {
      this.audit(user.id, method, method.split('.')[0], (params.id as string) ?? undefined);
    }
    return result;
  }

  /**
   * Forward one RPC to the LAN host (client mode).
   * - The SAME _idem key is reused on the single automatic retry, so a
   *   mutation the host already applied (response lost in transit) is
   *   served from the host idempotency cache instead of duplicating.
   * - Network failure marks the client disconnected (lan.status) and
   *   starts background auto-reconnect probing; the next call after the
   *   host returns succeeds without re-connecting manually.
   * - Latency of the last successful round trip is recorded.
   */
  private async forwardToHost(method: string, params: Params): Promise<unknown> {
    const body = { method, params: { ...params, _idem: params._idem ?? id() } };
    let lastNetworkError: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      const started = Date.now();
      try {
        const res = await fetch(`${this.hostUrl}/rpc`, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
        });
        const json = (await res.json()) as {
          ok: boolean; data?: unknown; error?: string; code?: string;
          matches?: unknown[];
        };
        this.noteLanSuccess(Date.now() - started);
        if (!json.ok) throw new ApiError(json.error ?? 'Host error', json.code, json.matches);
        return json.data;
      } catch (err) {
        if (err instanceof ApiError) throw err; // host answered: not a link failure
        lastNetworkError = err;
        if (attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 250));
        }
      }
    }
    void lastNetworkError;
    const message =
      `Cannot reach MERQO LAN host at ${this.hostUrl}. ` +
      'Check the host PC is on, MERQO host mode is started, and both PCs ' +
      'are on the same trusted network. Your entry was not saved on the ' +
      'host — reconnect and check before re-entering it.';
    this.noteLanFailure(message);
    throw new ApiError(message, 'HOST_UNREACHABLE');
  }

  private noteLanSuccess(latencyMs: number): void {
    this.lanConnected = true;
    this.lanLatencyMs = Math.max(0, Math.round(latencyMs));
    this.lanLastError = null;
    this.lanLastCheckedAt = nowIso();
    this.lanReconnectDelayMs = 1000;
    this.stopLanReconnect();
  }
  private noteLanFailure(message: string): void {
    this.lanConnected = false;
    this.lanLatencyMs = null;
    this.lanLastError = message;
    this.lanLastCheckedAt = nowIso();
    this.scheduleLanReconnect();
  }
  private stopLanReconnect(): void {
    if (this.lanReconnectTimer) {
      clearTimeout(this.lanReconnectTimer);
      this.lanReconnectTimer = null;
    }
  }
  /** Background auto-reconnect: probe /health with capped backoff while
   *  in client mode. Success flips lan.status back to connected; no user
   *  action (and no re-login: sessions live on the host) is needed. */
  private scheduleLanReconnect(): void {
    if (this.demo || this.mode !== 'client' || !this.hostUrl ||
        this.lanReconnectTimer) return;
    const delay = this.lanReconnectDelayMs;
    this.lanReconnectDelayMs = Math.min(30000, this.lanReconnectDelayMs * 2);
    this.lanReconnectTimer = setTimeout(() => {
      this.lanReconnectTimer = null;
      void this.probeLanHost().then((ok) => {
        if (!ok) this.scheduleLanReconnect();
      });
    }, delay);
    this.lanReconnectTimer.unref?.();
  }
  /** One /health probe; updates connection state/latency. Never throws. */
  private async probeLanHost(timeoutMs = 2500): Promise<boolean> {
    if (!this.hostUrl) return false;
    const started = Date.now();
    try {
      const res = await fetch(`${this.hostUrl}/health`, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const info = (await res.json()) as Row;
      if (info.app !== 'zorvian' && info.app !== 'merqo') {
        throw new Error('not a MERQO host');
      }
      this.lanHostInfo = info;
      this.noteLanSuccess(Date.now() - started);
      return true;
    } catch {
      this.lanConnected = false;
      this.lanLatencyMs = null;
      this.lanLastCheckedAt = nowIso();
      if (!this.lanLastError) {
        this.lanLastError =
          `Cannot reach MERQO LAN host at ${this.hostUrl}.`;
      }
      return false;
    }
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
      !method.startsWith('backup.') && !method.startsWith('license.') &&
      // Reads/exports are never cached (exportPack/exportCsv carry bulk data).
      !/\.(list|get|getTimeline|summary|run|status|movements|exportCsv|exportPack)$/.test(method);
    if (!cacheable) return this.dispatch(method, params, ctx);

    const user = await this.authorize(method, params, ctx); // auth first, always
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
      case 'license.parseFile': return this.parseLicenseFile(p);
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
      case 'lan.disconnect': return this.lanDisconnect();
      case 'lan.status': return this.lanStatus();
      case 'system.health': return this.systemHealth();
      case 'audit.list': return pubAll(this.all(
        `SELECT a.*, u.username FROM audit_log a LEFT JOIN users u ON u.id=a.user_id
         ORDER BY a.created_at DESC LIMIT ?`, Math.min(intField(p.limit, 'limit', 200), 1000)));
      // ---- Wave-2 competitor features ----
      case 'pos.lookup': return this.posLookup(p);
      case 'pos.complete': return this.posComplete(p, user as Row);
      case 'orders.pack': return this.orderPack(p, user as Row);
      case 'deliveryZones.quote': return this.deliveryZoneQuote(p);
      case 'coupons.validate': return this.couponValidate(p);
      case 'templates.render': return this.templateRender(p);
      case 'followups.complete': return this.followupComplete(p, user as Row);
      case 'customers.risk': return this.customerRisk(p);
      case 'customers.statement': return this.statementData('customer', p);
      case 'suppliers.statement': return this.statementData('supplier', p);
      case 'purchases.createDraft': return this.purchaseCreateDraft(p, user as Row);
      case 'purchases.reorderDraft': return this.purchaseReorderDraft(p, user as Row);
      case 'purchases.receive': return this.purchaseReceive(p, user as Row);
      case 'purchases.setStatus': return this.purchaseSetStatus(p, user as Row);
      case 'salesTargets.list': return this.salesTargetsList(p);
      case 'salesTargets.upsert': return this.salesTargetUpsert(p, user as Row);
      case 'dayEnd.summary': return this.dayEndSummary(p);
      case 'dayEnd.close': return this.dayEndClose(p, user as Row);
      case 'dayEnd.list': return this.dayEndList(p);
      case 'print.render': return this.printRender(p);
      case 'import.csv': return this.importCsv(p, user as Row);
      default: throw new ApiError(`Unknown method: ${method}`, 'UNKNOWN_METHOD');
    }
  }

  // ---------- system / auth ----------
  private async systemStatus(ctx: DispatchContext = {}, p: Params = {}): Promise<unknown> {
    const biz = this.business();
    const version = this.opts.version ?? '1.0.0';
    if (this.demo) {
      // Demo: no activation, no device fingerprint, no login. The renderer
      // uses demo/readOnly to skip login and disable editing controls.
      if (ctx.viaLan) {
        return { licensed: true, demo: true, readOnly: true,
          needsSetup: !biz, version, mode: 'standalone' };
      }
      return {
        licensed: true, demo: true, readOnly: true,
        license: { businessName: biz ? String(biz.name) : 'MERQO Demo',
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
      // this is a MERQO host and whether it is licensed/set up. Business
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
    // full MDEV1 device token pre-license, and the login/setup screens need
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

  /**
   * license.parseFile { content } -> { licenseKey, prefix, legacy, valid,
   * reason, license: {businessName, ownerName, type, expiresAt} | null }
   * Renderer reads a .lic/.txt/.json file and passes its text; core
   * extracts the MERQ1./legacy ZORV1. key (BOM/labels/JSON/wrapping OK)
   * and previews validity for THIS device. Pure/read-only: activates
   * nothing, so it is public (pre-license) and demo-safe.
   */
  private async parseLicenseFile(p: Params): Promise<unknown> {
    const content = p.content ?? p.fileContent ?? p.licenseKey ?? p.key;
    if (typeof content !== 'string' || !content.trim()) {
      throw new ApiError('No license file content was provided.', 'INVALID_LICENSE_FILE');
    }
    if (content.length > 1024 * 1024) {
      throw new ApiError('License file is too large (max 1 MB).', 'INVALID_LICENSE_FILE');
    }
    const parsed = parseLicenseFileContent(content);
    if (!parsed) {
      throw new ApiError(
        'No MERQO license key (MERQ1.… or legacy ZORV1.…) was found in that file.',
        'INVALID_LICENSE_FILE');
    }
    let valid = false;
    let reason: string | undefined;
    let license: Row | null = null;
    if (!this.demo) {
      const dev = await this.device();
      const res = this.opts.verifyLicense(parsed.licenseKey, dev);
      valid = res.valid;
      reason = res.reason;
      if (res.payload) {
        license = {
          businessName: res.payload.businessName,
          ownerName: res.payload.ownerName,
          type: res.payload.type,
          expiresAt: res.payload.expiresAt,
        };
      }
    }
    return {
      licenseKey: parsed.licenseKey, prefix: parsed.prefix,
      legacy: parsed.legacy, valid, reason: reason ?? null, license,
    };
  }

  private async activate(p: Params): Promise<unknown> {
    // Accept a bare key, or whole license-file content in any of these
    // fields; the extracted/normalised key is what gets stored.
    const raw = reqString(
      p.licenseKey ?? p.key ?? p.content ?? p.fileContent, 'licenseKey');
    const key = extractLicenseKey(raw) ?? raw.trim();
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
                COALESCE(SUM(pu.received_total_paisa-pu.paid_paisa),0) AS due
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

  /** Wave-2 entity validation/normalisation (generic CRUD entities). */
  private validateWave2Entity(entity: string, cols: Row): void {
    const boolCol = (k: string) => {
      if (cols[k] !== undefined && cols[k] !== null) {
        cols[k] = cols[k] === true || cols[k] === 1 || cols[k] === '1' ||
          cols[k] === 'true' ? 1 : 0;
      }
    };
    const moneyCol = (k: string, nullable = false) => {
      if (cols[k] === undefined) return;
      if (cols[k] === null) { if (!nullable) cols[k] = 0; return; }
      cols[k] = intField(cols[k], k, 0, 0);
    };
    if (entity === 'deliveryZones') {
      if (cols.name_en !== undefined) reqString(cols.name_en, 'nameEn');
      moneyCol('charge_paisa'); moneyCol('free_above_paisa', true);
      moneyCol('extra_per_step_paisa');
      if (cols.weight_step_grams !== undefined && cols.weight_step_grams !== null) {
        cols.weight_step_grams = intField(cols.weight_step_grams, 'weightStepGrams', 0, 1);
      }
      boolCol('is_default'); boolCol('active');
    }
    if (entity === 'messageTemplates') {
      if (cols.name !== undefined) reqString(cols.name, 'name');
      if (cols.kind !== undefined &&
          !(TEMPLATE_KINDS as readonly string[]).includes(String(cols.kind))) {
        throw new ApiError(`Invalid template kind: ${cols.kind}`);
      }
      if (cols.lang !== undefined && !['en', 'bn'].includes(String(cols.lang))) {
        throw new ApiError("lang must be 'en' or 'bn'");
      }
      if (cols.body !== undefined) reqString(cols.body, 'body');
    }
    if (entity === 'coupons') {
      if (cols.code !== undefined) {
        cols.code = reqString(cols.code, 'code').toUpperCase();
        if (!/^[A-Z0-9][A-Z0-9_-]{1,31}$/.test(String(cols.code))) {
          throw new ApiError('Coupon code must be 2-32 letters, numbers, - or _');
        }
      }
      if (cols.type !== undefined && !['percent', 'fixed'].includes(String(cols.type))) {
        throw new ApiError("Coupon type must be 'percent' or 'fixed'");
      }
      if (cols.value !== undefined) {
        cols.value = intField(cols.value, 'value', 0, 1);
        if (cols.type === 'percent' && Number(cols.value) > 100) {
          throw new ApiError('Percent coupon value cannot exceed 100');
        }
      }
      moneyCol('min_order_paisa'); moneyCol('max_discount_paisa', true);
      if (cols.usage_limit !== undefined && cols.usage_limit !== null) {
        cols.usage_limit = intField(cols.usage_limit, 'usageLimit', 0, 1);
      }
      for (const k of ['starts_at', 'ends_at']) {
        if (cols[k]) cols[k] = String(cols[k]).slice(0, 10);
      }
      if (cols.starts_at && cols.ends_at && String(cols.starts_at) > String(cols.ends_at)) {
        throw new ApiError('Coupon start date is after its end date');
      }
      boolCol('active');
    }
    if (entity === 'followups') {
      if (cols.entity_type !== undefined &&
          !['order', 'customer', 'supplier'].includes(String(cols.entity_type))) {
        throw new ApiError("entityType must be 'order', 'customer' or 'supplier'");
      }
      if (cols.due_at !== undefined) reqString(cols.due_at, 'dueAt');
    }
    if (entity === 'customers') {
      moneyCol('credit_limit_paisa', true);
      if (cols.risk_flag !== undefined &&
          !['none', 'watch', 'blacklisted'].includes(String(cols.risk_flag))) {
        throw new ApiError("riskFlag must be 'none', 'watch' or 'blacklisted'");
      }
      if (cols.category !== undefined && cols.category !== null) {
        cols.category = String(cols.category).trim().toLowerCase();
      }
    }
    if (entity === 'products') moneyCol('weight_grams');
  }
  private entityCreate(entity: string, cfg: EntityCfg, data: Params, user: Row | null): unknown {
    return tx(this.db, () => {
      const cols = this.mapData(cfg, data);
      this.validateWave2Entity(entity, cols);
      if (entity === 'followups') cols.created_by = user?.id ?? null;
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
      if (entity === 'deliveryZones' && Number(cols.is_default) === 1) {
        this.run('UPDATE delivery_zones SET is_default=0 WHERE id != ?', newId);
      }
      return pub(this.one(`SELECT * FROM ${cfg.table} WHERE id = ?`, newId));
    });
  }

  private entityUpdate(entity: string, cfg: EntityCfg, rowId: string, data: Params, user: Row | null): unknown {
    return tx(this.db, () => {
      const existing = this.one(`SELECT * FROM ${cfg.table} WHERE id = ?`, rowId);
      if (!existing || (cfg.softDelete && existing.deleted_at)) throw new ApiError(`${entity} record not found`);
      const cols = this.mapData(cfg, data);
      this.validateWave2Entity(entity, cols);
      if (entity === 'coupons' && cols.type === undefined &&
          cols.value !== undefined && existing.type === 'percent' &&
          Number(cols.value) > 100) {
        throw new ApiError('Percent coupon value cannot exceed 100');
      }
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
      if (entity === 'deliveryZones' && Number(cols.is_default) === 1) {
        this.run('UPDATE delivery_zones SET is_default=0 WHERE id != ?', rowId);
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
    const cust = this.one('SELECT credit_limit_paisa, risk_flag FROM customers WHERE id=?', customerId);
    return { totalOrders: Number(r.orders), totalPurchaseValuePaisa: Number(r.total_value),
      totalPurchasePaisa: Number(r.total_value),
      outstandingDuePaisa: Number(r.due), duePaisa: Number(r.due),
      creditLimitPaisa: cust?.credit_limit_paisa ?? null,
      creditHeadroomPaisa: cust?.credit_limit_paisa === null ||
        cust?.credit_limit_paisa === undefined ? null
        : Number(cust.credit_limit_paisa) - Number(r.due),
      riskFlag: cust?.risk_flag ?? 'none',
      returnCount: Number(returns.n),
      recentOrders: pubAll(this.all('SELECT * FROM orders WHERE customer_id=? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 20', customerId)) };
  }
  private supplierStats(supplierId: string): Row {
    const r = this.one(`SELECT COUNT(*) AS purchases, COALESCE(SUM(total_paisa),0) AS total,
      COALESCE(SUM(received_total_paisa-paid_paisa),0) AS due FROM purchases WHERE supplier_id=?`, supplierId) as Row;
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
    if (p.channel ?? f.channel) { where.push('o.channel = ?'); args.push(this.channelOf(p.channel ?? f.channel)); }
    if (p.saleType ?? f.saleType) { where.push('o.sale_type = ?'); args.push(p.saleType ?? f.saleType); }
    if (p.assignedUserId ?? f.assignedUserId) {
      where.push('o.assigned_user_id = ?'); args.push(p.assignedUserId ?? f.assignedUserId);
    }
    if (p.tag ?? f.tag) {
      where.push('o.tags LIKE ?'); args.push(`%"${String(p.tag ?? f.tag).replace(/[%_"]/g, '')}"%`);
    }
    if (p.search) {
      // Code, phone, customer, courier tracking ID and the always-present
      // internal tracking ID — the topbar global search rides on this
      // same list query. EXISTS also matches a courier ID recorded only
      // on the shipment row. Tracking terms are prefix-normalised so a
      // legacy ZRV-… slip finds its MRQ-… order and vice versa.
      if (/^(MRQ|ZRV)-/i.test(String(p.search).trim())) {
        // Tracking-ID search: stored internal IDs START with the prefix,
        // so a prefix LIKE uses the unique index instead of scanning
        // every column with %term% for each normalised spelling.
        // The order row's internal ID is authoritative (shipments mirror
        // it), so no EXISTS/substring clauses: prefix LIKE on the unique
        // index only.
        const clauses: string[] = [];
        for (const term of trackingSearchTerms(String(p.search))) {
          clauses.push('o.internal_tracking_id LIKE ?');
          args.push(`${term}%`);
        }
        where.push(`(${clauses.join(' OR ')})`);
      } else {
        where.push(`(o.code LIKE ? OR o.phone LIKE ? OR o.tracking_id LIKE ?
          OR o.internal_tracking_id LIKE ? OR c.name LIKE ?
          OR EXISTS (SELECT 1 FROM shipments s WHERE s.order_id = o.id
                     AND (s.tracking_id LIKE ? OR s.internal_tracking_id LIKE ?)))`);
        for (let i = 0; i < 7; i++) args.push(`%${String(p.search)}%`);
      }
    }
    const rows = this.all(
      `SELECT o.*, c.name AS customer_name, c.risk_flag AS customer_risk_flag,
              cu.name AS courier_name, au.name AS assigned_name FROM orders o
       LEFT JOIN customers c ON c.id=o.customer_id LEFT JOIN couriers cu ON cu.id=o.courier_id
       LEFT JOIN users au ON au.id=o.assigned_user_id
       WHERE ${where.join(' AND ')} ORDER BY o.created_at DESC LIMIT ? OFFSET ?`, ...args, limit, offset);
    // Count joins customers only when search actually references c.name.
    const total = this.one(
      `SELECT COUNT(*) AS n FROM orders o
       ${p.search ? 'LEFT JOIN customers c ON c.id=o.customer_id' : ''}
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
    if (o.customer_id || o.phone) {
      try {
        o.customerRisk = this.customerRisk(
          { customerId: o.customer_id ?? undefined, phone: o.phone ?? undefined });
      } catch { o.customerRisk = null; }
    }
    return o;
  }

  private resolveCustomer(p: Params): {
    customerId: string | null; phone: string | null; address: string | null;
    customer: Row | null;
  } {
    if (p.customerId) {
      const c = this.one('SELECT * FROM customers WHERE id=? AND deleted_at IS NULL', p.customerId);
      if (!c) throw new ApiError('Customer not found');
      return { customerId: String(c.id), phone: optString(p.phone) ?? c.phone,
        address: optString(p.address) ?? c.address, customer: c };
    }
    if (p.customer && typeof p.customer === 'object') {
      const c = p.customer as Params;
      const phone = optString(c.phone) ?? optString(p.phone);
      if (phone) {
        const existing = this.one('SELECT * FROM customers WHERE phone=? AND deleted_at IS NULL', phone);
        if (existing) return { customerId: String(existing.id), phone,
          address: optString(p.address) ?? optString(c.address) ?? existing.address,
          customer: existing };
      }
      const newId = id();
      this.run(`INSERT INTO customers(id,code,name,phone,alt_phone,address,category,tags,notes,created_at,updated_at)
                VALUES(?,?,?,?,?,?,?,'[]',?,?,?)`,
        newId, this.nextCode('customer_seq', 'CUS-'), reqString(c.name, 'customer name'), phone,
        optString(c.altPhone), optString(c.address) ?? optString(p.address),
        (optString(c.category) ?? 'regular').toLowerCase(), optString(c.notes), nowIso(), nowIso());
      return { customerId: newId, phone,
        address: optString(p.address) ?? optString(c.address),
        customer: this.one('SELECT * FROM customers WHERE id=?', newId) ?? null };
    }
    return { customerId: null, phone: optString(p.phone),
      address: optString(p.address), customer: null };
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
    const saleType = String(p.saleType ?? 'ecommerce');
    if (!['ecommerce', 'pos'].includes(saleType)) {
      throw new ApiError(`Invalid saleType: ${saleType}`);
    }
    const channel = this.channelOf(p.channel, saleType === 'pos' ? 'pos' : 'other');
    const tags = this.normalizeTags(p.tags);
    return tx(this.db, () => {
      const { customerId, phone, address, customer } = this.resolveCustomer(p);
      // Automatic price tier: wholesale customers get the wholesale price
      // when one is set (> 0), otherwise the selling/retail price. An
      // explicit unitPricePaisa always wins (per-line override).
      const category = String(customer?.category ?? 'regular').toLowerCase();
      const priceTier = category === 'wholesale' ? 'wholesale' : 'retail';
      let subtotal = 0, discountTotal = intField(p.discountPaisa, 'discountPaisa', 0, 0);
      let weightGrams = 0;
      const lines = itemsIn.map((it) => {
        const product = this.product(reqString(it.productId, 'productId'));
        const qty = intField(it.qty, 'qty', 0, 1);
        const tierPrice = priceTier === 'wholesale' &&
            Number(product.wholesale_price_paisa) > 0
          ? Number(product.wholesale_price_paisa)
          : Number(product.selling_price_paisa) > 0
            ? Number(product.selling_price_paisa)
            : Number(product.retail_price_paisa);
        const unitPrice = intField(it.unitPricePaisa, 'unitPricePaisa', tierPrice, 0);
        const discount = intField(it.discountPaisa, 'discountPaisa', 0, 0);
        const total = qty * unitPrice - discount;
        if (total < 0) throw new ApiError('Item discount exceeds item total');
        subtotal += qty * unitPrice; discountTotal += discount;
        weightGrams += Number(product.weight_grams ?? 0) * qty;
        return { product, qty, unitPrice, discount, total };
      });
      const merchandise = subtotal - discountTotal;
      if (merchandise < 0) throw new ApiError('Discount exceeds subtotal');
      // Coupon (separate from manual discount so reports can tell apart).
      let coupon: Row | null = null;
      let couponDiscount = 0;
      const date = optString(p.date) ?? today();
      if (optString(p.couponCode)) {
        coupon = this.one(
          'SELECT * FROM coupons WHERE code=? COLLATE NOCASE AND deleted_at IS NULL',
          String(p.couponCode).trim()) ?? null;
        if (!coupon) throw new ApiError('Coupon not found', 'COUPON_INVALID');
        couponDiscount = this.couponDiscountCalc(coupon, merchandise, date);
      }
      // Delivery zone rule pre-fills the charge; an explicit charge is a
      // manual override and is never overwritten.
      let zone: Row | null = null;
      if (optString(p.deliveryZoneId)) {
        zone = this.one(
          'SELECT * FROM delivery_zones WHERE id=? AND deleted_at IS NULL',
          String(p.deliveryZoneId)) ?? null;
        if (!zone) throw new ApiError('Delivery zone not found');
        if (!Number(zone.active)) throw new ApiError('Delivery zone is not active');
      }
      const delivery = p.deliveryChargePaisa === undefined ||
          p.deliveryChargePaisa === null
        ? (zone ? this.zoneCharge(zone, merchandise - couponDiscount, weightGrams).chargePaisa : 0)
        : intField(p.deliveryChargePaisa, 'deliveryChargePaisa', 0, 0);
      const total = merchandise - couponDiscount + delivery;
      if (total < 0) throw new ApiError('Order total cannot be negative');
      // Split payments (POS) or a single advance.
      const paymentsIn = Array.isArray(p.payments) ? p.payments as Params[] : null;
      const splitPayments = paymentsIn?.map((pay) => ({
        method: normalizePaymentMethod(pay.method ?? 'cash') as string,
        amountPaisa: intField(pay.amountPaisa, 'amountPaisa', 0, 1),
        accountId: optString(pay.accountId),
      })) ?? null;
      const advance = splitPayments
        ? splitPayments.reduce((s, x) => s + x.amountPaisa, 0)
        : intField(p.advancePaisa, 'advancePaisa', 0, 0);
      if (advance > total) throw new ApiError('Advance payment exceeds order total');
      if (p.requirePaidInFull && advance !== total) {
        throw new ApiError(
          `POS sale must be paid in full: total ${total} paisa, paid ${advance} paisa`);
      }
      const assignedUserId = optString(p.assignedUserId);
      if (assignedUserId && !this.one(
        'SELECT id FROM users WHERE id=? AND deleted_at IS NULL AND active=1',
        assignedUserId)) {
        throw new ApiError('Assigned user not found');
      }
      // Khata credit limit + blacklist: warn/block with audited override.
      const overrideReason = optString(p.creditOverrideReason ?? p.overrideReason);
      if (customer && String(customer.risk_flag ?? 'none') === 'blacklisted') {
        if (!overrideReason || !this.actorCanApprove(user, 'customers')) {
          throw new ApiError(
            'Customer is blacklisted. A manager/owner override with a reason is required.',
            'CUSTOMER_BLACKLISTED');
        }
        this.audit(user.id, 'customer.blacklistOverride', 'customers',
          String(customer.id), { reason: overrideReason, total });
      }
      if (customerId && customer &&
          customer.credit_limit_paisa !== null &&
          customer.credit_limit_paisa !== undefined) {
        const limit = Number(customer.credit_limit_paisa);
        const newDue = Math.max(0, total - advance);
        if (newDue > 0) {
          const currentDue = Number((this.one(
            `SELECT COALESCE(SUM(${ORDER_DUE_SQL}),0) AS due FROM orders o
             WHERE o.customer_id=? AND o.deleted_at IS NULL
               AND o.status NOT IN ('cancelled','returned')`, customerId) as Row).due);
          if (currentDue + newDue > limit) {
            const action = this.settingJson<string>('creditLimitAction', 'warn');
            const blocked = action === 'block';
            if (!overrideReason || (blocked && !this.actorCanApprove(user, 'customers'))) {
              throw new ApiError(
                `Credit limit exceeded: due ${formatBDT(currentDue)} + new ` +
                `${formatBDT(newDue)} over limit ${formatBDT(limit)}.` +
                (blocked ? ' A manager/owner override with a reason is required.'
                         : ' Confirm with a reason to proceed.'),
                blocked ? 'CREDIT_LIMIT_BLOCKED' : 'CREDIT_LIMIT_WARNING');
            }
            this.audit(user.id, 'customer.creditLimitOverride', 'customers',
              customerId, { reason: overrideReason, currentDue, newDue, limit, action });
          }
        }
      }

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
      this.run(`INSERT INTO orders(id,code,customer_id,status,date,phone,alt_phone,address,subtotal_paisa,
                discount_paisa,delivery_charge_paisa,total_paisa,advance_paisa,paid_paisa,payment_method,
                courier_id,tracking_id,internal_tracking_id,notes,instructions,user_id,created_at,updated_at,
                channel,tags,assigned_user_id,sale_type,delivery_zone_id,coupon_code,
                coupon_discount_paisa,price_tier)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        orderId, code, customerId, 'pending', date, phone, optString(p.altPhone), address,
        subtotal, discountTotal, delivery, total, advance,
        normalizePaymentMethod(optString(p.paymentMethod) ?? 'cod', { allowCod: true }),
        optString(p.courierId), optString(p.trackingId),
        // Internal tracking ID from birth (Track G): a slip can always
        // print a Tracking ID, courier ID or not.
        internalTrackingIdForOrderCode(code), optString(p.notes),
        optString(p.instructions), user.id, nowIso(), nowIso(),
        channel, JSON.stringify(tags), assignedUserId, saleType,
        zone ? String(zone.id) : null,
        coupon ? String(coupon.code) : null, couponDiscount, priceTier);
      if (coupon) {
        this.run('UPDATE coupons SET used_count=used_count+1, updated_at=? WHERE id=?',
          nowIso(), coupon.id);
      }
      for (const l of lines) {
        this.run(`INSERT INTO order_items(id,order_id,product_id,product_name,qty,unit_price_paisa,discount_paisa,total_paisa)
                  VALUES(?,?,?,?,?,?,?,?)`,
          id(), orderId, l.product.id, l.product.name, l.qty, l.unitPrice, l.discount, l.total);
        this.reserveStock(String(l.product.id), l.qty, orderId, user.id);
      }
      this.run('INSERT INTO order_status_history(id,order_id,from_status,to_status,user_id,created_at) VALUES(?,?,NULL,?,?,?)',
        id(), orderId, 'pending', user.id, nowIso());
      if (splitPayments) {
        for (const pay of splitPayments) {
          this.recordPayment({ direction: 'in', partyType: 'customer',
            partyId: customerId, orderId, amount: pay.amountPaisa,
            method: pay.method, accountId: pay.accountId,
            note: `${saleType === 'pos' ? 'POS sale' : 'Payment'} ${code}`,
            date, userId: user.id, ledgerCategory: 'advance' });
        }
      } else if (advance > 0) {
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

    // Coupon usage follows the order lifecycle: cancelling/returning
    // frees the use; reviving a cancelled/returned order re-checks limit.
    if (order.coupon_code) {
      const wasOut = from === 'cancelled' || from === 'returned';
      const isOut = to === 'cancelled' || to === 'returned';
      if (!wasOut && isOut) {
        this.run(`UPDATE coupons SET used_count=MAX(used_count-1,0), updated_at=?
                  WHERE code=? COLLATE NOCASE`, nowIso(), order.coupon_code);
      } else if (wasOut && !isOut) {
        const coupon = this.one(
          'SELECT * FROM coupons WHERE code=? COLLATE NOCASE AND deleted_at IS NULL',
          order.coupon_code);
        if (coupon && coupon.usage_limit !== null &&
            Number(coupon.used_count) >= Number(coupon.usage_limit)) {
          throw new ApiError('Coupon usage limit reached', 'COUPON_INVALID');
        }
        if (coupon) {
          this.run('UPDATE coupons SET used_count=used_count+1, updated_at=? WHERE id=?',
            nowIso(), coupon.id);
        }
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
      if (data.channel !== undefined) cols.channel = this.channelOf(data.channel);
      if (data.tags !== undefined) cols.tags = JSON.stringify(this.normalizeTags(data.tags));
      if (data.assignedUserId !== undefined) {
        const assigned = optString(data.assignedUserId);
        if (assigned && !this.one(
          'SELECT id FROM users WHERE id=? AND deleted_at IS NULL AND active=1', assigned)) {
          throw new ApiError('Assigned user not found');
        }
        cols.assigned_user_id = assigned;
      }
      if (data.deliveryZoneId !== undefined) {
        const zoneId = optString(data.deliveryZoneId);
        if (zoneId && !this.one(
          'SELECT id FROM delivery_zones WHERE id=? AND deleted_at IS NULL', zoneId)) {
          throw new ApiError('Delivery zone not found');
        }
        cols.delivery_zone_id = zoneId;
      }
      if (cols.payment_method !== undefined && cols.payment_method !== null) {
        cols.payment_method = normalizePaymentMethod(cols.payment_method, { allowCod: true });
      }
      if (data.deliveryChargePaisa !== undefined) {
        if (Number(order.revenue_recognized) === 1) throw new ApiError('Cannot change delivery charge after delivery');
        const delivery = intField(data.deliveryChargePaisa, 'deliveryChargePaisa', 0, 0);
        cols.delivery_charge_paisa = delivery;
        cols.total_paisa = Number(order.subtotal_paisa) - Number(order.discount_paisa)
          - Number(order.coupon_discount_paisa ?? 0) + delivery;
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
      channel: src.channel ?? 'other',
      tags: (() => { try { return JSON.parse(String(src.tags ?? '[]')); } catch { return []; } })(),
      assignedUserId: src.assigned_user_id ?? null,
      deliveryZoneId: src.delivery_zone_id ?? null,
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
    const where: string[] = []; const args: unknown[] = [];
    const status = p.status ?? (p.filters as Params | undefined)?.status;
    if (status) { where.push('pu.status = ?'); args.push(status); }
    if (p.search) {
      where.push('(s.name LIKE ? OR pu.reference LIKE ? OR pu.notes LIKE ?)');
      for (let i = 0; i < 3; i++) args.push(`%${String(p.search)}%`);
    }
    const rows = this.all(
      `SELECT pu.*, s.name AS supplier_name, (pu.received_total_paisa-pu.paid_paisa) AS due_paisa
       FROM purchases pu LEFT JOIN suppliers s ON s.id=pu.supplier_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY pu.created_at DESC LIMIT ? OFFSET ?`,
      ...args, limit, intField(p.offset, 'offset', 0));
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
    out.duePaisa = Number(pu.received_total_paisa ?? pu.total_paisa) - Number(pu.paid_paisa);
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
      this.run(`INSERT INTO purchases(id,supplier_id,date,subtotal_paisa,discount_paisa,total_paisa,paid_paisa,received_total_paisa,status,notes,user_id,expected_at,reference,created_at)
                VALUES(?,?,?,?,?,?,0,?,'received',?,?,?,?,?)`,
        purchaseId, supplierId, date, subtotal, discount, total, total,
        optString(p.notes), user.id, optString(p.expectedAt),
        optString(p.reference), nowIso());
      for (const l of lines) {
        this.run('INSERT INTO purchase_items(id,purchase_id,product_id,qty,received_qty,unit_cost_paisa,total_paisa) VALUES(?,?,?,?,?,?,?)',
          id(), purchaseId, l.product.id, l.qty, l.qty, l.unitCost, l.qty * l.unitCost);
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
      const due = Number(pu.received_total_paisa ?? pu.total_paisa) - Number(pu.paid_paisa);
      if (due <= 0) {
        throw new ApiError('Nothing is payable yet: supplier payable is recognised on receiving');
      }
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
      if (/^(MRQ|ZRV)-/i.test(String(p.search).trim())) {
        const clauses: string[] = [];
        for (const term of trackingSearchTerms(String(p.search))) {
          clauses.push('(s.internal_tracking_id LIKE ? OR o.internal_tracking_id LIKE ?)');
          args.push(`${term}%`, `${term}%`);
        }
        clauses.push('(s.tracking_id LIKE ? OR o.tracking_id LIKE ?)');
        args.push(`%${String(p.search).trim()}%`, `%${String(p.search).trim()}%`);
        where.push(`(${clauses.join(' OR ')})`);
      } else {
        where.push(`(o.code LIKE ? OR s.tracking_id LIKE ? OR o.tracking_id LIKE ?
          OR s.internal_tracking_id LIKE ? OR o.internal_tracking_id LIKE ?)`);
        for (let i = 0; i < 5; i++) args.push(`%${String(p.search)}%`);
      }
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
        if (order.coupon_code) {
          this.run(`UPDATE coupons SET used_count=MAX(used_count-1,0), updated_at=?
                    WHERE code=? COLLATE NOCASE`, nowIso(), order.coupon_code);
        }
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
  /** [from, toExclusive) bounds for delivered_at: equivalent to
   *  date(delivered_at) BETWEEN from AND to for ISO timestamps, but
   *  index-friendly (idx_orders_delivered) — date() defeated the index. */
  private deliveredRange(from: string, to: string): [string, string] {
    const end = new Date(`${to}T00:00:00.000Z`);
    end.setUTCDate(end.getUTCDate() + 1);
    return [from, end.toISOString().slice(0, 10)];
  }
  /** Revenue/COGS/expense aggregates. Revenue recognised on delivery, net of returns. */
  private financials(from: string, to: string): Row {
    const [dFrom, dTo] = this.deliveredRange(from, to);
    const rev = this.one(
      `SELECT COALESCE(SUM(total_paisa),0) AS revenue, COALESCE(SUM(cogs_paisa),0) AS cogs
       FROM orders WHERE revenue_recognized=1 AND delivered_at >= ? AND delivered_at < ?
         AND deleted_at IS NULL`,
      dFrom, dTo) as Row;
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
    const [dFrom, dTo] = this.deliveredRange(from, to);
    // KPI semantics (one explicit basis per figure — never mixed):
    //  - ordersCreated: orders whose order date falls in [from, to]
    //    (the creation cohort for the period).
    //  - deliveredInPeriod: orders delivered in [from, to], by
    //    delivered_at — the same basis as recognised revenue, so a
    //    period never shows revenue with zero deliveries (or vice versa).
    //  - pendingNow / processingNow: orders currently in those states,
    //    all-time — the actionable queue right now, regardless of the
    //    selected period.
    // ordersByStatus is the creation cohort broken down by CURRENT
    // status, so it always sums to ordersCreated; its pending/delivered
    // cells are cohort figures and deliberately differ from
    // pendingNow/deliveredInPeriod when orders cross period boundaries.
    // Legacy aliases: totalOrders=ordersCreated,
    // pendingOrders=pendingNow, processingOrders=processingNow,
    // deliveredOrders=deliveredInPeriod. cancelledOrders/returnedOrders
    // stay creation-cohort figures (ordersByStatus cells).
    const byStatus: Record<string, number> = {};
    for (const s of ORDER_STATUSES) byStatus[s] = 0;
    for (const r of this.all(
      `SELECT status, COUNT(*) AS n FROM orders WHERE deleted_at IS NULL AND date BETWEEN ? AND ? GROUP BY status`, from, to)) {
      byStatus[String(r.status)] = Number(r.n);
    }
    const ordersCreated = Object.values(byStatus).reduce((a, b) => a + b, 0);
    const nowCounts = this.one(
      `SELECT COALESCE(SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END),0) AS pending,
              COALESCE(SUM(CASE WHEN status IN ('confirmed','processing','ready_to_ship')
                           THEN 1 ELSE 0 END),0) AS processing
       FROM orders WHERE deleted_at IS NULL`) as Row;
    const pendingNow = Number(nowCounts.pending);
    const processingNow = Number(nowCounts.processing);
    const deliveredInPeriod = Number((this.one(
      `SELECT COUNT(*) AS n FROM orders WHERE revenue_recognized=1
       AND status='delivered' AND deleted_at IS NULL
       AND delivered_at >= ? AND delivered_at < ?`, dFrom, dTo) as Row).n);
    const prod = this.one(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN current_stock > 0 AND current_stock <= min_stock THEN 1 ELSE 0 END) AS low,
              SUM(CASE WHEN current_stock <= 0 THEN 1 ELSE 0 END) AS out
       FROM products WHERE deleted_at IS NULL AND status='active'`) as Row;
    // Courier COD awaiting settlement, per delivered order:
    //   codDue = total - advance - collected,
    // where collected = paid_paisa - advance_paisa (every later
    // collection, including settled COD allocations, since paid_paisa
    // includes both). So codDue is the still-unpaid balance the courier
    // holds; it equals the shipment's cod_amount - settled_amount under
    // the maintained invariant cod = settled + max(total - paid, 0).
    // courierPendingPaisa is the sum of codDue over ALL qualifying
    // orders, so courierCodItems (top 8) always reconciles with it:
    // sum(items) <= courierPendingPaisa, equal when there are <= 8.
    const codDueSql =
      '(o.total_paisa - o.advance_paisa - (o.paid_paisa - o.advance_paisa))';
    const codWhere =
      `o.deleted_at IS NULL AND o.status='delivered' AND ${codDueSql} > 0
       AND EXISTS (SELECT 1 FROM shipments s WHERE s.order_id = o.id
                   AND s.status='delivered' AND s.settlement_status != 'settled')`;
    const courierPending = this.one(
      `SELECT COALESCE(SUM(${codDueSql}),0) AS total, COUNT(*) AS n
       FROM orders o WHERE ${codWhere}`) as Row;
    const courierCodItems = this.all(
      `SELECT o.code AS code,
              COALESCE((SELECT cu.name FROM shipments s
                        LEFT JOIN couriers cu ON cu.id = s.courier_id
                        WHERE s.order_id = o.id AND s.status='delivered'
                          AND s.settlement_status != 'settled'
                        ORDER BY s.created_at DESC LIMIT 1), '—') AS courier_name,
              ${codDueSql} AS cod_due_paisa
       FROM orders o WHERE ${codWhere}
       ORDER BY cod_due_paisa DESC, o.delivered_at ASC, o.code ASC LIMIT 8`)
      .map((r) => ({ code: String(r.code), courierName: String(r.courier_name),
        codDuePaisa: Number(r.cod_due_paisa) }));
    // Customer due excludes delivered COD held by couriers (receivable,
    // shown separately as courierPending) — counting both double-counts.
    const customerDue = this.one(
      `SELECT COALESCE(SUM(${ORDER_DUE_SQL}),0) AS total FROM orders o
       WHERE o.deleted_at IS NULL AND o.status NOT IN ('cancelled','returned')`) as Row;
    const supplierDue = this.one(
      'SELECT COALESCE(SUM(received_total_paisa-paid_paisa),0) AS total FROM purchases') as Row;
    const dailySeries = this.all(
      `SELECT date(delivered_at) AS date, SUM(total_paisa) AS sales_paisa, COUNT(*) AS orders
       FROM orders WHERE revenue_recognized=1 AND deleted_at IS NULL
         AND delivered_at >= ? AND delivered_at < ?
       GROUP BY date(delivered_at) ORDER BY date`, dFrom, dTo)
      .map((r) => ({ date: r.date, salesPaisa: Number(r.sales_paisa), orders: Number(r.orders) }));
    // Delivered revenue by hour of day for the period: always 24
    // zero-filled buckets. Gross delivered total_paisa (same basis as
    // dailySeries, so the buckets sum to the dailySeries total; returns
    // carry no hour and are netted only in period/monthly revenue).
    // Hour is local wall-clock ('localtime') so the widget reads as the
    // shop's day, while period membership follows delivered_at as above.
    const hourlyByHour = new Map<number, { revenuePaisa: number; orders: number }>();
    for (const r of this.all(
      `SELECT CAST(strftime('%H', delivered_at, 'localtime') AS INTEGER) AS hour,
              SUM(total_paisa) AS revenue_paisa, COUNT(*) AS orders
       FROM orders WHERE revenue_recognized=1 AND deleted_at IS NULL
         AND delivered_at >= ? AND delivered_at < ?
       GROUP BY hour`, dFrom, dTo)) {
      hourlyByHour.set(Number(r.hour),
        { revenuePaisa: Number(r.revenue_paisa), orders: Number(r.orders) });
    }
    const hourlySeries = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      label: `${String(hour).padStart(2, '0')}:00`,
      revenuePaisa: hourlyByHour.get(hour)?.revenuePaisa ?? 0,
      orders: hourlyByHour.get(hour)?.orders ?? 0,
    }));
    // Current calendar month (independent of the selected period; this
    // feeds the monthly-goal widget): one zero-filled row per elapsed
    // day, revenue net of returns dated that day — so the final
    // cumulative equals financials(monthStart, today).revenue.
    const monthToday = today();
    const monthStart = `${monthToday.slice(0, 7)}-01`;
    const dayOfMonth = Number(monthToday.slice(8, 10));
    const daysInMonth = new Date(
      Date.UTC(Number(monthToday.slice(0, 4)), Number(monthToday.slice(5, 7)), 0),
    ).getUTCDate();
    const monthGross = new Map<string, number>();
    for (const r of this.all(
      `SELECT date(delivered_at) AS date, SUM(total_paisa) AS revenue_paisa
       FROM orders WHERE revenue_recognized=1 AND deleted_at IS NULL
         AND delivered_at >= ? AND delivered_at < ?
       GROUP BY date(delivered_at)`,
      ...this.deliveredRange(monthStart, monthToday))) {
      monthGross.set(String(r.date), Number(r.revenue_paisa));
    }
    const monthReturns = new Map<string, number>();
    for (const r of this.all(
      `SELECT date, SUM(value_paisa) AS value_paisa FROM returns
       WHERE date BETWEEN ? AND ? GROUP BY date`, monthStart, monthToday)) {
      monthReturns.set(String(r.date), Number(r.value_paisa));
    }
    let monthlyCumulative = 0;
    const monthlyDaily = Array.from({ length: dayOfMonth }, (_, i) => {
      const date = `${monthToday.slice(0, 8)}${String(i + 1).padStart(2, '0')}`;
      const revenuePaisa = (monthGross.get(date) ?? 0) - (monthReturns.get(date) ?? 0);
      monthlyCumulative += revenuePaisa;
      return { date, revenuePaisa, cumulativePaisa: monthlyCumulative };
    });
    const monthlyRevenuePaisa = monthlyCumulative;
    // Run-rate projection for the full month at the elapsed pace.
    const monthlyProjectedPaisa =
      Math.round(monthlyRevenuePaisa / dayOfMonth * daysInMonth);
    const monthlyTargetPaisa =
      this.settingJson<number | null>('monthlySalesTargetPaisa', null);
    // Revenue still needed per remaining day (today included) to hit
    // the monthly target; 0 once reached, null when no target is set.
    const monthlyRemainingPerDayPaisa =
      monthlyTargetPaisa === null || !(monthlyTargetPaisa > 0) ? null
        : monthlyRevenuePaisa >= monthlyTargetPaisa ? 0
          : Math.ceil((monthlyTargetPaisa - monthlyRevenuePaisa)
              / (daysInMonth - dayOfMonth + 1));
    const notifications: { type: string; message: string; count: number }[] = [];
    const push = (type: string, message: string, count: number): void => {
      if (count > 0) notifications.push({ type, message, count });
    };
    push('low_stock', 'Products at or below minimum stock', Number(prod.low ?? 0));
    push('out_of_stock', 'Products out of stock', Number(prod.out ?? 0));
    push('pending_orders', 'Orders pending confirmation', pendingNow);
    push('courier_pending', 'Delivered parcels awaiting courier settlement',
      Number(courierPending.n ?? 0));
    push('failed_delivery', 'Returned parcels', byStatus.returned);
    push('followups_due', 'Follow-ups due today or overdue',
      Number((this.one(`SELECT COUNT(*) AS n FROM followups
                        WHERE done_at IS NULL AND date(due_at) <= date('now')`) as Row).n));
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
      ordersCreated, deliveredInPeriod, pendingNow, processingNow,
      totalOrders: ordersCreated,
      ordersByStatus: byStatus,
      pendingOrders: pendingNow,
      processingOrders: processingNow,
      deliveredOrders: deliveredInPeriod,
      cancelledOrders: byStatus.cancelled,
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
      dailySeries, hourlySeries, notifications,
      monthlyDaily, monthlyRevenuePaisa,
      monthRevenuePaisa: monthlyRevenuePaisa,
      monthlyProjectedPaisa, monthlyRemainingPerDayPaisa,
      courierCodItems,
      business: this.business() ? pub(this.business()) : null,
      // Wave-2 widgets: monthly goal, top channel, follow-ups due.
      monthlySalesTargetPaisa: monthlyTargetPaisa,
      monthlyTargetPaisa,
      topChannel: (() => {
        const r = this.one(
          `SELECT channel, COUNT(*) AS orders,
                  COALESCE(SUM(total_paisa),0) AS revenue_paisa
           FROM orders WHERE revenue_recognized=1 AND deleted_at IS NULL
             AND delivered_at >= ? AND delivered_at < ?
           GROUP BY channel ORDER BY revenue_paisa DESC LIMIT 1`, dFrom, dTo);
        return r ? { channel: r.channel, orders: Number(r.orders),
          revenuePaisa: Number(r.revenue_paisa) } : null;
      })(),
      followupsDue: Number((this.one(
        `SELECT COUNT(*) AS n FROM followups
         WHERE done_at IS NULL AND date(due_at) <= date('now')`) as Row).n),
      followupsOverdue: Number((this.one(
        `SELECT COUNT(*) AS n FROM followups
         WHERE done_at IS NULL AND date(due_at) < date('now')`) as Row).n),
    };
  }

  private reportRun(p: Params): { name: string; columns: string[]; rows: Row[]; totals: Record<string, number> } {
    const name = String(p.name ?? '').toLowerCase().replace(/_/g, '-');
    const { from, to } = this.range(p);
    const [dFrom, dTo] = this.deliveredRange(from, to);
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
                    FROM orders WHERE revenue_recognized=1 AND delivered_at >= ? AND delivered_at < ?
                    GROUP BY date(delivered_at) ORDER BY date`, dFrom, dTo),
          ['orders', 'revenue_paisa', 'cogs_paisa', 'gross_profit_paisa']);
      case 'weekly-sales':
        return mk(['week', 'orders', 'revenue_paisa', 'cogs_paisa'],
          this.all(`SELECT strftime('%Y-W%W', delivered_at) AS week, COUNT(*) AS orders,
                    SUM(total_paisa) AS revenue_paisa, SUM(cogs_paisa) AS cogs_paisa
                    FROM orders WHERE revenue_recognized=1 AND delivered_at >= ? AND delivered_at < ?
                    GROUP BY week ORDER BY week`, dFrom, dTo), ['orders', 'revenue_paisa']);
      case 'monthly-sales':
        return mk(['month', 'orders', 'revenue_paisa', 'cogs_paisa'],
          this.all(`SELECT strftime('%Y-%m', delivered_at) AS month, COUNT(*) AS orders,
                    SUM(total_paisa) AS revenue_paisa, SUM(cogs_paisa) AS cogs_paisa
                    FROM orders WHERE revenue_recognized=1 AND delivered_at >= ? AND delivered_at < ?
                    GROUP BY month ORDER BY month`, dFrom, dTo), ['orders', 'revenue_paisa']);
      case 'yearly-sales':
        return mk(['year', 'orders', 'revenue_paisa', 'cogs_paisa'],
          this.all(`SELECT strftime('%Y', delivered_at) AS year, COUNT(*) AS orders,
                    SUM(total_paisa) AS revenue_paisa, SUM(cogs_paisa) AS cogs_paisa
                    FROM orders WHERE revenue_recognized=1 AND delivered_at >= ? AND delivered_at < ?
                    GROUP BY year ORDER BY year`, dFrom, dTo), ['orders', 'revenue_paisa']);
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
                    WHERE o.revenue_recognized=1 AND o.delivered_at >= ? AND o.delivered_at < ?
                    GROUP BY oi.product_id, oi.product_name ORDER BY revenue_paisa DESC`, dFrom, dTo),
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
                    WHERE o.revenue_recognized=1 AND o.delivered_at >= ? AND o.delivered_at < ?
                    GROUP BY category ORDER BY revenue_paisa DESC`, dFrom, dTo),
          ['orders', 'qty_sold', 'revenue_paisa', 'cogs_paisa', 'gross_profit_paisa']);
      case 'purchases':
        return mk(['date', 'supplier_name', 'status', 'total_paisa', 'received_total_paisa', 'paid_paisa', 'due_paisa'],
          this.all(`SELECT pu.date, s.name AS supplier_name, pu.status, pu.total_paisa, pu.received_total_paisa, pu.paid_paisa,
                    (pu.received_total_paisa-pu.paid_paisa) AS due_paisa FROM purchases pu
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
                    COALESCE(SUM(pu.received_total_paisa-pu.paid_paisa),0) AS due_paisa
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
          this.all(`SELECT s.name, s.phone, SUM(pu.received_total_paisa-pu.paid_paisa) AS due_paisa
                    FROM purchases pu JOIN suppliers s ON s.id=pu.supplier_id
                    GROUP BY s.id HAVING due_paisa > 0 ORDER BY due_paisa DESC`), ['due_paisa']);
      case 'returns': case 'refunds':
        return mk(['date', 'order_code', 'type', 'value_paisa', 'refund_paisa', 'reason'],
          this.all(`SELECT r.date, o.code AS order_code, r.type, r.value_paisa, r.refund_paisa, r.reason
                    FROM returns r JOIN orders o ON o.id=r.order_id
                    WHERE r.date BETWEEN ? AND ? ORDER BY r.date`, from, to),
          ['value_paisa', 'refund_paisa']);
      case 'sales-by-channel': case 'channel-sales': {
        const rows = this.all(
          `SELECT o.channel,
                  SUM(CASE WHEN o.status != 'cancelled' THEN 1 ELSE 0 END) AS orders,
                  SUM(CASE WHEN o.revenue_recognized=1 THEN 1 ELSE 0 END) AS delivered,
                  SUM(CASE WHEN o.status='returned' THEN 1 ELSE 0 END) AS returned,
                  COALESCE(SUM(CASE WHEN o.revenue_recognized=1 THEN o.total_paisa ELSE 0 END),0) AS revenue_paisa,
                  COALESCE(SUM(CASE WHEN o.revenue_recognized=1 THEN o.cogs_paisa ELSE 0 END),0) AS cogs_paisa
           FROM orders o WHERE o.deleted_at IS NULL AND o.date BETWEEN ? AND ?
           GROUP BY o.channel ORDER BY revenue_paisa DESC`, from, to)
          .map((r) => {
            const delivered = Number(r.delivered), returned = Number(r.returned);
            const finished = delivered + returned;
            return { ...r,
              return_pct: finished > 0
                ? Math.round(returned / finished * 1000) / 10 : null,
              gross_profit_paisa: Number(r.revenue_paisa) - Number(r.cogs_paisa),
              avg_order_value_paisa: delivered > 0
                ? Math.round(Number(r.revenue_paisa) / delivered) : 0 };
          });
        return mk(['channel', 'orders', 'delivered', 'returned', 'return_pct',
          'revenue_paisa', 'cogs_paisa', 'gross_profit_paisa', 'avg_order_value_paisa'],
          rows, ['orders', 'delivered', 'returned', 'revenue_paisa', 'gross_profit_paisa']);
      }
      case 'staff-performance': {
        const period = from.slice(0, 7);
        const rows = this.all(
          `SELECT u.name AS staff_name, u.username,
                  COALESCE(a.orders,0) AS orders,
                  COALESCE(a.delivered,0) AS delivered,
                  COALESCE(a.returned,0) AS returned,
                  COALESCE(a.revenue_paisa,0) AS revenue_paisa,
                  COALESCE(t.target_paisa,0) AS target_paisa,
                  COALESCE(t.target_orders,0) AS target_orders
           FROM users u
           LEFT JOIN (
             SELECT COALESCE(assigned_user_id, user_id) AS uid,
                    SUM(CASE WHEN status != 'cancelled' THEN 1 ELSE 0 END) AS orders,
                    SUM(CASE WHEN revenue_recognized=1 THEN 1 ELSE 0 END) AS delivered,
                    SUM(CASE WHEN status='returned' THEN 1 ELSE 0 END) AS returned,
                    COALESCE(SUM(CASE WHEN revenue_recognized=1 THEN total_paisa ELSE 0 END),0) AS revenue_paisa
             FROM orders WHERE deleted_at IS NULL AND date BETWEEN ? AND ?
             GROUP BY uid) a ON a.uid = u.id
           LEFT JOIN sales_targets t ON t.user_id=u.id AND t.period=?
           WHERE u.deleted_at IS NULL AND u.active=1
           ORDER BY revenue_paisa DESC`, from, to, period)
          .map((r) => ({ ...r, period,
            target_pct: Number(r.target_paisa) > 0
              ? Math.round(Number(r.revenue_paisa) / Number(r.target_paisa) * 1000) / 10
              : null }));
        return mk(['staff_name', 'username', 'orders', 'delivered', 'returned',
          'revenue_paisa', 'target_paisa', 'target_orders', 'target_pct'],
          rows, ['orders', 'delivered', 'revenue_paisa']);
      }
      case 'high-return-customers': case 'customer-risk': {
        const rows = this.all(
          `SELECT o.phone, MAX(c.name) AS customer_name,
                  MAX(COALESCE(c.risk_flag,'none')) AS risk_flag,
                  COUNT(*) AS orders,
                  SUM(CASE WHEN o.revenue_recognized=1 THEN 1 ELSE 0 END) AS delivered,
                  SUM(CASE WHEN o.status='returned' THEN 1 ELSE 0 END) AS returned,
                  MAX(o.date) AS last_order_date
           FROM orders o LEFT JOIN customers c ON c.phone = o.phone AND c.deleted_at IS NULL
           WHERE o.deleted_at IS NULL AND o.phone IS NOT NULL AND o.phone != ''
           GROUP BY o.phone
           HAVING returned > 0
           ORDER BY returned DESC, orders DESC`)
          .map((r) => {
            const finished = Number(r.delivered) + Number(r.returned);
            return { ...r, return_pct: finished > 0
              ? Math.round(Number(r.returned) / finished * 1000) / 10 : null };
          })
          .sort((a, b) => Number(b.return_pct ?? 0) - Number(a.return_pct ?? 0));
        return mk(['customer_name', 'phone', 'risk_flag', 'orders', 'delivered',
          'returned', 'return_pct', 'last_order_date'], rows, ['orders', 'returned']);
      }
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
          'sales-by-channel, staff-performance, high-return-customers, ' +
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
    // Wave-2: dashboard monthly goal (integration note), khata credit-limit
    // behaviour, static payment-info shown on invoices (labelled copy-number).
    'monthlySalesTargetPaisa', 'creditLimitAction',
    'paymentInfoMethod', 'paymentInfoNumber', 'paymentInfoName',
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
    // Dimensions/aspect/alpha for the Settings logo preview (null unset).
    out.logoInfo = readLogoInfo(this.brandingDeps());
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
    if (data.monthlySalesTargetPaisa !== undefined &&
        data.monthlySalesTargetPaisa !== null &&
        !(Number.isInteger(data.monthlySalesTargetPaisa) &&
          (data.monthlySalesTargetPaisa as number) >= 0)) {
      throw new ApiError('monthlySalesTargetPaisa must be a non-negative integer amount in paisa');
    }
    if (data.creditLimitAction !== undefined &&
        !['warn', 'block'].includes(String(data.creditLimitAction))) {
      throw new ApiError("creditLimitAction must be 'warn' or 'block'");
    }
    if (data.paymentInfoMethod !== undefined && data.paymentInfoMethod !== null &&
        String(data.paymentInfoMethod).trim() !== '') {
      normalizePaymentMethod(data.paymentInfoMethod);
    }
    for (const k of ['paymentInfoNumber', 'paymentInfoName']) {
      if (data[k] !== undefined && data[k] !== null && typeof data[k] !== 'string') {
        throw new ApiError(`${k} must be a string`);
      }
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
    return this.createBackup(optString(p.dir) ?? this.backupDir(), 'merqo-backup');
  }

  /**
   * Delete all but the newest `keep` automatic backups in `dir`.
   * Only files this app created as auto-backups (merqo-auto-backup-*.db,
   * plus legacy zorvian-auto-backup-*.db from before the rebrand, rotated
   * together by age) are ever touched; manual backups (either prefix)
   * and unrelated files are preserved.
   * Returns the deleted file paths.
   */
  rotateAutoBackups(dir: string, keep: number): string[] {
    const keepN = Math.max(1, Math.min(365, Math.floor(keep) || 14));
    let names: string[];
    try { names = fs.readdirSync(dir); } catch { return []; }
    const autos = names
      .filter((n) => /^(merqo|zorvian)-auto-backup-.*\.db$/.test(n))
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
      const backup = this.createBackup(dir, 'merqo-auto-backup');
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

  /** Core tables every MERQO database (schema v1+, incl. legacy
   *  zorvian-*.db backups) must contain. Restore is filename-agnostic:
   *  merqo-*.db and zorvian-*.db backups restore identically. */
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
      // SECURITY (H6): require the full MERQO schema, not just `orders`.
      const tables = new Set((db.prepare(
        "SELECT name FROM sqlite_master WHERE type='table'").all() as Row[])
        .map((r) => String(r.name)));
      const missing = ZorvianService.REQUIRED_TABLES.filter((t) => !tables.has(t));
      if (missing.length) {
        return { ok: false, detail: `Not a MERQO database (missing tables: ${missing.join(', ')})` };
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
    const safety = path.join(safetyDir, `merqo-pre-restore-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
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
    this.lanHost = new LanHost(
      (method, params, remote) => this.dispatchFromLan(method, params, remote),
      this.opts.version ?? '1.0.0');
    const actual = await this.lanHost.start(port);
    this.mode = 'host';
    this.setSetting('lan_host_port', String(actual));
    return { ...(await this.lanStatus()), port: actual };
  }
  private async lanStop(): Promise<unknown> {
    if (this.lanHost) { await this.lanHost.stop(); this.lanHost = null; }
    if (this.mode === 'host') this.mode = 'standalone';
    return this.lanStatus();
  }
  private async lanConnect(p: Params): Promise<unknown> {
    let url = reqString(p.url, 'url').replace(/\/+$/, '');
    if (!/^https?:\/\//.test(url)) url = `http://${url}`;
    const started = Date.now();
    let res: Response;
    try {
      res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(5000) });
    } catch {
      throw new ApiError(
        `Cannot reach MERQO LAN host at ${url}. Check the host PC is on, ` +
        'host mode is started, both PCs are on the same network, and ' +
        'Windows Firewall allows MERQO on Private networks.',
        'HOST_UNREACHABLE');
    }
    if (!res.ok) {
      throw new ApiError(`Host at ${url} responded with HTTP ${res.status}`);
    }
    const info = (await res.json()) as Row;
    // Internal protocol id: 'zorvian' (all versions) or 'merqo'.
    if (info.app !== 'zorvian' && info.app !== 'merqo') {
      throw new ApiError(
        'That address is not a MERQO LAN host. Check the host address ' +
        'and port shown on the host PC.');
    }
    this.hostUrl = url;
    this.mode = 'client';
    this.lanHostInfo = info;
    this.noteLanSuccess(Date.now() - started);
    return { ...(await this.lanStatus(false)), hostInfo: info };
  }
  private async lanDisconnect(): Promise<unknown> {
    this.stopLanReconnect();
    this.mode = this.lanHost ? 'host' : 'standalone';
    this.hostUrl = null;
    this.lanConnected = false;
    this.lanLatencyMs = null;
    this.lanLastError = null;
    this.lanHostInfo = null;
    return this.lanStatus(false);
  }
  /**
   * lan.status — UI connection indicator contract:
   * { mode, hostUrl, host, hostPort, hosting, connected, latencyMs,
   *   lastError, lastCheckedAt, transport, trustedNetworkWarning,
   *   warning, demo, readOnly }
   * In client mode this probes /health (2.5s cap) so `connected` and
   * `latencyMs` are fresh; pass probe=false internally after a call
   * that just measured latency.
   */
  private async lanStatus(probe = true): Promise<Row> {
    if (probe && this.mode === 'client' && this.hostUrl && !this.demo) {
      const ok = await this.probeLanHost();
      if (!ok) this.scheduleLanReconnect();
    }
    const hosting = !!this.lanHost;
    return {
      mode: this.mode, hostUrl: this.hostUrl, host: this.hostUrl,
      hostPort: this.lanHost?.port ?? null, hosting,
      connected: this.mode === 'client' ? this.lanConnected : hosting,
      latencyMs: this.mode === 'client' ? this.lanLatencyMs : null,
      lastError: this.mode === 'client' ? this.lanLastError : null,
      lastCheckedAt: this.lanLastCheckedAt,
      hostInfo: this.lanHostInfo,
      transport: 'http-plaintext',
      trustedNetworkWarning: true,
      warning:
        'LAN mode uses plaintext HTTP on your local network. Use it only ' +
        'on a trusted private network (shop router, strong Wi-Fi ' +
        'password, no port-forwarding to the internet).',
      demo: this.demo, readOnly: this.demo,
    };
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
            COALESCE(SUM(pu.received_total_paisa-pu.paid_paisa),0) AS due_paisa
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
    const generatedAt = nowIso();
    // Suggested folder/pack name for the renderer to save under; inner
    // CSV filenames stay stable (products.csv, orders.csv, …).
    const packName = `merqo-export-pack-${generatedAt.slice(0, 10)}`;
    return { files, counts, generatedAt, packName, folderName: packName };
  }

  // ---------- Wave-2 competitor features ----------
  private actorCanApprove(user: Row, module: string): boolean {
    return Number(user.role_is_owner) === 1 ||
      hasPermission(user.permissions, module, 'approve') ||
      hasPermission(user.permissions, module, 'manage');
  }
  private normalizeTags(raw: unknown): string[] {
    if (raw === undefined || raw === null) return [];
    const list = Array.isArray(raw) ? raw
      : typeof raw === 'string' ? raw.split(',') : null;
    if (!list) throw new ApiError('tags must be a list of strings');
    const tags = [...new Set(list.map((t) => String(t).trim()).filter(Boolean))];
    if (tags.length > 10 || tags.some((t) => t.length > 40)) {
      throw new ApiError('tags: at most 10 tags of 40 characters each');
    }
    return tags;
  }
  private channelOf(raw: unknown, fallback = 'other'): string {
    const channel = String(raw ?? fallback).trim().toLowerCase();
    if (!(ORDER_CHANNELS as readonly string[]).includes(channel)) {
      throw new ApiError(`Invalid channel: ${channel}. Use one of: ${ORDER_CHANNELS.join(', ')}`);
    }
    return channel;
  }

  /** Delivery-zone charge: base + weight steps beyond the first step;
   *  free at/above the threshold (equal = free). Weight 0 (unknown)
   *  never adds steps. */
  private zoneCharge(zone: Row, merchandisePaisa: number, weightGrams: number):
    { chargePaisa: number; freeDelivery: boolean; weightSteps: number;
      amountToFreePaisa: number | null } {
    const freeAbove = zone.free_above_paisa === null || zone.free_above_paisa === undefined
      ? null : Number(zone.free_above_paisa);
    const freeDelivery = freeAbove !== null && merchandisePaisa >= freeAbove;
    const step = Number(zone.weight_step_grams ?? 0);
    const extra = Number(zone.extra_per_step_paisa ?? 0);
    const weightSteps = step > 0 && weightGrams > step
      ? Math.ceil((weightGrams - step) / step) : 0;
    return {
      chargePaisa: freeDelivery ? 0 : Number(zone.charge_paisa) + weightSteps * extra,
      freeDelivery, weightSteps,
      amountToFreePaisa: freeAbove === null ? null
        : Math.max(0, freeAbove - merchandisePaisa),
    };
  }
  private deliveryZoneQuote(p: Params): unknown {
    const zone = p.zoneId
      ? this.one('SELECT * FROM delivery_zones WHERE id=? AND deleted_at IS NULL', String(p.zoneId))
      : this.one(`SELECT * FROM delivery_zones WHERE deleted_at IS NULL AND active=1
                  ORDER BY is_default DESC, charge_paisa LIMIT 1`);
    if (!zone) throw new ApiError('Delivery zone not found');
    const merchandise = intField(p.merchandisePaisa ?? p.subtotalPaisa, 'merchandisePaisa', 0, 0);
    let weight = intField(p.weightGrams, 'weightGrams', 0, 0);
    if (Array.isArray(p.items)) {
      weight = 0;
      for (const it of p.items as Params[]) {
        const prod = this.product(reqString(it.productId, 'productId'));
        weight += Number(prod.weight_grams ?? 0) * intField(it.qty, 'qty', 1, 1);
      }
    }
    return { zone: pub(zone), weightGrams: weight,
      ...this.zoneCharge(zone, merchandise, weight) };
  }

  private couponDiscountCalc(coupon: Row, basisPaisa: number, dateStr: string): number {
    if (!Number(coupon.active)) throw new ApiError('Coupon is not active', 'COUPON_INVALID');
    if (coupon.starts_at && dateStr < String(coupon.starts_at).slice(0, 10)) {
      throw new ApiError('Coupon is not valid yet', 'COUPON_INVALID');
    }
    if (coupon.ends_at && dateStr > String(coupon.ends_at).slice(0, 10)) {
      throw new ApiError('Coupon has expired', 'COUPON_INVALID');
    }
    if (coupon.usage_limit !== null && coupon.usage_limit !== undefined &&
        Number(coupon.used_count) >= Number(coupon.usage_limit)) {
      throw new ApiError('Coupon usage limit reached', 'COUPON_INVALID');
    }
    if (basisPaisa < Number(coupon.min_order_paisa ?? 0)) {
      throw new ApiError(
        `Coupon needs a minimum order of ${formatBDT(Number(coupon.min_order_paisa))}`,
        'COUPON_INVALID');
    }
    let discount = coupon.type === 'percent'
      ? Math.floor(basisPaisa * Number(coupon.value) / 100)
      : Number(coupon.value);
    if (coupon.max_discount_paisa !== null && coupon.max_discount_paisa !== undefined) {
      discount = Math.min(discount, Number(coupon.max_discount_paisa));
    }
    return Math.max(0, Math.min(discount, basisPaisa));
  }
  private couponValidate(p: Params): unknown {
    const code = reqString(p.code ?? p.couponCode, 'code').toUpperCase();
    const basis = intField(p.basisPaisa ?? p.merchandisePaisa ?? p.subtotalPaisa,
      'basisPaisa', 0, 0);
    const coupon = this.one(
      'SELECT * FROM coupons WHERE code=? COLLATE NOCASE AND deleted_at IS NULL', code);
    if (!coupon) return { valid: false, code, discountPaisa: 0, reason: 'Coupon not found' };
    try {
      const discountPaisa = this.couponDiscountCalc(
        coupon, basis, optString(p.date) ?? today());
      return { valid: true, code: String(coupon.code), discountPaisa,
        type: coupon.type, value: Number(coupon.value) };
    } catch (err) {
      return { valid: false, code, discountPaisa: 0,
        reason: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Keyboard-wedge barcode/SKU lookup: exact match on product barcode or
   *  SKU, then variant barcode/SKU. Unknown code is a clean miss. */
  /** Data-health check (initiative): read-only integrity scan. Every
   *  check is a plain COUNT so it is safe on a live database; levels are
   *  ok / warn / danger and the UI translates the check keys. */
  private systemHealth(): unknown {
    const count = (sql: string, ...args: unknown[]): number =>
      Number((this.one(sql, ...args) as Row | undefined)?.n ?? 0);
    const checks: { key: string; level: 'ok' | 'warn' | 'danger'; count: number }[] = [];
    const add = (key: string, n: number, bad: 'warn' | 'danger') =>
      checks.push({ key, count: n, level: n === 0 ? 'ok' : bad });
    add('stockMismatch', count(
      `SELECT COUNT(*) AS n FROM products p WHERE p.deleted_at IS NULL AND
       p.current_stock != COALESCE((SELECT SUM(qty_remaining) FROM stock_layers
         WHERE product_id=p.id),0)`), 'danger');
    add('negativeStock', count(
      `SELECT COUNT(*) AS n FROM products
       WHERE deleted_at IS NULL AND (current_stock<0 OR reserved_stock<0
         OR reserved_stock>current_stock)`), 'danger');
    add('orderTotalMismatch', count(
      `SELECT COUNT(*) AS n FROM orders WHERE deleted_at IS NULL AND
       total_paisa != subtotal_paisa - discount_paisa
         - COALESCE(coupon_discount_paisa,0) + delivery_charge_paisa`), 'danger');
    add('overpaidOrders', count(
      `SELECT COUNT(*) AS n FROM orders WHERE deleted_at IS NULL
       AND paid_paisa > total_paisa AND status NOT IN ('cancelled','returned')`), 'warn');
    add('purchaseOverpaid', count(
      `SELECT COUNT(*) AS n FROM purchases
       WHERE paid_paisa > COALESCE(received_total_paisa,total_paisa)`), 'warn');
    add('duplicatePhones', count(
      `SELECT COUNT(*) AS n FROM (SELECT phone FROM customers
       WHERE deleted_at IS NULL AND phone IS NOT NULL AND phone<>''
       GROUP BY phone HAVING COUNT(*)>1)`), 'warn');
    add('productsNoPrice', count(
      `SELECT COUNT(*) AS n FROM products WHERE deleted_at IS NULL
       AND status='active' AND selling_price_paisa=0 AND retail_price_paisa=0`), 'warn');
    add('productsNoBarcode', count(
      `SELECT COUNT(*) AS n FROM products WHERE deleted_at IS NULL
       AND status='active' AND (barcode IS NULL OR barcode='')
       AND (sku IS NULL OR sku='')`), 'warn');
    add('lowStock', count(
      `SELECT COUNT(*) AS n FROM products WHERE deleted_at IS NULL
       AND status='active' AND current_stock-reserved_stock<=min_stock`), 'warn');
    add('overdueFollowups', count(
      `SELECT COUNT(*) AS n FROM followups WHERE done_at IS NULL AND date(due_at)<?`,
      today()), 'warn');
    add('blacklistedCustomers', count(
      `SELECT COUNT(*) AS n FROM customers WHERE deleted_at IS NULL
       AND risk_flag='blacklisted'`), 'warn');
    const lastBackup = this.one(
      'SELECT MAX(created_at) AS at FROM backups') as Row | undefined;
    const lastBackupAt = (lastBackup?.at as string | null) ?? null;
    const backupAgeDays = lastBackupAt
      ? Math.floor((Date.now() - Date.parse(lastBackupAt)) / 86400000) : null;
    checks.push({ key: 'backupAge',
      count: backupAgeDays ?? -1,
      level: backupAgeDays === null ? 'danger'
        : backupAgeDays > 7 ? 'warn' : 'ok' });
    const danger = checks.filter((c) => c.level === 'danger').length;
    const warn = checks.filter((c) => c.level === 'warn').length;
    return {
      checkedAt: nowIso(), checks, danger, warn,
      level: danger ? 'danger' : warn ? 'warn' : 'ok',
      lastBackupAt, backupAgeDays,
      counts: {
        products: count('SELECT COUNT(*) AS n FROM products WHERE deleted_at IS NULL'),
        orders: count('SELECT COUNT(*) AS n FROM orders WHERE deleted_at IS NULL'),
        customers: count('SELECT COUNT(*) AS n FROM customers WHERE deleted_at IS NULL'),
      },
    };
  }

  private posLookup(p: Params): unknown {
    const code = reqString(p.code ?? p.barcode ?? p.sku, 'code');
    let product = this.one(
      `SELECT * FROM products WHERE deleted_at IS NULL AND status='active'
       AND (barcode=? COLLATE NOCASE OR sku=? COLLATE NOCASE) LIMIT 1`, code, code);
    let variant: Row | null = null;
    if (!product) {
      variant = this.one(
        `SELECT * FROM product_variants WHERE deleted_at IS NULL
         AND (barcode=? COLLATE NOCASE OR sku=? COLLATE NOCASE) LIMIT 1`, code, code) ?? null;
      if (variant) {
        product = this.one(
          "SELECT * FROM products WHERE id=? AND deleted_at IS NULL AND status='active'",
          variant.product_id);
      }
    }
    if (!product) return { found: false, code };
    const out = pub(product) as Row;
    out.availableStock = Number(product.current_stock) - Number(product.reserved_stock);
    if (variant) out.variant = pub(variant);
    return { found: true, code, product: out };
  }

  /** POS quick sale: a delivered order (sale_type='pos', channel='pos')
   *  paid in full, split across payment rows. Reuses orderCreate so
   *  reservation -> deduction, FIFO COGS and revenue recognition are the
   *  exact e-commerce pipeline, recognised once on delivery. */
  private posComplete(p: Params, user: Row): unknown {
    const paymentsIn = p.payments as Params[] | undefined;
    if (!Array.isArray(paymentsIn) || paymentsIn.length === 0) {
      throw new ApiError('POS sale needs at least one payment');
    }
    if (paymentsIn.length > 4) throw new ApiError('At most 4 split payments');
    const payments = paymentsIn.map((pay) => ({
      method: normalizePaymentMethod(pay.method ?? 'cash') as string,
      amountPaisa: intField(pay.amountPaisa, 'amountPaisa', 0, 1),
      accountId: optString(pay.accountId),
    }));
    const cashPaid = payments.filter((x) => x.method === 'cash')
      .reduce((s, x) => s + x.amountPaisa, 0);
    const tendered = p.tenderedPaisa === undefined || p.tenderedPaisa === null
      ? null : intField(p.tenderedPaisa, 'tenderedPaisa', 0, 0);
    if (tendered !== null && tendered < cashPaid) {
      throw new ApiError('Tendered cash is less than the cash payment');
    }
    const order = this.orderCreate({
      ...p, status: 'delivered', saleType: 'pos', channel: 'pos',
      deliveryChargePaisa: 0, deliveryZoneId: null, courierId: null,
      trackingId: null, allowDuplicate: true, payments,
      requirePaidInFull: true,
      paymentMethod: payments[0].method,
    }, user) as Row;
    return { ...order, tenderedPaisa: tendered,
      changePaisa: tendered === null ? 0 : tendered - cashPaid };
  }

  private orderPack(p: Params, user: Row): unknown {
    const orderId = reqString(p.id ?? p.orderId, 'id');
    return tx(this.db, () => {
      const order = this.orderRow(orderId);
      if (['cancelled', 'returned', 'delivered'].includes(String(order.status))) {
        throw new ApiError(`A ${order.status} order cannot be marked packed`);
      }
      const packed = p.packed !== false;
      this.run('UPDATE orders SET packed_at=?, packed_by=?, updated_at=? WHERE id=?',
        packed ? nowIso() : null, packed ? user.id : null, nowIso(), orderId);
      return this.orderGet(orderId);
    });
  }

  /** Render a copy-only message template. Never sends anything: returns
   *  text for the clipboard plus an optional wa.me deep link the user
   *  opens themselves. Missing values render blank, never "{tracking}". */
  private templateRender(p: Params): unknown {
    const lang = p.lang === 'bn' ? 'bn' : 'en';
    let template: Row | undefined;
    if (p.templateId) {
      template = this.one('SELECT * FROM message_templates WHERE id=? AND deleted_at IS NULL',
        String(p.templateId));
    } else {
      const kind = String(p.kind ?? 'order_confirm');
      if (!(TEMPLATE_KINDS as readonly string[]).includes(kind)) {
        throw new ApiError(`Invalid template kind: ${kind}`);
      }
      template = this.one(
        `SELECT * FROM message_templates WHERE kind=? AND lang=? AND deleted_at IS NULL
         ORDER BY created_at LIMIT 1`, kind, lang)
        ?? this.one(
          `SELECT * FROM message_templates WHERE kind=? AND deleted_at IS NULL
           ORDER BY created_at LIMIT 1`, kind);
    }
    if (!template) throw new ApiError('Message template not found');
    const biz = this.business();
    let order: Row | null = null;
    let customer: Row | null = null;
    if (p.orderId) {
      order = this.orderRow(String(p.orderId));
      if (order.customer_id) {
        customer = this.one('SELECT * FROM customers WHERE id=?', order.customer_id) ?? null;
      }
    } else if (p.customerId) {
      customer = this.one('SELECT * FROM customers WHERE id=? AND deleted_at IS NULL',
        String(p.customerId)) ?? null;
      if (!customer) throw new ApiError('Customer not found');
    }
    const courier = order?.courier_id
      ? this.one('SELECT name FROM couriers WHERE id=?', order.courier_id) : null;
    const due = order ? Math.max(0, Number(order.total_paisa) - Number(order.paid_paisa)
      - Number((this.one(
        `SELECT COALESCE(SUM(MAX(cod_amount_paisa-settled_amount_paisa,0)),0) AS held
         FROM shipments WHERE order_id=? AND status='delivered'`, order.id) as Row).held)) : 0;
    const vars: Record<string, string> = {
      customer: String(customer?.name ?? order?.customer_name ?? ''),
      order_code: order ? String(order.code) : '',
      total: order ? formatBDT(Number(order.total_paisa)) : '',
      due: order ? formatBDT(due) : '',
      tracking: String(order?.tracking_id ?? order?.internal_tracking_id ?? ''),
      courier: String(courier?.name ?? ''),
      business: String(biz?.name ?? ''),
      phone: String(biz?.phone ?? ''),
    };
    const text = String(template.body).replace(/\{(\w+)\}/g,
      (_m, k: string) => vars[k] ?? '').replace(/[ \t]{2,}/g, ' ').trim();
    const rawPhone = String(order?.phone ?? customer?.phone ?? '');
    const digits = rawPhone.replace(/\D/g, '');
    const waNumber = digits.startsWith('880') ? digits
      : digits.startsWith('0') ? '88' + digits : digits;
    return { text, template: pub(template), variables: vars,
      phone: rawPhone || null,
      waLink: waNumber.length >= 11
        ? `https://wa.me/${waNumber}?text=${encodeURIComponent(text)}` : null };
  }

  private followupComplete(p: Params, user: Row): unknown {
    const followupId = reqString(p.id, 'id');
    const row = this.one('SELECT * FROM followups WHERE id=?', followupId);
    if (!row) throw new ApiError('Follow-up not found');
    const done = p.done !== false;
    this.run('UPDATE followups SET done_at=?, updated_at=? WHERE id=?',
      done ? nowIso() : null, nowIso(), followupId);
    void user;
    return pub(this.one('SELECT * FROM followups WHERE id=?', followupId));
  }

  /** Own-history risk: return rate matched by customer AND by phone, so
   *  duplicate customer rows sharing a phone share one history. */
  private customerRisk(p: Params): unknown {
    let customer: Row | null = null;
    if (p.customerId) {
      customer = this.one('SELECT * FROM customers WHERE id=? AND deleted_at IS NULL',
        String(p.customerId)) ?? null;
      if (!customer) throw new ApiError('Customer not found');
    }
    const phone = optString(p.phone) ?? (customer?.phone ? String(customer.phone) : null);
    if (!customer && !phone) throw new ApiError('customerId or phone is required');
    const stats = this.one(
      `SELECT COUNT(*) AS orders,
              SUM(CASE WHEN status='delivered' OR revenue_recognized=1 THEN 1 ELSE 0 END) AS delivered,
              SUM(CASE WHEN status='returned' THEN 1 ELSE 0 END) AS returned,
              SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END) AS cancelled,
              MAX(date) AS last_order_date
       FROM orders WHERE deleted_at IS NULL
         AND ((? IS NOT NULL AND customer_id=?) OR (? IS NOT NULL AND phone=?))`,
      customer?.id ?? null, customer?.id ?? null, phone, phone) as Row;
    const delivered = Number(stats.delivered ?? 0);
    const returned = Number(stats.returned ?? 0);
    const finished = delivered + returned;
    const returnPct = finished > 0
      ? Math.round((returned / finished) * 1000) / 10 : null;
    const flag = String(customer?.risk_flag ?? 'none');
    const level = flag === 'blacklisted' ? 'blacklisted'
      : flag === 'watch' || (returnPct !== null && returnPct >= 50 && finished >= 2) ? 'high'
      : returnPct !== null && returnPct >= 25 && finished >= 2 ? 'medium' : 'low';
    return { customerId: customer?.id ?? null, phone,
      riskFlag: flag, riskNote: customer?.risk_note ?? null, level,
      orders: Number(stats.orders ?? 0), delivered, returned,
      cancelled: Number(stats.cancelled ?? 0), finished, returnPct,
      lastOrderDate: stats.last_order_date ?? null,
      creditLimitPaisa: customer?.credit_limit_paisa ?? null };
  }

  /** Khata statement data: opening balance, dated debit/credit rows with
   *  running balance, closing due. Mirrors the ledger reports; delivered
   *  COD still held by a courier is credited as held (the customer paid
   *  at the door), so closing reconciles with true customer due. */
  private statementData(kind: 'customer' | 'supplier', p: Params): Row {
    const partyId = reqString(p.id ?? p.customerId ?? p.supplierId, 'id');
    const from = optString(p.from) ?? '1970-01-01';
    const to = optString(p.to) ?? today();
    const party = kind === 'customer'
      ? this.one('SELECT * FROM customers WHERE id=? AND deleted_at IS NULL', partyId)
      : this.one('SELECT * FROM suppliers WHERE id=? AND deleted_at IS NULL', partyId);
    if (!party) throw new ApiError(`${kind} not found`);
    type Entry = { date: string; type: string; reference: string;
      debitPaisa: number; creditPaisa: number; seq: number };
    const entries: Entry[] = [];
    let seq = 0;
    if (kind === 'customer') {
      for (const o of this.all(
        `SELECT * FROM orders WHERE customer_id=? AND deleted_at IS NULL
         AND status != 'cancelled' ORDER BY date, created_at`, partyId)) {
        entries.push({ date: String(o.date), type: 'order',
          reference: String(o.code), debitPaisa: Number(o.total_paisa),
          creditPaisa: 0, seq: seq++ });
      }
      for (const pay of this.all(
        `SELECT pay.*, o.code AS order_code FROM payments pay
         LEFT JOIN orders o ON o.id = pay.order_id
         WHERE pay.method != 'exchange_credit' AND (
           (pay.order_id IS NOT NULL AND o.customer_id=?) OR
           (pay.order_id IS NULL AND pay.party_type='customer' AND pay.party_id=?))
         ORDER BY pay.date, pay.created_at`, partyId, partyId)) {
        entries.push({ date: String(pay.date),
          type: pay.party_type === 'courier' ? 'cod_settlement'
            : pay.direction === 'in' ? 'payment' : 'refund',
          reference: String(pay.order_code ?? pay.note ?? ''),
          debitPaisa: pay.direction === 'out' ? Number(pay.amount_paisa) : 0,
          creditPaisa: pay.direction === 'in' ? Number(pay.amount_paisa) : 0,
          seq: seq++ });
      }
      for (const r of this.all(
        `SELECT r.*, o.code AS order_code FROM returns r
         JOIN orders o ON o.id = r.order_id WHERE o.customer_id=?
         ORDER BY r.date, r.created_at`, partyId)) {
        if (Number(r.value_paisa) <= 0) continue;
        entries.push({ date: String(r.date), type: `${r.type}_value`,
          reference: String(r.order_code), debitPaisa: 0,
          creditPaisa: Number(r.value_paisa), seq: seq++ });
      }
      for (const sh of this.all(
        `SELECT s.*, o.code AS order_code FROM shipments s
         JOIN orders o ON o.id = s.order_id
         WHERE o.customer_id=? AND s.status='delivered'
           AND s.cod_amount_paisa > s.settled_amount_paisa`, partyId)) {
        entries.push({ date: String(sh.delivered_at ?? sh.updated_at).slice(0, 10),
          type: 'cod_held', reference: String(sh.order_code), debitPaisa: 0,
          creditPaisa: Number(sh.cod_amount_paisa) - Number(sh.settled_amount_paisa),
          seq: seq++ });
      }
    } else {
      for (const pu of this.all(
        `SELECT * FROM purchases WHERE supplier_id=? AND received_total_paisa > 0
         ORDER BY date, created_at`, partyId)) {
        entries.push({ date: String(pu.date), type: 'purchase',
          reference: String(pu.reference ?? String(pu.id).slice(0, 8)),
          debitPaisa: Number(pu.received_total_paisa), creditPaisa: 0, seq: seq++ });
      }
      for (const pay of this.all(
        `SELECT * FROM payments WHERE party_type='supplier' AND party_id=?
         ORDER BY date, created_at`, partyId)) {
        entries.push({ date: String(pay.date),
          type: pay.direction === 'out' ? 'payment' : 'supplier_refund',
          reference: String(pay.note ?? ''),
          debitPaisa: pay.direction === 'in' ? Number(pay.amount_paisa) : 0,
          creditPaisa: pay.direction === 'out' ? Number(pay.amount_paisa) : 0,
          seq: seq++ });
      }
    }
    entries.sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
    let balance = 0;
    let opening = 0;
    const rows: Row[] = [];
    for (const e of entries) {
      if (e.date < from) { balance += e.debitPaisa - e.creditPaisa; opening = balance; continue; }
      if (e.date > to) continue;
      balance += e.debitPaisa - e.creditPaisa;
      rows.push({ date: e.date, type: e.type, reference: e.reference,
        debitPaisa: e.debitPaisa, creditPaisa: e.creditPaisa,
        balancePaisa: balance });
    }
    return { kind, party: pub(party), from, to,
      openingBalancePaisa: opening, rows,
      totalDebitPaisa: rows.reduce((s, r) => s + Number(r.debitPaisa), 0),
      totalCreditPaisa: rows.reduce((s, r) => s + Number(r.creditPaisa), 0),
      closingBalancePaisa: balance };
  }

  private insertPurchase(p: Params, user: Row, status: string,
    receivedAll: boolean): string {
    const itemsIn = p.items as Params[] | undefined;
    if (!Array.isArray(itemsIn) || itemsIn.length === 0) {
      throw new ApiError('Purchase must contain at least one item');
    }
    const supplierId = optString(p.supplierId);
    if (supplierId && !this.one(
      'SELECT id FROM suppliers WHERE id=? AND deleted_at IS NULL', supplierId)) {
      throw new ApiError('Supplier not found');
    }
    let subtotal = 0;
    const lines = itemsIn.map((it) => {
      const product = this.product(reqString(it.productId, 'productId'));
      const qty = intField(it.qty, 'qty', 0, 1);
      const unitCost = intField(it.unitCostPaisa ?? it.purchasePricePaisa,
        'unitCostPaisa', Number(product.purchase_price_paisa), 0);
      subtotal += qty * unitCost;
      return { product, qty, unitCost };
    });
    const discount = intField(p.discountPaisa, 'discountPaisa', 0, 0);
    const total = subtotal - discount;
    if (total < 0) throw new ApiError('Purchase total cannot be negative');
    const purchaseId = id();
    const date = optString(p.date) ?? today();
    this.run(`INSERT INTO purchases(id,supplier_id,date,subtotal_paisa,discount_paisa,
              total_paisa,paid_paisa,received_total_paisa,status,notes,user_id,
              expected_at,reference,created_at)
              VALUES(?,?,?,?,?,?,0,?,?,?,?,?,?,?)`,
      purchaseId, supplierId, date, subtotal, discount, total,
      receivedAll ? total : 0, status, optString(p.notes ?? p.note), user.id,
      optString(p.expectedAt), optString(p.reference), nowIso());
    for (const l of lines) {
      this.run(`INSERT INTO purchase_items(id,purchase_id,product_id,qty,received_qty,
                unit_cost_paisa,total_paisa) VALUES(?,?,?,?,?,?,?)`,
        id(), purchaseId, l.product.id, l.qty, receivedAll ? l.qty : 0,
        l.unitCost, l.qty * l.unitCost);
      if (receivedAll) {
        this.addStock(String(l.product.id), l.qty, l.unitCost, 'purchase',
          purchaseId, user.id);
        this.run('UPDATE products SET purchase_price_paisa=? WHERE id=?',
          l.unitCost, l.product.id);
      }
    }
    return purchaseId;
  }
  /** Draft/ordered PO: no stock, no supplier payable until receiving. */
  private purchaseCreateDraft(p: Params, user: Row): unknown {
    const status = String(p.status ?? 'draft');
    if (!['draft', 'ordered'].includes(status)) {
      throw new ApiError("status must be 'draft' or 'ordered'");
    }
    if (intField(p.paidPaisa, 'paidPaisa', 0, 0) > 0) {
      throw new ApiError('A draft purchase cannot be paid before receiving');
    }
    return tx(this.db, () =>
      this.purchaseGet(this.insertPurchase(p, user, status, false)));
  }
  private purchaseSetStatus(p: Params, user: Row): unknown {
    const purchaseId = reqString(p.id ?? p.purchaseId, 'purchaseId');
    const to = String(p.status ?? '');
    return tx(this.db, () => {
      const pu = this.one('SELECT * FROM purchases WHERE id=?', purchaseId);
      if (!pu) throw new ApiError('Purchase not found');
      const from = String(pu.status);
      const allowed: Record<string, string[]> = {
        draft: ['ordered', 'cancelled'], ordered: ['draft', 'cancelled'],
      };
      if (!(allowed[from] ?? []).includes(to)) {
        throw new ApiError(`Purchase cannot move from ${from} to ${to}`);
      }
      if (to === 'cancelled' &&
          (Number(pu.received_total_paisa) > 0 || Number(pu.paid_paisa) > 0)) {
        throw new ApiError('A purchase with received stock or payments cannot be cancelled');
      }
      this.run('UPDATE purchases SET status=? WHERE id=?', to, purchaseId);
      void user;
      return this.purchaseGet(purchaseId);
    });
  }
  /** Partial receiving: stock/FIFO layers and supplier payable are
   *  recognised per received quantity only; over-receiving is blocked. */
  private purchaseReceive(p: Params, user: Row): unknown {
    const purchaseId = reqString(p.id ?? p.purchaseId, 'purchaseId');
    const itemsIn = p.items as Params[] | undefined;
    if (!Array.isArray(itemsIn) || itemsIn.length === 0) {
      throw new ApiError('items with received quantities are required');
    }
    return tx(this.db, () => {
      const pu = this.one('SELECT * FROM purchases WHERE id=?', purchaseId);
      if (!pu) throw new ApiError('Purchase not found');
      if (!['draft', 'ordered', 'partial'].includes(String(pu.status))) {
        throw new ApiError(`A ${pu.status} purchase cannot be received`);
      }
      for (const it of itemsIn) {
        const qty = intField(it.qty ?? it.receivedQty, 'qty', 0, 1);
        const line = it.purchaseItemId
          ? this.one('SELECT * FROM purchase_items WHERE id=? AND purchase_id=?',
              String(it.purchaseItemId), purchaseId)
          : this.one(`SELECT * FROM purchase_items WHERE purchase_id=? AND product_id=?
                      AND received_qty < qty ORDER BY rowid LIMIT 1`,
              purchaseId, reqString(it.productId, 'productId'));
        if (!line) throw new ApiError('Purchase line not found');
        if (Number(line.received_qty) + qty > Number(line.qty)) {
          throw new ApiError(
            `Over-receiving blocked: ordered ${line.qty}, already received ${line.received_qty}`);
        }
        this.run('UPDATE purchase_items SET received_qty=received_qty+? WHERE id=?',
          qty, line.id);
        this.addStock(String(line.product_id), qty, Number(line.unit_cost_paisa),
          'purchase', purchaseId, user.id, 'Purchase receiving');
        this.run('UPDATE products SET purchase_price_paisa=? WHERE id=?',
          Number(line.unit_cost_paisa), line.product_id);
      }
      const agg = this.one(
        `SELECT COALESCE(SUM(received_qty*unit_cost_paisa),0) AS received_subtotal,
                COALESCE(SUM(qty),0) AS ordered_qty,
                COALESCE(SUM(received_qty),0) AS received_qty
         FROM purchase_items WHERE purchase_id=?`, purchaseId) as Row;
      const subtotal = Number(pu.subtotal_paisa);
      const receivedSubtotal = Number(agg.received_subtotal);
      const discountShare = subtotal > 0
        ? Math.round(Number(pu.discount_paisa) * receivedSubtotal / subtotal) : 0;
      const receivedTotal = Math.max(0, receivedSubtotal - discountShare);
      const status = Number(agg.received_qty) >= Number(agg.ordered_qty)
        ? 'received' : 'partial';
      this.run('UPDATE purchases SET received_total_paisa=?, status=? WHERE id=?',
        status === 'received' ? Number(pu.total_paisa) : receivedTotal,
        status, purchaseId);
      const paid = intField(p.paidPaisa, 'paidPaisa', 0, 0);
      if (paid > 0) {
        const due = (status === 'received' ? Number(pu.total_paisa) : receivedTotal)
          - Number(pu.paid_paisa);
        if (paid > due) throw new ApiError('Paid amount exceeds received value due');
        this.recordPayment({ direction: 'out', partyType: 'supplier',
          partyId: pu.supplier_id, purchaseId, amount: paid,
          method: optString(p.method ?? p.paymentMethod) ?? 'cash',
          accountId: optString(p.accountId), note: 'Purchase payment',
          date: optString(p.date) ?? today(), userId: user.id,
          ledgerCategory: 'purchase' });
      }
      return this.purchaseGet(purchaseId);
    });
  }
  /** One draft PO per supplier from low stock, net of quantities already
   *  on open purchase orders. */
  private purchaseReorderDraft(p: Params, user: Row): unknown {
    return tx(this.db, () => {
      const rows = this.all(
        `SELECT pr.*, (pr.current_stock - pr.reserved_stock) AS available,
                COALESCE((SELECT SUM(pi.qty - pi.received_qty)
                          FROM purchase_items pi
                          JOIN purchases pu ON pu.id = pi.purchase_id
                          WHERE pi.product_id = pr.id
                            AND pu.status IN ('draft','ordered','partial')),0) AS on_order
         FROM products pr
         WHERE pr.deleted_at IS NULL AND pr.status='active'
           AND (pr.current_stock - pr.reserved_stock) <= pr.min_stock
         ORDER BY pr.supplier_id, pr.name`);
      const bySupplier = new Map<string, Params[]>();
      for (const r of rows) {
        const available = Number(r.available);
        const target = Number(r.min_stock) > 0 ? Number(r.min_stock) * 2 : 10;
        const suggested = Math.max(0, target - available - Number(r.on_order));
        if (suggested <= 0) continue;
        const key = String(r.supplier_id ?? '');
        const list = bySupplier.get(key) ?? [];
        list.push({ productId: r.id, qty: suggested,
          unitCostPaisa: Number(r.purchase_price_paisa) });
        bySupplier.set(key, list);
      }
      const drafts: unknown[] = [];
      for (const [supplierId, items] of bySupplier) {
        const purchaseId = this.insertPurchase(
          { supplierId: supplierId || null, items,
            notes: optString(p.notes) ?? 'Reorder draft from low stock' },
          user, 'draft', false);
        drafts.push(this.purchaseGet(purchaseId));
      }
      return { drafts, count: drafts.length };
    });
  }

  private salesTargetsList(p: Params): unknown {
    const period = optString(p.period) ?? today().slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(period)) throw new ApiError('period must be YYYY-MM');
    const from = `${period}-01`;
    const rows = this.all(
      `SELECT u.id AS user_id, u.name, u.username,
              COALESCE(t.target_paisa,0) AS target_paisa,
              COALESCE(t.target_orders,0) AS target_orders,
              COALESCE(a.orders,0) AS orders,
              COALESCE(a.delivered,0) AS delivered,
              COALESCE(a.revenue_paisa,0) AS revenue_paisa
       FROM users u
       LEFT JOIN sales_targets t ON t.user_id=u.id AND t.period=?
       LEFT JOIN (
         SELECT COALESCE(assigned_user_id, user_id) AS uid, COUNT(*) AS orders,
                SUM(CASE WHEN revenue_recognized=1 THEN 1 ELSE 0 END) AS delivered,
                SUM(CASE WHEN revenue_recognized=1 THEN total_paisa ELSE 0 END) AS revenue_paisa
         FROM orders WHERE deleted_at IS NULL AND status != 'cancelled'
           AND date >= ? AND date < date(?, '+1 month')
         GROUP BY uid) a ON a.uid = u.id
       WHERE u.deleted_at IS NULL AND u.active=1 ORDER BY u.name`,
      period, from, from).map((r) => ({ ...pub(r),
        targetPct: Number(r.target_paisa) > 0
          ? Math.round(Number(r.revenue_paisa) / Number(r.target_paisa) * 1000) / 10
          : null }));
    return { period, rows };
  }
  private salesTargetUpsert(p: Params, user: Row): unknown {
    const userId = reqString(p.userId, 'userId');
    const period = reqString(p.period, 'period');
    if (!/^\d{4}-\d{2}$/.test(period)) throw new ApiError('period must be YYYY-MM');
    if (!this.one('SELECT id FROM users WHERE id=? AND deleted_at IS NULL', userId)) {
      throw new ApiError('User not found');
    }
    const targetPaisa = intField(p.targetPaisa, 'targetPaisa', 0, 0);
    const targetOrders = intField(p.targetOrders, 'targetOrders', 0, 0);
    this.run(`INSERT INTO sales_targets(id,user_id,period,target_paisa,target_orders,
              created_at,updated_at) VALUES(?,?,?,?,?,?,?)
              ON CONFLICT(user_id,period) DO UPDATE SET
                target_paisa=excluded.target_paisa,
                target_orders=excluded.target_orders,
                updated_at=excluded.updated_at`,
      id(), userId, period, targetPaisa, targetOrders, nowIso(), nowIso());
    void user;
    return this.salesTargetsList({ period });
  }

  private dayEndSnapshot(date: string): Row {
    const byChannel = this.all(
      `SELECT channel, COUNT(*) AS orders, COALESCE(SUM(total_paisa),0) AS revenue_paisa
       FROM orders WHERE revenue_recognized=1 AND deleted_at IS NULL
         AND delivered_at >= ? AND delivered_at < date(?, '+1 day')
       GROUP BY channel ORDER BY revenue_paisa DESC`, date, date);
    const paymentsByMethod = this.all(
      `SELECT method,
              SUM(CASE WHEN direction='in' THEN amount_paisa ELSE 0 END) AS in_paisa,
              SUM(CASE WHEN direction='out' THEN amount_paisa ELSE 0 END) AS out_paisa
       FROM payments WHERE date=? AND method != 'exchange_credit'
       GROUP BY method ORDER BY method`, date);
    const expenses = this.one(
      `SELECT COALESCE(SUM(amount_paisa),0) AS total,
              COALESCE(SUM(CASE WHEN method IN ('courier_deduction','adjustment','settlement')
                           THEN amount_paisa ELSE 0 END),0) AS non_cash
       FROM expenses WHERE deleted_at IS NULL AND date=?`, date) as Row;
    const income = this.one(
      'SELECT COALESCE(SUM(amount_paisa),0) AS total FROM income WHERE deleted_at IS NULL AND date=?',
      date) as Row;
    const settlements = this.one(
      'SELECT COALESCE(SUM(amount_paisa),0) AS total, COUNT(*) AS n FROM settlements WHERE date=?',
      date) as Row;
    const counts = this.one(
      `SELECT
         SUM(CASE WHEN revenue_recognized=1 AND delivered_at >= ? AND delivered_at < date(?, '+1 day') THEN 1 ELSE 0 END) AS delivered,
         (SELECT COUNT(*) FROM returns WHERE date=?) AS returned,
         (SELECT COUNT(*) FROM orders WHERE deleted_at IS NULL AND date=? AND status='cancelled') AS cancelled,
         (SELECT COUNT(*) FROM orders WHERE deleted_at IS NULL AND date=? AND sale_type='pos') AS pos_sales
       FROM orders WHERE deleted_at IS NULL`, date, date, date, date, date) as Row;
    const cashLedger = this.one(
      `SELECT COALESCE(SUM(CASE WHEN direction='in' THEN amount_paisa
                                ELSE -amount_paisa END),0) AS net
       FROM ledger_entries le
       JOIN accounts a ON a.id = le.account_id
       WHERE le.date=? AND (a.type='cash' OR lower(a.name)='cash')`, date) as Row;
    const revenue = byChannel.reduce((s, r) => s + Number(r.revenue_paisa), 0);
    return { date, revenuePaisa: revenue,
      salesByChannel: pubAll(byChannel),
      paymentsByMethod: pubAll(paymentsByMethod),
      paymentsInPaisa: paymentsByMethod.reduce((s, r) => s + Number(r.in_paisa), 0),
      paymentsOutPaisa: paymentsByMethod.reduce((s, r) => s + Number(r.out_paisa), 0),
      expensesPaisa: Number(expenses.total),
      nonCashExpensesPaisa: Number(expenses.non_cash),
      incomePaisa: Number(income.total),
      settlementsPaisa: Number(settlements.total),
      settlementsCount: Number(settlements.n),
      deliveredOrders: Number(counts.delivered ?? 0),
      returnedOrders: Number(counts.returned ?? 0),
      cancelledOrders: Number(counts.cancelled ?? 0),
      posSales: Number(counts.pos_sales ?? 0),
      netCashMovementPaisa: Number(cashLedger.net) };
  }
  private dayEndSummary(p: Params): unknown {
    const date = optString(p.date) ?? today();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ApiError('date must be YYYY-MM-DD');
    const snapshot = this.dayEndSnapshot(date);
    const closing = this.one('SELECT * FROM day_closings WHERE date=?', date);
    let changedSinceClose = false;
    if (closing) {
      try {
        const frozen = JSON.parse(String(closing.snapshot_json)) as Row;
        changedSinceClose =
          Number(frozen.revenuePaisa) !== Number(snapshot.revenuePaisa) ||
          Number(frozen.netCashMovementPaisa) !== Number(snapshot.netCashMovementPaisa) ||
          Number(frozen.paymentsInPaisa) !== Number(snapshot.paymentsInPaisa) ||
          Number(frozen.paymentsOutPaisa) !== Number(snapshot.paymentsOutPaisa);
      } catch { changedSinceClose = true; }
    }
    return { ...snapshot, closing: closing ? pub(closing) : null,
      changedSinceClose };
  }
  private dayEndClose(p: Params, user: Row): unknown {
    const date = optString(p.date) ?? today();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ApiError('date must be YYYY-MM-DD');
    const counted = intField(p.countedCashPaisa, 'countedCashPaisa', 0, 0);
    const opening = intField(p.openingCashPaisa, 'openingCashPaisa', 0, 0);
    return tx(this.db, () => {
      const existing = this.one('SELECT * FROM day_closings WHERE date=?', date);
      if (existing && p.replace !== true) {
        throw new ApiError(`Day ${date} is already closed`, 'DAY_ALREADY_CLOSED');
      }
      const snapshot: Row = { ...this.dayEndSnapshot(date), openingCashPaisa: opening };
      const expected = opening + Number(snapshot.netCashMovementPaisa);
      const variance = counted - expected;
      const closingId = existing ? String(existing.id) : id();
      this.run(`INSERT INTO day_closings(id,date,closed_by,closed_at,snapshot_json,
                counted_cash_paisa,expected_cash_paisa,variance_paisa,note,
                created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)
                ON CONFLICT(date) DO UPDATE SET closed_by=excluded.closed_by,
                  closed_at=excluded.closed_at, snapshot_json=excluded.snapshot_json,
                  counted_cash_paisa=excluded.counted_cash_paisa,
                  expected_cash_paisa=excluded.expected_cash_paisa,
                  variance_paisa=excluded.variance_paisa, note=excluded.note,
                  updated_at=excluded.updated_at`,
        closingId, date, user.id, nowIso(), JSON.stringify(snapshot),
        counted, expected, variance, optString(p.note), nowIso(), nowIso());
      this.audit(user.id, existing ? 'dayEnd.reclose' : 'dayEnd.close',
        'day_closings', closingId, { date, counted, expected, variance });
      return { ...(this.dayEndSummary({ date }) as Row),
        countedCashPaisa: counted, expectedCashPaisa: expected,
        variancePaisa: variance };
    });
  }
  private dayEndList(p: Params): unknown {
    const limit = Math.min(intField(p.limit, 'limit', 60), 366);
    return { rows: pubAll(this.all(
      'SELECT * FROM day_closings ORDER BY date DESC LIMIT ?', limit)) };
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
    if (!['thermal58', 'thermal80', 'a4-slip', 'a4-invoice', 'barcode-labels',
          'a4-statement', 'a4-picklist', 'a4-dispatch', 'a4-zreport',
          'thermal80-zreport', 'a4-purchase-order'].includes(kind)) {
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
    if (kind === 'a4-statement') {
      const partyKind = p.partyType === 'supplier' ? 'supplier' : 'customer';
      const data = this.statementData(partyKind,
        { ...p, id: p.partyId ?? p.id });
      const html = renderStatementHtml(
        data as never, this.business(), settings, lang);
      return { html, kind, partyType: partyKind,
        closingBalancePaisa: data.closingBalancePaisa };
    }
    if (kind === 'a4-picklist' || kind === 'a4-dispatch') {
      const ids = (Array.isArray(p.orderIds) ? p.orderIds
        : p.orderId ? [p.orderId] : []) as unknown[];
      if (!ids.length) throw new ApiError(`${kind} requires orderIds`);
      if (ids.length > 200) throw new ApiError('Too many orders (max 200)');
      const orders: Row[] = [];
      let excluded = 0;
      for (const oid of ids) {
        const o = this.orderRow(String(oid));
        if (['cancelled', 'returned'].includes(String(o.status))) {
          excluded++; continue;
        }
        const held = Number((this.one(
          `SELECT COALESCE(SUM(MAX(cod_amount_paisa-settled_amount_paisa,0)),0) AS held
           FROM shipments WHERE order_id=? AND status='delivered'`, o.id) as Row).held);
        orders.push({ ...o,
          cod_paisa: Math.max(0, Number(o.total_paisa) - Number(o.paid_paisa) - held) });
      }
      if (!orders.length) {
        throw new ApiError('No printable orders selected (cancelled/returned excluded)');
      }
      const marks = orders.map(() => '?').join(',');
      const pickRows = this.all(
        `SELECT oi.product_name, pr.sku, pr.barcode, SUM(oi.qty) AS qty
         FROM order_items oi LEFT JOIN products pr ON pr.id = oi.product_id
         WHERE oi.order_id IN (${marks})
         GROUP BY oi.product_id, oi.product_name ORDER BY oi.product_name`,
        ...orders.map((o) => o.id));
      const codTotalPaisa = orders.reduce(
        (sum, o) => sum + Number(o.cod_paisa), 0);
      const html = renderPickDispatchHtml(kind,
        { orders, pickRows, codTotalPaisa, excluded },
        this.business(), settings, lang);
      return { html, kind, orderCount: orders.length, excluded, codTotalPaisa };
    }
    if (kind === 'a4-zreport' || kind === 'thermal80-zreport') {
      const summary = this.dayEndSummary({ date: p.date }) as Row;
      const html = renderDayEndHtml(summary, this.business(), settings, lang,
        kind === 'thermal80-zreport');
      return { html, kind, date: summary.date };
    }
    if (kind === 'a4-purchase-order') {
      const purchaseId = reqString(p.purchaseId ?? p.id, 'purchaseId');
      const purchase = this.purchaseGet(purchaseId) as Row;
      const items = this.all(
        `SELECT pi.*, pr.name AS product_name FROM purchase_items pi
         JOIN products pr ON pr.id = pi.product_id WHERE pi.purchase_id=?
         ORDER BY pi.rowid`, purchaseId);
      const html = renderPurchaseOrderHtml(
        { ...purchase, supplier_name: purchase.supplierName ?? purchase.supplier_name },
        items, this.business(), settings, lang);
      return { html, kind, purchaseId };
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
      payments: this.all('SELECT * FROM payments WHERE order_id=? ORDER BY created_at', order.id),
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

/** Preferred post-rebrand name; ZorvianService remains as the stable
 *  internal class name (see class comment). */
export const MerqoService = ZorvianService;
