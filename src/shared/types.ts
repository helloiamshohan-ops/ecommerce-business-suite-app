// Shared types for Zorvian Commerce Suite. Money is integer paisa everywhere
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
  'cash', 'bank_transfer', 'bkash', 'nagad', 'rocket', 'mobile_banking', 'card', 'other',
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
