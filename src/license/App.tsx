import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  Building2,
  CalendarDays,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  FileKey2,
  Fingerprint,
  History,
  Infinity as InfinityIcon,
  Info,
  KeyRound,
  Lock,
  Monitor,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  XCircle,
} from 'lucide-react';

interface KeyStatus {
  hasKey: boolean;
  unlocked: boolean;
  publicKeyPem: string | null;
  createdAt: string | null;
  historyCount: number;
}

interface LicensePayload {
  v: number;
  licenseId: string;
  businessId: string;
  businessName: string;
  ownerName: string;
  deviceFingerprint: string;
  type: 'lifetime' | 'term';
  issuedAt: string;
  expiresAt: string | null;
}

interface HistoryEntry extends Omit<LicensePayload, 'v'> {
  licenseKey: string;
}

interface ValidateResult {
  valid: boolean;
  reason: string | null;
  deviceChecked: boolean;
  verifiedAgainst: string;
  payload: LicensePayload | null;
}

declare global {
  interface Window {
    licenseApi?: {
      invoke: (
        method: string,
        params?: Record<string, unknown>,
      ) => Promise<{ ok: true; data: never } | { ok: false; error: string }>;
    };
  }
}

async function invoke<T>(method: string, params?: Record<string, unknown>): Promise<T> {
  if (!window.licenseApi) {
    throw new Error('License bridge unavailable — open this page inside the License Generator app.');
  }
  const res = await window.licenseApi.invoke(method, params);
  if (!res.ok) throw new Error(res.error);
  return res.data as T;
}

type Tab = 'generate' | 'validate' | 'history' | 'keys';

/** Brand mark: gold geometric Z on a deep-emerald tile (mirrors build/icon.svg). */
function Logo({ size = 42 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden="true" className="logo-mark">
      <defs>
        <linearGradient id="zorvian-tile" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#0B6B4F" />
          <stop offset="0.55" stopColor="#064E3B" />
          <stop offset="1" stopColor="#04241C" />
        </linearGradient>
        <linearGradient id="zorvian-gold" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#F6D365" />
          <stop offset="0.55" stopColor="#E8B33C" />
          <stop offset="1" stopColor="#C98A1B" />
        </linearGradient>
      </defs>
      <rect x="16" y="16" width="480" height="480" rx="112" fill="url(#zorvian-tile)" />
      <rect
        x="17.5"
        y="17.5"
        width="477"
        height="477"
        rx="110"
        fill="none"
        stroke="#FFFFFF"
        strokeOpacity="0.18"
        strokeWidth="3"
      />
      <path
        d="M150 150 H362 L196 362 H362"
        fill="none"
        stroke="url(#zorvian-gold)"
        strokeWidth="62"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function StepHeading({
  step,
  done,
  icon,
  title,
  hint,
}: {
  step: number;
  done: boolean;
  icon: React.ReactNode;
  title: string;
  hint: string;
}) {
  return (
    <div className="step-head">
      <span className={done ? 'step-badge done' : 'step-badge'} aria-hidden="true">
        {done ? <Check size={15} strokeWidth={3} /> : step}
      </span>
      <div className="step-head-text">
        <h2>
          {icon} {title}
        </h2>
        <p>{hint}</p>
      </div>
    </div>
  );
}

function PasswordField({
  label,
  help,
  value,
  onChange,
  autoComplete,
  placeholder,
  onEnter,
  autoFocus,
}: {
  label: string;
  help?: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  placeholder?: string;
  onEnter?: () => void;
  autoFocus?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <div className="password-wrap">
        <input
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          placeholder={placeholder}
          autoFocus={autoFocus}
          spellCheck={false}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && onEnter) onEnter();
          }}
        />
        <button
          type="button"
          className="password-toggle"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'Hide passphrase' : 'Show passphrase'}
          title={visible ? 'Hide passphrase' : 'Show passphrase'}
          tabIndex={-1}
        >
          {visible ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </div>
      {help && <span className="field-help">{help}</span>}
    </div>
  );
}

function passphraseStrength(p: string): { score: number; label: string } {
  if (!p) return { score: 0, label: 'Enter a passphrase' };
  let score = 0;
  if (p.length >= 8) score += 1;
  if (p.length >= 12) score += 1;
  if (/[a-z]/.test(p) && /[A-Z]/.test(p)) score += 1;
  if (/\d/.test(p)) score += 1;
  if (/[^A-Za-z0-9]/.test(p)) score += 1;
  const labels = ['Too weak', 'Weak', 'Fair', 'Good', 'Strong', 'Excellent'];
  return { score, label: labels[score] };
}

