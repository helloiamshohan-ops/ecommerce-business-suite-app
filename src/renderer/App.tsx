import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck, BarChart3, Bell, Boxes, Building2, ClipboardList, Copy, DatabaseBackup,
  HandCoins, Info, KeyRound, LayoutDashboard, LogOut, Moon, Package, Printer, Receipt,
  RotateCcw, Settings as SettingsIcon, ShieldCheck, ShoppingBag, Sun, TrendingUp, Truck,
  UserRound, Users, Wallet, Landmark, WifiOff,
} from 'lucide-react';
import { call, getToken, setToken } from './api';
import { Ctx } from './context';
import { ErrorBox, Field, SearchInput, Spinner, UiProvider, useAction, useUi } from './components/ui';
import Dashboard from './pages/Dashboard';
import Orders from './pages/Orders';
import { Inventory, Products } from './pages/Catalog';
import { Customers, Suppliers } from './pages/People';
import { Couriers, Purchases } from './pages/Operations';
import { Accounting, Expenses, Income, Payments } from './pages/Finance';
import { Reports, Returns } from './pages/ReturnsReports';
import { About, Notifications, Settings, Users as UsersPage } from './pages/Admin';
import type { Me, SystemStatus } from './types';
import { asRows, canDo, fmtMoney, nameOf, titleCase, v } from './utils';
import type { Row } from './types';

/* Navigation, grouped for the sidebar. Every module, permission gate and
   page component is unchanged — only the grouping/order is visual. */
const NAV_GROUPS = [
  {
    group: 'Overview',
    items: [
      { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, module: 'dashboard', page: Dashboard },
      { key: 'notifications', label: 'Notifications', icon: Bell, module: 'dashboard', page: Notifications },
    ],
  },
  {
    group: 'Sales',
    items: [
      { key: 'orders', label: 'Orders', icon: ClipboardList, module: 'orders', page: Orders },
      { key: 'returns', label: 'Returns', icon: RotateCcw, module: 'returns', page: Returns },
      { key: 'customers', label: 'Customers', icon: UserRound, module: 'customers', page: Customers },
    ],
  },
  {
    group: 'Catalog & Stock',
    items: [
      { key: 'products', label: 'Products', icon: Package, module: 'products', page: Products },
      { key: 'inventory', label: 'Inventory', icon: Boxes, module: 'inventory', page: Inventory },
      { key: 'suppliers', label: 'Suppliers', icon: Building2, module: 'suppliers', page: Suppliers },
    ],
  },
  {
    group: 'Finance',
    items: [
      { key: 'payments', label: 'Payments', icon: HandCoins, module: 'payments', page: Payments },
      { key: 'expenses', label: 'Expenses', icon: Receipt, module: 'expenses', page: Expenses },
      { key: 'income', label: 'Income', icon: TrendingUp, module: 'income', page: Income },
      { key: 'accounting', label: 'Accounting', icon: Landmark, module: 'accounting', page: Accounting },
      { key: 'reports', label: 'Reports', icon: BarChart3, module: 'reports', page: Reports },
    ],
  },
  {
    group: 'Operations',
    items: [
      { key: 'purchases', label: 'Purchases', icon: ShoppingBag, module: 'purchases', page: Purchases },
      { key: 'couriers', label: 'Couriers', icon: Truck, module: 'couriers', page: Couriers },
    ],
  },
  {
    group: 'Admin',
    items: [
      { key: 'users', label: 'Staff & Users', icon: Users, module: 'users', page: UsersPage },
      { key: 'settings', label: 'Settings', icon: SettingsIcon, module: 'settings', page: Settings },
      { key: 'about', label: 'About', icon: Info, module: 'dashboard', page: About },
    ],
  },
];
const NAV = NAV_GROUPS.flatMap((g) => g.items.map((n) => ({ ...n, group: g.group })));

