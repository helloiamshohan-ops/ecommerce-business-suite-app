import { useEffect, useState } from 'react';
import { AlertTriangle, Bell, Building2, CheckCircle2, Clock, Copy, DatabaseBackup, Globe2, HandCoins, KeyRound, Network, PackageX, Pencil, Plus, Printer, Save, ShieldCheck, Trash2, Users as UsersIcon } from 'lucide-react';
import { call } from '../api';
import { Empty, ErrorBox, Field, Modal, PageHead, Spinner, StatusBadge, useAction, useLoad, useUi } from '../components/ui';
import { useApp } from '../context';
import { PERMISSION_ACTIONS, PERMISSION_MODULES, type Row } from '../types';
import { asRows, fmtDate, fmtDateTime, fmtMoney, nameOf, titleCase, v } from '../utils';

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';

/* ---------------- Users & Roles ---------------- */
type PermMap = Record<string, Record<string, boolean>>;
function toPermMap(perms: any): PermMap {
  const out: PermMap = {};
  for (const m of PERMISSION_MODULES) {
    out[m] = {};
    for (const a of PERMISSION_ACTIONS) {
      if (Array.isArray(perms)) out[m][a] = perms.includes('*') || perms.includes(`${m}.${a}`) || perms.includes(`${m}.*`);
      else if (perms && typeof perms === 'object') {
        const mm = perms[m];
        out[m][a] = mm === true || mm === '*' || (Array.isArray(mm) && (mm.includes(a) || mm.includes('*'))) ||
          (!!mm && typeof mm === 'object' && !!(mm[a] ?? mm['*']));
      } else out[m][a] = false;
    }
  }
  return out;
}

