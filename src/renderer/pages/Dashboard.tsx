import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowRight, ArrowUpRight, Banknote, BarChart3, Bell, Boxes, CheckCircle2,
  ClipboardList, Clock, HandCoins, Package, PackageCheck, PackageX, Plus, Receipt, RotateCcw,
  CalendarClock, ScanBarcode, ShoppingBag, Target, TrendingDown, TrendingUp, Truck, UserRound, Wallet,
} from 'lucide-react';
import './dashboard.css';
import { call } from '../api';
import { CountUp, Empty, ErrorBox, StatusBadge, useAction, useLoad, useUi } from '../components/ui';
import { BusinessLogo } from '../components/brand';
import { useApp } from '../context';
import { enumLabel, formatDateBn, formatDateLang, formatTimeLang, notificationLabel, useI18n, type TranslationKey } from '../i18n';
import { asRows, daysAgoISO, fmtMoney, fmtMoneyWhole, fmtNum, fmtPercent, nameOf, parseNum, todayISO, v } from '../utils';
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

/** First finite numeric field among aliases — aliases are NEVER summed.
 *  (Summing `pendingOrders` + `ordersByStatus.pending` double-counted the
 *  pending KPI: glance said 2, the card said 4.) */
const numField = (row: Row | null | undefined, ...keys: string[]): number | undefined => {
  const raw = v(row, ...keys);
  if (raw === undefined || raw === null || raw === '') return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
};

export interface ChartPoint { label: string; axis: string; value: number; orders: number }

/**
 * Sales performance chart: gradient bars + area/line overlay, axis labels,
 * value labels and a hover tooltip. Renders for every shape of data —
 * a single point is one centred bar, and a truly-zero period still shows
 * axes, a baseline and an elegant empty message (never a blank void).
 */
function SalesChart({ points }: { points: ChartPoint[] }) {
  const { t } = useI18n();
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => { setHover(null); }, [points]);
  const n = points.length;
  const max = Math.max(...points.map((p) => p.value), 0);
  const peak = points.reduce((bi, p, i) => (p.value > (points[bi]?.value ?? -1) ? i : bi), 0);
  const W = 760, H = 286, padL = 72, padR = 16, top = 32, base = H - 38;
  const plotW = W - padL - padR;
  const slot = plotW / Math.max(n, 1);
  const cx = (i: number) => padL + slot * (i + 0.5);
  const barW = n <= 1 ? 88 : Math.max(3, Math.min(52, slot * 0.62));
  const y = (val: number) => (max > 0 ? base - (val / max) * (base - top) : base);
  const tickStep = Math.max(1, Math.ceil(n / 8));
  const hp = hover !== null ? points[hover] : null;
  const showAllLabels = n <= 12;

  return (
    <div className="chart-wrap dashx-chart">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none"
        role="img" aria-label={t('dashboard.chartLabel')}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const px = ((e.clientX - r.left) / r.width) * W;
          setHover(Math.max(0, Math.min(n - 1, Math.floor((px - padL) / slot))));
        }}>
        <defs>
          <linearGradient id="merqo-sales-bar" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--emerald-600)" />
            <stop offset="100%" stopColor="var(--emerald-900)" />
          </linearGradient>
          <linearGradient id="merqo-sales-bar-peak" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--gold-300)" />
            <stop offset="100%" stopColor="var(--gold-600)" />
          </linearGradient>
          <linearGradient id="merqo-sales-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.20" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0, 0.5, 1].map((f) => (
          <g key={f}>
            <line x1={padL} x2={W - padR} y1={y(max * f)} y2={y(max * f)}
              stroke="var(--border)" strokeWidth="1" strokeDasharray={f === 0 ? '' : '3 5'} />
            <text x={padL - 8} y={y(max * f) + 4} fontSize="11" fill="var(--muted)" textAnchor="end">
              {fmtMoneyWhole(max * f)}</text>
          </g>
        ))}
        {max > 0 && n > 1 && (
          <>
            <polygon fill="url(#merqo-sales-fill)"
              points={`${cx(0)},${base} ${points.map((p, i) => `${cx(i)},${y(p.value)}`).join(' ')} ${cx(n - 1)},${base}`} />
            <polyline fill="none" stroke="var(--emerald-700)" strokeWidth="2.5"
              strokeLinejoin="round" strokeLinecap="round" opacity="0.85"
              points={points.map((p, i) => `${cx(i)},${y(p.value)}`).join(' ')} />
          </>
        )}
        {points.map((p, i) => {
          const h = Math.max(p.value > 0 ? 3 : 0, base - y(p.value));
          const isPeak = max > 0 && i === peak;
          return (
            <g key={i}>
              {hover === i && (
                <rect x={padL + slot * i + 1} y={top - 8} width={Math.max(slot - 2, 2)}
                  height={base - top + 8} rx="6" fill="var(--gold-soft)" opacity="0.65" />)}
              <rect x={cx(i) - barW / 2} y={base - h} width={barW} height={h} rx="5"
                fill={isPeak ? 'url(#merqo-sales-bar-peak)' : 'url(#merqo-sales-bar)'}
                opacity={hover === null || hover === i ? 1 : 0.55}>
                <title>{`${p.label} — ${fmtMoney(p.value)}`}</title>
              </rect>
              {p.value > 0 && (showAllLabels || isPeak || hover === i) && (
                <text x={cx(i)} y={base - h - 8} fontSize="11" fontWeight="700"
                  fill={isPeak ? 'var(--gold-700)' : 'var(--emerald-800)'} textAnchor="middle">
                  {fmtMoneyWhole(p.value)}</text>)}
              {i % tickStep === 0 && (
                <text x={cx(i)} y={H - 12} fontSize="11" fill="var(--muted)" textAnchor="middle">
                  {p.axis}</text>)}
            </g>
          );
        })}
        <line x1={padL} x2={W - padR} y1={base} y2={base} stroke="var(--border-strong)" strokeWidth="1.5" />
      </svg>
      {max <= 0 && (
        <div className="dashx-chart-empty" role="status">
          <BarChart3 size={26} color="var(--gold-600)" />
          <div>{t('dashboard.noDeliveredSales')}</div>
        </div>
      )}
      {hp && hover !== null && max > 0 && (
        <div className="card dashx-chart-tip"
          style={{ left: `${Math.min(88, Math.max(12, (cx(hover) / W) * 100))}%` }}>
          <div className="small muted">{hp.label}</div>
          <div className="money dashx-chart-tip-val">{fmtMoney(hp.value)}</div>
          {hp.orders > 0 && (
            <div className="small muted">
              {t('dashboard.deliveredOrdersCount', { count: fmtNum(hp.orders) })}</div>)}
        </div>
      )}
    </div>
  );
}

