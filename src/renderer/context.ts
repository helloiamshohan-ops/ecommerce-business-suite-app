import { createContext, useContext } from 'react';
import type { Me, SystemStatus } from './types';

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
}
export const Ctx = createContext<AppCtx>(null as any);
export const useApp = () => useContext(Ctx);
