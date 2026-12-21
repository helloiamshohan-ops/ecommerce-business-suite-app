// SQLite data layer (node:sqlite, no native modules). WAL + FK enforcement,
// versioned migrations tracked with PRAGMA user_version.
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

export type Db = DatabaseSync;
export const SCHEMA_VERSION = 4;

// ---------------------------------------------------------------------------
// Internal tracking IDs (Track G)
// ---------------------------------------------------------------------------
// Every order carries an internal tracking ID from creation, so a courier
// slip ALWAYS has a Tracking ID to print/barcode even before (or without) a
// courier-issued tracking_id. The courier ID, when it arrives, supplements
// the internal ID; it never replaces it.
//
// Format (Code 39-safe charset A-Z 0-9 -):
//   standard order code  ORD-00062  ->  ZRV-00062-7
//   i.e. ZRV-<order numeric part, preserved verbatim>-<check digit>.
// Check digit: sum of the Code 39 character values of the payload
// ("ZRV-00062"; 0-9 face value, A-Z = 10-35, '-' = 36) modulo 10.
//   Z=35 R=27 V=31 -=36 0+0+0+6+2=8  ->  137 mod 10 = 7.  ✓ example above
// It catches a mistyped digit when staff key an ID by hand; search itself
// is a plain substring match and does not require the check digit.
//
// Uniqueness: the mapping is injective over order codes (orders.code is
// UNIQUE, and a unique index backs internal_tracking_id), so distinct
// orders can never share an internal ID:
// - exact `ORD-<digits>` codes keep their digits verbatim (ORD-62 and
//   ORD-00062 stay distinct);
// - any other (legacy/imported) code is hex-encoded UTF-8 behind an `H`
//   marker: ZRV-H<HEX>-<check>. Hex is injective, and the H keeps it
//   disjoint from the all-digits standard form.
export function internalTrackingIdForOrderCode(code: string): string {
  const standard = /^ORD-(\d+)$/.exec(code);
  const payload = standard
    ? `ZRV-${standard[1]}`
    : `ZRV-H${Buffer.from(code, 'utf8').toString('hex').toUpperCase()}`;
  let sum = 0;
  for (const ch of payload) {
    if (ch >= '0' && ch <= '9') sum += ch.charCodeAt(0) - 48;
    else if (ch >= 'A' && ch <= 'Z') sum += ch.charCodeAt(0) - 55; // A=10 … Z=35
    else sum += 36; // '-'
  }
  return `${payload}-${sum % 10}`;
}

