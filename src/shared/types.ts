// Shared types for MERQO e-Commerce Suite. Money is integer paisa everywhere
// in DB/services (100 paisa = 1 taka); UI converts for display.
export type Paisa = number;

export interface LicensePayload {
  v: number;
  licenseId: string;
  businessId: string;
  businessName: string;
  ownerName: string;
  deviceFingerprint: string;
  deviceComponents?: Record<string, string> | string[];
  type: 'lifetime' | 'term';
  issuedAt: string;
  expiresAt: string | null;
}

export const ORDER_STATUSES = [
  'pending', 'confirmed', 'processing', 'ready_to_ship', 'shipped',
  'in_transit', 'delivered', 'cancelled', 'returned',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending: 'Pending', confirmed: 'Confirmed', processing: 'Processing',
  ready_to_ship: 'Ready to Ship', shipped: 'Shipped', in_transit: 'In Transit',
  delivered: 'Delivered', cancelled: 'Cancelled', returned: 'Returned',
};

export const PAYMENT_METHODS = [
  'cash', 'bank', 'card', 'bkash', 'nagad', 'rocket', 'upay', 'other_mfs',
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export type ApiResult<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string; matches?: unknown[] };

export interface Business {
  id: string; name: string; ownerName: string; phone?: string | null;
  email?: string | null; address?: string | null; logo?: string | null;
}

export interface SystemStatus {
  licensed: boolean;
  license?: LicensePayload | null;
  licenseReason?: string;
  deviceId: string;
  mode: 'standalone' | 'host' | 'client';
  hostUrl?: string | null;
  business: Business | null;
  version: string;
  needsSetup: boolean;
  demo?: boolean;
  readOnly?: boolean;
  deviceDisplayId?: string;
  developmentKeyWarning?: boolean;
}

export interface DashboardSummary {
  from: string; to: string;
  totalSalesPaisa: number; totalOrders: number;
  ordersByStatus: Record<string, number>;
  pendingOrders: number; processingOrders: number; deliveredOrders: number;
  cancelledOrders: number; returnedOrders: number;
  totalProducts: number; lowStock: number; outOfStock: number;
  totalRevenuePaisa: number; totalExpensesPaisa: number; otherIncomePaisa: number;
  grossProfitPaisa: number; netProfitPaisa: number; cogsPaisa: number;
  courierPendingPaisa: number; customerDuePaisa: number; supplierDuePaisa: number;
  recentOrders: unknown[]; recentTransactions: unknown[];
  dailySeries: { date: string; salesPaisa: number; orders: number }[];
  notifications: { type: string; message: string; count: number }[];
}

export interface ReportResult {
  name: string; columns: string[]; rows: Record<string, unknown>[];
  totals: Record<string, number>;
}


/** lan.status contract (see service.lanStatus). */
export interface LanStatus {
  mode: 'standalone' | 'host' | 'client';
  hostUrl: string | null;
  /** Same as hostUrl (renderer convenience). */
  host: string | null;
  hostPort: number | null;
  hosting: boolean;
  connected: boolean;
  /** Last measured round-trip (client mode); null when disconnected. */
  latencyMs: number | null;
  lastError: string | null;
  lastCheckedAt: string | null;
  transport: 'http-plaintext';
  /** Always true: UI must show the trusted-network warning in LAN mode. */
  trustedNetworkWarning: boolean;
  warning: string;
  demo: boolean;
  readOnly: boolean;
}

/** Business-logo metadata (settings.get logoInfo / uploadLogo result). */
export interface LogoInfo {
  kind: 'png' | 'jpeg' | 'webp';
  width: number;
  height: number;
  aspectRatio: number;
  hasAlpha: boolean;
  sizeBytes: number;
}

/** license.parseFile result. */
export interface ParsedLicenseFileResult {
  licenseKey: string;
  prefix: string;
  legacy: boolean;
  valid: boolean;
  reason: string | null;
  license: {
    businessName: string; ownerName: string;
    type: 'lifetime' | 'term'; expiresAt: string | null;
  } | null;
}

export const ORDER_CHANNELS = [
  'facebook', 'whatsapp', 'instagram', 'phone', 'website', 'shop', 'pos', 'other',
] as const;
export type OrderChannel = (typeof ORDER_CHANNELS)[number];
export const SALE_TYPES = ['ecommerce', 'pos'] as const;
export type SaleType = (typeof SALE_TYPES)[number];
export const PURCHASE_STATUSES = [
  'draft', 'ordered', 'partial', 'received', 'cancelled',
] as const;
export type PurchaseStatus = (typeof PURCHASE_STATUSES)[number];
export const RISK_FLAGS = ['none', 'watch', 'blacklisted'] as const;
export type RiskFlag = (typeof RISK_FLAGS)[number];
export const TEMPLATE_KINDS = [
  'order_confirm', 'dispatched', 'delivered', 'due_reminder', 'custom',
] as const;
export type TemplateKind = (typeof TEMPLATE_KINDS)[number];
