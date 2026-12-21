import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowRight, ArrowUpRight, Banknote, BarChart3, Bell, Boxes, CheckCircle2,
  ClipboardList, Clock, HandCoins, Package, PackageCheck, PackageX, Receipt, RotateCcw,
  CalendarClock, ScanBarcode, ShoppingBag, Target, TrendingDown, TrendingUp, Truck, UserRound, Wallet,
} from 'lucide-react';
import { call } from '../api';
import { CountUp, Empty, ErrorBox, StatusBadge, useAction, useLoad, useUi } from '../components/ui';
import { BusinessLogo } from '../components/brand';
import { useApp } from '../context';
import { enumLabel, formatDateBn, formatDateLang, formatTimeLang, notificationLabel, useI18n, type TranslationKey } from '../i18n';
import { asRows, daysAgoISO, fmtMoney, fmtMoneyWhole, fmtNum, nameOf, parseNum, todayISO, v } from '../utils';
import type { Row } from '../types';

const PRESETS: { key: string; labelKey: TranslationKey; from: () => string }[] = [
  { key: 'today', labelKey: 'common.today', from: () => todayISO() },
  { key: '7d', labelKey: 'common.last7Days', from: () => daysAgoISO(6) },
  { key: '30d', labelKey: 'common.last30Days', from: () => daysAgoISO(29) },
  { key: 'custom', labelKey: 'common.customRange', from: () => daysAgoISO(29) },
];

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Human order code (ORD-xxxxx). Raw UUIDs must never reach the UI. */
const orderCode = (o: Row): string => {
  const code = String(v(o, 'code', 'orderCode', 'orderNo', 'order_no') ?? '').trim();
  return code && !UUID_RE.test(code) ? code : '—';
};

const pct = (part: number, whole: number, clamp = false) => {
  if (whole <= 0) return null;
  const ratio = clamp ? Math.min(part / whole, 1) : part / whole;
  return `${(ratio * 100).toFixed(ratio >= 0.1 ? 0 : 1)}%`;
};

/** Sales area chart with gradient fill, gridlines, axis labels and hover tooltip. */
function Chart({ series }: { series: Row[] }) {
  const { t, lang } = useI18n();
  const [hover, setHover] = useState<number | null>(null);
  const pts = series.map((r) => ({
    label: String(v(r, 'date', 'day', 'label') ?? ''),
    value: Number(v(r, 'revenuePaisa', 'salesPaisa', 'revenue', 'sales', 'amountPaisa', 'totalPaisa', 'value') ?? 0),
    orders: Number(v(r, 'orders') ?? 0),
  }));
  if (!pts.length || pts.every((p) => p.value === 0))
    return <div className="empty-state dash-empty"><Empty msg={t('dashboard.noDeliveredSales')} /></div>;

  const max = Math.max(...pts.map((p) => p.value), 1);
  const W = 760, H = 264, padL = 66, padR = 12, top = 18, base = H - 30;
  const step = pts.length > 1 ? (W - padL - padR) / (pts.length - 1) : 0;
  const x = (i: number) => (pts.length > 1 ? padL + i * step : W / 2);
  const y = (val: number) => base - (val / max) * (base - top);
  const coords = pts.map((p, i) => [x(i), y(p.value)] as const);
  const line = coords.map((c) => c.join(',')).join(' ');
  const mid = Math.floor((pts.length - 1) / 2);
  const hp = hover !== null ? pts[hover] : null;

  return (
    <div className="chart-wrap" style={{ position: 'relative' }}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none"
        role="img" aria-label={t('dashboard.chartLabel')}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const px = ((e.clientX - r.left) / r.width) * W;
          const i = pts.length > 1 ? Math.round((px - padL) / step) : 0;
          setHover(Math.max(0, Math.min(pts.length - 1, i)));
        }}>
        <defs>
          <linearGradient id="merqo-sales-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.32" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={padL} x2={W - padR} y1={y(max * f)} y2={y(max * f)}
              stroke="var(--border)" strokeWidth="1" strokeDasharray={f === 0 ? '' : '3 5'} />
            <text x={padL - 7} y={y(max * f) + 4} fontSize="11" fill="var(--muted)" textAnchor="end">{fmtMoney(max * f)}</text>
          </g>
        ))}
        <polygon points={`${x(0)},${base} ${line} ${x(pts.length - 1)},${base}`} fill="url(#merqo-sales-fill)" />
        <polyline points={line} fill="none" stroke="var(--accent)" strokeWidth="2.5"
          strokeLinejoin="round" strokeLinecap="round" />
        {coords.map(([cx, cy], i) => (
          <circle key={i} cx={cx} cy={cy} r={hover === i ? 5 : 2.6}
            fill={hover === i ? 'var(--gold-500, #c98a1b)' : 'var(--accent)'}
            stroke="var(--surface)" strokeWidth={hover === i ? 2 : 0}>
            <title>{`${formatDateLang(lang, pts[i].label)} — ${fmtMoney(pts[i].value)}`}</title>
          </circle>
        ))}
        {hover !== null && (
          <line x1={x(hover)} x2={x(hover)} y1={top} y2={base}
            stroke="var(--gold-500, #c98a1b)" strokeWidth="1" strokeDasharray="3 4" />
        )}
        <text x={padL} y={H - 8} fontSize="11" fill="var(--muted)">{formatDateLang(lang, pts[0].label)}</text>
        {pts.length > 2 && (
          <text x={x(mid)} y={H - 8} fontSize="11" fill="var(--muted)" textAnchor="middle">{formatDateLang(lang, pts[mid].label)}</text>
        )}
        {pts.length > 1 && (
          <text x={W - padR} y={H - 8} fontSize="11" fill="var(--muted)" textAnchor="end">{formatDateLang(lang, pts[pts.length - 1].label)}</text>
        )}
      </svg>
      {hp && hover !== null && (
        <div className="card" style={{
          position: 'absolute', pointerEvents: 'none', padding: '8px 12px', zIndex: 2,
          left: `${Math.min(86, Math.max(14, (x(hover) / W) * 100))}%`, top: 0, textAlign: 'left',
          transform: 'translateX(-50%)', whiteSpace: 'nowrap',
        }}>
          <div className="small muted">{formatDateLang(lang, hp.label)}</div>
          <div className="money" style={{ fontWeight: 700, textAlign: 'left' }}>{fmtMoney(hp.value)}</div>
          {hp.orders > 0 && <div className="small muted">{t('dashboard.deliveredOrdersCount', { count: fmtNum(hp.orders) })}</div>}
        </div>
      )}
    </div>
  );
}