const MIGRATION_1 = `
CREATE TABLE businesses (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, owner_name TEXT NOT NULL DEFAULT '',
  phone TEXT, email TEXT, address TEXT, logo TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE roles (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, permissions TEXT NOT NULL DEFAULT '{}',
  is_system INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE users (
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '', role_id TEXT NOT NULL REFERENCES roles(id),
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE sessions (
  token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL, last_seen_at TEXT);
CREATE TABLE categories (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, parent_id TEXT REFERENCES categories(id),
  created_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE suppliers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT, alt_phone TEXT, address TEXT,
  company TEXT, email TEXT, notes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE products (
  id TEXT PRIMARY KEY, sku TEXT UNIQUE, barcode TEXT UNIQUE, name TEXT NOT NULL,
  category_id TEXT REFERENCES categories(id), subcategory TEXT, description TEXT,
  purchase_price_paisa INTEGER NOT NULL DEFAULT 0, selling_price_paisa INTEGER NOT NULL DEFAULT 0,
  wholesale_price_paisa INTEGER NOT NULL DEFAULT 0, retail_price_paisa INTEGER NOT NULL DEFAULT 0,
  supplier_id TEXT REFERENCES suppliers(id), status TEXT NOT NULL DEFAULT 'active',
  current_stock INTEGER NOT NULL DEFAULT 0, reserved_stock INTEGER NOT NULL DEFAULT 0,
  min_stock INTEGER NOT NULL DEFAULT 0, size TEXT, color TEXT, model TEXT,
  custom_fields TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE product_variants (
  id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name TEXT NOT NULL, sku TEXT UNIQUE, barcode TEXT UNIQUE, attributes TEXT NOT NULL DEFAULT '{}',
  price_paisa INTEGER NOT NULL DEFAULT 0, stock INTEGER NOT NULL DEFAULT 0, deleted_at TEXT);
CREATE TABLE product_images (
  id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  path TEXT NOT NULL, sort_order INTEGER NOT NULL DEFAULT 0);
CREATE TABLE stock_layers (
  id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id),
  qty_original INTEGER NOT NULL, qty_remaining INTEGER NOT NULL,
  unit_cost_paisa INTEGER NOT NULL, source_type TEXT NOT NULL, source_id TEXT,
  created_at TEXT NOT NULL);
CREATE TABLE stock_movements (
  id TEXT PRIMARY KEY, product_id TEXT NOT NULL REFERENCES products(id),
  type TEXT NOT NULL, delta INTEGER NOT NULL DEFAULT 0, reserved_delta INTEGER NOT NULL DEFAULT 0,
  unit_cost_paisa INTEGER, ref_type TEXT, ref_id TEXT, reason TEXT, user_id TEXT,
  created_at TEXT NOT NULL);
CREATE TABLE customers (
  id TEXT PRIMARY KEY, code TEXT UNIQUE, name TEXT NOT NULL, phone TEXT, alt_phone TEXT,
  address TEXT, category TEXT NOT NULL DEFAULT 'regular', tags TEXT NOT NULL DEFAULT '[]',
  notes TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE accounts (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'cash',
  opening_balance_paisa INTEGER NOT NULL DEFAULT 0, balance_paisa INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE purchases (
  id TEXT PRIMARY KEY, supplier_id TEXT REFERENCES suppliers(id), date TEXT NOT NULL,
  subtotal_paisa INTEGER NOT NULL DEFAULT 0, discount_paisa INTEGER NOT NULL DEFAULT 0,
  total_paisa INTEGER NOT NULL DEFAULT 0, paid_paisa INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'received', notes TEXT, user_id TEXT, created_at TEXT NOT NULL);
CREATE TABLE purchase_items (
  id TEXT PRIMARY KEY, purchase_id TEXT NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id), qty INTEGER NOT NULL,
  unit_cost_paisa INTEGER NOT NULL, total_paisa INTEGER NOT NULL);
CREATE TABLE couriers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT, address TEXT, notes TEXT,
  created_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE orders (
  id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, customer_id TEXT REFERENCES customers(id),
  status TEXT NOT NULL DEFAULT 'pending', date TEXT NOT NULL,
  phone TEXT, alt_phone TEXT, address TEXT,
  subtotal_paisa INTEGER NOT NULL DEFAULT 0, discount_paisa INTEGER NOT NULL DEFAULT 0,
  delivery_charge_paisa INTEGER NOT NULL DEFAULT 0, total_paisa INTEGER NOT NULL DEFAULT 0,
  advance_paisa INTEGER NOT NULL DEFAULT 0, paid_paisa INTEGER NOT NULL DEFAULT 0,
  cogs_paisa INTEGER NOT NULL DEFAULT 0, revenue_recognized INTEGER NOT NULL DEFAULT 0,
  delivered_at TEXT, payment_method TEXT, courier_id TEXT REFERENCES couriers(id),
  tracking_id TEXT, notes TEXT, instructions TEXT, user_id TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE order_items (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id TEXT REFERENCES products(id), product_name TEXT NOT NULL DEFAULT '',
  qty INTEGER NOT NULL, unit_price_paisa INTEGER NOT NULL,
  discount_paisa INTEGER NOT NULL DEFAULT 0, total_paisa INTEGER NOT NULL,
  cogs_paisa INTEGER NOT NULL DEFAULT 0);
CREATE TABLE order_status_history (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  from_status TEXT, to_status TEXT NOT NULL, user_id TEXT, note TEXT, created_at TEXT NOT NULL);
CREATE TABLE payments (
  id TEXT PRIMARY KEY, direction TEXT NOT NULL CHECK(direction IN ('in','out')),
  party_type TEXT NOT NULL DEFAULT 'customer', party_id TEXT,
  order_id TEXT REFERENCES orders(id), purchase_id TEXT REFERENCES purchases(id),
  amount_paisa INTEGER NOT NULL CHECK(amount_paisa > 0), method TEXT NOT NULL DEFAULT 'cash',
  account_id TEXT REFERENCES accounts(id), note TEXT, date TEXT NOT NULL,
  ref_type TEXT, ref_id TEXT, user_id TEXT, created_at TEXT NOT NULL);
CREATE TABLE ledger_entries (
  id TEXT PRIMARY KEY, account_id TEXT REFERENCES accounts(id),
  direction TEXT NOT NULL CHECK(direction IN ('in','out')),
  amount_paisa INTEGER NOT NULL CHECK(amount_paisa > 0), category TEXT,
  ref_type TEXT, ref_id TEXT, note TEXT, date TEXT NOT NULL, user_id TEXT, created_at TEXT NOT NULL);
CREATE TABLE expense_categories (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE income_categories (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE expenses (
  id TEXT PRIMARY KEY, category_id TEXT REFERENCES expense_categories(id),
  amount_paisa INTEGER NOT NULL CHECK(amount_paisa > 0), account_id TEXT REFERENCES accounts(id),
  method TEXT NOT NULL DEFAULT 'cash', date TEXT NOT NULL, note TEXT,
  ref_type TEXT, ref_id TEXT, user_id TEXT, created_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE income (
  id TEXT PRIMARY KEY, category_id TEXT REFERENCES income_categories(id),
  amount_paisa INTEGER NOT NULL CHECK(amount_paisa > 0), account_id TEXT REFERENCES accounts(id),
  method TEXT NOT NULL DEFAULT 'cash', date TEXT NOT NULL, note TEXT,
  ref_type TEXT, ref_id TEXT, user_id TEXT, created_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE shipments (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id),
  courier_id TEXT REFERENCES couriers(id), tracking_id TEXT,
  delivery_charge_paisa INTEGER NOT NULL DEFAULT 0, courier_charge_paisa INTEGER NOT NULL DEFAULT 0,
  cod_amount_paisa INTEGER NOT NULL DEFAULT 0, settled_amount_paisa INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending', collection_status TEXT NOT NULL DEFAULT 'pending',
  settlement_status TEXT NOT NULL DEFAULT 'pending', notes TEXT,
  shipped_at TEXT, delivered_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE settlements (
  id TEXT PRIMARY KEY, courier_id TEXT REFERENCES couriers(id),
  amount_paisa INTEGER NOT NULL, expected_paisa INTEGER NOT NULL DEFAULT 0,
  difference_paisa INTEGER NOT NULL DEFAULT 0, method TEXT NOT NULL DEFAULT 'cash',
  account_id TEXT REFERENCES accounts(id), date TEXT NOT NULL, note TEXT,
  user_id TEXT, created_at TEXT NOT NULL);
CREATE TABLE settlement_items (
  id TEXT PRIMARY KEY, settlement_id TEXT NOT NULL REFERENCES settlements(id) ON DELETE CASCADE,
  shipment_id TEXT NOT NULL REFERENCES shipments(id), amount_paisa INTEGER NOT NULL);
CREATE TABLE returns (
  id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id),
  type TEXT NOT NULL DEFAULT 'return', reason TEXT,
  value_paisa INTEGER NOT NULL DEFAULT 0, refund_paisa INTEGER NOT NULL DEFAULT 0,
  restock INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'completed',
  exchange_order_id TEXT, date TEXT NOT NULL, user_id TEXT, created_at TEXT NOT NULL);
CREATE TABLE return_items (
  id TEXT PRIMARY KEY, return_id TEXT NOT NULL REFERENCES returns(id) ON DELETE CASCADE,
  order_item_id TEXT, product_id TEXT, qty INTEGER NOT NULL,
  unit_price_paisa INTEGER NOT NULL DEFAULT 0, condition TEXT NOT NULL DEFAULT 'resalable');
CREATE TABLE employees (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT, role_title TEXT,
  salary_paisa INTEGER NOT NULL DEFAULT 0, joined_at TEXT, active INTEGER NOT NULL DEFAULT 1,
  notes TEXT, created_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE notes (
  id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
CREATE TABLE audit_log (
  id TEXT PRIMARY KEY, user_id TEXT, action TEXT NOT NULL, entity TEXT, entity_id TEXT,
  details TEXT, created_at TEXT NOT NULL);
CREATE TABLE backups (
  id TEXT PRIMARY KEY, path TEXT NOT NULL, size_bytes INTEGER NOT NULL DEFAULT 0,
  sha256 TEXT, verified INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE TABLE idempotency_keys (
  key TEXT PRIMARY KEY, method TEXT NOT NULL, response TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX idx_products_name ON products(name);
CREATE INDEX idx_products_category ON products(category_id);
CREATE INDEX idx_layers_product ON stock_layers(product_id, created_at);
CREATE INDEX idx_movements_product ON stock_movements(product_id, created_at);
CREATE INDEX idx_customers_phone ON customers(phone);
CREATE INDEX idx_orders_status ON orders(status, date);
CREATE INDEX idx_orders_customer ON orders(customer_id);
CREATE INDEX idx_orders_phone ON orders(phone);
CREATE INDEX idx_order_items_order ON order_items(order_id);
CREATE INDEX idx_payments_order ON payments(order_id);
CREATE INDEX idx_payments_date ON payments(date);
CREATE INDEX idx_ledger_date ON ledger_entries(date);
CREATE INDEX idx_expenses_date ON expenses(date);
CREATE INDEX idx_income_date ON income(date);
CREATE INDEX idx_shipments_courier ON shipments(courier_id, settlement_status);
CREATE INDEX idx_shipments_order ON shipments(order_id);
CREATE INDEX idx_purchases_supplier ON purchases(supplier_id, date);
CREATE INDEX idx_audit_created ON audit_log(created_at);
`;

