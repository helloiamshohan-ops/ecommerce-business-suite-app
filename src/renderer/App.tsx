import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck, BarChart3, Bell, Boxes, Building2, ChevronRight, ClipboardList, Command, Copy, DatabaseBackup,
  Eye, HandCoins, Info, KeyRound, Keyboard, LayoutDashboard, LogOut, Package, PanelLeftClose,
  PanelLeftOpen, Plus, Printer, Receipt, RotateCcw, Search, Settings as SettingsIcon, ShieldCheck,
  ShoppingBag, TrendingUp, Truck, Upload, ScanBarcode, CalendarClock,
  ClipboardCheck, Wrench,
  UserRound, Users, Wallet, Landmark, WifiOff, X,
} from 'lucide-react';
import { call, getToken, setToken } from './api';
import { Ctx } from './context';
import { ErrorBox, Field, LoadingState, Modal, SearchInput, Spinner, UiProvider, useAction, useUi } from './components/ui';
import { BusinessLogo, MerqoLockup, MerqoMark, businessInitials } from './components/brand';
import { LanIndicator, useLanStatus } from './components/lan';
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Orders = lazy(() => import('./pages/Orders'));
const Products = lazy(() => import('./pages/Catalog').then((m) => ({ default: m.Products })));
const Inventory = lazy(() => import('./pages/Catalog').then((m) => ({ default: m.Inventory })));
const Customers = lazy(() => import('./pages/People').then((m) => ({ default: m.Customers })));
const Suppliers = lazy(() => import('./pages/People').then((m) => ({ default: m.Suppliers })));
const Purchases = lazy(() => import('./pages/Operations').then((m) => ({ default: m.Purchases })));
const Couriers = lazy(() => import('./pages/Operations').then((m) => ({ default: m.Couriers })));
const Payments = lazy(() => import('./pages/Finance').then((m) => ({ default: m.Payments })));
const Expenses = lazy(() => import('./pages/Finance').then((m) => ({ default: m.Expenses })));
const Income = lazy(() => import('./pages/Finance').then((m) => ({ default: m.Income })));
const Accounting = lazy(() => import('./pages/Finance').then((m) => ({ default: m.Accounting })));
const Returns = lazy(() => import('./pages/ReturnsReports').then((m) => ({ default: m.Returns })));
const Reports = lazy(() => import('./pages/ReturnsReports').then((m) => ({ default: m.Reports })));
const UsersPage = lazy(() => import('./pages/Admin').then((m) => ({ default: m.Users })));
const Settings = lazy(() => import('./pages/Admin').then((m) => ({ default: m.Settings })));
const Notifications = lazy(() => import('./pages/Admin').then((m) => ({ default: m.Notifications })));
const About = lazy(() => import('./pages/Admin').then((m) => ({ default: m.About })));
const Pos = lazy(() => import('./pages/Wave2').then((m) => ({ default: m.Pos })));
const Followups = lazy(() => import('./pages/Wave2').then((m) => ({ default: m.Followups })));
const DayEnd = lazy(() => import('./pages/Wave2').then((m) => ({ default: m.DayEnd })));
const SalesTools = lazy(() => import('./pages/Wave2').then((m) => ({ default: m.SalesTools })));
import type { Me, SystemStatus } from './types';
import { asRows, canDo, fmtMoney, nameOf, normalizePhone, setFormatSettings, v } from './utils';
import { LanguageSwitcher, enumLabel, translate, useI18n, type TranslationKey } from './i18n';
import type { Row } from './types';

/* Navigation, grouped for the sidebar. Every module, permission gate and
   page component is unchanged — only the grouping/order is visual. */
const NAV_GROUPS: {
  groupKey: TranslationKey;
  items: { key: string; labelKey: TranslationKey; icon: typeof LayoutDashboard;
    module: string; page: React.ComponentType }[];
}[] = [
  {
    groupKey: 'nav.group.overview',
    items: [
      { key: 'dashboard', labelKey: 'nav.dashboard', icon: LayoutDashboard, module: 'dashboard', page: Dashboard },
      { key: 'notifications', labelKey: 'nav.notifications', icon: Bell, module: 'dashboard', page: Notifications },
    ],
  },
  {
    groupKey: 'nav.group.sales',
    items: [
      { key: 'pos', labelKey: 'nav.pos', icon: ScanBarcode, module: 'orders', page: Pos },
      { key: 'orders', labelKey: 'nav.orders', icon: ClipboardList, module: 'orders', page: Orders },
      { key: 'followups', labelKey: 'nav.followups', icon: CalendarClock, module: 'orders', page: Followups },
      { key: 'returns', labelKey: 'nav.returns', icon: RotateCcw, module: 'returns', page: Returns },
      { key: 'customers', labelKey: 'nav.customers', icon: UserRound, module: 'customers', page: Customers },
    ],
  },
  {
    groupKey: 'nav.group.catalog',
    items: [
      { key: 'products', labelKey: 'nav.products', icon: Package, module: 'products', page: Products },
      { key: 'inventory', labelKey: 'nav.inventory', icon: Boxes, module: 'inventory', page: Inventory },
      { key: 'suppliers', labelKey: 'nav.suppliers', icon: Building2, module: 'suppliers', page: Suppliers },
    ],
  },
  {
    groupKey: 'nav.group.finance',
    items: [
      { key: 'payments', labelKey: 'nav.payments', icon: HandCoins, module: 'payments', page: Payments },
      { key: 'expenses', labelKey: 'nav.expenses', icon: Receipt, module: 'expenses', page: Expenses },
      { key: 'income', labelKey: 'nav.income', icon: TrendingUp, module: 'income', page: Income },
      { key: 'accounting', labelKey: 'nav.accounting', icon: Landmark, module: 'accounting', page: Accounting },
      { key: 'reports', labelKey: 'nav.reports', icon: BarChart3, module: 'reports', page: Reports },
      { key: 'dayEnd', labelKey: 'nav.dayEnd', icon: ClipboardCheck, module: 'accounting', page: DayEnd },
    ],
  },
  {
    groupKey: 'nav.group.operations',
    items: [
      { key: 'purchases', labelKey: 'nav.purchases', icon: ShoppingBag, module: 'purchases', page: Purchases },
      { key: 'couriers', labelKey: 'nav.couriers', icon: Truck, module: 'couriers', page: Couriers },
    ],
  },
  {
    groupKey: 'nav.group.admin',
    items: [
      { key: 'users', labelKey: 'nav.users', icon: Users, module: 'users', page: UsersPage },
      { key: 'settings', labelKey: 'nav.settings', icon: SettingsIcon, module: 'settings', page: Settings },
      { key: 'salesTools', labelKey: 'nav.salesTools', icon: Wrench, module: 'settings', page: SalesTools },
      { key: 'about', labelKey: 'nav.about', icon: Info, module: 'dashboard', page: About },
    ],
  },
];
const NAV = NAV_GROUPS.flatMap((g) => g.items.map((n) => ({ ...n, groupKey: g.groupKey })));
/** Palette search matches a label in English AND Bengali, whatever the UI language. */
const matchesBoth = (q: string, ...keys: TranslationKey[]) =>
  !q || keys.some((k) => translate('en', k).toLowerCase().includes(q)
    || translate('bn', k).toLowerCase().includes(q));

