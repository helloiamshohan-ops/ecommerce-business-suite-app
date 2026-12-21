// Advanced reports (Track C feature expansion). Every report is served via
// reports.run / reports.exportCsv so permissions (reports.view/export) and
// the demo read-only allowlist apply unchanged. Money is integer paisa.
// Revenue/COGS follow the contract: recognised on delivery, net of returns
// where stated. Customer due excludes delivered COD still held by the
// courier (that is a courier receivable, not a customer debt — the customer
// already paid the courier at the door).
import { ApiError, intField, optString, today } from './helpers';

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Params = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface ReportContext {
  all(sql: string, ...args: unknown[]): Row[];
  one(sql: string, ...args: unknown[]): Row | undefined;
}
export interface ReportResult {
  name: string; columns: string[]; rows: Row[]; totals: Record<string, number>;
}

export const ADVANCED_REPORT_NAMES = [
  'sales-by-courier', 'customer-ledger', 'supplier-ledger', 'stock-aging',
  'reorder-suggestions', 'courier-performance', 'profit-by-order',
  'customer-due-reminders',
] as const;

/** SQL fragment: unsettled delivered COD for order alias `o` (courier-held). */
export const UNSETTLED_COD_SQL = `COALESCE((SELECT SUM(MAX(s.cod_amount_paisa - s.settled_amount_paisa, 0))
  FROM shipments s WHERE s.order_id = o.id AND s.status = 'delivered'), 0)`;
/** SQL fragment: true customer due for order alias `o`. */
export const ORDER_DUE_SQL = `MAX(o.total_paisa - o.paid_paisa - (${UNSETTLED_COD_SQL}), 0)`;

function mk(name: string, columns: string[], rows: Row[], totalCols: string[] = []): ReportResult {
  const totals: Record<string, number> = {};
  for (const c of totalCols) totals[c] = rows.reduce((s, r) => s + Number(r[c] ?? 0), 0);
  return { name, columns, rows, totals };
}
const daysBetween = (a: string, b: string): number =>
  Math.max(0, Math.floor((Date.parse(b) - Date.parse(a)) / 86400_000));

/** Returns null when `name` is not an advanced report (caller falls through
 *  to the built-in report switch). */
/** Day after an ISO date, for index-friendly delivered_at ranges:
 *  delivered_at >= from AND delivered_at < dayAfter(to) is equivalent to
 *  date(delivered_at) BETWEEN from AND to, without defeating
 *  idx_orders_delivered. */
