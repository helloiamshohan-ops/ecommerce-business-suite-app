// MERQO Demo mode: build-flag detection, read-only allowlist, demo
// database preparation and the sample-data seeder.
//
// The demo build is a separate portable EXE (electron-builder.demo.json)
// whose packaged package.json carries `"zorvianDemo": true` via
// extraMetadata. The main process reads that flag from the app package.json;
// there is no runtime toggle in a packaged build. `ZORVIAN_DEMO=1` is honoured
// only when the app is NOT packaged (dev/tests).
//
// Demo data lives in its own database file (zorvian-demo.db in userData,
// chosen in index.ts) and is seeded on first run. The normal database is
// never opened in demo mode. The demo database is disposable: if it is
// corrupt, from an older schema, or seeded by an older seed version, it is
// deleted and reseeded cleanly.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  SCHEMA_VERSION, tx, internalTrackingIdForOrderCode, type Db,
} from './db';
import { ApiError, hashPassword, id } from './helpers';
import { MODULES, SEED_ROLES } from '../shared/permissions';
import type { OrderStatus } from '../shared/types';

// v2: courier settlements now increase orders.paid_paisa (Track C), so
// demo databases seeded by v1 must reseed to stay consistent.
// v3: demo orders/shipments carry internal tracking IDs (Track G).
// v4: canonical payment methods (bank/upay/card/other_mfs), Upay/Card
// accounts + transactions, expanded income categories, display-text notes.
// v5: MERQO rebrand — demo orders carry MRQ-… internal tracking IDs
// (sample business itself unchanged: Nokshi Online Shop).
export const DEMO_SEED_VERSION = 8; // v8: business identity Nokshi Online Shop display fix, reseed
export const DEMO_VIEWER_USERNAME = 'demo';

// ---------------------------------------------------------------------------
// Build-flag detection
// ---------------------------------------------------------------------------

/** Pure demo-flag decision (unit-tested). The packaged flag always wins;
 *  the env var is a dev/test convenience and is ignored when packaged, so a
 *  normal customer build can never be flipped into demo mode at runtime. */
export function isDemoBuild(
  packageJson: unknown,
  env: Record<string, string | undefined>,
  isPackaged: boolean,
): boolean {
  if (packageJson && typeof packageJson === 'object' &&
      (packageJson as Record<string, unknown>).zorvianDemo === true) {
    return true;
  }
  return !isPackaged && env.ZORVIAN_DEMO === '1';
}

/** Read `<appPath>/package.json` (the asar-embedded package.json in a
 *  packaged build, where electron-builder merged extraMetadata) and decide. */
export function readDemoFlag(
  appPath: string,
  isPackaged: boolean,
  env: Record<string, string | undefined> = process.env,
): boolean {
  let pkg: unknown = null;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(appPath, 'package.json'), 'utf8'));
  } catch { /* missing/unreadable package.json: fall through to env rule */ }
  return isDemoBuild(pkg, env, isPackaged);
}

// ---------------------------------------------------------------------------
// Read-only enforcement
// ---------------------------------------------------------------------------

const DEMO_READ_METHODS = new Set([
  'dashboard.summary', 'reports.run', 'reports.exportCsv', 'print.render',
  'settings.get', 'system.status', 'audit.list', 'inventory.movements',
  'backup.list', 'lan.status', 'auth.me',
  // Track C read-only additions: order timeline (does not end in .get) and
  // the CSV export pack (export of sample data is safe and showcases the
  // feature; it writes nothing).
  'orders.getTimeline', 'reports.exportPack',
  // Wave-2 read-only lookups/quotes/renders (mutations stay blocked):
  'pos.lookup', 'deliveryZones.quote', 'coupons.validate', 'templates.render',
  'customers.risk', 'customers.statement', 'suppliers.statement',
  'dayEnd.summary', 'salesTargets.list', 'system.health',
  // Pure license-file parsing (no mutation, no activation) is demo-safe.
  'license.parseFile',
]);

/** Allowlist of methods permitted in demo mode. Everything else — every
 *  create/update/delete, payments, settings changes (incl. logo upload),
 *  backup create/restore, CSV import, LAN host/connect, login/activation —
 *  is rejected server-side in dispatch before any handler runs. */
export function isDemoReadMethod(method: string): boolean {
  return DEMO_READ_METHODS.has(method) ||
    method.endsWith('.list') || method.endsWith('.get');
}

export function demoReadOnlyError(method: string): ApiError {
  return new ApiError(
    `DEMO_READ_ONLY: MERQO Demo is read-only, so '${method}' is disabled. ` +
    'Explore freely — nothing can be changed in the demo.',
    'DEMO_READ_ONLY');
}

// ---------------------------------------------------------------------------
// Demo database file preparation (reseed on corrupt / schema / seed mismatch)
// ---------------------------------------------------------------------------

/**
 * Validate an existing demo database file before it is opened for use.
 * The file is deleted (with its WAL sidecars) when it is corrupt, its
 * schema version does not match this build, or it was seeded by a different
 * seed version — the caller then opens a fresh database and seeds it.
 * A healthy, current demo database is left untouched so the demo opens
 * instantly on later runs. Only ever call this on the dedicated demo path.
 */
export function prepareDemoDatabaseFile(dbPath: string): void {
  if (dbPath === ':memory:' || !fs.existsSync(dbPath)) return;
  let healthy = false;
  let probe: DatabaseSync | null = null;
  try {
    probe = new DatabaseSync(dbPath, { readOnly: true });
    const integrity = probe.prepare('PRAGMA integrity_check').get() as
      Record<string, unknown> | undefined;
    const integrityOk = !!integrity && String(Object.values(integrity)[0]) === 'ok';
    const version = Number(
      (probe.prepare('PRAGMA user_version').get() as { user_version: number }).user_version);
    if (integrityOk && version === SCHEMA_VERSION) {
      const businesses = probe.prepare('SELECT COUNT(*) AS n FROM businesses').get() as { n: number };
      if (Number(businesses.n) === 0) {
        healthy = true; // fresh migrated database, not seeded yet
      } else {
        const marker = probe.prepare(
          "SELECT value FROM settings WHERE key = 'demo_seed_version'").get() as
          { value: string } | undefined;
        healthy = !!marker && String(marker.value) === String(DEMO_SEED_VERSION);
      }
    }
  } catch {
    healthy = false; // corrupt / not a database / missing tables
  } finally {
    try { probe?.close(); } catch { /* ignore */ }
  }
  if (!healthy) {
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.rmSync(dbPath + suffix, { force: true }); } catch { /* ignore */ }
    }
  }
}

// ---------------------------------------------------------------------------
// Sample-data seeding
// ---------------------------------------------------------------------------
//
// The seeder simulates the real service flows (purchases -> FIFO stock
// layers, order reservation/deduction, delivery COGS + courier charge,
// COD receivable, settlements, returns/exchange, ledger-backed expenses)
// with backdated timestamps spread over the last ~60 days, so every
// aggregate the app derives (dashboard, reports, dues, stock value,
// account balances) is internally consistent with the underlying rows.
// Money is integer paisa throughout. A fixed PRNG seed makes the dataset
// deterministic apart from the relative dates.

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const T = (taka: number): number => Math.round(taka * 100);

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface DemoSeedSummary {
  products: number; customers: number; orders: number; purchases: number;
  shipments: number; settlements: number; returns: number;
  expenses: number; income: number; users: number;
}

/** Seed the demo dataset if the (demo) database is empty. Returns a summary
 *  when seeding ran, or null when a current demo dataset already exists. */
export function seedDemoData(db: Db): DemoSeedSummary | null {
  const one = (sql: string, ...args: unknown[]): Row | undefined =>
    db.prepare(sql).get(...(args as never[])) as Row | undefined;
  const business = one('SELECT id FROM businesses LIMIT 1');
  if (business) {
    const marker = one("SELECT value FROM settings WHERE key = 'demo_seed_version'");
    if (marker && String(marker.value) === String(DEMO_SEED_VERSION)) return null;
    // A populated database without a current demo marker is not ours to
    // overwrite (file-backed demo DBs are reset by prepareDemoDatabaseFile
    // before opening, so this only fires on a misconfigured path).
    throw new Error(
      'Demo mode refused to seed over an existing non-demo database. ' +
      'Demo mode must use its own database file (zorvian-demo.db).');
  }
  return tx(db, () => seed(db));
}

