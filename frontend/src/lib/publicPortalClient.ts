import {
  getFunctionUrl,
  hydrateRuntimeSupabaseConfig,
  isSupabaseReady,
  SUPABASE_ANON_KEY,
} from './supabase';
export {
  formatSlotTimeLabel,
  isValidIndianMobile,
  normalizeIndianPhoneDigits,
} from './publicPortalHelpers';

const PATIENT_SESSION_STORAGE_KEY = 'cliniq_patient_portal_token';
const PATIENT_CLINIC_SLUG_KEY = 'cliniq_patient_portal_clinic_slug';

export function getPatientSessionToken(): string | null {
  try {
    return window.localStorage.getItem(PATIENT_SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setPatientSessionToken(token: string, clinicSlug?: string): void {
  try {
    window.localStorage.setItem(PATIENT_SESSION_STORAGE_KEY, token);
    if (clinicSlug) window.localStorage.setItem(PATIENT_CLINIC_SLUG_KEY, clinicSlug);
  } catch {
    // ignore storage quota errors
  }
}

export function clearPatientSessionToken(): void {
  try {
    window.localStorage.removeItem(PATIENT_SESSION_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export async function callPublicPortal<T = any>(
  action: string,
  payload: Record<string, any> = {},
): Promise<T> {
  if (!isSupabaseReady()) {
    await hydrateRuntimeSupabaseConfig();
  }
  const url = getFunctionUrl('public-portal');
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(SUPABASE_ANON_KEY ? { apikey: SUPABASE_ANON_KEY } : {}),
    },
    body: JSON.stringify({ action, ...payload }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const err = new Error(data?.error || `Portal request failed (${resp.status})`) as Error & {
      data?: any;
      status?: number;
    };
    err.data = data;
    err.status = resp.status;
    throw err;
  }
  return data as T;
}