export function Users() {
  const { can } = useApp();
  const { confirm } = useUi();
  const { run, busy } = useAction();
  const users = useLoad(() => call('users.list', { limit: 200 }), []);
  const roles = useLoad(() => call('roles.list', {}), []);
  const [userForm, setUserForm] = useState<Row | null | undefined>(undefined);
  const [uf, setUf] = useState({ name: '', username: '', password: '', roleId: '', phone: '', active: 'true' });
  const [roleForm, setRoleForm] = useState<Row | null | undefined>(undefined);
  const [roleName, setRoleName] = useState('');
  const [perms, setPerms] = useState<PermMap>(() => toPermMap(null));
  const [pwOpen, setPwOpen] = useState(false);
  const [pw, setPw] = useState({ current: '', next: '' });

  const roleRows = asRows(roles.data);
  const openUser = (u: Row | null) => {
    setUf({ name: nameOf(u, ''), username: String(v(u, 'username') ?? ''), password: '',
      roleId: String(v(u, 'roleId', 'role_id') ?? ''), phone: String(v(u, 'phone') ?? ''),
      active: v(u, 'active', 'isActive') === false ? 'false' : 'true' });
    setUserForm(u);
  };
  const openRole = (r: Row | null) => {
    setRoleName(r ? nameOf(r, '') : '');
    let p = v(r, 'permissions');
    if (typeof p === 'string') { try { p = JSON.parse(p); } catch { p = null; } }
    setPerms(toPermMap(p));
    setRoleForm(r);
  };

  return (
    <div>
      <PageHead eyebrow="Admin · Staff & access" title="Staff & Users" sub="Accounts, roles and module permissions. Financial data stays restricted to authorised users.">
        <button className="btn outline" onClick={() => setPwOpen(true)}><KeyRound size={16} /> Change my password</button>
        {can('users', 'create') && <>
          <button className="btn outline" onClick={() => openRole(null)}><Plus size={16} /> New role</button>
          <button className="btn gold" onClick={() => openUser(null)}><Plus size={16} /> Add user</button>
        </>}
      </PageHead>

      <div className="card-head">
        <h3 className="grow">Users</h3>
        <span className="chip"><UsersIcon size={14} /> <span className="num">{asRows(users.data).length}</span> account(s)</span>
      </div>
      {users.loading && <Spinner />}
      {users.error && <ErrorBox msg={users.error} onRetry={users.reload} />}
      {!users.loading && !users.error && (asRows(users.data).length === 0
        ? <div className="card"><Empty msg="No users yet." /></div>
        : (
          <div className="table-wrap"><table>
            <thead><tr><th>User</th><th>Role</th><th>Phone</th><th>Status</th><th></th></tr></thead>
            <tbody>{asRows(users.data).map((u) => (
              <tr key={u.id}>
                <td><div className="row"><span className="avatar" aria-hidden>{initials(nameOf(u))}</span>
                  <div><b>{nameOf(u)}</b><div className="muted small">@{v(u, 'username') ?? ''}</div></div></div></td>
                <td><span className="badge info"><span className="pill-dot" />
                  {v(u, 'roleName', 'role_name') ?? (typeof u.role === 'string' ? u.role : nameOf(u.role, '—'))}</span></td>
                <td>{v(u, 'phone') ?? '—'}</td>
                <td><StatusBadge status={v(u, 'active', 'isActive') === false ? 'inactive' : 'active'} /></td>
                <td className="nowrap right">
                  {can('users', 'edit') && <button className="icon-btn ghost" title="Edit" onClick={() => openUser(u)}><Pencil size={16} /></button>}
                  {can('users', 'delete') && (
                    <button className="icon-btn ghost" title="Delete" onClick={async () => {
                      if (await confirm('Delete this user?', `${nameOf(u)} will no longer be able to sign in.`,
                        { danger: true, okLabel: 'Delete user' }))
                        run(async () => { await call('users.delete', { id: u.id }); users.reload(); }, 'User deleted.');
                    }}><Trash2 size={16} color="var(--danger)" /></button>)}
                </td>
              </tr>))}
            </tbody>
          </table></div>
        ))}

      <div className="card-head" style={{ marginTop: 24 }}>
        <h3 className="grow">Roles & permissions</h3>
        <span className="chip"><ShieldCheck size={14} /> <span className="num">{roleRows.length}</span> role(s)</span>
      </div>
      {roles.loading && <Spinner />}
      {roles.error && <ErrorBox msg={roles.error} onRetry={roles.reload} />}
      {!roles.loading && !roles.error && (
        <div className="grid cols3">
          {roleRows.map((r) => (
            <div className="card" key={r.id}>
              <div className="card-head"><span className="avatar" aria-hidden><ShieldCheck size={17} /></span>
                <div className="grow"><b>{nameOf(r)}</b>
                  <div className="muted small">Module access for this role</div></div>
                {can('users', 'edit') && (
                  <button className="btn sm outline" onClick={() => openRole(r)}><Pencil size={13} /> Permissions</button>)}
              </div>
              {(() => { const m = toPermMap(typeof r.permissions === 'string'
                ? (() => { try { return JSON.parse(r.permissions); } catch { return null; } })() : r.permissions);
                const granted = PERMISSION_MODULES.filter((mod) => PERMISSION_ACTIONS.some((a) => m[mod][a]));
                return granted.length
                  ? <div className="row wrap">{granted.map((mod) =>
                      <span key={mod} className="chip">{titleCase(mod)}</span>)}</div>
                  : <p className="muted small">No module access granted.</p>; })()}
            </div>
          ))}
        </div>
      )}

      {userForm !== undefined && (
        <Modal title={userForm?.id ? 'Edit user' : 'Add user'} onClose={() => setUserForm(undefined)}
          footer={<><button className="btn" onClick={() => setUserForm(undefined)}>Cancel</button>
            <button className="btn primary" disabled={busy || !uf.username.trim() || (!userForm?.id && !uf.password)}
              onClick={() => run(async () => {
                const payload: Row = { name: uf.name, username: uf.username, phone: uf.phone,
                  roleId: uf.roleId || null, active: uf.active === 'true' };
                if (uf.password) payload.password = uf.password;
                if (userForm?.id) await call('users.update', { id: userForm.id, data: payload });
                else await call('users.create', { data: payload });
                setUserForm(undefined); users.reload();
              }, 'User saved.')}>Save user</button></>}>
          <div className="grid cols2 form-grid">
            <Field label="Full name"><input value={uf.name} onChange={(e) => setUf({ ...uf, name: e.target.value })} /></Field>
            <Field label="Username *"><input value={uf.username} onChange={(e) => setUf({ ...uf, username: e.target.value })} /></Field>
            <Field label={userForm?.id ? 'New password (leave blank to keep)' : 'Password *'}>
              <input type="password" value={uf.password} onChange={(e) => setUf({ ...uf, password: e.target.value })} /></Field>
            <Field label="Role"><select value={uf.roleId} onChange={(e) => setUf({ ...uf, roleId: e.target.value })}>
              <option value="">Select role…</option>
              {roleRows.map((r) => <option key={r.id} value={r.id}>{nameOf(r)}</option>)}</select></Field>
            <Field label="Phone"><input value={uf.phone} onChange={(e) => setUf({ ...uf, phone: e.target.value })} /></Field>
            <Field label="Status"><select value={uf.active} onChange={(e) => setUf({ ...uf, active: e.target.value })}>
              <option value="true">Active</option><option value="false">Inactive</option></select></Field>
          </div>
        </Modal>
      )}

      {roleForm !== undefined && (
        <Modal wide title={roleForm?.id ? `Permissions — ${nameOf(roleForm)}` : 'New role'} onClose={() => setRoleForm(undefined)}
          footer={<><button className="btn" onClick={() => setRoleForm(undefined)}>Cancel</button>
            <button className="btn primary" disabled={busy || !roleName.trim()} onClick={() => run(async () => {
              const payload = { name: roleName.trim(), permissions: perms };
              if (roleForm?.id) await call('roles.update', { id: roleForm.id, data: payload });
              else await call('roles.create', { data: payload });
              setRoleForm(undefined); roles.reload();
            }, 'Role saved.')}>Save role</button></>}>
          <Field label="Role name *"><input value={roleName} onChange={(e) => setRoleName(e.target.value)} /></Field>
          <div className="table-wrap" style={{ marginTop: 14, boxShadow: 'none' }}>
            <table style={{ minWidth: 0 }}>
              <thead><tr><th>Module</th>{PERMISSION_ACTIONS.map((a) => <th key={a}>{titleCase(a)}</th>)}</tr></thead>
              <tbody>{PERMISSION_MODULES.map((m) => (
                <tr key={m}><td><b>{titleCase(m)}</b></td>
                  {PERMISSION_ACTIONS.map((a) => (
                    <td key={a}><input type="checkbox" style={{ width: 'auto' }} checked={perms[m][a]}
                      aria-label={`${m} ${a}`}
                      onChange={(e) => setPerms({ ...perms, [m]: { ...perms[m], [a]: e.target.checked } })} /></td>))}
                </tr>))}
              </tbody>
            </table>
          </div>
        </Modal>
      )}

      {pwOpen && (
        <Modal title="Change my password" onClose={() => setPwOpen(false)}
          footer={<><button className="btn" onClick={() => setPwOpen(false)}>Cancel</button>
            <button className="btn primary" disabled={busy || !pw.current || pw.next.length < 6}
              onClick={() => run(async () => {
                await call('auth.changePassword', { currentPassword: pw.current, newPassword: pw.next });
                setPwOpen(false); setPw({ current: '', next: '' });
              }, 'Password changed.')}>Change password</button></>}>
          <div className="grid form-grid">
            <Field label="Current password"><input type="password" value={pw.current}
              onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
            <Field label="New password (min. 6 characters)"><input type="password" value={pw.next}
              onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
          </div>
        </Modal>
      )}
    </div>
  );
}