function SkeletonDashboard() {
  const { t } = useI18n();
  return (
    <div aria-label={t('dashboard.loading')} aria-busy="true">
      <div className="kpis kpis-5">
        {Array.from({ length: 15 }).map((_, i) => (
          <div className="kpi" key={i}><div className="skeleton" style={{ height: 96 }} /></div>
        ))}
      </div>
      <div className="grid cols2 dash-row">
        <div className="card chart-card dash-card"><div className="skeleton" style={{ height: 330 }} /></div>
        <div className="card dash-card"><div className="skeleton" style={{ height: 330 }} /></div>
      </div>
    </div>
  );
}


/** Memoised recent-activity row (hot list). */
const ActivityRow = React.memo(function ActivityRow({ kind, title, at, amount }: {
  kind: 'order' | 'tx'; title: string; at: string; amount: number;
}) {
  const { lang } = useI18n();
  return (
    <div className="list-row">
      <span className="avatar">{kind === 'order' ? <ClipboardList size={15} /> : <Receipt size={15} />}</span>
      <span className="grow">
        <span className="list-title" title={title} style={{ display: 'block' }}>{title}</span>
        <span className="list-sub" style={{ display: 'block' }}>{formatDateLang(lang, at)}</span>
      </span>
      <span className="money nowrap dash-amount"
        style={{ color: amount < 0 ? 'var(--danger)' : undefined }}>{fmtMoney(amount)}</span>
    </div>
  );
});

/**
 * Monthly sales goal. Target lives in settings
 * (monthlySalesTargetPaisa, editable here + in Settings; read-only in
 * demo). If an older core rejects the setting, the target is kept on
 * this PC (localStorage) and the toast says so — never silently fake.
 */
function GoalWidget({ target, revenue, locked, onSaved }: {
  target: number; revenue: number; locked: boolean; onSaved: () => void;
}) {
  const { t } = useI18n();
  const { toast } = useUi();
  const { run, busy } = useAction();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const pctDone = target > 0 ? Math.min(100, (revenue / target) * 100) : 0;
  const daysLeft = (() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() - d.getDate();
  })();
  async function save() {
    const taka = parseNum(draft);
    if (!(taka > 0)) { toast(t('dashboard.goalInvalid'), 'error'); return; }
    const paisa = Math.round(taka * 100);
    const ok = await run(async () => {
      try {
        await call('settings.update', { data: { monthlySalesTargetPaisa: paisa } });
        try { localStorage.removeItem('merqo.monthlyTargetPaisa'); } catch { /* ignore */ }
        toast(t('dashboard.goalSaved'));
      } catch (e: any) {
        if (!/monthlySalesTargetPaisa|not writable/i.test(String(e?.message ?? ''))) throw e;
        try { localStorage.setItem('merqo.monthlyTargetPaisa', String(paisa)); } catch { /* ignore */ }
        toast(t('dashboard.goalSavedDevice'));
      }
    });
    if (ok) { setEditing(false); onSaved(); }
  }
  return (
    <div className="card dash-card dash-goal">
      <div className="card-head">
        <h3 className="row grow"><Target size={17} /> {t('dashboard.monthlyGoal')}</h3>
        {!editing && (
          <button className="btn ghost sm" disabled={locked}
            title={locked ? t('demo.disabled') : undefined}
            onClick={() => { setDraft(target > 0 ? String(target / 100) : ''); setEditing(true); }}>
            {target > 0 ? t('dashboard.goalEdit') : t('dashboard.goalSet')}</button>)}
      </div>
      {editing ? (
        <div className="dash-goal-edit">
          <label>{t('dashboard.goalTargetLabel')}</label>
          <div className="row">
            <input type="text" inputMode="decimal" className="num grow" autoFocus value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(false); }} />
            <button className="btn primary sm" disabled={busy} onClick={save}>{t('common.save')}</button>
            <button className="btn outline sm" onClick={() => setEditing(false)}>{t('common.cancel')}</button>
          </div>
        </div>
      ) : target > 0 ? (
        <>
          <div className="dash-goal-figures">
            <span className="dash-goal-revenue money">{fmtMoney(revenue)}</span>
            <span className="muted small">{t('dashboard.goalOf', { target: fmtMoney(target) })}</span>
            <span className="badge gold num">{pctDone.toFixed(pctDone >= 10 ? 0 : 1)}%</span>
          </div>
          <div className="progress gold dash-goal-bar" role="progressbar"
            aria-valuenow={Math.round(pctDone)} aria-valuemin={0} aria-valuemax={100}
            aria-label={t('dashboard.monthlyGoal')}>
            <span style={{ width: `${pctDone}%` }} />
          </div>
          <div className="dash-goal-foot small muted">
            <span>{revenue >= target
              ? t('dashboard.goalReached')
              : t('dashboard.goalRemaining', { amount: fmtMoney(target - revenue) })}</span>
            <span className="grow" />
            <span>{t('dashboard.goalDaysLeft', { count: daysLeft })}</span>
          </div>
        </>
      ) : (
        <div className="empty-state dash-empty">
          <Target size={28} color="var(--gold-600)" />
          <div>{t('dashboard.goalNoTarget')}</div>
          {locked && <div className="small muted">{t('demo.disabled')}</div>}
        </div>
      )}
    </div>
  );
}

