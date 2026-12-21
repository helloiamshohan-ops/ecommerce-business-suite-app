import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3, Bell, Boxes, Building2, ClipboardList, HandCoins, Info, LayoutDashboard,
  LogOut, Moon, Package, Receipt, RotateCcw, Settings as SettingsIcon, ShoppingBag,
  Sun, TrendingUp, Truck, UserRound, Users, Wallet, Landmark,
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

const NAV = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, module: 'dashboard', page: Dashboard },
  { key: 'orders', label: 'Orders', icon: ClipboardList, module: 'orders', page: Orders },
  { key: 'products', label: 'Products', icon: Package, module: 'products', page: Products },
  { key: 'inventory', label: 'Inventory', icon: Boxes, module: 'inventory', page: Inventory },
  { key: 'customers', label: 'Customers', icon: UserRound, module: 'customers', page: Customers },
  { key: 'suppliers', label: 'Suppliers', icon: Building2, module: 'suppliers', page: Suppliers },
  { key: 'purchases', label: 'Purchases', icon: ShoppingBag, module: 'purchases', page: Purchases },
  { key: 'couriers', label: 'Couriers', icon: Truck, module: 'couriers', page: Couriers },
  { key: 'payments', label: 'Payments', icon: HandCoins, module: 'payments', page: Payments },
  { key: 'expenses', label: 'Expenses', icon: Receipt, module: 'expenses', page: Expenses },
  { key: 'income', label: 'Income', icon: TrendingUp, module: 'income', page: Income },
  { key: 'accounting', label: 'Accounting', icon: Landmark, module: 'accounting', page: Accounting },
  { key: 'returns', label: 'Returns', icon: RotateCcw, module: 'returns', page: Returns },
  { key: 'reports', label: 'Reports', icon: BarChart3, module: 'reports', page: Reports },
  { key: 'users', label: 'Staff & Users', icon: Users, module: 'users', page: UsersPage },
  { key: 'notifications', label: 'Notifications', icon: Bell, module: 'dashboard', page: Notifications },
  { key: 'settings', label: 'Settings', icon: SettingsIcon, module: 'settings', page: Settings },
  { key: 'about', label: 'About', icon: Info, module: 'dashboard', page: About },
];

function Brand() {
  return (
    <div className="brand">
      <div className="brand-mark">Z</div>
      <div><b>Zorvian</b><span>Commerce Suite</span></div>
    </div>
  );
}

