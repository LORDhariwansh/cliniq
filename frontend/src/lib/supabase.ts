import { createClient, SupabaseClient } from '@supabase/supabase-js';

export const STORAGE_BUCKET = 'cliniq-documents';
const WORKSPACE_STORAGE_KEY = 'cliniq_active_workspace';

export interface ClinicWorkspaceConfig {
  clinicSlug: string;
  clinicName: string;
  clinicCode?: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  isCustomWorkspace: boolean;
}

export function isValidSupabaseHttpsUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim());
    return (
      parsed.protocol === 'https:' &&
      (/^[a-z0-9-]+\.supabase\.co$/i.test(parsed.hostname) || Boolean(parsed.hostname))
    );
  } catch {
    return false;
  }
}

/**
 * Security guard: strictly blocks service_role / secret keys from ever being stored or used in the browser.
 */
export function isPublishableKeySafe(key: string): boolean {
  const trimmed = key.trim();
  if (trimmed.length < 20) return false;
  if (trimmed.startsWith('sb_secret_')) return false;
  const parts = trimmed.split('.');
  if (parts.length === 3) {
    try {
      const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
      const decoded = JSON.parse(atob(padded));
      if (decoded?.role === 'service_role') return false;
    } catch {
      return true;
    }
  }
  return true;
}

function readBuildTimeSupabaseUrl(): string {
  const candidates = [
    import.meta.env.VITE_SUPABASE_URL,
    import.meta.env.VITE_PUBLIC_SUPABASE_URL,
  ];
  for (const raw of candidates) {
    const clean = (raw as string | undefined)?.trim().replace(/\/+$/, '') || '';
    if (clean && isValidSupabaseHttpsUrl(clean)) {
      return clean;
    }
  }
  return '';
}

function readBuildTimePublishableKey(): string {
  const candidates = [
    import.meta.env.VITE_SUPABASE_ANON_KEY,
    import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    import.meta.env.VITE_SUPABASE_PUBLISHABLE_DEFAULT_KEY,
  ];
  for (const raw of candidates) {
    const clean = (raw as string | undefined)?.trim() || '';
    if (clean && isPublishableKeySafe(clean)) {
      return clean;
    }
  }
  return '';
}

let runtimeDefaultUrl = readBuildTimeSupabaseUrl();
let runtimeDefaultAnonKey = readBuildTimePublishableKey();

function loadInitialWorkspace(): ClinicWorkspaceConfig {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(WORKSPACE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (
          typeof parsed?.supabaseUrl === 'string' &&
          typeof parsed?.supabaseAnonKey === 'string' &&
          isValidSupabaseHttpsUrl(parsed.supabaseUrl) &&
          isPublishableKeySafe(parsed.supabaseAnonKey)
        ) {
          return {
            clinicSlug: String(parsed.clinicSlug || 'custom-clinic'),
            clinicName: String(parsed.clinicName || 'Connected CLINIQ Clinic'),
            clinicCode: parsed.clinicCode ? String(parsed.clinicCode) : undefined,
            supabaseUrl: parsed.supabaseUrl.trim().replace(/\/+$/, ''),
            supabaseAnonKey: parsed.supabaseAnonKey.trim(),
            isCustomWorkspace: true,
          };
        }
      }
    } catch {
      // Ignore malformed stored workspace metadata
    }
  }
  return {
    clinicSlug: 'cliniq-pilot',
    clinicName: 'CLINIQ Dermatology & Hair Clinic',
    clinicCode: 'CLINIQ-PILOT',
    supabaseUrl: runtimeDefaultUrl,
    supabaseAnonKey: runtimeDefaultAnonKey,
    isCustomWorkspace: false,
  };
}

function buildSupabaseClient(url: string, key: string): SupabaseClient | null {
  if (!isValidSupabaseHttpsUrl(url) || !isPublishableKeySafe(key)) {
    return null;
  }
  return createClient(url, key, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
    realtime: {
      params: {
        eventsPerSecond: 10,
      },
    },
  });
}

let activeWorkspace = loadInitialWorkspace();

export let SUPABASE_URL = activeWorkspace.supabaseUrl;
export let SUPABASE_ANON_KEY = activeWorkspace.supabaseAnonKey;
export let isSupabaseConfigured = Boolean(
  isValidSupabaseHttpsUrl(SUPABASE_URL) && isPublishableKeySafe(SUPABASE_ANON_KEY)
);
export let supabase: SupabaseClient | null = isSupabaseConfigured
  ? buildSupabaseClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

let hydrationPromise: Promise<boolean> | null = null;

/**
 * Hydrates public Supabase URL & publishable key from Vercel runtime `/api/runtime-config`
 * if Vite build-time env vars were absent, misspelled (e.g. VITE_SUPABASE_PUBLISHABLE_KEY),
 * or injected after build via Vercel integrations. Never accepts secret/service_role keys.
 */