// Security hardening (docs/SECURITY_REVIEW.md C1/H4/M3):
// - roles.is_owner: robust Owner flag instead of name-based bypass. Only the
//   seeded system Owner role gets it; user-created roles can never set it.
// - idempotency_keys rebuilt scoped per (user, method, key) with request hash
//   and expiry. Pre-existing cached responses are dropped: they were stored
//   unscoped and may contain session tokens.
// - login_attempts: persisted per-username+source login throttling.
const MIGRATION_2 = `
ALTER TABLE roles ADD COLUMN is_owner INTEGER NOT NULL DEFAULT 0;
UPDATE roles SET is_owner = 1 WHERE name = 'Owner' AND is_system = 1;
DROP TABLE IF EXISTS idempotency_keys;
CREATE TABLE idempotency_keys (
  scope_key TEXT PRIMARY KEY, key TEXT NOT NULL, user_id TEXT NOT NULL,
  method TEXT NOT NULL, request_hash TEXT NOT NULL, response TEXT NOT NULL,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL);
CREATE INDEX idx_idempotency_expires ON idempotency_keys(expires_at);
CREATE TABLE login_attempts (
  username TEXT NOT NULL, source TEXT NOT NULL,
  failures INTEGER NOT NULL DEFAULT 0, locked_until TEXT, last_failed_at TEXT,
  PRIMARY KEY (username, source));
`;

