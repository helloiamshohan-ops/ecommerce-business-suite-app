import { useCallback, useEffect, useId, useState } from 'react';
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
import { getStoredLang, translateLicense, useLicenseI18n } from './i18n';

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

/**
 * DA-052: main-process errors arrive as English strings (license-index.ts /
 * licensing.ts). Map every known message to natural Bengali for BN UI;
 * unknown messages pass through unchanged (never hide diagnostics).
 * Patterns cover the parameterised messages (dates, versions, methods).
 */
const BN_ERRORS: Array<[RegExp, string]> = [
  [/^Signing key is locked\. Unlock it first\.$/,
    'সাইনিং কী লক করা আছে। আগে আনলক করুন।'],
  [/^A signing key already exists\. Import replaces it only via the import flow with confirmation\.$/,
    'একটি সাইনিং কী ইতিমধ্যে আছে। বদলাতে হলে নিশ্চিতকরণসহ ইমপোর্ট ফ্লো ব্যবহার করুন।'],
  [/^A signing key already exists\. Confirm replacement to import a different key.*$/,
    'একটি সাইনিং কী ইতিমধ্যে আছে। অন্য কী ইমপোর্ট করতে বদলানোর বিষয়টি নিশ্চিত করুন — পুরনো কী দিয়ে সাইন করা লাইসেন্স আর ইস্যু করা যাবে না।'],
  [/^No signing key exists yet\. Create or import one first\.$/,
    'এখনো কোনো সাইনিং কী নেই। আগে তৈরি বা ইমপোর্ট করুন।'],
  [/^No signing key exists yet\.$/, 'এখনো কোনো সাইনিং কী নেই।'],
  [/^No public key available yet\.$/, 'এখনো কোনো পাবলিক কী নেই।'],
  [/^No license key to export\.$/, 'এক্সপোর্ট করার মতো লাইসেন্স কী নেই।'],
  [/^Device ID is not recognised\. Paste the full ZDEV1\..*$/,
    'ডিভাইস আইডি চেনা যাচ্ছে না। কাস্টমার অ্যাপে দেখানো পুরো ZDEV1.… টোকেনটি (অথবা ৬৪ অক্ষরের ফিঙ্গারপ্রিন্ট) পেস্ট করুন — ছোট গ্রুপ করা ডিসপ্লে আইডি যথেষ্ট নয়।'],
  [/^Device ID is not recognised \(expected ZDEV1\..*$/,
    'ডিভাইস আইডি চেনা যাচ্ছে না (ZDEV1.… টোকেন বা ৬৪ অক্ষরের ফিঙ্গারপ্রিন্ট দরকার)।'],
  [/^Passphrase must be at least 8 characters$/,
    'পাসফ্রেজ কমপক্ষে ৮ অক্ষরের হতে হবে।'],
  [/^Incorrect passphrase or corrupted key file$/,
    'পাসফ্রেজ ভুল, অথবা কী ফাইলটি নষ্ট।'],
  [/^Not a Zorvian encrypted private key file$/,
    'এটি Zorvian-এর এনক্রিপ্ট করা প্রাইভেট কী ফাইল নয়।'],
  [/^Unsupported encrypted key parameters$/,
    'এনক্রিপ্ট করা কী-এর প্যারামিটার সমর্থিত নয়।'],
  [/^(Private key|Decrypted key) is not Ed25519$/,
    'প্রাইভেট কীটি Ed25519 নয়।'],
  [/^businessId is required$/, 'বিজনেস আইডি আবশ্যক।'],
  [/^businessName is required$/, 'বিজনেসের নাম আবশ্যক।'],
  [/^ownerName is required$/, 'মালিকের নাম আবশ্যক।'],
  [/^deviceFingerprint must be a 64-character hex sha256 fingerprint$/,
    'ডিভাইস ফিঙ্গারপ্রিন্ট ৬৪ অক্ষরের হেক্স SHA-256 হতে হবে।'],
  [/^Term licenses require a valid expiresAt date$/,
    'মেয়াদি লাইসেন্সের জন্য সঠিক মেয়াদ শেষের তারিখ দরকার।'],
  [/^expiresAt must be in the future$/,
    'মেয়াদ শেষের তারিখ ভবিষ্যতের হতে হবে।'],
  [/^License key format is not recognised.*$/,
    'লাইসেন্স কী-এর ফরম্যাট চেনা যাচ্ছে না (ZORV1.<payload>.<signature> দরকার)।'],
  [/^License payload is corrupted$/, 'লাইসেন্সের তথ্য নষ্ট হয়ে গেছে।'],
  [/^License payload is incomplete$/, 'লাইসেন্সের তথ্য অসম্পূর্ণ।'],
  [/^License signature has an invalid length$/,
    'লাইসেন্স সিগনেচারের দৈর্ঘ্য সঠিক নয়।'],
  [/^License signature is invalid.*$/,
    'লাইসেন্স সিগনেচার সঠিক নয় (কীটি ভেন্ডরের ইস্যু করা নয়, অথবা বদলানো হয়েছে)।'],
  [/^Unsupported license version: (.+)$/, 'লাইসেন্সের সংস্করণ সমর্থিত নয়: $1'],
  [/^License type is not recognised$/, 'লাইসেন্সের ধরন চেনা যাচ্ছে না।'],
  [/^Term license has no valid expiry date$/,
    'মেয়াদি লাইসেন্সে সঠিক মেয়াদ শেষের তারিখ নেই।'],
  [/^License expired on (.+)$/, 'লাইসেন্সের মেয়াদ শেষ হয়েছে: $1'],
  [/^This license was issued for a different device$/,
    'এই লাইসেন্সটি অন্য ডিভাইসের জন্য ইস্যু করা হয়েছে।'],
  [/^Invalid license key$/, 'লাইসেন্স কী সঠিক নয়।'],
  [/^Unknown method: (.+)$/, 'অজানা মেথড: $1'],
];
function localizeError(message: string): string {
  if (getStoredLang() !== 'bn') return message;
  for (const [pattern, bn] of BN_ERRORS) {
    if (pattern.test(message)) return message.replace(pattern, bn);
  }
  return message;
}

async function invoke<T>(method: string, params?: Record<string, unknown>): Promise<T> {
  if (!window.licenseApi) {
    throw new Error(translateLicense(getStoredLang(), 'bridgeUnavailable'));
  }
  const res = await window.licenseApi.invoke(method, params);
  if (!res.ok) throw new Error(localizeError(res.error));
  return res.data as T;
}

type Tab = 'generate' | 'validate' | 'history' | 'keys';

/**
 * Brand mark: inline SVG identical to build/icon.svg (the EXE/taskbar icon) —
 * same 512 viewBox, emerald tile, sheen, hairline frames, split-ribbon gold Z
 * paths and gradient stops. Gradient ids are per-instance (useId).
 */
function Logo({ size = 42 }: { size?: number }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden="true" className="logo-mark"
      style={{ display: 'block', boxShadow: 'none', borderRadius: 0,
        filter: 'drop-shadow(0 6px 14px rgba(0, 0, 0, 0.35))' }}>
      <defs>
        <linearGradient id={`${uid}-bg`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#0E7A5C" />
          <stop offset="0.45" stopColor="#065F46" />
          <stop offset="0.78" stopColor="#04382A" />
          <stop offset="1" stopColor="#02231A" />
        </linearGradient>
        <linearGradient id={`${uid}-goldTop`} x1="0" y1="0" x2="0.35" y2="1">
          <stop offset="0" stopColor="#FFE9A8" />
          <stop offset="0.45" stopColor="#F3C94E" />
          <stop offset="1" stopColor="#D99A22" />
        </linearGradient>
        <linearGradient id={`${uid}-goldBottom`} x1="0" y1="0" x2="0.35" y2="1">
          <stop offset="0" stopColor="#E8B33C" />
          <stop offset="0.55" stopColor="#C98A1B" />
          <stop offset="1" stopColor="#9A6508" />
        </linearGradient>
        <linearGradient id={`${uid}-sheen`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FFFFFF" stopOpacity="0.18" />
          <stop offset="0.42" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect x="16" y="16" width="480" height="480" rx="112" fill={`url(#${uid}-bg)`} />
      <rect x="16" y="16" width="480" height="480" rx="112" fill={`url(#${uid}-sheen)`} />
      <rect x="31" y="31" width="450" height="450" rx="98" fill="none"
        stroke="#E8B33C" strokeOpacity="0.38" strokeWidth="3" />
      <rect x="17.5" y="17.5" width="477" height="477" rx="110" fill="none"
        stroke="#FFFFFF" strokeOpacity="0.14" strokeWidth="3" />
      <path d="M150 128 H362 L384 150 V196 L319 246 H219 L284 196 H128 V150 Z"
        fill={`url(#${uid}-goldTop)`} />
      <path d="M293 266 L228 316 H384 V362 L362 384 H150 L128 362 V316 L193 266 Z"
        fill={`url(#${uid}-goldBottom)`} />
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
        {done ? <Check size={16} strokeWidth={3} /> : step}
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
  const { t } = useLicenseI18n();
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
          aria-label={visible ? t('common.hidePassphrase') : t('common.showPassphrase')}
          title={visible ? t('common.hidePassphrase') : t('common.showPassphrase')}
          tabIndex={-1}
        >
          {visible ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
      {help && <span className="field-help">{help}</span>}
    </div>
  );
}

function passphraseStrength(p: string): { score: number; labelKey: Parameters<ReturnType<typeof useLicenseI18n>['t']>[0] } {
  if (!p) return { score: 0, labelKey: 'strength.enter' };
  let score = 0;
  if (p.length >= 8) score += 1;
  if (p.length >= 12) score += 1;
  if (/[a-z]/.test(p) && /[A-Z]/.test(p)) score += 1;
  if (/\d/.test(p)) score += 1;
  if (/[^A-Za-z0-9]/.test(p)) score += 1;
  const labels = ['strength.tooWeak', 'strength.weak', 'strength.fair', 'strength.good', 'strength.strong', 'strength.excellent'] as const;
  return { score, labelKey: labels[score] };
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
  const { lang, setLang, t } = useLicenseI18n();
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
      setError(t('copyFailed'));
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
    { id: 'generate', label: t('nav.generate'), sub: t('nav.generateSub'), icon: <Sparkles size={18} /> },
    { id: 'validate', label: t('nav.validate'), sub: t('nav.validateSub'), icon: <BadgeCheck size={18} /> },
    {
      id: 'history',
      label: t('nav.history'),
      sub: t('nav.historySub'),
      icon: <History size={18} />,
      badge: history.length > 0 ? history.length : undefined,
    },
    { id: 'keys', label: t('nav.keys'), sub: t('nav.keysSub'), icon: <KeyRound size={18} /> },
  ];

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <Logo />
          <div>
            <div className="brand-name">Zorvian</div>
            <div className="brand-sub">{t('app.title')}</div>
          </div>
        </div>

        <div className="vendor-chip">
          <ShieldAlert size={14} /> {t('app.vendorOnly')}
        </div>

        <div className="lang-switch" role="group" aria-label={t('app.language')}>
          <button type="button" className={lang === 'en' ? 'active' : ''} aria-pressed={lang === 'en'} onClick={() => setLang('en')}>English</button>
          <button type="button" className={lang === 'bn' ? 'active' : ''} aria-pressed={lang === 'bn'} onClick={() => setLang('bn')}>বাংলা</button>
        </div>

        <nav aria-label={t('app.title')}>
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
          <div className="sidebar-panel-title">{t('side.atGlance')}</div>
          <div className="glance-row">
            <span>{t('side.licensesIssued')}</span>
            <strong>{history.length}</strong>
          </div>
          <div className="glance-row">
            <span>{t('side.businesses')}</span>
            <strong>{new Set(history.map((h) => h.businessId)).size}</strong>
          </div>
          <div className="glance-row">
            <span>{t('side.signingKey')}</span>
            <strong>{status === null ? '…' : !status.hasKey ? t('side.notCreated') : unlocked ? t('side.unlocked') : t('side.locked')}</strong>
          </div>
          <div className="sidebar-steps">
            <div className="sidebar-panel-title">{t('side.issuingFlow')}</div>
            <ol>
              <li>{t('side.flow1')}</li>
              <li>{t('side.flow2')}</li>
              <li>{t('side.flow3')}</li>
            </ol>
          </div>
          <div className="sidebar-steps">
            <div className="sidebar-panel-title">{t('side.securityReminders')}</div>
            <ol className="sidebar-reminders">
              <li>{t('side.remind1')}</li>
              <li>{t('side.remind2')}</li>
              <li>{t('side.remind3')}</li>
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
                  ? t('side.checkingKey')
                  : !status.hasKey
                    ? t('side.noKeyYet')
                    : unlocked
                      ? t('side.keyUnlocked')
                      : t('side.keyLocked')}
              </div>
              <div className="key-state-sub">
                {status === null
                  ? t('side.readingStore')
                  : !status.hasKey
                    ? t('side.createToStart')
                    : unlocked
                      ? t('side.readyToSign')
                      : t('side.unlockToSign')}
              </div>
            </div>
          </div>
          <p>{t('side.neverDistribute')}</p>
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
                <p className="eyebrow">{t('gen.eyebrow')}</p>
                <h1>{t('gen.title')}</h1>
                <p>{t('gen.intro')}</p>
              </header>

              {!unlocked && (
                <div className="alert warn">
                  <AlertTriangle size={18} />
                  <span>
                    {t('gen.lockedWarnBefore')} <strong>{t('nav.keys')}</strong>{' '}
                    {status?.hasKey ? t('gen.lockedWarnUnlock') : t('gen.lockedWarnCreate')}
                    <button className="alert-link" onClick={() => setTab('keys')}>
                      {t('common.openSigningKey')}
                    </button>
                  </span>
                </div>
              )}

              <div className="layout-2col">
                <div className="layout-main">
              <section className="card">
                <StepHeading
                  step={1}
                  done={deviceLooksValid}
                  icon={<Monitor size={18} />}
                  title={t('gen.step1Title')}
                  hint={t('gen.step1Hint')}
                />
                <div className="field">
                  <span className="field-label">
                    {t('gen.deviceId')} <span className="required-mark" aria-hidden="true">*</span>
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
                    <span className="field-help">{t('gen.deviceHelpEmpty')}</span>
                  ) : deviceLooksValid ? (
                    <span className="field-help ok">
                      <Check size={14} /> {t('gen.deviceHelpOk')}
                    </span>
                  ) : (
                    <span className="field-help bad">
                      <AlertTriangle size={14} /> {t('gen.deviceHelpBad')}
                    </span>
                  )}
                </div>
              </section>

              <section className="card">
                <StepHeading
                  step={2}
                  done={businessReady && expiryReady}
                  icon={<Building2 size={18} />}
                  title={t('gen.step2Title')}
                  hint={t('gen.step2Hint')}
                />

                {history.length > 0 && (
                  <div className="field">
                    <span className="field-label">{t('gen.existingBusiness')}</span>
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
                      <option value="">{t('gen.reuseBusiness')}</option>
                      {[...new Map(history.map((h) => [h.businessId, h])).values()].map((h) => (
                        <option key={h.businessId} value={h.businessId}>
                          {h.businessName} — {h.ownerName}
                        </option>
                      ))}
                    </select>
                    <span className="field-help">{t('gen.reuseHelp')}</span>
                  </div>
                )}

                <div className="grid2">
                  <label className="field">
                    <span className="field-label">
                      {t('gen.businessName')} <span className="required-mark" aria-hidden="true">*</span>
                    </span>
                    <input
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                      placeholder={t('gen.businessNamePh')}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">
                      {t('gen.ownerName')} <span className="required-mark" aria-hidden="true">*</span>
                    </span>
                    <input
                      value={ownerName}
                      onChange={(e) => setOwnerName(e.target.value)}
                      placeholder={t('gen.ownerNamePh')}
                    />
                  </label>
                </div>

                <div className="field">
                  <span className="field-label">
                    {t('common.businessId')} <span className="required-mark" aria-hidden="true">*</span>
                  </span>
                  <div className="inline">
                    <input
                      className="mono-input"
                      value={businessId}
                      onChange={(e) => setBusinessId(e.target.value)}
                      placeholder={t('gen.businessIdPh')}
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
                      <RefreshCw size={16} /> {t('gen.newId')}
                    </button>
                  </div>
                  <span className="field-help">{t('gen.businessIdHelp')}</span>
                </div>

                <div className="field">
                  <span className="field-label">{t('gen.licenseType')}</span>
                  <div className="segmented" role="radiogroup" aria-label={t('gen.licenseType')}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={type === 'lifetime'}
                      className={type === 'lifetime' ? 'segment active' : 'segment'}
                      onClick={() => setType('lifetime')}
                    >
                      <InfinityIcon size={18} />
                      <span>
                        <strong>{t('type.lifetime')}</strong>
                        <small>{t('gen.lifetimeSub')}</small>
                      </span>
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={type === 'term'}
                      className={type === 'term' ? 'segment active' : 'segment'}
                      onClick={() => setType('term')}
                    >
                      <CalendarDays size={18} />
                      <span>
                        <strong>{t('type.term')}</strong>
                        <small>{t('gen.termSub')}</small>
                      </span>
                    </button>
                  </div>
                </div>

                {type === 'term' && (
                  <label className="field field-narrow">
                    <span className="field-label">
                      {t('gen.expiryDate')} <span className="required-mark" aria-hidden="true">*</span>
                    </span>
                    <input
                      type="date"
                      value={expiresAt}
                      onChange={(e) => setExpiresAt(e.target.value)}
                      aria-invalid={expiresAt !== '' && !expiryReady}
                    />
                    {expiresAt !== '' && !expiryReady ? (
                      <span className="field-help bad">
                        <AlertTriangle size={14} /> {t('gen.expiryBad')}
                      </span>
                    ) : (
                      <span className="field-help">{t('gen.expiryHelp')}</span>
                    )}
                  </label>
                )}
              </section>

              <section className="card issue-card">
                <StepHeading
                  step={3}
                  done={generated !== null}
                  icon={<FileKey2 size={18} />}
                  title={t('gen.step3Title')}
                  hint={t('gen.step3Hint')}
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
                    }, t('gen.generatedNotice'))
                  }
                >
                  <FileKey2 size={18} /> {busy ? t('gen.signing') : t('gen.generateSigned')}
                </button>
                {!canGenerate && !busy && (
                  <p className="field-help">
                    {!unlocked
                      ? t('gen.blockedUnlock')
                      : !deviceLooksValid
                        ? t('gen.blockedDevice')
                        : !businessReady
                          ? t('gen.blockedBusiness')
                          : t('gen.blockedExpiry')}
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
                      <h2>{t('gen.issuedFor', { name: generated.payload.businessName })}</h2>
                      <p>{t('gen.issuedHelp')}</p>
                    </div>
                    <span className="pill pill-ok">
                      {t(generated.payload.type === 'lifetime' ? 'type.lifetime' : 'type.term')}
                    </span>
                  </div>
                  <MetaGrid
                    items={[
                      { label: t('common.licenseId'), value: generated.payload.licenseId, mono: true },
                      { label: t('common.businessId'), value: generated.payload.businessId, mono: true },
                      {
                        label: t('common.type'),
                        value: `${t(generated.payload.type === 'lifetime' ? 'type.lifetime' : 'type.term')}${generated.payload.expiresAt ? ` — ${t('type.expires', { date: generated.payload.expiresAt.slice(0, 10) })}` : ''}`,
                      },
                      {
                        label: t('common.device'),
                        value: `${generated.payload.deviceFingerprint.slice(0, 16)}…`,
                        mono: true,
                      },
                    ]}
                  />
                  <div className="key-block">
                    <div className="key-block-head">
                      <span>{t('gen.licenseKey')}</span>
                      <button
                        className="btn btn-small"
                        onClick={() => copyText(generated.licenseKey, 'license')}
                      >
                        {copied === 'license' ? <Check size={14} /> : <Copy size={14} />}
                        {copied === 'license' ? t('common.copied') : t('common.copy')}
                      </button>
                    </div>
                    <textarea rows={5} readOnly value={generated.licenseKey} spellCheck={false} />
                  </div>
                  <div className="row">
                    <button
                      className="btn primary"
                      onClick={() => copyText(generated.licenseKey, 'license')}
                    >
                      {copied === 'license' ? <Check size={16} /> : <Copy size={16} />}
                      {copied === 'license' ? t('common.copiedClipboard') : t('gen.copyKey')}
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
                          if (!r.cancelled) setNotice(t('gen.exportedTo', { path: r.path ?? '' }));
                        })
                      }
                    >
                      <Download size={16} /> {t('gen.exportFile')}
                    </button>
                  </div>
                </section>
              )}
                </div>

                <aside className="layout-rail">
                  <section className="card rail-card summary-card">
                    <div className="rail-head">
                      <FileKey2 size={16} />
                      <h2>{t('gen.summary')}</h2>
                    </div>
                    <dl className="summary-list">
                      <div>
                        <dt>{t('common.device')}</dt>
                        <dd className="mono">
                          {deviceTrimmed ? `${deviceTrimmed.slice(0, 22)}…` : t('gen.notPastedYet')}
                        </dd>
                      </div>
                      <div>
                        <dt>{t('common.business')}</dt>
                        <dd>{businessName.trim() || '—'}</dd>
                      </div>
                      <div>
                        <dt>{t('common.owner')}</dt>
                        <dd>{ownerName.trim() || '—'}</dd>
                      </div>
                      <div>
                        <dt>{t('common.businessId')}</dt>
                        <dd className="mono" style={{ overflowWrap: 'anywhere' }}>{businessId.trim() || '—'}</dd>
                      </div>
                      <div>
                        <dt>{t('gen.plan')}</dt>
                        <dd>
                          {type === 'lifetime'
                            ? t('gen.planLifetime')
                            : expiresAt
                              ? t('gen.planTermExpires', { date: expiresAt })
                              : t('gen.planTermPick')}
                        </dd>
                      </div>
                    </dl>
                    <ul className="readiness">
                      <li className={unlocked ? 'done' : ''}>
                        {unlocked ? <Check size={14} /> : <Lock size={14} />} {t('gen.readyKey')}
                      </li>
                      <li className={deviceLooksValid ? 'done' : ''}>
                        {deviceLooksValid ? <Check size={14} /> : <Monitor size={14} />} {t('gen.readyDevice')}
                      </li>
                      <li className={businessReady ? 'done' : ''}>
                        {businessReady ? <Check size={14} /> : <Building2 size={14} />} {t('gen.readyBusiness')}
                      </li>
                      <li className={expiryReady ? 'done' : ''}>
                        {expiryReady ? <Check size={14} /> : <CalendarDays size={14} />} {t('gen.readyPlan')}
                      </li>
                    </ul>
                  </section>

                  <section className="card rail-card">
                    <div className="rail-head">
                      <History size={16} />
                      <h2>{t('gen.recent')}</h2>
                      {history.length > 0 && (
                        <button className="rail-link" onClick={() => setTab('history')}>
                          {t('gen.viewAll')}
                        </button>
                      )}
                    </div>
                    {history.length === 0 ? (
                      <p className="dim">{t('gen.recentEmpty')}</p>
                    ) : (
                      <ul className="recent-list">
                        {history.slice(0, 5).map((h) => (
                          <li key={h.licenseId}>
                            <div className="recent-text">
                              <strong>{h.businessName}</strong>
                              <span>
                                {t(h.type === 'lifetime' ? 'type.lifetime' : 'type.term')} · {h.issuedAt.slice(0, 10)}
                              </span>
                            </div>
                            <button
                              className="icon-btn"
                              title={t('gen.copyKey')}
                              aria-label={t('gen.copyKeyFor', { name: h.businessName })}
                              onClick={() => copyText(h.licenseKey, h.licenseId)}
                            >
                              {copied === h.licenseId ? <Check size={16} /> : <Copy size={16} />}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  <section className="card rail-card help-card">
                    <div className="rail-head">
                      <Info size={16} />
                      <h2>{t('gen.goodToKnow')}</h2>
                    </div>
                    <ul className="help-list">
                      <li>{t('gen.know1')}</li>
                      <li>{t('gen.know2')}</li>
                      <li>{t('gen.know3')}</li>
                      <li>{t('gen.know4')}</li>
                    </ul>
                  </section>
                </aside>
              </div>
            </>
          )}

          {tab === 'validate' && (
            <>
              <header className="page-head">
                <p className="eyebrow">{t('val.eyebrow')}</p>
                <h1>{t('val.title')}</h1>
                <p>{status?.publicKeyPem ? t('val.introOwn') : t('val.introDev')}</p>
              </header>
              <div className="layout-2col">
                <div className="layout-main">
              <section className="card">
                <div className="field">
                  <span className="field-label">
                    {t('gen.licenseKey')} <span className="required-mark" aria-hidden="true">*</span>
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
                      <AlertTriangle size={14} /> {t('val.keyBad')}
                    </span>
                  )}
                </div>
                <div className="field">
                  <span className="field-label">
                    {t('gen.deviceId')} <span className="optional">{t('common.optional')}</span>
                  </span>
                  <textarea
                    className="mono-input"
                    rows={2}
                    value={validateDevice}
                    onChange={(e) => setValidateDevice(e.target.value)}
                    placeholder="ZDEV1.…"
                    spellCheck={false}
                  />
                  <span className="field-help">{t('val.deviceHelp')}</span>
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
                  <BadgeCheck size={18} /> {busy ? t('val.validating') : t('val.validate')}
                </button>
              </section>

              {validateResult && (
                <section className={`card result ${validateResult.valid ? 'ok' : 'bad'}`}>
                  <div className="result-head">
                    <span className={validateResult.valid ? 'result-icon' : 'result-icon bad'}>
                      {validateResult.valid ? <ShieldCheck size={20} /> : <ShieldX size={20} />}
                    </span>
                    <div>
                      <h2>{validateResult.valid ? t('val.valid') : t('val.invalid')}</h2>
                      <p>
                        {validateResult.valid ? t('val.validHelp') : t('val.invalidHelp')}
                      </p>
                    </div>
                    <span className={validateResult.valid ? 'pill pill-ok' : 'pill pill-bad'}>
                      {validateResult.valid ? t('val.pillValid') : t('val.pillInvalid')}
                    </span>
                  </div>
                  {validateResult.reason && (
                    <div className={validateResult.valid ? 'alert success' : 'alert error'}>
                      {validateResult.valid ? <Info size={16} /> : <AlertTriangle size={16} />}
                      <span>{localizeError(validateResult.reason)}</span>
                    </div>
                  )}
                  <p className="dim">
                    {t('val.verifiedAgainst')}{' '}
                    {validateResult.verifiedAgainst === 'generator-key'
                      ? t('val.againstOwn')
                      : t('val.againstDev')}
                    {' · '}{t('val.deviceCheck')} {validateResult.deviceChecked ? t('val.performed') : t('val.skipped')}
                  </p>
                  {validateResult.payload && (
                    <MetaGrid
                      items={[
                        {
                          label: t('common.business'),
                          value: `${validateResult.payload.businessName} (${validateResult.payload.ownerName})`,
                        },
                        { label: t('common.businessId'), value: validateResult.payload.businessId, mono: true },
                        { label: t('common.licenseId'), value: validateResult.payload.licenseId, mono: true },
                        {
                          label: t('common.type'),
                          value: `${t(validateResult.payload.type === 'lifetime' ? 'type.lifetime' : 'type.term')}${validateResult.payload.expiresAt ? ` — ${t('type.expires', { date: validateResult.payload.expiresAt.slice(0, 10) })}` : ''}`,
                        },
                        { label: t('common.issued'), value: validateResult.payload.issuedAt.slice(0, 10) },
                        {
                          label: t('common.device'),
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
                        <h2>{t('val.whatChecked')}</h2>
                      </div>
                      <ul className="help-list">
                        <li><strong>{t('val.checkSigTitle')}</strong> {t('val.checkSig')}</li>
                        <li><strong>{t('val.checkExpTitle')}</strong> {t('val.checkExp')}</li>
                        <li><strong>{t('val.checkDevTitle')}</strong> {t('val.checkDev')}</li>
                      </ul>
                      <p className="dim">{t('val.useWhen')}</p>
                    </section>
                  )}
                  <section className="card rail-card">
                    <div className="rail-head">
                      <KeyRound size={16} />
                      <h2>{t('val.verifiedAgainstTitle')}</h2>
                    </div>
                    <p className="dim">
                      {status?.publicKeyPem ? t('val.againstOwnHelp') : t('val.againstDevHelp')}
                    </p>
                    {!status?.publicKeyPem && (
                      <button className="btn" onClick={() => setTab('keys')}>
                        <KeyRound size={16} /> {t('common.openSigningKey')}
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
                <p className="eyebrow">{t('hist.eyebrow')}</p>
                <h1>{t('hist.title')}</h1>
                <p>{t('hist.intro')}</p>
              </header>
              <div className="stat-strip">
                <div className="stat">
                  <span className="stat-value">{history.length}</span>
                  <span className="stat-label">{t('side.licensesIssued')}</span>
                </div>
                <div className="stat">
                  <span className="stat-value">{new Set(history.map((h) => h.businessId)).size}</span>
                  <span className="stat-label">{t('side.businesses')}</span>
                </div>
                <div className="stat">
                  <span className="stat-value">{history.filter((h) => h.type === 'lifetime').length}</span>
                  <span className="stat-label">{t('type.lifetime')}</span>
                </div>
                <div className="stat">
                  <span className="stat-value">{history.filter((h) => h.type === 'term').length}</span>
                  <span className="stat-label">{t('type.term')}</span>
                </div>
              </div>
              <section className="card">
                <div className="search-wrap">
                  <Search size={16} />
                  <input
                    className="search"
                    placeholder={t('hist.searchPh')}
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    aria-label={t('hist.searchLabel')}
                  />
                  {history.length > 0 && (
                    <span className="search-count">
                      {t('hist.of', { shown: filteredHistory.length, total: history.length })}
                    </span>
                  )}
                </div>

                {history.length === 0 ? (
                  <div className="empty-state">
                    <span className="empty-icon">
                      <History size={24} />
                    </span>
                    <h2>{t('hist.emptyTitle')}</h2>
                    <p>{t('hist.emptyHelp')}</p>
                    <button className="btn primary" onClick={() => setTab('generate')}>
                      <Sparkles size={16} /> {t('hist.generateFirst')}
                    </button>
                  </div>
                ) : filteredHistory.length === 0 ? (
                  <div className="empty-state">
                    <span className="empty-icon">
                      <Search size={24} />
                    </span>
                    <h2>{t('hist.noMatches', { query: historySearch })}</h2>
                    <p>{t('hist.noMatchesHelp')}</p>
                    <button className="btn" onClick={() => setHistorySearch('')}>
                      {t('hist.clearSearch')}
                    </button>
                  </div>
                ) : (
                  <div className="table-wrap">
                    <table>
                      <thead>
                        <tr>
                          <th>{t('common.business')}</th>
                          <th>{t('common.type')}</th>
                          <th>{t('common.issued')}</th>
                          <th>{t('common.device')}</th>
                          <th aria-label={t('common.actions')} />
                        </tr>
                      </thead>
                      <tbody>
                        {filteredHistory.map((h) => (
                          <tr key={h.licenseId}>
                            <td style={{ maxWidth: 340, overflowWrap: 'anywhere' }}>
                              <strong>{h.businessName}</strong>
                              <div className="dim">
                                {h.ownerName} · <span className="mono">{h.businessId.slice(0, 18)}…</span>
                              </div>
                            </td>
                            <td>
                              <span className={h.type === 'lifetime' ? 'pill pill-gold' : 'pill'}>
                                {t(h.type === 'lifetime' ? 'type.lifetime' : 'type.term')}
                                {h.expiresAt ? ` → ${h.expiresAt.slice(0, 10)}` : ''}
                              </span>
                            </td>
                            <td>{h.issuedAt.slice(0, 10)}</td>
                            <td className="mono">{h.deviceFingerprint.slice(0, 10)}…</td>
                            <td className="actions">
                              {confirmDeleteId === h.licenseId ? (
                                <span className="confirm-delete">
                                  <span>{t('hist.removeRecord')}</span>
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
                                      }, t('hist.removedNotice'))
                                    }
                                  >
                                    {t('hist.remove')}
                                  </button>
                                  <button
                                    className="btn btn-small"
                                    disabled={busy}
                                    onClick={() => setConfirmDeleteId(null)}
                                  >
                                    {t('hist.keep')}
                                  </button>
                                </span>
                              ) : (
                                <>
                                  <button
                                    className="icon-btn"
                                    title={t('gen.copyKey')}
                                    aria-label={t('gen.copyKeyFor', { name: h.businessName })}
                                    onClick={() => copyText(h.licenseKey, h.licenseId)}
                                  >
                                    {copied === h.licenseId ? <Check size={16} /> : <Copy size={16} />}
                                  </button>
                                  <button
                                    className="icon-btn"
                                    title={t('hist.exportTitle')}
                                    aria-label={t('hist.exportFor', { name: h.businessName })}
                                    disabled={busy}
                                    onClick={() =>
                                      run(async () => {
                                        const r = await invoke<{ cancelled: boolean; path?: string }>(
                                          'license.export',
                                          { licenseKey: h.licenseKey },
                                        );
                                        if (!r.cancelled) setNotice(t('gen.exportedTo', { path: r.path ?? '' }));
                                      })
                                    }
                                  >
                                    <Download size={16} />
                                  </button>
                                  <button
                                    className="icon-btn danger"
                                    title={t('hist.removeTitle')}
                                    aria-label={t('hist.removeFor', { name: h.businessName })}
                                    disabled={busy}
                                    onClick={() => setConfirmDeleteId(h.licenseId)}
                                  >
                                    <Trash2 size={16} />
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
                    <Info size={14} /> {t('hist.removeWarn')}
                  </p>
                )}
              </section>
            </>
          )}

          {tab === 'keys' && (
            <>
              <header className="page-head">
                <p className="eyebrow">{t('keys.eyebrow')}</p>
                <h1>{t('keys.title')}</h1>
                <p>{t('keys.intro')}</p>
              </header>

              <div className="keys-grid">
              {status && !status.hasKey && (
                <section className="card highlight-card">
                  <div className="card-head">
                    <span className="card-icon">
                      <KeyRound size={20} />
                    </span>
                    <div>
                      <h2>{t('keys.firstRunTitle')}</h2>
                      <p>{t('keys.firstRunHelp')}</p>
                    </div>
                  </div>
                  <div className="grid2">
                    <div>
                      <PasswordField
                        label={t('keys.passphrase')}
                        value={passphrase}
                        onChange={setPassphrase}
                        autoComplete="new-password"
                        placeholder={t('keys.passphrasePh')}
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
                            ? `${t(strength.labelKey)}${passphrase.length < 8 ? ` ${t('strength.atLeast8')}` : ''}`
                            : t('strength.hint')}
                        </span>
                      </div>
                    </div>
                    <PasswordField
                      label={t('keys.confirmPassphrase')}
                      value={confirmPassphrase}
                      onChange={setConfirmPassphrase}
                      autoComplete="new-password"
                      placeholder={t('keys.confirmPh')}
                      help={
                        confirmPassphrase === ''
                          ? t('keys.confirmHelpEmpty')
                          : confirmPassphrase === passphrase
                            ? t('keys.confirmMatch')
                            : t('keys.confirmNoMatch')
                      }
                    />
                  </div>
                  <div className="alert warn">
                    <AlertTriangle size={18} />
                    <span>{t('keys.writeDown')}</span>
                  </div>
                  <button
                    className="btn primary btn-large"
                    disabled={busy || passphrase.length < 8 || passphrase !== confirmPassphrase}
                    onClick={() =>
                      run(async () => {
                        if (passphrase !== confirmPassphrase)
                          throw new Error(t('keys.passNoMatchError'));
                        setStatus(await invoke<KeyStatus>('key.create', { passphrase }));
                        setPassphrase('');
                        setConfirmPassphrase('');
                        await refresh();
                      }, t('keys.createdNotice'))
                    }
                  >
                    <KeyRound size={16} /> {busy ? t('keys.creating') : t('keys.create')}
                  </button>
                </section>
              )}

              {status?.hasKey && !unlocked && (
                <section className="card highlight-card">
                  <div className="card-head">
                    <span className="card-icon">
                      <Lock size={20} />
                    </span>
                    <div>
                      <h2>{t('keys.unlockTitle')}</h2>
                      <p>
                        {t('keys.unlockHelp')}
                        {status.createdAt ? ` ${t('keys.keyCreated', { date: status.createdAt.slice(0, 10) })}` : ''}
                      </p>
                    </div>
                    <span className="pill pill-warn">{t('side.locked')}</span>
                  </div>
                  <div className="field-narrow">
                    <PasswordField
                      label={t('keys.passphrase')}
                      value={passphrase}
                      onChange={setPassphrase}
                      autoComplete="current-password"
                      placeholder={t('keys.passphraseUnlockPh')}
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
                      }, t('keys.unlockedNotice'))
                    }
                  >
                    <Unlock size={16} /> {busy ? t('keys.unlocking') : t('keys.unlock')}
                  </button>
                </section>
              )}

              {status?.hasKey && unlocked && (
                <section className="card">
                  <div className="card-head">
                    <span className="card-icon ok">
                      <Unlock size={20} />
                    </span>
                    <div>
                      <h2>{t('keys.unlockedTitle')}</h2>
                      <p>
                        {t('keys.unlockedHelp')}
                        {status.createdAt ? ` ${t('keys.keyCreated', { date: status.createdAt.slice(0, 10) })}` : ''}
                      </p>
                    </div>
                    <span className="pill pill-ok">{t('side.unlocked')}</span>
                  </div>
                  <div className="row">
                    <button className="btn primary" onClick={() => setTab('generate')}>
                      <Sparkles size={16} /> {t('keys.generateLicense')}
                    </button>
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={() => run(async () => setStatus(await invoke<KeyStatus>('key.lock')))}
                    >
                      <Lock size={16} /> {t('keys.lockNow')}
                    </button>
                  </div>
                </section>
              )}

              {status?.publicKeyPem && (
                <section className="card">
                  <div className="card-head">
                    <span className="card-icon">
                      <Fingerprint size={20} />
                    </span>
                    <div>
                      <h2>{t('keys.publicTitle')}</h2>
                      <p>{t('keys.publicHelp')}</p>
                    </div>
                    <span className="pill">{t('keys.safeToShare')}</span>
                  </div>
                  <div className="key-block">
                    <div className="key-block-head">
                      <span>{t('keys.publicPem')}</span>
                      <button
                        className="btn btn-small"
                        onClick={() => copyText(status.publicKeyPem as string, 'pubkey')}
                      >
                        {copied === 'pubkey' ? <Check size={14} /> : <Copy size={14} />}
                        {copied === 'pubkey' ? t('common.copied') : t('common.copy')}
                      </button>
                    </div>
                    <textarea rows={4} readOnly value={status.publicKeyPem} spellCheck={false} />
                  </div>
                  <div className="row">
                    <button
                      className="btn primary"
                      onClick={() => copyText(status.publicKeyPem as string, 'pubkey')}
                    >
                      {copied === 'pubkey' ? <Check size={16} /> : <Copy size={16} />}
                      {copied === 'pubkey' ? t('common.copiedClipboard') : t('keys.copyPublic')}
                    </button>
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          const r = await invoke<{ cancelled: boolean; path?: string }>(
                            'key.exportPublic',
                          );
                          if (!r.cancelled) setNotice(t('keys.publicExported', { path: r.path ?? '' }));
                        })
                      }
                    >
                      <Download size={16} /> {t('keys.exportPem')}
                    </button>
                  </div>
                </section>
              )}

              <section className="card">
                <div className="card-head">
                  <span className="card-icon">
                    <FileKey2 size={20} />
                  </span>
                  <div>
                    <h2>{t('keys.backupTitle')}</h2>
                    <p>{t('keys.backupHelp')}</p>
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
                          setNotice(t('keys.encryptedExported', { path: r.path ?? '' }));
                      })
                    }
                  >
                    <Download size={16} /> {t('keys.exportEncrypted')}
                  </button>
                  {!status?.hasKey && (
                    <span className="field-help">{t('keys.createFirstBackup')}</span>
                  )}
                </div>

                <div className="divider" />

                <div className="danger-zone">
                  <div className="danger-head">
                    <ShieldAlert size={18} />
                    <h3>{t('keys.importTitle')}</h3>
                  </div>
                  {status?.hasKey ? (
                    <div className="alert error">
                      <AlertTriangle size={18} />
                      <span>{t('keys.replaceWarn')}</span>
                    </div>
                  ) : (
                    <p className="dim">{t('keys.restoreHelp')}</p>
                  )}
                  <div className="field-narrow">
                    <PasswordField
                      label={t('keys.importPassphrase')}
                      help={t('keys.importPassHelp')}
                      value={importPassphrase}
                      onChange={setImportPassphrase}
                      autoComplete="off"
                      placeholder={t('keys.importPassPh')}
                    />
                  </div>
                  {status?.hasKey && (
                    <label className="checkbox danger-check">
                      <input
                        type="checkbox"
                        checked={confirmReplace}
                        onChange={(e) => setConfirmReplace(e.target.checked)}
                      />
                      {t('keys.confirmReplace')}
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
                          setNotice(t('keys.importedNotice'));
                        }
                      })
                    }
                  >
                    <Upload size={16} />{' '}
                    {status?.hasKey ? t('keys.replaceFromFile') : t('keys.importFile')}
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
