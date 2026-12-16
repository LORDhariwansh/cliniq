import { isSupabaseReady, hydrateRuntimeSupabaseConfig } from './supabase';
import { routeSupabaseRequest, routeOpenAuthenticatedFile } from './supabaseRouter';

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
  if (!endpoint.startsWith('http')) {
    if (!isSupabaseReady()) {
      await hydrateRuntimeSupabaseConfig();
    }
    if (isSupabaseReady()) {
      try {
        return (await routeSupabaseRequest(endpoint, options)) as T;
      } catch (err: any) {
        const msg = err?.message || 'Supabase request failed';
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
