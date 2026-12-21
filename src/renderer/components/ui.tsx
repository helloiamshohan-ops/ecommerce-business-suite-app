import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Inbox, Search, X } from 'lucide-react';
import { titleCase } from '../utils';

/* ---------- Toasts + confirm ---------- */
interface Toast { id: number; kind: 'ok' | 'error'; msg: string }
interface ConfirmReq { title: string; body: string; danger?: boolean; okLabel?: string; resolve: (b: boolean) => void }
const UiCtx = createContext<{
  toast: (msg: string, kind?: 'ok' | 'error') => void;
  confirm: (title: string, body: string, opts?: { danger?: boolean; okLabel?: string }) => Promise<boolean>;
}>({ toast: () => {}, confirm: async () => false });
export const useUi = () => useContext(UiCtx);

export function UiProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [req, setReq] = useState<ConfirmReq | null>(null);
  const seq = useRef(0);
  const toast = useCallback((msg: string, kind: 'ok' | 'error' = 'ok') => {
    const id = ++seq.current;
    setToasts((t) => [...t, { id, kind, msg }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 3800);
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
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind === 'error' ? 'error' : ''}`} role="status">
            <span className="toast-ic">
              {t.kind === 'error' ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
            </span>
            <span className="toast-msg">{t.msg}</span>
            <button className="toast-close" onClick={() => dismiss(t.id)} aria-label="Dismiss">
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
      {req && (
        <Modal title={req.title} onClose={() => done(false)}
          icon={<AlertTriangle size={19} />} iconTone={req.danger ? 'danger' : undefined}
          footer={<>
            <button className="btn" onClick={() => done(false)}>Cancel</button>
            <button className={`btn ${req.danger ? 'danger' : 'primary'}`} onClick={() => done(true)}>{req.okLabel || 'Confirm'}</button>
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
          <button className="icon-btn ghost" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({ label, children, error, hint }: {
  label: string;
  children: React.ReactNode;
  error?: string;
  /** Optional helper text under the control (hidden while an error shows). */
  hint?: string;
}) {
  return (
    <div className="field">
      <label>{label}</label>
      {children}
      {error
        ? <div className="field-err"><AlertTriangle size={12} /> {error}</div>
        : hint && <div className="field-hint">{hint}</div>}
    </div>
  );
}

export const Spinner = () => <div className="spinner" role="status" aria-label="Loading" />;

export function Empty({ msg = 'Nothing here yet.', title, icon, action }: {
  /** Message line. Existing callers pass only this. */
  msg?: string;
  /** Optional heading above the message. */
  title?: string;
  /** Optional icon node; defaults to an inbox glyph. */
  icon?: React.ReactNode;
  /** Optional action node (e.g. a button) under the message. */
  action?: React.ReactNode;
}) {
  return (
    <div className="empty empty-state">
      <div className="empty-ic">{icon ?? <Inbox size={30} />}</div>
      {title && <div className="empty-title">{title}</div>}
      <div className="empty-msg">{msg}</div>
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}

export function ErrorBox({ msg, onRetry }: { msg: string; onRetry?: () => void }) {
  return (
    <div className="error-box" role="alert">
      <AlertTriangle size={17} />
      <span className="grow">{msg}</span>
      {onRetry && <button className="btn sm" onClick={onRetry}>Retry</button>}
    </div>
  );
}

export function StatusBadge({ status }: { status: any }) {
  const s = String(status ?? '').toLowerCase();
  const kind = ['delivered', 'paid', 'settled', 'active', 'collected', 'completed'].includes(s) ? 'ok'
    : ['cancelled', 'returned', 'failed', 'overdue', 'inactive'].includes(s) ? 'danger'
    : ['pending', 'processing', 'shipped', 'in_transit', 'ready_to_ship', 'partial'].includes(s) ? 'warn' : 'info';
  return <span className={`badge ${kind}`}><span className="pill-dot" />{titleCase(s || '—')}</span>;
}

export function SearchInput({ value, onChange, placeholder = 'Search…', inputRef, kbdHint }: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  /** Optional keyboard hint chip shown inside the field, e.g. "Ctrl K". */
  kbdHint?: string;
}) {
  return (
    <div className="search">
      <Search size={16} />
      <input ref={inputRef} value={value} placeholder={placeholder}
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
  return (
    <div className="page-head">
      <div className="grow">
        {eyebrow && <div className="page-eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {children && <div className="page-actions">{children}</div>}
    </div>
  );
}

/** Async data hook: loading / error / reload. */
export function useLoad<T>(fn: () => Promise<T>, deps: any[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn); fnRef.current = fn;
  const reload = useCallback(async () => {
    setLoading(true); setError(null);
    try { setData(await fnRef.current()); }
    catch (e: any) { setError(e?.message || 'Something went wrong'); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { reload(); }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error, loading, reload, setData };
}

/** Run an action, toast on error, return success. */
export function useAction() {
  const { toast } = useUi();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (fn: () => Promise<any>, okMsg?: string): Promise<boolean> => {
    setBusy(true);
    try { await fn(); if (okMsg) toast(okMsg); return true; }
    catch (e: any) { toast(e?.message || 'Action failed', 'error'); return false; }
    finally { setBusy(false); }
  }, [toast]);
  return { run, busy };
}