function SkeletonDashboard() {
  const { t } = useI18n();
  return (
    <div aria-label={t('dashboard.loading')} aria-busy="true">
      <div className="card dash-snapshot"><div className="skeleton" style={{ height: 118 }} /></div>
      <div className="kpis kpis-5">
        {Array.from({ length: 10 }).map((_, i) => (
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

export interface GoalDay { date: string; daily: number; cumulative: number }

/**
 * Cumulative month-to-date bars against the straight-line target pace.
 * Bars are cumulative (same axis as the pace line), so "ahead / behind
 * pace" reads at a glance; the gold dot marks the projected month-end.
 */
function GoalChart({ days, target, revenue, projected }: {
  days: GoalDay[]; target: number; revenue: number; projected: number;
}) {
  const { lang } = useI18n();
  const now = new Date();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const elapsed = days.filter((d) => d.date <= todayISO());
  const lastCum = elapsed.length ? elapsed[elapsed.length - 1].cumulative : revenue;
  const maxY = Math.max(target, lastCum, revenue, projected, 1);
  const W = 340, H = 138, padL = 8, padR = 8, top = 14, base = H - 22;
  const slot = (W - padL - padR) / daysInMonth;
  const cx = (day: number) => padL + slot * (day - 0.5);
  const y = (val: number) => base - (val / maxY) * (base - top);
  const barW = Math.max(2.5, Math.min(13, slot * 0.68));
  const today = now.getDate();
  // One bar per elapsed day: cumulative carried forward over days with
  // no delivered sales, so the staircase is continuous (contract
  // monthlyDaily may only list days that had sales).
  const byDay = new Map(elapsed.map((d) => [Number(d.date.slice(8, 10)), d]));
  let carried = 0;
  const bars: GoalDay[] = Array.from({ length: today }, (_, i) => {
    const hit = byDay.get(i + 1);
    if (hit) carried = Math.max(carried, hit.cumulative);
    return hit ?? {
      date: `${todayISO().slice(0, 8)}${String(i + 1).padStart(2, '0')}`,
      daily: 0, cumulative: carried,
    };
  }).filter((d) => d.cumulative > 0 || byDay.size > 0);
  if (!bars.length && revenue > 0)
    bars.push({ date: todayISO(), daily: revenue, cumulative: revenue });
  return (
    <div className="dashx-goal-chart">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img"
        aria-label={formatDateLang(lang, todayISO())}>
        <defs>
          <linearGradient id="merqo-goal-bar" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--emerald-600)" />
            <stop offset="100%" stopColor="var(--emerald-900)" />
          </linearGradient>
          <linearGradient id="merqo-goal-bar-today" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--gold-300)" />
            <stop offset="100%" stopColor="var(--gold-600)" />
          </linearGradient>
        </defs>
        {[0.5, 1].map((f) => (
          <line key={f} x1={padL} x2={W - padR} y1={y(maxY * f)} y2={y(maxY * f)}
            stroke="var(--border)" strokeWidth="1" strokeDasharray="3 5" />
        ))}
        {bars.map((d) => {
          const day = Math.min(daysInMonth, Math.max(1, Number(d.date.slice(8, 10)) || today));
          const h = Math.max(d.cumulative > 0 ? 3 : 0, base - y(d.cumulative));
          return (
            <rect key={d.date} x={cx(day) - barW / 2} y={base - h} width={barW} height={h} rx="3"
              fill={day === today ? 'url(#merqo-goal-bar-today)' : 'url(#merqo-goal-bar)'}>
              <title>{`${formatDateLang(lang, d.date)} — ${fmtMoney(d.cumulative)}`}</title>
            </rect>
          );
        })}
        {target > 0 && (
          <line x1={cx(1)} x2={cx(daysInMonth)} y1={y(target / daysInMonth)} y2={y(target)}
            stroke="var(--gold-600)" strokeWidth="2" strokeDasharray="5 4" strokeLinecap="round" />
        )}
        {projected > 0 && (
          <circle cx={cx(daysInMonth)} cy={y(projected)} r="4.5" fill="var(--surface)"
            stroke="var(--gold-600)" strokeWidth="2.5">
            <title>{fmtMoney(projected)}</title>
          </circle>
        )}
        <line x1={padL} x2={W - padR} y1={base} y2={base} stroke="var(--border-strong)" strokeWidth="1.5" />
        {[1, Math.ceil(daysInMonth / 2), daysInMonth].map((d) => (
          <text key={d} x={cx(d)} y={H - 6} fontSize="10.5" fill="var(--muted)" textAnchor="middle">
            {fmtNum(d)}</text>
        ))}
      </svg>
    </div>
  );
}

/**
 * Monthly sales goal. Target lives in settings
 * (monthlySalesTargetPaisa, editable here + in Settings; read-only in
 * demo). If an older core rejects the setting, the target is kept on
 * this PC (localStorage) and the toast says so — never silently fake.
 * The card always fills its row: cumulative-vs-pace chart, projected
 * month-end and the per-day amount still needed.
 * NOTE(i18n): no keys yet for "projected" / "needed per day" — reusing
 * dashboard.periodTotal / dashboard.dailyAverage (closest existing).
 */
function GoalWidget({ target, revenue, locked, onSaved, days, projected, remainingPerDay }: {
  target: number; revenue: number; locked: boolean; onSaved: () => void;
  days: GoalDay[]; projected?: number; remainingPerDay?: number;
}) {
  const { t } = useI18n();
  const { toast } = useUi();
  const { run, busy } = useAction();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const pctDone = target > 0 ? Math.min(100, (revenue / target) * 100) : 0;
  const now = new Date();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysLeft = daysInMonth - now.getDate();
  const projectedVal = projected !== undefined && projected > 0 ? projected
    : revenue > 0 ? Math.round((revenue / now.getDate()) * daysInMonth) : 0;
  const perDayVal = remainingPerDay !== undefined ? remainingPerDay
    : target > revenue ? Math.ceil((target - revenue) / (daysLeft + 1)) : 0;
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
    <div className="card dash-card dash-goal dashx-goal">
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
            <span className="badge gold num">{fmtPercent(pctDone, { decimals: pctDone >= 10 ? 0 : 1 })}</span>
          </div>
          <div className="progress gold dash-goal-bar" role="progressbar"
            aria-valuenow={Math.round(pctDone)} aria-valuemin={0} aria-valuemax={100}
            aria-label={t('dashboard.monthlyGoal')}>
            <span style={{ width: `${pctDone}%` }} />
          </div>
        </>
      ) : (
        <div className="dashx-goal-notarget">
          <span className="dash-goal-revenue money">{fmtMoney(revenue)}</span>
          <span className="small muted">{t('dashboard.goalNoTarget')}
            {locked ? ` ${t('demo.disabled')}` : ''}</span>
        </div>
      )}
      <GoalChart days={days} target={target} revenue={revenue} projected={projectedVal} />
      <div className="dashx-goal-stats">
        <div className="dashx-goal-stat">
          <span className="dashx-goal-stat-val money">{fmtMoneyWhole(projectedVal)}</span>
          <span className="dashx-goal-stat-lbl">{t('dashboard.projectedTotal')}</span>
        </div>
        <div className="dashx-goal-stat">
          <span className="dashx-goal-stat-val money">
            {fmtMoneyWhole(target > 0 ? perDayVal : (now.getDate() > 0 ? revenue / now.getDate() : 0))}</span>
          <span className="dashx-goal-stat-lbl">{t('dashboard.neededPerDay')}</span>
        </div>
      </div>
      <div className="dash-goal-foot small muted">
        <span>{target > 0
          ? (revenue >= target
            ? t('dashboard.goalReached')
            : t('dashboard.goalRemaining', { amount: fmtMoney(target - revenue) }))
          : t('dashboard.monthlyGoal')}</span>
        <span className="grow" />
        <span>{t('dashboard.goalDaysLeft', { count: daysLeft })}</span>
      </div>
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
  // Widget data, all defensive: prefer the core contract fields on
  // dashboard.summary (hourlySeries / monthlyDaily / courierCodItems /
  // topChannel / ordersCreated / deliveredInPeriod / pendingNow /
  // processingNow); otherwise derive from existing endpoints. Every call
  // is best-effort — a missing permission hides that widget's rows,
  // never breaks the dashboard.
  const monthFrom = `${todayISO().slice(0, 8)}01`;
  const extras = useLoad<Row>(async () => {
    const grab = (fn: () => Promise<any>) => fn().catch(() => null);
    const [month, settings, products, top, cod] = await Promise.all([
      grab(() => call('dashboard.summary', { from: monthFrom, to: todayISO() })),
      grab(() => call('settings.get', {})),
      grab(() => call('products.list', { limit: 300 })),
      grab(() => call('reports.run', { name: 'sales-by-product', from, to })),
      grab(() => call('reports.run', { name: 'courier-pending', from: daysAgoISO(365), to: todayISO() })),
    ]);
    return { month, settings, products: asRows(products),
      top: asRows(top?.rows ?? top), cod: asRows(cod?.rows ?? cod) };
  }, [from, to]);
  const ex = extras.data;

  // --- KPI figures: ONE extraction, shared by the glance strip and the
  // breakdown cards, so the two can never disagree. Semantics:
  // ordersCreated / deliveredInPeriod are period figures; pendingNow /
  // processingNow are the current queue. Legacy aliases are fallbacks
  // only (first defined wins — never summed). ---
  const fig = useMemo(() => {
    const byStatus: Row = v(data, 'ordersByStatus', 'orderCounts', 'statusCounts') ?? {};
    const pick = (...ks: string[]) => numField(data, ...ks) ?? 0;
    const statusSum = (...ks: string[]) => ks.reduce((sum, k) => sum + (numField(byStatus, k) ?? 0), 0);
    const codItems: Row[] = Array.isArray(data?.courierCodItems) ? data.courierCodItems : [];
    const codItemsTotal = codItems.reduce(
      (sum, r) => sum + (numField(r, 'codDuePaisa', 'outstandingPaisa', 'outstanding_paisa') ?? 0), 0);
    return {
      revenue: pick('revenuePaisa', 'totalRevenuePaisa', 'totalSalesPaisa', 'revenue', 'salesPaisa'),
      ordersCreated: numField(data, 'ordersCreated', 'totalOrders', 'orders')
        ?? statusSum('pending', 'confirmed', 'processing', 'ready_to_ship', 'shipped',
          'in_transit', 'delivered', 'cancelled', 'returned'),
      delivered: numField(data, 'deliveredInPeriod', 'deliveredOrders', 'delivered') ?? 0,
      pending: numField(data, 'pendingNow', 'pendingOrders') ?? numField(byStatus, 'pending') ?? 0,
      processing: numField(data, 'processingNow', 'processingOrders')
        ?? statusSum('confirmed', 'processing', 'ready_to_ship'),
      cancelled: numField(data, 'cancelledOrders', 'cancelled') ?? numField(byStatus, 'cancelled') ?? 0,
      returned: numField(data, 'returnedOrders', 'returned') ?? numField(byStatus, 'returned') ?? 0,
      expenses: pick('expensesPaisa', 'totalExpensesPaisa', 'expenses'),
      cogs: pick('cogsPaisa', 'cogs'),
      gross: pick('grossProfitPaisa', 'grossProfit'),
      net: pick('netProfitPaisa', 'netProfit'),
      totalProducts: pick('totalProducts', 'products'),
      low: pick('lowStock'), out: pick('outOfStock'),
      courierPending: numField(data, 'courierPendingPaisa', 'courierPending') ?? codItemsTotal,
      customerDue: pick('customerDuePaisa', 'customerDue'),
      supplierDue: pick('supplierDuePaisa', 'supplierDue'),
    };
  }, [data]);

  // Glance = the 6 key figures for the selected period (Today by
  // default). Breakdown cards below show the rest — no exact repeats,
  // total revenue appears once, prominently, here.
  // NOTE(i18n): no "orders created" / "pending now" keys yet — labels
  // reuse totalOrders/pendingOrders with inPeriod/awaitingConfirmation
  // sub-lines carrying the semantics.
  const glance = useMemo(() => {
    const money = (n: number) => ({ raw: n, fmt: (x: number) => fmtMoney(Math.round(x)) });
    const count = (n: number) => ({ raw: n, fmt: (x: number) => fmtNum(Math.round(x)) });
    const netMargin = pct(Math.abs(fig.net), fig.revenue, true);
    return [
      { icon: Banknote, hero: true, label: t('dashboard.totalRevenue'), ...money(fig.revenue),
        sub: fig.delivered ? t('dashboard.fromDelivered', { count: fmtNum(fig.delivered) })
          : t('dashboard.noDelivered') },
      { icon: ShoppingBag, hero: false, label: t('dashboard.totalOrders'), ...count(fig.ordersCreated),
        sub: t('dashboard.inPeriod') },
      { icon: PackageCheck, hero: false, label: t('dashboard.deliveredOrders'), ...count(fig.delivered),
        sub: t('dashboard.inPeriod') },
      { icon: Clock, hero: false, label: t('dashboard.pendingOrders'), ...count(fig.pending),
        sub: t('dashboard.awaitingConfirmation') },
      { icon: Truck, hero: false, label: t('dashboard.courierPending'), ...money(fig.courierPending),
        sub: t('dashboard.awaitingSettlement') },
      { icon: Wallet, hero: false, label: t('dashboard.netProfit'), ...money(fig.net),
        sub: netMargin ? t('dashboard.netMargin', { pct: netMargin }) : t('dashboard.afterExpenses') },
    ];
  }, [fig, t]);

  const kpis = useMemo(() => {
    const share = (n: number) => pct(n, fig.ordersCreated, true);
    const margin = (n: number) => pct(Math.abs(n), fig.revenue, true);
    const money = (n: number) => ({ raw: n, fmt: (x: number) => fmtMoney(Math.round(x)) });
    const count = (n: number) => ({ raw: n, fmt: (x: number) => fmtNum(Math.round(x)) });
    return [
      { icon: ClipboardList, tone: 'info', label: t('dashboard.processingOrders'),
        val: fmtNum(fig.processing), ...count(fig.processing), sub: t('dashboard.confirmedToShip') },
      { icon: PackageX, tone: 'danger', label: t('dashboard.cancelledOrders'),
        val: fmtNum(fig.cancelled), ...count(fig.cancelled),
        sub: share(fig.cancelled) ? t('dashboard.ofAllOrders', { pct: share(fig.cancelled)! }) : t('dashboard.inPeriod') },
      { icon: RotateCcw, tone: 'warn', label: t('dashboard.returnedOrders'),
        val: fmtNum(fig.returned), ...count(fig.returned),
        sub: share(fig.returned) ? t('dashboard.ofAllOrders', { pct: share(fig.returned)! }) : t('dashboard.inPeriod') },
      { icon: Boxes, label: t('dashboard.totalProducts'),
        val: fmtNum(fig.totalProducts), ...count(fig.totalProducts),
        sub: fig.low + fig.out > 0 ? t('dashboard.needRestocking', { count: fmtNum(fig.low + fig.out) })
          : t('dashboard.stockHealthy') },
      { icon: AlertTriangle, tone: fig.out > 0 ? 'danger' : 'warn', label: t('dashboard.lowOutOfStock'),
        val: `${fmtNum(fig.low)} / ${fmtNum(fig.out)}`,
        sub: fig.out > 0 ? t('dashboard.outNeedAction') : fig.low > 0 ? t('dashboard.atOrBelowMin')
          : t('dashboard.nothingLow') },
      { icon: Receipt, tone: 'warn', label: t('dashboard.totalExpenses'),
        val: fmtMoney(fig.expenses), money: true, ...money(fig.expenses),
        sub: pct(fig.expenses, fig.revenue) ? t('dashboard.ofRevenue', { pct: pct(fig.expenses, fig.revenue)! })
          : t('dashboard.inPeriod') },
      { icon: Package, label: t('dashboard.cogs'),
        val: fmtMoney(fig.cogs), money: true, ...money(fig.cogs),
        sub: pct(fig.cogs, fig.revenue) ? t('dashboard.ofRevenue', { pct: pct(fig.cogs, fig.revenue)! })
          : t('dashboard.revenueMinusCogs') },
      { icon: TrendingUp, label: t('dashboard.grossProfit'),
        val: fmtMoney(fig.gross), money: true, ...money(fig.gross),
        sub: margin(fig.gross) ? t('dashboard.grossMargin', { pct: margin(fig.gross)! })
          : t('dashboard.revenueMinusCogs'),
        delta: fig.revenue > 0 ? (fig.gross >= 0 ? 'up' : 'down') : undefined },
      { icon: UserRound, tone: 'warn', label: t('dashboard.customerDue'),
        val: fmtMoney(fig.customerDue), money: true, ...money(fig.customerDue),
        sub: t('dashboard.unpaidOpenOrders') },
      { icon: HandCoins, tone: 'warn', label: t('dashboard.supplierDue'),
        val: fmtMoney(fig.supplierDue), money: true, ...money(fig.supplierDue),
        sub: t('dashboard.unpaidPurchases') },
    ] as { icon: typeof Boxes; tone?: string; label: string; val: string; sub: string; money?: boolean;
      delta?: string; raw?: number; fmt?: (n: number) => string }[];
  }, [fig, t]);

  // --- Sales chart series: single day -> hourly bars (contract
  // hourlySeries, filled to 24h); multi-day -> daily bars (missing days
  // filled with zero). Fallbacks keep the chart non-empty on an older
  // core: hourly missing/zero but daily present -> daily bar(s). ---
  const chart = useMemo((): { points: ChartPoint[]; mode: 'hour' | 'day' } => {
    const hourAxis = (h: number) => (lang === 'bn'
      ? `${fmtNum(h % 12 === 0 ? 12 : h % 12)}টা ${h < 4 ? 'রাত' : h < 12 ? 'সকাল' : h < 16 ? 'দুপুর' : h < 19 ? 'বিকেল' : 'রাত'}`
      : `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`);
    const hourlyRaw: Row[] = Array.isArray(data?.hourlySeries) ? data.hourlySeries : [];
    const byHour = new Map<number, Row>();
    for (const r of hourlyRaw) {
      const h = numField(r, 'hour');
      if (h !== undefined && h >= 0 && h <= 23) byHour.set(Math.floor(h), r);
    }
    const hourly: ChartPoint[] = byHour.size
      ? Array.from({ length: 24 }, (_, h) => {
          const r = byHour.get(h);
          return {
            label: formatTimeLang(lang, new Date(2026, 0, 1, h)),
            axis: hourAxis(h),
            value: numField(r, 'revenuePaisa', 'salesPaisa', 'revenue', 'sales') ?? 0,
            orders: numField(r, 'orders') ?? 0,
          };
        })
      : hourlyRaw.map((r) => ({
          label: String(v(r, 'label') ?? '—'), axis: String(v(r, 'label') ?? ''),
          value: numField(r, 'revenuePaisa', 'salesPaisa', 'revenue', 'sales') ?? 0,
          orders: numField(r, 'orders') ?? 0,
        }));
    const dailyRaw: Row[] = Array.isArray(data?.dailySeries) ? data.dailySeries : [];
    const byDate = new Map<string, Row>();
    for (const r of dailyRaw) {
      const d = String(v(r, 'date', 'day') ?? '').slice(0, 10);
      if (d) byDate.set(d, r);
    }
    const dayPoint = (d: string): ChartPoint => {
      const r = byDate.get(d);
      return {
        label: formatDateLang(lang, d),
        axis: formatDateLang(lang, d, { dateFormat: 'DD MMM' }),
        value: numField(r, 'revenuePaisa', 'salesPaisa', 'revenue', 'sales') ?? 0,
        orders: numField(r, 'orders') ?? 0,
      };
    };
    const spanDays = Math.round(
      (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
    let daily: ChartPoint[];
    if (spanDays >= 1 && spanDays <= 62) {
      daily = Array.from({ length: spanDays }, (_, i) => {
        const d = new Date(Date.parse(`${from}T00:00:00Z`) + i * 86400000);
        return dayPoint(d.toISOString().slice(0, 10));
      });
    } else {
      daily = [...byDate.keys()].sort().map(dayPoint);
    }
    const hourlyTotal = hourly.reduce((sum, p) => sum + p.value, 0);
    const dailyTotal = daily.reduce((sum, p) => sum + p.value, 0);
    if (from === to) {
      if (hourly.length && (hourlyTotal > 0 || dailyTotal <= 0)) return { points: hourly, mode: 'hour' };
      if (daily.length) return { points: daily, mode: 'day' };
      return { points: Array.from({ length: 24 }, (_, h) => ({
        label: formatTimeLang(lang, new Date(2026, 0, 1, h)), axis: hourAxis(h), value: 0, orders: 0,
      })), mode: 'hour' };
    }
    if (daily.length) return { points: daily, mode: 'day' };
    return { points: hourly, mode: 'hour' };
  }, [data, from, to, lang]);
  const chartTotal = chart.points.reduce((sum, p) => sum + p.value, 0);
  const chartPeak = chart.points.reduce((m, p) => Math.max(m, p.value), 0);
  const chartOrders = chart.points.reduce((sum, p) => sum + p.orders, 0);

  // Greeting/subtitle use the BUSINESS name (demo: Nokshi Online Shop),
  // never the software identity. Source: dashboard data's business.name,
  // then settings/status; the demo/your-business label is fallback only.
  const dataBizName = typeof data?.business === 'string'
    ? data.business.trim() : nameOf(data?.business, '').trim();
  const bizName = dataBizName
    || String(v(ex?.settings, 'businessName') ?? '').trim()
    || nameOf(status.business, '')
    || (demo ? 'Nokshi Online Shop' : t('about.yourBusiness'));
  const userName = demo ? t('demo.viewer') : nameOf(me, String(me.username ?? ''));
  const hour = now.getHours();
  const greeting = t(hour >= 5 && hour < 12 ? 'dashboard.greetingMorning'
    : hour >= 12 && hour < 17 ? 'dashboard.greetingAfternoon'
    : hour >= 17 && hour < 21 ? 'dashboard.greetingEvening' : 'dashboard.greetingNight');
  // --- Widget derivations (defensive over core fields) ---
  const monthRevenue = numField(data, 'monthRevenuePaisa')
    ?? numField(ex?.month, 'totalRevenuePaisa', 'revenuePaisa') ?? 0;
  const storedTarget = (() => {
    try { return Number(localStorage.getItem('merqo.monthlyTargetPaisa')) || 0; } catch { return 0; }
  })();
  const goalTarget = numField(ex?.settings, 'monthlySalesTargetPaisa', 'monthlyTargetPaisa')
    ?? numField(data, 'monthlyTargetPaisa', 'monthlySalesTargetPaisa') ?? storedTarget;
  const goalDays = useMemo((): GoalDay[] => {
    const raw: Row[] = (Array.isArray(data?.monthlyDaily) && data.monthlyDaily.length
      ? data.monthlyDaily
      : Array.isArray(ex?.month?.monthlyDaily) ? ex.month.monthlyDaily : []);
    if (raw.length) {
      let running = 0;
      return raw.map((r) => {
        const daily = numField(r, 'revenuePaisa', 'salesPaisa', 'revenue') ?? 0;
        running += daily;
        return {
          date: String(v(r, 'date', 'day') ?? '').slice(0, 10), daily,
          cumulative: numField(r, 'cumulativePaisa', 'cumulative') ?? running,
        };
      }).filter((d) => d.date);
    }
    // Fallback: cumulative from the month summary's dailySeries.
    const series: Row[] = Array.isArray(ex?.month?.dailySeries) ? ex.month.dailySeries : [];
    let running = 0;
    return series.map((r) => {
      const daily = numField(r, 'revenuePaisa', 'salesPaisa', 'revenue') ?? 0;
      running += daily;
      return { date: String(v(r, 'date', 'day') ?? '').slice(0, 10), daily, cumulative: running };
    }).filter((d) => d.date);
  }, [data, ex]);
  const goalProjected = numField(data, 'monthlyProjectedPaisa')
    ?? numField(ex?.month, 'monthlyProjectedPaisa');
  const goalRemainingPerDay = numField(data, 'monthlyRemainingPerDayPaisa')
    ?? numField(ex?.month, 'monthlyRemainingPerDayPaisa');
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
  // Courier COD: contract courierCodItems first (codDuePaisa), then the
  // older row shapes / courier-pending report.
  const codAmount = (r: Row) => numField(r, 'codDuePaisa', 'outstanding_paisa',
    'outstandingPaisa', 'codAmountPaisa', 'cod_amount_paisa');
  const codSource: Row[] = Array.isArray(data?.courierCodItems) && data.courierCodItems.length
    ? data.courierCodItems
    : Array.isArray(data?.courierCodRows) ? data.courierCodRows : (ex?.cod ?? []);
  const codPositive = codSource.filter((r) => (codAmount(r) ?? 0) > 0)
    .sort((a, b) => (codAmount(b) ?? 0) - (codAmount(a) ?? 0));
  const codRows: Row[] = (codPositive.length ? codPositive : codSource).slice(0, 5);
  // Top channel: contract object {channel, orders, revenuePaisa};
  // a legacy plain string still works. Never render the object itself.
  const topChannel = useMemo(() => {
    const raw = data?.topChannel;
    if (!raw) return null;
    const channel = typeof raw === 'object' ? String(v(raw, 'channel', 'name') ?? '') : String(raw);
    if (!channel) return null;
    const known = ['facebook', 'whatsapp', 'instagram', 'phone', 'website', 'shop', 'pos', 'other'];
    const label = known.includes(channel.toLowerCase())
      ? t(`channel.${channel.toLowerCase()}` as TranslationKey)
      : enumLabel(lang, channel);
    return {
      label,
      orders: typeof raw === 'object' ? numField(raw, 'orders') : undefined,
      revenue: typeof raw === 'object' ? numField(raw, 'revenuePaisa', 'revenue') : undefined,
    };
  }, [data, lang, t]);
  const followupsDue = Number(data?.followupsDue ?? 0) || 0;
  const followupsOverdue = Number(data?.followupsOverdue ?? 0) || 0;
  // NOTE(i18n): dashboard.followupsDue is "{count} follow-up(s) due" with
  // no ".one" singular — resolve the "(s)" here until the key is split.
  const followupsLabel = t(followupsDue === 1 ? 'dashboard.followupsDueOne' : 'dashboard.followupsDue', { count: fmtNum(followupsDue) }).replace('(s)', 's');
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
          {/* Glance: 6 key figures for the selected period (Today by
              default), from the same `fig` extraction as the cards. */}
          <section className="card dash-snapshot dashx-glance" aria-label={t('dashboard.todaySnapshot')}>
            <h3 className="dash-snapshot-title"><Clock size={16} />
              {preset === 'today' ? t('dashboard.todaySnapshot')
                : t(PRESETS.find((p) => p.key === preset)?.labelKey ?? 'dashboard.todaySnapshot')}
            </h3>
            <div className="dash-snapshot-grid dashx-glance-grid">
              {glance.map((g) => (
                <div className={`dash-snapshot-stat dashx-glance-stat${g.hero ? ' dashx-glance-hero' : ''}`}
                  key={g.label}>
                  <span className="dashx-glance-valrow">
                    <g.icon size={16} />
                    <span className="dash-snapshot-val money">
                      <CountUp value={g.raw} format={g.fmt} /></span>
                  </span>
                  <span className="dash-snapshot-lbl">{g.label}</span>
                  <span className="dashx-glance-sub">{g.sub}</span>
                </div>))}
            </div>
          </section>

          {/* Breakdown cards: everything the glance does not already show. */}
          <div className="dashx-kpis-wrap">
            <div className="kpis dashx-kpis">{kpis.map((k) => (
              <div className="kpi" key={k.label}>
                <div className={`ic${k.tone ? ` ${k.tone}` : ''}`}><k.icon size={19} /></div>
                <div className={`val${k.money ? ' money' : ' num'}`}>
                  {k.raw !== undefined && k.fmt ? <CountUp value={k.raw} format={k.fmt} /> : k.val}</div>
                <div className="lbl">{k.label}</div>
                <div className={k.delta ? `stat-delta ${k.delta}` : 'small muted'} title={k.sub}
                  style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{k.sub}</div>
              </div>))}
            </div>
          </div>

          {quickActions.length > 0 && (
            <div className="dashx-quick-wrap">
              <div className="section-title dashx-quick-title">{t('dashboard.quickActions')}</div>
              <div className="dashx-quick">
                <button className="btn gold dashx-quick-btn" disabled={locked}
                    title={locked ? t('demo.disabled') : undefined}
                    onClick={() => nav('orders')}>
                    <Plus size={15} />
                    <span className="dashx-quick-label">{t('orders.new')}</span>
                  </button>
                {quickActions.map((a) => (
                  <button key={a.key} className="btn outline hover-lift dashx-quick-btn"
                    onClick={() => nav(a.key)}>
                    <a.icon size={15} />
                    <span className="dashx-quick-label">{t(a.labelKey)}</span>
                    <ArrowUpRight size={14} />
                  </button>
                ))}
              </div>
            </div>
          )}

          {(followupsDue > 0 || topChannel) && (
            <div className="banner dashx-banner">
              {followupsDue > 0 && (
                <button className="btn sm outline dashx-banner-btn" onClick={() => nav('followups')}>
                  <CalendarClock size={14} /> {followupsLabel}
                  {followupsOverdue > 0 &&
                    ` (${t('dashboard.followupsOverdue', { count: fmtNum(followupsOverdue) })})`}
                </button>)}
              {topChannel && (
                <span className="chip dashx-channel-chip">
                  {t('dashboard.topChannel', { channel: topChannel.label })}
                  {topChannel.orders !== undefined &&
                    ` · ${t('dashboard.deliveredOrdersCount', { count: fmtNum(topChannel.orders) })}`}
                  {topChannel.revenue !== undefined && ` · ${fmtMoney(topChannel.revenue)}`}
                </span>)}
            </div>)}

          <div className="grid dash-grid-3 dash-row">
            <GoalWidget target={goalTarget} revenue={monthRevenue} locked={locked}
              days={goalDays} projected={goalProjected} remainingPerDay={goalRemainingPerDay}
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
              <div className="dash-cod-total money">{fmtMoney(fig.courierPending)}</div>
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
                      {fmtMoney(v(r, 'codDuePaisa', 'outstanding_paisa', 'outstandingPaisa',
                        'codAmountPaisa', 'cod_amount_paisa'))}</span>
                  </div>))}</div>)}
            </div>
          </div>

          <div className="grid cols2 dash-row">
            <div className="card chart-card dash-card">
              <div className="card-head">
                <div className="grow">
                  <h3>{t('dashboard.salesPerformance')}</h3>
                  {/* NOTE(i18n): no "delivered revenue by hour" key yet. */}
                  <div className="small muted">{t(chart.mode === 'hour' ? 'dashboard.deliveredRevenueByHour' : 'dashboard.deliveredRevenueByDay')}</div>
                </div>
                <div className="chart-stats">
                  <div><div className="small muted">{t('dashboard.periodTotal')}</div>
                    <div className="money">{fmtMoneyWhole(chartTotal)}</div></div>
                  <div><div className="small muted">{t(chart.mode === 'hour' ? 'dashboard.bestHour' : 'dashboard.bestDay')}</div>
                    <div className="money">{fmtMoneyWhole(chartPeak)}</div></div>
                  {chart.mode === 'day'
                    ? <div><div className="small muted">{t('dashboard.dailyAverage')}</div>
                        <div className="money">
                          {fmtMoneyWhole(chart.points.length ? chartTotal / chart.points.length : 0)}</div></div>
                    : <div><div className="small muted">{t('dashboard.deliveredOrders')}</div>
                        <div className="money num">{fmtNum(chartOrders)}</div></div>}
                </div>
              </div>
              <div className="chart-legend">
                <span className="legend-item"><span className="legend-swatch" style={{ background: 'var(--accent)' }} /> {t('dashboard.deliveredRevenue')}</span>
                {chart.points.length >= 4 && (() => {
                  const vals = chart.points.map((pt) => pt.value);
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
              <SalesChart points={chart.points} />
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