/** DA-002: human order code only — the DTO field is `code` (lists render
 *  ORD-00061 from it); never fall back to the raw UUID `id`. */
const orderLabel = (o: Row) => {
  const code = v(o, 'code', 'orderCode', 'order_code', 'orderNo', 'order_no');
  const cust = v(o, 'customerName', 'customer_name');
  return [code ? `#${code}` : null, cust].filter(Boolean).join(' · ') || '—';
};

/**
 * Sidebar top is BUSINESS-first (v0.3.0 swap): the shop's own logo (or
 * initial tile) and name lead; MERQO branding lives in the sidebar
 * footer (MerqoFooter) and About. MerqoMark geometry lives solely in
 * components/brand.tsx so the owner's variant pick is a one-file swap.
 */
function BusinessBrand({ logo, name, sub, collapsed }: {
  logo?: string | null; name: string; sub?: string; collapsed?: boolean;
}) {
  return (
    <div className="brand biz-brand" title={collapsed ? name : undefined}>
      <BusinessLogo logo={logo} name={name} size={collapsed ? 42 : 46} />
      {!collapsed && (
        <div className="brand-text">
          <b title={name}>{name}</b>
          {sub && <span className="biz-brand-sub" title={sub}>{sub}</span>}
        </div>)}
    </div>
  );
}

function MerqoFooter({ version, collapsed }: { version?: string; collapsed?: boolean }) {
  if (collapsed) return (
    <div className="merqo-foot collapsed" title={`Merqo ES — MERQO E-COMMERCE SUITE${version ? ` ${version}` : ''}`}>
      <MerqoMark size={36} />
    </div>);
  return (
    <div className="merqo-foot">
      <MerqoLockup size={40} dark
        sub={`MERQO E-COMMERCE SUITE${version ? ` · ${version}` : ''}`} />
    </div>
  );
}

export const logoFrom = (status: SystemStatus | null, settings?: Row | null): string | null => {
  const cand = settings?.logoDataUrl ?? status?.logoDataUrl
    ?? (status?.business as Row | null)?.logoDataUrl
    ?? (typeof (status?.business as Row | null)?.logo === 'string'
      && String((status?.business as Row).logo).startsWith('data:')
      ? (status?.business as Row).logo : null);
  return typeof cand === 'string' && cand.startsWith('data:image/') ? cand : null;
};

const initials = businessInitials;

/** Two-panel auth layout: emerald brand panel + form panel.
    Business-first (v0.3.0): when the business is known (login /
    activation after setup) its logo + name lead the panel and MERQO
    sits in the panel footer; before setup the MERQO lockup leads.
    Collapses to a single column with a brand strip on narrow windows. */
function AuthLayout({ wide, tagline, children, logo, businessName }: {
  wide?: boolean;
  tagline: React.ReactNode;
  children: React.ReactNode;
  logo?: string | null;
  businessName?: string | null;
}) {
  const { t } = useI18n();
  return (
    <div className="auth">
      <div className={`auth-shell ${wide ? 'wide' : ''}`}>
        <aside className="auth-brand">
          {businessName ? (
            <div className="brand biz-brand auth-biz-brand">
              <BusinessLogo logo={logo} name={businessName} size={56} />
              <div className="brand-text"><b title={businessName}>{businessName}</b>
                <span className="biz-brand-sub">Merqo ES · MERQO E-COMMERCE SUITE</span></div>
            </div>
          ) : (
            <div className="brand auth-merqo-brand">
              <MerqoLockup size={60} dark />
            </div>
          )}
          <div className="auth-tagline">{tagline}</div>
          <ul className="auth-points">
            <li><span className="pt-ic"><WifiOff size={15} /></span>{t('auth.pointOffline')}</li>
            <li><span className="pt-ic"><Wallet size={15} /></span>{t('auth.pointBangladesh')}</li>
            <li><span className="pt-ic"><Printer size={15} /></span>{t('auth.pointPrint')}</li>
            <li><span className="pt-ic"><DatabaseBackup size={15} /></span>{t('auth.pointData')}</li>
          </ul>
          <div className="auth-foot">
            <MerqoLockup size={34} dark />
            <span className="auth-foot-product">{t('app.productOf')}</span>
          </div>
        </aside>
        <section className="auth-form"><div className="auth-lang"><LanguageSwitcher /></div>{children}</section>
      </div>
    </div>
  );
}

/** Extract a MERQ1./ZORV1. licence token from licence-file text
 *  (plain .txt/.lic, or JSON with the key in any string value). */