function Activation({ status, onDone }: { status: SystemStatus; onDone: () => void }) {
  const { toast } = useUi();
  const { run, busy } = useAction();
  const [licenseKey, setLicenseKey] = useState('');
  return (
    <div className="auth"><div className="card">
      <Brand />
      <h1 style={{ fontSize: 20 }}>Activate Zorvian</h1>
      <p className="muted">This copy is licensed per device. Send the device ID below to the developer
        (Shohan Khan, helloiamshohan@gmail.com), then paste the licence key you receive.</p>
      <label>Your device ID</label>
      <div className="row" style={{ marginBottom: 16 }}>
        <div className="device-id grow">{status.deviceId}</div>
        <button className="btn" onClick={() => { navigator.clipboard?.writeText(status.deviceId); toast('Device ID copied.'); }}>
          Copy</button>
      </div>
      <Field label="Licence key">
        <textarea value={licenseKey} placeholder="ZORV1.…" onChange={(e) => setLicenseKey(e.target.value)} />
      </Field>
      <button className="btn primary" style={{ width: '100%', justifyContent: 'center', marginTop: 16, padding: 12 }}
        disabled={busy || !licenseKey.trim()}
        onClick={() => run(async () => {
          await call('system.activate', { licenseKey: licenseKey.trim() });
          onDone();
        }, 'Licence activated. Welcome to Zorvian!')}>
        Activate licence</button>
      <p className="muted small" style={{ marginTop: 12 }}>Activation works fully offline — the licence is
        cryptographically verified on this device.</p>
    </div></div>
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
    <div className="auth"><div className="card" style={{ maxWidth: 'min(820px,94vw)' }}>
      <Brand />
      <h1 style={{ fontSize: 20 }}>Set up your business</h1>
      <p className="muted">First-run setup — create your business profile and the owner (admin) account.</p>
      {error && <div className="error-box" style={{ marginBottom: 12 }}>{error}</div>}
      <div className="grid cols2">
        <Field label="Business name *"><input value={f.businessName} onChange={(e) => set('businessName', e.target.value)} /></Field>
        <Field label="Owner name"><input value={f.ownerName} onChange={(e) => set('ownerName', e.target.value)} /></Field>
        <Field label="Phone"><input value={f.phone} placeholder="01XXXXXXXXX" onChange={(e) => set('phone', e.target.value)} /></Field>
        <Field label="Address"><input value={f.address} onChange={(e) => set('address', e.target.value)} /></Field>
        <Field label="Admin username *"><input value={f.adminUsername} onChange={(e) => set('adminUsername', e.target.value)} /></Field>
        <span />
        <Field label="Admin password *"><input type="password" value={f.adminPassword}
          onChange={(e) => set('adminPassword', e.target.value)} /></Field>
        <Field label="Confirm password *"><input type="password" value={f.confirm}
          onChange={(e) => set('confirm', e.target.value)} /></Field>
      </div>
      <button className="btn primary" style={{ width: '100%', justifyContent: 'center', marginTop: 18, padding: 12 }}
        disabled={busy} onClick={submit}>Create business & admin account</button>
    </div></div>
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
    <div className="auth"><div className="card" style={{ maxWidth: 'min(520px,94vw)' }}>
      <Brand />
      <h1 style={{ fontSize: 20 }}>{nameOf(status.business, 'Welcome back')}</h1>
      <p className="muted">Sign in to Zorvian Commerce Suite.</p>
      <div className="grid" style={{ gap: 12 }}>
        <Field label="Username"><input value={username} autoFocus autoComplete="username"
          onChange={(e) => setUsername(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()} /></Field>
        <Field label="Password"><input type="password" value={password} autoComplete="current-password"
          onChange={(e) => setPassword(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()} /></Field>
      </div>
      <button className="btn primary" style={{ width: '100%', justifyContent: 'center', marginTop: 18, padding: 12 }}
        disabled={busy || !username.trim() || !password} onClick={submit}>Sign in</button>
      <p className="muted small" style={{ marginTop: 12 }}>
        Mode: {titleCase(status.mode)}{status.hostUrl ? ` · ${status.hostUrl}` : ''} · Fully offline</p>
    </div></div>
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
    <div className="auth"><div className="card"><Brand />
      <ErrorBox msg={statusError} onRetry={refreshStatus} /></div></div>);
  if (!status) return <div className="auth"><Spinner /></div>;
  if (!status.licensed) return <Activation status={status} onDone={refreshStatus} />;
  const needsSetup = status.needsSetup === true || status.setupComplete === false || !status.business;
  if (needsSetup && !me) return <Setup onDone={refreshStatus} />;
  if (!me || !ctx) return <Login status={status} onDone={refreshStatus} />;

  const visibleNav = NAV.filter((n) => can(n.module, 'view'));
  const active = visibleNav.find((n) => n.key === page) ?? visibleNav[0] ?? NAV[0];
  const ActivePage = active.page;

  async function logout() {
    try { await call('auth.logout', {}); } catch { /* session already gone */ }
    setToken(null); setMe(null); setPage('dashboard'); refreshStatus();
  }

  return (
    <Ctx.Provider value={ctx}>
      <div className="shell">
        <aside className="sidebar">
          <Brand />
          <nav className="nav">
            {visibleNav.map((n) => (
              <button key={n.key} className={active.key === n.key ? 'active' : ''}
                onClick={() => setPage(n.key)} title={n.label}>
                <n.icon size={18} /><span className="lbl">{n.label}</span>
              </button>
            ))}
          </nav>
          <div style={{ marginTop: 'auto', padding: '14px 18px', fontSize: 11.5, opacity: .75 }}>
            Zorvian {status.version ?? ''} · {titleCase(status.mode)} mode
          </div>
        </aside>
        <div className="main">
          <header className="topbar">
            <div className="search grow" style={{ maxWidth: 430, position: 'relative' }}>
              <SearchInput value={globalSearch} inputRef={searchRef}
                onChange={(val) => { setGlobalSearch(val); setSearchOpen(true); }}
                placeholder="Search orders, products, customers… (Ctrl+K)" />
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
              {status.mode === 'host' ? 'LAN Host' : status.mode === 'client' ? 'LAN Client' : 'Standalone'}
            </span>
            <b className="nowrap">{nameOf(status.business, 'Zorvian')}</b>
            <button className="btn ghost icon" title={theme === 'dark' ? 'Light mode' : 'Dark mode'}
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
              {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</button>
            <div className="row" style={{ gap: 8 }}>
              <Wallet size={17} color="var(--muted)" />
              <div style={{ lineHeight: 1.2 }}>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{nameOf(me, String(me.username ?? 'User'))}</div>
                <div className="muted" style={{ fontSize: 11.5 }}>
                  {v(me, 'roleName') ?? (typeof me.role === 'string' ? me.role : nameOf(me.role, ''))}</div>
              </div>
            </div>
            <button className="btn" onClick={logout}><LogOut size={15} /> Logout</button>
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
