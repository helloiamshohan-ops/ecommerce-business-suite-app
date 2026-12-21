const TOKEN_KEY = 'zorvian.token';

export class ApiError extends Error {
  code?: string;
  matches?: any;
  raw?: any;
  constructor(message: string, raw?: any) {
    super(message);
    this.raw = raw;
    this.code = raw?.code ?? raw?.errorCode;
    this.matches = raw?.matches ?? raw?.data?.matches;
    if (!this.code && /DUPLICATE_WARNING/.test(message)) this.code = 'DUPLICATE_WARNING';
    if (!this.code && /DEMO_READ_ONLY/.test(message)) this.code = 'DEMO_READ_ONLY';
  }
}

/** Friendly copy for the demo read-only rejection (Track A core). */
export const DEMO_READ_ONLY_MSG =
  'Demo — view only: this is sample data, so changes are disabled. Explore freely; printing, exporting and search still work.';
export const isDemoError = (e: any) =>
  e?.code === 'DEMO_READ_ONLY' || /DEMO_READ_ONLY/.test(String(e?.message ?? ''));

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string | null) =>
  t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY);

/** Call a service method per docs/CONTRACT.md. Throws ApiError on {ok:false}. */
export async function call<T = any>(method: string, params: Record<string, any> = {}): Promise<T> {
  if (!window.api?.invoke) {
    const err = new ApiError('Desktop bridge unavailable. Please run Zorvian as the installed Windows app.');
    err.code = 'BRIDGE_UNAVAILABLE';
    throw err;
  }
  const token = getToken();
  const payload = token && params._token === undefined ? { ...params, _token: token } : params;
  let res: any;
  try {
    res = await window.api.invoke(method, payload);
  } catch (e: any) {
    const err = new ApiError(e?.message || `Failed to call ${method}`);
    if (err.code === 'DEMO_READ_ONLY') err.message = DEMO_READ_ONLY_MSG;
    throw err;
  }
  if (res && typeof res === 'object' && 'ok' in res) {
    if (res.ok) return res.data as T;
    const rawErr = res.error || `Request failed: ${method}`;
    const err = new ApiError(rawErr, res);
    if (err.code === 'DEMO_READ_ONLY' || /DEMO_READ_ONLY/.test(rawErr)) {
      err.code = 'DEMO_READ_ONLY'; err.message = DEMO_READ_ONLY_MSG;
    }
    throw err;
  }
  return res as T;
}