export async function hydrateRuntimeSupabaseConfig(): Promise<boolean> {
  if (isSupabaseConfigured && supabase) {
    return true;
  }
  if (typeof window === 'undefined') {
    return false;
  }
  if (hydrationPromise) {
    return hydrationPromise;
  }

  hydrationPromise = (async () => {
    try {
      const resp = await fetch('/api/runtime-config', { cache: 'no-store' });
      if (!resp.ok) return false;
      const ctype = resp.headers.get('content-type') || '';
      if (!ctype.includes('application/json')) return false;

      const data = await resp.json().catch(() => null);
      const candidateUrl = String(data?.supabaseUrl || '').trim().replace(/\/+$/, '');
      const candidateKey = String(data?.supabasePublishableKey || data?.supabaseAnonKey || '').trim();

      if (!data?.configured || !isValidSupabaseHttpsUrl(candidateUrl) || !isPublishableKeySafe(candidateKey)) {
        return false;
      }

      runtimeDefaultUrl = candidateUrl;
      runtimeDefaultAnonKey = candidateKey;

      if (!activeWorkspace.isCustomWorkspace) {
        activeWorkspace = {
          ...activeWorkspace,
          supabaseUrl: candidateUrl,
          supabaseAnonKey: candidateKey,
        };
        SUPABASE_URL = candidateUrl;
        SUPABASE_ANON_KEY = candidateKey;
        isSupabaseConfigured = true;
        supabase = buildSupabaseClient(SUPABASE_URL, SUPABASE_ANON_KEY);
        window.dispatchEvent(new Event('cliniq:supabase-configured'));
      }
      return Boolean(supabase);
    } catch {
      return false;
    } finally {
      hydrationPromise = null;
    }
  })();

  return hydrationPromise;
}

export function getSupabaseClient(): SupabaseClient | null {
  return supabase;
}

export function getSupabaseUrl(): string {
  return SUPABASE_URL;
}

export function getSupabaseAnonKey(): string {
  return SUPABASE_ANON_KEY;
}

export function isSupabaseReady(): boolean {
  return isSupabaseConfigured && Boolean(supabase);
}

export function getActiveWorkspace(): ClinicWorkspaceConfig {
  return activeWorkspace;
}

export function setActiveWorkspace(config: {
  clinicSlug: string;
  clinicName: string;
  clinicCode?: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
}): void {
  if (!isValidSupabaseHttpsUrl(config.supabaseUrl)) {
    throw new Error('Invalid Supabase Project URL. Must use https://<project-ref>.supabase.co');
  }
  if (!isPublishableKeySafe(config.supabaseAnonKey)) {
    throw new Error(
      'Security block: service_role or sb_secret_ keys are strictly prohibited in the browser. Use your Publishable / Anon key only.'
    );
  }
  window.localStorage.setItem(
    WORKSPACE_STORAGE_KEY,
    JSON.stringify({
      clinicSlug: config.clinicSlug.trim() || 'custom-clinic',
      clinicName: config.clinicName.trim() || 'CLINIQ Clinic',
      clinicCode: config.clinicCode?.trim() || undefined,
      supabaseUrl: config.supabaseUrl.trim().replace(/\/+$/, ''),
      supabaseAnonKey: config.supabaseAnonKey.trim(),
    })
  );
  window.location.reload();
}

export function resetToDefaultWorkspace(): void {
  window.localStorage.removeItem(WORKSPACE_STORAGE_KEY);
  window.location.reload();
}

export function getCentralRegistryClient(): SupabaseClient | null {
  const url = runtimeDefaultUrl || SUPABASE_URL;
  const key = runtimeDefaultAnonKey || SUPABASE_ANON_KEY;
  if (!isValidSupabaseHttpsUrl(url) || !isPublishableKeySafe(key)) {
    return null;
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function resolveClinicBySlug(slugOrCode: string): Promise<{
  clinic_code: string;
  clinic_name: string;
  clinic_slug: string;
  clinic_status: string;
  onboarding_status: string;
  supabase_project_ref: string;
  supabase_project_url: string;
  supabase_publishable_key: string;
} | null> {
  const clean = slugOrCode.trim();
  if (!clean) return null;

  await hydrateRuntimeSupabaseConfig();

  try {
    const apiRes = await fetch(`/api/clinic-lookup?code=${encodeURIComponent(clean)}`);
    if (apiRes.ok) {
      const json = await apiRes.json();
      if (json?.supabase_project_url) return json;
    }
  } catch {
    // Fallback to central Supabase RPC directly when running outside Vercel serverless locally
  }

  const central = getCentralRegistryClient();
  if (!central) return null;
  const { data } = await central.rpc('resolve_clinic_workspace', { p_slug: clean });
  return data || null;
}

export function requireSupabase(): SupabaseClient {
  if (!supabase) {
    throw new Error(
      'Supabase client is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (or VITE_SUPABASE_PUBLISHABLE_KEY), or connect at /onboarding.'
    );
  }
  return supabase;
}

export function getFunctionUrl(functionName: string): string {
  const base = SUPABASE_URL.replace(/\/+$/, '');
  return `${base}/functions/v1/${functionName}`;
}