function dayAfter(date: string): string {
  const end = new Date(`${date}T00:00:00.000Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  return end.toISOString().slice(0, 10);
}

export function runAdvancedReport(
  ctx: ReportContext, name: string, p: Params, from: string, to: string,
): ReportResult | null {
  const f = (p.filters ?? {}) as Params;
  const dTo = dayAfter(to);
  switch (name) {
    case 'sales-by-courier': {
      const rows = ctx.all(
        `SELECT COALESCE(cu.name,'—') AS courier_name, COUNT(o.id) AS orders,
                SUM(o.total_paisa) AS revenue_paisa, SUM(o.cogs_paisa) AS cogs_paisa,
                SUM(o.total_paisa - o.cogs_paisa) AS gross_profit_paisa,
                COALESCE(SUM(sh.courier_charge_paisa),0) AS courier_charge_paisa,
                COALESCE(SUM(sh.cod_amount_paisa),0) AS cod_paisa,
                COALESCE(SUM(sh.settled_amount_paisa),0) AS settled_paisa,
                COALESCE(SUM(MAX(sh.cod_amount_paisa - sh.settled_amount_paisa,0)),0) AS outstanding_paisa
         FROM orders o LEFT JOIN couriers cu ON cu.id = o.courier_id
         LEFT JOIN shipments sh ON sh.id = (SELECT id FROM shipments WHERE order_id = o.id ORDER BY created_at DESC LIMIT 1)
         WHERE o.revenue_recognized = 1 AND o.deleted_at IS NULL
           AND o.delivered_at >= ? AND o.delivered_at < ?
         GROUP BY o.courier_id ORDER BY revenue_paisa DESC`, from, dTo);
      return mk(name, ['courier_name', 'orders', 'revenue_paisa', 'cogs_paisa', 'gross_profit_paisa',
        'courier_charge_paisa', 'cod_paisa', 'settled_paisa', 'outstanding_paisa'], rows,
        ['orders', 'revenue_paisa', 'cogs_paisa', 'gross_profit_paisa', 'courier_charge_paisa', 'cod_paisa', 'outstanding_paisa']);
    }
    case 'customer-ledger': return customerLedger(ctx, name, p, f, from, to);
    case 'supplier-ledger': return supplierLedger(ctx, name, p, f, from, to);
    case 'stock-aging': {
      // Age as of the range end, but never in the future.
      const asOf = optString(p.to) && to < today() ? to : today();
      const layers = ctx.all(
        `SELECT pr.id AS product_id, pr.name AS product_name, pr.sku,
                l.qty_remaining, l.unit_cost_paisa, date(l.created_at) AS layer_date
         FROM stock_layers l JOIN products pr ON pr.id = l.product_id
         WHERE l.qty_remaining > 0 AND pr.deleted_at IS NULL
         ORDER BY pr.name, l.created_at`);
      const byProduct = new Map<string, Row>();
      for (const l of layers) {
        let row = byProduct.get(String(l.product_id));
        if (!row) {
          row = { product_name: l.product_name, sku: l.sku, qty_0_30: 0, qty_31_60: 0,
            qty_61_90: 0, qty_91_180: 0, qty_over_180: 0, total_qty: 0,
            stock_value_paisa: 0, oldest_layer_date: l.layer_date };
          byProduct.set(String(l.product_id), row);
        }
        const age = daysBetween(String(l.layer_date), asOf);
        const bucket = age <= 30 ? 'qty_0_30' : age <= 60 ? 'qty_31_60'
          : age <= 90 ? 'qty_61_90' : age <= 180 ? 'qty_91_180' : 'qty_over_180';
        row[bucket] += Number(l.qty_remaining);
        row.total_qty += Number(l.qty_remaining);
        row.stock_value_paisa += Number(l.qty_remaining) * Number(l.unit_cost_paisa);
        if (String(l.layer_date) < String(row.oldest_layer_date)) row.oldest_layer_date = l.layer_date;
      }
      const rows = [...byProduct.values()]
        .sort((a, b) => Number(b.stock_value_paisa) - Number(a.stock_value_paisa));
      return mk(name, ['product_name', 'sku', 'qty_0_30', 'qty_31_60', 'qty_61_90', 'qty_91_180',
        'qty_over_180', 'total_qty', 'stock_value_paisa', 'oldest_layer_date'], rows,
        ['total_qty', 'stock_value_paisa']);
    }
    case 'reorder-suggestions': {
      const windowDays = Math.max(1, Math.min(365,
        intField(f.days ?? p.days, 'days', 30, 1)));
      const leadDays = Math.max(1, Math.min(180,
        intField(f.leadDays ?? p.leadDays, 'leadDays', 14, 1)));
      const end = to < today() ? to : today();
      const since = new Date(Date.parse(end) - (windowDays - 1) * 86400_000)
        .toISOString().slice(0, 10);
      const rows = ctx.all(
        `SELECT pr.id AS product_id, pr.name AS product_name, pr.sku,
                pr.current_stock, pr.reserved_stock,
                (pr.current_stock - pr.reserved_stock) AS available_stock, pr.min_stock,
                COALESCE(sold.qty, 0) AS qty_sold_window, sold.last_sold_date,
                COALESCE(onord.qty, 0) AS on_order_qty,
                COALESCE(sup.name, '') AS supplier_name
         FROM products pr LEFT JOIN suppliers sup ON sup.id = pr.supplier_id
         LEFT JOIN (
           SELECT oi.product_id, SUM(oi.qty) AS qty, MAX(date(o.delivered_at)) AS last_sold_date
           FROM order_items oi JOIN orders o ON o.id = oi.order_id
           WHERE o.revenue_recognized = 1 AND o.delivered_at >= ? AND o.delivered_at < ?
           GROUP BY oi.product_id) sold ON sold.product_id = pr.id
         LEFT JOIN (
           SELECT pi.product_id, SUM(pi.qty - pi.received_qty) AS qty
           FROM purchase_items pi JOIN purchases pu ON pu.id = pi.purchase_id
           WHERE pu.status IN ('draft','ordered','partial')
           GROUP BY pi.product_id) onord ON onord.product_id = pr.id
         WHERE pr.deleted_at IS NULL AND pr.status = 'active'
         ORDER BY pr.name`, since, dayAfter(end))
        .map((r): Row => {
          const velocity = Number(r.qty_sold_window) / windowDays;
          const available = Number(r.available_stock);
          // Cover lead-time demand plus the safety (min) stock, net of what
          // is already available to sell.
          const suggested = Math.max(0,
            Math.ceil(velocity * leadDays) + Number(r.min_stock) - available
            - Number(r.on_order_qty ?? 0));
          return { ...r,
            daily_velocity: Math.round(velocity * 1000) / 1000,
            days_of_cover: velocity > 0 ? Math.floor(Math.max(available, 0) / velocity) : null,
            suggested_order_qty: suggested,
            window_days: windowDays, lead_days: leadDays };
        })
        .filter((r) => Number(r.suggested_order_qty) > 0 ||
          Number(r.available_stock) <= Number(r.min_stock))
        .sort((a, b) => Number(b.suggested_order_qty) - Number(a.suggested_order_qty));
      return mk(name, ['product_name', 'sku', 'supplier_name', 'available_stock', 'min_stock',
        'on_order_qty', 'qty_sold_window', 'window_days', 'daily_velocity', 'days_of_cover',
        'suggested_order_qty', 'last_sold_date'], rows, ['suggested_order_qty']);
    }
    case 'courier-performance': {
      const rows = ctx.all(
        `SELECT s.courier_id, COALESCE(cu.name,'—') AS courier_name, COUNT(s.id) AS parcels,
                SUM(CASE WHEN s.status='delivered' THEN 1 ELSE 0 END) AS delivered,
                SUM(CASE WHEN s.status='returned' THEN 1 ELSE 0 END) AS returned,
                SUM(CASE WHEN s.status='cancelled' THEN 1 ELSE 0 END) AS cancelled,
                SUM(CASE WHEN s.status IN ('pending','shipped','in_transit') THEN 1 ELSE 0 END) AS in_transit,
                COALESCE(SUM(s.cod_amount_paisa),0) AS cod_paisa,
                COALESCE(SUM(s.settled_amount_paisa),0) AS settled_paisa,
                COALESCE(SUM(CASE WHEN s.status='delivered'
                  THEN MAX(s.cod_amount_paisa - s.settled_amount_paisa,0) ELSE 0 END),0) AS cod_outstanding_paisa,
                COALESCE(SUM(s.courier_charge_paisa),0) AS courier_charge_paisa
         FROM shipments s LEFT JOIN couriers cu ON cu.id = s.courier_id
         WHERE date(s.created_at) BETWEEN ? AND ?
         GROUP BY s.courier_id ORDER BY parcels DESC`, from, to)
        .map((r) => {
          const settled = ctx.one(
            `SELECT COALESCE(SUM(CASE WHEN difference_paisa > 0 THEN difference_paisa ELSE 0 END),0) AS shortfall,
                    COUNT(*) AS settlements
             FROM settlements WHERE courier_id IS ? AND date BETWEEN ? AND ?`,
            r.courier_id ?? null, from, to);
          const finished = Number(r.delivered) + Number(r.returned);
          const { courier_id: _cid, ...rest } = r;
          void _cid;
          return { ...rest,
            delivery_rate_pct: finished > 0
              ? Math.round((Number(r.delivered) / finished) * 1000) / 10 : null,
            settlement_shortfall_paisa: Number(settled?.shortfall ?? 0),
            settlements: Number(settled?.settlements ?? 0) };
        });
      return mk(name, ['courier_name', 'parcels', 'delivered', 'returned', 'cancelled', 'in_transit',
        'delivery_rate_pct', 'cod_paisa', 'settled_paisa', 'cod_outstanding_paisa',
        'settlement_shortfall_paisa', 'courier_charge_paisa'], rows,
        ['parcels', 'delivered', 'returned', 'cod_paisa', 'cod_outstanding_paisa', 'settlement_shortfall_paisa']);
    }
    case 'profit-by-order': {
      const rows = ctx.all(
        `SELECT o.code AS order_code, date(o.delivered_at) AS date,
                COALESCE(c.name,'') AS customer_name, COALESCE(cu.name,'') AS courier_name,
                o.total_paisa AS revenue_paisa, o.cogs_paisa,
                o.delivery_charge_paisa,
                COALESCE(sh.courier_charge_paisa,0) AS courier_charge_paisa,
                COALESCE(ret.value_paisa,0) AS returns_value_paisa,
                COALESCE(ret.refund_paisa,0) AS refund_paisa,
                (o.total_paisa - COALESCE(ret.value_paisa,0) - o.cogs_paisa
                  - COALESCE(sh.courier_charge_paisa,0)) AS profit_paisa,
                o.paid_paisa, ${ORDER_DUE_SQL} AS due_paisa
         FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
         LEFT JOIN couriers cu ON cu.id = o.courier_id
         LEFT JOIN shipments sh ON sh.id = (SELECT id FROM shipments WHERE order_id = o.id ORDER BY created_at DESC LIMIT 1)
         LEFT JOIN (SELECT order_id, SUM(value_paisa) AS value_paisa, SUM(refund_paisa) AS refund_paisa
                    FROM returns GROUP BY order_id) ret ON ret.order_id = o.id
         WHERE o.revenue_recognized = 1 AND o.deleted_at IS NULL
           AND o.delivered_at >= ? AND o.delivered_at < ?
         ORDER BY profit_paisa DESC`, from, dTo);
      return mk(name, ['order_code', 'date', 'customer_name', 'courier_name', 'revenue_paisa',
        'returns_value_paisa', 'cogs_paisa', 'courier_charge_paisa', 'delivery_charge_paisa',
        'profit_paisa', 'paid_paisa', 'due_paisa'], rows,
        ['revenue_paisa', 'cogs_paisa', 'profit_paisa']);
    }
    case 'customer-due-reminders': {
      const asOf = today();
      const rows = ctx.all(
        `SELECT COALESCE(c.name,'Guest') AS customer_name,
                COALESCE(c.phone, o.phone) AS phone, o.customer_id,
                COUNT(o.id) AS orders_with_due, SUM(${ORDER_DUE_SQL}) AS due_paisa,
                MIN(o.date) AS oldest_order_date,
                MIN(COALESCE(date(o.delivered_at), o.date)) AS oldest_due_date,
                (SELECT MAX(p.date) FROM payments p
                  WHERE p.direction='in' AND p.party_type='customer'
                    AND ((o.customer_id IS NOT NULL AND p.party_id = o.customer_id)
                      OR p.order_id IN (SELECT id FROM orders WHERE customer_id IS o.customer_id))
                ) AS last_payment_date
         FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
         WHERE o.deleted_at IS NULL AND o.status NOT IN ('cancelled','returned')
         GROUP BY COALESCE(o.customer_id, o.phone)
         HAVING due_paisa > 0 ORDER BY oldest_due_date ASC, due_paisa DESC`)
        .map((r): Row => ({ ...r, days_overdue: daysBetween(String(r.oldest_due_date), asOf) }))
        .sort((a, b) => Number(b.days_overdue) - Number(a.days_overdue) ||
          Number(b.due_paisa) - Number(a.due_paisa));
      return mk(name, ['customer_name', 'phone', 'due_paisa', 'orders_with_due',
        'oldest_order_date', 'days_overdue', 'last_payment_date'], rows, ['due_paisa']);
    }
    default:
      return null;
  }
}

interface LedgerEntry {
  partyId: string; partyName: string; phone: string | null; date: string;
  type: string; reference: string; debit: number; credit: number; seq: number;
}

function ledgerReport(
  name: string, entries: LedgerEntry[], from: string, to: string,
  partyColumn: string,
): ReportResult {
  const byParty = new Map<string, LedgerEntry[]>();
  for (const e of entries) {
    const list = byParty.get(e.partyId) ?? [];
    list.push(e); byParty.set(e.partyId, list);
  }
  const rows: Row[] = [];
  for (const list of [...byParty.values()]
    .sort((a, b) => a[0].partyName.localeCompare(b[0].partyName))) {
    list.sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
    let balance = 0;
    for (const e of list) {
      balance += e.debit - e.credit;
      if (e.date < from || e.date > to) continue; // opening balance carried in
      rows.push({ [partyColumn]: e.partyName, phone: e.phone, date: e.date,
        type: e.type, reference: e.reference,
        debit_paisa: e.debit, credit_paisa: e.credit, balance_paisa: balance });
    }
  }
  return mk(name, [partyColumn, 'phone', 'date', 'type', 'reference',
    'debit_paisa', 'credit_paisa', 'balance_paisa'], rows, ['debit_paisa', 'credit_paisa']);
}

/**
 * Customer ledger: balance = amount the customer still owes.
 * Orders debit; customer payments and courier COD settlements credit (the
 * settlement is when courier-collected COD reaches the business — matching
 * orders.paid_paisa); return value credits and refunds debit, so a paid
 * order returned+refunded nets to zero. Exchange-credit payments are
 * excluded: the return-value credit already represents that value, and the
 * replacement order debits normally.
 */
function customerLedger(
  ctx: ReportContext, name: string, p: Params, f: Params, from: string, to: string,
): ReportResult {
  const customerId = optString(f.customerId ?? p.customerId);
  if (customerId && !ctx.one('SELECT id FROM customers WHERE id = ?', customerId)) {
    throw new ApiError('Customer not found');
  }
  const where = customerId ? 'AND o.customer_id = ?' : '';
  const args = customerId ? [customerId] : [];
  const entries: LedgerEntry[] = [];
  let seq = 0;
  for (const o of ctx.all(
    `SELECT o.id, o.code, o.date, o.total_paisa, o.customer_id,
            COALESCE(c.name,'Guest') AS customer_name, COALESCE(c.phone, o.phone) AS phone
     FROM orders o LEFT JOIN customers c ON c.id = o.customer_id
     WHERE o.deleted_at IS NULL AND o.status != 'cancelled' ${where}
     ORDER BY o.date, o.created_at`, ...args)) {
    entries.push({ partyId: String(o.customer_id ?? `guest:${o.phone ?? o.id}`),
      partyName: String(o.customer_name), phone: o.phone, date: String(o.date),
      type: 'order', reference: String(o.code), debit: Number(o.total_paisa),
      credit: 0, seq: seq++ });
  }
  const orderParty = new Map(ctx.all(
    `SELECT o.id, o.code, o.customer_id, COALESCE(c.name,'Guest') AS customer_name,
            COALESCE(c.phone, o.phone) AS phone
     FROM orders o LEFT JOIN customers c ON c.id = o.customer_id WHERE o.deleted_at IS NULL`)
    .map((o) => [String(o.id), o]));
  for (const pay of ctx.all(
    `SELECT * FROM payments WHERE order_id IS NOT NULL AND method != 'exchange_credit'
     ORDER BY date, created_at`)) {
    const o = orderParty.get(String(pay.order_id));
    if (!o || (customerId && String(o.customer_id) !== customerId)) continue;
    const isSettlement = pay.party_type === 'courier';
    entries.push({ partyId: String(o.customer_id ?? `guest:${o.phone ?? o.id}`),
      partyName: String(o.customer_name), phone: o.phone, date: String(pay.date),
      type: isSettlement ? 'cod_settlement'
        : pay.direction === 'in' ? 'payment' : 'refund',
      reference: String(o.code),
      debit: pay.direction === 'out' ? Number(pay.amount_paisa) : 0,
      credit: pay.direction === 'in' ? Number(pay.amount_paisa) : 0, seq: seq++ });
  }
  // Customer payments not tied to a specific order (due collection).
  for (const pay of ctx.all(
    `SELECT pay.*, c.name AS customer_name, c.phone FROM payments pay
     JOIN customers c ON c.id = pay.party_id
     WHERE pay.order_id IS NULL AND pay.party_type = 'customer'
       AND pay.method != 'exchange_credit'
       ${customerId ? 'AND pay.party_id = ?' : ''}
     ORDER BY pay.date, pay.created_at`, ...(customerId ? [customerId] : []))) {
    entries.push({ partyId: String(pay.party_id),
      partyName: String(pay.customer_name), phone: pay.phone,
      date: String(pay.date), type: pay.direction === 'in' ? 'payment' : 'refund',
      reference: String(pay.note ?? ''),
      debit: pay.direction === 'out' ? Number(pay.amount_paisa) : 0,
      credit: pay.direction === 'in' ? Number(pay.amount_paisa) : 0, seq: seq++ });
  }
  for (const r of ctx.all(
    `SELECT r.date, r.type, r.value_paisa, o.code, o.customer_id,
            COALESCE(c.name,'Guest') AS customer_name, COALESCE(c.phone, o.phone) AS phone
     FROM returns r JOIN orders o ON o.id = r.order_id
     LEFT JOIN customers c ON c.id = o.customer_id
     ORDER BY r.date, r.created_at`)) {
    if (customerId && String(r.customer_id) !== customerId) continue;
    if (Number(r.value_paisa) <= 0) continue;
    entries.push({ partyId: String(r.customer_id ?? `guest:${r.phone ?? r.code}`),
      partyName: String(r.customer_name), phone: r.phone, date: String(r.date),
      type: `${r.type}_value`, reference: String(r.code), debit: 0,
      credit: Number(r.value_paisa), seq: seq++ });
  }
  return ledgerReport(name, entries, from, to, 'customer_name');
}

/** Supplier ledger: balance = amount still owed to the supplier. Purchases
 *  debit (increase due), supplier payments credit, supplier refunds debit. */
function supplierLedger(
  ctx: ReportContext, name: string, p: Params, f: Params, from: string, to: string,
): ReportResult {
  const supplierId = optString(f.supplierId ?? p.supplierId);
  if (supplierId && !ctx.one('SELECT id FROM suppliers WHERE id = ?', supplierId)) {
    throw new ApiError('Supplier not found');
  }
  const entries: LedgerEntry[] = [];
  let seq = 0;
  for (const pu of ctx.all(
    `SELECT pu.id, pu.date, pu.received_total_paisa AS total_paisa, pu.supplier_id, pu.reference,
            COALESCE(s.name,'—') AS supplier_name, s.phone
     FROM purchases pu LEFT JOIN suppliers s ON s.id = pu.supplier_id
     WHERE pu.received_total_paisa > 0 ${supplierId ? 'AND pu.supplier_id = ?' : ''} ORDER BY pu.date, pu.created_at`,
    ...(supplierId ? [supplierId] : []))) {
    entries.push({ partyId: String(pu.supplier_id ?? 'none'),
      partyName: String(pu.supplier_name), phone: pu.phone, date: String(pu.date),
      type: 'purchase', reference: String(pu.reference ?? String(pu.id).slice(0, 8)),
      debit: Number(pu.total_paisa), credit: 0, seq: seq++ });
  }
  for (const pay of ctx.all(
    `SELECT pay.*, s.name AS supplier_name, s.phone FROM payments pay
     LEFT JOIN suppliers s ON s.id = pay.party_id
     WHERE pay.party_type = 'supplier' ${supplierId ? 'AND pay.party_id = ?' : ''}
     ORDER BY pay.date, pay.created_at`, ...(supplierId ? [supplierId] : []))) {
    entries.push({ partyId: String(pay.party_id ?? 'none'),
      partyName: String(pay.supplier_name ?? '—'), phone: pay.phone,
      date: String(pay.date),
      type: pay.direction === 'out' ? 'payment' : 'supplier_refund',
      reference: String(pay.purchase_id ?? pay.id).slice(0, 8),
      debit: pay.direction === 'in' ? Number(pay.amount_paisa) : 0,
      credit: pay.direction === 'out' ? Number(pay.amount_paisa) : 0, seq: seq++ });
  }
  return ledgerReport(name, entries, from, to, 'supplier_name');
}
