import { useEffect, useState } from 'react';
import { Network } from 'lucide-react';
import { call } from '../api';
import { useI18n } from '../i18n';
import type { Row } from '../types';
import { v } from '../utils';

/**
 * Defensive LAN status shape: the core track may add latencyMs / host /
 * lastError to lan.status. Everything is optional — unknown or missing
 * fields simply don't render, and a failed call renders nothing.
 */
export interface LanStatus {
  mode?: string;
  hostUrl?: string | null;
  host?: string | Row | null;
  hosting?: boolean;
  clients?: number;
  latencyMs?: number | null;
  lastError?: string | null;
  [k: string]: unknown;
}

export const lanHostLabel = (lan: LanStatus | null): string | null => {
  if (!lan) return null;
  const host = lan.host;
  const label = typeof host === 'string' ? host
    : host && typeof host === 'object'
      ? String(v(host as Row, 'name', 'hostName', 'url', 'hostUrl') ?? '')
      : '';
  return label || (lan.hostUrl ? String(lan.hostUrl) : null);
};

export function useLanStatus(enabled = true, pollMs = 30000): LanStatus | null {
  const [lan, setLan] = useState<LanStatus | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const load = () => call<LanStatus>('lan.status', {})
      .then((s) => { if (live && s && typeof s === 'object') setLan(s); })
      .catch(() => { /* indicator is best-effort */ });
    load();
    const id = pollMs > 0 ? setInterval(load, pollMs) : undefined;
    return () => { live = false; if (id) clearInterval(id); };
  }, [enabled, pollMs]);
  return lan;
}

/** Compact topbar/sidebar LAN indicator; hidden in standalone mode
 *  unless `alwaysShow`, and never renders raw errors in the chip. */
export function LanIndicator({ lan, alwaysShow = false }: {
  lan: LanStatus | null; alwaysShow?: boolean;
}) {
  const { t } = useI18n();
  if (!lan) return null;
  const mode = String(lan.mode ?? 'standalone');
  const hosting = lan.hosting === true || mode === 'host';
  const connected = mode === 'client';
  if (!hosting && !connected && !alwaysShow) return null;
  const latency = typeof lan.latencyMs === 'number' && Number.isFinite(lan.latencyMs)
    ? Math.round(lan.latencyMs) : null;
  const label = hosting ? t('settings.lanHosting')
    : connected ? t('settings.lanOnline') : t('settings.lanStandalone');
  const title = [label, lanHostLabel(lan),
    latency !== null ? t('settings.lanLatencyMs', { ms: latency }) : null,
    lan.lastError ? `${t('settings.lanLastError')}: ${lan.lastError}` : null,
  ].filter(Boolean).join(' · ');
  return (
    <span className={`badge lan-indicator ${lan.lastError ? 'warn' : hosting || connected ? 'ok' : 'info'}`}
      title={title} role="status" aria-label={title}>
      <Network size={13} />
      <span className="lan-indicator-label">{label}</span>
      {latency !== null && <span className="num">{t('settings.lanLatencyMs', { ms: latency })}</span>}
    </span>
  );
}
