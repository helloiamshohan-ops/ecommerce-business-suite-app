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
}
export const Ctx = createContext<AppCtx>(null as any);
export const useApp = () => useContext(Ctx);
