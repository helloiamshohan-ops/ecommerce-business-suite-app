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
  }
}

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string | null) =>
  t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY);

/** Call a service method per docs/CONTRACT.md. Throws ApiError on {ok:false}. */
export async function call<T = any>(method: string, params: Record<string, any> = {}): Promise<T> {
  if (!window.api?.invoke) throw new ApiError('Desktop bridge unavailable. Please run Zorvian as the installed Windows app.');
  const token = getToken();
  const payload = token && params._token === undefined ? { ...params, _token: token } : params;
  let res: any;
  try {
    res = await window.api.invoke(method, payload);
  } catch (e: any) {
    throw new ApiError(e?.message || `Failed to call ${method}`);
  }
  if (res && typeof res === 'object' && 'ok' in res) {
    if (res.ok) return res.data as T;
    throw new ApiError(res.error || `Request failed: ${method}`, res);
  }
  return res as T;
}
