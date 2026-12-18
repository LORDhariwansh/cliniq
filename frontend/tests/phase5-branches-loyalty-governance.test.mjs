import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  aggregateDoctorPerformanceTotals,
  buildAuditLogsCsv,
  buildConsolidatedBranchesCsv,
  buildDoctorPerformanceCsv,
  calculateLoyaltyEarnPoints,
  calculatePointsRedemptionDiscount,
  computeDoctorKpis,
  computeMembershipExpiryStatus,
} from '../src/lib/phase5Helpers.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

test('computeDoctorKpis computes completion, retention, follow-up, and delta rates accurately', () => {
  const kpis = computeDoctorKpis({
    doctor_id: 'd1',
    full_name: 'Dr. Aarav Sharma',
    specialization: 'Dermatologist',
    total_appointments: 40,
    completed_appointments: 34,
    no_show_appointments: 4,
    consultations_count: 34,
    billed_revenue: 68000,
    collected_revenue: 62000,
    prev_billed_revenue: 50000,
    unique_patients: 28,
    repeat_patients: 14,
    avg_consult_minutes: 18,
    followups_advised: 20,
    followups_completed: 15,
    avg_rating: 4.8,
    feedback_count: 10,
  });

  assert.equal(kpis.completionRatePct, 85);
  assert.equal(kpis.noShowRatePct, 10);
  assert.equal(kpis.retentionRatePct, 50);
  assert.equal(kpis.followupCompliancePct, 75);
  assert.equal(kpis.revenueDeltaPct, 36);
  assert.equal(kpis.avgRevenuePerConsult, 2000);
});

test('aggregateDoctorPerformanceTotals computes weighted rating and delta', () => {
  const agg = aggregateDoctorPerformanceTotals([
    {
      doctor_id: 'd1',
      full_name: 'Dr A',
      total_appointments: 10,
      completed_appointments: 8,
      no_show_appointments: 1,
      consultations_count: 8,
      billed_revenue: 12000,
      collected_revenue: 10000,
      prev_billed_revenue: 10000,
      unique_patients: 8,
      repeat_patients: 3,
      avg_consult_minutes: 15,
      followups_advised: 4,
      followups_completed: 3,
      avg_rating: 5,
      feedback_count: 2,
    },
    {
      doctor_id: 'd2',
      full_name: 'Dr B',
      total_appointments: 10,
      completed_appointments: 10,
      no_show_appointments: 0,
      consultations_count: 10,
      billed_revenue: 24000,
      collected_revenue: 24000,
      prev_billed_revenue: 20000,
      unique_patients: 9,
      repeat_patients: 4,
      avg_consult_minutes: 20,
      followups_advised: 5,
      followups_completed: 5,
      avg_rating: 4,
      feedback_count: 2,
    },
  ]);

  assert.equal(agg.totalAppointments, 20);
  assert.equal(agg.completedAppointments, 18);
  assert.equal(agg.avgCompletionPct, 90);
  assert.equal(agg.billedRevenue, 36000);
  assert.equal(agg.revenueDeltaPct, 20);
  assert.equal(agg.avgRating, 4.5);
});

test('Loyalty helpers compute expiry windows, earn points, and capped redemption safely', () => {
  assert.equal(computeMembershipExpiryStatus('2026-12-01', '2026-12-18').status, 'EXPIRED');
  assert.equal(computeMembershipExpiryStatus('2026-12-30', '2026-12-18').status, 'EXPIRING_SOON');
  assert.equal(computeMembershipExpiryStatus('2027-06-01', '2026-12-18').status, 'ACTIVE');

  assert.equal(calculateLoyaltyEarnPoints(2000, 1.5), 300);
  assert.equal(calculateLoyaltyEarnPoints(-500, 2), 0);

  // Max 50% of 1000 bill = 500 pts even if member holds 1200 pts
  const red = calculatePointsRedemptionDiscount(900, 1200, 1000);
  assert.deepEqual(red, { pointsToRedeem: 500, rupeeDiscount: 500 });

  // Capped by available balance
  const red2 = calculatePointsRedemptionDiscount(300, 120, 2000);
  assert.deepEqual(red2, { pointsToRedeem: 120, rupeeDiscount: 120 });
});

