import { useEffect, useState } from 'react';
import { AlertTriangle, Bell, Building2, CheckCircle2, Boxes, Clock, Copy, DatabaseBackup, Eye, Globe2, HandCoins, ImagePlus, KeyRound, Network, PackageX, RotateCcw, Truck, Wallet, Pencil, Plus, Printer, Save, ShieldCheck, Trash2, Users as UsersIcon } from 'lucide-react';
import { call } from '../api';
import { Empty, ErrorBox, Field, Modal, PageHead, SkeletonRows, Spinner, StatusBadge, useAction, useLoad, useUi } from '../components/ui';
import { useApp } from '../context';
import { LanguageSwitcher, enumLabel, formatDateLang, formatDateTimeLang, moduleLabel, normalizeDigits, notificationLabel, permActionLabel, useI18n, type Lang, type TranslationKey } from '../i18n';
import { PERMISSION_ACTIONS, PERMISSION_MODULES, type Row } from '../types';
import { asRows, fmtMoney, fmtNum, nameOf, normalizePhone, parseNum, setFormatSettings, v } from '../utils';

/** Split-ribbon Z — same geometry/gradients as build/icon.svg. */
function ZorvianMark() {
  return (
    <svg viewBox="0 0 512 512" role="img" aria-label="Zorvian Commerce Suite">
      <defs>
        <linearGradient id="about-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#0E7A5C" /><stop offset="0.45" stopColor="#065F46" />
          <stop offset="0.78" stopColor="#04382A" /><stop offset="1" stopColor="#02231A" />
        </linearGradient>
        <linearGradient id="about-gold-top" x1="0" y1="0" x2="0.35" y2="1">
          <stop offset="0" stopColor="#FFE9A8" /><stop offset="0.45" stopColor="#F3C94E" />
          <stop offset="1" stopColor="#D99A22" />
        </linearGradient>
        <linearGradient id="about-gold-bottom" x1="0" y1="0" x2="0.35" y2="1">
          <stop offset="0" stopColor="#E8B33C" /><stop offset="0.55" stopColor="#C98A1B" />
          <stop offset="1" stopColor="#9A6508" />
        </linearGradient>
        <linearGradient id="about-sheen" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.18" />
          <stop offset="0.42" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect x="16" y="16" width="480" height="480" rx="112" fill="url(#about-bg)" />
      <rect x="16" y="16" width="480" height="480" rx="112" fill="url(#about-sheen)" />
      <rect x="31" y="31" width="450" height="450" rx="98" fill="none"
        stroke="#E8B33C" strokeOpacity="0.38" strokeWidth="3" />
      <rect x="17.5" y="17.5" width="477" height="477" rx="110" fill="none"
        stroke="#FFFFFF" strokeOpacity="0.14" strokeWidth="3" />
      <path d="M150 128 H362 L384 150 V196 L319 246 H219 L284 196 H128 V150 Z" fill="url(#about-gold-top)" />
      <path d="M293 266 L228 316 H384 V362 L362 384 H150 L128 362 V316 L193 266 Z" fill="url(#about-gold-bottom)" />
    </svg>
  );
}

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
  const { t, lang } = useI18n();
  const { can, demo, readOnly } = useApp();
  const locked = demo || readOnly;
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
      <PageHead eyebrow={t('users.eyebrow')} title={t('users.title')} sub={t('users.sub')}>
        <button className="btn outline" disabled={locked} title={locked ? t('demo.disabled') : undefined}
          onClick={() => setPwOpen(true)}><KeyRound size={16} /> {t('users.changeMyPassword')}</button>
        {(can('users', 'create') || locked) && <>
          <button className="btn outline" disabled={locked} title={locked ? t('demo.disabled') : undefined}
            onClick={() => openRole(null)}><Plus size={16} /> {t('users.newRole')}</button>
          <button className="btn gold" disabled={locked} title={locked ? t('demo.disabled') : undefined}
            onClick={() => openUser(null)}><Plus size={16} /> {t('users.addUser')}</button>
        </>}
      </PageHead>

      <div className="card-head">
        <h3 className="grow">{t('users.users')}</h3>
        {!users.loading && !users.error && <span className="chip"><UsersIcon size={14} /> {t('users.accounts', { count: asRows(users.data).length })}</span>}
      </div>
      {users.loading && <SkeletonRows label={t('users.users')} />}
      {users.error && <ErrorBox msg={users.error} onRetry={users.reload} />}
      {!users.loading && !users.error && (asRows(users.data).length === 0
        ? <div className="card"><Empty msg={t('users.noneYet')} /></div>
        : (
          <div className="table-wrap scroll-table"><table>
            <thead><tr><th>{t('users.user')}</th><th>{t('users.role')}</th><th>{t('common.phone')}</th><th>{t('common.status')}</th><th></th></tr></thead>
            <tbody>{asRows(users.data).map((u) => (
              <tr key={u.id}>
                <td><div className="row"><span className="avatar" aria-hidden>{initials(nameOf(u))}</span>
                  <div><b>{nameOf(u)}</b><div className="muted small">@{v(u, 'username') ?? ''}</div></div></div></td>
                <td>{(() => { const role = String(v(u, 'roleName', 'role_name')
                    ?? (typeof u.role === 'string' ? u.role : nameOf(u.role, '—')));
                  const tone = /owner/i.test(role) ? 'gold' : /admin/i.test(role) ? 'info'
                    : /manager/i.test(role) ? 'ok' : 'warn';
                  return <span className={`badge ${tone}`}><span className="pill-dot" />{role}</span>; })()}</td>
                <td>{v(u, 'phone') ?? '—'}</td>
                <td><StatusBadge status={v(u, 'active', 'isActive') === false ? 'inactive' : 'active'} /></td>
                <td className="nowrap right">
                  {(can('users', 'edit') || locked) && <button className="icon-btn ghost" disabled={locked}
                    title={locked ? t('demo.disabled') : t('common.edit')} onClick={() => openUser(u)}><Pencil size={16} /></button>}
                  {(can('users', 'delete') || locked) && (
                    <button className="icon-btn ghost" disabled={locked}
                      title={locked ? t('demo.disabled') : t('common.delete')} onClick={async () => {
                      if (await confirm(t('users.deleteConfirm'), t('users.deleteBody', { name: nameOf(u) }),
                        { danger: true, okLabel: t('users.deleteUser') }))
                        run(async () => { await call('users.delete', { id: u.id }); users.reload(); }, t('users.deleted'));
                    }}><Trash2 size={16} color="var(--danger)" /></button>)}
                </td>
              </tr>))}
            </tbody>
          </table></div>
        ))}

      <div className="card-head" style={{ marginTop: 24 }}>
        <h3 className="grow">{t('users.rolesPermissions')}</h3>
        {!roles.loading && !roles.error && <span className="chip"><ShieldCheck size={14} /> {t('users.roles', { count: roleRows.length })}</span>}
      </div>
      {roles.loading && <SkeletonRows label={t('users.rolesPermissions')} />}
      {roles.error && <ErrorBox msg={roles.error} onRetry={roles.reload} />}
      {!roles.loading && !roles.error && (
        <div className="grid cols3">
          {roleRows.map((r) => (
            <div className="card" key={r.id}>
              <div className="card-head"><span className="avatar" aria-hidden><ShieldCheck size={17} /></span>
                <div className="grow"><b>{nameOf(r)}</b>
                  <div className="muted small">{t('users.moduleAccess')}</div></div>
                {(can('users', 'edit') || locked) && (
                  <button className="btn sm outline" disabled={locked} title={locked ? t('demo.disabled') : undefined}
                    onClick={() => openRole(r)}><Pencil size={13} /> {t('users.permissions')}</button>)}
              </div>
              {(() => { const m = toPermMap(typeof r.permissions === 'string'
                ? (() => { try { return JSON.parse(r.permissions); } catch { return null; } })() : r.permissions);
                const granted = PERMISSION_MODULES.filter((mod) => PERMISSION_ACTIONS.some((a) => m[mod][a]));
                return granted.length
                  ? <div className="row wrap">{granted.map((mod) =>
                      <span key={mod} className="chip">{moduleLabel(lang, mod)}</span>)}</div>
                  : <p className="muted small">{t('users.noAccess')}</p>; })()}
            </div>
          ))}
        </div>
      )}

      {userForm !== undefined && (
        <Modal title={userForm?.id ? t('users.editUser') : t('users.addUser')} onClose={() => setUserForm(undefined)}
          footer={<><button className="btn" onClick={() => setUserForm(undefined)}>{t('common.cancel')}</button>
            <button className="btn primary" disabled={busy || locked || !uf.username.trim() || (!userForm?.id && !uf.password)}
              title={locked ? t('demo.disabled') : undefined}
              onClick={() => run(async () => {
                const payload: Row = { name: uf.name, username: uf.username, phone: normalizePhone(uf.phone),
                  roleId: uf.roleId || null, active: uf.active === 'true' };
                if (uf.password) payload.password = uf.password;
                if (userForm?.id) await call('users.update', { id: userForm.id, data: payload });
                else await call('users.create', { data: payload });
                setUserForm(undefined); users.reload();
              }, t('users.saved'))}>{t('users.save')}</button></>}>
          <div className="grid cols2 form-grid">
            <Field label={t('users.fullName')}><input value={uf.name} onChange={(e) => setUf({ ...uf, name: e.target.value })} /></Field>
            <Field label={`${t('users.username')} *`}><input value={uf.username} onChange={(e) => setUf({ ...uf, username: e.target.value })} /></Field>
            <Field label={userForm?.id ? t('users.newPassword') : `${t('users.password')} *`}>
              <input type="password" value={uf.password} onChange={(e) => setUf({ ...uf, password: e.target.value })} /></Field>
            <Field label={t('users.role')}><select value={uf.roleId} onChange={(e) => setUf({ ...uf, roleId: e.target.value })}>
              <option value="">{t('users.selectRole')}</option>
              {roleRows.map((r) => <option key={r.id} value={r.id}>{nameOf(r)}</option>)}</select></Field>
            <Field label={t('common.phone')}><input value={uf.phone} inputMode="tel" onChange={(e) => setUf({ ...uf, phone: e.target.value })} /></Field>
            <Field label={t('common.status')}><select value={uf.active} onChange={(e) => setUf({ ...uf, active: e.target.value })}>
              <option value="true">{t('common.active')}</option><option value="false">{t('common.inactive')}</option></select></Field>
          </div>
        </Modal>
      )}

      {roleForm !== undefined && (
        <Modal wide title={roleForm?.id ? t('users.permissionsTitle', { name: nameOf(roleForm) }) : t('users.newRole')} onClose={() => setRoleForm(undefined)}
          footer={<><button className="btn" onClick={() => setRoleForm(undefined)}>{t('common.cancel')}</button>
            <button className="btn primary" disabled={busy || locked || !roleName.trim()}
              title={locked ? t('demo.disabled') : undefined} onClick={() => run(async () => {
              const payload = { name: roleName.trim(), permissions: perms };
              if (roleForm?.id) await call('roles.update', { id: roleForm.id, data: payload });
              else await call('roles.create', { data: payload });
              setRoleForm(undefined); roles.reload();
            }, t('users.roleSaved'))}>{t('users.saveRole')}</button></>}>
          <Field label={`${t('users.roleName')} *`}><input value={roleName} onChange={(e) => setRoleName(e.target.value)} /></Field>
          <div className="table-wrap scroll-table" style={{ marginTop: 14, boxShadow: 'none' }}>
            <table style={{ minWidth: 0 }}>
              <thead><tr><th>{t('users.module')}</th>{PERMISSION_ACTIONS.map((a) => <th key={a}>{permActionLabel(lang, a)}</th>)}</tr></thead>
              <tbody>{PERMISSION_MODULES.map((m) => (
                <tr key={m}><td><b>{moduleLabel(lang, m)}</b></td>
                  {PERMISSION_ACTIONS.map((a) => (
                    <td key={a}><input type="checkbox" style={{ width: 'auto' }} checked={perms[m][a]}
                      aria-label={`${moduleLabel(lang, m)} ${permActionLabel(lang, a)}`}
                      onChange={(e) => setPerms({ ...perms, [m]: { ...perms[m], [a]: e.target.checked } })} /></td>))}
                </tr>))}
              </tbody>
            </table>
          </div>
        </Modal>
      )}

      {pwOpen && (
        <Modal title={t('users.changeMyPassword')} onClose={() => setPwOpen(false)}
          footer={<><button className="btn" onClick={() => setPwOpen(false)}>{t('common.cancel')}</button>
            <button className="btn primary" disabled={busy || locked || !pw.current || pw.next.length < 6}
              title={locked ? t('demo.disabled') : undefined}
              onClick={() => run(async () => {
                await call('auth.changePassword', { currentPassword: pw.current, newPassword: pw.next });
                setPwOpen(false); setPw({ current: '', next: '' });
              }, t('users.passwordChanged'))}>{t('users.changePassword')}</button></>}>
          <div className="grid form-grid">
            <Field label={t('users.currentPassword')}><input type="password" value={pw.current}
              onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
            <Field label={t('users.newPasswordMin')}><input type="password" value={pw.next}
              onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
          </div>
        </Modal>
      )}
    </div>
  );
}