export default function Dashboard() {
  const { t, lang } = useI18n();
  const { status, nav, can, demo, readOnly, logoDataUrl, me } = useApp();
  const locked = demo || readOnly;
  // Default filter: Today (v0.3.0).
  const [preset, setPreset] = useState('today');
  const [from, setFrom] = useState(todayISO());
  const [to, setTo] = useState(todayISO());
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  const { data, error, loading, reload } = useLoad<Row>(
    () => call('dashboard.summary', { from, to }), [from, to]);
  // Widget data, all defensive: prefer fields the core may add to
  // dashboard.summary (topProducts / lowStockItems / monthlyTargetPaisa /
  // monthRevenuePaisa / courierCodRows); otherwise derive from existing
  // endpoints. Every call is best-effort — a missing permission hides
  // that widget's rows, never breaks the dashboard.
  const monthFrom = `${todayISO().slice(0, 8)}01`;
  const extras = useLoad<Row>(async () => {
    const grab = (fn: () => Promise<any>) => fn().catch(() => null);
    const [today, month, settings, products, top, cod] = await Promise.all([
      grab(() => call('dashboard.summary', { from: todayISO(), to: todayISO() })),
      grab(() => call('dashboard.summary', { from: monthFrom, to: todayISO() })),
      grab(() => call('settings.get', {})),
      grab(() => call('products.list', { limit: 300 })),
      grab(() => call('reports.run', { name: 'sales-by-product', from, to })),
      grab(() => call('reports.run', { name: 'courier-pending', from: daysAgoISO(365), to: todayISO() })),
    ]);
    return { today, month, settings, products: asRows(products),
      top: asRows(top?.rows ?? top), cod: asRows(cod?.rows ?? cod) };
  }, [from, to]);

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
    const share = (n: number) => pct(n, totalOrders, true);
    const margin = (n: number) => pct(Math.abs(n), revenue, true);
    const money = (n: number) => ({ raw: n, fmt: (x: number) => fmtMoney(Math.round(x)) });
    const count = (n: number) => ({ raw: n, fmt: (x: number) => fmtNum(Math.round(x)) });
    return [
      { icon: Banknote, tone: 'gold', label: t('dashboard.totalRevenue'), val: fmtMoney(revenue), money: true, ...money(revenue),
        sub: delivered ? t('dashboard.fromDelivered', { count: fmtNum(delivered) }) : t('dashboard.noDelivered') },
      { icon: ShoppingBag, label: t('dashboard.totalOrders'), val: fmtNum(totalOrders), ...count(totalOrders),
        sub: share(delivered) ? t('dashboard.deliveredShare', { pct: share(delivered)! }) : t('dashboard.inPeriod') },
      { icon: Clock, tone: 'warn', label: t('dashboard.pendingOrders'), val: fmtNum(cnt('pendingOrders', 'pending')), ...count(cnt('pendingOrders', 'pending')),
        sub: t('dashboard.awaitingConfirmation') },
      { icon: ClipboardList, tone: 'info', label: t('dashboard.processingOrders'), val: fmtNum(cnt('processingOrders', 'processing')), ...count(cnt('processingOrders', 'processing')),
        sub: t('dashboard.confirmedToShip') },
      { icon: PackageCheck, label: t('dashboard.deliveredOrders'), val: fmtNum(delivered), ...count(delivered),
        sub: share(delivered) ? t('dashboard.ofAllOrders', { pct: share(delivered)! }) : t('dashboard.inPeriod') },
      { icon: PackageX, tone: 'danger', label: t('dashboard.cancelledOrders'), val: fmtNum(cancelled), ...count(cancelled),
        sub: share(cancelled) ? t('dashboard.ofAllOrders', { pct: share(cancelled)! }) : t('dashboard.inPeriod') },
      { icon: RotateCcw, tone: 'warn', label: t('dashboard.returnedOrders'), val: fmtNum(returned), ...count(returned),
        sub: share(returned) ? t('dashboard.ofAllOrders', { pct: share(returned)! }) : t('dashboard.inPeriod') },
      { icon: Boxes, label: t('dashboard.totalProducts'), val: fmtNum(v(data, 'totalProducts', 'products')), ...count(Number(v(data, 'totalProducts', 'products')) || 0),
        sub: low + out > 0 ? t('dashboard.needRestocking', { count: fmtNum(low + out) }) : t('dashboard.stockHealthy') },
      { icon: AlertTriangle, tone: out > 0 ? 'danger' : 'warn', label: t('dashboard.lowOutOfStock'), val: `${fmtNum(low)} / ${fmtNum(out)}`,
        sub: out > 0 ? t('dashboard.outNeedAction') : low > 0 ? t('dashboard.atOrBelowMin') : t('dashboard.nothingLow') },
      { icon: Receipt, tone: 'warn', label: t('dashboard.totalExpenses'), val: fmtMoney(expenses), money: true, ...money(expenses),
        sub: pct(expenses, revenue) ? t('dashboard.ofRevenue', { pct: pct(expenses, revenue)! }) : t('dashboard.inPeriod') },
      { icon: TrendingUp, label: t('dashboard.grossProfit'), val: fmtMoney(gross), money: true, ...money(gross),
        sub: margin(gross) ? t('dashboard.grossMargin', { pct: margin(gross)! }) : t('dashboard.revenueMinusCogs'),
        delta: revenue > 0 ? (gross >= 0 ? 'up' : 'down') : undefined },
      { icon: Wallet, tone: 'gold', label: t('dashboard.netProfit'), val: fmtMoney(net), money: true, ...money(net),
        sub: margin(net) ? t('dashboard.netMargin', { pct: margin(net)! }) : t('dashboard.afterExpenses'),
        delta: revenue > 0 ? (net >= 0 ? 'up' : 'down') : undefined },
      { icon: Truck, tone: 'info', label: t('dashboard.courierPending'), val: fmtMoney(v(data, 'courierPendingPaisa', 'courierPending')), money: true, ...money(Number(v(data, 'courierPendingPaisa', 'courierPending')) || 0),
        sub: t('dashboard.awaitingSettlement') },
      { icon: UserRound, tone: 'warn', label: t('dashboard.customerDue'), val: fmtMoney(v(data, 'customerDuePaisa', 'customerDue')), money: true, ...money(Number(v(data, 'customerDuePaisa', 'customerDue')) || 0),
        sub: t('dashboard.unpaidOpenOrders') },
      { icon: HandCoins, tone: 'warn', label: t('dashboard.supplierDue'), val: fmtMoney(v(data, 'supplierDuePaisa', 'supplierDue')), money: true, ...money(Number(v(data, 'supplierDuePaisa', 'supplierDue')) || 0),
        sub: t('dashboard.unpaidPurchases') },
    ] as { icon: typeof Boxes; tone?: string; label: string; val: string; sub: string; money?: boolean; delta?: string;
      raw?: number; fmt?: (n: number) => string }[];
  }, [data, t]);

  const series: Row[] = Array.isArray(data?.dailySeries) ? data.dailySeries : [];
  const seriesTotal = series.reduce((s, r) => s + (Number(v(r, 'salesPaisa', 'revenuePaisa', 'revenue', 'sales') ?? 0) || 0), 0);
  const seriesPeak = series.reduce((m, r) => Math.max(m, Number(v(r, 'salesPaisa', 'revenuePaisa', 'revenue', 'sales') ?? 0) || 0), 0);
  const bizName = demo ? t('demo.business') : nameOf(status.business, t('about.yourBusiness'));
  const userName = demo ? t('demo.viewer') : nameOf(me, String(me.username ?? ''));
  const hour = now.getHours();
  const greeting = t(hour >= 5 && hour < 12 ? 'dashboard.greetingMorning'
    : hour >= 12 && hour < 17 ? 'dashboard.greetingAfternoon'
    : hour >= 17 && hour < 21 ? 'dashboard.greetingEvening' : 'dashboard.greetingNight');
  // --- Widget derivations (defensive over core fields) ---
  const ex = extras.data;
  const todayData: Row | null = ex?.today ?? (preset === 'today' ? data : null);
  const monthRevenue = Number(v(data, 'monthRevenuePaisa')
    ?? v(ex?.month, 'totalRevenuePaisa', 'revenuePaisa') ?? 0) || 0;
  const storedTarget = (() => {
    try { return Number(localStorage.getItem('merqo.monthlyTargetPaisa')) || 0; } catch { return 0; }
  })();
  const goalTarget = Number(v(ex?.settings, 'monthlySalesTargetPaisa', 'monthlyTargetPaisa')
    ?? v(data, 'monthlyTargetPaisa', 'monthlySalesTargetPaisa') ?? 0) || storedTarget;
  const lowStockRows: Row[] = (Array.isArray(data?.lowStockItems) ? data.lowStockItems
    : (ex?.products ?? []).filter((pr: Row) => {
        const stock = Number(v(pr, 'currentStock', 'current_stock', 'stock') ?? 0);
        const min = Number(v(pr, 'minStock', 'min_stock') ?? 0);
        return stock <= min;
      }).sort((a: Row, b: Row) =>
        Number(v(a, 'currentStock', 'current_stock', 'stock') ?? 0)
        - Number(v(b, 'currentStock', 'current_stock', 'stock') ?? 0))).slice(0, 6);
  const topRows: Row[] = (Array.isArray(data?.topProducts) ? data.topProducts : (ex?.top ?? []))
    .slice(0, 6);
  const codRows: Row[] = (Array.isArray(data?.courierCodRows) ? data.courierCodRows : (ex?.cod ?? []))
    .slice(0, 4);
  const activity = useMemo(() => {
    const orders = (data?.recentOrders ?? []).map((o: Row) => ({
      kind: 'order' as const, at: String(v(o, 'createdAt', 'created_at', 'date') ?? ''),
      title: `${orderCode(o)} · ${String(v(o, 'customerName', 'customer_name') ?? '—')}`,
      amount: Number(v(o, 'totalPaisa', 'total_paisa', 'total') ?? 0) || 0, row: o,
    }));
    const txs = (data?.recentTransactions ?? []).map((tx: Row) => {
      const rawDesc = String(v(tx, 'description', 'note')
        ?? (v(tx, 'type') ? enumLabel(lang, v(tx, 'type')) : t('dashboard.transaction')));
      return {
        kind: 'tx' as const, at: String(v(tx, 'createdAt', 'created_at', 'date') ?? ''),
        title: /^[a-z]+(_[a-z]+)+$/.test(rawDesc) ? enumLabel(lang, rawDesc) : rawDesc,
        amount: Number(v(tx, 'amountPaisa', 'amount_paisa', 'amount') ?? 0) || 0, row: tx,
      };
    });
    return [...orders, ...txs].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);
  }, [data, lang, t]);
  const todayLabel = lang === 'bn'
    ? formatDateBn(new Date(), { weekday: true })
    : new Date().toLocaleDateString('en-GB',
      { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const quickActions = ([
    { key: 'pos', module: 'orders', labelKey: 'nav.pos', icon: ScanBarcode },
    { key: 'orders', module: 'orders', labelKey: 'nav.orders', icon: ClipboardList },
    { key: 'followups', module: 'orders', labelKey: 'nav.followups', icon: CalendarClock },
    { key: 'products', module: 'products', labelKey: 'nav.products', icon: Package },
    { key: 'inventory', module: 'inventory', labelKey: 'nav.inventory', icon: Boxes },
    { key: 'couriers', module: 'couriers', labelKey: 'nav.couriers', icon: Truck },
    { key: 'reports', module: 'reports', labelKey: 'nav.reports', icon: BarChart3 },
  ] as { key: string; module: string; labelKey: TranslationKey; icon: typeof Package }[])
    .filter((a) => can(a.module));

  return (
    <div>
      <div className="page-head dash-head">
        <BusinessLogo logo={logoDataUrl} name={bizName} size={58} className="dashboard-logo-tile" />
        <div className="grow">
          <div className="page-eyebrow">{t('dashboard.eyebrow')} · {todayLabel}{demo ? ` · ${t('demo.dashboardNote')}` : ''}</div>
          <h1 className="dash-greeting">{greeting}, {bizName}</h1>
          <p>{t('dashboard.greetingSub', { business: bizName, user: userName })}
            {' · '}{t('dashboard.liveFigures', { from: formatDateLang(lang, from), to: formatDateLang(lang, to) })}</p>
        </div>
        <div className="dash-clock" role="timer" aria-label={`${todayLabel} ${formatTimeLang(lang, now)}`}>
          <span className="dash-clock-time num">{formatTimeLang(lang, now)}</span>
          <span className="dash-clock-date">{todayLabel}</span>
        </div>
        <div className="filter-bar">
          <div className="tabs" role="tablist" aria-label={t('dashboard.dateRange')}>
            {PRESETS.map((p) => (
              <button key={p.key} role="tab" aria-selected={preset === p.key}
                className={preset === p.key ? 'active' : ''}
                onClick={() => { setPreset(p.key); if (p.key !== 'custom') { setFrom(p.from()); setTo(todayISO()); } }}>
                {t(p.labelKey)}</button>
            ))}
          </div>
          {preset === 'custom' && (
            <div className="row">
              <input type="date" lang={lang === 'bn' ? 'bn-BD' : 'en-GB'} value={from} aria-label={t('dashboard.fromDate')}
                onChange={(e) => setFrom(e.target.value)} style={{ width: 'auto' }} />
              <span className="muted">{t('common.to').toLowerCase()}</span>
              <input type="date" lang={lang === 'bn' ? 'bn-BD' : 'en-GB'} value={to} aria-label={t('dashboard.toDate')}
                onChange={(e) => setTo(e.target.value)} style={{ width: 'auto' }} />
            </div>
          )}
        </div>
      </div>

      {loading && !data && <SkeletonDashboard />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {data && (
        <div style={loading ? { opacity: 0.55, pointerEvents: 'none' } : undefined} aria-busy={loading}>
          {todayData && (
            <section className="card dash-snapshot" aria-label={t('dashboard.todaySnapshot')}>
              <h3 className="dash-snapshot-title"><Clock size={16} /> {t('dashboard.todaySnapshot')}</h3>
              <div className="dash-snapshot-grid">
                {([
                  [t('dashboard.totalRevenue'), fmtMoney(v(todayData, 'totalRevenuePaisa', 'revenuePaisa'))],
                  [t('dashboard.totalOrders'), fmtNum(v(todayData, 'totalOrders'))],
                  [t('dashboard.pendingOrders'), fmtNum(v(todayData, 'pendingOrders'))],
                  [t('dashboard.deliveredOrders'), fmtNum(v(todayData, 'deliveredOrders'))],
                  [t('dashboard.courierPending'), fmtMoney(v(todayData, 'courierPendingPaisa'))],
                  [t('dashboard.netProfit'), fmtMoney(v(todayData, 'netProfitPaisa'))],
                ] as [string, string][]).map(([label, value]) => (
                  <div className="dash-snapshot-stat" key={label}>
                    <span className="dash-snapshot-val money">{value}</span>
                    <span className="dash-snapshot-lbl">{label}</span>
                  </div>))}
              </div>
            </section>)}
          <div className="kpis kpis-5">{kpis.map((k) => (
            <div className="kpi" key={k.label}>
              <div className={`ic${k.tone ? ` ${k.tone}` : ''}`}><k.icon size={19} /></div>
              <div className={`val${k.money ? ' money' : ' num'}`}>
                {k.raw !== undefined && k.fmt ? <CountUp value={k.raw} format={k.fmt} /> : k.val}</div>
              <div className="lbl">{k.label}</div>
              <div className={k.delta ? `stat-delta ${k.delta}` : 'small muted'} title={k.sub}
                style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{k.sub}</div>
            </div>))}
          </div>

          {quickActions.length > 0 && (
            <div className="quick-actions">
              <span className="section-title">{t('dashboard.quickActions')}</span>
              {quickActions.map((a) => (
                <button key={a.key} className="btn outline hover-lift" onClick={() => nav(a.key)}>
                  <a.icon size={15} /> {t(a.labelKey)} <ArrowUpRight size={14} />
                </button>
              ))}
              {locked && (
                <button className="btn gold" disabled title={t('demo.disabled')}>
                  <ClipboardList size={15} /> {t('orders.new')}</button>)}
            </div>
          )}


          {(Number(data?.followupsDue ?? 0) > 0 || data?.topChannel) && (
            <div className="banner" style={{ marginBottom: 'var(--section-gap)' }}>
              {Number(data?.followupsDue ?? 0) > 0 && (
                <button className="btn sm outline" onClick={() => nav('followups')}>
                  <CalendarClock size={14} /> {t('dashboard.followupsDue',
                    { count: fmtNum(data.followupsDue) })}
                  {Number(data?.followupsOverdue ?? 0) > 0 &&
                    ` (${t('dashboard.followupsOverdue',
                      { count: fmtNum(data.followupsOverdue) })})`}
                </button>)}
              {data?.topChannel && <span className="chip">
                {t('dashboard.topChannel', { channel: enumLabel(lang, data.topChannel) })}</span>}
              <span className="grow" />
              <button className="btn sm gold" onClick={() => nav('pos')}>
                <ScanBarcode size={14} /> {t('nav.pos')}</button>
            </div>)}

          <div className="grid dash-grid-3 dash-row">
            <GoalWidget target={goalTarget} revenue={monthRevenue} locked={locked}
              onSaved={() => extras.reload()} />
            <div className="card dash-card">
              <div className="card-head">
                <h3 className="row grow"><ClipboardList size={17} /> {t('dashboard.pendingActions')}</h3>
                {(data.notifications?.length ?? 0) > 0 &&
                  <span className="badge warn num">{fmtNum(data.notifications.length)}</span>}
              </div>
              {(data.notifications?.length ?? 0) === 0
                ? <div className="empty-state dash-empty"><CheckCircle2 size={28} color="var(--accent)" />
                    <div>{t('dashboard.noPending')}</div></div>
                : <div className="dash-list">{data.notifications.slice(0, 6).map((n: any, i: number) => {
                    const msg = notificationLabel(lang, n).replace(/\s*\(see [^)]*report\)/i, '');
                    const dest = ({ low_stock: 'inventory', out_of_stock: 'inventory',
                      pending_orders: 'orders', courier_pending: 'couriers',
                      failed_delivery: 'returns', customer_due: 'customers',
                      supplier_due: 'suppliers' } as Record<string, string>)[String(n?.type ?? '')];
                    return (
                      <button key={i} className="list-row dash-action-row" disabled={!dest}
                        onClick={() => dest && nav(dest)}>
                        <span className="grow"><span className="list-title" title={msg}
                          style={{ display: 'block', whiteSpace: 'normal' }}>{msg}</span></span>
                        {n?.count !== undefined && <span className="badge warn num">{fmtNum(n.count)}</span>}
                        {dest && <ArrowRight size={14} />}
                      </button>); })}</div>}
            </div>
            <div className="card dash-card">
              <div className="card-head">
                <h3 className="row grow"><Truck size={17} /> {t('dashboard.courierCod')}</h3>
                {can('couriers') && (
                  <button className="btn ghost sm" onClick={() => nav('couriers')}>
                    {t('common.viewAll')} <ArrowRight size={14} /></button>)}
              </div>
              <div className="dash-cod-total money">
                {fmtMoney(v(data, 'courierPendingPaisa', 'courierPending'))}</div>
              <div className="small muted">{t('dashboard.codOutstanding')}</div>
              {codRows.length > 0 && (
                <div className="dash-list dash-cod-list">{codRows.map((r: Row, i: number) => (
                  <div className="list-row" key={i}>
                    <span className="grow">
                      <span className="list-title" style={{ display: 'block' }}>
                        {String(v(r, 'order_code', 'orderCode', 'code') ?? '—')}</span>
                      <span className="list-sub" style={{ display: 'block' }}>
                        {String(v(r, 'courier_name', 'courierName') ?? '')}</span>
                    </span>
                    <span className="money nowrap dash-amount">
                      {fmtMoney(v(r, 'outstanding_paisa', 'outstandingPaisa', 'cod_amount_paisa'))}</span>
                  </div>))}</div>)}
            </div>
          </div>

          <div className="grid cols2 dash-row">
            <div className="card chart-card dash-card">
              <div className="card-head">
                <div className="grow">
                  <h3>{t('dashboard.salesPerformance')}</h3>
                  <div className="small muted">{t('dashboard.deliveredRevenueByDay')}</div>
                </div>
                {series.length > 0 && (
                  <div className="chart-stats">
                    <div><div className="small muted">{t('dashboard.periodTotal')}</div>
                      <div className="money">{fmtMoney(seriesTotal)}</div></div>
                    <div><div className="small muted">{t('dashboard.bestDay')}</div>
                      <div className="money">{fmtMoney(seriesPeak)}</div></div>
                    <div><div className="small muted">{t('dashboard.dailyAverage')}</div>
                      <div className="money">{fmtMoneyWhole(seriesTotal / series.length)}</div></div>
                  </div>
                )}
              </div>
              <div className="chart-legend">
                <span className="legend-item"><span className="legend-swatch" style={{ background: 'var(--accent)' }} /> {t('dashboard.deliveredRevenue')}</span>
                {series.length >= 4 && (() => {
                  const vals = series.map((r) => Number(v(r, 'salesPaisa', 'revenuePaisa', 'revenue', 'sales') ?? 0) || 0);
                  const half = Math.floor(vals.length / 2);
                  const first = vals.slice(0, half).reduce((a, b) => a + b, 0);
                  const second = vals.slice(half).reduce((a, b) => a + b, 0);
                  if (first <= 0) return null;
                  const change = ((second - first) / first) * 100;
                  return <span className={`stat-delta ${change >= 0 ? 'up' : 'down'}`}
                    title={t('dashboard.secondHalfTitle')}>
                    {change >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />} {t('dashboard.secondHalf', { pct: Math.abs(change).toFixed(1) })}</span>;
                })()}
              </div>
              <Chart series={series} />
            </div>

            <div className="card dash-card">
              <div className="card-head">
                <h3 className="row grow"><Bell size={17} /> {t('nav.notifications')}</h3>
                {(data.notifications?.length ?? 0) > 0 &&
                  <span className="badge warn"><span className="pill-dot" /> {t('dashboard.activeAlerts', { count: data.notifications.length })}</span>}
              </div>
              {(data.notifications?.length ?? 0) === 0
                ? <div className="empty-state dash-empty">
                    <CheckCircle2 size={30} color="var(--accent)" />
                    <div>{t('dashboard.allClear')}</div>
                  </div>
                : <div className="dash-list">{data.notifications.map((n: any, i: number) => {
                    const msg = notificationLabel(lang, n).replace(/\s*\(see [^)]*report\)/i, '');
                    const Icon = ({ low_stock: Boxes, out_of_stock: PackageX, pending_orders: Clock,
                      courier_pending: Truck, failed_delivery: RotateCcw, customer_due: HandCoins,
                      supplier_due: Wallet } as Record<string, typeof Bell>)[String(n?.type ?? '')] ?? Bell;
                    return (
                    <div key={i} className="list-row">
                      <span className="avatar"><Icon size={15} /></span>
                      <span className="grow">
                        <span className="list-title" title={msg}
                          style={{ display: 'block', whiteSpace: 'normal' }}>{msg}</span>
                      </span>
                      {n?.count !== undefined && <span className="badge warn num">{fmtNum(n.count)}</span>}
                    </div>); })}</div>}
              <button className="btn outline sm dash-card-foot" onClick={() => nav('notifications')}>
                {t('dashboard.viewAllNotifications')} <ArrowRight size={14} />
              </button>
            </div>
          </div>


          <div className="grid dash-grid-3 dash-row">
            <div className="card dash-card">
              <div className="card-head">
                <h3 className="row grow"><AlertTriangle size={17} /> {t('dashboard.lowStockTitle')}</h3>
                {can('inventory') && (
                  <button className="btn ghost sm" onClick={() => nav('inventory')}>
                    {t('dashboard.openInventory')} <ArrowRight size={14} /></button>)}
              </div>
              {lowStockRows.length === 0
                ? <div className="empty-state dash-empty"><CheckCircle2 size={28} color="var(--accent)" />
                    <div>{t('dashboard.noLowStock')}</div></div>
                : <div className="dash-list">{lowStockRows.map((pr: Row, i: number) => {
                    const stock = Number(v(pr, 'currentStock', 'current_stock', 'stock') ?? 0);
                    return (
                      <div className="list-row" key={pr.id ?? i}>
                        <span className="avatar"><Package size={15} /></span>
                        <span className="grow">
                          <span className="list-title" title={nameOf(pr)} style={{ display: 'block' }}>{nameOf(pr)}</span>
                          <span className="list-sub" style={{ display: 'block' }}>
                            {String(v(pr, 'sku') ?? '')}</span>
                        </span>
                        <span className={`badge num ${stock <= 0 ? 'danger' : 'warn'}`}>
                          {t('dashboard.stockLeft', { count: fmtNum(stock) })}</span>
                      </div>); })}</div>}
            </div>
            <div className="card dash-card">
              <div className="card-head">
                <h3 className="row grow"><TrendingUp size={17} /> {t('dashboard.topProducts')}</h3>
                {can('reports') && (
                  <button className="btn ghost sm" onClick={() => nav('reports')}>
                    {t('common.viewAll')} <ArrowRight size={14} /></button>)}
              </div>
              {topRows.length === 0
                ? <div className="empty-state dash-empty"><Empty msg={t('dashboard.noTopProducts')} /></div>
                : <div className="dash-list">{topRows.map((r: Row, i: number) => {
                    const rev = Number(v(r, 'revenue_paisa', 'revenuePaisa', 'revenue') ?? 0) || 0;
                    const maxRev = Math.max(...topRows.map((x: Row) =>
                      Number(v(x, 'revenue_paisa', 'revenuePaisa', 'revenue') ?? 0) || 0), 1);
                    const name = String(v(r, 'product_name', 'productName', 'name') ?? '—');
                    return (
                      <div className="list-row dash-top-row" key={i}>
                        <span className="dash-rank num">{fmtNum(i + 1)}</span>
                        <span className="grow">
                          <span className="list-title" title={name} style={{ display: 'block' }}>{name}</span>
                          <span className="progress dash-top-bar" aria-hidden="true">
                            <span style={{ width: `${Math.max(4, (rev / maxRev) * 100)}%` }} /></span>
                          <span className="list-sub" style={{ display: 'block' }}>
                            {t('dashboard.unitsSold', { count: fmtNum(v(r, 'qty_sold', 'qtySold', 'qty')) })}</span>
                        </span>
                        <span className="money nowrap dash-amount">{fmtMoney(rev)}</span>
                      </div>); })}</div>}
            </div>
            <div className="card dash-card">
              <div className="card-head">
                <h3 className="row grow"><Clock size={17} /> {t('dashboard.recentActivity')}</h3>
              </div>
              {activity.length === 0
                ? <div className="empty-state dash-empty"><Empty msg={t('dashboard.noTransactionsYet')} /></div>
                : <div className="dash-list">{activity.map((a, i) => (
                    <ActivityRow key={`${a.kind}-${i}`} kind={a.kind} title={a.title}
                      at={a.at} amount={a.amount} />))}</div>}
            </div>
          </div>

          <div className="grid cols2 dash-row">
            <div className="card dash-card">
              <div className="card-head">
                <h3 className="grow">{t('dashboard.recentOrders')}</h3>
                {can('orders') && (
                  <button className="btn ghost sm" onClick={() => nav('orders')}>
                    {t('common.viewAll')} <ArrowRight size={14} /></button>)}
              </div>
              {(data.recentOrders?.length ?? 0) === 0
                ? <div className="empty-state dash-empty"><Empty msg={t('dashboard.noOrdersYet')} /></div>
                : <div className="dash-list">{data.recentOrders.map((o: Row) => {
                  const customer = String(v(o, 'customerName', 'customer_name') ?? '—');
                  return (
                    <div className="list-row" key={o.id}>
                      <span className="avatar">{customer.trim().charAt(0).toUpperCase() || '#'}</span>
                      <span className="grow">
                        <span className="dash-order-line">
                          <span className="dash-order-code">{orderCode(o)}</span>
                          <span className="dash-order-customer" title={customer}>· {customer}</span>
                        </span>
                        <span className="list-sub" style={{ display: 'block' }}>
                          {formatDateLang(lang, v(o, 'createdAt', 'created_at', 'date'))}</span>
                      </span>
                      <StatusBadge status={o.status} />
                      <span className="money nowrap dash-amount">
                        {fmtMoney(v(o, 'totalPaisa', 'total_paisa', 'total'))}</span>
                    </div>
                  );
                })}</div>}
            </div>

            <div className="card dash-card">
              <div className="card-head">
                <h3 className="grow">{t('dashboard.recentTransactions')}</h3>
                {can('accounting') && (
                  <button className="btn ghost sm" onClick={() => nav('accounting')}>
                    {t('common.viewAll')} <ArrowRight size={14} /></button>)}
              </div>
              {(data.recentTransactions?.length ?? 0) === 0
                ? <div className="empty-state dash-empty"><Empty msg={t('dashboard.noTransactionsYet')} /></div>
                : <div className="dash-list">{data.recentTransactions.map((tx: Row, i: number) => {
                  const amount = Number(v(tx, 'amountPaisa', 'amount_paisa', 'amount') ?? 0) || 0;
                  const rawDesc = String(v(tx, 'description', 'note') ?? (v(tx, 'type') ? enumLabel(lang, v(tx, 'type')) : t('dashboard.transaction')));
                  const desc = /^[a-z]+(_[a-z]+)+$/.test(rawDesc) ? enumLabel(lang, rawDesc) : rawDesc;
                  return (
                    <div className="list-row" key={tx.id ?? i}>
                      <span className="avatar"><Receipt size={15} /></span>
                      <span className="grow">
                        <span className="list-title" title={desc} style={{ display: 'block' }}>{desc}</span>
                        <span className="list-sub" style={{ display: 'block' }}>
                          {formatDateLang(lang, v(tx, 'createdAt', 'created_at', 'date'))}
                          {v(tx, 'type') && v(tx, 'description') ? ` · ${enumLabel(lang, v(tx, 'type'))}` : ''}</span>
                      </span>
                      <span className="money nowrap dash-amount" style={{
                        color: amount < 0 ? 'var(--danger)' : undefined,
                      }}>{fmtMoney(amount)}</span>
                    </div>
                  );
                })}</div>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