/** Geometric gold Z, mirroring build/icon.svg. */
function BrandMark({ size = 26 }: { size?: number }) {
  return (
    <div className="brand-mark" aria-hidden="true">
      <svg width={size} height={size} viewBox="0 0 512 512" fill="none">
        <path d="M150 150 H362 L196 362 H362" stroke="currentColor" strokeWidth="66"
          strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

function Brand() {
  return (
    <div className="brand">
      <BrandMark />
      <div className="brand-text"><b>Zorvian</b><span>Commerce Suite</span></div>
    </div>
  );
}

const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || 'Z';

/** Two-panel auth layout: emerald brand panel + form panel.
    Collapses to a single column with a brand strip on narrow windows. */
function AuthLayout({ wide, tagline, children }: {
  wide?: boolean;
  tagline: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="auth">
      <div className={`auth-shell ${wide ? 'wide' : ''}`}>
        <aside className="auth-brand">
          <div className="brand">
            <BrandMark size={32} />
            <div className="brand-text"><b>Zorvian</b><span>Commerce Suite</span></div>
          </div>
          <div className="auth-tagline">{tagline}</div>
          <ul className="auth-points">
            <li><span className="pt-ic"><WifiOff size={15} /></span>
              Fully offline — orders, stock, COD and accounts on this PC, no internet needed.</li>
            <li><span className="pt-ic"><Wallet size={15} /></span>
              Built for Bangladesh e-commerce: bKash, Nagad, Rocket and courier COD tracking.</li>
            <li><span className="pt-ic"><Printer size={15} /></span>
              Thermal labels, delivery slips and A4 invoices, ready to print.</li>
            <li><span className="pt-ic"><DatabaseBackup size={15} /></span>
              Your data stays yours — local database with backup and restore.</li>
          </ul>
          <div className="auth-foot">Zorvian Commerce Suite · Developed by Shohan Khan</div>
        </aside>
        <section className="auth-form">{children}</section>
      </div>
    </div>
  );
}

function Activation({ status, onDone }: { status: SystemStatus; onDone: () => void }) {
  const { toast } = useUi();
  const { run, busy } = useAction();
  const [licenseKey, setLicenseKey] = useState('');
  return (
    <AuthLayout tagline={<>Your business, <em>licensed to this device.</em></>}>
      <div className="page-eyebrow">Licence activation</div>
      <h1>Activate Zorvian</h1>
      <p className="auth-sub">This copy is licensed per device. Send the device ID below to the developer
        (Shohan Khan, helloiamshohan@gmail.com), then paste the licence key you receive.</p>
      <label>Your device ID</label>
      <div className="row" style={{ marginBottom: 18, alignItems: 'stretch' }}>
        <div className="device-id grow">{status.deviceId}</div>
        <button className="btn outline" onClick={() => { navigator.clipboard?.writeText(status.deviceId); toast('Device ID copied.'); }}>
          <Copy size={15} /> Copy</button>
      </div>
      <Field label="Licence key" hint="Paste the full key exactly as you received it.">
        <textarea value={licenseKey} placeholder="ZORV1.…" onChange={(e) => setLicenseKey(e.target.value)} />
      </Field>
      <button className="btn primary"
        disabled={busy || !licenseKey.trim()}
        onClick={() => run(async () => {
          await call('system.activate', { licenseKey: licenseKey.trim() });
          onDone();
        }, 'Licence activated. Welcome to Zorvian!')}>
        <KeyRound size={17} /> Activate licence</button>
      <p className="auth-note"><ShieldCheck size={15} />
        <span>Activation works fully offline — the licence is cryptographically verified on this device.</span></p>
    </AuthLayout>
  );
}

function Setup({ onDone }: { onDone: () => void }) {
  const { run, busy } = useAction();
  const [f, setF] = useState({ businessName: '', ownerName: '', phone: '', address: '',
    adminUsername: 'admin', adminPassword: '', confirm: '' });
  const [error, setError] = useState('');
  const set = (k: string, val: string) => setF({ ...f, [k]: val });
  async function submit() {
    if (!f.businessName.trim()) return setError('Business name is required.');
    if (!f.adminUsername.trim()) return setError('Admin username is required.');
    if (f.adminPassword.length < 6) return setError('Admin password must be at least 6 characters.');
    if (f.adminPassword !== f.confirm) return setError('Passwords do not match.');
    setError('');
    await run(async () => {
      const res = await call('system.setupBusiness', {
        businessName: f.businessName, ownerName: f.ownerName, phone: f.phone, address: f.address,
        adminUsername: f.adminUsername, adminPassword: f.adminPassword,
      });
      const token = res?.token ?? res?.sessionToken;
      if (token) setToken(token);
      onDone();
    }, 'Business set up. Welcome to Zorvian!');
  }
  return (
    <AuthLayout wide tagline={<>Set up once. <em>Run everything offline.</em></>}>
      <div className="page-eyebrow">First-run setup</div>
      <h1>Set up your business</h1>
      <p className="auth-sub">Create your business profile and the owner (admin) account.</p>
      {error && <div className="error-box" style={{ marginBottom: 14 }}>{error}</div>}
      <div className="section-title">Business profile</div>
      <div className="form-grid">
        <Field label="Business name *"><input value={f.businessName} onChange={(e) => set('businessName', e.target.value)} /></Field>
        <Field label="Owner name"><input value={f.ownerName} onChange={(e) => set('ownerName', e.target.value)} /></Field>
        <Field label="Phone"><input value={f.phone} placeholder="01XXXXXXXXX" onChange={(e) => set('phone', e.target.value)} /></Field>
        <Field label="Address"><input value={f.address} onChange={(e) => set('address', e.target.value)} /></Field>
      </div>
      <div className="section-title">Owner (admin) account</div>
      <div className="form-grid">
        <Field label="Admin username *"><input value={f.adminUsername} onChange={(e) => set('adminUsername', e.target.value)} /></Field>
        <span />
        <Field label="Admin password *" hint="At least 6 characters.">
          <input type="password" value={f.adminPassword}
            onChange={(e) => set('adminPassword', e.target.value)} /></Field>
        <Field label="Confirm password *"><input type="password" value={f.confirm}
          onChange={(e) => set('confirm', e.target.value)} /></Field>
      </div>
      <button className="btn primary" disabled={busy} onClick={submit}>
        Create business &amp; admin account</button>
    </AuthLayout>
  );
}

function Login({ status, onDone }: { status: SystemStatus; onDone: () => void }) {
  const { run, busy } = useAction();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const submit = () => run(async () => {
    const res = await call('auth.login', { username: username.trim(), password });
    const token = typeof res === 'string' ? res : res?.token ?? res?.sessionToken;
    if (!token) throw new Error('Sign-in succeeded but no session token was returned.');
    setToken(token);
    onDone();
  }, 'Signed in.');
  return (
    <AuthLayout tagline={<>Welcome back to your <em>command centre.</em></>}>
      <div className="page-eyebrow">Sign in</div>
      <h1>{nameOf(status.business, 'Welcome back')}</h1>
      <p className="auth-sub">Sign in to Zorvian Commerce Suite.</p>
      <div className="grid" style={{ gap: 14 }}>
        <Field label="Username"><input value={username} autoFocus autoComplete="username"
          onChange={(e) => setUsername(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()} /></Field>
        <Field label="Password"><input type="password" value={password} autoComplete="current-password"
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()} /></Field>
      </div>
      <button className="btn primary"
        disabled={busy || !username.trim() || !password} onClick={submit}>Sign in</button>
      <p className="auth-note"><WifiOff size={15} />
        <span>Mode: {titleCase(status.mode)}{status.hostUrl ? ` · ${status.hostUrl}` : ''} · Fully offline</span></p>
    </AuthLayout>
  );
}

function Shell() {
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [page, setPage] = useState('dashboard');
  const [theme, setTheme] = useState(() => localStorage.getItem('zorvian.theme') || 'light');
  const [globalSearch, setGlobalSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchResults, setSearchResults] = useState<{ orders: Row[]; products: Row[]; customers: Row[] }>(
    { orders: [], products: [], customers: [] });
  const [searching, setSearching] = useState(false);
  const [newOrderSignal, setNewOrderSignal] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('zorvian.theme', theme);
  }, [theme]);

  const refreshStatus = useCallback(async () => {
    try {
      const s = await call<SystemStatus>('system.status', {});
      setStatus(s); setStatusError(null);
      if (s.licensed && getToken()) {
        try { setMe(await call('auth.me', {})); }
        catch { setToken(null); setMe(null); }
      } else setMe(null);
    } catch (e: any) {
      setStatusError(e?.message || 'Could not reach the Zorvian service.');
    }
  }, []);
  useEffect(() => { refreshStatus(); }, [refreshStatus]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault(); setPage('orders'); setNewOrderSignal((n) => n + 1);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const can = useCallback((module: string, action = 'view') =>
    canDo(me?.permissions, v(me, 'roleName', 'role'), module, action), [me]);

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
    me, status, can, nav: setPage, refreshStatus, globalSearch, newOrderSignal,
  } : null, [me, status, can, refreshStatus, globalSearch, newOrderSignal]);

  if (statusError && !status) return (
    <AuthLayout tagline={<>Something needs <em>your attention.</em></>}>
      <div className="page-eyebrow">Connection</div>
      <h1>Could not start Zorvian</h1>
      <p className="auth-sub">The local Zorvian service did not respond.</p>
      <ErrorBox msg={statusError} onRetry={refreshStatus} />
    </AuthLayout>);
  if (!status) return (
    <div className="auth">
      <div style={{ display: 'grid', placeItems: 'center', gap: 6 }}>
        <BrandMark size={34} />
        <Spinner />
      </div>
    </div>);
  if (!status.licensed) return <Activation status={status} onDone={refreshStatus} />;
  const needsSetup = status.needsSetup === true || status.setupComplete === false || !status.business;
  if (needsSetup && !me) return <Setup onDone={refreshStatus} />;
  if (!me || !ctx) return <Login status={status} onDone={refreshStatus} />;

  const visibleNav = NAV.filter((n) => can(n.module, 'view'));
  const active = visibleNav.find((n) => n.key === page) ?? visibleNav[0] ?? NAV[0];
  const ActivePage = active.page;
  const modeLabel = status.mode === 'host' ? 'LAN Host' : status.mode === 'client' ? 'LAN Client' : 'Standalone';
  const businessName = nameOf(status.business, 'Zorvian');
  const userName = nameOf(me, String(me.username ?? 'User'));
  const roleName = v(me, 'roleName') ?? (typeof me.role === 'string' ? me.role : nameOf(me.role, ''));

  async function logout() {
    try { await call('auth.logout', {}); } catch { /* session already gone */ }
    setToken(null); setMe(null); setPage('dashboard'); refreshStatus();
  }

  return (
    <Ctx.Provider value={ctx}>
      <div className="shell">
        <aside className="sidebar">
          <Brand />
          <span className="side-chip"><BadgeCheck size={13} /> Licensed · Fully offline</span>
          <nav className="nav" aria-label="Main">
            {NAV_GROUPS.map((g) => {
              const items = g.items.filter((n) => can(n.module, 'view'));
              if (!items.length) return null;
              return (
                <div key={g.group} style={{ display: 'contents' }}>
                  <div className="nav-group">{g.group}</div>
                  {items.map((n) => (
                    <button key={n.key} className={active.key === n.key ? 'active' : ''}
                      onClick={() => setPage(n.key)} title={n.label}
                      aria-current={active.key === n.key ? 'page' : undefined}>
                      <span className="nav-ic"><n.icon size={17} /></span>
                      <span className="lbl">{n.label}</span>
                    </button>
                  ))}
                </div>
              );
            })}
          </nav>
          <div className="side-card">
            <div className="side-biz">
              <span className="avatar gold">{initials(businessName)}</span>
              <div className="side-biz-text grow">
                <b title={businessName}>{businessName}</b>
                <span title={`${userName}${roleName ? ` · ${roleName}` : ''}`}>
                  {userName}{roleName ? ` · ${roleName}` : ''}</span>
              </div>
            </div>
            <div className="side-meta">
              <span className="pill-dot" />
              <span><b>{modeLabel}</b> mode</span>
              <span className="grow" />
              <span>Zorvian {status.version ?? ''}</span>
            </div>
          </div>
        </aside>
        <div className="main">
          <header className="topbar">
            <div className="top-context">
              <div className="top-title">{active.label}</div>
              <div className="top-sub">{active.group} · {businessName}</div>
            </div>
            <div className="search grow" style={{ position: 'relative' }}>
              <SearchInput value={globalSearch} inputRef={searchRef} kbdHint="Ctrl K"
                onChange={(val) => { setGlobalSearch(val); setSearchOpen(true); }}
                placeholder="Search orders, products, customers…" />
              {searchOpen && globalSearch.trim().length >= 2 && (
                <div className="global-results">
                  {searching && <div className="picker-note">Searching…</div>}
                  {!searching && !searchResults.orders.length && !searchResults.products.length
                    && !searchResults.customers.length && (
                    <div className="picker-note">No orders, products or customers match “{globalSearch.trim()}”.</div>)}
                  {([
                    ['orders', 'Orders', searchResults.orders,
                      (o: Row) => `#${v(o, 'orderNo', 'order_no', 'id')} · ${v(o, 'customerName', 'customer_name') ?? ''}`,
                      (o: Row) => fmtMoney(v(o, 'totalPaisa', 'total_paisa'))],
                    ['products', 'Products', searchResults.products,
                      (p: Row) => nameOf(p),
                      (p: Row) => String(v(p, 'sku') ?? '')],
                    ['customers', 'Customers', searchResults.customers,
                      (c: Row) => nameOf(c),
                      (c: Row) => String(v(c, 'phone') ?? '')],
                  ] as const).map(([pageKey, heading, rows, main, sub]) => rows.length > 0 && (
                    <div key={pageKey}>
                      <h4>{heading}</h4>
                      {rows.map((r) => (
                        <button key={r.id} className="picker-item"
                          onMouseDown={(e) => { e.preventDefault(); setPage(pageKey); setSearchOpen(false); }}>
                          <span>{main(r)}</span><span className="picker-sub">{sub(r)}</span>
                        </button>))}
                    </div>))}
                  <div className="picker-note" style={{ borderTop: '1px solid var(--border)' }}>
                    Selecting a result opens that module with “{globalSearch.trim()}” applied as its search.</div>
                </div>)}
            </div>
            <span className={`badge ${status.mode === 'standalone' ? 'info' : 'ok'}`}>
              <span className="pill-dot" />{modeLabel}
            </span>
            <span className="badge gold"><BadgeCheck size={13} /> Licensed</span>
            <button className="icon-btn" title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
              {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}</button>
            <div className="user-chip" title={`${userName}${roleName ? ` · ${roleName}` : ''}`}>
              <span className="avatar">{initials(userName)}</span>
              <div className="u-text">
                <div className="u-name">{userName}</div>
                <div className="u-role">{roleName}</div>
              </div>
            </div>
            <button className="btn" onClick={logout} title="Logout">
              <LogOut size={15} /> <span className="logout-lbl">Logout</span></button>
          </header>
          <main className="content">
            <ActivePage key={active.key} />
          </main>
        </div>
      </div>
    </Ctx.Provider>
  );
}

export default function App() {
  return <UiProvider><Shell /></UiProvider>;
}