test('Phase 5 CSV exporters escape commas and quotes properly', () => {
  const auditCsv = buildAuditLogsCsv([
    {
      created_at: '2026-12-18T10:00:00Z',
      actor_name: 'Admin, Clinic',
      actor_email: 'admin@cliniq.in',
      action: 'VIEW_CHART',
      entity_type: 'PatientRecord',
      entity_id: 'p-1',
      details: 'Viewed "Sensitive" EMR',
      ip_address: '127.0.0.1',
    },
  ]);
  assert.match(auditCsv, /"Admin, Clinic"/);
  assert.match(auditCsv, /"Viewed ""Sensitive"" EMR"/);

  const branchCsv = buildConsolidatedBranchesCsv(
    [
      {
        id: 'b1',
        code: 'HQ',
        name: 'Main HQ',
        city: 'Mumbai',
        state: 'Maharashtra',
        is_headquarters: true,
        is_active: true,
        staff_count: 5,
        doctors_count: 2,
        appointments_count: 42,
        billed_revenue: 90000,
        collected_revenue: 85000,
        pharmacy_revenue: 15000,
        stock_units: 600,
      },
    ],
    '2026-12-01',
    '2026-12-18',
  );
  assert.match(branchCsv, /Main HQ/);
  assert.match(branchCsv, /600/);

  const docCsv = buildDoctorPerformanceCsv(
    [
      {
        doctor_id: 'd1',
        full_name: 'Dr. Meera',
        total_appointments: 10,
        completed_appointments: 9,
        no_show_appointments: 1,
        consultations_count: 9,
        billed_revenue: 18000,
        collected_revenue: 18000,
        prev_billed_revenue: 15000,
        unique_patients: 9,
        repeat_patients: 2,
        avg_consult_minutes: 15,
        followups_advised: 3,
        followups_completed: 2,
        avg_rating: 4.9,
        feedback_count: 5,
      },
    ],
    '2026-12-01',
    '2026-12-18',
  );
  assert.match(docCsv, /Dr\. Meera/);
  assert.match(docCsv, /18000\.00/);
});

test('Migration 0026 enforces Phase 5 tables, append-only audit logs, login_sessions RLS, and least-privilege grants', () => {
  const sql = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/202612180026_cliniq_phase5_branches_loyalty_staff_audit_analytics.sql'),
    'utf8',
  );

  for (const tbl of ['branches', 'branch_staff', 'membership_plans', 'patient_memberships', 'loyalty_transactions']) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${tbl}`), `missing table ${tbl}`);
  }
  assert.match(sql, /'ACCOUNTANT'/);
  assert.match(sql, /trg_audit_logs_append_only/);
  assert.match(sql, /BEFORE UPDATE OR DELETE ON public\.audit_logs/);
  assert.match(sql, /ALTER TABLE public\.login_sessions ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /CREATE POLICY login_sessions_select/);

  for (const fn of [
    'upsert_branch_atomic',
    'assign_branch_staff_atomic',
    'get_consolidated_branch_report',
    'upsert_membership_plan_atomic',
    'enroll_patient_membership_atomic',
    'record_loyalty_points_atomic',
    'get_doctor_performance_analytics',
    'get_clinic_roles_and_permissions',
    'upsert_custom_role_permissions_atomic',
    'get_clinic_audit_logs',
    'log_patient_access_event',
  ]) {
    assert.match(sql, new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}.*FROM PUBLIC, anon`), `missing revoke on ${fn}`);
  }
});

test('staff-admin Edge Function supports ACCOUNTANT & custom clinic roles while enforcing clinic/admin isolation', () => {
  const fn = fs.readFileSync(path.join(REPO_ROOT, 'supabase/functions/staff-admin/index.ts'), 'utf8');
  assert.match(fn, /ACCOUNTANT/);
  assert.match(fn, /isClinicRoleAllowed/);
  assert.match(fn, /DOCTOR_ASSIGNABLE_ROLES/);
  assert.match(fn, /targetUser\.clinic_id !== caller\.clinicId/);
});

test('Frontend router, shells, billing, EMR chart access, and App routes wire all Phase 5 features', () => {
  const router = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/lib/supabaseRouter.ts'), 'utf8');
  const p5Routes = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/lib/supabasePhase5Routes.ts'), 'utf8');
  const app = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/App.tsx'), 'utf8');
  const billing = fs.readFileSync(
    path.join(REPO_ROOT, 'frontend/src/features/reception/billing/ReceptionBillingPage.tsx'),
    'utf8',
  );
  const docEmr = fs.readFileSync(
    path.join(REPO_ROOT, 'frontend/src/features/doctor/patients/DoctorPatientsPage.tsx'),
    'utf8',
  );
  const recEmr = fs.readFileSync(
    path.join(REPO_ROOT, 'frontend/src/features/reception/patients/ReceptionPatientsPage.tsx'),
    'utf8',
  );

  assert.match(router, /routeSupabasePhase5Request/);
  assert.doesNotMatch(p5Routes, /import\s+\{\s*callEdgeFunction\s*\}\s+from\s+'\.\/supabase'/);
  assert.match(p5Routes, /callStaffAdminEdge/);
  assert.match(app, /path="branches"/);
  assert.match(app, /path="loyalty"/);
  assert.match(app, /path="governance"/);
  assert.match(billing, /calculatePointsRedemptionDiscount/);
  assert.match(docEmr, /\/governance\/audit-access/);
  assert.match(recEmr, /\/governance\/audit-access/);
});