function MetaGrid({ items }: { items: Array<{ label: string; value: string; mono?: boolean }> }) {
  return (
    <dl className="meta">
      {items.map((item) => (
        <div key={item.label}>
          <dt>{item.label}</dt>
          <dd className={item.mono ? 'mono' : undefined}>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function App() {
  const [tab, setTab] = useState<Tab>('generate');
  const [status, setStatus] = useState<KeyStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Generate form
  const [deviceId, setDeviceId] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [businessId, setBusinessId] = useState('');
  const [type, setType] = useState<'lifetime' | 'term'>('lifetime');
  const [expiresAt, setExpiresAt] = useState('');
  const [generated, setGenerated] = useState<{ licenseKey: string; payload: LicensePayload } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  // Validate
  const [validateKey, setValidateKey] = useState('');
  const [validateDevice, setValidateDevice] = useState('');
  const [validateResult, setValidateResult] = useState<ValidateResult | null>(null);

  // History
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [historySearch, setHistorySearch] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Keys
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [importPassphrase, setImportPassphrase] = useState('');
  const [confirmReplace, setConfirmReplace] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const s = await invoke<KeyStatus>('key.status');
      setStatus(s);
      const h = await invoke<{ entries: HistoryEntry[] }>('history.list');
      setHistory(h.entries);
      if (!s.hasKey) setTab('keys');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function run(fn: () => Promise<void>, success?: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      if (success) setNotice(success);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      setError('Copy failed — select the text and copy it manually.');
    }
  }

  const unlocked = status?.unlocked ?? false;

  // Inline validation (display + button state only; the main process still
  // validates everything authoritatively on submit).
  const deviceTrimmed = deviceId.trim();
  const deviceLooksValid = deviceTrimmed.startsWith('ZDEV1.') && deviceTrimmed.length > 12;
  const businessReady = businessName.trim() !== '' && ownerName.trim() !== '' && businessId.trim() !== '';
  const expiryReady =
    type === 'lifetime' || (expiresAt !== '' && new Date(`${expiresAt}T23:59:59`) > new Date());
  const canGenerate = unlocked && deviceLooksValid && businessReady && expiryReady && !busy;
  const strength = passphraseStrength(passphrase);
  const filteredHistory = history.filter((h) =>
    `${h.businessName} ${h.ownerName} ${h.businessId}`
      .toLowerCase()
      .includes(historySearch.toLowerCase()),
  );

  const navItems: Array<{ id: Tab; label: string; sub: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'generate', label: 'Generate License', sub: 'Issue a device license', icon: <Sparkles size={18} /> },
    { id: 'validate', label: 'Validate License', sub: 'Check a key & device', icon: <BadgeCheck size={18} /> },
    {
      id: 'history',
      label: 'History',
      sub: 'Licenses issued here',
      icon: <History size={18} />,
      badge: history.length > 0 ? history.length : undefined,
    },
    { id: 'keys', label: 'Signing Key', sub: 'Create, unlock & back up', icon: <KeyRound size={18} /> },
  ];

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <Logo />
          <div>
            <div className="brand-name">Zorvian</div>
            <div className="brand-sub">License Generator</div>
          </div>
        </div>

        <div className="vendor-chip">
          <ShieldAlert size={13} /> Vendor use only
        </div>

        <nav aria-label="License Generator">
          {navItems.map((item) => (
            <button
              key={item.id}
              className={tab === item.id ? 'nav active' : 'nav'}
              onClick={() => setTab(item.id)}
              aria-current={tab === item.id ? 'page' : undefined}
            >
              <span className="nav-icon">{item.icon}</span>
              <span className="nav-text">
                <span className="nav-label">{item.label}</span>
                <span className="nav-sub">{item.sub}</span>
              </span>
              {item.badge !== undefined && <span className="badge">{item.badge}</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-panel">
          <div className="sidebar-panel-title">At a glance</div>
          <div className="glance-row">
            <span>Licenses issued</span>
            <strong>{history.length}</strong>
          </div>
          <div className="glance-row">
            <span>Businesses</span>
            <strong>{new Set(history.map((h) => h.businessId)).size}</strong>
          </div>
          <div className="glance-row">
            <span>Signing key</span>
            <strong>{status === null ? '…' : !status.hasKey ? 'Not created' : unlocked ? 'Unlocked' : 'Locked'}</strong>
          </div>
          <div className="sidebar-steps">
            <div className="sidebar-panel-title">Issuing flow</div>
            <ol>
              <li>Get the customer&apos;s Device ID</li>
              <li>Pick or create their Business ID</li>
              <li>Generate, copy, send the key</li>
            </ol>
          </div>
          <div className="sidebar-steps">
            <div className="sidebar-panel-title">Security reminders</div>
            <ol className="sidebar-reminders">
              <li>Keep an encrypted key backup offline</li>
              <li>Lock the key when you finish issuing</li>
              <li>Never send the private key to anyone</li>
            </ol>
          </div>
        </div>

        <div className="sidebar-foot">
          <div className={unlocked ? 'key-card unlocked' : 'key-card'}>
            <span className="key-dot" aria-hidden="true" />
            <div>
              <div className="key-state">
                {unlocked ? <Unlock size={14} /> : <Lock size={14} />}
                {status === null
                  ? 'Checking key…'
                  : !status.hasKey
                    ? 'No signing key yet'
                    : unlocked
                      ? 'Signing key unlocked'
                      : 'Signing key locked'}
              </div>
              <div className="key-state-sub">
                {status === null
                  ? 'Reading local key store'
                  : !status.hasKey
                    ? 'Create one to start issuing'
                    : unlocked
                      ? 'Ready to sign licenses'
                      : 'Unlock to sign licenses'}
              </div>
            </div>
          </div>
          <p>Never distribute this application or your signing key to customers.</p>
          <p className="foot-dim">Shohan Khan · helloiamshohan@gmail.com</p>
        </div>
      </aside>

      <main className="content">
        <div className="content-inner">
          {error && (
            <div className="alert error" role="alert">
              <XCircle size={18} />
              <span>{error}</span>
            </div>
          )}
          {notice && (
            <div className="alert success" role="status">
              <CheckCircle2 size={18} />
              <span>{notice}</span>
            </div>
          )}

          {tab === 'generate' && (
            <>
              <header className="page-head">
                <p className="eyebrow">Issue license</p>
                <h1>Generate a device license</h1>
                <p>
                  Paste the Device ID from the customer&apos;s Zorvian app. Each PC needs its own
                  license; PCs of the same business must share the same Business ID.
                </p>
              </header>

              {!unlocked && (
                <div className="alert warn">
                  <AlertTriangle size={18} />
                  <span>
                    The signing key is locked. Go to <strong>Signing Key</strong> to{' '}
                    {status?.hasKey ? 'unlock it' : 'create it'} before generating licenses.
                    <button className="alert-link" onClick={() => setTab('keys')}>
                      Open Signing Key
                    </button>
                  </span>
                </div>
              )}

              <ol className="stepper" aria-label="Progress">
                <li className={deviceLooksValid ? 'done' : 'current'}>
                  <span>{deviceLooksValid ? <Check size={13} strokeWidth={3} /> : '1'}</span> Device
                </li>
                <li className={businessReady && expiryReady ? 'done' : deviceLooksValid ? 'current' : ''}>
                  <span>{businessReady && expiryReady ? <Check size={13} strokeWidth={3} /> : '2'}</span>{' '}
                  Business &amp; plan
                </li>
                <li className={generated ? 'done' : canGenerate ? 'current' : ''}>
                  <span>{generated ? <Check size={13} strokeWidth={3} /> : '3'}</span> Issue &amp; copy
                </li>
              </ol>

              <div className="layout-2col">
                <div className="layout-main">
              <section className="card">
                <StepHeading
                  step={1}
                  done={deviceLooksValid}
                  icon={<Monitor size={17} />}
                  title="Customer device"
                  hint="The ZDEV1 token shown on the customer's activation screen. The license will only work on that PC."
                />
                <div className="field">
                  <span className="field-label">
                    Device ID <span className="required">Required</span>
                  </span>
                  <textarea
                    className="mono-input"
                    rows={3}
                    value={deviceId}
                    onChange={(e) => setDeviceId(e.target.value)}
                    placeholder="ZDEV1.…"
                    spellCheck={false}
                    aria-invalid={deviceTrimmed !== '' && !deviceLooksValid}
                  />
                  {deviceTrimmed === '' ? (
                    <span className="field-help">
                      Ask the customer to open Zorvian and copy the Device ID from the activation
                      screen.
                    </span>
                  ) : deviceLooksValid ? (
                    <span className="field-help ok">
                      <Check size={13} /> Looks like a valid Device ID token.
                    </span>
                  ) : (
                    <span className="field-help bad">
                      <AlertTriangle size={13} /> This doesn&apos;t look like a Device ID — it
                      should start with <code>ZDEV1.</code> Check you pasted the whole token.
                    </span>
                  )}
                </div>
              </section>

              <section className="card">
                <StepHeading
                  step={2}
                  done={businessReady && expiryReady}
                  icon={<Building2 size={17} />}
                  title="Business & plan"
                  hint="Who this license belongs to, and how long it lasts. The Business ID ties all of a business's PCs together."
                />

                {history.length > 0 && (
                  <div className="field">
                    <span className="field-label">Existing business</span>
                    <select
                      value=""
                      onChange={(e) => {
                        const entry = history.find((h) => h.businessId === e.target.value);
                        if (entry) {
                          setBusinessId(entry.businessId);
                          setBusinessName(entry.businessName);
                          setOwnerName(entry.ownerName);
                        }
                      }}
                    >
                      <option value="">Select to reuse a business from history…</option>
                      {[...new Map(history.map((h) => [h.businessId, h])).values()].map((h) => (
                        <option key={h.businessId} value={h.businessId}>
                          {h.businessName} — {h.ownerName}
                        </option>
                      ))}
                    </select>
                    <span className="field-help">
                      Licensing another PC for a known customer? Pick them here so the Business ID
                      matches their other PCs.
                    </span>
                  </div>
                )}

                <div className="grid2">
                  <label className="field">
                    <span className="field-label">
                      Business name <span className="required">Required</span>
                    </span>
                    <input
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                      placeholder="e.g. Dhaka Fashion House"
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">
                      Owner name <span className="required">Required</span>
                    </span>
                    <input
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      placeholder="e.g. Rahim Uddin"
                    />
                  </label>
                </div>

                <div className="field">
                  <span className="field-label">
                    Business ID <span className="required">Required</span>
                  </span>
                  <div className="inline">
                    <input
                      className="mono-input"
                      value={businessId}
                      onChange={(e) => setBusinessId(e.target.value)}
                      placeholder="biz_… — generate once, reuse for this business's other PCs"
                      spellCheck={false}
                    />
                    <button
                      className="btn ghost"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          const r = await invoke<{ businessId: string }>('business.newId');
                          setBusinessId(r.businessId);
                        })
                      }
                    >
                      <RefreshCw size={15} /> New ID
                    </button>
                  </div>
                  <span className="field-help">
                    New customer? Click <strong>New ID</strong>. Existing customer? Reuse their
                    original Business ID — a different ID would split their PCs into two businesses.
                  </span>
                </div>

                <div className="field">
                  <span className="field-label">License type</span>
                  <div className="segmented" role="radiogroup" aria-label="License type">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={type === 'lifetime'}
                      className={type === 'lifetime' ? 'segment active' : 'segment'}
                      onClick={() => setType('lifetime')}
                    >
                      <InfinityIcon size={17} />
                      <span>
                        <strong>Lifetime</strong>
                        <small>Never expires</small>
                      </span>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={type === 'term'}
                      className={type === 'term' ? 'segment active' : 'segment'}
                      onClick={() => setType('term')}
                    >
                      <CalendarDays size={17} />
                      <span>
                        <strong>Term</strong>
                        <small>Expires on a date</small>
                      </span>
                    </button>
                  </div>
                </div>

                {type === 'term' && (
                  <label className="field field-narrow">
                    <span className="field-label">
                      Expiry date <span className="required">Required</span>
                    </span>
                    <input
                      type="date"
                      value={expiresAt}
                      onChange={(e) => setExpiresAt(e.target.value)}
                      aria-invalid={expiresAt !== '' && !expiryReady}
                    />
                    {expiresAt !== '' && !expiryReady ? (
                      <span className="field-help bad">
                        <AlertTriangle size={13} /> Pick a future date — this license would already
                        be expired.
                      </span>
                    ) : (
                      <span className="field-help">The app stops accepting this license after this date.</span>
                    )}
                  </label>
                )}
              </section>

              <section className="card issue-card">
                <StepHeading
                  step={3}
                  done={generated !== null}
                  icon={<FileKey2 size={17} />}
                  title="Issue the license"
                  hint="Signs the license with your private key and saves it to History. Send the resulting key (or .zorvlicense file) to the customer."
                />
                <button
                  className="btn primary btn-large"
                  disabled={!canGenerate}
                  onClick={() =>
                    run(async () => {
                      const r = await invoke<{ licenseKey: string; payload: LicensePayload }>(
                        'license.generate',
                        { deviceId, businessName, ownerName, businessId, type, expiresAt },
                      );
                      setGenerated(r);
                      await refresh();
                    }, 'License generated and saved to history.')
                  }
                >
                  <FileKey2 size={17} /> {busy ? 'Signing…' : 'Generate signed license'}
                </button>
                {!canGenerate && !busy && (
                  <p className="field-help">
                    {!unlocked
                      ? 'Unlock the signing key first (Signing Key tab).'
                      : !deviceLooksValid
                        ? 'Paste a valid Device ID in step 1 to continue.'
                        : !businessReady
                          ? 'Fill in business name, owner name and Business ID in step 2.'
                          : 'Choose a future expiry date for this term license.'}
                  </p>
                )}
              </section>

              {generated && (
                <section className="card result ok">
                  <div className="result-head">
                    <span className="result-icon">
                      <ShieldCheck size={20} />
                    </span>
                    <div>
                      <h2>License issued for {generated.payload.businessName}</h2>
                      <p>Copy the key or export the file and send it to the customer.</p>
                    </div>
                    <span className="pill pill-ok">
                      {generated.payload.type === 'lifetime' ? 'Lifetime' : 'Term'}
                    </span>
                  </div>
                  <MetaGrid
                    items={[
                      { label: 'License ID', value: generated.payload.licenseId, mono: true },
                      { label: 'Business ID', value: generated.payload.businessId, mono: true },
                      {
                        label: 'Type',
                        value: `${generated.payload.type}${generated.payload.expiresAt ? ` — expires ${generated.payload.expiresAt.slice(0, 10)}` : ''}`,
                      },
                      {
                        label: 'Device',
                        value: `${generated.payload.deviceFingerprint.slice(0, 16)}…`,
                        mono: true,
                      },
                    ]}
                  />
                  <div className="key-block">
                    <div className="key-block-head">
                      <span>License key</span>
                      <button
                        className="btn btn-small"
                        onClick={() => copyText(generated.licenseKey, 'license')}
                      >
                        {copied === 'license' ? <Check size={14} /> : <Copy size={14} />}
                        {copied === 'license' ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <textarea rows={5} readOnly value={generated.licenseKey} spellCheck={false} />
                  </div>
                  <div className="row">
                    <button
                      className="btn primary"
                      onClick={() => copyText(generated.licenseKey, 'license')}
                    >
                      {copied === 'license' ? <Check size={15} /> : <Copy size={15} />}
                      {copied === 'license' ? 'Copied to clipboard' : 'Copy license key'}
                    </button>
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          const r = await invoke<{ cancelled: boolean; path?: string }>(
                            'license.export',
                            { licenseKey: generated.licenseKey },
                          );
                          if (!r.cancelled) setNotice(`License exported to ${r.path}`);
                        })
                      }
                    >
                      <Download size={15} /> Export .zorvlicense file
                    </button>
                  </div>
                </section>
              )}
                </div>

                <aside className="layout-rail">
                  <section className="card rail-card summary-card">
                    <div className="rail-head">
                      <FileKey2 size={16} />
                      <h2>License summary</h2>
                      <span className={canGenerate ? 'pill pill-ok' : 'pill'}>
                        {generated ? 'Issued' : canGenerate ? 'Ready to issue' : 'Incomplete'}
                      </span>
                    </div>
                    <dl className="summary-list">
                      <div>
                        <dt>Device</dt>
                        <dd className="mono">
                          {deviceTrimmed ? `${deviceTrimmed.slice(0, 22)}…` : 'Not pasted yet'}
                        </dd>
                      </div>
                      <div>
                        <dt>Business</dt>
                        <dd>{businessName.trim() || '—'}</dd>
                      </div>
                      <div>
                        <dt>Owner</dt>
                        <dd>{ownerName.trim() || '—'}</dd>
                      </div>
                      <div>
                        <dt>Business ID</dt>
                        <dd className="mono">{businessId.trim() || '—'}</dd>
                      </div>
                      <div>
                        <dt>Plan</dt>
                        <dd>
                          {type === 'lifetime'
                            ? 'Lifetime — never expires'
                            : expiresAt
                              ? `Term — expires ${expiresAt}`
                              : 'Term — pick an expiry date'}
                        </dd>
                      </div>
                    </dl>
                    <ul className="readiness">
                      <li className={unlocked ? 'done' : ''}>
                        {unlocked ? <Check size={14} /> : <Lock size={14} />} Signing key unlocked
                      </li>
                      <li className={deviceLooksValid ? 'done' : ''}>
                        {deviceLooksValid ? <Check size={14} /> : <Monitor size={14} />} Valid Device
                        ID pasted
                      </li>
                      <li className={businessReady ? 'done' : ''}>
                        {businessReady ? <Check size={14} /> : <Building2 size={14} />} Business
                        details complete
                      </li>
                      <li className={expiryReady ? 'done' : ''}>
                        {expiryReady ? <Check size={14} /> : <CalendarDays size={14} />} Plan &amp;
                        expiry set
                      </li>
                    </ul>
                  </section>

                  <section className="card rail-card">
                    <div className="rail-head">
                      <History size={16} />
                      <h2>Recent licenses</h2>
                      {history.length > 0 && (
                        <button className="rail-link" onClick={() => setTab('history')}>
                          View all
                        </button>
                      )}
                    </div>
                    {history.length === 0 ? (
                      <p className="dim">
                        Nothing issued yet. Your recent licenses will appear here for quick
                        re-copying.
                      </p>
                    ) : (
                      <ul className="recent-list">
                        {history.slice(0, 5).map((h) => (
                          <li key={h.licenseId}>
                            <div className="recent-text">
                              <strong>{h.businessName}</strong>
                              <span>
                                {h.type} · {h.issuedAt.slice(0, 10)}
                              </span>
                            </div>
                            <button
                              className="icon-btn"
                              title="Copy license key"
                              aria-label={`Copy license key for ${h.businessName}`}
                              onClick={() => copyText(h.licenseKey, h.licenseId)}
                            >
                              {copied === h.licenseId ? <Check size={15} /> : <Copy size={15} />}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  <section className="card rail-card help-card">
                    <div className="rail-head">
                      <Info size={16} />
                      <h2>Good to know</h2>
                    </div>
                    <ul className="help-list">
                      <li>One license per PC — a second PC needs its own key, even for the same business.</li>
                      <li>Reuse the same Business ID for every PC of one business.</li>
                      <li>The key works fully offline; the customer pastes it on the activation screen.</li>
                      <li>Send the .zorvlicense file if the customer struggles to copy the long key.</li>
                    </ul>
                  </section>
                </aside>
              </div>
            </>
          )}

          {tab === 'validate' && (
            <>
              <header className="page-head">
                <p className="eyebrow">Verify</p>
                <h1>Validate a license</h1>
                <p>
                  Checks the Ed25519 signature
                  {status?.publicKeyPem
                    ? ' against your signing key'
                    : ' (no key yet — against the embedded development key)'}
                  , expiry, and optionally the device binding.
                </p>
              </header>
              <div className="layout-2col">
                <div className="layout-main">
              <section className="card">
                <div className="field">
                  <span className="field-label">
                    License key <span className="required">Required</span>
                  </span>
                  <textarea
                    className="mono-input"
                    rows={5}
                    value={validateKey}
                    onChange={(e) => setValidateKey(e.target.value)}
                    placeholder="ZORV1.…"
                    spellCheck={false}
                    aria-invalid={validateKey.trim() !== '' && !validateKey.trim().startsWith('ZORV1.')}
                  />
                  {validateKey.trim() !== '' && !validateKey.trim().startsWith('ZORV1.') && (
                    <span className="field-help bad">
                      <AlertTriangle size={13} /> License keys start with <code>ZORV1.</code> —
                      check the full key was pasted.
                    </span>
                  )}
                </div>
                <div className="field">
                  <span className="field-label">
                    Device ID <span className="optional">Optional</span>
                  </span>
                  <textarea
                    className="mono-input"
                    rows={2}
                    value={validateDevice}
                    onChange={(e) => setValidateDevice(e.target.value)}
                    placeholder="ZDEV1.…"
                    spellCheck={false}
                  />
                  <span className="field-help">
                    Leave empty to check signature and expiry only. Paste the customer&apos;s Device
                    ID to also confirm the license belongs to that PC.
                  </span>
                </div>
                <button
                  className="btn primary btn-large"
                  disabled={busy || !validateKey.trim()}
                  onClick={() =>
                    run(async () => {
                      setValidateResult(
                        await invoke<ValidateResult>('license.validate', {
                          licenseKey: validateKey,
                          deviceId: validateDevice,
                        }),
                      );
                    })
                  }
                >
                  <BadgeCheck size={17} /> {busy ? 'Validating…' : 'Validate license'}
                </button>
              </section>

              {validateResult && (
                <section className={`card result ${validateResult.valid ? 'ok' : 'bad'}`}>
                  <div className="result-head">
                    <span className={validateResult.valid ? 'result-icon' : 'result-icon bad'}>
                      {validateResult.valid ? <ShieldCheck size={20} /> : <ShieldX size={20} />}
                    </span>
                    <div>
                      <h2>{validateResult.valid ? 'Valid license' : 'Invalid license'}</h2>
                      <p>
                        {validateResult.valid
                          ? 'Signature, expiry and any requested device check passed.'
                          : 'This key would not activate Zorvian. See the reason below.'}
                      </p>
                    </div>
                    <span className={validateResult.valid ? 'pill pill-ok' : 'pill pill-bad'}>
                      {validateResult.valid ? 'Valid' : 'Invalid'}
                    </span>
                  </div>
                  {validateResult.reason && (
                    <div className={validateResult.valid ? 'alert success' : 'alert error'}>
                      {validateResult.valid ? <Info size={16} /> : <AlertTriangle size={16} />}
                      <span>{validateResult.reason}</span>
                    </div>
                  )}
                  <p className="dim">
                    Verified against:{' '}
                    {validateResult.verifiedAgainst === 'generator-key'
                      ? 'your signing key'
                      : 'embedded development key'}
                    {' · '}Device check: {validateResult.deviceChecked ? 'performed' : 'skipped'}
                  </p>
                  {validateResult.payload && (
                    <MetaGrid
                      items={[
                        {
                          label: 'Business',
                          value: `${validateResult.payload.businessName} (${validateResult.payload.ownerName})`,
                        },
                        { label: 'Business ID', value: validateResult.payload.businessId, mono: true },
                        { label: 'License ID', value: validateResult.payload.licenseId, mono: true },
                        {
                          label: 'Type',
                          value: `${validateResult.payload.type}${validateResult.payload.expiresAt ? ` — expires ${validateResult.payload.expiresAt.slice(0, 10)}` : ''}`,
                        },
                        { label: 'Issued', value: validateResult.payload.issuedAt.slice(0, 10) },
                        {
                          label: 'Device',
                          value: `${validateResult.payload.deviceFingerprint.slice(0, 16)}…`,
                          mono: true,
                        },
                      ]}
                    />
                  )}
                </section>
              )}
                </div>
                <aside className="layout-rail">
                  {!validateResult && (
                    <section className="card rail-card help-card">
                      <div className="rail-head">
                        <BadgeCheck size={16} />
                        <h2>What gets checked</h2>
                      </div>
                      <ul className="help-list">
                        <li><strong>Signature</strong> — the key was really signed by your private key and not tampered with.</li>
                        <li><strong>Expiry</strong> — term licenses past their date are rejected.</li>
                        <li><strong>Device</strong> — only when you paste a Device ID; confirms the key belongs to that PC.</li>
                      </ul>
                      <p className="dim">
                        Use this when a customer says activation failed: paste their key (and Device
                        ID) to see exactly why.
                      </p>
                    </section>
                  )}
                  <section className="card rail-card">
                    <div className="rail-head">
                      <KeyRound size={16} />
                      <h2>Verified against</h2>
                    </div>
                    <p className="dim">
                      {status?.publicKeyPem
                        ? 'Your signing key. Keys signed by any other key will show as invalid.'
                        : 'No signing key yet, so checks run against the embedded development key. Create your key in the Signing Key tab.'}
                    </p>
                    {!status?.publicKeyPem && (
                      <button className="btn" onClick={() => setTab('keys')}>
                        <KeyRound size={15} /> Open Signing Key
                      </button>
                    )}
                  </section>
                </aside>
              </div>
            </>
          )}

          {tab === 'history' && (
            <>
              <header className="page-head">
                <p className="eyebrow">Records</p>
                <h1>Issued licenses</h1>
                <p>
                  Every license generated on this PC. Reuse a Business ID when licensing another PC
                  for the same business.
                </p>
              </header>
              <div className="stat-strip">
                <div className="stat">
                  <span className="stat-value">{history.length}</span>
                  <span className="stat-label">Licenses issued</span>
                </div>
                <div className="stat">
                  <span className="stat-value">{new Set(history.map((h) => h.businessId)).size}</span>
                  <span className="stat-label">Businesses</span>
                </div>
                <div className="stat">
                  <span className="stat-value">{history.filter((h) => h.type === 'lifetime').length}</span>
                  <span className="stat-label">Lifetime</span>
                </div>
                <div className="stat">
                  <span className="stat-value">{history.filter((h) => h.type === 'term').length}</span>
                  <span className="stat-label">Term</span>
                </div>
              </div>
              <section className="card">
                <div className="search-wrap">
                  <Search size={16} />
                  <input
                    className="search"
                    placeholder="Search business, owner, Business ID…"
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    aria-label="Search issued licenses"
                  />
                  {history.length > 0 && (
                    <span className="search-count">
                      {filteredHistory.length} of {history.length}
                    </span>
                  )}
                </div>

                {history.length === 0 ? (
                  <div className="empty-state">
                    <span className="empty-icon">
                      <History size={24} />
                    </span>
                    <h2>No licenses issued yet</h2>
                    <p>
                      Licenses you generate will appear here, so you can re-copy a key or reuse a
                      customer&apos;s Business ID for their next PC.
                    </p>
                    <button className="btn primary" onClick={() => setTab('generate')}>
                      <Sparkles size={15} /> Generate your first license
                    </button>
                  </div>
                ) : filteredHistory.length === 0 ? (
                  <div className="empty-state">
                    <span className="empty-icon">
                      <Search size={24} />
                    </span>
                    <h2>No matches for “{historySearch}”</h2>
                    <p>Try a different business name, owner, or Business ID.</p>
                    <button className="btn" onClick={() => setHistorySearch('')}>
                      Clear search
                    </button>
                  </div>
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>Business</th>
                          <th>Type</th>
                          <th>Issued</th>
                          <th>Device</th>
                          <th aria-label="Actions" />
                        </tr>
                      </thead>
                      <tbody>
                        {filteredHistory.map((h) => (
                          <tr key={h.licenseId}>
                            <td>
                              <strong>{h.businessName}</strong>
                              <div className="dim">
                                {h.ownerName} · <span className="mono">{h.businessId.slice(0, 18)}…</span>
                              </div>
                            </td>
                            <td>
                              <span className={h.type === 'lifetime' ? 'pill pill-gold' : 'pill'}>
                                {h.type}
                                {h.expiresAt ? ` → ${h.expiresAt.slice(0, 10)}` : ''}
                              </span>
                            </td>
                            <td>{h.issuedAt.slice(0, 10)}</td>
                            <td className="mono">{h.deviceFingerprint.slice(0, 10)}…</td>
                            <td className="actions">
                              {confirmDeleteId === h.licenseId ? (
                                <span className="confirm-delete">
                                  <span>Remove record?</span>
                                  <button
                                    className="btn btn-small btn-danger"
                                    disabled={busy}
                                    onClick={() =>
                                      run(async () => {
                                        const r = await invoke<{ entries: HistoryEntry[] }>(
                                          'history.delete',
                                          { licenseId: h.licenseId },
                                        );
                                        setHistory(r.entries);
                                        setConfirmDeleteId(null);
                                      }, 'History record removed. The license itself is not revoked.')
                                    }
                                  >
                                    Remove
                                  </button>
                                  <button
                                    className="btn btn-small"
                                    disabled={busy}
                                    onClick={() => setConfirmDeleteId(null)}
                                  >
                                    Keep
                                  </button>
                                </span>
                              ) : (
                                <>
                                  <button
                                    className="icon-btn"
                                    title="Copy license key"
                                    aria-label={`Copy license key for ${h.businessName}`}
                                    onClick={() => copyText(h.licenseKey, h.licenseId)}
                                  >
                                    {copied === h.licenseId ? <Check size={15} /> : <Copy size={15} />}
                                  </button>
                                  <button
                                    className="icon-btn"
                                    title="Export .zorvlicense"
                                    aria-label={`Export license file for ${h.businessName}`}
                                    disabled={busy}
                                    onClick={() =>
                                      run(async () => {
                                        const r = await invoke<{ cancelled: boolean; path?: string }>(
                                          'license.export',
                                          { licenseKey: h.licenseKey },
                                        );
                                        if (!r.cancelled) setNotice(`License exported to ${r.path}`);
                                      })
                                    }
                                  >
                                    <Download size={15} />
                                  </button>
                                  <button
                                    className="icon-btn danger"
                                    title="Remove from history (does not revoke the license)"
                                    aria-label={`Remove ${h.businessName} from history`}
                                    disabled={busy}
                                    onClick={() => setConfirmDeleteId(h.licenseId)}
                                  >
                                    <Trash2 size={15} />
                                  </button>
                                </>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {history.length > 0 && (
                  <p className="field-help">
                    <Info size={13} /> Removing a history record does <strong>not</strong> revoke
                    the license — an issued key keeps working on the customer&apos;s PC. To replace
                    a license, issue a new one.
                  </p>
                )}
              </section>
            </>
          )}

          {tab === 'keys' && (
            <>
              <header className="page-head">
                <p className="eyebrow">Security</p>
                <h1>Signing key</h1>
                <p>
                  The private key signs every customer license. It is stored encrypted with your
                  passphrase and never leaves this app except as an encrypted backup you export. If
                  you lose the passphrase or the key file, you cannot issue licenses that existing
                  customer builds will accept.
                </p>
              </header>

              <div className="keys-grid">
              {status && !status.hasKey && (
                <section className="card highlight-card">
                  <div className="card-head">
                    <span className="card-icon">
                      <KeyRound size={19} />
                    </span>
                    <div>
                      <h2>First run — create your signing key</h2>
                      <p>
                        Choose a strong passphrase (at least 8 characters; longer is much better).
                        After creation, export the public key for the main app build and an encrypted
                        backup of the private key to a safe place (e.g. a pen drive kept offline).
                      </p>
                    </div>
                  </div>
                  <div className="grid2">
                    <div>
                      <PasswordField
                        label="Passphrase"
                        value={passphrase}
                        onChange={setPassphrase}
                        autoComplete="new-password"
                        placeholder="A long passphrase only you know"
                      />
                      <div className="strength" aria-live="polite">
                        <div className="strength-bars">
                          {[1, 2, 3, 4, 5].map((i) => (
                            <span
                              key={i}
                              className={
                                strength.score >= i ? `bar filled level-${strength.score}` : 'bar'
                              }
                            />
                          ))}
                        </div>
                        <span className="strength-label">
                          {passphrase
                            ? `${strength.label}${passphrase.length < 8 ? ' — at least 8 characters' : ''}`
                            : 'Use 12+ characters with mixed case, numbers and symbols.'}
                        </span>
                      </div>
                    </div>
                    <PasswordField
                      label="Confirm passphrase"
                      value={confirmPassphrase}
                      onChange={setConfirmPassphrase}
                      autoComplete="new-password"
                      placeholder="Type it again"
                      help={
                        confirmPassphrase === ''
                          ? 'Re-type the passphrase to catch typos — there is no recovery if it is wrong.'
                          : confirmPassphrase === passphrase
                            ? 'Passphrases match.'
                            : 'Passphrases do not match yet.'
                      }
                    />
                  </div>
                  <div className="alert warn">
                    <AlertTriangle size={17} />
                    <span>
                      <strong>Write this passphrase down and store it offline.</strong> It cannot be
                      reset. Without it, this key — and every future license for builds using it —
                      is lost.
                    </span>
                  </div>
                  <button
                    className="btn primary btn-large"
                    disabled={busy || passphrase.length < 8 || passphrase !== confirmPassphrase}
                    onClick={() =>
                      run(async () => {
                        if (passphrase !== confirmPassphrase)
                          throw new Error('Passphrases do not match.');
                        setStatus(await invoke<KeyStatus>('key.create', { passphrase }));
                        setPassphrase('');
                        setConfirmPassphrase('');
                        await refresh();
                      }, 'Signing key created and unlocked. Now export the public key and an encrypted backup below.')
                    }
                  >
                    <KeyRound size={16} /> {busy ? 'Creating key…' : 'Create signing key'}
                  </button>
                </section>
              )}

              {status?.hasKey && !unlocked && (
                <section className="card highlight-card">
                  <div className="card-head">
                    <span className="card-icon">
                      <Lock size={19} />
                    </span>
                    <div>
                      <h2>Unlock signing key</h2>
                      <p>
                        Enter your passphrase to sign licenses in this session.
                        {status.createdAt
                          ? ` Key created ${status.createdAt.slice(0, 10)}.`
                          : ''}
                      </p>
                    </div>
                    <span className="pill pill-warn">Locked</span>
                  </div>
                  <div className="field-narrow">
                    <PasswordField
                      label="Passphrase"
                      value={passphrase}
                      onChange={setPassphrase}
                      autoComplete="current-password"
                      placeholder="Your signing-key passphrase"
                      autoFocus
                      onEnter={() => document.getElementById('unlock-btn')?.click()}
                    />
                  </div>
                  <button
                    id="unlock-btn"
                    className="btn primary btn-large"
                    disabled={busy || !passphrase}
                    onClick={() =>
                      run(async () => {
                        setStatus(await invoke<KeyStatus>('key.unlock', { passphrase }));
                        setPassphrase('');
                      }, 'Signing key unlocked for this session.')
                    }
                  >
                    <Unlock size={16} /> {busy ? 'Unlocking…' : 'Unlock'}
                  </button>
                </section>
              )}

              {status?.hasKey && unlocked && (
                <section className="card">
                  <div className="card-head">
                    <span className="card-icon ok">
                      <Unlock size={19} />
                    </span>
                    <div>
                      <h2>Signing key unlocked</h2>
                      <p>
                        You can generate licenses now. Lock it when you finish, especially on a
                        shared PC.
                        {status.createdAt ? ` Key created ${status.createdAt.slice(0, 10)}.` : ''}
                      </p>
                    </div>
                    <span className="pill pill-ok">Unlocked</span>
                  </div>
                  <div className="row">
                    <button className="btn primary" onClick={() => setTab('generate')}>
                      <Sparkles size={15} /> Generate a license
                    </button>
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={() => run(async () => setStatus(await invoke<KeyStatus>('key.lock')))}
                    >
                      <Lock size={15} /> Lock now
                    </button>
                  </div>
                </section>
              )}

              {status?.publicKeyPem && (
                <section className="card">
                  <div className="card-head">
                    <span className="card-icon">
                      <Fingerprint size={19} />
                    </span>
                    <div>
                      <h2>Public key — embed in the main app</h2>
                      <p>
                        Customer builds verify licenses with this public key only. Set it as the{' '}
                        <code>ZORVIAN_LICENSE_PUBLIC_KEY_PEM</code> repository variable when building
                        Zorvian Commerce Suite. It is safe to share — it cannot sign licenses.
                      </p>
                    </div>
                    <span className="pill">Safe to share</span>
                  </div>
                  <div className="key-block">
                    <div className="key-block-head">
                      <span>Public key PEM</span>
                      <button
                        className="btn btn-small"
                        onClick={() => copyText(status.publicKeyPem as string, 'pubkey')}
                      >
                        {copied === 'pubkey' ? <Check size={14} /> : <Copy size={14} />}
                        {copied === 'pubkey' ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <textarea rows={4} readOnly value={status.publicKeyPem} spellCheck={false} />
                  </div>
                  <div className="row">
                    <button
                      className="btn primary"
                      onClick={() => copyText(status.publicKeyPem as string, 'pubkey')}
                    >
                      {copied === 'pubkey' ? <Check size={15} /> : <Copy size={15} />}
                      {copied === 'pubkey' ? 'Copied to clipboard' : 'Copy public key PEM'}
                    </button>
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          const r = await invoke<{ cancelled: boolean; path?: string }>(
                            'key.exportPublic',
                          );
                          if (!r.cancelled) setNotice(`Public key exported to ${r.path}`);
                        })
                      }
                    >
                      <Download size={15} /> Export .pem
                    </button>
                  </div>
                </section>
              )}

              <section className="card">
                <div className="card-head">
                  <span className="card-icon">
                    <FileKey2 size={19} />
                  </span>
                  <div>
                    <h2>Encrypted key backup / transfer</h2>
                    <p>
                      Export produces an encrypted file that still needs your passphrase. Import
                      restores it on another PC. Keep at least one backup offline — it is your only
                      recovery path if this PC is lost.
                    </p>
                  </div>
                </div>
                <div className="row">
                  <button
                    className="btn"
                    disabled={busy || !status?.hasKey}
                    onClick={() =>
                      run(async () => {
                        const r = await invoke<{ cancelled: boolean; path?: string }>(
                          'key.exportEncrypted',
                        );
                        if (!r.cancelled)
                          setNotice(`Encrypted key exported to ${r.path}. Keep it private and offline.`);
                      })
                    }
                  >
                    <Download size={15} /> Export encrypted key
                  </button>
                  {!status?.hasKey && (
                    <span className="field-help">Create a signing key first to enable backup export.</span>
                  )}
                </div>

                <div className="divider" />

                <div className="danger-zone">
                  <div className="danger-head">
                    <ShieldAlert size={17} />
                    <h3>Import an encrypted key</h3>
                  </div>
                  {status?.hasKey ? (
                    <div className="alert error">
                      <AlertTriangle size={17} />
                      <span>
                        <strong>This replaces your current signing key.</strong> Licenses signed
                        with the old key remain valid in customer builds that embed the old public
                        key, but you could no longer issue new licenses for them. Only import if you
                        are restoring your own backup or deliberately rotating keys.
                      </span>
                    </div>
                  ) : (
                    <p className="dim">
                      Restoring from a backup? Import the encrypted key file and enter the
                      passphrase it was created with.
                    </p>
                  )}
                  <div className="field-narrow">
                    <PasswordField
                      label="Import passphrase"
                      help="The passphrase of the file being imported (may differ from this PC's)."
                      value={importPassphrase}
                      onChange={setImportPassphrase}
                      autoComplete="off"
                      placeholder="Passphrase of the backup file"
                    />
                  </div>
                  {status?.hasKey && (
                    <label className="checkbox danger-check">
                      <input
                        type="checkbox"
                        checked={confirmReplace}
                        onChange={(e) => setConfirmReplace(e.target.checked)}
                      />
                      I understand importing will permanently replace the current signing key
                    </label>
                  )}
                  <button
                    className={status?.hasKey ? 'btn btn-danger-solid' : 'btn'}
                    disabled={busy || !importPassphrase || (status?.hasKey === true && !confirmReplace)}
                    onClick={() =>
                      run(async () => {
                        const r = await invoke<{ cancelled: boolean } & KeyStatus>('key.import', {
                          passphrase: importPassphrase,
                          replace: confirmReplace,
                        });
                        if (!r.cancelled) {
                          setStatus(r);
                          setImportPassphrase('');
                          setConfirmReplace(false);
                          setNotice('Signing key imported and unlocked.');
                        }
                      })
                    }
                  >
                    <Upload size={15} />{' '}
                    {status?.hasKey ? 'Replace key from file…' : 'Import encrypted key file…'}
                  </button>
                </div>
              </section>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