export function extractLicenseToken(text: string): string | null {
  const m = text.match(/(?:MERQ1|ZORV1)\.[A-Za-z0-9_\-+/=.]+/);
  return m ? m[0].replace(/[.]+$/, '') : null;
}

function Activation({ status, onDone }: { status: SystemStatus; onDone: () => void }) {
  const { t } = useI18n();
  const { toast } = useUi();
  const { run, busy } = useAction();
  const [licenseKey, setLicenseKey] = useState('');
  const [fileError, setFileError] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const bizName = status.business ? nameOf(status.business, '') : '';

  async function loadFile(file: File | undefined) {
    setFileError('');
    if (!file) return;
    if (!/\.(txt|lic|json)$/i.test(file.name)) {
      setFileError(t('activation.unsupportedFile', { name: file.name })); return;
    }
    if (file.size > 256 * 1024) {
      setFileError(t('activation.fileTooLarge', { name: file.name })); return;
    }
    try {
      const text = await file.text();
      const token = extractLicenseToken(text);
      if (!token) { setFileError(t('activation.noTokenInFile', { name: file.name })); return; }
      setLicenseKey(token);
      toast(t('activation.fileLoaded', { name: file.name }));
    } catch { setFileError(t('activation.fileReadError')); }
  }

  return (
    <AuthLayout logo={logoFrom(status)} businessName={bizName || null}
      tagline={<em>{t('auth.taglineActivation')}</em>}>
      <div className="page-eyebrow">{t('activation.title')}</div>
      <h1>{t('activation.activate')}</h1>
      <p className="auth-sub">{t('auth.activationSub')}</p>
      <label>{t('activation.deviceId')}</label>
      <div className="row device-id-row">
        <div className="device-id grow">{status.deviceId}</div>
        <button className="btn outline device-id-copy" onClick={() => { navigator.clipboard?.writeText(status.deviceId); toast(t('auth.deviceIdCopied')); }}>
          <Copy size={15} /> {t('common.copy')}</button>
      </div>
      <div className={`licence-drop${dragOver ? ' drag-over' : ''}`}
        role="button" tabIndex={0} aria-label={t('activation.uploadTitle')}
        onClick={() => fileRef.current?.click()}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileRef.current?.click(); } }}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => { e.preventDefault(); setDragOver(false); loadFile(e.dataTransfer.files?.[0]); }}>
        <span className="licence-drop-ic"><Upload size={20} /></span>
        <span className="grow">
          <b>{dragOver ? t('activation.dropHere') : t('activation.uploadTitle')}</b>
          <span className="licence-drop-hint">{t('activation.uploadHint')}</span>
        </span>
        <span className="btn outline sm">{t('activation.chooseFile')}</span>
        <input ref={fileRef} type="file" accept=".txt,.lic,.json,text/plain,application/json"
          style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }} tabIndex={-1}
          aria-hidden="true" onChange={(e) => { loadFile(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      {fileError && <div className="error-box" role="alert" style={{ marginBottom: 14 }}>{fileError}</div>}
      <div className="auth-or"><span>{t('activation.orPaste')}</span></div>
      <Field label={t('auth.licenceKey')} hint={t('auth.licenceKeyHint')}>
        <textarea value={licenseKey} placeholder="MERQ1.…" spellCheck={false} autoComplete="off"
          autoCapitalize="off" onChange={(e) => setLicenseKey(e.target.value)} />
      </Field>
      <button className="btn primary"
        disabled={busy || !licenseKey.trim()}
        title={!licenseKey.trim() ? t('auth.licenceKeyHint') : undefined}
        onClick={() => run(async () => {
          await call('system.activate', { licenseKey: licenseKey.trim() });
          onDone();
        }, t('auth.activated'))}>
        <KeyRound size={17} /> {t('auth.activateLicence')}</button>
      <p className="auth-note"><ShieldCheck size={15} />
        <span>{t('auth.activationOffline')}</span></p>
      <p className="auth-note"><span>{t('app.support')}: <a href="mailto:merqoonline@gmail.com">merqoonline@gmail.com</a></span></p>
    </AuthLayout>
  );
}

function Setup({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const { run, busy } = useAction();
  const [f, setF] = useState({ businessName: '', ownerName: '', phone: '', address: '',
    adminUsername: 'admin', adminPassword: '', confirm: '' });
  const [error, setError] = useState('');
  const set = (k: string, val: string) => setF({ ...f, [k]: val });
  async function submit() {
    if (!f.businessName.trim()) return setError(t('validation.required', { field: t('setup.businessName') }));
    if (!f.adminUsername.trim()) return setError(t('validation.required', { field: t('setup.adminUsername') }));
    if (f.adminPassword.length < 6) return setError(t('validation.passwordTooShort', { min: 6 }));
    if (f.adminPassword !== f.confirm) return setError(t('validation.passwordsDoNotMatch'));
    setError('');
    await run(async () => {
      const res = await call('system.setupBusiness', {
        businessName: f.businessName, ownerName: f.ownerName, phone: normalizePhone(f.phone), address: f.address,
        adminUsername: f.adminUsername, adminPassword: f.adminPassword,
      });
      const token = res?.token ?? res?.sessionToken;
      if (token) setToken(token);
      onDone();
    }, t('setup.done'));
  }
  return (
    <AuthLayout wide tagline={<em>{t('auth.taglineSetup')}</em>}>
      <div className="page-eyebrow">{t('setup.firstRun')}</div>
      <h1>{t('setup.title')}</h1>
      <p className="auth-sub">{t('setup.sub')}</p>
      {error && <div className="error-box" style={{ marginBottom: 14 }}>{error}</div>}
      <div className="section-title">{t('settings.businessProfile')}</div>
      <div className="form-grid">
        <Field label={`${t('setup.businessName')} *`}><input value={f.businessName} onChange={(e) => set('businessName', e.target.value)} /></Field>
        <Field label={t('setup.ownerName')}><input value={f.ownerName} onChange={(e) => set('ownerName', e.target.value)} /></Field>
        <Field label={t('common.phone')}><input value={f.phone} inputMode="tel" placeholder="01XXXXXXXXX" onChange={(e) => set('phone', e.target.value)} /></Field>
        <Field label={t('common.address')}><input value={f.address} onChange={(e) => set('address', e.target.value)} /></Field>
      </div>
      <div className="section-title">{t('setup.ownerAccount')}</div>
      <div className="form-grid">
        <div className="span2"><Field label={`${t('setup.adminUsername')} *`}><input value={f.adminUsername} onChange={(e) => set('adminUsername', e.target.value)} /></Field></div>
        <Field label={`${t('setup.adminPassword')} *`} hint={t('setup.passwordHint')}>
          <input type="password" value={f.adminPassword}
            onChange={(e) => set('adminPassword', e.target.value)} /></Field>
        <Field label={`${t('setup.confirmPassword')} *`} hint={'\u00a0'}><input type="password" value={f.confirm}
          onChange={(e) => set('confirm', e.target.value)} /></Field>
      </div>
      <button className="btn primary" disabled={busy} onClick={submit}>
        {t('setup.createAccount')}</button>
    </AuthLayout>
  );
}

function Login({ status, onDone }: { status: SystemStatus; onDone: () => void }) {
  const { t, lang } = useI18n();
  const { run, busy } = useAction();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const submit = () => run(async () => {
    const res = await call('auth.login', { username: username.trim(), password });
    const token = typeof res === 'string' ? res : res?.token ?? res?.sessionToken;
    if (!token) throw new Error(t('app.noToken'));
    setToken(token);
    onDone();
  }, t('app.signedIn'));
  return (
    <AuthLayout logo={logoFrom(status)} businessName={nameOf(status.business, '') || null} tagline={<em>{t('auth.taglineLogin')}</em>}>
      <div className="page-eyebrow">{t('auth.signIn')}</div>
      <h1>{nameOf(status.business, t('auth.welcomeBack'))}</h1>
      <p className="auth-sub">{t('auth.signInSub')}</p>
      <div className="grid" style={{ gap: 14 }}>
        <Field label={t('auth.username')}><input value={username} autoFocus autoComplete="username"
          onChange={(e) => setUsername(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()} /></Field>
        <Field label={t('auth.password')}><input type="password" value={password} autoComplete="current-password"
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()} /></Field>
      </div>
      <button className="btn primary"
        disabled={busy || !username.trim() || !password} onClick={submit}>{t('auth.signIn')}</button>
      <p className="auth-note"><WifiOff size={15} />
        <span>{t('auth.modeLine', { mode: enumLabel(lang, status.mode) })}{status.hostUrl ? ` · ${status.hostUrl}` : ''}</span></p>
    </AuthLayout>
  );
}

/* ---------- Command palette + shortcuts help ---------- */
interface PaletteItem {
  id: string; group: string; label: string; sub?: string;
  icon: typeof LayoutDashboard; disabled?: boolean; run: () => void;
}

function CommandPalette({ items, query, setQuery, searching, onClose }: {
  items: PaletteItem[]; query: string; setQuery: (q: string) => void;
  searching: boolean; onClose: () => void;
}) {
  const { t } = useI18n();
  const [hi, setHi] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => { setHi(0); }, [query, items.length]);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current?.querySelectorAll('.palette-item')[hi]
      ?.scrollIntoView({ block: 'nearest' });
  }, [hi]);
  const pick = (it: PaletteItem) => { if (it.disabled) return; onClose(); it.run(); };
  return (
    <div className="overlay palette-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label={t('app.commandPalette')}>
        <div className="palette-input">
          <Search size={18} />
          <input ref={inputRef} value={query} placeholder={t('app.palettePlaceholder')}
            aria-label={t('app.paletteSearch')}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(items.length - 1, h + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
              else if (e.key === 'Enter') { e.preventDefault(); if (items[hi]) pick(items[hi]); }
              else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
            }} />
          <span className="kbd">Esc</span>
        </div>
        <div className="palette-list" role="listbox" aria-label={t('app.commands')} ref={listRef}>
          {searching && query.trim().length >= 2 && <div className="picker-note">{t('app.searchingRecords')}</div>}
          {items.length === 0 && !searching && (
            <div className="picker-note">{t('app.paletteNoMatch', { query: query.trim() })}</div>)}
          {items.map((it, i) => (
            <div key={it.id}>
              {(i === 0 || items[i - 1].group !== it.group) && <h4 className="palette-group">{it.group}</h4>}
              <button role="option" aria-selected={i === hi} disabled={it.disabled}
                title={it.disabled ? t('demo.disabled') : undefined}
                className={`palette-item ${i === hi ? 'active' : ''}`}
                onMouseEnter={() => setHi(i)} onClick={() => pick(it)}>
                <span className="nav-ic palette-ic"><it.icon size={16} /></span>
                <span className="grow" style={{ textAlign: 'left', minWidth: 0, overflow: 'hidden',
                  textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.label}
                  {it.sub && <span className="picker-sub" style={{ display: 'block', overflow: 'hidden',
                    textOverflow: 'ellipsis' }}>{it.sub}</span>}</span>
                {it.disabled && <span className="badge gold">{t('demo.badge')}</span>}
                {i === hi && !it.disabled && <span className="kbd">Enter</span>}
              </button>
            </div>
          ))}
        </div>
        <div className="palette-foot">
          <span><span className="kbd">↑</span><span className="kbd">↓</span> {t('app.navigate')}</span>
          <span><span className="kbd">Enter</span> {t('app.open')}</span>
          <span><span className="kbd">Esc</span> {t('app.closeKey')}</span>
          <span className="grow" /><span><span className="kbd">?</span> {t('app.allShortcuts')}</span>
        </div>
      </div>
    </div>
  );
}

