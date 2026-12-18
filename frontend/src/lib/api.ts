import { isSupabaseReady, hydrateRuntimeSupabaseConfig } from './supabase';
import { routeSupabaseRequest, routeOpenAuthenticatedFile } from './supabaseRouter';
import {
  classifyOfflineQueueableMutation,
  generateClientIdempotencyKey,
  isOfflineReadableEndpoint,
} from './phase7Helpers';
import { enqueueOfflineOperation, readOfflineCache, writeOfflineCache } from './offlineStore';

const API_BASE = '/api/v1';

export class ApiError extends Error {
  status: number;
  data: any;

  constructor(status: number, message: string, data?: any) {
    super(message);
    this.status = status;
    this.data = data;
    this.name = 'ApiError';
  }
}

export function getStoredToken(): string | null {
  return localStorage.getItem('ponytail_token');
}

export function setStoredToken(token: string): void {
  localStorage.setItem('ponytail_token', token);
}

export function clearStoredToken(): void {
  localStorage.removeItem('ponytail_token');
  localStorage.removeItem('ponytail_user');
}

export async function apiRequest<T = any>(
  endpoint: string,
  options: RequestInit = {}
): Promise<T> {
  const method = String(options.method || 'GET').toUpperCase();
  const canReadOffline = !endpoint.startsWith('http') && isOfflineReadableEndpoint(endpoint, method);
  const offlineOpType = !endpoint.startsWith('http') ? classifyOfflineQueueableMutation(endpoint, method) : null;

  if (!endpoint.startsWith('http')) {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      if (canReadOffline) {
        const cached = await readOfflineCache<T>(endpoint);
        if (cached) return cached.data;
      }
      if (offlineOpType) {
        let parsedBody: Record<string, any> = {};
        if (typeof options.body === 'string') {
          try {
            parsedBody = JSON.parse(options.body);
          } catch {
            parsedBody = {};
          }
        }
        const idemKey = parsedBody.client_idempotency_key || generateClientIdempotencyKey(offlineOpType);
        await enqueueOfflineOperation({
          op_type: offlineOpType,
          label: `${offlineOpType} (${endpoint})`,
          payload: parsedBody,
          client_idempotency_key: idemKey,
          client_base_updated_at: parsedBody.client_base_updated_at || new Date().toISOString(),
        });
        return {
          offline_queued: true,
          client_idempotency_key: idemKey,
          id: idemKey,
          ...parsedBody,
        } as T;
      }
    }

    if (!isSupabaseReady()) {
      await hydrateRuntimeSupabaseConfig();
    }
    if (isSupabaseReady()) {
      try {
        const res = (await routeSupabaseRequest(endpoint, options)) as T;
        if (canReadOffline) {
          void writeOfflineCache(endpoint, res);
        }
        return res;
      } catch (err: any) {
        const msg = err?.message || 'Supabase request failed';
        const isNetworkDrop =
          (typeof navigator !== 'undefined' && !navigator.onLine) ||
          /failed to fetch|networkerror|load failed/i.test(msg);
        if (isNetworkDrop && canReadOffline) {
          const cached = await readOfflineCache<T>(endpoint);
          if (cached) return cached.data;
        }
        if (isNetworkDrop && offlineOpType) {
          let parsedBody: Record<string, any> = {};
          if (typeof options.body === 'string') {
            try {
              parsedBody = JSON.parse(options.body);
            } catch {
              parsedBody = {};
            }
          }
          const idemKey = parsedBody.client_idempotency_key || generateClientIdempotencyKey(offlineOpType);
          await enqueueOfflineOperation({
            op_type: offlineOpType,
            label: `${offlineOpType} (${endpoint})`,
            payload: parsedBody,
            client_idempotency_key: idemKey,
            client_base_updated_at: parsedBody.client_base_updated_at || new Date().toISOString(),
          });
          return {
            offline_queued: true,
            client_idempotency_key: idemKey,
            id: idemKey,
            ...parsedBody,
          } as T;
        }
        if (msg.toLowerCase().includes('jwt') || msg.toLowerCase().includes('session expired')) {
          window.dispatchEvent(new Event('auth:unauthorized'));
        }
        throw new ApiError(400, msg, err);
      }
    }
  }

  const token = getStoredToken();
  const headers = new Headers(options.headers || {});

  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const url = endpoint.startsWith('http') ? endpoint : `${API_BASE}${endpoint.startsWith('/') ? '' : '/'}${endpoint}`;

  try {
    const response = await fetch(url, {
      ...options,
      headers,
    });

    if (response.status === 401) {
      if (!endpoint.includes('/auth/login') && !endpoint.includes('/auth/quick-pin-login')) {
        clearStoredToken();
        window.dispatchEvent(new Event('auth:unauthorized'));
      }
    }

    const contentType = response.headers.get('content-type');
    let data: any = null;
    if (contentType && contentType.includes('application/json')) {
      data = await response.json();
    } else {
      data = await response.text();
    }

    if (!response.ok) {
      const errorMsg = data?.detail || data?.message || `HTTP ${response.status}: Request failed`;
      throw new ApiError(response.status, errorMsg, data);
    }

    return data as T;
  } catch (err: any) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(0, err.message || 'Network disconnected. Internet connection is required — changes were not saved.');
  }
}

export function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export async function openAuthenticatedFile(endpoint: string, fallbackFilename = 'document.pdf'): Promise<void> {
  if (!endpoint.startsWith('http')) {
    if (!isSupabaseReady()) {
      await hydrateRuntimeSupabaseConfig();
    }
    if (isSupabaseReady()) {
      await routeOpenAuthenticatedFile(endpoint, fallbackFilename);
      return;
    }
  }

  const token = getStoredToken();
  const url = endpoint.startsWith('http') ? endpoint : `${API_BASE}${endpoint.startsWith('/') ? '' : '/'}${endpoint}`;
  const resp = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!resp.ok) {
    throw new Error(`Unable to load document (HTTP ${resp.status})`);
  }
  const blob = await resp.blob();
  const objectUrl = URL.createObjectURL(blob);
  const opened = window.open(objectUrl, '_blank');
  if (!opened) {
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = fallbackFilename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
}