// Security hardening (docs/SECURITY_REVIEW.md M9): sessions.token now stores
// the SHA-256 hash of the bearer token, never the token itself, so a leaked
// database/backup does not hand out live sessions. Existing plaintext tokens
// are hashed in place by migrate() (JS, since SQLite has no sha256), so
// signed-in users stay signed in across the upgrade. No DDL change.
const MIGRATION_3 = `SELECT 1;`;

// Internal tracking IDs (Track G): orders.internal_tracking_id (unique) and
// shipments.internal_tracking_id (mirror of the order's). DDL + backfill run
// in JS inside migrate() — the backfill needs
// internalTrackingIdForOrderCode(), and the unique index must be created
// only after existing orders are backfilled. Column adds are conditional
// so re-running against a database that already has the columns (e.g. a
// restored newer backup whose user_version was rewound) is a no-op rather
// than a duplicate-column failure.
const MIGRATION_4 = `SELECT 1;`;

const MIGRATIONS: Record<number, string> = {
  1: MIGRATION_1, 2: MIGRATION_2, 3: MIGRATION_3, 4: MIGRATION_4,
};

function hasColumn(db: Db, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return rows.some((r) => r.name === column);
}

/** Migration 4 body (inside migrate()'s transaction): add the columns,
 *  backfill every existing order deterministically from its code, mirror
 *  onto its shipments, then add the indexes. */