/* ---------------- Notifications ---------------- */
export function Notifications() {
  const { t, lang } = useI18n();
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
      <PageHead eyebrow={t('notifications.eyebrow')} title={t('nav.notifications')} sub={t('notifications.sub')} />
      {loading && <Spinner />}
      {error && <ErrorBox msg={error} onRetry={reload} />}
      {data && (
        <>
          <div className="kpis kpis-4 notif-kpis">
            <div className="kpi"><div className="ic danger"><PackageX size={19} /></div>
              <div className="val num">{low.length}</div><div className="lbl">{t('notifications.lowOutProducts')}</div></div>
            <div className="kpi"><div className="ic info"><Clock size={19} /></div>
              <div className="val money">{fmtMoney(v(data, 'courierPendingPaisa', 'courierPending'))}</div>
              <div className="lbl">{t('couriers.codPending')}</div></div>
            <div className="kpi"><div className="ic warn"><HandCoins size={19} /></div>
              <div className="val money">{fmtMoney(v(data, 'customerDuePaisa', 'customerDue'))}</div>
              <div className="lbl">{t('dashboard.customerDue')}</div></div>
            <div className="kpi"><div className="ic warn"><AlertTriangle size={19} /></div>
              <div className="val money">{fmtMoney(v(data, 'supplierDuePaisa', 'supplierDue'))}</div>
              <div className="lbl">{t('dashboard.supplierDue')}</div></div>
          </div>
          {low.length > 0
            ? <div className="banner warn" style={{ marginBottom: 'var(--section-gap)' }}><AlertTriangle size={16} />
                <span>{t('notifications.lowBanner', { count: low.length })}</span></div>
            : <div className="banner ok" style={{ marginBottom: 'var(--section-gap)' }}><CheckCircle2 size={16} />
                <span>{t('notifications.stockHealthy')}</span></div>}
          <div className="card" style={{ marginBottom: 'var(--section-gap)' }}>
            <div className="card-head"><Bell size={17} />
              <h3 className="grow">{t('dashboard.businessAlerts')}</h3>
              <span className="chip">{t('notifications.alerts', { count: notes.length })}</span></div>
            {notes.length === 0 ? <Empty msg={t('notifications.allClear')} />
              : <div className="scroll-list alert-list">{notes.map((n: any, i: number) => {
                  const msg = notificationLabel(lang, n).replace(/\s*\(see [^)]*report\)/i, '');
                  const Icon = ({ low_stock: Boxes, out_of_stock: PackageX, pending_orders: Clock,
                    courier_pending: Truck, failed_delivery: RotateCcw, customer_due: HandCoins,
                    supplier_due: Wallet } as Record<string, typeof Bell>)[String(n?.type ?? '')] ?? Bell;
                  return (
                  <div key={i} className="list-row">
                    <span className="avatar"><Icon size={15} /></span>
                    <span className="grow list-title" title={msg} style={{ whiteSpace: 'normal' }}>{msg}</span>
                    {n?.count !== undefined && <span className="badge warn num">{fmtNum(n.count)}</span>}
                  </div>); })}</div>}
          </div>
          <div className="card">
            <div className="card-head"><PackageX size={17} />
              <h3 className="grow">{t('products.lowStockProducts')}</h3>
              <button className="btn sm outline" onClick={() => nav('inventory')}>{t('dashboard.openInventory')}</button></div>
            {products.loading && <Spinner />}
            {low.length === 0 && !products.loading ? <Empty msg={t('notifications.noLowStock')} /> : (
              <div className="table-wrap scroll-table"><table className="table-nowrap" style={{ minWidth: 0 }}><thead><tr><th>{t('products.product')}</th><th className="right">{t('products.stock')}</th><th className="right">{t('products.minStock')}</th></tr></thead>
                <tbody>{low.map((p) => {
                  const s = Number(v(p, 'stock', 'currentStock', 'current_stock') ?? 0);
                  return (
                  <tr key={p.id}>
                    <td className="cell-ellipsis"><div className="row"><span className="avatar" aria-hidden>{initials(nameOf(p))}</span>
                      <div className="grow"><b className="list-title" title={nameOf(p)} style={{ display: 'block' }}>{nameOf(p)}</b>
                        <div className="muted small list-sub">{v(p, 'sku') ?? ''}</div></div></div></td>
                    <td className="right">{s <= 0
                      ? <span className="badge danger"><span className="pill-dot" /><span className="num">{fmtNum(s)}</span> · {t('status.outOfStock')}</span>
                      : <span className="badge warn"><span className="pill-dot" /><span className="num">{fmtNum(s)}</span></span>}</td>
                    <td className="right num muted">{v(p, 'minStock', 'min_stock') ?? 0}</td></tr>);
                })}
                </tbody></table></div>)}
          </div>
        </>
      )}
    </div>
  );
}

