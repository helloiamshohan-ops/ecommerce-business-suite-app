import { useCallback, useEffect, useState } from 'react';
import {
  BadgeCheck,
  Building2,
  Check,
  Copy,
  Download,
  FileKey2,
  History,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  ShieldX,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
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

function Logo() {
  return (
    <svg width="34" height="34" viewBox="0 0 48 48" aria-hidden="true">
      <rect x="2" y="2" width="44" height="44" rx="11" fill="#0ea5a4" />
      <path d="M14 15h20l-13 13h13v5H14l13-13H14z" fill="#062a2a" />
    </svg>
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

  // Keys
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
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
        <nav>
          <button className={tab === 'generate' ? 'nav active' : 'nav'} onClick={() => setTab('generate')}>
            <Sparkles size={17} /> Generate License
          </button>
          <button className={tab === 'validate' ? 'nav active' : 'nav'} onClick={() => setTab('validate')}>
            <BadgeCheck size={17} /> Validate License
          </button>
          <button className={tab === 'history' ? 'nav active' : 'nav'} onClick={() => setTab('history')}>
            <History size={17} /> History
            {history.length > 0 && <span className="badge">{history.length}</span>}
          </button>
          <button className={tab === 'keys' ? 'nav active' : 'nav'} onClick={() => setTab('keys')}>
            <KeyRound size={17} /> Signing Key
          </button>
        </nav>
        <div className="sidebar-foot">
          <div className={unlocked ? 'key-state unlocked' : 'key-state'}>
            {unlocked ? <Unlock size={15} /> : <Lock size={15} />}
            {status === null
              ? 'Checking key…'
              : !status.hasKey
                ? 'No signing key yet'
                : unlocked
                  ? 'Signing key unlocked'
                  : 'Signing key locked'}
          </div>
          <p>Vendor use only. Never distribute this application or your signing key to customers.</p>
          <p className="foot-dim">Shohan Khan · helloiamshohan@gmail.com</p>
        </div>
      </aside>

      <main className="content">
        {error && <div className="alert error">{error}</div>}
        {notice && <div className="alert success">{notice}</div>}

        {tab === 'generate' && (
          <>
            <header>
              <h1>Generate a device license</h1>
              <p>
                Paste the Device ID from the customer's Zorvian app. Each PC needs its own
                license; PCs of the same business must share the same Business ID.
              </p>
            </header>
            {!unlocked && (
              <div className="alert warn">
                The signing key is locked. Go to <strong>Signing Key</strong> to{' '}
                {status?.hasKey ? 'unlock it' : 'create it'} before generating licenses.
              </div>
            )}
            <section className="card">
              <label>
                Device ID (ZDEV1.… token from customer app)
                <textarea
                  rows={3}
                  value={deviceId}
                  onChange={(e) => setDeviceId(e.target.value)}
                  placeholder="ZDEV1.…"
                  spellCheck={false}
                />
              </label>
              <div className="grid2">
                <label>
                  Business name
                  <input value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="e.g. Dhaka Fashion House" />
                </label>
                <label>
                  Owner name
                  <input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="e.g. Rahim Uddin" />
                </label>
              </div>
              <label>
                Business ID (same for every PC of this business)
                <div className="inline">
                  <input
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
              </label>
              {history.length > 0 && (
                <label>
                  …or reuse a business from history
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
                    <option value="">Select existing business…</option>
                    {[...new Map(history.map((h) => [h.businessId, h])).values()].map((h) => (
                      <option key={h.businessId} value={h.businessId}>
                        {h.businessName} — {h.ownerName}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="grid2">
                <label>
                  License type
                  <select value={type} onChange={(e) => setType(e.target.value as 'lifetime' | 'term')}>
                    <option value="lifetime">Lifetime</option>
                    <option value="term">Term (expires)</option>
                  </select>
                </label>
                {type === 'term' && (
                  <label>
                    Expiry date
                    <input type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
                  </label>
                )}
              </div>
              <button
                className="btn primary"
                disabled={busy || !unlocked}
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
                <FileKey2 size={16} /> Generate signed license
              </button>
            </section>

            {generated && (
              <section className="card result">
                <h2>
                  <ShieldCheck size={18} /> License for {generated.payload.businessName}
                </h2>
                <dl className="meta">
                  <div><dt>License ID</dt><dd>{generated.payload.licenseId}</dd></div>
                  <div><dt>Business ID</dt><dd>{generated.payload.businessId}</dd></div>
                  <div><dt>Type</dt><dd>{generated.payload.type}{generated.payload.expiresAt ? ` — expires ${generated.payload.expiresAt.slice(0, 10)}` : ''}</dd></div>
                  <div><dt>Device</dt><dd className="mono">{generated.payload.deviceFingerprint.slice(0, 16)}…</dd></div>
                </dl>
                <textarea rows={5} readOnly value={generated.licenseKey} spellCheck={false} />
                <div className="row">
                  <button className="btn" onClick={() => copyText(generated.licenseKey, 'license')}>
                    {copied === 'license' ? <Check size={15} /> : <Copy size={15} />}
                    {copied === 'license' ? 'Copied' : 'Copy license key'}
                  </button>
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const r = await invoke<{ cancelled: boolean; path?: string }>('license.export', {
                          licenseKey: generated.licenseKey,
                        });
                        if (!r.cancelled) setNotice(`License exported to ${r.path}`);
                      })
                    }
                  >
                    <Download size={15} /> Export .zorvlicense file
                  </button>
                </div>
              </section>
            )}
          </>
        )}

        {tab === 'validate' && (
          <>
            <header>
              <h1>Validate a license</h1>
              <p>
                Checks the Ed25519 signature
                {status?.publicKeyPem ? ' against your signing key' : ' (no key yet — against the embedded development key)'},
                expiry, and optionally the device binding.
              </p>
            </header>
            <section className="card">
              <label>
                License key
                <textarea rows={5} value={validateKey} onChange={(e) => setValidateKey(e.target.value)} placeholder="ZORV1.…" spellCheck={false} />
              </label>
              <label>
                Device ID (optional — leave empty to skip device check)
                <textarea rows={2} value={validateDevice} onChange={(e) => setValidateDevice(e.target.value)} placeholder="ZDEV1.…" spellCheck={false} />
              </label>
              <button
                className="btn primary"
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
                <BadgeCheck size={16} /> Validate
              </button>
            </section>
            {validateResult && (
              <section className={`card result ${validateResult.valid ? 'ok' : 'bad'}`}>
                <h2>
                  {validateResult.valid ? <ShieldCheck size={18} /> : <ShieldX size={18} />}
                  {validateResult.valid ? 'Valid license' : 'Invalid license'}
                </h2>
                {validateResult.reason && <p>{validateResult.reason}</p>}
                <p className="dim">
                  Verified against: {validateResult.verifiedAgainst === 'generator-key' ? 'your signing key' : 'embedded development key'}
                  {' · '}Device check: {validateResult.deviceChecked ? 'performed' : 'skipped'}
                </p>
                {validateResult.payload && (
                  <dl className="meta">
                    <div><dt>Business</dt><dd>{validateResult.payload.businessName} ({validateResult.payload.ownerName})</dd></div>
                    <div><dt>Business ID</dt><dd>{validateResult.payload.businessId}</dd></div>
                    <div><dt>License ID</dt><dd>{validateResult.payload.licenseId}</dd></div>
                    <div><dt>Type</dt><dd>{validateResult.payload.type}{validateResult.payload.expiresAt ? ` — expires ${validateResult.payload.expiresAt.slice(0, 10)}` : ''}</dd></div>
                    <div><dt>Issued</dt><dd>{validateResult.payload.issuedAt.slice(0, 10)}</dd></div>
                    <div><dt>Device</dt><dd className="mono">{validateResult.payload.deviceFingerprint.slice(0, 16)}…</dd></div>
                  </dl>
                )}
              </section>
            )}
          </>
        )}

        {tab === 'history' && (
          <>
            <header>
              <h1>Issued licenses</h1>
              <p>Every license generated on this PC. Reuse a Business ID when licensing another PC for the same business.</p>
            </header>
            <section className="card">
              <input
                className="search"
                placeholder="Search business, owner, Business ID…"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
              />
              {history.length === 0 ? (
                <p className="dim">No licenses issued yet.</p>
              ) : (
                <table>
                  <thead>
                    <tr><th>Business</th><th>Type</th><th>Issued</th><th>Device</th><th></th></tr>
                  </thead>
                  <tbody>
                    {history
                      .filter((h) =>
                        `${h.businessName} ${h.ownerName} ${h.businessId}`
                          .toLowerCase()
                          .includes(historySearch.toLowerCase()),
                      )
                      .map((h) => (
                        <tr key={h.licenseId}>
                          <td>
                            <strong>{h.businessName}</strong>
                            <div className="dim">{h.ownerName} · {h.businessId.slice(0, 18)}…</div>
                          </td>
                          <td>{h.type}{h.expiresAt ? ` → ${h.expiresAt.slice(0, 10)}` : ''}</td>
                          <td>{h.issuedAt.slice(0, 10)}</td>
                          <td className="mono">{h.deviceFingerprint.slice(0, 10)}…</td>
                          <td className="actions">
                            <button className="icon-btn" title="Copy license key" onClick={() => copyText(h.licenseKey, h.licenseId)}>
                              {copied === h.licenseId ? <Check size={15} /> : <Copy size={15} />}
                            </button>
                            <button
                              className="icon-btn"
                              title="Export .zorvlicense"
                              disabled={busy}
                              onClick={() =>
                                run(async () => {
                                  const r = await invoke<{ cancelled: boolean; path?: string }>('license.export', { licenseKey: h.licenseKey });
                                  if (!r.cancelled) setNotice(`License exported to ${r.path}`);
                                })
                              }
                            >
                              <Download size={15} />
                            </button>
                            <button
                              className="icon-btn danger"
                              title="Remove from history (does not revoke the license)"
                              disabled={busy}
                              onClick={() =>
                                run(async () => {
                                  const r = await invoke<{ entries: HistoryEntry[] }>('history.delete', { licenseId: h.licenseId });
                                  setHistory(r.entries);
                                })
                              }
                            >
                              <Trash2 size={15} />
                            </button>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              )}
            </section>
          </>
        )}

        {tab === 'keys' && (
          <>
            <header>
              <h1>Signing key</h1>
              <p>
                The private key signs every customer license. It is stored encrypted with your
                passphrase and never leaves this app except as an encrypted backup you export.
                If you lose the passphrase or the key file, you cannot issue licenses that
                existing customer builds will accept.
              </p>
            </header>

            {status && !status.hasKey && (
              <section className="card">
                <h2><KeyRound size={18} /> First run — create your signing key</h2>
                <p className="dim">
                  Choose a strong passphrase (at least 8 characters). After creation, export the
                  public key and embed it in the main app build, and export an encrypted backup
                  of the private key to a safe place (e.g. a pen drive kept offline).
                </p>
                <div className="grid2">
                  <label>
                    Passphrase
                    <input type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="new-password" />
                  </label>
                  <label>
                    Confirm passphrase
                    <input type="password" value={confirmPassphrase} onChange={(e) => setConfirmPassphrase(e.target.value)} autoComplete="new-password" />
                  </label>
                </div>
                <button
                  className="btn primary"
                  disabled={busy || passphrase.length < 8}
                  onClick={() =>
                    run(async () => {
                      if (passphrase !== confirmPassphrase) throw new Error('Passphrases do not match.');
                      setStatus(await invoke<KeyStatus>('key.create', { passphrase }));
                      setPassphrase('');
                      setConfirmPassphrase('');
                      await refresh();
                    }, 'Signing key created and unlocked. Now export the public key and an encrypted backup below.')
                  }
                >
                  <KeyRound size={16} /> Create signing key
                </button>
              </section>
            )}

            {status?.hasKey && !unlocked && (
              <section className="card">
                <h2><Lock size={18} /> Unlock signing key</h2>
                <label>
                  Passphrase
                  <input
                    type="password"
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    autoComplete="current-password"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') document.getElementById('unlock-btn')?.click();
                    }}
                  />
                </label>
                <button
                  id="unlock-btn"
                  className="btn primary"
                  disabled={busy || !passphrase}
                  onClick={() =>
                    run(async () => {
                      setStatus(await invoke<KeyStatus>('key.unlock', { passphrase }));
                      setPassphrase('');
                    }, 'Signing key unlocked for this session.')
                  }
                >
                  <Unlock size={16} /> Unlock
                </button>
              </section>
            )}

            {status?.hasKey && unlocked && (
              <section className="card">
                <h2><Unlock size={18} /> Signing key unlocked</h2>
                <p className="dim">Lock it when you finish issuing licenses, especially on a shared PC.</p>
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => run(async () => setStatus(await invoke<KeyStatus>('key.lock')))}
                >
                  <Lock size={15} /> Lock now
                </button>
              </section>
            )}

            {status?.publicKeyPem && (
              <section className="card">
                <h2><Building2 size={18} /> Public key — embed in the main app</h2>
                <p className="dim">
                  Customer builds verify licenses with this public key only. Set it as the{' '}
                  <code>ZORVIAN_LICENSE_PUBLIC_KEY_PEM</code> build environment variable (or
                  GitHub Actions secret) when building Zorvian Commerce Suite. It is safe to
                  share — it cannot sign licenses.
                </p>
                <textarea rows={4} readOnly value={status.publicKeyPem} spellCheck={false} />
                <div className="row">
                  <button className="btn" onClick={() => copyText(status.publicKeyPem as string, 'pubkey')}>
                    {copied === 'pubkey' ? <Check size={15} /> : <Copy size={15} />}
                    {copied === 'pubkey' ? 'Copied' : 'Copy public key PEM'}
                  </button>
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const r = await invoke<{ cancelled: boolean; path?: string }>('key.exportPublic');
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
              <h2><FileKey2 size={18} /> Encrypted key backup / transfer</h2>
              <p className="dim">
                Export produces an encrypted file that still needs your passphrase. Import
                restores it on another PC. Importing over an existing key replaces it — licenses
                signed with the old key remain valid in customer builds that embed the old
                public key, but you could no longer issue new ones for them.
              </p>
              <div className="row">
                <button
                  className="btn"
                  disabled={busy || !status?.hasKey}
                  onClick={() =>
                    run(async () => {
                      const r = await invoke<{ cancelled: boolean; path?: string }>('key.exportEncrypted');
                      if (!r.cancelled) setNotice(`Encrypted key exported to ${r.path}. Keep it private and offline.`);
                    })
                  }
                >
                  <Download size={15} /> Export encrypted key
                </button>
              </div>
              <div className="grid2">
                <label>
                  Import passphrase (passphrase of the file being imported)
                  <input type="password" value={confirmPassphrase} onChange={(e) => setConfirmPassphrase(e.target.value)} autoComplete="off" />
                </label>
              </div>
              {status?.hasKey && (
                <label className="checkbox">
                  <input type="checkbox" checked={confirmReplace} onChange={(e) => setConfirmReplace(e.target.checked)} />
                  I understand importing will replace the current signing key
                </label>
              )}
              <button
                className="btn"
                disabled={busy || !confirmPassphrase || (status?.hasKey === true && !confirmReplace)}
                onClick={() =>
                  run(async () => {
                    const r = await invoke<{ cancelled: boolean } & KeyStatus>('key.import', {
                      passphrase: confirmPassphrase,
                      replace: confirmReplace,
                    });
                    if (!r.cancelled) {
                      setStatus(r);
                      setConfirmPassphrase('');
                      setConfirmReplace(false);
                      setNotice('Signing key imported and unlocked.');
                    }
                  })
                }
              >
                <Upload size={15} /> Import encrypted key file…
              </button>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