function seed(db: Db): DemoSeedSummary {
  const rng = mulberry32(20261221);
  const ri = (min: number, max: number): number => min + Math.floor(rng() * (max - min + 1));
  const pick = <X>(arr: readonly X[]): X => arr[Math.floor(rng() * arr.length)];
  const chance = (p: number): boolean => rng() < p;

  const run = (sql: string, ...args: unknown[]): void => {
    db.prepare(sql).run(...(args as never[]));
  };
  const one = (sql: string, ...args: unknown[]): Row =>
    db.prepare(sql).get(...(args as never[])) as Row;

  // Dates relative to today (UTC, matching helpers.today()).
  const dayMs = 86400_000;
  const dateOf = (daysAgo: number): string =>
    new Date(Date.now() - daysAgo * dayMs).toISOString().slice(0, 10);
  const isoOf = (daysAgo: number, hour = 11): string =>
    `${dateOf(daysAgo)}T${String(hour).padStart(2, '0')}:${String(ri(5, 55)).padStart(2, '0')}:00.000Z`;

  const audit = (userId: string | null, action: string, entity: string,
    entityId: string | undefined, daysAgo: number): void => {
    run('INSERT INTO audit_log(id,user_id,action,entity,entity_id,details,created_at) VALUES(?,?,?,?,?,NULL,?)',
      id(), userId, action, entity, entityId ?? null, isoOf(daysAgo, ri(9, 20)));
  };
  const setSetting = (key: string, value: unknown): void => {
    run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
      key, typeof value === 'string' ? value : JSON.stringify(value));
  };

  // ---- business, roles, users, employees --------------------------------
  const businessId = id();
  run(`INSERT INTO businesses(id,name,owner_name,phone,email,address,logo,created_at,updated_at)
       VALUES(?,?,?,?,?,?,NULL,?,?)`,
    businessId, 'Nokshi Online Shop', 'Ariful Islam', '01712345678',
    'hello@nokshi.example.com',
    'House 12, Road 5, Mirpur 10, Dhaka 1216', isoOf(60, 10), isoOf(1, 10));

  const roleIds = new Map<string, string>();
  for (const role of SEED_ROLES) {
    const roleId = id();
    roleIds.set(role.name, roleId);
    run('INSERT INTO roles(id,name,permissions,is_system,is_owner,created_at) VALUES(?,?,?,?,?,?)',
      roleId, role.name, JSON.stringify(role.permissions), 1,
      role.name === 'Owner' ? 1 : 0, isoOf(60, 10));
  }
  // Read-only viewer role: can open every module and print/export, but holds
  // no create/edit/delete/manage grant. (Dispatch also hard-blocks mutations
  // in demo mode regardless of role.)
  const viewerPerms: Record<string, string[]> = {};
  for (const m of MODULES) viewerPerms[m] = ['view'];
  viewerPerms.orders = ['view', 'print', 'export'];
  viewerPerms.reports = ['view', 'export'];
  viewerPerms.products = ['view', 'export'];
  viewerPerms.customers = ['view', 'export'];
  const viewerRoleId = id();
  roleIds.set('Demo Viewer', viewerRoleId);
  run('INSERT INTO roles(id,name,permissions,is_system,is_owner,created_at) VALUES(?,?,?,?,0,?)',
    viewerRoleId, 'Demo Viewer', JSON.stringify(viewerPerms), 1, isoOf(60, 10));

  const userIds = new Map<string, string>();
  const staff: [string, string, string][] = [
    [DEMO_VIEWER_USERNAME, 'Demo Viewer', 'Demo Viewer'],
    ['ariful', 'Ariful Islam', 'Owner'],
    ['farhana', 'Farhana Rahman', 'Administrator'],
    ['tanvir', 'Tanvir Hasan', 'Manager'],
    ['rakib', 'Rakibul Islam', 'Order Manager'],
    ['sharmin', 'Sharmin Akter', 'Accountant'],
    ['imran', 'Imran Hossain', 'Warehouse Staff'],
    ['nusrat', 'Nusrat Jahan', 'Customer Support'],
  ];
  for (const [username, name, role] of staff) {
    const userId = id();
    userIds.set(username, userId);
    // Random unknown passwords: demo sign-in is disabled, and these accounts
    // must not become usable if the demo database file is ever copied into a
    // normal installation.
    run('INSERT INTO users(id,username,password_hash,name,role_id,active,created_at) VALUES(?,?,?,?,?,1,?)',
      userId, username, hashPassword(id()), name, roleIds.get(role), isoOf(60, 10));
  }
  const ownerId = userIds.get('ariful') as string;
  const orderMgrId = userIds.get('rakib') as string;
  const accountantId = userIds.get('sharmin') as string;
  const warehouseId = userIds.get('imran') as string;
  audit(ownerId, 'system.setupBusiness', 'business', businessId, 60);

  const employees: [string, string, string, number, number][] = [
    ['Ariful Islam', '01712345678', 'Owner', 0, 60],
    ['Farhana Rahman', '01823456789', 'Operations Lead', 24000, 58],
    ['Tanvir Hasan', '01934567890', 'Manager', 22000, 55],
    ['Rakibul Islam', '01645678901', 'Order Manager', 16000, 52],
    ['Sharmin Akter', '01556789012', 'Accountant (part-time)', 12000, 48],
    ['Imran Hossain', '01367890123', 'Warehouse Staff', 14000, 45],
    ['Nusrat Jahan', '01478901234', 'Customer Support', 15000, 40],
  ];
  for (const [name, phone, title, salaryTk, joinedDaysAgo] of employees) {
    run(`INSERT INTO employees(id,name,phone,role_title,salary_paisa,joined_at,active,notes,created_at)
         VALUES(?,?,?,?,?,?,1,NULL,?)`,
      id(), name, phone, title, T(salaryTk), dateOf(joinedDaysAgo), isoOf(joinedDaysAgo, 10));
  }

  // ---- accounts + ledger --------------------------------------------------
  const accountIds = new Map<string, string>();
  const accountBalance = new Map<string, number>();
  const opening: [string, string, number][] = [
    ['Cash', 'cash', 80000], ['Bank', 'bank', 650000], ['Card', 'bank', 30000],
    ['bKash', 'mobile_banking', 95000], ['Nagad', 'mobile_banking', 25000],
    ['Rocket', 'mobile_banking', 10000], ['Upay', 'mobile_banking', 8000],
    ['Other MFS', 'mobile_banking', 5000],
  ];
  for (const [name, type, openingTk] of opening) {
    const accountId = id();
    accountIds.set(name, accountId);
    accountBalance.set(name, T(openingTk));
    run(`INSERT INTO accounts(id,name,type,opening_balance_paisa,balance_paisa,created_at)
         VALUES(?,?,?,?,?,?)`,
      accountId, name, type, T(openingTk), T(openingTk), isoOf(60, 10));
  }
  const accountForMethod = (method: string): string => {
    const byMethod: Record<string, string> = {
      cash: 'Cash', bank: 'Bank', bkash: 'bKash', nagad: 'Nagad',
      rocket: 'Rocket', upay: 'Upay', card: 'Card', other_mfs: 'Other MFS',
    };
    return byMethod[method] ?? 'Cash';
  };
  const postLedger = (direction: 'in' | 'out', amount: number, accountName: string | null,
    category: string, refType: string, refId: string | null, note: string | null,
    daysAgo: number, userId: string | null): void => {
    if (amount <= 0) return;
    const accountId = accountName ? accountIds.get(accountName) as string : null;
    if (accountName) {
      accountBalance.set(accountName,
        (accountBalance.get(accountName) ?? 0) + (direction === 'in' ? amount : -amount));
    }
    run(`INSERT INTO ledger_entries(id,account_id,direction,amount_paisa,category,ref_type,ref_id,note,date,user_id,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      id(), accountId, direction, amount, category, refType, refId, note,
      dateOf(daysAgo), userId, isoOf(daysAgo, ri(9, 20)));
  };
  const recordPayment = (opts: {
    direction: 'in' | 'out'; partyType: string; partyId?: string | null;
    orderId?: string | null; purchaseId?: string | null; amount: number;
    method: string; note?: string; daysAgo: number; userId: string | null;
    ledgerCategory: string; refType?: string; refId?: string | null;
    nonCash?: boolean; affectsOrderPaid?: boolean;
  }): string => {
    const payId = id();
    const accountName = opts.nonCash ? null : accountForMethod(opts.method);
    run(`INSERT INTO payments(id,direction,party_type,party_id,order_id,purchase_id,amount_paisa,method,account_id,note,date,ref_type,ref_id,user_id,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      payId, opts.direction, opts.partyType, opts.partyId ?? null, opts.orderId ?? null,
      opts.purchaseId ?? null, opts.amount, opts.method,
      accountName ? accountIds.get(accountName) : null, opts.note ?? null,
      dateOf(opts.daysAgo), opts.refType ?? null, opts.refId ?? null,
      opts.userId, isoOf(opts.daysAgo, ri(9, 20)));
    if (!opts.nonCash) {
      postLedger(opts.direction, opts.amount, accountName, opts.ledgerCategory,
        opts.refType ?? 'payment', opts.refId ?? payId, opts.note ?? null, opts.daysAgo, opts.userId);
    }
    if (opts.orderId && opts.affectsOrderPaid !== false) {
      run('UPDATE orders SET paid_paisa = paid_paisa + ? WHERE id = ?',
        opts.direction === 'in' ? opts.amount : -opts.amount, opts.orderId);
    }
    if (opts.purchaseId) {
      run('UPDATE purchases SET paid_paisa = paid_paisa + ? WHERE id = ?',
        opts.direction === 'out' ? opts.amount : -opts.amount, opts.purchaseId);
    }
    return payId;
  };

  // ---- categories, suppliers, couriers, expense/income categories --------
  const categoryIds = new Map<string, string>();
  const addCategory = (name: string, parent?: string): void => {
    const catId = id();
    categoryIds.set(name, catId);
    run('INSERT INTO categories(id,name,parent_id,created_at) VALUES(?,?,?,?)',
      catId, name, parent ? categoryIds.get(parent) : null, isoOf(60, 10));
  };
  addCategory('Fashion');
  addCategory("Men's Fashion", 'Fashion');
  addCategory("Women's Fashion", 'Fashion');
  addCategory('Electronics');
  addCategory('Home & Living');
  addCategory('Beauty & Personal Care');
  addCategory('Sports & Fitness');
  addCategory('Baby & Kids');

  const supplierRows: [string, string, string, string][] = [
    ['Dhaka Fashion Wholesale', 'Islampur Road, Old Dhaka', '01711122233', 'sales@dhakafashion.example.com'],
    ['TechZone Distribution', 'IDB Bhaban, Agargaon, Dhaka', '01822233344', 'orders@techzone.example.com'],
    ['HomeEssence Trading', 'Chawkbazar, Old Dhaka', '01933344455', 'hello@homeessence.example.com'],
    ['Glow Beauty Supply', 'New Market, Dhaka', '01644455566', 'supply@glowbeauty.example.com'],
    ['SportLine Bangladesh', 'Motijheel, Dhaka', '01555566677', 'sales@sportline.example.com'],
    ['Chattogram Garments Source', 'Reazuddin Bazar, Chattogram', '01366677788', 'info@ctg-garments.example.com'],
  ];
  const supplierIds: string[] = [];
  for (const [name, address, phone, email] of supplierRows) {
    const supplierId = id();
    supplierIds.push(supplierId);
    run(`INSERT INTO suppliers(id,name,phone,alt_phone,address,company,email,notes,created_at,updated_at)
         VALUES(?,?,?,NULL,?,?,?,NULL,?,?)`,
      supplierId, name, phone, address, name, email, isoOf(59, 10), isoOf(59, 10));
  }

  const courierRows: [string, string, string][] = [
    ['Pathao Courier', '09610000001', 'Gulshan, Dhaka'],
    ['Steadfast Courier', '09610000002', 'Mirpur, Dhaka'],
    ['RedX', '09610000003', 'Tejgaon, Dhaka'],
    ['Paperfly', '09610000004', 'Banani, Dhaka'],
  ];
  const courierIds: string[] = [];
  for (const [name, phone, address] of courierRows) {
    const courierId = id();
    courierIds.push(courierId);
    run('INSERT INTO couriers(id,name,phone,address,notes,created_at) VALUES(?,?,?,?,NULL,?)',
      courierId, name, phone, address, isoOf(59, 10));
  }

  const expenseCatIds = new Map<string, string>();
  for (const name of ['Product Purchase', 'Packaging', 'Labeling', 'Courier', 'Delivery',
    'Salary', 'Rent', 'Electricity', 'Internet', 'Transportation', 'Advertising',
    'Marketing', 'Damage', 'Returns', 'Printing', 'Maintenance',
    'Settlement Difference', 'Other']) {
    const catId = id();
    expenseCatIds.set(name, catId);
    run('INSERT INTO expense_categories(id,name,created_at) VALUES(?,?,?)', catId, name, isoOf(60, 10));
  }
  const incomeCatIds = new Map<string, string>();
  for (const name of ['Sales', 'Delivery Charge', 'Commission', 'Supplier Cashback',
    'Other Income', 'Settlement Difference']) {
    const catId = id();
    incomeCatIds.set(name, catId);
    run('INSERT INTO income_categories(id,name,created_at) VALUES(?,?,?)', catId, name, isoOf(60, 10));
  }

  // ---- products ------------------------------------------------------------
  interface ProductSpec {
    name: string; category: string; supplier: number; costTk: number; sellTk: number;
    sku: string; minStock: number; detail: string; weight: number; initialQty: number;
    variants?: string[]; restock?: boolean;
  }
  const productSpecs: ProductSpec[] = [
    { name: 'Premium Cotton Panjabi', category: "Men's Fashion", supplier: 0, costTk: 1350, sellTk: 2250, sku: 'FSH-PAN-001', minStock: 6, detail: 'Size M/L/XL · Off-white', weight: 9, initialQty: 22, variants: ['M', 'L', 'XL'], restock: true },
    { name: "Men's Slim Fit Shirt", category: "Men's Fashion", supplier: 0, costTk: 850, sellTk: 1490, sku: 'FSH-SHT-002', minStock: 6, detail: 'Size M/L/XL · Sky blue', weight: 8, initialQty: 20, variants: ['M', 'L', 'XL'], restock: true },
    { name: "Women's Cotton Kurti", category: "Women's Fashion", supplier: 5, costTk: 950, sellTk: 1690, sku: 'FSH-KUR-003', minStock: 6, detail: 'Size S/M/L · Maroon', weight: 8, initialQty: 20, variants: ['S', 'M', 'L'], restock: true },
    { name: 'Tangail Cotton Saree', category: "Women's Fashion", supplier: 5, costTk: 1650, sellTk: 2850, sku: 'FSH-SAR-004', minStock: 4, detail: '12 haat · Red/gold border', weight: 5, initialQty: 12, variants: ['Red', 'Green', 'Blue'] },
    { name: 'Stretch Denim Jeans', category: "Men's Fashion", supplier: 0, costTk: 1100, sellTk: 1890, sku: 'FSH-JNS-005', minStock: 6, detail: 'Waist 30–36 · Dark blue', weight: 7, initialQty: 18, variants: ['30', '32', '34', '36'], restock: true },
    { name: 'Lightweight Running Shoes', category: 'Sports & Fitness', supplier: 4, costTk: 1750, sellTk: 2950, sku: 'SPT-SHO-006', minStock: 5, detail: 'EU 40–44 · Black', weight: 7, initialQty: 16, variants: ['40', '41', '42', '43', '44'], restock: true },
    { name: 'Genuine Leather Wallet', category: "Men's Fashion", supplier: 0, costTk: 550, sellTk: 990, sku: 'FSH-WAL-007', minStock: 8, detail: 'Brown · RFID lining', weight: 6, initialQty: 24 },
    { name: 'UV-Protect Sunglasses', category: 'Fashion', supplier: 0, costTk: 450, sellTk: 850, sku: 'FSH-SUN-008', minStock: 5, detail: 'Polarised · Black frame', weight: 4, initialQty: 8 },
    { name: 'Wireless Earbuds Pro', category: 'Electronics', supplier: 1, costTk: 1450, sellTk: 2490, sku: 'ELC-EAR-009', minStock: 8, detail: 'Bluetooth 5.3 · 30h case', weight: 10, initialQty: 26, restock: true },
    { name: 'Smart Watch Series 8', category: 'Electronics', supplier: 1, costTk: 2350, sellTk: 3990, sku: 'ELC-WAT-010', minStock: 5, detail: 'AMOLED · BT calling', weight: 8, initialQty: 18, variants: ['Black', 'Silver'], restock: true },
    { name: 'Bluetooth Speaker Boom', category: 'Electronics', supplier: 1, costTk: 1650, sellTk: 2790, sku: 'ELC-SPK-011', minStock: 5, detail: '20W · IPX6', weight: 6, initialQty: 14 },
    { name: 'Power Bank 20000mAh', category: 'Electronics', supplier: 1, costTk: 1150, sellTk: 1950, sku: 'ELC-PWR-012', minStock: 8, detail: '22.5W fast charge', weight: 8, initialQty: 24, restock: true },
    { name: 'USB-C Fast Charger 25W', category: 'Electronics', supplier: 1, costTk: 420, sellTk: 750, sku: 'ELC-CHG-013', minStock: 10, detail: '25W PD · Cable included', weight: 7, initialQty: 14 },
    { name: 'LED Desk Lamp', category: 'Home & Living', supplier: 2, costTk: 780, sellTk: 1350, sku: 'HOM-LMP-014', minStock: 6, detail: '3 colour modes · USB', weight: 5, initialQty: 16 },
    { name: 'Electric Kettle 1.8L', category: 'Home & Living', supplier: 2, costTk: 1250, sellTk: 2150, sku: 'HOM-KET-015', minStock: 5, detail: 'Stainless · Auto shut-off', weight: 6, initialQty: 15, restock: true },
    { name: 'Non-Stick Frying Pan 28cm', category: 'Home & Living', supplier: 2, costTk: 890, sellTk: 1490, sku: 'HOM-PAN-016', minStock: 6, detail: 'Granite coating', weight: 5, initialQty: 16 },
    { name: 'Cotton Bed Sheet Set', category: 'Home & Living', supplier: 2, costTk: 1150, sellTk: 1990, sku: 'HOM-BED-017', minStock: 5, detail: 'King size · 4 pillow covers', weight: 6, initialQty: 15, variants: ['Floral', 'Stripe', 'Plain'] },
    { name: 'Storage Box Set (3 pcs)', category: 'Home & Living', supplier: 2, costTk: 620, sellTk: 1090, sku: 'HOM-BOX-018', minStock: 8, detail: 'Foldable · Grey', weight: 5, initialQty: 20 },
    { name: 'Herbal Hair Oil 200ml', category: 'Beauty & Personal Care', supplier: 3, costTk: 280, sellTk: 520, sku: 'BTY-OIL-019', minStock: 10, detail: 'Coconut + amla', weight: 6, initialQty: 16 },
    { name: 'Vitamin C Face Serum', category: 'Beauty & Personal Care', supplier: 3, costTk: 650, sellTk: 1150, sku: 'BTY-SER-020', minStock: 6, detail: '30ml · All skin types', weight: 6, initialQty: 7 },
    { name: 'Matte Lipstick Set (6 shades)', category: 'Beauty & Personal Care', supplier: 3, costTk: 480, sellTk: 890, sku: 'BTY-LIP-021', minStock: 6, detail: 'Long-lasting matte', weight: 5, initialQty: 9 },
    { name: 'Anti-Slip Yoga Mat 6mm', category: 'Sports & Fitness', supplier: 4, costTk: 720, sellTk: 1250, sku: 'SPT-MAT-022', minStock: 6, detail: '183×61cm · Purple', weight: 5, initialQty: 16, variants: ['Purple', 'Blue', 'Pink'] },
    { name: 'Adjustable Dumbbell Set 10kg', category: 'Sports & Fitness', supplier: 4, costTk: 1850, sellTk: 3150, sku: 'SPT-DMB-023', minStock: 4, detail: '2×5kg · Cast iron', weight: 4, initialQty: 10 },
    { name: 'Baby Cotton Dress Set', category: 'Baby & Kids', supplier: 5, costTk: 680, sellTk: 1190, sku: 'BBY-DRS-024', minStock: 6, detail: '6–24 months · 3 pcs', weight: 6, initialQty: 18, variants: ['6-12m', '12-18m', '18-24m'], restock: true },
  ];
  interface ProductState {
    id: string; spec: ProductSpec; current: number; reserved: number;
    layers: { id: string; remaining: number; unitCost: number }[];
    variantIds: string[];
  }
  const products: ProductState[] = [];
  const imageColors = ['#0f766e', '#b45309', '#1d4ed8', '#be185d', '#15803d', '#7c3aed'];
  productSpecs.forEach((spec, i) => {
    const productId = id();
    const initials = spec.name.split(' ').slice(0, 2).map((w) => w[0]).join('').toUpperCase();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300">` +
      `<rect width="400" height="300" fill="${imageColors[i % imageColors.length]}"/>` +
      `<text x="200" y="165" font-family="Arial" font-size="72" fill="#ffffff" text-anchor="middle">${initials}</text></svg>`;
    run(`INSERT INTO products(id,sku,barcode,name,category_id,subcategory,description,
          purchase_price_paisa,selling_price_paisa,wholesale_price_paisa,retail_price_paisa,
          supplier_id,status,current_stock,reserved_stock,min_stock,size,color,model,custom_fields,
          created_at,updated_at)
         VALUES(?,?,?,?,?,?,?, ?,?,?,?, ?,'active',0,0,?,?,NULL,NULL,?,?,?)`,
      productId, spec.sku, `8801234${String(560000 + i * 137).slice(0, 6)}`, spec.name,
      categoryIds.get(spec.category), null,
      `${spec.name} — ${spec.detail}. Quality checked before dispatch; cash on delivery available nationwide.`,
      T(spec.costTk), T(spec.sellTk), T(Math.round(spec.sellTk * 0.85)), T(spec.sellTk),
      supplierIds[spec.supplier], spec.minStock, spec.detail,
      JSON.stringify({ demo: true, detail: spec.detail }), isoOf(59, 11), isoOf(2, 11));
    run('INSERT INTO product_images(id,product_id,path,sort_order) VALUES(?,?,?,0)',
      id(), productId, `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`);
    const variantIds: string[] = [];
    for (const variant of spec.variants ?? []) {
      const variantId = id();
      variantIds.push(variantId);
      run(`INSERT INTO product_variants(id,product_id,name,sku,barcode,attributes,price_paisa,stock)
           VALUES(?,?,?,?,NULL,?,?,0)`,
        variantId, productId, variant, `${spec.sku}-${variant.replace(/[^A-Za-z0-9]/g, '')}`,
        JSON.stringify({ option: variant }), T(spec.sellTk));
    }
    products.push({ id: productId, spec, current: 0, reserved: 0, layers: [], variantIds });
  });

  // ---- stock helpers (mirror service FIFO/reserve/deduct semantics) -------
  const movement = (p: ProductState, type: string, delta: number, reservedDelta: number,
    unitCost: number | null, refType: string, refId: string | null,
    daysAgo: number, reason?: string): void => {
    run(`INSERT INTO stock_movements(id,product_id,type,delta,reserved_delta,unit_cost_paisa,ref_type,ref_id,reason,user_id,created_at)
         VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
      id(), p.id, type, delta, reservedDelta, unitCost, refType, refId,
      reason ?? null, warehouseId, isoOf(daysAgo, ri(9, 19)));
  };
  const syncStock = (p: ProductState, daysAgo: number): void => {
    run('UPDATE products SET current_stock=?, reserved_stock=?, updated_at=? WHERE id=?',
      p.current, p.reserved, isoOf(daysAgo, 12), p.id);
  };
  const addStock = (p: ProductState, qty: number, unitCost: number, source: string,
    refId: string | null, daysAgo: number, reason?: string): void => {
    const layerId = id();
    p.current += qty;
    p.layers.push({ id: layerId, remaining: qty, unitCost });
    run(`INSERT INTO stock_layers(id,product_id,qty_original,qty_remaining,unit_cost_paisa,source_type,source_id,created_at)
         VALUES(?,?,?,?,?,?,?,?)`,
      layerId, p.id, qty, qty, unitCost, source, refId, isoOf(daysAgo, 11));
    movement(p, source === 'return' ? 'return_in' : 'in', qty, 0, unitCost, source, refId, daysAgo, reason);
    syncStock(p, daysAgo);
  };
  const consumeFifo = (p: ProductState, qty: number): number => {
    let remaining = qty;
    let cost = 0;
    for (const layer of p.layers) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, layer.remaining);
      if (take <= 0) continue;
      layer.remaining -= take;
      cost += take * layer.unitCost;
      run('UPDATE stock_layers SET qty_remaining=? WHERE id=?', layer.remaining, layer.id);
      remaining -= take;
    }
    if (remaining > 0) cost += remaining * T(p.spec.costTk); // shortfall at purchase price (service parity)
    return cost;
  };

  // ---- purchases -------------------------------------------------------------
  interface PurchaseState { id: string; supplierId: string; total: number; paid: number; daysAgo: number }
  const purchases: PurchaseState[] = [];
  const createPurchase = (supplierIdx: number, lines: { p: ProductState; qty: number; unitCost: number }[],
    daysAgo: number, paidRatio: number, method: string, notes: string): void => {
    const purchaseId = id();
    const subtotal = lines.reduce((s, l) => s + l.qty * l.unitCost, 0);
    const discount = chance(0.3) ? T(ri(2, 10) * 100) : 0;
    const total = subtotal - discount;
    const paid = Math.min(total, Math.round(total * paidRatio / 10000) * 10000);
    run(`INSERT INTO purchases(id,supplier_id,date,subtotal_paisa,discount_paisa,total_paisa,paid_paisa,received_total_paisa,status,notes,user_id,created_at)
         VALUES(?,?,?,?,?,?,0,?,'received',?,?,?)`,
      purchaseId, supplierIds[supplierIdx], dateOf(daysAgo), subtotal, discount, total, total,
      notes, ownerId, isoOf(daysAgo, 12));
    for (const l of lines) {
      run('INSERT INTO purchase_items(id,purchase_id,product_id,qty,received_qty,unit_cost_paisa,total_paisa) VALUES(?,?,?,?,?,?,?)',
        id(), purchaseId, l.p.id, l.qty, l.qty, l.unitCost, l.qty * l.unitCost);
      addStock(l.p, l.qty, l.unitCost, 'purchase', purchaseId, daysAgo);
      run('UPDATE products SET purchase_price_paisa=? WHERE id=?', l.unitCost, l.p.id);
    }
    const state: PurchaseState = { id: purchaseId, supplierId: supplierIds[supplierIdx], total, paid: 0, daysAgo };
    purchases.push(state);
    if (paid > 0) {
      recordPayment({ direction: 'out', partyType: 'supplier', partyId: state.supplierId,
        purchaseId, amount: paid, method, note: 'Purchase payment', daysAgo,
        userId: accountantId, ledgerCategory: 'purchase' });
      state.paid += paid;
    }
    audit(ownerId, 'purchases.create', 'purchases', purchaseId, daysAgo);
  };
  // Initial stocking, grouped by supplier.
  for (let s = 0; s < supplierIds.length; s++) {
    const lines = products.filter((p) => p.spec.supplier === s)
      .map((p) => ({ p, qty: p.spec.initialQty, unitCost: T(p.spec.costTk) }));
    if (lines.length) {
      createPurchase(s, lines, 60 - s, 0.72 + rng() * 0.28,
        s === 3 ? 'bkash' : 'bank', 'Initial stock purchase');
    }
  }
  // Restocks of popular lines at slightly varying cost (extra FIFO layers).
  const restockable = products.filter((p) => p.spec.restock);
  for (let i = 0; i < 8; i++) {
    const supplierIdx = pick(restockable).spec.supplier;
    const pool = restockable.filter((p) => p.spec.supplier === supplierIdx);
    const chosen = [...pool].sort(() => rng() - 0.5).slice(0, Math.min(pool.length, ri(2, 3)));
    const daysAgo = ri(7, 34);
    createPurchase(supplierIdx, chosen.map((p) => ({
      p, qty: ri(6, 12),
      unitCost: T(Math.round(p.spec.costTk * (0.96 + rng() * 0.08))),
    })), daysAgo, 0.5 + rng() * 0.4, pick(['bank', 'bank', 'bkash']), 'Restock purchase');
  }
  // Later part-payments against supplier dues.
  for (const purchase of purchases.filter((p) => p.total - p.paid > T(5000)).slice(0, 5)) {
    const due = purchase.total - purchase.paid;
    const amount = Math.min(due, T(ri(80, 250) * 100));
    const daysAgo = Math.max(1, purchase.daysAgo - ri(6, 20));
    recordPayment({ direction: 'out', partyType: 'supplier', partyId: purchase.supplierId,
      purchaseId: purchase.id, amount, method: pick(['bank', 'bank', 'bkash']),
      note: 'Supplier payment', daysAgo, userId: accountantId, ledgerCategory: 'supplier_payment' });
    purchase.paid += amount;
    audit(accountantId, 'purchases.pay', 'purchases', purchase.id, daysAgo);
  }

  // ---- customers ---------------------------------------------------------------
  const customerNames = [
    'Md. Rahim Uddin', 'Fatema Begum', 'Sakib Hasan', 'Nusrat Akter', 'Arif Chowdhury',
    'Sharmin Sultana', 'Tanvir Ahmed', 'Priya Das', 'Hasan Mahmud', 'Ruma Khatun',
    'Imran Khan', 'Sabina Yasmin', 'Kamal Hossain', 'Farhana Islam', 'Rifat Rahman',
    'Mitu Akter', 'Shakil Ahmed', 'Jannatul Ferdous', 'Mahmudul Hasan', 'Ayesha Siddika',
    'Rubel Mia', 'Shahina Parvin', 'Naimul Islam', 'Tania Rahman', 'Faisal Ahmed',
    'Lamia Chowdhury', 'Sumon Das', 'Nasrin Akter', 'Jahid Hasan', 'Mousumi Begum',
    'Al Amin', 'Roksana Khatun', 'Shanto Rahman', 'Ishrat Jahan', 'Mehedi Hasan',
    'Poly Akter', 'Rasel Ahmed', 'Shirin Sultana', 'Ashraful Islam', 'Khadija Begum',
    'Sohanur Rahman', 'Anika Tabassum',
  ];
  const places: [string, string][] = [
    ['Mirpur 10', 'Dhaka'], ['Uttara Sector 11', 'Dhaka'], ['Dhanmondi 27', 'Dhaka'],
    ['Mohammadpur', 'Dhaka'], ['Badda', 'Dhaka'], ['Jatrabari', 'Dhaka'],
    ['Agrabad', 'Chattogram'], ['Halishahar', 'Chattogram'], ['Sonadanga', 'Khulna'],
    ['Shaheb Bazar', 'Rajshahi'], ['Zindabazar', 'Sylhet'], ['Sadar Road', 'Barishal'],
    ['Kandirpar', 'Cumilla'], ['Chashara', 'Narayanganj'], ['Tongi', 'Gazipur'],
    ['Jahaj Company Mor', 'Rangpur'], ['Kalitola', 'Bogura'], ['Station Road', 'Mymensingh'],
  ];
  interface CustomerState { id: string; name: string; phone: string; address: string; city: string; wholesale: boolean }
  const customers: CustomerState[] = [];
  customerNames.forEach((name, i) => {
    const customerId = id();
    const [area, city] = places[i % places.length];
    const phone = `01${[7, 8, 9, 6, 5, 3][i % 6]}${String(10000000 + i * 137913).slice(0, 8)}`;
    const address = `House ${ri(2, 48)}, Road ${ri(1, 18)}, ${area}, ${city}`;
    const category = i % 11 === 0 ? 'wholesale' : i % 7 === 0 ? 'vip' : 'regular';
    const createdDaysAgo = ri(2, 58);
    run(`INSERT INTO customers(id,code,name,phone,alt_phone,address,category,tags,notes,created_at,updated_at)
         VALUES(?,?,?,?,NULL,?,?,?,?,?,?)`,
      customerId, `CUS-${String(i + 1).padStart(5, '0')}`, name, phone, address, category,
      JSON.stringify(category === 'regular' ? [] : [category]),
      category === 'wholesale' ? 'Reseller — prefers bulk pricing.' : null,
      isoOf(createdDaysAgo, 12), isoOf(Math.max(0, createdDaysAgo - ri(0, 20)), 12));
    customers.push({ id: customerId, name, phone, address, city, wholesale: category === 'wholesale' });
  });

  // ---- orders --------------------------------------------------------------------
  interface OrderState {
    id: string; code: string; customer: CustomerState; status: OrderStatus;
    daysAgo: number; deliveredDaysAgo: number | null; total: number; paid: number;
    advance: number; courierId: string | null; shipmentId: string | null;
    items: { itemId: string; p: ProductState; qty: number; unitPrice: number; cogs: number }[];
  }
  const orders: OrderState[] = [];
  let orderSeq = 0;

  const weightedProduct = (exclude: Set<string>): ProductState | null => {
    const pool = products.filter((p) => !exclude.has(p.id) && p.current - p.reserved > 0);
    if (!pool.length) return null;
    const totalWeight = pool.reduce((s, p) => s + p.spec.weight, 0);
    let roll = rng() * totalWeight;
    for (const p of pool) { roll -= p.spec.weight; if (roll <= 0) return p; }
    return pool[pool.length - 1];
  };

  const createOrder = (opts: {
    customer: CustomerState; status: OrderStatus; daysAgo: number;
    forceItems?: { p: ProductState; qty: number }[]; wholesale?: boolean;
    advanceOverride?: number; paymentMethod?: string; notes?: string;
    nonCashAdvance?: boolean; advanceNote?: string;
  }): OrderState => {
    const { customer, status, daysAgo } = opts;
    const lines: { p: ProductState; qty: number; unitPrice: number; discount: number }[] = [];
    const used = new Set<string>();
    const addLine = (p: ProductState, qty: number): void => {
      const available = p.current - p.reserved;
      const finalQty = Math.min(qty, available);
      if (finalQty <= 0 || used.has(p.id)) return;
      used.add(p.id);
      const unitPrice = T(opts.wholesale
        ? Math.round(p.spec.sellTk * 0.88) : p.spec.sellTk);
      const discount = !opts.wholesale && chance(0.18) ? T(pick([50, 100, 150, 200])) : 0;
      lines.push({ p, qty: finalQty, unitPrice, discount: Math.min(discount, finalQty * unitPrice) });
    };
    for (const f of opts.forceItems ?? []) addLine(f.p, f.qty);
    const targetLines = opts.wholesale ? ri(1, 2) : (chance(0.25) ? 1 : chance(0.65) ? 2 : 3);
    while (lines.length < targetLines) {
      const p = weightedProduct(used);
      if (!p) break;
      addLine(p, opts.wholesale ? ri(5, 9) : (chance(0.58) ? 1 : chance(0.88) ? 2 : 3));
    }
    if (!lines.length) throw new Error('demo seed: no stock available for order');

    const subtotal = lines.reduce((s, l) => s + l.qty * l.unitPrice, 0);
    const discountTotal = lines.reduce((s, l) => s + l.discount, 0);
    const inDhaka = customer.city === 'Dhaka';
    const delivery = subtotal >= T(5000) && chance(0.6) ? 0 : T(inDhaka ? 60 : 120);
    const total = subtotal - discountTotal + delivery;

    let advance = 0;
    let method = opts.paymentMethod ?? 'cod';
    if (opts.advanceOverride !== undefined) {
      advance = Math.min(opts.advanceOverride, total);
    } else if (status !== 'cancelled') {
      const roll = rng();
      if (roll < 0.12) advance = 0;
      else if (roll < 0.35) advance = delivery; // delivery-charge advance via bKash
      else if (roll < 0.82) advance = Math.round(total * (0.3 + rng() * 0.3) / 1000) * 1000;
      else advance = total; // fully prepaid
      if (advance > 0 && method === 'cod') method = pick(['bkash', 'bkash', 'nagad', 'upay', 'cash']);
      if (advance === total && method === 'cod') method = pick(['bkash', 'nagad', 'bank', 'card']);
    }

    orderSeq += 1;
    const orderId = id();
    const code = `ORD-${String(orderSeq).padStart(5, '0')}`;
    const courierIdx = ri(0, courierIds.length - 1);
    const courierId = status === 'pending' && chance(0.5) ? null : courierIds[courierIdx];
    const trackingId = courierId && !['pending', 'confirmed'].includes(status)
      ? `${['PTH', 'STF', 'RDX', 'PFY'][courierIdx]}${String(700000 + orderSeq * 7919).slice(0, 6)}`
      : null;
    run(`INSERT INTO orders(id,code,customer_id,status,date,phone,alt_phone,address,subtotal_paisa,
          discount_paisa,delivery_charge_paisa,total_paisa,advance_paisa,paid_paisa,cogs_paisa,
          revenue_recognized,delivered_at,payment_method,courier_id,tracking_id,
          internal_tracking_id,notes,instructions,
          user_id,created_at,updated_at)
         VALUES(?,?,?,?,?,?,NULL,?,?,?,?,?,?,0,0,0,NULL,?,?,?,?,?,?,?,?,?)`,
      orderId, code, customer.id, 'pending', dateOf(daysAgo), customer.phone, customer.address,
      subtotal, discountTotal, delivery, total, advance, method, courierId, trackingId,
      internalTrackingIdForOrderCode(code),
      opts.notes ?? (chance(0.25) ? pick([
        'Customer asked to call before delivery.', 'Ordered via Facebook page.',
        'Gift order — no price on parcel.', 'Repeat customer.']) : null),
      chance(0.2) ? 'Call on arrival.' : null,
      orderMgrId, isoOf(daysAgo, ri(9, 21)), isoOf(daysAgo, ri(9, 21)));

    const state: OrderState = {
      id: orderId, code, customer, status, daysAgo, deliveredDaysAgo: null,
      total, paid: 0, advance, courierId, shipmentId: null, items: [],
    };
    for (const l of lines) {
      const itemId = id();
      run(`INSERT INTO order_items(id,order_id,product_id,product_name,qty,unit_price_paisa,discount_paisa,total_paisa,cogs_paisa)
           VALUES(?,?,?,?,?,?,?,?,0)`,
        itemId, orderId, l.p.id, l.p.spec.name, l.qty, l.unitPrice, l.discount,
        l.qty * l.unitPrice - l.discount);
      state.items.push({ itemId, p: l.p, qty: l.qty, unitPrice: l.unitPrice, cogs: 0 });
      // Reserve at creation (service parity), adjusted by final status below.
      l.p.reserved += l.qty;
      movement(l.p, 'reserve', 0, l.qty, null, 'order', orderId, daysAgo);
      syncStock(l.p, daysAgo);
    }
    if (advance > 0) {
      recordPayment({ direction: 'in', partyType: 'customer', partyId: customer.id, orderId,
        amount: advance, method: opts.nonCashAdvance ? 'exchange_credit' : method,
        note: opts.advanceNote ?? `Advance for ${code}`, daysAgo, userId: orderMgrId,
        ledgerCategory: 'advance', nonCash: opts.nonCashAdvance });
      state.paid += advance;
    }

    // Status history + stock/finance effects of the final status.
    const path: OrderStatus[] = ['pending'];
    const flow: OrderStatus[] = ['confirmed', 'processing', 'ready_to_ship', 'shipped', 'in_transit', 'delivered'];
    if (status === 'cancelled') path.push('cancelled');
    else if (status === 'returned') path.push(...flow, 'returned');
    else if (status !== 'pending') path.push(...flow.slice(0, flow.indexOf(status) + 1));
    const transitDays = inDhaka ? ri(1, 2) : ri(2, 3);
    let deliveredDaysAgo: number | null = null;
    path.forEach((step, idx) => {
      const stepDaysAgo = Math.max(0, daysAgo - Math.min(idx, transitDays + 1));
      run(`INSERT INTO order_status_history(id,order_id,from_status,to_status,user_id,note,created_at)
           VALUES(?,?,?,?,?,NULL,?)`,
        id(), orderId, idx === 0 ? null : path[idx - 1], step, orderMgrId, isoOf(stepDaysAgo, ri(9, 20)));
      if (step === 'delivered') deliveredDaysAgo = stepDaysAgo;
    });
    state.deliveredDaysAgo = deliveredDaysAgo;

    const RESERVED: OrderStatus[] = ['pending', 'confirmed', 'processing', 'ready_to_ship'];
    const DEDUCTED: OrderStatus[] = ['shipped', 'in_transit', 'delivered', 'returned'];
    if (status === 'cancelled') {
      for (const it of state.items) {
        it.p.reserved = Math.max(0, it.p.reserved - it.qty);
        movement(it.p, 'release', 0, -it.qty, null, 'order', orderId, daysAgo);
        syncStock(it.p, daysAgo);
      }
    } else if (DEDUCTED.includes(status)) {
      for (const it of state.items) {
        it.p.current -= it.qty;
        it.p.reserved = Math.max(0, it.p.reserved - it.qty);
        movement(it.p, 'sale_out', -it.qty, -it.qty, null, 'order', orderId,
          Math.max(0, daysAgo - 1));
        syncStock(it.p, daysAgo);
      }
    }
    void RESERVED;

    // Shipment for every order that reached the courier pipeline.
    if (courierId && !['pending', 'cancelled'].includes(status)) {
      const shipmentId = id();
      state.shipmentId = shipmentId;
      const courierCharge = T((inDhaka ? 70 : 110) + (opts.wholesale ? 40 : 0));
      const shipStatus = status === 'returned' ? 'returned'
        : status === 'delivered' ? 'delivered'
        : status === 'in_transit' ? 'in_transit'
        : status === 'shipped' ? 'shipped' : 'pending';
      const cod = Math.max(0, total - state.paid);
      run(`INSERT INTO shipments(id,order_id,courier_id,tracking_id,internal_tracking_id,
            delivery_charge_paisa,courier_charge_paisa,
            cod_amount_paisa,settled_amount_paisa,status,collection_status,settlement_status,notes,
            shipped_at,delivered_at,created_at,updated_at)
           VALUES(?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?,?)`,
        shipmentId, orderId, courierId, trackingId, internalTrackingIdForOrderCode(code),
        delivery, courierCharge, cod, shipStatus,
        status === 'delivered' || status === 'returned'
          ? (cod > 0 ? 'pending' : 'collected') : 'pending',
        'pending', null,
        ['shipped', 'in_transit', 'delivered', 'returned'].includes(status)
          ? isoOf(Math.max(0, daysAgo - 1), 15) : null,
        deliveredDaysAgo !== null ? isoOf(deliveredDaysAgo, 16) : null,
        isoOf(daysAgo, 13), isoOf(deliveredDaysAgo ?? daysAgo, 16));
    }

    // Delivery recognition: FIFO COGS + courier-charge expense (service parity).
    if (status === 'delivered' || status === 'returned') {
      let totalCogs = 0;
      for (const it of state.items) {
        it.cogs = consumeFifo(it.p, it.qty);
        totalCogs += it.cogs;
        run('UPDATE order_items SET cogs_paisa=? WHERE id=?', it.cogs, it.itemId);
      }
      run('UPDATE orders SET revenue_recognized=1, delivered_at=?, cogs_paisa=? WHERE id=?',
        isoOf(deliveredDaysAgo ?? daysAgo, 16), totalCogs, orderId);
      if (state.shipmentId) {
        const ship = one('SELECT courier_charge_paisa FROM shipments WHERE id=?', state.shipmentId);
        const charge = Number(ship.courier_charge_paisa);
        if (charge > 0) {
          run(`INSERT INTO expenses(id,category_id,amount_paisa,account_id,method,date,note,ref_type,ref_id,user_id,created_at)
               VALUES(?,?,?,NULL,'courier_deduction',?,?,?,?,?,?)`,
            id(), expenseCatIds.get('Courier'), charge, dateOf(deliveredDaysAgo ?? daysAgo),
            `Courier charge for ${code}`, 'shipment', state.shipmentId, orderMgrId,
            isoOf(deliveredDaysAgo ?? daysAgo, 17));
        }
      }
    }
    run('UPDATE orders SET status=?, updated_at=? WHERE id=?',
      status, isoOf(deliveredDaysAgo ?? Math.max(0, daysAgo - 1), 17), orderId);
    audit(orderMgrId, 'orders.create', 'orders', orderId, daysAgo);
    orders.push(state);
    return state;
  };

  // Order plan by age bucket: older orders are terminal, recent ones are live.
  const plan: { daysAgo: number; status: OrderStatus }[] = [];
  const bucket = (minAgo: number, maxAgo: number, statuses: OrderStatus[]): void => {
    for (const status of statuses) plan.push({ daysAgo: ri(minAgo, maxAgo), status });
  };
  bucket(32, 55, [...Array<OrderStatus>(20).fill('delivered'), 'cancelled', 'cancelled', 'returned', 'returned']);
  bucket(15, 31, [...Array<OrderStatus>(13).fill('delivered'), 'cancelled', 'confirmed', 'processing']);
  bucket(5, 14, [...Array<OrderStatus>(7).fill('delivered'), 'shipped', 'shipped', 'in_transit', 'in_transit', 'ready_to_ship', 'processing', 'confirmed']);
  bucket(0, 4, ['pending', 'pending', 'pending', 'pending', 'confirmed', 'confirmed', 'processing', 'ready_to_ship']);
  // First impression: the demo dashboard opens on "Today", so today must
  // already show delivered revenue (orders placed 2 days ago, delivered
  // today) — never a wall of zeroes for a prospective buyer.
  plan.push({ daysAgo: 2, status: 'delivered' }, { daysAgo: 2, status: 'delivered' },
    { daysAgo: 2, status: 'delivered' }, { daysAgo: 1, status: 'delivered' });
  plan.sort((a, b) => b.daysAgo - a.daysAgo);

  const wholesaleCustomers = customers.filter((c) => c.wholesale);
  const bySku = (sku: string): ProductState => products.find((p) => p.spec.sku === sku) as ProductState;
  // Deliberately drain a few lines so low/out-of-stock states are visible.
  const forced: Record<number, { p: ProductState; qty: number }[]> = {
    0: [{ p: bySku('BTY-SER-020'), qty: 3 }],
    1: [{ p: bySku('BTY-SER-020'), qty: 2 }],
    2: [{ p: bySku('BTY-SER-020'), qty: 2 }, { p: bySku('BTY-LIP-021'), qty: 2 }],
    3: [{ p: bySku('BTY-LIP-021'), qty: 2 }],
    4: [{ p: bySku('FSH-SUN-008'), qty: 2 }],
    5: [{ p: bySku('ELC-CHG-013'), qty: 3 }],
  };
  let wholesaleGiven = 0;
  plan.forEach((entry, idx) => {
    const isWholesale = entry.status === 'delivered' && wholesaleGiven < 6 && idx % 8 === 4;
    if (isWholesale) wholesaleGiven += 1;
    createOrder({
      customer: isWholesale ? pick(wholesaleCustomers) : pick(customers),
      status: entry.status,
      daysAgo: entry.daysAgo,
      forceItems: forced[idx],
      wholesale: isWholesale,
    });
  });

  // One delivered customer pays the remaining balance directly by bKash
  // (shipment COD syncs down, as in payments.create).
  const directPayOrder = orders.find((o) =>
    o.status === 'delivered' && o.shipmentId && o.total - o.paid > T(500) &&
    (o.deliveredDaysAgo ?? 99) <= 6);
  if (directPayOrder) {
    const amount = directPayOrder.total - directPayOrder.paid;
    recordPayment({ direction: 'in', partyType: 'customer', partyId: directPayOrder.customer.id,
      orderId: directPayOrder.id, amount, method: 'bkash',
      note: `Balance payment for ${directPayOrder.code}`, daysAgo: 2,
      userId: orderMgrId, ledgerCategory: 'collection' });
    directPayOrder.paid += amount;
    run(`UPDATE shipments SET cod_amount_paisa=0, collection_status='collected', updated_at=?
         WHERE id=?`, isoOf(2, 14), directPayOrder.shipmentId);
    audit(orderMgrId, 'payments.create', 'payments', directPayOrder.id, 2);
  }

  // ---- courier settlements ------------------------------------------------------
  interface ShipmentState {
    shipmentId: string; order: OrderState; courierId: string; cod: number;
    deliveredDaysAgo: number;
  }
  const deliveredShipments: ShipmentState[] = orders
    .filter((o) => o.shipmentId && o.courierId &&
      (o.status === 'delivered' || o.status === 'returned'))
    .map((o) => {
      const row = one('SELECT cod_amount_paisa FROM shipments WHERE id=?', o.shipmentId);
      return {
        shipmentId: o.shipmentId as string, order: o, courierId: o.courierId as string,
        cod: Number(row.cod_amount_paisa), deliveredDaysAgo: o.deliveredDaysAgo ?? o.daysAgo,
      };
    })
    .filter((s) => s.cod > 0)
    .sort((a, b) => b.deliveredDaysAgo - a.deliveredDaysAgo);
  let settlementCount = 0;
  let shortfallUsed = false;
  for (const courierId of courierIds) {
    // Settle parcels delivered at least 12 days ago, in batches; recent COD
    // stays outstanding so courierPending is visibly non-zero.
    const settleable = deliveredShipments.filter(
      (s) => s.courierId === courierId && s.deliveredDaysAgo >= 12);
    // Batch stride must equal batch size: a smaller stride re-settles the
    // overlapping shipments (double COD cash + double paid_paisa).
    for (let i = 0; i < settleable.length; i += 6) {
      const batch = settleable.slice(i, i + 6);
      if (!batch.length) break;
      const expected = batch.reduce((s, x) => s + x.cod, 0);
      const shortfall = !shortfallUsed && batch.length >= 4 ? T(50) : 0;
      if (shortfall) shortfallUsed = true;
      const amount = expected - shortfall;
      const settlementId = id();
      const settleDaysAgo = Math.max(0,
        Math.min(...batch.map((s) => s.deliveredDaysAgo)) - ri(2, 4));
      const method = pick(['bank', 'bank', 'bkash', 'cash']);
      run(`INSERT INTO settlements(id,courier_id,amount_paisa,expected_paisa,difference_paisa,method,account_id,date,note,user_id,created_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
        settlementId, courierId, amount, expected, shortfall, method,
        accountIds.get(accountForMethod(method)), dateOf(settleDaysAgo),
        shortfall ? 'COD settlement (short by ৳50 — under follow-up)' : 'COD settlement',
        accountantId, isoOf(settleDaysAgo, 15));
      let remaining = amount;
      for (const s of batch) {
        const alloc = Math.min(remaining, s.cod);
        remaining -= alloc;
        run('INSERT INTO settlement_items(id,settlement_id,shipment_id,amount_paisa) VALUES(?,?,?,?)',
          id(), settlementId, s.shipmentId, alloc);
        const fully = alloc >= s.cod;
        run(`UPDATE shipments SET settled_amount_paisa=?, settlement_status=?,
              collection_status=CASE WHEN ? THEN 'collected' ELSE collection_status END, updated_at=?
             WHERE id=?`,
          alloc, fully ? 'settled' : 'partial', fully ? 1 : 0, isoOf(settleDaysAgo, 15), s.shipmentId);
        if (alloc > 0) {
          run(`INSERT INTO payments(id,direction,party_type,party_id,order_id,amount_paisa,method,account_id,note,date,ref_type,ref_id,user_id,created_at)
               VALUES(?,'in','courier',?,?,?,?,?,?,?,?,?,?,?)`,
            id(), courierId, s.order.id, alloc, method,
            accountIds.get(accountForMethod(method)), 'Courier COD settlement',
            dateOf(settleDaysAgo), 'settlement', settlementId, accountantId, isoOf(settleDaysAgo, 15));
          // Settled COD is cash received toward the order (service parity).
          run('UPDATE orders SET paid_paisa = paid_paisa + ? WHERE id = ?', alloc, s.order.id);
          s.order.paid += alloc;
        }
      }
      postLedger('in', amount, accountForMethod(method), 'courier_settlement',
        'settlement', settlementId, 'Courier COD settlement', settleDaysAgo, accountantId);
      if (shortfall > 0) {
        run(`INSERT INTO expenses(id,category_id,amount_paisa,account_id,method,date,note,ref_type,ref_id,user_id,created_at)
             VALUES(?,?,?,NULL,'settlement',?,?,?,?,?,?)`,
          id(), expenseCatIds.get('Settlement Difference'), shortfall, dateOf(settleDaysAgo),
          'Courier settlement shortfall', 'settlement', settlementId, accountantId,
          isoOf(settleDaysAgo, 16));
      }
      settlementCount += 1;
      audit(accountantId, 'settlements.create', 'settlements', settlementId, settleDaysAgo);
    }
  }

  // ---- returns / exchange / refund ------------------------------------------------
  let returnCount = 0;
  const applyReturn = (order: OrderState, type: 'return' | 'exchange' | 'refund',
    lines: { item: OrderState['items'][number]; qty: number; condition: string }[],
    opts: { refund: number; restock: boolean; reason: string; daysAgo: number;
      exchangeOrderId?: string }): string => {
    const returnId = id();
    const value = lines.reduce((s, l) => s + l.qty * l.item.unitPrice, 0);
    run(`INSERT INTO returns(id,order_id,type,reason,value_paisa,refund_paisa,restock,status,exchange_order_id,date,user_id,created_at)
         VALUES(?,?,?,?,?,?,?,'completed',?,?,?,?)`,
      returnId, order.id, type, opts.reason, value, opts.refund, opts.restock ? 1 : 0,
      opts.exchangeOrderId ?? null, dateOf(opts.daysAgo), orderMgrId, isoOf(opts.daysAgo, 14));
    for (const l of lines) {
      run(`INSERT INTO return_items(id,return_id,order_item_id,product_id,qty,unit_price_paisa,condition)
           VALUES(?,?,?,?,?,?,?)`,
        id(), returnId, l.item.itemId, l.item.p.id, l.qty, l.item.unitPrice, l.condition);
      const unitCogs = l.item.qty > 0 ? Math.round(l.item.cogs / l.item.qty) : 0;
      if (opts.restock && l.condition === 'resalable') {
        addStock(l.item.p, l.qty, unitCogs || T(l.item.p.spec.costTk),
          'return', returnId, opts.daysAgo, opts.reason);
        const reversed = unitCogs * l.qty;
        l.item.cogs = Math.max(0, l.item.cogs - reversed);
        run('UPDATE order_items SET cogs_paisa=? WHERE id=?', l.item.cogs, l.item.itemId);
        run('UPDATE orders SET cogs_paisa=MAX(cogs_paisa-?,0) WHERE id=?', reversed, order.id);
      } else if (l.condition === 'damaged' && unitCogs * l.qty > 0) {
        run(`INSERT INTO expenses(id,category_id,amount_paisa,account_id,method,date,note,ref_type,ref_id,user_id,created_at)
             VALUES(?,?,?,NULL,'adjustment',?,?,?,?,?,?)`,
          id(), expenseCatIds.get('Damage'), unitCogs * l.qty, dateOf(opts.daysAgo),
          'Damaged return', 'return', returnId, orderMgrId, isoOf(opts.daysAgo, 15));
      }
    }
    if (opts.refund > 0) {
      recordPayment({ direction: 'out', partyType: 'customer', partyId: order.customer.id,
        orderId: order.id, amount: opts.refund, method: 'bkash',
        note: `Refund for ${order.code}`, daysAgo: opts.daysAgo, userId: orderMgrId,
        ledgerCategory: 'refund', refType: 'return', refId: returnId, affectsOrderPaid: false });
    }
    returnCount += 1;
    audit(orderMgrId, 'returns.create', 'returns', returnId, opts.daysAgo);
    return returnId;
  };
  // Full returns (orders already in 'returned' status).
  for (const order of orders.filter((o) => o.status === 'returned')) {
    const value = order.items.reduce((s, it) => s + it.qty * it.unitPrice, 0);
    applyReturn(order, 'return',
      order.items.map((item) => ({ item, qty: item.qty, condition: 'resalable' })),
      { refund: value, restock: true, daysAgo: Math.max(1, (order.deliveredDaysAgo ?? 5) - 3),
        reason: pick(['Customer refused at delivery', 'Size did not fit', 'Changed mind']) });
  }
  // Partial return on a delivered order.
  const partialOrder = orders.find((o) => o.status === 'delivered' && o.items.length >= 2 &&
    (o.deliveredDaysAgo ?? 0) >= 12);
  if (partialOrder) {
    const item = partialOrder.items[0];
    applyReturn(partialOrder, 'return', [{ item, qty: 1, condition: 'resalable' }],
      { refund: item.unitPrice, restock: true, daysAgo: 6, reason: 'One item returned — colour mismatch' });
  }
  // Exchange: returned value becomes non-cash credit on a replacement order
  // whose total covers the credit in full (no offset/surplus left over).
  const exchangeOrder = orders.find((o) => o.status === 'delivered' && o !== partialOrder &&
    (o.deliveredDaysAgo ?? 0) >= 10 && (o.deliveredDaysAgo ?? 99) <= 25);
  if (exchangeOrder) {
    const item = exchangeOrder.items[0];
    const credit = item.unitPrice;
    const replacementProduct = products.find((p) =>
      p.id !== item.p.id && T(p.spec.sellTk) + T(60) >= credit && p.current - p.reserved >= 1)
      ?? bySku('ELC-WAT-010');
    const replacement = createOrder({
      customer: exchangeOrder.customer, status: 'confirmed', daysAgo: 2,
      forceItems: [{ p: replacementProduct, qty: 1 }],
      advanceOverride: credit, paymentMethod: 'exchange', nonCashAdvance: true,
      advanceNote: `Exchange credit from ${exchangeOrder.code}`,
      notes: `Exchange for ${exchangeOrder.code}`,
    });
    applyReturn(exchangeOrder, 'exchange', [{ item, qty: 1, condition: 'resalable' }],
      { refund: 0, restock: true, daysAgo: 2, reason: 'Exchanged for another model',
        exchangeOrderId: replacement.id });
  }
  // Goodwill delivery-charge refund (no items).
  const refundOrder = orders.find((o) => o.status === 'delivered' && o !== partialOrder &&
    o !== exchangeOrder && (o.deliveredDaysAgo ?? 0) >= 8);
  if (refundOrder) {
    applyReturn(refundOrder, 'refund', [],
      { refund: T(60), restock: false, daysAgo: 4, reason: 'Delivery charge refunded — late delivery' });
  }

  // ---- inventory adjustments -------------------------------------------------------
  const damageProduct = bySku('HOM-BOX-018');
  if (damageProduct.current - damageProduct.reserved >= 2) {
    const cost = consumeFifo(damageProduct, 2);
    damageProduct.current -= 2;
    movement(damageProduct, 'damage', -2, 0, Math.round(cost / 2), 'damage', null, 9, 'Water damage in storage');
    syncStock(damageProduct, 9);
    run(`INSERT INTO expenses(id,category_id,amount_paisa,account_id,method,date,note,ref_type,ref_id,user_id,created_at)
         VALUES(?,?,?,NULL,'adjustment',?,?,?,?,?,?)`,
      id(), expenseCatIds.get('Damage'), cost, dateOf(9),
      `Damaged: ${damageProduct.spec.name} × 2`, 'inventory', damageProduct.id,
      warehouseId, isoOf(9, 13));
    audit(warehouseId, 'inventory.adjust', 'inventory', damageProduct.id, 9);
  }
  const correctionProduct = bySku('FSH-WAL-007');
  addStock(correctionProduct, 3, T(correctionProduct.spec.costTk), 'adjustment', null, 5,
    'Stock count correction — found in shelf B');
  audit(warehouseId, 'inventory.adjust', 'inventory', correctionProduct.id, 5);

  // ---- operating expenses & other income --------------------------------------------
  let expenseCount = Number(one('SELECT COUNT(*) AS n FROM expenses').n);
  const addExpense = (category: string, amountTk: number, method: string,
    daysAgo: number, note: string): void => {
    const expenseId = id();
    run(`INSERT INTO expenses(id,category_id,amount_paisa,account_id,method,date,note,user_id,created_at)
         VALUES(?,?,?,?,?,?,?,?,?)`,
      expenseId, expenseCatIds.get(category), T(amountTk),
      accountIds.get(accountForMethod(method)), method, dateOf(daysAgo), note,
      accountantId, isoOf(daysAgo, 13));
    postLedger('out', T(amountTk), accountForMethod(method), 'expense',
      'expenses', expenseId, note, daysAgo, accountantId);
    expenseCount += 1;
  };
  addExpense('Rent', 8000, 'bank', 54, 'Office/warehouse rent — Mirpur');
  addExpense('Rent', 8000, 'bank', 24, 'Office/warehouse rent — Mirpur');
  addExpense('Salary', 26000, 'bank', 50, 'Staff salaries');
  addExpense('Salary', 26000, 'bank', 20, 'Staff salaries');
  for (let w = 0; w < 8; w++) {
    addExpense('Advertising', ri(8, 15) * 100, 'bkash', 52 - w * 7, 'Facebook page boosting');
  }
  for (let i = 0; i < 4; i++) addExpense('Packaging', ri(7, 12) * 100, 'cash', 48 - i * 13, 'Poly mailers, tape, bubble wrap');
  addExpense('Internet', 1200, 'bkash', 45, 'Broadband bill');
  addExpense('Internet', 1200, 'bkash', 15, 'Broadband bill');
  addExpense('Electricity', 1950, 'cash', 42, 'Electricity bill');
  addExpense('Electricity', 2180, 'cash', 12, 'Electricity bill');
  addExpense('Transportation', 1500, 'cash', 38, 'Supplier pickup transport');
  addExpense('Transportation', 1200, 'cash', 18, 'Courier hub drop-off');
  addExpense('Printing', 850, 'cash', 33, 'Invoice & label printing');
  addExpense('Printing', 720, 'cash', 8, 'Invoice & label printing');
  addExpense('Maintenance', 1800, 'cash', 27, 'Shelf repair and lighting');
  addExpense('Marketing', 2500, 'bkash', 21, 'Eid campaign creative');
  addExpense('Labeling', 600, 'cash', 16, 'Barcode labels');

  let incomeCount = 0;
  const addIncome = (category: string, amountTk: number, method: string,
    daysAgo: number, note: string): void => {
    const incomeId = id();
    run(`INSERT INTO income(id,category_id,amount_paisa,account_id,method,date,note,user_id,created_at)
         VALUES(?,?,?,?,?,?,?,?,?)`,
      incomeId, incomeCatIds.get(category), T(amountTk),
      accountIds.get(accountForMethod(method)), method, dateOf(daysAgo), note,
      accountantId, isoOf(daysAgo, 13));
    postLedger('in', T(amountTk), accountForMethod(method), 'income',
      'income', incomeId, note, daysAgo, accountantId);
    incomeCount += 1;
  };
  addExpense('Advertising', 2400, 'card', 9, 'Facebook ads — card payment');
  addExpense('Internet', 1200, 'upay', 3, 'Broadband bill — Upay');
  addIncome('Commission', 3500, 'bkash', 29, 'Wholesale referral commission');
  addIncome('Delivery Charge', 1800, 'cash', 17, 'Extra delivery charges collected');
  addIncome('Supplier Cashback', 2200, 'bank', 6, 'Supplier cashback');
  addIncome('Supplier Cashback', 4500, 'bank', 38, 'Supplier volume rebate');
  addIncome('Other Income', 1500, 'upay', 4, 'Upay cashback received');

  // ---- notes -------------------------------------------------------------------------
  const notes: [string, string, number][] = [
    ['Eid campaign plan', 'Boost panjabi + kurti posts from 15 Ramadan. Keep 20% advance for outside-Dhaka orders.', 12],
    ['Courier follow-up', 'Steadfast settlement short by ৳50 — raised ticket, awaiting adjustment.', 5],
    ['Restock list', 'Earbuds and power banks selling fast. Reorder before stock hits minimum.', 3],
    ['Supplier terms', 'TechZone gives 15 days credit on restocks above ৳50,000.', 20],
  ];
  for (const [title, body, daysAgo] of notes) {
    run('INSERT INTO notes(id,title,body,created_at,updated_at) VALUES(?,?,?,?,?)',
      id(), title, body, isoOf(daysAgo, 12), isoOf(daysAgo, 12));
  }

  // ---- variant stock mirrors final product stock ---------------------------------------
  for (const p of products) {
    if (!p.variantIds.length) continue;
    const per = Math.floor(p.current / p.variantIds.length);
    p.variantIds.forEach((variantId, i) => {
      const stock = i === p.variantIds.length - 1
        ? p.current - per * (p.variantIds.length - 1) : per;
      run('UPDATE product_variants SET stock=? WHERE id=?', Math.max(0, stock), variantId);
    });
  }

  // ---- Wave-2 showcase: channels, follow-ups, coupon, targets -------------------
  // Deterministic channel spread so channel analytics/POS filters demo well.
  const channelCycle = ['facebook', 'facebook', 'whatsapp', 'phone', 'website',
    'facebook', 'whatsapp', 'shop', 'instagram', 'other'];
  orders.forEach((o, i) => {
    run('UPDATE orders SET channel=? WHERE id=?',
      channelCycle[i % channelCycle.length], o.id);
  });
  const followupNotes: [string, number][] = [
    ['Call customer to confirm delivery address', 0],
    ['Ask for review after delivery', -1],
    ['Remind about due payment', 1],
  ];
  followupNotes.forEach(([note, dueOffset], i) => {
    const target = orders[i % Math.max(1, orders.length)];
    run(`INSERT INTO followups(id,entity_type,entity_id,due_at,note,assigned_user_id,
         done_at,created_by,created_at,updated_at) VALUES(?,?,?,?,?,NULL,NULL,?,?,?)`,
      id(), 'order', target?.id ?? null, dateOf(-dueOffset), note, ownerId,
      isoOf(2, 10), isoOf(2, 10));
  });
  run(`INSERT OR IGNORE INTO coupons(id,code,type,value,min_order_paisa,
       max_discount_paisa,starts_at,ends_at,usage_limit,used_count,active,
       created_at,updated_at)
       VALUES('coupon-eid10','EID10','percent',10,100000,50000,NULL,NULL,100,3,1,?,?)`,
    isoOf(10, 10), isoOf(10, 10));
  run(`INSERT OR IGNORE INTO sales_targets(id,user_id,period,target_paisa,
       target_orders,created_at,updated_at) VALUES(?,?,?,?,?,?,?)`,
    id(), ownerId, dateOf(0).slice(0, 7), T(500000), 120, isoOf(5, 10), isoOf(5, 10));

  // ---- final account balances + settings -------------------------------------------------
  for (const [name, accountId] of accountIds) {
    run('UPDATE accounts SET balance_paisa=? WHERE id=?', accountBalance.get(name), accountId);
  }
  const settings: Record<string, unknown> = {
    currency: 'BDT', currencySymbol: '৳', dateFormat: 'DD MMM YYYY', theme: 'light',
    printHeader: 'Nokshi Online Shop — Dhaka',
    printFooter: 'Thank you for shopping with Nokshi Online Shop.',
    returnPolicy: '7-day easy exchange for manufacturing defects. Keep the invoice.',
    thermalWidth: 80, lowStockThreshold: 5, backupDir: '', autoBackup: false,
    autoBackupIntervalHours: 24, autoBackupKeep: 14,
    businessName: 'Nokshi Online Shop', ownerName: 'Ariful Islam',
    phone: '01712345678', email: 'hello@nokshi.example.com',
    website: 'nokshi.example.com',
    address: 'House 12, Road 5, Mirpur 10, Dhaka 1216',
    monthlySalesTargetPaisa: T(500000), creditLimitAction: 'warn',
    paymentInfoMethod: 'bkash', paymentInfoNumber: '01712345678',
    paymentInfoName: 'Nokshi Online Shop',
  };
  for (const [k, v] of Object.entries(settings)) setSetting(k, v);
  setSetting('order_seq', String(orderSeq));
  setSetting('customer_seq', String(customers.length));
  setSetting('demo_seed_version', String(DEMO_SEED_VERSION));
  setSetting('demo_seeded_at', JSON.stringify(new Date().toISOString()));

  return {
    products: products.length,
    customers: customers.length,
    orders: orders.length,
    purchases: purchases.length,
    shipments: orders.filter((o) => o.shipmentId).length,
    settlements: settlementCount,
    returns: returnCount,
    expenses: expenseCount,
    income: incomeCount,
    users: staff.length,
  };
}