/* ---------------- Business logo (Track D: settings.uploadLogo/removeLogo) ---------------- */
const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const LOGO_MAX = 2 * 1024 * 1024;

function LogoCard({ locked }: { locked: boolean }) {
  const { t } = useI18n();
  const { logoDataUrl, setLogoDataUrl } = useApp();
  const { toast, confirm } = useUi();
  const { run, busy } = useAction();
  const [pending, setPending] = useState<string | null>(null);
  const [pendingName, setPendingName] = useState('');
  const [error, setError] = useState('');

  function pick(file: File | undefined) {
    setError(''); setPending(null); setPendingName('');
    if (!file) return;
    if (!LOGO_TYPES.includes(file.type)) {
      setError(t('settings.logoUnsupported', { name: file.name }));
      return;
    }
    if (file.size > LOGO_MAX) {
      setError(t('settings.logoTooBig', { name: file.name, size: (file.size / 1024 / 1024).toFixed(1) }));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => { setPending(String(reader.result)); setPendingName(file.name); };
    reader.onerror = () => setError(t('settings.logoReadError'));
    reader.readAsDataURL(file);
  }

  const shown = pending ?? logoDataUrl;
  return (
    <div className="card">
      <div className="card-head"><span className="avatar" aria-hidden><ImagePlus size={17} /></span>
        <div><h3>{t('settings.businessLogo')}</h3>
          <p className="muted small">{t('settings.logoSub')}</p></div>
        {logoDataUrl && !pending && <span className="badge ok" style={{ marginLeft: 'auto' }}>
          <span className="pill-dot" />{t('settings.logoSet')}</span>}
      </div>
      <div className="logo-row">
        <div className="logo-preview" aria-label={shown ? t('settings.logoPreview') : t('settings.noLogoAlt')}>
          {shown
            ? <img src={shown} alt={t('settings.logoAlt')} />
            : <span className="brand-mark has-mark about-mark" aria-hidden="true"><ZorvianMark /></span>}
        </div>
        <div className="grow">
          <label>{t('settings.logoFileLabel')}</label>
          <div className="row">
            <label className="btn outline" htmlFor="logo-file"
              style={{ cursor: locked ? 'not-allowed' : 'pointer', opacity: locked ? 0.55 : 1 }}
              title={locked ? t('demo.disabled') : undefined}>
              <ImagePlus size={15} /> {t('settings.chooseImageFirst')}</label>
            <input id="logo-file" type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"
              disabled={locked} title={locked ? t('demo.disabled') : undefined}
              style={{ position: 'absolute', width: 1, height: 1, opacity: 0 }}
              onChange={(e) => pick(e.target.files?.[0])} />
            {pendingName && <span className="muted small">{pendingName}</span>}
          </div>
          {pendingName && !error && (
            <div className="field-hint">{t('settings.logoReady', { name: pendingName,
              action: logoDataUrl ? t('settings.replaceLogo') : t('settings.uploadLogo') })}</div>)}
          {error && <div className="field-err" role="alert"><AlertTriangle size={12} /> {error}</div>}
          {!shown && !error && (
            <div className="field-hint">{t('settings.logoNone')}</div>)}
          <div className="row wrap" style={{ marginTop: 12 }}>
            <button className="btn primary" disabled={busy || locked || !pending}
              title={locked ? t('demo.disabled') : !pending ? t('settings.chooseImageFirst') : undefined}
              onClick={() => run(async () => {
                await call('settings.uploadLogo', { dataUrl: pending });
                setLogoDataUrl(pending); setPending(null); setPendingName('');
              }, t('settings.logoSaved'))}>
              <ImagePlus size={16} /> {logoDataUrl ? t('settings.replaceLogo') : t('settings.uploadLogo')}</button>
            {pending && (
              <button className="btn outline" onClick={() => { setPending(null); setPendingName(''); setError(''); }}>
                {t('settings.cancelPreview')}</button>)}
            {logoDataUrl && !pending && (
              <button className="btn outline" disabled={busy || locked}
                title={locked ? t('demo.disabled') : undefined}
                onClick={async () => {
                  if (!await confirm(t('settings.logoRemoveConfirm'),
                    t('settings.logoRemoveBody'),
                    { danger: true, okLabel: t('settings.removeLogo') })) return;
                  run(async () => {
                    await call('settings.removeLogo', {});
                    setLogoDataUrl(null);
                  }, t('settings.logoRemoved'));
                }}><Trash2 size={15} /> {t('settings.removeLogo')}</button>)}
          </div>
          {locked && <div className="field-hint" style={{ marginTop: 8 }}>
            <Eye size={12} /> {t('settings.logoDemoHint')}</div>}
        </div>
      </div>
    </div>
  );
}

/* ---------------- Settings ---------------- */
export function Settings() {
  const { t, lang, setLang } = useI18n();
  const { status, refreshStatus, can, demo, readOnly, setLogoDataUrl } = useApp();
  const locked = demo || readOnly;
  const { toast, confirm } = useUi();
  const { run, busy } = useAction();
  const settings = useLoad<Row>(() => call('settings.get', {}), []);
  const backups = useLoad(() => call('backup.list', {}), []);
  const lan = useLoad<Row>(() => call('lan.status', {}), []);
  const [f, setF] = useState<Row>({});
  const [port, setPort] = useState('47821');
  const [hostUrl, setHostUrl] = useState('');
  const [tab, setTab] = useState('business');

  useEffect(() => {
    if (settings.data) {
      setF({ ...settings.data });
      const url = settings.data.logoDataUrl;
      if (typeof url === 'string' && url.startsWith('data:image/')) setLogoDataUrl(url);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.data]);
  const get = (k: string, alt?: string) => String(f[k] ?? (alt ? f[alt] : '') ?? '');
  const set = (k: string, val: string) => setF({ ...f, [k]: val });
  const setRaw = (k: string, val: unknown) => setF({ ...f, [k]: val });

  const textField = (label: string, key: string, alt?: string, placeholder?: string) => (
    <Field label={label}><input value={get(key, alt)} placeholder={placeholder}
      onChange={(e) => set(key, e.target.value)} /></Field>
  );

  // Language: localStorage is primary (LanguageProvider); also persist via
  // settings.update {language} when the core accepts it — failure is ignored
  // (e.g. demo read-only), the local choice still applies on this PC.
  const changeLanguage = (next: Lang) => {
    setF((prev) => ({ ...prev, language: next }));
    call('settings.update', { data: { language: next } }).catch(() => { /* local only */ });
  };

  const saveSettings = () => run(async () => {
    const { logoDataUrl: _logo, logo: _oldLogo, ...rest } = f;
    const data: Row = { ...rest, language: lang };
    if (data.phone) data.phone = normalizePhone(data.phone);
    for (const k of ['printFontSize', 'printMarginMm'])
      if (data[k] !== undefined && data[k] !== '') data[k] = normalizeDigits(String(data[k]));
    for (const [k, dflt] of [['autoBackupIntervalHours', 24], ['autoBackupKeep', 14]] as const)
      if (data[k] !== undefined) data[k] = Math.max(1, Math.floor(parseNum(data[k])) || dflt);
    await call('settings.update', { data });
    setFormatSettings(data);
    await refreshStatus(); settings.reload();
  }, t('settings.saved'));

  return (
    <div>
      <PageHead eyebrow={t('settings.eyebrow')} title={t('settings.title')} sub={t('settings.sub')} />
      {locked && <div className="banner warn" style={{ marginBottom: 'var(--section-gap)' }}><Eye size={16} />
        <span><b>{t('demo.bannerTitle')}</b> {t('settings.demoBanner')}</span></div>}
      {/* Language is a per-PC preference: usable even in demo/read-only. */}
      <div className="card" style={{ marginBottom: 'var(--section-gap)' }}>
        <div className="card-head"><span className="avatar" aria-hidden><Globe2 size={17} /></span>
          <div className="grow"><h3>{t('settings.language')}</h3>
            <p className="muted small">{t('settings.languageHelp')}</p></div>
          <LanguageSwitcher onChange={changeLanguage} /></div>
      </div>
      <div className="toolbar filter-bar"><div className="tabs" role="tablist" aria-label={t('settings.title')}
        style={{ flexWrap: 'wrap', borderRadius: 18 }}>
        {([['business', 'settings.businessProfile'], ['regional', 'settings.regionalValuation'],
          ['print', 'settings.printCustomisation'], ['lan', 'settings.lan'],
          ['backup', 'settings.backupRestore'], ['licence', 'settings.licence']] as [string, TranslationKey][])
          .map(([key, labelKey]) => (
            <button key={key} role="tab" aria-selected={tab === key}
              className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{t(labelKey)}</button>))}
      </div></div>
      {settings.loading && <SkeletonRows label={t('settings.title')} />}
      {settings.error && <ErrorBox msg={settings.error} onRetry={settings.reload} />}
      {!settings.loading && !settings.error && (
        <fieldset disabled={locked && tab !== 'licence'} className="settings-fieldset">
        <div className="grid cols2 equal-row"
          style={tab === 'business' ? undefined : { gridTemplateColumns: 'minmax(0, 880px)' }}>
          {tab === 'business' && (<>
          <LogoCard locked={locked} />
          <div className="card">
            <div className="card-head"><span className="avatar" aria-hidden><Building2 size={17} /></span>
              <div><h3>{t('settings.businessProfile')}</h3>
                <p className="muted small">{t('settings.profileSub')}</p></div></div>
            <div className="grid cols2 form-grid">
              {textField(t('settings.businessName'), 'businessName', 'name')}
              {textField(t('settings.ownerName'), 'ownerName')}
              {textField(t('common.phone'), 'phone')}
              {textField(t('common.email'), 'email')}
              {textField(t('settings.website'), 'website')}
            </div>
            <div style={{ marginTop: 12 }}>
              <Field label={t('common.address')}><textarea value={get('address')} onChange={(e) => set('address', e.target.value)} /></Field>
            </div>
          </div>
          </>)}
          {tab === 'regional' && (<>
          <div className="card">
            <div className="card-head"><span className="avatar" aria-hidden><Globe2 size={17} /></span>
              <div><h3>{t('settings.regionalValuation')}</h3>
                <p className="muted small">{t('settings.regionalSub')}</p></div></div>
            <div className="grid cols2 form-grid">
              <Field label={t('settings.currency')}><select value={get('currency') || 'BDT'} onChange={(e) => set('currency', e.target.value)}>
                <option value="BDT">{t('settings.takaOption')}</option></select></Field>
              <Field label={t('settings.dateFormat')}><select value={get('dateFormat') || 'DD MMM YYYY'}
                onChange={(e) => set('dateFormat', e.target.value)}>
                {['DD MMM YYYY', 'DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD'].map((d) => <option key={d}>{d}</option>)}</select></Field>
              <Field label={t('settings.timeFormat')}><select value={get('timeFormat') || '12h'} onChange={(e) => set('timeFormat', e.target.value)}>
                <option value="12h">{t('settings.hour12')}</option><option value="24h">{t('settings.hour24')}</option></select></Field>
              <Field label={t('settings.decimalPlaces')}><select value={get('decimalPrecision') || '2'}
                onChange={(e) => set('decimalPrecision', e.target.value)}>
                <option value="0">0</option><option value="2">2</option></select></Field>
            </div>
            <div className="divider" />
            <h3 className="section-title">{t('settings.valuation')}</h3>
            <Field label={t('settings.costingMethod')}>
              <select value="fifo" disabled aria-label={t('settings.fifoOnly')}>
                <option value="fifo">{t('settings.fifoOption')}</option>
              </select></Field>
            <p className="muted small" style={{ marginTop: 8 }}>{t('settings.fifoNote')}</p>
          </div>
          </>)}
          {tab === 'print' && (<>
          <div className="card">
            <div className="card-head"><span className="avatar" aria-hidden><Printer size={17} /></span>
              <div><h3>{t('settings.printCustomisation')}</h3>
                <p className="muted small">{t('settings.printSub')}</p></div></div>
            <div className="grid cols2 form-grid">
              {textField(t('settings.headerText'), 'printHeader', 'headerText')}
              {textField(t('settings.footerText'), 'printFooter', 'footerText')}
              <Field label={t('settings.returnPolicy')}><textarea value={get('returnPolicy')}
                onChange={(e) => set('returnPolicy', e.target.value)} /></Field>
              <div className="grid form-grid">
                <Field label={t('settings.fontSize')}><input type="text" inputMode="numeric" value={get('printFontSize')}
                  onChange={(e) => set('printFontSize', e.target.value)} /></Field>
                <Field label={t('settings.alignment')}><select value={get('printAlignment') || 'center'}
                  onChange={(e) => set('printAlignment', e.target.value)}>
                  <option value="left">{t('table.left')}</option><option value="center">{t('table.center')}</option><option value="right">{t('table.right')}</option>
                </select></Field>
                <Field label={t('settings.margin')}><input type="text" inputMode="numeric" value={get('printMarginMm')}
                  onChange={(e) => set('printMarginMm', e.target.value)} /></Field>
                <Field label={t('settings.defaultThermal')}><select value={get('thermalWidth') || '80'}
                  onChange={(e) => set('thermalWidth', e.target.value)}>
                  <option value="58">58mm</option><option value="80">80mm</option></select></Field>
              </div>
            </div>
          </div>
          </>)}
          {tab === 'lan' && (<>
          <div className="card">
            <div className="card-head"><span className="avatar" aria-hidden><Network size={17} /></span>
              <div><h3>{t('settings.lan')}</h3>
                <p className="muted small">{t('settings.lanSub')}</p></div></div>
            <div className="banner" style={{ marginBottom: 14 }}><Network size={16} />
              <span>{t('settings.lanBanner')}</span></div>
            <div className="kv">
              <span className="kv-k">{t('settings.mode')}</span>
              <span className="kv-v"><span className="badge info"><span className="pill-dot" />{enumLabel(lang, lan.data?.mode ?? status.mode)}</span></span>
              {(lan.data?.hostUrl ?? status.hostUrl) && <>
                <span className="kv-k">{t('settings.hostAddress')}</span>
                <span className="kv-v" style={{ minWidth: 0 }}><span className="kbd" style={{ whiteSpace: 'normal', overflowWrap: 'anywhere' }}>{lan.data?.hostUrl ?? status.hostUrl}</span></span></>}
              {lan.data?.clients !== undefined && <>
                <span className="kv-k">{t('settings.connectedClients')}</span>
                <span className="kv-v num">{lan.data.clients}</span></>}
            </div>
            {lan.error && <div className="banner warn" style={{ margin: '10px 0' }}>
              <AlertTriangle size={16} /><span>{t('settings.lanUnavailable', { error: lan.error })}</span></div>}
            <div className="divider" />
            <div className="grid cols2 form-grid">
              <Field label={t('settings.hostPort')}><input type="text" inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value)} /></Field>
              <div className="row" style={{ alignItems: 'flex-end' }}>
                <button className="btn primary" disabled={busy} onClick={() => run(async () => {
                  const res = await call('lan.startHost', { port: parseNum(port) || undefined });
                  toast(t('settings.hostStarted', {
                    at: res?.url || res?.hostUrl ? t('settings.hostStartedAt', { url: res.url ?? res.hostUrl }) : '' }));
                  lan.reload(); refreshStatus();
                })}>{t('settings.startHost')}</button>
                <button className="btn outline" disabled={busy} onClick={() => run(async () => {
                  await call('lan.stopHost', {}); lan.reload(); refreshStatus();
                }, t('settings.hostStopped'))}>{t('settings.stopHost')}</button>
              </div>
              <Field label={t('settings.connectHost')}><input value={hostUrl} placeholder="http://192.168.1.10:47821"
                onChange={(e) => setHostUrl(e.target.value)} /></Field>
              <div className="row" style={{ alignItems: 'flex-end' }}>
                <button className="btn primary" disabled={busy || !hostUrl.trim()} onClick={() => run(async () => {
                  await call('lan.connect', { url: hostUrl.trim() });
                  lan.reload(); refreshStatus();
                }, t('settings.connectedHost'))}>{t('common.connect')}</button>
                <button className="btn outline" disabled={busy} onClick={() => run(async () => {
                  await call('lan.disconnect', {}); lan.reload(); refreshStatus();
                }, t('settings.disconnected'))}>{t('common.disconnect')}</button>
              </div>
            </div>
          </div>
          </>)}
          {tab === 'backup' && (<>
          <div className="card">
            <div className="card-head"><span className="avatar" aria-hidden><DatabaseBackup size={17} /></span>
              <div><h3>{t('settings.backupRestore')}</h3>
                <p className="muted small">{t('settings.backupSub')}</p></div></div>
            <div className="banner warn" style={{ marginBottom: 14 }}><AlertTriangle size={16} />
              <span>{t('settings.backupWarn')}</span></div>
            <label className="check" style={{ marginBottom: 12 }}>
              <input type="checkbox" checked={f.autoBackup === true || f.autoBackup === 'true'}
                onChange={(e) => setRaw('autoBackup', e.target.checked)} />
              {t('settings.autoBackupLabel')}</label>
            <div className="grid cols2 form-grid" style={{ marginBottom: 12 }}>
              <Field label={t('settings.autoInterval')}>
                <input type="text" inputMode="numeric" placeholder="24"
                  value={get('autoBackupIntervalHours')}
                  onChange={(e) => set('autoBackupIntervalHours', e.target.value)}
                  onBlur={(e) => setRaw('autoBackupIntervalHours',
                    Math.max(1, Math.floor(parseNum(e.target.value)) || 24))} /></Field>
              <Field label={t('settings.autoKeep')}>
                <input type="text" inputMode="numeric" placeholder="14"
                  value={get('autoBackupKeep')}
                  onChange={(e) => set('autoBackupKeep', e.target.value)}
                  onBlur={(e) => setRaw('autoBackupKeep',
                    Math.max(1, Math.floor(parseNum(e.target.value)) || 14))} /></Field>
              <div style={{ gridColumn: '1 / -1' }}>
                <Field label={t('settings.backupDest')}>
                  <input value={get('backupDir')} placeholder={t('settings.backupDestPlaceholder')}
                    onChange={(e) => set('backupDir', e.target.value)} /></Field>
                <p className="muted small" style={{ marginTop: 6 }}>{t('settings.backupDestNote')}</p>
              </div>
            </div>
            <div className="row" style={{ marginBottom: 12 }}>
              <button className="btn primary nowrap" disabled={busy} onClick={() => run(async () => {
                const dir = get('backupDir').trim();
                const res = await call('backup.create', dir ? { dir } : {});
                toast(t('settings.backupCreated', {
                  path: res?.path || typeof res === 'string' ? `: ${res?.path ?? res}` : '' }));
                backups.reload();
              })}>{t('settings.createBackup')}</button>
            </div>
            {backups.loading && <Spinner />}
            {backups.error && <ErrorBox msg={backups.error} onRetry={backups.reload} />}
            {!backups.loading && !backups.error && (asRows(backups.data).length === 0 &&
              !(Array.isArray(backups.data) && backups.data.length)
              ? <Empty msg={t('settings.noBackups')} />
              : (Array.isArray(backups.data) ? backups.data : asRows(backups.data)).map((b: any, i: number) => {
                const path = typeof b === 'string' ? b : (b.path ?? b.file ?? '');
                return (
                  <div key={i} className="list-row">
                    <div className="grow"><div style={{ wordBreak: 'break-all' }}>{path}</div>
                      {typeof b === 'object' && <div className="muted small">
                        {formatDateTimeLang(lang, v(b, 'createdAt', 'created_at', 'date'))}
                        {b.size ? ` · ${Math.round(Number(b.size) / 1024)} KB` : ''}</div>}</div>
                    <button className="btn sm outline" disabled={!path} onClick={async () => {
                      if (await confirm(t('settings.restoreConfirm'),
                        t('settings.restoreBody'),
                        { danger: true, okLabel: t('settings.restoreBackup') }))
                        run(async () => {
                          await call('backup.restore', { path, confirm: true });
                          await refreshStatus();
                        }, t('settings.restored'));
                    }}>{t('common.restore')}</button>
                  </div>);
              }))}
          </div>
          </>)}
          {tab === 'licence' && (<>
          <div className="card">
            <div className="card-head"><span className="avatar" aria-hidden><KeyRound size={17} /></span>
              <div><h3>{t('settings.licence')}</h3>
                <p className="muted small">{t('settings.licenceSub')}</p></div></div>
            <div className="kv">
              <span className="kv-k">{t('common.status')}</span>
              <span className="kv-v">{demo
                ? <span className="badge gold"><Eye size={12} />{t('demo.badge')} — {t('demo.viewOnly')}</span>
                : status.licensed
                ? <span className="badge ok"><span className="pill-dot" />{status.license?.type
                    ? t('settings.licensedType', { type: enumLabel(lang, status.license.type) })
                    : t('demo.licensed')}</span>
                : <span className="badge danger"><span className="pill-dot" />{t('settings.notActivated')}</span>}</span>
              {status.license?.businessName && <>
                <span className="kv-k">{t('settings.licensedTo')}</span><span className="kv-v">{status.license.businessName}</span></>}
              {status.license?.expiresAt && <>
                <span className="kv-k">{t('settings.expires')}</span><span className="kv-v">{formatDateLang(lang, status.license.expiresAt)}</span></>}
            </div>
            {!status.licensed && !demo && (
              <div className="banner warn" style={{ margin: '12px 0' }}><AlertTriangle size={16} />
                <span>{t('settings.notActivatedBanner')}</span></div>)}
            {demo && (
              <div className="banner warn" style={{ margin: '12px 0' }}><Eye size={16} />
                <span>{t('settings.demoLicenceBanner')}</span></div>)}
            <label style={{ marginTop: 12 }}>{t('settings.deviceIdLabel')}</label>
            <div className="row">
              <div className="device-id grow">{status.deviceId}</div>
              <button className="btn outline" onClick={() => { navigator.clipboard?.writeText(status.deviceId); toast(t('auth.deviceIdCopied')); }}>
                <Copy size={15} /> {t('common.copy')}</button>
            </div>
          </div>
          </>)}
        </div>
        </fieldset>
      )}
      {!settings.loading && !settings.error && (can('settings', 'edit') || locked) && (
        <div className="sticky-actions">
          <span className="muted small grow">{t('settings.stickyNote')}</span>
          <button className="btn gold" disabled={busy || locked} title={locked ? t('demo.disabled') : undefined}
            onClick={saveSettings}><Save size={16} /> {t('settings.save')}</button>
        </div>)}
    </div>
  );
}

