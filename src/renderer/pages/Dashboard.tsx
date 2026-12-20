import { useMemo, useState } from 'react';
import {
  AlertTriangle, Banknote, Bell, Boxes, CircleDollarSign, ClipboardList, PackageCheck,
  PackageX, Receipt, RotateCcw, ShoppingBag, TrendingDown, TrendingUp, Truck, UserRound, Wallet,
} from 'lucide-react';
import { call } from '../api';
import { Empty, ErrorBox, PageHead, Spinner, StatusBadge, useLoad } from '../components/ui';
import { useApp } from '../context';
import { daysAgoISO, fmtDate, fmtMoney, fmtNum, nameOf, todayISO, v } from '../utils';
import type { Row } from '../types';

const PRESETS = [
  { key: 'today', label: 'Today', from: () => todayISO() },
  { key: '7d', label: '7 days', from: () => daysAgoISO(6) },
  { key: '30d', label: '30 days', from: () => daysAgoISO(29) },
  { key: 'year', label: 'This year', from: () => `${new Date().getFullYear()}-01-01` },
  { key: 'custom', label: 'Custom', from: () => daysAgoISO(29) },
];

function Chart({ series }: { series: Row[] }) {
  const pts = series.map((r) => ({
    label: String(v(r, 'date', 'day', 'label') ?? ''),
    value: Number(v(r, 'revenuePaisa', 'salesPaisa', 'revenue', 'sales', 'amountPaisa', 'totalPaisa', 'value') ?? 0),
  }));
  if (!pts.length) return <Empty msg="No sales in this period yet." />;
  const max = Math.max(...pts.map((p) => p.value), 1);
  const W = 720, H = 200, pad = 8;
  const step = pts.length > 1 ? (W - pad * 2) / (pts.length - 1) : 0;
  const coords = pts.map((p, i) => [pad + i * step, H - 26 - (p.value / max) * (H - 52)] as const);
  const line = coords.map((c) => c.join(',')).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto' }} role="img" aria-label="Sales chart">
      <polygon points={`${pad},${H - 26} ${line} ${W - pad},${H - 26}`} fill="var(--accent-soft)" />
      <polyline points={line} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinejoin="round" />
      {coords.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="3" fill="var(--accent2)" />)}
      <text x={pad} y={H - 6} fontSize="11" fill="var(--muted)">{pts[0].label}</text>
      <text x={W - pad} y={H - 6} fontSize="11" fill="var(--muted)" textAnchor="end">{pts[pts.length - 1].label}</text>
      <text x={pad} y={14} fontSize="11" fill="var(--muted)">Peak {fmtMoney(max)}</text>
    </svg>
  );
}

