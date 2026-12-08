/**
 * Global fetch wrapper that:
 * 1. Redirects relative /api/* requests to localhost:3000 when running inside Tauri desktop shell
 * 2. Automatically attaches `Authorization: Bearer <token>` from localStorage on /api/* calls
 * 3. Emits `redmonitor-auth-expired` if an authenticated API call gets a 401 response
 */

let installed = false;
let nativeFetch: typeof window.fetch | null = null;

function isTauriRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    (window as any).__TAURI__ !== undefined ||
    (window as any).__TAURI_INTERNALS__ !== undefined ||
    window.location?.protocol === 'tauri:' ||
    window.location?.hostname === 'tauri.localhost'
  );
}

async function executeInterceptedFetch(
  baseFetch: typeof window.fetch,
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  let urlStr = '';
  if (typeof input === 'string') {
    urlStr = input;
  } else if (input instanceof URL) {
    urlStr = input.href;
  } else if (typeof Request !== 'undefined' && input instanceof Request) {
    urlStr = input.url;
  }

  const isRelativeApi = urlStr.startsWith('/api') || urlStr.startsWith('api/');
  const isLocalhostApi = urlStr.startsWith('http://localhost:3000/api');
  const isApiCall = isRelativeApi || isLocalhostApi;

  let finalInput: RequestInfo | URL = input;
  if (isTauriRuntime() && isRelativeApi) {
    const cleanPath = urlStr.startsWith('/') ? urlStr : `/${urlStr}`;
    const targetUrl = `http://localhost:3000${cleanPath}`;
    if (typeof input === 'string') {
      finalInput = targetUrl;
    } else if (input instanceof URL) {
      finalInput = new URL(targetUrl);
    } else if (typeof Request !== 'undefined' && input instanceof Request) {
      finalInput = new Request(targetUrl, input);
    }
  }

  let finalInit: RequestInit | undefined = init;
  let sentBearerToken = false;

  if (isApiCall && typeof localStorage !== 'undefined') {
    const token = localStorage.getItem('netmonitor_auth_token');
    if (token) {
      const headers = new Headers(
        init?.headers ?? (typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined)
      );
      if (!headers.has('Authorization')) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      sentBearerToken = true;
      finalInit = {
        ...(init || {}),
        headers
      };
    }
  }

  const response = await baseFetch(finalInput, finalInit);

  const isPublicAuthEndpoint =
    urlStr.includes('/api/auth/login') ||
    urlStr.includes('/api/auth/setup') ||
    urlStr.includes('/api/auth/recover-password');

  if (
    isApiCall &&
    sentBearerToken &&
    response.status === 401 &&
    !isPublicAuthEndpoint &&
    typeof window !== 'undefined' &&
    typeof window.dispatchEvent === 'function'
  ) {
    window.dispatchEvent(new CustomEvent('redmonitor-auth-expired'));
  }

  return response;
}

function tryRedefineFetch(target: object, wrappedFetch: typeof window.fetch): boolean {
  try {
    const desc = Object.getOwnPropertyDescriptor(target, 'fetch');
    if (desc && desc.configurable === false) {
      if (desc.writable || typeof desc.set === 'function') {
        (target as any).fetch = wrappedFetch;
        return true;
      }
      return false;
    }
    Object.defineProperty(target, 'fetch', {
      value: wrappedFetch,
      writable: true,
      enumerable: true,
      configurable: true
    });
    return true;
  } catch {
    return false;
  }
}

export function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const baseFetch =
    nativeFetch ||
    (typeof window !== 'undefined' && typeof window.fetch === 'function'
      ? window.fetch.bind(window)
      : globalThis.fetch.bind(globalThis));
  return executeInterceptedFetch(baseFetch, input, init);
}

export function installApiAuthFetchInterceptor(targetWin?: any): boolean {
  const win = targetWin ?? (typeof window !== 'undefined' ? window : undefined);
  if (!win || typeof win.fetch !== 'function') {
    return false;
  }
  if (!targetWin && installed) {
    return true;
  }
  if (!targetWin) {
    installed = true;
  }

  const originalFetch = win.fetch.bind(win);
  if (!targetWin && !nativeFetch) {
    nativeFetch = originalFetch;
  }

  const interceptedFetch = function interceptedFetch(
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> {
    return executeInterceptedFetch(originalFetch, input, init);
  };

  if (tryRedefineFetch(win, interceptedFetch)) {
    return true;
  }

  const ownDesc = Object.getOwnPropertyDescriptor(win, 'fetch');
  const proto = Object.getPrototypeOf(win);
  if (!ownDesc && proto && proto !== Object.prototype && tryRedefineFetch(proto, interceptedFetch)) {
    return true;
  }

  return false;
}

export async function logAuditTrailEvent(payload: {
  category: 'auth' | 'credentials' | 'security' | 'export' | 'backup' | 'config' | 'system';
  action: string;
  target?: string;
  details?: string;
  severity?: 'info' | 'warning' | 'critical';
}): Promise<void> {
  try {
    const token = localStorage.getItem('netmonitor_auth_token');
    if (!token) return;
    await apiFetch('/api/audit-trail', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify(payload)
    });
  } catch {
    // Non-blocking audit logging
  }
}
