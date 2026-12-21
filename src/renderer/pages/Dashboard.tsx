import { useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowRight, ArrowUpRight, Banknote, BarChart3, Bell, Boxes, CheckCircle2,
  CircleDollarSign, ClipboardList, Package, PackageCheck, PackageX, Receipt, RotateCcw,
  ShoppingBag, TrendingDown, TrendingUp, Truck, UserRound, Wallet,
} from 'lucide-react';
import { call } from '../api';
import { Empty, ErrorBox, StatusBadge, useLoad } from '../components/ui';
import { useApp } from '../context';
import { daysAgoISO, fmtDate, fmtMoney, fmtNum, nameOf, titleCase, todayISO, v } from '../utils';
import type { Row } from '../types';

const PRESETS = [
  { key: 'today', label: 'Today', from: () => todayISO() },
  { key: '7d', label: '7 days', from: () => daysAgoISO(6) },
  { key: '30d', label: '30 days', from: () => daysAgoISO(29) },
  { key: 'year', label: 'This year', from: () => `${new Date().getFullYear()}-01-01` },
  { key: 'custom', label: 'Custom', from: () => daysAgoISO(29) },
];

const pct = (part: number, whole: number) =>
  whole > 0 ? `${((part / whole) * 100).toFixed(part / whole >= 0.1 ? 0 : 1)}%` : null;

/** Sales area chart with gradient fill, gridlines, axis labels and hover tooltip. */
function Chart({ series }: { series: Row[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const pts = series.map((r) => ({
    label: String(v(r, 'date', 'day', 'label') ?? ''),
    value: Number(v(r, 'revenuePaisa', 'salesPaisa', 'revenue', 'sales', 'amountPaisa', 'totalPaisa', 'value') ?? 0),
    orders: Number(v(r, 'orders') ?? 0),
  }));
  if (!pts.length || pts.every((p) => p.value === 0))
    return <div className="empty-state"><Empty msg="No delivered sales in this period yet — revenue appears here once orders are delivered." /></div>;

  const max = Math.max(...pts.map((p) => p.value), 1);
  const W = 760, H = 240, padL = 8, padR = 8, top = 18, base = H - 30;
  const step = pts.length > 1 ? (W - padL - padR) / (pts.length - 1) : 0;
  const x = (i: number) => (pts.length > 1 ? padL + i * step : W / 2);
  const y = (val: number) => base - (val / max) * (base - top);
  const coords = pts.map((p, i) => [x(i), y(p.value)] as const);
  const line = coords.map((c) => c.join(',')).join(' ');
  const mid = Math.floor((pts.length - 1) / 2);
  const hp = hover !== null ? pts[hover] : null;

  return (
    <div style={{ position: 'relative' }}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', display: 'block' }}
        role="img" aria-label="Daily delivered sales chart"
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const px = ((e.clientX - r.left) / r.width) * W;
          const i = pts.length > 1 ? Math.round((px - padL) / step) : 0;
          setHover(Math.max(0, Math.min(pts.length - 1, i)));
        }}>
        <defs>
          <linearGradient id="zorvian-sales-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.32" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={padL} x2={W - padR} y1={y(max * f)} y2={y(max * f)}
              stroke="var(--border)" strokeWidth="1" strokeDasharray={f === 0 ? '' : '3 5'} />
            <text x={padL} y={y(max * f) - 5} fontSize="11" fill="var(--muted)">{fmtMoney(max * f)}</text>
          </g>
        ))}
        <polygon points={`${x(0)},${base} ${line} ${x(pts.length - 1)},${base}`} fill="url(#zorvian-sales-fill)" />
        <polyline points={line} fill="none" stroke="var(--accent)" strokeWidth="2.5"
          strokeLinejoin="round" strokeLinecap="round" />
        {coords.map(([cx, cy], i) => (
          <circle key={i} cx={cx} cy={cy} r={hover === i ? 5 : 2.6}
            fill={hover === i ? 'var(--gold-500, #c9a227)' : 'var(--accent)'}
            stroke="var(--surface)" strokeWidth={hover === i ? 2 : 0}>
            <title>{`${fmtDate(pts[i].label)} — ${fmtMoney(pts[i].value)}`}</title>
          </circle>
        ))}
        {hover !== null && (
          <line x1={x(hover)} x2={x(hover)} y1={top} y2={base}
            stroke="var(--gold-500, #c9a227)" strokeWidth="1" strokeDasharray="3 4" />
        )}
        <text x={padL} y={H - 8} fontSize="11" fill="var(--muted)">{fmtDate(pts[0].label)}</text>
        {pts.length > 2 && (
          <text x={x(mid)} y={H - 8} fontSize="11" fill="var(--muted)" textAnchor="middle">{fmtDate(pts[mid].label)}</text>
        )}
        {pts.length > 1 && (
          <text x={W - padR} y={H - 8} fontSize="11" fill="var(--muted)" textAnchor="end">{fmtDate(pts[pts.length - 1].label)}</text>
        )}
      </svg>
      {hp && hover !== null && (
        <div className="card" style={{
          position: 'absolute', pointerEvents: 'none', padding: '8px 12px', zIndex: 2,
          left: `${Math.min(88, Math.max(2, (x(hover) / W) * 100))}%`, top: 0,
          transform: 'translateX(-50%)', whiteSpace: 'nowrap',
        }}>
          <div className="small muted">{fmtDate(hp.label)}</div>
          <div className="money" style={{ fontWeight: 700 }}>{fmtMoney(hp.value)}</div>
          {hp.orders > 0 && <div className="small muted">{fmtNum(hp.orders)} delivered order{hp.orders === 1 ? '' : 's'}</div>}
        </div>
      )}
    </div>
  );
}