export default function Dashboard() {
  const { status, nav } = useApp();
  const [preset, setPreset] = useState('30d');
  const [from, setFrom] = useState(daysAgoISO(29));
  const [to, setTo] = useState(todayISO());
  const { data, error, loading, reload } = useLoad<Row>(
    () => call('dashboard.summary', { from, to }), [from, to]);

  const kpis = useMemo(() => {
    if (!data) return [];
    const byStatus: Row = v(data, 'ordersByStatus', 'orderCounts', 'statusCounts') ?? {};
    const cnt = (...ks: string[]) => ks.reduce((s, k) => s + (Number(v(data, k) ?? byStatus[k]) || 0), 0);
    return [
      { icon: CircleDollarSign, label: 'Total Revenue', val: fmtMoney(v(data, 'revenuePaisa', 'totalRevenuePaisa', 'revenue', 'salesPaisa', 'totalSalesPaisa')) },
      { icon: ShoppingBag, label: 'Total Orders', val: fmtNum(cnt('totalOrders', 'orders')) },
      { icon: ClipboardList, label: 'Pending Orders', val: fmtNum(cnt('pendingOrders', 'pending')) },
      { icon: PackageCheck, label: 'Delivered Orders', val: fmtNum(cnt('deliveredOrders', 'delivered')) },
      { icon: PackageX, label: 'Cancelled Orders', val: fmtNum(cnt('cancelledOrders', 'cancelled')) },
      { icon: RotateCcw, label: 'Returned Orders', val: fmtNum(cnt('returnedOrders', 'returned')) },
      { icon: Boxes, label: 'Total Products', val: fmtNum(v(data, 'totalProducts', 'products')) },
      { icon: AlertTriangle, label: 'Low / Out of Stock', val: `${fmtNum(v(data, 'lowStock'))} / ${fmtNum(v(data, 'outOfStock'))}` },
      { icon: Receipt, label: 'Total Expenses', val: fmtMoney(v(data, 'expensesPaisa', 'totalExpensesPaisa', 'expenses')) },
      { icon: TrendingUp, label: 'Gross Profit', val: fmtMoney(v(data, 'grossProfitPaisa', 'grossProfit')) },
      { icon: Banknote, label: 'Net Profit', val: fmtMoney(v(data, 'netProfitPaisa', 'netProfit')) },
      { icon: Truck, label: 'Courier Pending (COD)', val: fmtMoney(v(data, 'courierPendingPaisa', 'courierPending')) },
      { icon: UserRound, label: 'Customer Due', val: fmtMoney(v(data, 'customerDuePaisa', 'customerDue')) },
      { icon: Wallet, label: 'Supplier Due', val: fmtMoney(v(data, 'supplierDuePaisa', 'supplierDue')) },
      { icon: TrendingDown, label: 'Processing Orders', val: fmtNum(cnt('processingOrders', 'processing')) },
    ];
  }, [data]);

  const bizName = nameOf(status.business, 'Your Business');
  return (
    <div>
      <PageHead title={bizName} sub="Business overview — every figure is calculated live from your records.">
        <div className="tabs">
          {PRESETS.map((p) => (
            <button key={p.key} className={preset === p.key ? 'active' : ''}
              onClick={() => { setPreset(p.key); if (p.key !== 'custom') { setFrom(p.from()); setTo(todayISO()); } }}>
              {p.label}</button>
          ))}
        </div>
        {preset === 'custom' && (
          <div className="row">
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={{ width: 'auto' }} />
            <span className="muted">to</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} style={{ width: 'auto' }} />
          </div>
        )}
      </PageHead>
      {loading && <Spinner />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {data && !loading && (
        <>
          <div className="kpis">{kpis.map((k) => (
            <div className="kpi" key={k.label}>
              <div className="ic"><k.icon size={19} /></div>
              <div className="val">{k.val}</div><div className="lbl">{k.label}</div>
            </div>))}
          </div>
          <div className="grid cols2" style={{ marginTop: 16, alignItems: 'start' }}>
            <div className="card">
              <h3 style={{ marginBottom: 12 }}>Sales Performance</h3>
              <Chart series={Array.isArray(data.dailySeries) ? data.dailySeries : []} />
            </div>
            <div className="card">
              <h3 className="row" style={{ marginBottom: 12 }}><Bell size={17} /> Notifications</h3>
              {(data.notifications?.length ?? 0) === 0
                ? <Empty msg="All clear — no alerts right now." />
                : data.notifications.map((n: any, i: number) => (
                  <div key={i} className="row" style={{ padding: '9px 0', borderBottom: '1px solid var(--border)' }}>
                    <AlertTriangle size={16} color="var(--warn)" />
                    <span className="grow">{typeof n === 'string' ? n : (n.message ?? n.title ?? JSON.stringify(n))}</span>
                    {n?.count !== undefined && <span className="badge warn">{n.count}</span>}
                  </div>))}
              <button className="btn sm" style={{ marginTop: 12 }} onClick={() => nav('notifications')}>View all notifications</button>
            </div>
          </div>
          <div className="grid cols2" style={{ marginTop: 16, alignItems: 'start' }}>
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              <h3 style={{ padding: '16px 18px 4px' }}>Recent Orders</h3>
              {(data.recentOrders?.length ?? 0) === 0 ? <Empty msg="No orders yet." /> : (
                <table style={{ minWidth: 0 }}><thead><tr><th>Order</th><th>Customer</th><th>Status</th><th className="right">Total</th></tr></thead>
                  <tbody>{data.recentOrders.map((o: Row) => (
                    <tr key={o.id}><td>#{v(o, 'orderNo', 'order_no', 'id')}</td>
                      <td>{v(o, 'customerName', 'customer_name') ?? '—'}<div className="muted small">{fmtDate(v(o, 'createdAt', 'created_at', 'date'))}</div></td>
                      <td><StatusBadge status={o.status} /></td>
                      <td className="right nowrap">{fmtMoney(v(o, 'totalPaisa', 'total_paisa', 'total'))}</td></tr>))}
                  </tbody></table>)}
            </div>
            <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
              <h3 style={{ padding: '16px 18px 4px' }}>Recent Transactions</h3>
              {(data.recentTransactions?.length ?? 0) === 0 ? <Empty msg="No transactions yet." /> : (
                <table style={{ minWidth: 0 }}><thead><tr><th>Description</th><th>Date</th><th className="right">Amount</th></tr></thead>
                  <tbody>{data.recentTransactions.map((t: Row, i: number) => (
                    <tr key={t.id ?? i}><td>{v(t, 'description', 'note', 'type') ?? 'Transaction'}</td>
                      <td className="nowrap">{fmtDate(v(t, 'createdAt', 'created_at', 'date'))}</td>
                      <td className="right nowrap">{fmtMoney(v(t, 'amountPaisa', 'amount_paisa', 'amount'))}</td></tr>))}
                  </tbody></table>)}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
