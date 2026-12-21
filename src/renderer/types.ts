export type Row = Record<string, any>;

export interface SystemStatus {
  licensed: boolean;
  license?: Row | null;
  deviceId: string;
  mode: 'standalone' | 'host' | 'client';
  hostUrl?: string | null;
  business?: Row | null;
  version?: string;
  needsSetup?: boolean;
  setupComplete?: boolean;
  /** Track A: demo build / seeded sample data. Renderer goes straight to app. */
  demo?: boolean;
  /** Track A: all mutating calls are rejected (DEMO_READ_ONLY in demo). */
  readOnly?: boolean;
  /** Track D: business logo as data URL, if uploaded. */
  logoDataUrl?: string | null;
}

export interface Me {
  id?: number | string;
  username?: string;
  name?: string;
  fullName?: string;
  role?: string | Row;
  roleName?: string;
  permissions?: any;
  [k: string]: any;
}

declare global {
  interface Window {
    api: {
      invoke: (method: string, params?: Record<string, any>) => Promise<any>;
      platform: string;
    };
  }
}

export const ORDER_STATUSES = [
  'pending', 'confirmed', 'processing', 'ready_to_ship', 'shipped',
  'in_transit', 'delivered', 'cancelled', 'returned',
] as const;

export const PAYMENT_METHODS = ['Cash', 'Bank Transfer', 'bKash', 'Nagad', 'Rocket', 'Other Mobile Banking', 'Other'];

export const PERMISSION_MODULES = [
  'dashboard', 'orders', 'products', 'inventory', 'customers', 'suppliers',
  'purchases', 'couriers', 'payments', 'expenses', 'income', 'accounting',
  'returns', 'reports', 'users', 'settings',
];
export const PERMISSION_ACTIONS = ['view', 'create', 'edit', 'delete', 'print', 'export', 'approve', 'manage'];