/* ---------------- Notifications ---------------- */
export function Notifications() {
  const { nav } = useApp();
  const { data, error, loading, reload } = useLoad<Row>(() => call('dashboard.summary', {}), []);
  const products = useLoad(() => call('products.list', { limit: 500 }), []);
  const low = asRows(products.data).filter((p) => {
    const s = Number(v(p, 'stock', 'currentStock', 'current_stock') ?? 0);
    const min = Number(v(p, 'minStock', 'min_stock') ?? 0);
    return s <= min;
  });
  const notes: any[] = Array.isArray(data?.notifications) ? data.notifications : [];
  return (
    <div>
      <PageHead eyebrow="Admin · Alerts" title="Notifications" sub="Low stock, pending orders, dues and courier alerts." />
      {loading && <Spinner />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {data && (
        <>
          <div className="kpis" style={{ marginBottom: 16 }}>
            <div className="kpi"><div className="ic"><PackageX size={19} /></div>
              <div className="val num">{low.length}</div><div className="lbl">Low / out of stock products</div></div>
            <div className="kpi"><div className="ic"><Clock size={19} /></div>
              <div className="val money">{fmtMoney(v(data, 'courierPendingPaisa', 'courierPending'))}</div>
              <div className="lbl">Courier COD pending</div></div>
            <div className="kpi"><div className="ic"><HandCoins size={19} /></div>
              <div className="val money">{fmtMoney(v(data, 'customerDuePaisa', 'customerDue'))}</div>
              <div className="lbl">Customer due</div></div>
            <div className="kpi"><div className="ic"><AlertTriangle size={19} /></div>
              <div className="val money">{fmtMoney(v(data, 'supplierDuePaisa', 'supplierDue'))}</div>
              <div className="lbl">Supplier due</div></div>
          </div>
          {low.length > 0
            ? <div className="banner warn" style={{ marginBottom: 16 }}><AlertTriangle size={16} />
                <span><b className="num">{low.length}</b> product(s) are low or out of stock — restock soon to avoid lost sales.</span></div>
            : <div className="banner ok" style={{ marginBottom: 16 }}><CheckCircle2 size={16} />
                <span>Stock levels are healthy — no low-stock products.</span></div>}
          <div className="card" style={{ marginBottom: 16 }}>
            <div className="card-head"><Bell size={17} />
              <h3 className="grow">Business alerts</h3>
              <span className="chip"><span className="num">{notes.length}</span> alert(s)</span></div>
            {notes.length === 0 ? <Empty msg="All clear — no alerts right now." />
              : notes.map((n: any, i: number) => (
                <div key={i} className="list-row">
                  <span className="badge warn"><span className="pill-dot" />Alert</span>
                  <span className="grow">{typeof n === 'string' ? n : (n.message ?? n.title ?? JSON.stringify(n))}</span>
                  {n?.count !== undefined && <b className="num">{n.count}</b>}
                </div>))}
          </div>
          <div className="card">
            <div className="card-head"><PackageX size={17} />
              <h3 className="grow">Low stock products</h3>
              <button className="btn sm outline" onClick={() => nav('inventory')}>Open inventory</button></div>
            {products.loading && <Spinner />}
            {low.length === 0 && !products.loading ? <Empty msg="No low-stock products." /> : (
              <table style={{ minWidth: 0 }}><thead><tr><th>Product</th><th className="right">Stock</th><th className="right">Min stock</th><th></th></tr></thead>
                <tbody>{low.map((p) => {
                  const s = Number(v(p, 'stock', 'currentStock', 'current_stock') ?? 0);
                  return (
                  <tr key={p.id}>
                    <td><div className="row"><span className="avatar" aria-hidden>{initials(nameOf(p))}</span>
                      <div><b>{nameOf(p)}</b><div className="muted small">{v(p, 'sku') ?? ''}</div></div></div></td>
                    <td className="right">{s <= 0
                      ? <span className="badge danger"><span className="pill-dot" />Out of stock</span>
                      : <span className="badge warn"><span className="pill-dot" /><span className="num">{s}</span></span>}</td>
                    <td className="right num muted">{v(p, 'minStock', 'min_stock') ?? 0}</td>
                    <td className="right"><button className="btn sm outline" onClick={() => nav('inventory')}>Open inventory</button></td></tr>);
                })}
                </tbody></table>)}
          </div>
        </>
      )}
    </div>
  );
}

/* ---------------- Settings ---------------- */
export function Settings() {
  const { status, refreshStatus, can } = useApp();
  const { toast, confirm } = useUi();
  const { run, busy } = useAction();
  const settings = useLoad<Row>(() => call('settings.get', {}), []);
  const backups = useLoad(() => call('backup.list', {}), []);
  const lan = useLoad<Row>(() => call('lan.status', {}), []);
  const [f, setF] = useState<Row>({});
  const [port, setPort] = useState('47821');
  const [hostUrl, setHostUrl] = useState('');
  const [backupDir, setBackupDir] = useState('');

  useEffect(() => { if (settings.data) setF({ ...settings.data }); }, [settings.data]);
  const get = (k: string, alt?: string) => String(f[k] ?? (alt ? f[alt] : '') ?? '');
  const set = (k: string, val: string) => setF({ ...f, [k]: val });
  const setRaw = (k: string, val: unknown) => setF({ ...f, [k]: val });

  const textField = (label: string, key: string, alt?: string, placeholder?: string) => (
    <Field label={label}><input value={get(key, alt)} placeholder={placeholder}
      onChange={(e) => set(key, e.target.value)} /></Field>
  );

  const saveSettings = () => run(async () => {
    await call('settings.update', { data: f });
    await refreshStatus(); settings.reload();
  }, 'Settings saved.');

  return (
    <div>
      <PageHead eyebrow="Admin · Settings" title="Settings" sub="Business profile, printing, LAN multi-PC, backup and licence.">
        {can('settings', 'edit') && (
          <button className="btn gold" disabled={busy} onClick={saveSettings}>
            <Save size={16} /> Save settings</button>)}
      </PageHead>
      {settings.loading && <Spinner />}
      {settings.error && <ErrorBox msg={settings.error} onRetry={settings.reload} />}
      {!settings.loading && !settings.error && (
        <div className="grid cols2" style={{ alignItems: 'start' }}>
          <div className="card">
            <div className="card-head"><span className="avatar" aria-hidden><Building2 size={17} /></span>
              <div><h3>Business profile</h3>
                <p className="muted small">Shown on invoices, delivery slips and labels.</p></div></div>
            <div className="grid cols2 form-grid">
              {textField('Business name', 'businessName', 'name')}
              {textField('Owner name', 'ownerName')}
              {textField('Phone', 'phone')}
              {textField('Email', 'email')}
              {textField('Website', 'website')}
              {textField('Logo (file path or data URL)', 'logo')}
            </div>
            <div style={{ marginTop: 12 }}>
              <Field label="Address"><textarea value={get('address')} onChange={(e) => set('address', e.target.value)} /></Field>
            </div>
          </div>

          <div className="card">
            <div className="card-head"><span className="avatar" aria-hidden><Globe2 size={17} /></span>
              <div><h3>Regional & valuation</h3>
                <p className="muted small">Currency, date and number formats for Bangladesh.</p></div></div>
            <div className="grid cols2 form-grid">
              <Field label="Currency"><select value={get('currency') || 'BDT'} onChange={(e) => set('currency', e.target.value)}>
                <option value="BDT">Bangladeshi Taka (৳ / BDT)</option></select></Field>
              <Field label="Date format"><select value={get('dateFormat') || 'DD MMM YYYY'}
                onChange={(e) => set('dateFormat', e.target.value)}>
                {['DD MMM YYYY', 'DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'].map((d) => <option key={d}>{d}</option>)}</select></Field>
              <Field label="Time format"><select value={get('timeFormat') || '12h'} onChange={(e) => set('timeFormat', e.target.value)}>
                <option value="12h">12-hour</option><option value="24h">24-hour</option></select></Field>
              <Field label="Decimal places"><select value={get('decimalPrecision') || '2'}
                onChange={(e) => set('decimalPrecision', e.target.value)}>
                <option value="0">0</option><option value="2">2</option></select></Field>
            </div>
            <div className="divider" />
            <h3 className="section-title">Inventory valuation</h3>
            <Field label="Costing method">
              <select value="fifo" disabled aria-label="Costing method (FIFO only)">
                <option value="fifo">FIFO (first in, first out)</option>
              </select></Field>
            <p className="muted small" style={{ marginTop: 8 }}>
              Stock cost and COGS are calculated with FIFO cost layers. Weighted-average
              valuation is not available in this version, so it is not offered here.</p>
          </div>

          <div className="card">
            <div className="card-head"><span className="avatar" aria-hidden><Printer size={17} /></span>
              <div><h3>Print customisation</h3>
                <p className="muted small">Thermal labels (58mm / 80mm), A4 delivery slip and invoice.</p></div></div>
            <div className="grid cols2 form-grid">
              {textField('Header text', 'printHeader', 'headerText')}
              {textField('Footer text', 'printFooter', 'footerText')}
              <Field label="Return policy"><textarea value={get('returnPolicy')}
                onChange={(e) => set('returnPolicy', e.target.value)} /></Field>
              <div className="grid form-grid">
                <Field label="Font size (pt)"><input type="number" value={get('printFontSize')}
                  onChange={(e) => set('printFontSize', e.target.value)} /></Field>
                <Field label="Alignment"><select value={get('printAlignment') || 'left'}
                  onChange={(e) => set('printAlignment', e.target.value)}>
                  <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
                </select></Field>
                <Field label="Margin (mm)"><input type="number" value={get('printMarginMm')}
                  onChange={(e) => set('printMarginMm', e.target.value)} /></Field>
                <Field label="Default thermal width"><select value={get('thermalWidth') || '80'}
                  onChange={(e) => set('thermalWidth', e.target.value)}>
                  <option value="58">58mm</option><option value="80">80mm</option></select></Field>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-head"><span className="avatar" aria-hidden><Network size={17} /></span>
              <div><h3>Multi-PC LAN</h3>
                <p className="muted small">One host PC, other PCs connect over your local network.</p></div></div>
            <div className="banner" style={{ marginBottom: 14 }}><Network size={16} />
              <span>One PC hosts the business database; other PCs on the same network connect
                to it. Clients never open the database file directly. Works fully offline on your LAN —
                use only on a trusted private network.</span></div>
            <div className="kv">
              <span className="kv-k">Mode</span>
              <span className="kv-v"><span className="badge info"><span className="pill-dot" />{titleCase(lan.data?.mode ?? status.mode)}</span></span>
              {(lan.data?.hostUrl ?? status.hostUrl) && <>
                <span className="kv-k">Host address</span>
                <span className="kv-v"><span className="kbd">{lan.data?.hostUrl ?? status.hostUrl}</span></span></>}
              {lan.data?.clients !== undefined && <>
                <span className="kv-k">Connected clients</span>
                <span className="kv-v num">{lan.data.clients}</span></>}
            </div>
            {lan.error && <div className="banner warn" style={{ margin: '10px 0' }}>
              <AlertTriangle size={16} /><span>LAN status unavailable: {lan.error}</span></div>}
            <div className="divider" />
            <div className="grid cols2 form-grid">
              <Field label="Host port"><input type="number" value={port} onChange={(e) => setPort(e.target.value)} /></Field>
              <div className="row" style={{ alignItems: 'flex-end' }}>
                <button className="btn primary" disabled={busy} onClick={() => run(async () => {
                  const res = await call('lan.startHost', { port: Number(port) || undefined });
                  toast(`Host started${res?.url || res?.hostUrl ? ` at ${res.url ?? res.hostUrl}` : ''}. Share this address with client PCs.`);
                  lan.reload(); refreshStatus();
                })}>Start host</button>
                <button className="btn outline" disabled={busy} onClick={() => run(async () => {
                  await call('lan.stopHost', {}); lan.reload(); refreshStatus();
                }, 'Host stopped.')}>Stop host</button>
              </div>
              <Field label="Connect to host (client)"><input value={hostUrl} placeholder="http://192.168.1.10:47821"
                onChange={(e) => setHostUrl(e.target.value)} /></Field>
              <div className="row" style={{ alignItems: 'flex-end' }}>
                <button className="btn primary" disabled={busy || !hostUrl.trim()} onClick={() => run(async () => {
                  await call('lan.connect', { url: hostUrl.trim() });
                  lan.reload(); refreshStatus();
                }, 'Connected to host PC.')}>Connect</button>
                <button className="btn outline" disabled={busy} onClick={() => run(async () => {
                  await call('lan.disconnect', {}); lan.reload(); refreshStatus();
                }, 'Disconnected — back to standalone.')}>Disconnect</button>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-head"><span className="avatar" aria-hidden><DatabaseBackup size={17} /></span>
              <div><h3>Backup & restore</h3>
                <p className="muted small">Protect your business data — keep a copy outside this PC.</p></div></div>
            <div className="banner warn" style={{ marginBottom: 14 }}><AlertTriangle size={16} />
              <span>Keep a backup copy outside this PC (pen drive / external disk) — a backup on the
                same disk does not protect against disk failure.</span></div>
            <label className="check" style={{ marginBottom: 12 }}>
              <input type="checkbox" checked={f.autoBackup === true || f.autoBackup === 'true'}
                onChange={(e) => setRaw('autoBackup', e.target.checked)} />
              Automatic backup (runs while the app is open)</label>
            <div className="grid cols2 form-grid" style={{ marginBottom: 12 }}>
              <Field label="Auto-backup interval (hours)">
                <input type="number" min="1" max="720" placeholder="24"
                  value={get('autoBackupIntervalHours')}
                  onChange={(e) => setRaw('autoBackupIntervalHours',
                    Math.max(1, Number(e.target.value) || 24))} /></Field>
              <Field label="Keep last N backups (retention)">
                <input type="number" min="1" max="365" placeholder="14"
                  value={get('autoBackupKeep')}
                  onChange={(e) => setRaw('autoBackupKeep',
                    Math.max(1, Math.floor(Number(e.target.value)) || 14))} /></Field>
              <div style={{ gridColumn: '1 / -1' }}>
                <Field label="Backup destination folder">
                  <input value={get('backupDir')} placeholder="Leave empty for the default backups folder"
                    onChange={(e) => set('backupDir', e.target.value)} /></Field>
                <p className="muted small" style={{ marginTop: 6 }}>
                  Saved with “Save settings”. The destination is also used for manual
                  backups when no folder is typed below.</p>
              </div>
            </div>
            <div className="row" style={{ marginBottom: 12 }}>
              <input value={backupDir} placeholder="Backup folder (optional — local / external / pen drive)"
                onChange={(e) => setBackupDir(e.target.value)} />
              <button className="btn primary nowrap" disabled={busy} onClick={() => run(async () => {
                const res = await call('backup.create', backupDir ? { dir: backupDir } : {});
                toast(`Backup created${res?.path || typeof res === 'string' ? `: ${res?.path ?? res}` : ''}.`);
                backups.reload();
              })}>Create backup</button>
            </div>
            {backups.loading && <Spinner />}
            {backups.error && <ErrorBox msg={backups.error} onRetry={backups.reload} />}
            {!backups.loading && !backups.error && (asRows(backups.data).length === 0 &&
              !(Array.isArray(backups.data) && backups.data.length)
              ? <Empty msg="No backups yet. Create your first backup now." />
              : (Array.isArray(backups.data) ? backups.data : asRows(backups.data)).map((b: any, i: number) => {
                const path = typeof b === 'string' ? b : (b.path ?? b.file ?? '');
                return (
                  <div key={i} className="list-row">
                    <div className="grow"><div style={{ wordBreak: 'break-all' }}>{path}</div>
                      {typeof b === 'object' && <div className="muted small">
                        {fmtDateTime(v(b, 'createdAt', 'created_at', 'date'))}
                        {b.size ? ` · ${Math.round(Number(b.size) / 1024)} KB` : ''}</div>}</div>
                    <button className="btn sm outline" disabled={!path} onClick={async () => {
                      if (await confirm('Restore this backup?',
                        'Current data will be replaced by the backup after its integrity is verified. This cannot be undone — consider creating a fresh backup first.',
                        { danger: true, okLabel: 'Restore backup' }))
                        run(async () => {
                          await call('backup.restore', { path, confirm: true });
                          await refreshStatus();
                        }, 'Backup restored. Please sign in again if prompted.');
                    }}>Restore</button>
                  </div>);
              }))}
          </div>

          <div className="card">
            <div className="card-head"><span className="avatar" aria-hidden><KeyRound size={17} /></span>
              <div><h3>Licence</h3>
                <p className="muted small">Per-device offline licence for this PC.</p></div></div>
            <div className="kv">
              <span className="kv-k">Status</span>
              <span className="kv-v">{status.licensed
                ? <span className="badge ok"><span className="pill-dot" />Licensed{status.license?.type ? ` · ${titleCase(status.license.type)}` : ''}</span>
                : <span className="badge danger"><span className="pill-dot" />Not activated</span>}</span>
              {status.license?.businessName && <>
                <span className="kv-k">Licensed to</span><span className="kv-v">{status.license.businessName}</span></>}
              {status.license?.expiresAt && <>
                <span className="kv-k">Expires</span><span className="kv-v">{fmtDate(status.license.expiresAt)}</span></>}
            </div>
            {!status.licensed && (
              <div className="banner warn" style={{ margin: '12px 0' }}><AlertTriangle size={16} />
                <span>This device is not activated yet. Send the device ID below to the developer to get a licence.</span></div>)}
            <label style={{ marginTop: 12 }}>This device ID (send to the developer for a licence)</label>
            <div className="row">
              <div className="device-id grow">{status.deviceId}</div>
              <button className="btn outline" onClick={() => { navigator.clipboard?.writeText(status.deviceId); toast('Device ID copied.'); }}>
                <Copy size={15} /> Copy</button>
            </div>
          </div>
        </div>
      )}
      {!settings.loading && !settings.error && can('settings', 'edit') && (
        <div className="sticky-actions">
          <span className="muted small grow">Changes to business, regional, print and backup settings apply when saved.
            LAN and backup actions above take effect immediately.</span>
          <button className="btn gold" disabled={busy} onClick={saveSettings}>
            <Save size={16} /> Save settings</button>
        </div>)}
    </div>
  );
}

/* ---------------- About ---------------- */
export function About() {
  const { status } = useApp();
  return (
    <div>
      <PageHead eyebrow="Admin · About" title="About" sub="Zorvian Commerce Suite — premium offline e-commerce business management for Bangladesh." />
      <div className="grid cols2" style={{ alignItems: 'start' }}>
      <div className="card">
        <div className="brand" style={{ padding: 0 }}>
          <div className="brand-mark">Z</div>
          <div><b style={{ color: 'var(--text)', fontSize: 19 }}>Zorvian Commerce Suite</b>
            <span style={{ color: 'var(--muted)' }}>Premium offline e-commerce business management for Bangladesh</span></div>
        </div>
        <div className="divider" />
        <div className="kv">
          <span className="kv-k">Version</span><span className="kv-v">{status.version ?? '—'}</span>
          <span className="kv-k">Mode</span>
          <span className="kv-v"><span className="badge info"><span className="pill-dot" />{titleCase(status.mode)}</span></span>
          <span className="kv-k">Licence</span>
          <span className="kv-v">{status.licensed
            ? <span className="badge ok"><span className="pill-dot" />Active{status.license?.type ? ` (${titleCase(status.license.type)})` : ''}</span>
            : <span className="badge danger"><span className="pill-dot" />Not activated</span>}</span>
          <span className="kv-k">Business</span><span className="kv-v">{nameOf(status.business)}</span>
          <span className="kv-k">Developer</span><span className="kv-v">Shohan Khan</span>
          <span className="kv-k">Email</span>
          <span className="kv-v"><a href="mailto:helloiamshohan@gmail.com">helloiamshohan@gmail.com</a></span>
        </div>
      </div>
      <div className="card">
        <div className="card-head"><span className="avatar" aria-hidden><ShieldCheck size={17} /></span>
          <div><h3>Offline & private by design</h3>
            <p className="muted small">Your data never leaves your own computers.</p></div></div>
        <div className="banner ok"><CheckCircle2 size={16} />
          <span>Zorvian Commerce Suite runs fully offline — orders, stock, finance and customer
            records stay on your own PCs, with optional multi-PC access over your local network.</span></div>
        <p className="muted small" style={{ marginTop: 16 }}>
          © {new Date().getFullYear()} Shohan Khan. All rights reserved.</p>
      </div>
      </div>
    </div>
  );
}