/* ---------------- About ---------------- */
export function About() {
  const { t, lang } = useI18n();
  const { status, demo, logoDataUrl } = useApp();
  return (
    <div>
      <PageHead eyebrow={t('about.eyebrow')} title={t('about.title')} sub={t('about.sub')} />
      <div className="grid cols2 equal-row">
      <div className="card card-fill">
        <div className="brand" style={{ padding: 0 }}>
          {logoDataUrl
            ? <div className="brand-mark has-logo about-mark"><img src={logoDataUrl} alt={t('about.logoAlt')} className="brand-logo-img" /></div>
            : <div className="brand-mark has-mark about-mark"><ZorvianMark /></div>}
          <div><b style={{ color: 'var(--text)', fontSize: 19 }}>Zorvian Commerce Suite</b>
            <span style={{ color: 'var(--muted)', textTransform: 'none', letterSpacing: 'normal', fontSize: 13.5 }}>{t('about.tagline')}</span></div>
        </div>
        <div className="divider" />
        <div className="kv">
          <span className="kv-k">{t('about.version')}</span><span className="kv-v">{status.version ?? '—'}</span>
          <span className="kv-k">{t('about.mode')}</span>
          <span className="kv-v"><span className="badge info"><span className="pill-dot" />{demo ? t('demo.badge') : enumLabel(lang, status.mode)}</span></span>
          <span className="kv-k">{t('about.licence')}</span>
          <span className="kv-v">{demo
            ? <span className="badge gold"><Eye size={12} />{t('demo.badge')} — {t('demo.viewOnly')}</span>
            : status.licensed
            ? <span className="badge ok"><span className="pill-dot" />{status.license?.type
                ? t('about.activeType', { type: enumLabel(lang, status.license.type) }) : t('common.active')}</span>
            : <span className="badge danger"><span className="pill-dot" />{t('settings.notActivated')}</span>}</span>
          <span className="kv-k">{t('about.business')}</span><span className="kv-v">{nameOf(status.business)}</span>
          <span className="kv-k">{t('about.developer')}</span><span className="kv-v">Shohan Khan</span>
          <span className="kv-k">{t('about.email')}</span>
          <span className="kv-v"><a href="mailto:helloiamshohan@gmail.com">helloiamshohan@gmail.com</a></span>
        </div>
      </div>
      <div className="card card-fill">
        <div className="card-head"><span className="avatar" aria-hidden><ShieldCheck size={17} /></span>
          <div><h3>{t('app.offline')}</h3>
            <p className="muted small">{t('about.offlineSub')}</p></div></div>
        <div className="banner ok"><CheckCircle2 size={16} />
          <span>{t('about.offlineBody')}</span></div>
        <p className="muted small card-fill-foot">
          {t('about.rights', { year: new Date().getFullYear() })}</p>
      </div>
      </div>
    </div>
  );
}
