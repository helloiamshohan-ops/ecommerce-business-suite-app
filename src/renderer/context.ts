import { createContext, useContext, useSyncExternalStore } from 'react';
import type { Me, SystemStatus } from './types';
import {
  getFormatSettings, setFormatSettings, subscribeFormatSettings,
  type FormatSettings,
} from './i18n/translate';

export type { FormatSettings };
export { getFormatSettings, setFormatSettings, subscribeFormatSettings };

/**
 * Reactive Regional format settings (date/time format, decimal places —
 * DA-011). Components that render fmtMoney/fmtDate output re-render when
 * the settings change; LanguageProvider also subscribes app-wide.
 * App/Admin wiring (one line each, when those files are next touched):
 * after settings.get / settings.update, call setFormatSettings(cfg).
 * Until then utils.refreshFormatSettings() pulls settings.get lazily.
 */
export function useFormatSettings(): FormatSettings {
  return useSyncExternalStore(subscribeFormatSettings, getFormatSettings, getFormatSettings);
}

export interface AppCtx {
  me: Me;
  status: SystemStatus;
  can: (module: string, action?: string) => boolean;
  nav: (page: string) => void;
  refreshStatus: () => Promise<void>;
  globalSearch: string;
  newOrderSignal: number;
  /** Demo / read-only: mutating actions disabled, banner shown. */
  demo: boolean;
  readOnly: boolean;
  /** Business logo data URL (settings.get / status), null = gold Z fallback. */
  logoDataUrl: string | null;
  setLogoDataUrl: (url: string | null) => void;
  /** Command-palette quick-create: {kind:'product'|'customer', n} */
  quickCreate: { kind: string; n: number } | null;
  /** Regional format settings (optional until App provides them;
   *  useFormatSettings() works regardless). */
  formatSettings?: FormatSettings;
  setFormatSettings?: (cfg: Partial<FormatSettings> | Record<string, unknown>) => void;
}
export const Ctx = createContext<AppCtx>(null as any);
export const useApp = () => useContext(Ctx);
