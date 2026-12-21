import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronRight, HelpCircle, Inbox, Rows3, Search, X } from 'lucide-react';
import { isDemoError } from '../api';
import { statusLabel, useI18n } from '../i18n';

/* ---------- Toasts + confirm ---------- */
interface Toast { id: number; kind: 'ok' | 'error'; msg: string; action?: { label: string; onClick: () => void } }
interface ConfirmReq { title: string; body: string; danger?: boolean; okLabel?: string; resolve: (b: boolean) => void }
const UiCtx = createContext<{
  toast: (msg: string, kind?: 'ok' | 'error', action?: { label: string; onClick: () => void }) => void;
  confirm: (title: string, body: string, opts?: { danger?: boolean; okLabel?: string }) => Promise<boolean>;
}>({ toast: () => {}, confirm: async () => false });
export const useUi = () => useContext(UiCtx);

export function UiProvider({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [req, setReq] = useState<ConfirmReq | null>(null);
  const seq = useRef(0);
  const toast = useCallback((msg: string, kind: 'ok' | 'error' = 'ok',
    action?: { label: string; onClick: () => void }) => {
    const id = ++seq.current;
    setToasts((t) => [...t, { id, kind, msg, action }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)),
      action ? 8000 : kind === 'error' ? 7000 : 3800);
  }, []);
  const dismiss = useCallback((id: number) =>
    setToasts((t) => t.filter((x) => x.id !== id)), []);
  const confirm = useCallback((title: string, body: string, opts?: { danger?: boolean; okLabel?: string }) =>
    new Promise<boolean>((resolve) => setReq({ title, body, ...opts, resolve })), []);
  const done = (b: boolean) => { req?.resolve(b); setReq(null); };
  return (
    <UiCtx.Provider value={{ toast, confirm }}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((toastItem) => (
          <div key={toastItem.id} className={`toast ${toastItem.kind === 'error' ? 'error' : ''}`} role="status">
            <span className="toast-ic">
              {toastItem.kind === 'error' ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
            </span>
            <span className="toast-msg"><span>{toastItem.msg}</span>
              {toastItem.action && <span className="toast-action-row"><button className="toast-action" onClick={() => { toastItem.action!.onClick(); dismiss(toastItem.id); }}>{toastItem.action.label}</button></span>}
            </span>
            <button className="toast-close" onClick={() => dismiss(toastItem.id)} aria-label={t('common.dismiss')}>
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
      {req && (
        <Modal title={req.title} onClose={() => done(false)}
          icon={req.danger ? <AlertTriangle size={19} /> : <HelpCircle size={19} />}
          iconTone={req.danger ? 'danger' : undefined}
          footer={<>
            <button className="btn" onClick={() => done(false)}>{t('common.cancel')}</button>
            <button className={`btn ${req.danger ? 'danger' : 'primary'}`} onClick={() => done(true)}>{req.okLabel || t('common.confirm')}</button>
          </>}>
          <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{req.body}</p>
        </Modal>
      )}
    </UiCtx.Provider>
  );
}

/* ---------- Primitives ---------- */
export function Modal({ title, sub, icon, iconTone, onClose, children, footer, wide }: {
  title: string;
  /** Optional subtitle under the title. */
  sub?: string;
  /** Optional icon shown in a tinted chip in the header. */
  icon?: React.ReactNode;
  iconTone?: 'danger';
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  wide?: boolean;
}) {
  const { t } = useI18n();
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          {icon && <span className={`modal-ic ${iconTone ?? ''}`}>{icon}</span>}
          <div className="grow">
            <h2>{title}</h2>
            {sub && <p className="modal-sub">{sub}</p>}
          </div>
          <button className="icon-btn ghost" onClick={onClose} aria-label={t('common.close')}><X size={18} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({ label, children, error, hint, required }: {
  label: string;
  children: React.ReactNode;
  error?: string;
  /** Optional helper text under the control (hidden while an error shows). */
  hint?: string;
  required?: boolean;
}) {
  const showReq = required && !/\*\s*$/.test(label);
  return (
    <div className="field">
      <label>{label}{showReq && <span className="req" aria-hidden="true"> *</span>}</label>
      {children}
      {error
        ? <div className="field-err"><AlertTriangle size={12} /> {error}</div>
        : hint && <div className="field-hint">{hint}</div>}
    </div>
  );
}

export function Spinner() {
  const { t } = useI18n();
  return <div className="spinner" role="status" aria-label={t('common.loading')} />;
}

export function Empty({ msg, title, icon, action }: {
  /** Message line. Existing callers pass only this. */
  msg?: string;
  /** Optional heading above the message. */
  title?: string;
  /** Optional icon node; defaults to an inbox glyph. */
  icon?: React.ReactNode;
  /** Optional action node (e.g. a button) under the message. */
  action?: React.ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="empty empty-state">
      <div className="empty-ic">{icon ?? <Inbox size={30} />}</div>
      {title && <div className="empty-title">{title}</div>}
      <div className="empty-msg">{msg ?? t('common.nothingYet')}</div>
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}

export function ErrorBox({ msg, onRetry }: { msg: string; onRetry?: () => void }) {
  const { t } = useI18n();
  return (
    <div className="error-box" role="alert">
      <AlertTriangle size={17} />
      <span className="grow">{msg}</span>
      {onRetry && <button className="btn sm" onClick={onRetry}>{t('common.retry')}</button>}
    </div>
  );
}

export function StatusBadge({ status }: { status: any }) {
  const { lang } = useI18n();
  const s = String(status ?? '').toLowerCase();
  // DA-032: every workflow stage gets its own hue via data-status CSS in
  // styles.css (.badge[data-status=...]); `kind` is only the fallback tone
  // for statuses without a dedicated rule.
  const kind = ['delivered', 'paid', 'settled', 'active', 'collected', 'completed'].includes(s) ? 'ok'
    : ['cancelled', 'returned', 'failed', 'overdue', 'inactive'].includes(s) ? 'danger'
    : ['pending', 'partial', 'unpaid', 'unsettled'].includes(s) ? 'warn' : 'info';
  return <span className={`badge ${kind}`} data-status={s || undefined}>
    <span className="pill-dot" />{s ? statusLabel(lang, s) : '—'}</span>;
}

export function SearchInput({ value, onChange, placeholder, inputRef, kbdHint }: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  /** Optional keyboard hint chip shown inside the field, e.g. "Ctrl K". */
  kbdHint?: string;
}) {
  const { t } = useI18n();
  return (
    <div className="search">
      <Search size={16} />
      <input ref={inputRef} value={value} placeholder={placeholder ?? `${t('common.search')}…`}
        onChange={(e) => onChange(e.target.value)} />
      {kbdHint && <span className="kbd">{kbdHint}</span>}
    </div>
  );
}

export function PageHead({ title, sub, eyebrow, children }: {
  title: string;
  sub?: string;
  /** Optional small gold eyebrow label above the title. */
  eyebrow?: string;
  children?: React.ReactNode;
}) {
  const { t } = useI18n();
  const crumbs = eyebrow ? eyebrow.split('·').map((c) => c.trim()).filter(Boolean) : [];
  return (
    <div className="page-head">
      <div className="grow">
        {crumbs.length > 1
          ? <nav className="breadcrumbs" aria-label={t('common.breadcrumb')}>{crumbs.map((c, i) => (
              <span key={i} className="crumb">{i > 0 && <ChevronRight size={12} />}
                <span className={i === crumbs.length - 1 ? 'crumb-current' : ''}>{c}</span></span>))}
            </nav>
          : eyebrow && <div className="page-eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {children && <div className="page-actions">{children}</div>}
    </div>
  );
}

/** Async data hook: loading / error / reload. */
export function useLoad<T>(fn: () => Promise<T>, deps: any[] = []) {
  const { t } = useI18n();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn); fnRef.current = fn;
  const reload = useCallback(async () => {
    setLoading(true); setError(null);
    try { setData(await fnRef.current()); }
    catch (e: any) { setError(e?.message || t('common.somethingWrong')); }
    finally { setLoading(false); }
  }, [t]);
  useEffect(() => { reload(); }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error, loading, reload, setData };
}

/** Run an action, toast on error, return success. */
export function useAction() {
  const { toast } = useUi();
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (fn: () => Promise<any>, okMsg?: string): Promise<boolean> => {
    setBusy(true);
    try { await fn(); if (okMsg) toast(okMsg); return true; }
    catch (e: any) {
      toast(isDemoError(e) ? t('demo.readOnlyMsg') : (e?.message || t('common.actionFailed')), 'error');
      return false;
    }
    finally { setBusy(false); }
  }, [toast, t]);
  return { run, busy };
}

/* ---------- Polish round 2 helpers ---------- */

/** Focus + scroll to the first invalid control in the topmost modal / page. */
export function focusFirstError() {
  requestAnimationFrame(() => {
    const scope = document.querySelector('.overlay:last-of-type') ?? document;
    const el = scope.querySelector<HTMLElement>('[aria-invalid="true"], .field-err')
      ?.closest('.field')?.querySelector<HTMLElement>('input,select,textarea,button')
      ?? scope.querySelector<HTMLElement>('[aria-invalid="true"]');
    el?.focus({ preventScroll: false });
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });
}

/** Animated KPI count-up; instant under prefers-reduced-motion. */
export function CountUp({ value, format }: { value: number; format: (n: number) => string }) {
  const [shown, setShown] = useState(value);
  const prev = useRef(0);
  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !Number.isFinite(value)) { setShown(value); prev.current = value; return; }
    const from = prev.current; const to = value; const t0 = performance.now(); const dur = 750;
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.max(0, Math.min(1, (t - t0) / dur));
      const eased = 1 - Math.pow(1 - k, 3);
      setShown(from + (to - from) * eased);
      if (k < 1) raf = requestAnimationFrame(tick); else prev.current = to;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{format(shown)}</>;
}

export type Density = 'comfortable' | 'compact';
export function useDensity(): [Density, (d: Density) => void] {
  const [density, setDensityState] = useState<Density>(() =>
    localStorage.getItem('zorvian.density') === 'compact' ? 'compact' : 'comfortable');
  const setDensity = useCallback((d: Density) => {
    setDensityState(d); localStorage.setItem('zorvian.density', d);
    document.documentElement.dataset.density = d;
  }, []);
  useEffect(() => { document.documentElement.dataset.density = density; }, [density]);
  return [density, setDensity];
}

export function DensityToggle() {
  const [density, setDensity] = useDensity();
  const { t } = useI18n();
  return (
    <div className="tabs density-toggle" role="group" aria-label={t('common.density')} title={t('common.density')}>
      <span className="density-ic" aria-hidden="true"><Rows3 size={14} /></span>
      {(['comfortable', 'compact'] as Density[]).map((d) => (
        <button key={d} className={density === d ? 'active' : ''} aria-pressed={density === d}
          onClick={() => setDensity(d)}>{d === 'comfortable' ? t('common.comfortable') : t('common.compact')}</button>))}
    </div>
  );
}

/**
 * DA-054: table-shaped skeleton — header bar + rows of cell bars at real
 * row height, so list pages don't jump when data lands. `cols` matches the
 * page's column count when known.
 */
export function SkeletonRows({ rows = 6, cols = 5, label }: {
  rows?: number; cols?: number; label?: string;
}) {
  const { t } = useI18n();
  const widths = ['62%', '84%', '48%', '72%', '56%', '90%'];
  return (
    <div className="card skeleton-table" role="status"
      aria-label={label ?? t('common.loading')} aria-busy="true">
      <div className="skeleton-row skeleton-head" aria-hidden="true">
        {Array.from({ length: cols }).map((_, i) => (
          <span className="skeleton" key={i} style={{ width: widths[i % widths.length] }} />))}
      </div>
      {Array.from({ length: rows }).map((_, r) => (
        <div className="skeleton-row" key={r} aria-hidden="true">
          {Array.from({ length: cols }).map((_, i) => (
            <span className="skeleton" key={i}
              style={{ width: widths[(i + r) % widths.length] }} />))}
        </div>))}
    </div>
  );
}

/** KPI-shaped skeleton: icon chip + value + label at real KPI height. */
export function SkeletonKpis({ count = 4, label }: { count?: number; label?: string }) {
  const { t } = useI18n();
  return (
    <div className="kpis" role="status" aria-label={label ?? t('common.loading')} aria-busy="true">
      {Array.from({ length: count }).map((_, i) => (
        <div className="kpi skeleton-kpi" key={i} aria-hidden="true">
          <span className="skeleton skeleton-kpi-ic" />
          <span className="skeleton skeleton-kpi-val" />
          <span className="skeleton skeleton-kpi-lbl" />
        </div>))}
    </div>
  );
}

/** Centred spinner + label for pages without a shaped skeleton yet. */
export function LoadingState({ label }: { label?: string }) {
  const { t } = useI18n();
  return (
    <div className="card loading-state" role="status" aria-busy="true">
      <Spinner />
      <div className="muted small">{label ?? t('common.loading')}</div>
    </div>
  );
}
