export type AppointmentDisplayStatus =
  | 'SCHEDULED'
  | 'CONFIRMED'
  | 'CHECKED_IN'
  | 'WAITING'
  | 'IN_CONSULTATION'
  | 'COMPLETED'
  | 'SKIPPED'
  | 'CANCELLED'
  | 'NO_SHOW';

export type WhatsAppDisplayStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'SENT'
  | 'DELIVERED'
  | 'READ'
  | 'FAILED'
  | 'RECEIVED'
  | 'OPEN'
  | 'HUMAN_REQUIRED'
  | 'RESOLVED'
  | 'OPTED_IN'
  | 'OPTED_OUT'
  | 'CONNECTED'
  | 'TEMP_USER_TOKEN'
  | 'ERROR';

export type PaymentDisplayStatus = 'PENDING' | 'PAID' | 'PARTIAL' | 'REFUNDED';

export type StatusTone =
  | 'blue'
  | 'indigo'
  | 'amber'
  | 'orange'
  | 'green'
  | 'red'
  | 'rose'
  | 'slate'
  | 'teal';

export interface StatusMeta {
  code: string;
  label: string;
  tone: StatusTone;
}

export const TONE_CLASSES: Record<StatusTone, string> = {
  blue: 'bg-blue-50 text-blue-700 border-blue-200',
  indigo: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  orange: 'bg-amber-50 text-amber-800 border-amber-300',
  green: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  teal: 'bg-teal-50 text-teal-700 border-teal-200',
  red: 'bg-red-50 text-red-700 border-red-200',
  rose: 'bg-rose-50 text-rose-700 border-rose-200',
  slate: 'bg-slate-100 text-slate-700 border-slate-200',
};

const APPOINTMENT_MAP: Record<string, StatusMeta> = {
  SCHEDULED: { code: 'SCHEDULED', label: 'Scheduled', tone: 'blue' },
  BOOKED: { code: 'SCHEDULED', label: 'Scheduled', tone: 'blue' },
  RESCHEDULED: { code: 'SCHEDULED', label: 'Scheduled', tone: 'blue' },
  CONFIRMED: { code: 'CONFIRMED', label: 'Confirmed', tone: 'indigo' },
  CHECKED_IN: { code: 'CHECKED_IN', label: 'Checked In', tone: 'amber' },
  ARRIVED: { code: 'CHECKED_IN', label: 'Checked In', tone: 'amber' },
  WAITING: { code: 'WAITING', label: 'Waiting', tone: 'orange' },
  IN_CONSULTATION: { code: 'IN_CONSULTATION', label: 'In Consultation', tone: 'blue' },
  WITH_DOCTOR: { code: 'IN_CONSULTATION', label: 'In Consultation', tone: 'blue' },
  COMPLETED: { code: 'COMPLETED', label: 'Completed', tone: 'green' },
  DONE: { code: 'COMPLETED', label: 'Completed', tone: 'green' },
  SKIPPED: { code: 'SKIPPED', label: 'Skipped', tone: 'amber' },
  CANCELLED: { code: 'CANCELLED', label: 'Cancelled', tone: 'slate' },
  NO_SHOW: { code: 'NO_SHOW', label: 'No Show', tone: 'red' },
};

const WHATSAPP_MAP: Record<string, StatusMeta> = {
  PENDING: { code: 'PENDING', label: 'Pending', tone: 'amber' },
  PROCESSING: { code: 'PROCESSING', label: 'Processing', tone: 'blue' },
  QUEUED: { code: 'PENDING', label: 'Pending', tone: 'amber' },
  SENT: { code: 'SENT', label: 'Sent', tone: 'blue' },
  DELIVERED: { code: 'DELIVERED', label: 'Delivered', tone: 'green' },
  READ: { code: 'READ', label: 'Read', tone: 'teal' },
  FAILED: { code: 'FAILED', label: 'Failed', tone: 'red' },
  RECEIVED: { code: 'RECEIVED', label: 'Received', tone: 'slate' },
  OPEN: { code: 'OPEN', label: 'Active', tone: 'blue' },
  HUMAN_REQUIRED: { code: 'HUMAN_REQUIRED', label: 'Waiting for Human', tone: 'amber' },
  HUMAN_HANDOFF: { code: 'HUMAN_REQUIRED', label: 'Waiting for Human', tone: 'amber' },
  RESOLVED: { code: 'RESOLVED', label: 'Closed', tone: 'slate' },
  CLOSED: { code: 'RESOLVED', label: 'Closed', tone: 'slate' },
  OPTED_IN: { code: 'OPTED_IN', label: 'Opted In', tone: 'green' },
  OPTED_OUT: { code: 'OPTED_OUT', label: 'Opted Out', tone: 'red' },
  CONNECTED: { code: 'CONNECTED', label: 'Connected', tone: 'green' },
  TEMP_USER_TOKEN: { code: 'TEMP_USER_TOKEN', label: 'Temporary User Token', tone: 'amber' },
  ERROR: { code: 'ERROR', label: 'Connection Error', tone: 'red' },
  NOT_CONFIGURED: { code: 'NOT_CONFIGURED', label: 'Not Configured', tone: 'slate' },
};

