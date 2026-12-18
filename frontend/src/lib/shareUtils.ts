/**
 * Cross-browser link copying, native Web Share API, and WhatsApp share URL helpers.
 * Safe for both mobile WebViews/browsers (where async clipboard writes often reject)
 * and desktop browsers.
 */

export const DEFAULT_PUBLIC_APP_URL = 'https://frontend-nine-tau-8i0ofqu5cl.vercel.app';

const VERCEL_DEPLOYMENT_HASH_HOST_RE = /^frontend-[a-z0-9]{6,}-lordhariwansh\.vercel\.app$/i;

export function isProtectedDeploymentPreviewOrigin(origin?: string | null): boolean {
  const raw = String(origin ?? '').trim();
  if (!raw) return false;
  try {
    return VERCEL_DEPLOYMENT_HASH_HOST_RE.test(new URL(raw).hostname);
  } catch {
    return false;
  }
}

function readConfiguredPublicAppUrl(): string {
  try {
    return String(import.meta.env.VITE_PUBLIC_APP_URL || '').trim();
  } catch {
    return '';
  }
}

export function resolvePublicAppOrigin(currentOrigin?: string | null): string {
  const configured = readConfiguredPublicAppUrl().replace(/\/+$/, '');
  if (configured) return configured;

  const fallbackOrigin =
    typeof currentOrigin === 'string'
      ? currentOrigin.trim()
      : typeof window !== 'undefined'
        ? window.location.origin
        : '';
  const clean = fallbackOrigin.replace(/\/+$/, '');
  if (!clean) return '';

  return isProtectedDeploymentPreviewOrigin(clean) ? DEFAULT_PUBLIC_APP_URL : clean;
}

export async function copyTextReliably(text: string): Promise<boolean> {
  const value = String(text ?? '').trim();
  if (!value || typeof window === 'undefined') return false;

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      // Fall back to execCommand when transient user activation expired after an await
    }
  }

  if (typeof document === 'undefined' || !document.body) return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = value;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, value.length);
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return Boolean(copied);
  } catch {
    return false;
  }
}

export function normalizeWhatsAppDigits(rawPhone: string | null | undefined): string {
  const cleaned = String(rawPhone ?? '')
    .trim()
    .replace(/[\s\-()]/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('+')) {
    const digits = cleaned.slice(1).replace(/\D/g, '');
    return digits.length >= 8 && digits.length <= 15 ? digits : '';
  }
  const digits = cleaned.replace(/\D/g, '');
  if (digits.startsWith('00') && digits.length > 10) {
    return digits.slice(2);
  }
  if (/^[6-9]\d{9}$/.test(digits)) {
    return `91${digits}`;
  }
  if (/^0[6-9]\d{9}$/.test(digits)) {
    return `91${digits.slice(1)}`;
  }
  return digits.length >= 8 && digits.length <= 15 ? digits : '';
}

export function buildWhatsAppShareUrl(phone: string | null | undefined, message: string): string {
  const digits = normalizeWhatsAppDigits(phone);
  const encodedText = encodeURIComponent(String(message ?? '').trim());
  return digits ? `https://wa.me/${digits}?text=${encodedText}` : `https://wa.me/?text=${encodedText}`;
}

export function canUseNativeShare(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
}

export async function shareViaNativeSheet(params: {
  title?: string;
  text?: string;
  url: string;
}): Promise<'shared' | 'cancelled' | 'unsupported'> {
  if (!canUseNativeShare()) return 'unsupported';
  try {
    await navigator.share({
      title: params.title,
      text: params.text,
      url: params.url,
    });
    return 'shared';
  } catch (err: any) {
    if (err?.name === 'AbortError') return 'cancelled';
    return 'unsupported';
  }
}

export function buildTelemedicineShareMessage(params: {
  patientName?: string | null;
  doctorName?: string | null;
  roomCode?: string | null;
  appointmentDate?: string | null;
  startTime?: string | null;
  joinUrl: string;
}): string {
  const patient = params.patientName?.trim() || 'Patient';
  const doctor = params.doctorName?.trim() || 'your doctor';
  const room = params.roomCode?.trim() || 'Video Room';
  const slot = [params.appointmentDate, params.startTime ? String(params.startTime).slice(0, 5) : '']
    .filter(Boolean)
    .join(' at ');
  return `Hello ${patient}, your video consultation (${room}) with ${doctor}${slot ? ` is scheduled for ${slot}` : ''}. Review consent & join securely here: ${params.joinUrl}`;
}