function migrateInternalTrackingIds(db: Db): void {
  if (!hasColumn(db, 'orders', 'internal_tracking_id')) {
    db.exec('ALTER TABLE orders ADD COLUMN internal_tracking_id TEXT');
  }
  if (!hasColumn(db, 'shipments', 'internal_tracking_id')) {
    db.exec('ALTER TABLE shipments ADD COLUMN internal_tracking_id TEXT');
  }
  const missing = db.prepare(
    `SELECT id, code FROM orders
     WHERE internal_tracking_id IS NULL OR internal_tracking_id = ''`).all() as
    { id: string; code: string }[];
  const upd = db.prepare('UPDATE orders SET internal_tracking_id = ? WHERE id = ?');
  for (const o of missing) upd.run(internalTrackingIdForOrderCode(String(o.code)), o.id);
  // Shipments mirror their order's internal ID (one internal ID per order,
  // shared by every shipment of that order).
  db.exec(`UPDATE shipments SET internal_tracking_id =
             (SELECT o.internal_tracking_id FROM orders o WHERE o.id = shipments.order_id)
           WHERE internal_tracking_id IS NULL OR internal_tracking_id = ''`);
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_internal_tracking
           ON orders(internal_tracking_id)`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_shipments_internal_tracking
           ON shipments(internal_tracking_id)`);
}

export function openDatabase(dbPath: string): Db {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  migrate(db);
  return db;
}

export function migrate(db: Db): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number };
  let version = Number(row.user_version);
  while (version < SCHEMA_VERSION) {
    const next = version + 1;
    const sql = MIGRATIONS[next];
    if (!sql) throw new Error(`Missing migration to version ${next}`);
    db.exec('BEGIN');
    try {
      db.exec(sql);
      if (next === 4) migrateInternalTrackingIds(db);
      if (next === 3) {
        // Hash existing plaintext session tokens in place (M9). Tokens are
        // 64-char hex; their SHA-256 is also 64-char hex, and user_version
        // guarantees this runs exactly once, so no double-hashing.
        const rows = db.prepare('SELECT token FROM sessions').all() as { token: string }[];
        const upd = db.prepare('UPDATE sessions SET token = ? WHERE token = ?');
        for (const r of rows) {
          upd.run(createHash('sha256').update(String(r.token)).digest('hex'), r.token);
        }
      }
      db.exec(`PRAGMA user_version = ${next}`);
      db.exec('COMMIT');
    } catch (err) { db.exec('ROLLBACK'); throw err; }
    version = next;
  }
}

const txDepth = new WeakMap<object, number>();
/** Run fn in a transaction; nested calls join the outer transaction. */
export function tx<T>(db: Db, fn: () => T): T {
  const depth = txDepth.get(db) ?? 0;
  if (depth > 0) return fn();
  db.exec('BEGIN IMMEDIATE');
  txDepth.set(db, 1);
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (err) { try { db.exec('ROLLBACK'); } catch { /* already rolled back */ } throw err; }
  finally { txDepth.set(db, 0); }
}