const PAYMENT_MAP: Record<string, StatusMeta> = {
  PENDING: { code: 'PENDING', label: 'Pending', tone: 'amber' },
  UNPAID: { code: 'PENDING', label: 'Pending', tone: 'amber' },
  PAID: { code: 'PAID', label: 'Paid', tone: 'green' },
  PARTIAL: { code: 'PARTIAL', label: 'Partially Paid', tone: 'blue' },
  PARTIALLY_PAID: { code: 'PARTIAL', label: 'Partially Paid', tone: 'blue' },
  REFUNDED: { code: 'REFUNDED', label: 'Refunded', tone: 'slate' },
  CANCELLED: { code: 'CANCELLED', label: 'Cancelled', tone: 'red' },
};

const GENERAL_MAP: Record<string, StatusMeta> = {
  ACTIVE: { code: 'ACTIVE', label: 'Active', tone: 'green' },
  ONLINE: { code: 'ONLINE', label: 'Online', tone: 'green' },
  HEALTHY: { code: 'HEALTHY', label: 'Healthy', tone: 'green' },
  INACTIVE: { code: 'INACTIVE', label: 'Inactive', tone: 'slate' },
  SUSPENDED: { code: 'SUSPENDED', label: 'Suspended', tone: 'red' },
  NEEDS_ATTENTION: { code: 'NEEDS_ATTENTION', label: 'Needs Attention', tone: 'amber' },
  OPEN: { code: 'OPEN', label: 'Open', tone: 'amber' },
  IN_PROGRESS: { code: 'IN_PROGRESS', label: 'In Progress', tone: 'blue' },
  WAITING_ON_CLINIC: { code: 'WAITING_ON_CLINIC', label: 'Waiting on Clinic', tone: 'amber' },
  CRITICAL: { code: 'CRITICAL', label: 'Critical', tone: 'red' },
  EXPIRED: { code: 'EXPIRED', label: 'Expired', tone: 'red' },
  DEAD_LETTER: { code: 'DEAD_LETTER', label: 'Dead Letter', tone: 'red' },
  SUGGESTED_DRAFT: { code: 'SUGGESTED_DRAFT', label: 'Suggested Draft', tone: 'amber' },
  APPROVED: { code: 'APPROVED', label: 'Approved', tone: 'green' },
  HIGH: { code: 'HIGH', label: 'High', tone: 'orange' },
  MEDIUM: { code: 'MEDIUM', label: 'Medium', tone: 'blue' },
  LOW: { code: 'LOW', label: 'Low', tone: 'slate' },
};

export function normalizeAppointmentStatus(raw?: string | null): AppointmentDisplayStatus {
  const key = String(raw || 'SCHEDULED').trim().toUpperCase();
  return (APPOINTMENT_MAP[key]?.code as AppointmentDisplayStatus) || 'SCHEDULED';
}

export function getStatusMeta(
  status?: string | null,
  domain: 'appointment' | 'whatsapp' | 'payment' | 'general' = 'general',
): StatusMeta {
  const key = String(status || '').trim().toUpperCase();
  if (domain === 'appointment') {
    return APPOINTMENT_MAP[key] || { code: key || 'SCHEDULED', label: key || 'Scheduled', tone: 'slate' };
  }
  if (domain === 'whatsapp') {
    return WHATSAPP_MAP[key] || { code: key || 'PENDING', label: key || 'Pending', tone: 'slate' };
  }
  if (domain === 'payment') {
    return PAYMENT_MAP[key] || { code: key || 'PENDING', label: key || 'Pending', tone: 'slate' };
  }
  return (
    GENERAL_MAP[key] ||
    APPOINTMENT_MAP[key] ||
    WHATSAPP_MAP[key] ||
    PAYMENT_MAP[key] || {
      code: key || 'UNKNOWN',
      label: key ? key.replace(/_/g, ' ') : 'Unknown',
      tone: 'slate',
    }
  );
}
