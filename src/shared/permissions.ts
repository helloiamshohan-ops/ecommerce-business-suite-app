export const MODULES = [
  'dashboard', 'orders', 'products', 'inventory', 'customers', 'suppliers',
  'purchases', 'couriers', 'payments', 'expenses', 'income', 'accounting',
  'returns', 'reports', 'users', 'settings',
] as const;
export type Module = (typeof MODULES)[number];

export const ACTIONS = ['view', 'create', 'edit', 'delete', 'print', 'export', 'approve', 'manage'] as const;
export type Action = (typeof ACTIONS)[number];

/** Canonical stored form: { module: [actions...] }. */
export type PermissionMap = Partial<Record<Module, Action[]>>;

export function allPermissions(): PermissionMap {
  const out: PermissionMap = {};
  for (const m of MODULES) out[m] = [...ACTIONS];
  return out;
}
function perms(spec: Partial<Record<Module, Action[]>>): PermissionMap { return spec; }
const V: Action[] = ['view'];
const VC: Action[] = ['view', 'create'];
const VCE: Action[] = ['view', 'create', 'edit'];
const VCED: Action[] = ['view', 'create', 'edit', 'delete'];
const FULL: Action[] = [...ACTIONS];

export const SEED_ROLES: { name: string; permissions: PermissionMap }[] = [
  { name: 'Owner', permissions: allPermissions() },
  { name: 'Administrator', permissions: perms({
    dashboard: V, orders: FULL, products: FULL, inventory: FULL, customers: FULL,
    suppliers: FULL, purchases: FULL, couriers: FULL, payments: FULL, expenses: FULL,
    income: FULL, accounting: FULL, returns: FULL, reports: ['view', 'export'],
    users: FULL, settings: FULL }) },
  { name: 'Manager', permissions: perms({
    dashboard: V, orders: [...VCED, 'print', 'export', 'approve'], products: VCED,
    inventory: [...VCE, 'approve'], customers: [...VCED, 'approve'], suppliers: VCE, purchases: [...VCE, 'approve'],
    couriers: VCE, payments: VC, expenses: VC, income: V, accounting: [...V, 'approve'],
    returns: [...VCE, 'approve'], reports: ['view', 'export'] }) },
  { name: 'Order Manager', permissions: perms({
    dashboard: V, orders: [...VCED, 'print', 'export'], products: V, inventory: V,
    customers: VCE, couriers: VCE, payments: VC, returns: VCE }) },
  { name: 'Inventory Manager', permissions: perms({
    dashboard: V, products: VCED, inventory: [...VCE, 'approve'], suppliers: V,
    purchases: VCE, orders: V, reports: ['view', 'export'] }) },
  { name: 'Accountant', permissions: perms({
    dashboard: V, orders: V, payments: [...VCE, 'approve'], expenses: VCED, income: VCED,
    accounting: FULL, suppliers: V, purchases: V, couriers: VCE, customers: V,
    reports: ['view', 'export'] }) },
  { name: 'Sales Executive', permissions: perms({
    dashboard: V, orders: [...VCE, 'print'], products: V, customers: VCE, payments: VC }) },
  { name: 'Customer Support', permissions: perms({
    dashboard: V, orders: [...V, 'edit'], products: V, customers: VCE, returns: VC }) },
  { name: 'Warehouse Staff', permissions: perms({
    dashboard: V, orders: [...V, 'edit', 'print'], products: V, inventory: VCE, couriers: V }) },
];

/** Accepts stored forms {module:[actions]} or {module:{action:true}} or ["module:action"]. */
export function hasPermission(raw: unknown, module: string, action: string): boolean {
  if (!raw) return false;
  if (Array.isArray(raw)) return raw.includes(`${module}:${action}`) || raw.includes(`${module}:manage`);
  if (typeof raw === 'object') {
    const entry = (raw as Record<string, unknown>)[module];
    if (Array.isArray(entry)) return entry.includes(action) || entry.includes('manage');
    if (entry && typeof entry === 'object') {
      const e = entry as Record<string, unknown>;
      return e[action] === true || e['manage'] === true;
    }
    if (entry === true) return true;
  }
  return false;
}