function SkeletonDashboard() {
  return (
    <div aria-label="Loading dashboard" aria-busy="true">
      <div className="kpis">
        {Array.from({ length: 10 }).map((_, i) => (
          <div className="kpi" key={i}><div className="skeleton" style={{ height: 72 }} /></div>
        ))}
      </div>
      <div className="grid cols2" style={{ marginTop: 16, alignItems: 'start' }}>
        <div className="card chart-card"><div className="skeleton" style={{ height: 240 }} /></div>
        <div className="card"><div className="skeleton" style={{ height: 240 }} /></div>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { status, nav, can } = useApp();
  const [preset, setPreset] = useState('30d');
  const [from, setFrom] = useState(daysAgoISO(29));
  const [to, setTo] = useState(todayISO());
  const { data, error, loading, reload } = useLoad<Row>(
    () => call('dashboard.summary', { from, to }), [from, to]);

  const kpis = useMemo(() => {
    if (!data) return [];
    const byStatus: Row = v(data, 'ordersByStatus', 'orderCounts', 'statusCounts') ?? {};
    const cnt = (...ks: string[]) => ks.reduce((s, k) => s + (Number(v(data, k) ?? byStatus[k]) || 0), 0);
    const num = (...ks: string[]) => Number(v(data, ...ks) ?? 0) || 0;
    const revenue = num('revenuePaisa', 'totalRevenuePaisa', 'revenue', 'salesPaisa', 'totalSalesPaisa');
    const totalOrders = cnt('totalOrders', 'orders');
    const delivered = cnt('deliveredOrders', 'delivered');
    const cancelled = cnt('cancelledOrders', 'cancelled');
    const returned = cnt('returnedOrders', 'returned');
    const expenses = num('expensesPaisa', 'totalExpensesPaisa', 'expenses');
    const gross = num('grossProfitPaisa', 'grossProfit');
    const net = num('netProfitPaisa', 'netProfit');
    const low = num('lowStock'), out = num('outOfStock');
    const share = (n: number) => pct(n, totalOrders);
    const margin = (n: number) => pct(Math.abs(n), revenue);
    return [
      { icon: CircleDollarSign, label: 'Total Revenue', val: fmtMoney(revenue), money: true,
        sub: delivered ? `from ${fmtNum(delivered)} delivered order${delivered === 1 ? '' : 's'}` : 'no delivered orders in period' },
      { icon: ShoppingBag, label: 'Total Orders', val: fmtNum(totalOrders),
        sub: share(delivered) ? `${share(delivered)} delivered` : 'in selected period' },
      { icon: ClipboardList, label: 'Pending Orders', val: fmtNum(cnt('pendingOrders', 'pending')),
        sub: 'awaiting confirmation' },
      { icon: PackageCheck, label: 'Delivered Orders', val: fmtNum(delivered),
        sub: share(delivered) ? `${share(delivered)} of all orders` : 'in selected period' },
      { icon: PackageX, label: 'Cancelled Orders', val: fmtNum(cancelled),
        sub: share(cancelled) ? `${share(cancelled)} of all orders` : 'in selected period' },
      { icon: RotateCcw, label: 'Returned Orders', val: fmtNum(returned),
        sub: share(returned) ? `${share(returned)} of all orders` : 'in selected period' },
      { icon: Boxes, label: 'Total Products', val: fmtNum(v(data, 'totalProducts', 'products')),
        sub: low + out > 0 ? `${fmtNum(low + out)} need restocking` : 'stock levels healthy' },
      { icon: AlertTriangle, label: 'Low / Out of Stock', val: `${fmtNum(low)} / ${fmtNum(out)}`,
        sub: out > 0 ? 'out-of-stock items need action' : low > 0 ? 'at or below minimum stock' : 'nothing running low' },
      { icon: Receipt, label: 'Total Expenses', val: fmtMoney(expenses), money: true,
        sub: pct(expenses, revenue) ? `${pct(expenses, revenue)} of revenue` : 'in selected period' },
      { icon: TrendingUp, label: 'Gross Profit', val: fmtMoney(gross), money: true,
        sub: margin(gross) ? `${margin(gross)} gross margin` : 'revenue minus cost of goods',
        delta: revenue > 0 ? (gross >= 0 ? 'up' : 'down') : undefined },
      { icon: Banknote, label: 'Net Profit', val: fmtMoney(net), money: true,
        sub: margin(net) ? `${margin(net)} net margin` : 'after all expenses',
        delta: revenue > 0 ? (net >= 0 ? 'up' : 'down') : undefined },
      { icon: Truck, label: 'Courier Pending (COD)', val: fmtMoney(v(data, 'courierPendingPaisa', 'courierPending')), money: true,
        sub: 'delivered, awaiting settlement' },
      { icon: UserRound, label: 'Customer Due', val: fmtMoney(v(data, 'customerDuePaisa', 'customerDue')), money: true,
        sub: 'unpaid balance on open orders' },
      { icon: Wallet, label: 'Supplier Due', val: fmtMoney(v(data, 'supplierDuePaisa', 'supplierDue')), money: true,
        sub: 'unpaid balance on purchases' },
      { icon: TrendingDown, label: 'Processing Orders', val: fmtNum(cnt('processingOrders', 'processing')),
        sub: 'confirmed through ready to ship' },
    ] as { icon: typeof Boxes; label: string; val: string; sub: string; money?: boolean; delta?: string }[];
  }, [data]);

  const series: Row[] = Array.isArray(data?.dailySeries) ? data.dailySeries : [];
  const seriesTotal = series.reduce((s, r) => s + (Number(v(r, 'salesPaisa', 'revenuePaisa', 'revenue', 'sales') ?? 0) || 0), 0);
  const seriesPeak = series.reduce((m, r) => Math.max(m, Number(v(r, 'salesPaisa', 'revenuePaisa', 'revenue', 'sales') ?? 0) || 0), 0);
  const bizName = nameOf(status.business, 'Your Business');
  const todayLabel = new Date().toLocaleDateString('en-GB',
    { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const quickActions = [
    { key: 'orders', module: 'orders', label: 'Orders', icon: ClipboardList },
    { key: 'products', module: 'products', label: 'Products', icon: Package },
    { key: 'inventory', module: 'inventory', label: 'Inventory', icon: Boxes },
    { key: 'couriers', module: 'couriers', label: 'Couriers', icon: Truck },
    { key: 'reports', module: 'reports', label: 'Reports', icon: BarChart3 },
  ].filter((a) => can(a.module));

  return (
    <div>
      <div className="page-head">
        <div className="grow">
          <div className="page-eyebrow">Executive overview · {todayLabel}</div>
          <h1>{bizName}</h1>
          <p>Every figure is calculated live from your records — {fmtDate(from)} to {fmtDate(to)}.</p>
        </div>
        <div className="filter-bar">
          <div className="tabs" role="tablist" aria-label="Date range">
            {PRESETS.map((p) => (
              <button key={p.key} role="tab" aria-selected={preset === p.key}
                className={preset === p.key ? 'active' : ''}
                onClick={() => { setPreset(p.key); if (p.key !== 'custom') { setFrom(p.from()); setTo(todayISO()); } }}>
                {p.label}</button>
            ))}
          </div>
          {preset === 'custom' && (
            <div className="row">
              <input type="date" value={from} aria-label="From date"
                onChange={(e) => setFrom(e.target.value)} style={{ width: 'auto' }} />
              <span className="muted">to</span>
              <input type="date" value={to} aria-label="To date"
                onChange={(e) => setTo(e.target.value)} style={{ width: 'auto' }} />
            </div>
          )}
        </div>
      </div>

      {loading && !data && <SkeletonDashboard />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {data && (
        <div style={loading ? { opacity: 0.55, pointerEvents: 'none' } : undefined} aria-busy={loading}>
          <div className="kpis">{kpis.map((k) => (
            <div className="kpi" key={k.label}>
              <div className="ic"><k.icon size={19} /></div>
              <div className={`val${k.money ? ' money' : ' num'}`}>{k.val}</div>
              <div className="lbl">{k.label}</div>
              <div className={k.delta ? `stat-delta ${k.delta}` : 'small muted'}>{k.sub}</div>
            </div>))}
          </div>

          {quickActions.length > 0 && (
            <div className="row" style={{ marginTop: 16, flexWrap: 'wrap', gap: 8 }}>
              <span className="section-title" style={{ marginRight: 4 }}>Quick actions</span>
              {quickActions.map((a) => (
                <button key={a.key} className="btn outline" onClick={() => nav(a.key)}>
                  <a.icon size={15} /> {a.label} <ArrowUpRight size={14} />
                </button>
              ))}
            </div>
          )}

          <div className="grid cols2" style={{ marginTop: 16, alignItems: 'start' }}>
            <div className="card chart-card">
              <div className="card-head">
                <div className="grow">
                  <h3>Sales Performance</h3>
                  <div className="small muted">Delivered revenue by day</div>
                </div>
                {series.length > 0 && (
                  <div className="row" style={{ gap: 16 }}>
                    <div><div className="small muted">Period total</div>
                      <div className="money" style={{ fontWeight: 700 }}>{fmtMoney(seriesTotal)}</div></div>
                    <div><div className="small muted">Best day</div>
                      <div className="money" style={{ fontWeight: 700 }}>{fmtMoney(seriesPeak)}</div></div>
                    <div><div className="small muted">Daily average</div>
                      <div className="money" style={{ fontWeight: 700 }}>{fmtMoney(Math.round(seriesTotal / series.length))}</div></div>
                  </div>
                )}
              </div>
              <Chart series={series} />
            </div>

            <div className="card">
              <div className="card-head">
                <h3 className="row grow"><Bell size={17} /> Notifications</h3>
                {(data.notifications?.length ?? 0) > 0 &&
                  <span className="badge warn"><span className="pill-dot" /> {data.notifications.length} active</span>}
              </div>
              {(data.notifications?.length ?? 0) === 0
                ? <div className="empty-state">
                    <CheckCircle2 size={30} color="var(--accent)" />
                    <div>All clear — no alerts right now.</div>
                  </div>
                : data.notifications.map((n: any, i: number) => (
                  <div key={i} className="list-row">
                    <span className="avatar"><AlertTriangle size={15} /></span>
                    <span className="grow">{typeof n === 'string' ? n : (n.message ?? n.title ?? JSON.stringify(n))}
                      {n?.type && <span className="small muted" style={{ display: 'block' }}>{titleCase(n.type)}</span>}
                    </span>
                    {n?.count !== undefined && <span className="badge warn num">{fmtNum(n.count)}</span>}
                  </div>))}
              <button className="btn outline sm" style={{ marginTop: 12 }} onClick={() => nav('notifications')}>
                View all notifications <ArrowRight size={14} />
              </button>
            </div>
          </div>

          <div className="grid cols2" style={{ marginTop: 16, alignItems: 'start' }}>
            <div className="card">
              <div className="card-head">
                <h3 className="grow">Recent Orders</h3>
                {can('orders') && (
                  <button className="btn ghost sm" onClick={() => nav('orders')}>
                    View all <ArrowRight size={14} /></button>)}
              </div>
              {(data.recentOrders?.length ?? 0) === 0
                ? <div className="empty-state"><Empty msg="No orders yet — new orders will appear here." /></div>
                : data.recentOrders.map((o: Row) => {
                  const customer = String(v(o, 'customerName', 'customer_name') ?? '—');
                  return (
                    <div className="list-row" key={o.id}>
                      <span className="avatar">{customer.trim().charAt(0).toUpperCase() || '#'}</span>
                      <span className="grow">
                        <span style={{ fontWeight: 600 }}>#{v(o, 'orderNo', 'order_no', 'id')}</span>
                        <span className="muted"> · {customer}</span>
                        <span className="small muted" style={{ display: 'block' }}>
                          {fmtDate(v(o, 'createdAt', 'created_at', 'date'))}</span>
                      </span>
                      <StatusBadge status={o.status} />
                      <span className="money nowrap" style={{ fontWeight: 700, minWidth: 84, textAlign: 'right' }}>
                        {fmtMoney(v(o, 'totalPaisa', 'total_paisa', 'total'))}</span>
                    </div>
                  );
                })}
            </div>

            <div className="card">
              <div className="card-head">
                <h3 className="grow">Recent Transactions</h3>
                {can('accounting') && (
                  <button className="btn ghost sm" onClick={() => nav('accounting')}>
                    View all <ArrowRight size={14} /></button>)}
              </div>
              {(data.recentTransactions?.length ?? 0) === 0
                ? <div className="empty-state"><Empty msg="No transactions yet — ledger activity will appear here." /></div>
                : data.recentTransactions.map((t: Row, i: number) => {
                  const amount = Number(v(t, 'amountPaisa', 'amount_paisa', 'amount') ?? 0) || 0;
                  const desc = String(v(t, 'description', 'note', 'type') ?? 'Transaction');
                  return (
                    <div className="list-row" key={t.id ?? i}>
                      <span className="avatar"><Receipt size={15} /></span>
                      <span className="grow">
                        <span style={{ fontWeight: 600 }}>{desc}</span>
                        <span className="small muted" style={{ display: 'block' }}>
                          {fmtDate(v(t, 'createdAt', 'created_at', 'date'))}
                          {v(t, 'type') && v(t, 'description') ? ` · ${titleCase(v(t, 'type'))}` : ''}</span>
                      </span>
                      <span className="money nowrap" style={{
                        fontWeight: 700, minWidth: 84, textAlign: 'right',
                        color: amount < 0 ? 'var(--danger)' : undefined,
                      }}>{fmtMoney(amount)}</span>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