const SHORTCUTS: [string, TranslationKey][] = [
  ['Ctrl + K', 'shortcut.palette'],
  ['Ctrl + B', 'shortcut.toggleSidebar'],
  ['Ctrl + N', 'shortcut.newOrder'],
  ['/', 'shortcut.focusSearch'],
  ['?', 'shortcut.help'],
  ['Alt + D', 'shortcut.goDashboard'],
  ['Alt + O', 'shortcut.goOrders'],
  ['Alt + P', 'shortcut.goProducts'],
  ['Alt + C', 'shortcut.goCustomers'],
  ['Alt + R', 'shortcut.goReports'],
  ['Alt + S', 'shortcut.goSettings'],
  ['Alt + Q', 'shortcut.goPos'],
  ['Esc', 'shortcut.close'],
  ['↑ ↓ + Enter', 'shortcut.paletteNav'],
];

// Motion preference (per PC): applied before first paint of the shell.
try {
  if (localStorage.getItem('merqo.motion') === 'off')
    document.documentElement.dataset.motion = 'off';
} catch { /* storage unavailable */ }

function Shell() {
  const { t, lang, setLang } = useI18n();
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [page, setPage] = useState('dashboard');
  // Collapsible icon-rail sidebar, persisted per PC.
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('merqo.sidebarCollapsed') === '1'; } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem('merqo.sidebarCollapsed', collapsed ? '1' : '0'); } catch { /* ignore */ }
  }, [collapsed]);
  // Fluid responsive: auto icon-rail below 1100px effective width
  // (covers 125/150/175% Windows scaling on laptop panels).
  const [narrow, setNarrow] = useState(() => window.innerWidth < 1100);
  useEffect(() => {
    const on = () => setNarrow(window.innerWidth < 1100);
    window.addEventListener('resize', on); return () => window.removeEventListener('resize', on);
  }, []);
  const rail = collapsed || narrow;
  /* Collapsed-rail tooltip: rendered position:fixed (see styles.css) so it
     escapes the nav's scroll box instead of being clipped by it. Anchored
     to the hovered/focused button's vertical centre. */
  const [railTip, setRailTip] = useState<{ label: string; top: number } | null>(null);
  useEffect(() => { if (!collapsed) setRailTip(null); }, [collapsed]);
  useEffect(() => {
    const clear = () => setRailTip(null);
    window.addEventListener('resize', clear);
    return () => window.removeEventListener('resize', clear);
  }, []);
  const showRailTip = (e: React.SyntheticEvent<HTMLButtonElement>, label: string) => {
    const r = e.currentTarget.getBoundingClientRect();
    setRailTip({ label, top: r.top + r.height / 2 });
  };
  const [globalSearch, setGlobalSearch] = useState('');
  // DA-029: only an *applied* search filters page lists. Typing in the
  // topbar/palette must not silently filter the page underneath; applying
  // (pick a result / Enter) shows a visible chip with a clear control.
  const [appliedSearch, setAppliedSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchResults, setSearchResults] = useState<{ orders: Row[]; products: Row[]; customers: Row[] }>(
    { orders: [], products: [], customers: [] });
  const [searching, setSearching] = useState(false);
  const [newOrderSignal, setNewOrderSignal] = useState(0);
  const [quickCreate, setQuickCreate] = useState<{ kind: string; n: number } | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [helpOpen, setHelpOpen] = useState(false);
  const [logoOverride, setLogoOverride] = useState<string | null | undefined>(undefined);
  const searchRef = useRef<HTMLInputElement>(null);

  const demo = Boolean(status?.demo);
  /* Window title: the page <title> overrides BrowserWindow's title once
     loaded, so enforce it here too — demo builds read "MERQO Demo", the
     full app "MERQO e-Commerce Suite" (matches src/main/index.ts). */
  useEffect(() => {
    if (status) document.title = demo ? 'MERQO Demo' : 'MERQO e-Commerce Suite';
  }, [status, demo]);
  const readOnly = Boolean(status?.readOnly || status?.demo);
  const locked = demo || readOnly;
  const logoDataUrl = logoOverride !== undefined ? logoOverride : logoFrom(status);
  const lan = useLanStatus(Boolean(me));

  // Light-only (v0.3.0): force light + migrate any stored dark pref.
  useEffect(() => {
    document.documentElement.dataset.theme = 'light';
    try { localStorage.setItem('zorvian.theme', 'light'); } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    document.documentElement.dataset.density =
      localStorage.getItem('zorvian.density') === 'compact' ? 'compact' : 'comfortable';
  }, []);

  const refreshStatus = useCallback(async () => {
    try {
      const s = await call<SystemStatus>('system.status', {});
      setStatus(s); setStatusError(null);
      const isDemo = Boolean(s.demo || s.readOnly);
      if (isDemo) {
        // Demo: straight into the app — no activation, setup or login.
        try { setMe(await call('auth.me', {})); }
        catch {
          setMe({ id: 'demo', username: 'demo', name: 'Demo Viewer', roleName: 'Owner' }); // display name translated at render
        }
      } else if (s.licensed && getToken()) {
        try { setMe(await call('auth.me', {})); }
        catch { setToken(null); setMe(null); }
      } else setMe(null);
    } catch (e: any) {
      setStatusError(e?.code === 'BRIDGE_UNAVAILABLE' ? '__bridge__' : (e?.message || '__service__'));
    }
  }, []);
  useEffect(() => { refreshStatus(); }, [refreshStatus]);

  // Logo may live in settings.get (Track D) rather than status. Also seed the
  // UI language from settings when this PC has no stored preference yet
  // (localStorage stays primary once the user picks a language here).
  useEffect(() => {
    if (!me) return;
    let live = true;
    call('settings.get', {}).then((cfg: Row) => {
      if (!live) return;
      setFormatSettings(cfg);
      const url = logoFrom(status, cfg);
      if (url) setLogoOverride(url);
      try {
        if (!window.localStorage.getItem('zorvian.lang')
          && (cfg?.language === 'bn' || cfg?.language === 'en')) setLang(cfg.language);
      } catch { /* storage unavailable */ }
    }).catch(() => { /* logo/language are optional */ });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.id, status?.demo]);

  const can = useCallback((module: string, action = 'view') =>
    canDo(me?.permissions, v(me, 'roleName', 'role'), module, action), [me]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = /INPUT|TEXTAREA|SELECT/.test(el?.tagName ?? '') || el?.isContentEditable;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault(); setPaletteQuery(''); setPaletteOpen(true); return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault(); setCollapsed((c) => !c); return;
      }
      if (!me) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        if (!locked && can('orders', 'create')) { setPage('orders'); setNewOrderSignal((n) => n + 1); }
        return;
      }
      if (typing || e.ctrlKey || e.metaKey) return;
      if (e.key === '?') { e.preventDefault(); setHelpOpen(true); }
      else if (e.key === '/') { e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select(); }
      else if (e.altKey) {
        const dest: Record<string, string> = { d: 'dashboard', o: 'orders', p: 'products', c: 'customers', r: 'reports', s: 'settings', q: 'pos' };
        const key = dest[e.key.toLowerCase()];
        if (key) { e.preventDefault(); setPage(key); }
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [me, locked, can]);

  // Palette query drives the same record search as the topbar.
  useEffect(() => { if (paletteOpen) setGlobalSearch(paletteQuery); }, [paletteQuery, paletteOpen]);

  useEffect(() => {
    const q = globalSearch.trim();
    if (!me || q.length < 2) { setSearchResults({ orders: [], products: [], customers: [] }); return; }
    let live = true;
    setSearching(true);
    const t = setTimeout(() => {
      const grab = (entity: string, module: string) => can(module, 'view')
        ? call(`${entity}.list`, { search: q, limit: 5 }).then(asRows).catch(() => [])
        : Promise.resolve([]);
      Promise.all([grab('orders', 'orders'), grab('products', 'products'), grab('customers', 'customers')])
        .then(([orders, products, customers]) => {
          if (live) setSearchResults({ orders, products, customers });
        })
        .finally(() => { if (live) setSearching(false); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [globalSearch, me, can]);

  useEffect(() => {
    if (!searchOpen) return;
    const h = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.closest('.search')?.contains(e.target as Node))
        setSearchOpen(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [searchOpen]);

  const ctx = useMemo(() => status && me ? {
    me, status, can, nav: setPage, refreshStatus, globalSearch: appliedSearch, newOrderSignal,
    demo, readOnly, logoDataUrl, setLogoDataUrl: setLogoOverride, quickCreate,
  } : null, [me, status, can, refreshStatus, appliedSearch, newOrderSignal, demo, readOnly, logoDataUrl, quickCreate]);

  if (statusError && !status) return (
    <AuthLayout tagline={<em>{t('auth.taglineError')}</em>}>
      <div className="page-eyebrow">{t('app.connection')}</div>
      <h1>{t('app.couldNotStart')}</h1>
      <p className="auth-sub">{t('app.serviceNoResponse')}</p>
      <ErrorBox msg={statusError === '__bridge__' ? t('app.bridgeUnavailable')
        : statusError === '__service__' ? t('app.serviceNoResponse') : statusError}
        onRetry={refreshStatus} />
    </AuthLayout>);
  if (!status) return (
    <div className="auth">
      <div className="auth-loading">
        <MerqoMark size={56} />
        <Spinner />
      </div>
    </div>);
  // Demo/read-only bypasses activation, setup and login entirely.
  if (!locked && !status.licensed) return <Activation status={status} onDone={refreshStatus} />;
  const needsSetup = status.needsSetup === true || status.setupComplete === false || !status.business;
  if (!locked && needsSetup && !me) return <Setup onDone={refreshStatus} />;
  if (!me || !ctx) return <Login status={status} onDone={refreshStatus} />;

  const visibleNav = NAV.filter((n) => can(n.module, 'view'));
  const active = visibleNav.find((n) => n.key === page) ?? visibleNav[0] ?? NAV[0];
  const ActivePage = active.page;
  const modeLabel = demo ? t('demo.badge') : enumLabel(lang, status.mode);
  const businessName = nameOf(status.business, demo ? 'Nokshi Online Shop' : t('about.yourBusiness')); // purchaser business always; MERQO = software identity only
  const userName = demo ? t('demo.viewer') : nameOf(me, String(me.username ?? t('users.user')));
  const roleName = demo ? t('demo.viewOnly') : v(me, 'roleName') ?? (typeof me.role === 'string' ? me.role : nameOf(me.role, ''));

  async function logout() {
    try { await call('auth.logout', {}); } catch { /* session already gone */ }
    setToken(null); setMe(null); setPage('dashboard'); refreshStatus();
  }

  const q = paletteQuery.trim().toLowerCase();
  const paletteItems: PaletteItem[] = [
    ...visibleNav
      .filter((n) => matchesBoth(q, n.labelKey, n.groupKey))
      .map((n) => ({ id: `nav-${n.key}`, group: t('app.goToModule'), label: t(n.labelKey), sub: t(n.groupKey),
        icon: n.icon, run: () => setPage(n.key) })),
    ...([
      { kind: 'order', labelKey: 'orders.new' as TranslationKey, module: 'orders', icon: ClipboardList,
        run: () => { setPage('orders'); setNewOrderSignal((n) => n + 1); } },
      { kind: 'product', labelKey: 'products.new' as TranslationKey, module: 'products', icon: Package,
        run: () => { setPage('products'); setQuickCreate((s) => ({ kind: 'product', n: (s?.n ?? 0) + 1 })); } },
      { kind: 'customer', labelKey: 'customers.new' as TranslationKey, module: 'customers', icon: UserRound,
        run: () => { setPage('customers'); setQuickCreate((s) => ({ kind: 'customer', n: (s?.n ?? 0) + 1 })); } },
    ].filter((a) => can(a.module, 'create') || locked)
      .filter((a) => matchesBoth(q, a.labelKey))
      .map((a) => ({ id: `act-${a.kind}`, group: t('app.quickActions'), label: t(a.labelKey),
        sub: locked ? t('demo.disabled') : undefined, icon: a.icon, disabled: locked, run: a.run }))),
    ...(q.length >= 2 ? [
      ...searchResults.orders.map((o) => ({ id: `o-${o.id}`, group: t('nav.orders'),
        label: orderLabel(o),
        sub: fmtMoney(v(o, 'totalPaisa', 'total_paisa')), icon: ClipboardList,
        run: () => { setAppliedSearch(String(v(o, 'code', 'orderCode', 'order_code') ?? paletteQuery.trim())); setPage('orders'); } })),
      ...searchResults.products.map((p) => ({ id: `p-${p.id}`, group: t('nav.products'), label: nameOf(p),
        sub: String(v(p, 'sku') ?? ''), icon: Package,
        run: () => { setAppliedSearch(nameOf(p)); setPage('products'); } })),
      ...searchResults.customers.map((c) => ({ id: `c-${c.id}`, group: t('nav.customers'), label: nameOf(c),
        sub: String(v(c, 'phone') ?? ''), icon: UserRound,
        run: () => { setAppliedSearch(String(v(c, 'phone') ?? nameOf(c))); setPage('customers'); } })),
    ] : []),
  ];

  return (
    <Ctx.Provider value={ctx}>
      <div className={`shell${rail ? ' sidebar-collapsed' : ''}`}>
        <aside className={`sidebar${rail ? ' collapsed' : ''}`}>
          {/* Demo is announced once in the sidebar (the pill below) plus the
              persistent banner — the brand subtitle no longer repeats it. */}
          <BusinessBrand logo={logoDataUrl} name={businessName} collapsed={rail}
            sub={demo ? undefined : userName} />
          {!rail && (demo
            ? <span className="side-chip demo-chip"><Eye size={13} /> {t('demo.badge')} · {t('demo.viewOnly')}</span>
            : <span className="side-chip"><BadgeCheck size={13} /> {t('demo.licensedOffline')}</span>)}
          <nav className="nav" aria-label={t('app.mainNav')}
            onScroll={() => setRailTip(null)}>
            {NAV_GROUPS.map((g, gi) => {
              const items = g.items.filter((n) => can(n.module, 'view'));
              if (!items.length) return null;
              return (
                <div key={g.groupKey} style={{ display: 'contents' }}>
                  {!rail && <div className="nav-group">{t(g.groupKey)}</div>}
                  {rail && gi > 0 && <div className="nav-group-sep" aria-hidden="true" />}
                  {items.map((n) => (
                    <button key={n.key} className={active.key === n.key ? 'active' : ''}
                      onClick={() => { setRailTip(null); setPage(n.key); }}
                      title={rail ? undefined : t(n.labelKey)}
                      aria-label={t(n.labelKey)}
                      aria-current={active.key === n.key ? 'page' : undefined}
                      onMouseEnter={rail ? (e) => showRailTip(e, t(n.labelKey)) : undefined}
                      onMouseLeave={rail ? () => setRailTip(null) : undefined}
                      onFocus={rail ? (e) => showRailTip(e, t(n.labelKey)) : undefined}
                      onBlur={rail ? () => setRailTip(null) : undefined}>
                      <span className="nav-ic"><n.icon size={17} /></span>
                      {!rail && <span className="lbl">{t(n.labelKey)}</span>}
                    </button>
                  ))}
                </div>
              );
            })}
          </nav>
          {rail && railTip && (
            <span className="nav-tooltip-fixed" role="tooltip" style={{ top: railTip.top }}>
              {railTip.label}
            </span>)}
          {/* Density (Comfortable/Compact) lives on the Orders/list pages
              where it applies; the persisted preference still applies
              app-wide via documentElement[data-density]. */}
          <div className="side-card">
            {!rail && (
              <div className="side-biz">
                <span className="avatar gold">{demo ? <Eye size={15} /> : initials(userName)}</span>
                <div className="side-biz-text grow">
                  <b title={userName}>{userName}</b>
                  <span title={roleName}>{roleName}</span>
                </div>
              </div>)}
            <div className="side-meta">
              <span className="pill-dot" />
              {!rail && !demo && <span>{t('demo.modeSuffix', { mode: modeLabel })}</span>}
              {!rail && demo && <span>{t('demo.mode')}</span>}
            </div>
            <button className="side-collapse-btn"
              onClick={() => setCollapsed((c) => !c)}
              title={`${rail ? t('nav.expand') : t('nav.collapse')} (Ctrl+B)`}
              aria-label={rail ? t('nav.expand') : t('nav.collapse')}
              aria-expanded={!rail}>
              {rail ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
              {!rail && <span>{t('nav.collapse')}</span>}
              {!rail && <span className="kbd side-kbd">Ctrl+B</span>}
            </button>
          </div>
          <MerqoFooter version={status.version} collapsed={rail} />
        </aside>
        <div className="main">
          <header className="topbar">
            <div className="top-context">
              <nav className="breadcrumbs top-crumbs" aria-label={t('common.breadcrumb')}>
                <span className="crumb">{t(active.groupKey)}</span>
                <ChevronRight size={12} style={{ flex: 'none' }} />
                <span className="crumb crumb-current">{t(active.labelKey)}</span>
                <span className="crumb-sep crumb-business-sep">·</span>
                <span className="crumb crumb-business" title={businessName}>{businessName}</span>
              </nav>
            </div>
            <div className="search grow topbar-search"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && globalSearch.trim().length >= 2) {
                  setAppliedSearch(globalSearch.trim()); setSearchOpen(false);
                } else if (e.key === 'Escape') setSearchOpen(false);
              }}>
              <SearchInput value={globalSearch} inputRef={searchRef} kbdHint="Ctrl K"
                onChange={(val) => { setGlobalSearch(val); setSearchOpen(true); }}
                placeholder={t('app.search.placeholder')} />
              {searchOpen && globalSearch.trim().length >= 2 && (
                <div className="global-results">
                  {searching && <div className="picker-note">{t('common.searching')}</div>}
                  {!searching && !searchResults.orders.length && !searchResults.products.length
                    && !searchResults.customers.length && (
                    <div className="picker-note">{t('app.noSearchMatch', { query: globalSearch.trim() })}</div>)}
                  {([
                    ['orders', t('nav.orders'), searchResults.orders,
                      (o: Row) => orderLabel(o),
                      (o: Row) => fmtMoney(v(o, 'totalPaisa', 'total_paisa'))],
                    ['products', t('nav.products'), searchResults.products,
                      (p: Row) => nameOf(p),
                      (p: Row) => String(v(p, 'sku') ?? '')],
                    ['customers', t('nav.customers'), searchResults.customers,
                      (c: Row) => nameOf(c),
                      (c: Row) => String(v(c, 'phone') ?? '')],
                  ] as const).map(([pageKey, heading, rows, main, sub]) => rows.length > 0 && (
                    <div key={pageKey}>
                      <h4>{heading}</h4>
                      {rows.map((r) => (
                        <button key={r.id} className="picker-item"
                          onMouseDown={(e) => { e.preventDefault();
                            const applied = pageKey === 'orders'
                              ? String(v(r, 'code', 'orderCode', 'order_code') ?? globalSearch.trim())
                              : pageKey === 'customers'
                                ? String(v(r, 'phone') ?? nameOf(r)) : nameOf(r);
                            setAppliedSearch(applied); setPage(pageKey); setSearchOpen(false); }}>
                          <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap' }}>{main(r)}</span>
                          <span className="picker-sub" style={{ flex: 'none' }}>{sub(r)}</span>
                        </button>))}
                    </div>))}
                  <div className="picker-note" style={{ borderTop: '1px solid var(--border)' }}>
                    {t('app.searchHint', { query: globalSearch.trim() })}</div>
                </div>)}
            </div>
            <LanguageSwitcher />
            <button className="icon-btn topbar-btn topbar-palette-btn" title={`${t('app.commandPalette')} (Ctrl+K)`} aria-label={t('app.openPalette')}
              onClick={() => { setPaletteQuery(''); setPaletteOpen(true); }}><Command size={17} /></button>
            <button className="icon-btn topbar-btn topbar-shortcuts-btn" title={`${t('app.shortcuts')} (?)`} aria-label={t('app.shortcuts')}
              onClick={() => setHelpOpen(true)}><Keyboard size={17} /></button>
            {!demo && <LanIndicator lan={lan ?? { mode: status.mode, hostUrl: status.hostUrl,
              latencyMs: status.latencyMs ?? null, host: status.lanHost ?? null,
              lastError: status.lanLastError ?? null }} />}
            {!demo && (
              <span className="badge gold topbar-licensed-badge"><BadgeCheck size={13} /> {t('demo.licensed')}</span>)}
            <div className="user-chip"
              title={`${userName}${roleName ? ` · ${roleName}` : ''}`}>
              <span className="avatar">{demo ? <Eye size={15} /> : initials(userName)}</span>
              <div className="u-text">
                <div className="u-name">{userName}</div>
                <div className="u-role">{roleName}</div>
              </div>
            </div>
            {!demo && (
              <button className="btn topbar-logout" onClick={logout} title={t('app.logout')}>
                <LogOut size={15} /> <span className="logout-lbl">{t('app.logout')}</span></button>)}
          </header>
          {appliedSearch && (
            <div className="applied-filter" role="status">
              <Search size={14} />
              <span className="grow">{t('app.searchHint', { query: appliedSearch })}</span>
              <button className="btn sm outline" onClick={() => { setAppliedSearch(''); setGlobalSearch(''); }}>
                <X size={14} /> {t('common.clear')}</button>
            </div>
          )}
          {demo && (
            <div className="demo-banner" role="note" aria-label={t('demo.mode')}>
              <span className="demo-banner-ic"><Eye size={17} /></span>
              <span className="grow"><b>{t('demo.bannerTitle')}</b>{' '}{t('demo.bannerBody')}</span>
            </div>
          )}
          <main className="content">
            <div className="page-enter" key={active.key}>
              <Suspense fallback={<LoadingState />}>
                <ActivePage />
              </Suspense>
            </div>
          </main>
        </div>
      </div>
      {paletteOpen && (
        <CommandPalette items={paletteItems} query={paletteQuery} setQuery={setPaletteQuery}
          searching={searching} onClose={() => { setPaletteOpen(false); setGlobalSearch(''); }} />)}
      {helpOpen && (
        <Modal title={t('app.shortcuts')} sub={t('app.shortcutsSub')} onClose={() => setHelpOpen(false)}
          icon={<Keyboard size={19} />}
          footer={<button className="btn primary" onClick={() => setHelpOpen(false)}>{t('common.done')}</button>}>
          <div className="shortcut-list">
            {SHORTCUTS.map(([keys, what]) => (
              <div key={keys} className="shortcut-row">
                <span>{keys.split(' + ').map((k, i) => (
                  <span key={i}>{i > 0 && <span className="muted"> + </span>}<span className="kbd">{k}</span></span>))}</span>
                <span className="muted">{t(what)}</span>
              </div>))}
          </div>
          {demo && <div className="banner warn" style={{ marginTop: 14 }}><Eye size={16} />
            <span>{t('shortcut.demoNote')}</span></div>}
        </Modal>)}
    </Ctx.Provider>
  );
}

export default function App() {
  return <UiProvider><Shell /></UiProvider>;
}
