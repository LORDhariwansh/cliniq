/**
 * Pure, dependency-free Phase 5 calculations and CSV builders for CLINIQ:
 * - Doctor performance KPI metrics (#14)
 * - Loyalty & membership points math + expiry checks (#17)
 * - Multi-branch report totals & CSV export (#16)
 * - Audit log CSV builder (#24)
 */

export interface DoctorPerfRawRow {
  doctor_id: string;
  full_name: string;
  specialization?: string | null;
  department?: string | null;
  total_appointments: number;
  completed_appointments: number;
  no_show_appointments: number;
  consultations_count: number;
  billed_revenue: number;
  collected_revenue: number;
  prev_billed_revenue: number;
  unique_patients: number;
  repeat_patients: number;
  avg_consult_minutes: number;
  followups_advised: number;
  followups_completed: number;
  avg_rating: number | null;
  feedback_count: number;
}

export interface DoctorComputedKpis {
  completionRatePct: number;
  noShowRatePct: number;
  retentionRatePct: number;
  followupCompliancePct: number;
  revenueDeltaPct: number | null;
  avgRevenuePerConsult: number;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function escapeCsvCell(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildPhase5Csv(headers: string[], rows: Array<Array<unknown>>): string {
  return [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => r.map(escapeCsvCell).join(',')),
  ].join('\n');
}

export function computeDoctorKpis(doc: DoctorPerfRawRow): DoctorComputedKpis {
  const totalAppts = Math.max(0, Number(doc.total_appointments || 0));
  const completedAppts = Math.max(0, Number(doc.completed_appointments || 0));
  const noShows = Math.max(0, Number(doc.no_show_appointments || 0));
  const consults = Math.max(0, Number(doc.consultations_count || 0));
  const billed = Math.max(0, Number(doc.billed_revenue || 0));
  const prevBilled = Math.max(0, Number(doc.prev_billed_revenue || 0));
  const uniquePts = Math.max(0, Number(doc.unique_patients || 0));
  const repeatPts = Math.max(0, Number(doc.repeat_patients || 0));
  const advised = Math.max(0, Number(doc.followups_advised || 0));
  const fupCompleted = Math.max(0, Number(doc.followups_completed || 0));

  const completionRatePct = totalAppts > 0 ? round1((completedAppts / totalAppts) * 100) : 0;
  const noShowRatePct = totalAppts > 0 ? round1((noShows / totalAppts) * 100) : 0;
  const denomPatients = Math.max(uniquePts, repeatPts);
  const retentionRatePct =
    denomPatients > 0 ? Math.min(100, round1((repeatPts / denomPatients) * 100)) : 0;
  const followupCompliancePct =
    advised > 0 ? Math.min(100, round1((fupCompleted / advised) * 100)) : fupCompleted > 0 ? 100 : 0;
  const revenueDeltaPct =
    prevBilled > 0 ? round1(((billed - prevBilled) / prevBilled) * 100) : billed > 0 ? null : 0;
  const avgRevenuePerConsult =
    consults > 0 ? Math.round(billed / consults) : completedAppts > 0 ? Math.round(billed / completedAppts) : 0;

  return {
    completionRatePct,
    noShowRatePct,
    retentionRatePct,
    followupCompliancePct,
    revenueDeltaPct,
    avgRevenuePerConsult,
  };
}

export function aggregateDoctorPerformanceTotals(doctors: DoctorPerfRawRow[]) {
  const totals = doctors.reduce(
    (acc, d) => {
      acc.totalAppointments += Number(d.total_appointments || 0);
      acc.completedAppointments += Number(d.completed_appointments || 0);
      acc.noShowAppointments += Number(d.no_show_appointments || 0);
      acc.consultationsCount += Number(d.consultations_count || 0);
      acc.billedRevenue += Number(d.billed_revenue || 0);
      acc.collectedRevenue += Number(d.collected_revenue || 0);
      acc.prevBilledRevenue += Number(d.prev_billed_revenue || 0);
      acc.uniquePatients += Number(d.unique_patients || 0);
      acc.repeatPatients += Number(d.repeat_patients || 0);
      acc.followupsAdvised += Number(d.followups_advised || 0);
      acc.followupsCompleted += Number(d.followups_completed || 0);
      if (d.avg_rating !== null && d.avg_rating !== undefined && Number(d.feedback_count || 0) > 0) {
        acc.ratingWeightedSum += Number(d.avg_rating) * Number(d.feedback_count);
        acc.feedbackCount += Number(d.feedback_count);
      }
      return acc;
    },
    {
      totalAppointments: 0,
      completedAppointments: 0,
      noShowAppointments: 0,
      consultationsCount: 0,
      billedRevenue: 0,
      collectedRevenue: 0,
      prevBilledRevenue: 0,
      uniquePatients: 0,
      repeatPatients: 0,
      followupsAdvised: 0,
      followupsCompleted: 0,
      ratingWeightedSum: 0,
      feedbackCount: 0,
    },
  );

  const avgCompletionPct =
    totals.totalAppointments > 0
      ? round1((totals.completedAppointments / totals.totalAppointments) * 100)
      : 0;
  const avgRating =
    totals.feedbackCount > 0 ? Math.round((totals.ratingWeightedSum / totals.feedbackCount) * 100) / 100 : null;
  const revenueDeltaPct =
    totals.prevBilledRevenue > 0
      ? round1(((totals.billedRevenue - totals.prevBilledRevenue) / totals.prevBilledRevenue) * 100)
      : null;

  return { ...totals, avgCompletionPct, avgRating, revenueDeltaPct };
}

export function getDoctorPerformanceCsvTable(
  doctors: DoctorPerfRawRow[],
  startDate: string,
  endDate: string,
): { headers: string[]; rows: Array<Array<unknown>> } {
  const headers = [
    'Period Start',
    'Period End',
    'Doctor Name',
    'Specialization',
    'Appointments',
    'Completed',
    'Completion %',
    'No-Shows',
    'Consultations',
    'Avg Consult Mins',
    'Billed Revenue (INR)',
    'Collected Revenue (INR)',
    'Prev Period Billed (INR)',
    'Revenue Growth %',
    'Avg Revenue/Consult (INR)',
    'Unique Patients',
    'Repeat Patients',
    'Retention %',
    'Follow-ups Advised',
    'Follow-ups Completed',
    'Avg Rating',
    'Feedback Count',
  ];
  const rows = doctors.map((d) => {
    const kpis = computeDoctorKpis(d);
    return [
      startDate,
      endDate,
      d.full_name,
      d.specialization || '',
      d.total_appointments,
      d.completed_appointments,
      kpis.completionRatePct,
      d.no_show_appointments,
      d.consultations_count,
      d.avg_consult_minutes,
      Number(d.billed_revenue || 0).toFixed(2),
      Number(d.collected_revenue || 0).toFixed(2),
      Number(d.prev_billed_revenue || 0).toFixed(2),
      kpis.revenueDeltaPct ?? 'N/A',
      kpis.avgRevenuePerConsult,
      d.unique_patients,
      d.repeat_patients,
      kpis.retentionRatePct,
      d.followups_advised,
      d.followups_completed,
      d.avg_rating ?? 'N/A',
      d.feedback_count,
    ];
  });
  return { headers, rows };
}

export function buildDoctorPerformanceCsv(doctors: DoctorPerfRawRow[], startDate: string, endDate: string): string {
  const { headers, rows } = getDoctorPerformanceCsvTable(doctors, startDate, endDate);
  return buildPhase5Csv(headers, rows);
}

export function computeMembershipExpiryStatus(
  expiryDate: string,
  referenceDate: string = new Date().toISOString().slice(0, 10),
): { status: 'EXPIRED' | 'EXPIRING_SOON' | 'ACTIVE'; daysRemaining: number } {
  const expMs = Date.parse(`${expiryDate.slice(0, 10)}T00:00:00Z`);
  const refMs = Date.parse(`${referenceDate.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(expMs) || !Number.isFinite(refMs)) {
    return { status: 'ACTIVE', daysRemaining: 365 };
  }
  const daysRemaining = Math.ceil((expMs - refMs) / 86400000);
  if (daysRemaining < 0) return { status: 'EXPIRED', daysRemaining };
  if (daysRemaining <= 30) return { status: 'EXPIRING_SOON', daysRemaining };
  return { status: 'ACTIVE', daysRemaining };
}

export function calculateLoyaltyEarnPoints(
  rupeeAmount: number,
  pointsMultiplier = 1,
  baseRatePer100 = 10,
): number {
  if (!Number.isFinite(rupeeAmount) || rupeeAmount <= 0) return 0;
  const mult = Math.max(0.5, Number(pointsMultiplier || 1));
  return Math.max(0, Math.round((rupeeAmount / 100) * baseRatePer100 * mult));
}

export function calculatePointsRedemptionDiscount(
  requestedPoints: number,
  availableBalance: number,
  subtotalAmount: number,
  maxRedeemPct = 0.5,
): { pointsToRedeem: number; rupeeDiscount: number } {
  const req = Math.max(0, Math.floor(Number(requestedPoints || 0)));
  const avail = Math.max(0, Math.floor(Number(availableBalance || 0)));
  const maxByBill = Math.max(0, Math.floor(Number(subtotalAmount || 0) * Math.min(1, Math.max(0, maxRedeemPct))));
  const pointsToRedeem = Math.min(req, avail, maxByBill);
  return {
    pointsToRedeem,
    rupeeDiscount: pointsToRedeem,
  };
}

export interface BranchConsolidatedRow {
  id?: string;
  branch_id?: string;
  code: string;
  name: string;
  city?: string | null;
  state?: string | null;
  is_headquarters?: boolean;
  is_active?: boolean;
  staff_count: number;
  doctors_count: number;
  appointments_count: number;
  completed_appointments?: number;
  billed_revenue: number;
  collected_revenue: number;
  pharmacy_revenue: number;
  stock_units?: number;
  inventory_units?: number;
}

export function getConsolidatedBranchesCsvTable(
  branches: BranchConsolidatedRow[],
  startDate: string,
  endDate: string,
): { headers: string[]; rows: Array<Array<unknown>> } {
  const headers = [
    'Period Start',
    'Period End',
    'Branch Code',
    'Branch Name',
    'City',
    'State',
    'HQ',
    'Active',
    'Doctors',
    'Staff Assigned',
    'Appointments',
    'Billed Revenue (INR)',
    'Collected Revenue (INR)',
    'Pharmacy POS Revenue (INR)',
    'Stock Units',
  ];
  const rows = branches.map((b) => [
    startDate,
    endDate,
    b.code,
    b.name,
    b.city || '',
    b.state || '',
    b.is_headquarters ? 'YES' : 'NO',
    b.is_active === false ? 'INACTIVE' : 'ACTIVE',
    b.doctors_count,
    b.staff_count,
    b.appointments_count,
    Number(b.billed_revenue || 0).toFixed(2),
    Number(b.collected_revenue || 0).toFixed(2),
    Number(b.pharmacy_revenue || 0).toFixed(2),
    b.stock_units ?? b.inventory_units ?? 0,
  ]);
  return { headers, rows };
}

export function buildConsolidatedBranchesCsv(
  branches: BranchConsolidatedRow[],
  startDate: string,
  endDate: string,
): string {
  const { headers, rows } = getConsolidatedBranchesCsvTable(branches, startDate, endDate);
  return buildPhase5Csv(headers, rows);
}

export function getAuditLogsCsvTable(
  logs: Array<{
    created_at: string;
    actor_name?: string | null;
    actor_email?: string | null;
    action: string;
    entity_type?: string | null;
    entity_id?: string | null;
    details?: string | null;
    ip_address?: string | null;
  }>,
): { headers: string[]; rows: Array<Array<unknown>> } {
  const headers = ['Timestamp', 'Actor', 'Actor Email', 'Action', 'Entity Type', 'Entity ID', 'Details', 'IP Address'];
  const rows = logs.map((l) => [
    l.created_at,
    l.actor_name || 'System',
    l.actor_email || '',
    l.action,
    l.entity_type || '',
    l.entity_id || '',
    l.details || '',
    l.ip_address || '',
  ]);
  return { headers, rows };
}

export function buildAuditLogsCsv(
  logs: Array<{
    created_at: string;
    actor_name?: string | null;
    actor_email?: string | null;
    action: string;
    entity_type?: string | null;
    entity_id?: string | null;
    details?: string | null;
    ip_address?: string | null;
  }>,
): string {
  const { headers, rows } = getAuditLogsCsvTable(logs);
  return buildPhase5Csv(headers, rows);
}
