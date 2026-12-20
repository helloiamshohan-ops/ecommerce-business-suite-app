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
  const confirm = useCallback((title: string, body: string, opts?: { danger?: boolean; okLabel?: string }) =>
    new Promise<boolean>((resolve) => setReq({ title, body, ...opts, resolve })), []);
  const done = (b: boolean) => { req?.resolve(b); setReq(null); };
  return (
    <UiCtx.Provider value={{ toast, confirm }}>
      {children}
      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind === 'error' ? 'error' : ''}`}>
            {t.kind === 'error' ? <AlertTriangle size={17} color="var(--danger)" /> : <CheckCircle2 size={17} color="var(--ok)" />}
            <span>{t.msg}</span>
          </div>
        ))}
      </div>
      {req && (
        <Modal title={req.title} onClose={() => done(false)}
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
export function Modal({ title, onClose, children, footer, wide }: {
  title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-label={title}>
        <div className="modal-head"><h2 className="grow">{title}</h2>
          <button className="btn ghost icon" onClick={onClose} aria-label="Close"><X size={18} /></button></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({ label, children, error }: { label: string; children: React.ReactNode; error?: string }) {
  return <div><label>{label}</label>{children}{error && <div className="field-err">{error}</div>}</div>;
}

export const Spinner = () => <div className="spinner" aria-label="Loading" />;
export function Empty({ msg = 'Nothing here yet.' }: { msg?: string }) {
  return <div className="empty"><Inbox size={34} /><div>{msg}</div></div>;
}
export function ErrorBox({ msg, onRetry }: { msg: string; onRetry?: () => void }) {
  return <div className="error-box row"><AlertTriangle size={17} /><span className="grow">{msg}</span>
    {onRetry && <button className="btn sm" onClick={onRetry}>Retry</button>}</div>;
}

export function StatusBadge({ status }: { status: any }) {
  const s = String(status ?? '').toLowerCase();
  const kind = ['delivered', 'paid', 'settled', 'active', 'collected', 'completed'].includes(s) ? 'ok'
    : ['cancelled', 'returned', 'failed', 'overdue', 'inactive'].includes(s) ? 'danger'
    : ['pending', 'processing', 'shipped', 'in_transit', 'ready_to_ship', 'partial'].includes(s) ? 'warn' : 'info';
  return <span className={`badge ${kind}`}>{titleCase(s || '—')}</span>;
}

export function SearchInput({ value, onChange, placeholder = 'Search…', inputRef }: {
  value: string; onChange: (v: string) => void; placeholder?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  return <div className="search"><Search size={16} />
    <input ref={inputRef} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} /></div>;
}

export function PageHead({ title, sub, children }: { title: string; sub?: string; children?: React.ReactNode }) {
  return <div className="page-head"><div className="grow"><h1>{title}</h1>{sub && <p>{sub}</p>}</div>{children}</div>;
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
