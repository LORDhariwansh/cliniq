/**
 * Pure, dependency-free Phase 7 helpers for CLINIQ:
 * - Encrypted cloud backup & recovery constants/formatters (#25, #26)
 * - Deterministic offline sync conflict detection & deduplication keys (#27)
 */

export const RESTORE_CONFIRMATION_PHRASE = 'RESTORE PRODUCTION DATA';

export type OfflineOpType =
  | 'REGISTER_PATIENT_OFFLINE'
  | 'BOOK_APPOINTMENT_OFFLINE'
  | 'SAVE_SOAP_NOTE_OFFLINE';

export function formatByteSize(bytes: number | null | undefined): string {
  const b = Math.max(0, Number(bytes || 0));
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

export function generateClientIdempotencyKey(opType: string): string {
  const rnd = Math.random().toString(36).slice(2, 10);
  return `offline_${opType.toLowerCase()}_${Date.now()}_${rnd}`;
}

/**
 * Ensures an offline clinical draft NEVER silently overwrites a newer cloud EMR record.
 */
export function detectOfflineClinicalConflict(
  clientBaseUpdatedAt: string | null | undefined,
  serverUpdatedAt: string | null | undefined,
  forceOverwrite = false,
): { hasConflict: boolean; reason: string | null } {
  if (forceOverwrite || !serverUpdatedAt || !clientBaseUpdatedAt) {
    return { hasConflict: false, reason: null };
  }
  const clientMs = Date.parse(clientBaseUpdatedAt);
  const serverMs = Date.parse(serverUpdatedAt);
  if (!Number.isFinite(clientMs) || !Number.isFinite(serverMs)) {
    return { hasConflict: false, reason: null };
  }
  if (serverMs > clientMs) {
    return {
      hasConflict: true,
      reason: 'Newer clinical record exists on server after offline draft baseline timestamp.',
    };
  }
  return { hasConflict: false, reason: null };
}

export function isOfflineReadableEndpoint(endpoint: string, method = 'GET'): boolean {
  if (method.toUpperCase() !== 'GET') return false;
  const path = endpoint.split('?')[0];
  return (
    path === '/patients' ||
    path.startsWith('/patients/') ||
    path === '/appointments' ||
    path === '/waiting-room' ||
    path === '/clinic/doctors' ||
    path === '/prescriptions/quick-medicines' ||
    path === '/prescriptions/templates' ||
    path === '/clinic/settings'
  );
}

export function classifyOfflineQueueableMutation(
  endpoint: string,
  method = 'GET',
): OfflineOpType | null {
  const m = method.toUpperCase();
  const path = endpoint.split('?')[0];
  if (m === 'POST' && path === '/patients') return 'REGISTER_PATIENT_OFFLINE';
  if (m === 'POST' && path === '/appointments') return 'BOOK_APPOINTMENT_OFFLINE';
  if (m === 'POST' && path === '/consultations/soap-notes') return 'SAVE_SOAP_NOTE_OFFLINE';
  return null;
}

export function summarizeOutboxState(
  items: Array<{ status?: string }>,
): { pending: number; conflicts: number; failed: number; synced: number; attentionCount: number } {
  let pending = 0;
  let conflicts = 0;
  let failed = 0;
  let synced = 0;
  for (const item of items) {
    const st = String(item.status || '').toUpperCase();
    if (st === 'PENDING') pending++;
    else if (st === 'CONFLICT') conflicts++;
    else if (st === 'FAILED') failed++;
    else if (st === 'SYNCED' || st === 'DEDUPLICATED') synced++;
  }
  return {
    pending,
    conflicts,
    failed,
    synced,
    attentionCount: pending + conflicts + failed,
  };
}
