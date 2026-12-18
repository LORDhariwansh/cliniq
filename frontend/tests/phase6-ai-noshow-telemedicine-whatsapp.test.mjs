import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildTelemedicineJoinUrl,
  computeLocalNoShowRisk,
  computeNoShowAccuracy,
  formatCallDuration,
  redactPhiForClinicalAi,
} from '../src/lib/phase6Helpers.ts';
import {
  buildTelemedicineShareMessage,
  buildWhatsAppShareUrl,
  DEFAULT_PUBLIC_APP_URL,
  isProtectedDeploymentPreviewOrigin,
  normalizeWhatsAppDigits,
  resolvePublicAppOrigin,
} from '../src/lib/shareUtils.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

test('redactPhiForClinicalAi masks patient names, mobile numbers, emails, Aadhaar, PAN, and PIN codes', () => {
  const input =
    'Aarav Sharma (9876543210, aarav@example.in, Aadhaar 1234-5678-9012, PAN ABCDE1234F, 411001) reports facial acne.';
  const clean = redactPhiForClinicalAi(input, 'Aarav Sharma');

  assert.doesNotMatch(clean, /Aarav/i);
  assert.doesNotMatch(clean, /Sharma/i);
  assert.doesNotMatch(clean, /9876543210/);
  assert.doesNotMatch(clean, /aarav@example\.in/);
  assert.doesNotMatch(clean, /1234-5678-9012/);
  assert.doesNotMatch(clean, /ABCDE1234F/);
  assert.doesNotMatch(clean, /411001/);
  assert.match(clean, /\[PATIENT\]/);
  assert.match(clean, /\[PHONE\]/);
  assert.match(clean, /\[EMAIL\]/);
  assert.match(clean, /\[AADHAAR_ID\]/);
  assert.match(clean, /\[PAN_ID\]/);
  assert.match(clean, /\[PIN\]/);
  assert.match(clean, /facial acne/);
});

test('computeLocalNoShowRisk scores attendance behavior cleanly without demographic traits', () => {
  const lowRisk = computeLocalNoShowRisk({
    priorTotalVisits: 4,
    priorNoShows: 0,
    priorCancellations: 0,
    leadDays: 2,
    status: 'CONFIRMED',
    reminder24hSent: true,
  });
  assert.equal(lowRisk.risk_level, 'LOW');
  assert.ok(lowRisk.risk_score < 35);

  const highRisk = computeLocalNoShowRisk({
    priorTotalVisits: 3,
    priorNoShows: 2,
    priorCancellations: 2,
    leadDays: 10,
    status: 'BOOKED',
    reminder24hSent: false,
  });
  assert.equal(highRisk.risk_level, 'HIGH');
  assert.ok(highRisk.risk_score >= 60);
  assert.ok(highRisk.recommended_actions.some((a) => /WhatsApp/i.test(a)));

  const checkedIn = computeLocalNoShowRisk({
    priorTotalVisits: 2,
    priorNoShows: 2,
    priorCancellations: 1,
    leadDays: 5,
    status: 'WAITING',
    isWalkIn: true,
  });
  assert.equal(checkedIn.risk_level, 'LOW');
  assert.equal(checkedIn.risk_score, 5);
});

test('computeNoShowAccuracy, formatCallDuration & buildTelemedicineJoinUrl compute expected values', () => {
  const metrics = computeNoShowAccuracy([
    { actual_outcome: 'SHOW', prediction_correct: true, risk_level: 'LOW' },
    { actual_outcome: 'NO_SHOW', prediction_correct: true, risk_level: 'HIGH' },
    { actual_outcome: 'SHOW', prediction_correct: false, risk_level: 'HIGH' },
    { actual_outcome: 'PENDING', prediction_correct: null, risk_level: 'HIGH' },
  ]);
  assert.equal(metrics.evaluatedCount, 3);
  assert.equal(metrics.correctCount, 2);
  assert.equal(metrics.accuracyPct, 66.7);
  assert.equal(metrics.pendingHighRisk, 1);

  assert.equal(formatCallDuration(125), '02:05');
  assert.equal(buildTelemedicineJoinUrl('tok 123', 'https://cliniq.app/'), 'https://cliniq.app/telemedicine/join/tok%20123');
});

test('Migration 0027 defines AI scribe, No-Show predictions, Telemedicine, Realtime & strict grants', () => {
  const sql = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/202612180027_cliniq_phase6_ai_noshow_telemedicine_whatsapp.sql'),
    'utf8',
  );

  for (const tbl of ['ai_documentation_drafts', 'no_show_predictions', 'telemedicine_sessions']) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${tbl}`), `missing ${tbl}`);
    assert.match(sql, new RegExp(`ALTER TABLE public\\.${tbl} ENABLE ROW LEVEL SECURITY`), `missing RLS on ${tbl}`);
  }
  assert.match(sql, /chk_ai_doc_consent_before_approve/);
  assert.match(sql, /trg_appointments_sync_noshow_outcome/);
  assert.match(sql, /telemedicine\.session\.link/);
  assert.match(sql, /appointment\.noshow\.preventive_reminder/);
  assert.match(sql, /lab\.report\.ready_whatsapp/);
  assert.match(sql, /loyalty\.membership\.expiry_reminder/);

  for (const fn of [
    'save_ai_doc_draft_atomic',
    'approve_ai_doc_draft_atomic',
    'compute_appointment_noshow_risk_atomic',
    'get_noshow_prediction_summary',
    'schedule_noshow_preventive_reminder_atomic',
    'create_telemedicine_session_atomic',
    'update_telemedicine_session_status_atomic',
  ]) {
    assert.match(sql, new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}.*FROM PUBLIC, anon`), `missing revoke on ${fn}`);
  }
  for (const svcFn of [
    'get_telemedicine_join_context_service',
    'record_telemedicine_patient_consent_service',
    'get_patient_portal_telemedicine_service',
    'prepare_portal_telemedicine_join_service',
  ]) {
    assert.match(sql, new RegExp(`REVOKE ALL ON FUNCTION public\\.${svcFn}.*FROM PUBLIC, anon, authenticated`), `service fn exposed: ${svcFn}`);
  }
});

test('Edge functions & executor enforce non-diagnostic AI guardrails, telemed public join, and Phase 6 WhatsApp dispatch', () => {
  const scribe = fs.readFileSync(path.join(REPO_ROOT, 'supabase/functions/ai-clinical-scribe/index.ts'), 'utf8');
  const portal = fs.readFileSync(path.join(REPO_ROOT, 'supabase/functions/public-portal/index.ts'), 'utf8');
  const exec = fs.readFileSync(path.join(REPO_ROOT, 'supabase/functions/_shared/automation/executor.ts'), 'utf8');

  assert.match(scribe, /patient_consent_captured !== true/);
  assert.match(scribe, /NEVER generate an independent diagnosis/);
  assert.match(scribe, /NEVER recommend, invent, or prescribe medications/);
  assert.match(scribe, /redactClinicalPhi/);

  assert.match(portal, /get_telemedicine_join/);
  assert.match(portal, /submit_telemedicine_consent/);
  assert.match(portal, /portal_prepare_telemedicine_join/);

  assert.match(exec, /NO_SHOW_PREVENTIVE_REMINDER/);
  assert.match(exec, /TELEMEDICINE_LINK/);
  assert.match(exec, /LAB_REPORT_READY/);
  assert.match(exec, /MEMBERSHIP_EXPIRY_REMINDER/);
});

test('Frontend wires Phase 6 router, AI Scribe, No-Show badges, WebRTC Telemedicine, and Patient Portal launch', () => {
  const router = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/lib/supabaseRouter.ts'), 'utf8');
  const consult = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/pages/doctor/DoctorConsultation.tsx'), 'utf8');
  const appts = fs.readFileSync(
    path.join(REPO_ROOT, 'frontend/src/features/reception/appointments/AppointmentsWorkspacePage.tsx'),
    'utf8',
  );
  const app = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/App.tsx'), 'utf8');
  const portalPage = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/pages/PatientPortalPage.tsx'), 'utf8');

  assert.match(router, /routeSupabasePhase6Request/);
  assert.match(consult, /AiClinicalScribePanel/);
  assert.match(appts, /NoShowPredictionsPanel/);
  assert.match(app, /path="\/telemedicine\/join\/:token"/);
  assert.match(app, /path="telemedicine"/);
  assert.match(portalPage, /portal_prepare_telemedicine_join/);
});

test('Migration 0029, executor, and shareUtils fix patient_communication_consents consent upsert & reliable link sharing', () => {
  const mig29 = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/202612180029_cliniq_fix_telemedicine_consent_and_sharing.sql'),
    'utf8',
  );
  const exec = fs.readFileSync(path.join(REPO_ROOT, 'supabase/functions/_shared/automation/executor.ts'), 'utf8');
  const p6Routes = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/lib/supabasePhase6Routes.ts'), 'utf8');

  assert.match(mig29, /CREATE TABLE IF NOT EXISTS public\.telemedicine_join_tokens/);
  assert.match(mig29, /ALTER TABLE public\.telemedicine_join_tokens ENABLE ROW LEVEL SECURITY/);
  assert.doesNotMatch(mig29, /INSERT INTO public\.patient_communication_consents[^;]*consented_at/);
  assert.match(mig29, /opt_in_timestamp/);
  assert.match(mig29, /ON CONFLICT \(clinic_id, patient_id\) WHERE is_deleted = false DO UPDATE/);
  assert.match(mig29, /REVOKE ALL ON FUNCTION public\.create_telemedicine_session_atomic\(JSONB\) FROM PUBLIC, anon/);
  assert.match(mig29, /REVOKE ALL ON FUNCTION public\.record_telemedicine_patient_consent_service\(TEXT, BOOLEAN, TEXT\) FROM PUBLIC, anon, authenticated/);

  assert.doesNotMatch(exec, /whatsapp_phone_number_id,\s*is_active/);
  assert.match(exec, /whatsapp_phone_number_id,\s*whatsapp_enabled/);
  assert.match(exec, /priorityJobId/);
  assert.match(p6Routes, /process_automation_job/);
  assert.match(p6Routes, /whatsapp_delivery/);

  assert.equal(normalizeWhatsAppDigits('07804877448'), '917804877448');
  assert.equal(normalizeWhatsAppDigits('+91 62669-54408'), '916266954408');
  const msg = buildTelemedicineShareMessage({
    patientName: 'Anvesha Yadav',
    doctorName: 'Dr. Sarah Jenkins',
    roomCode: 'TM-2026-0003',
    appointmentDate: '2026-12-19',
    startTime: '09:30:00',
    joinUrl: 'https://cliniq.app/telemedicine/join/tok123',
  });
  assert.match(msg, /TM-2026-0003/);
  assert.match(msg, /09:30/);
  const waUrl = buildWhatsAppShareUrl('+91 6266954408', msg);
  assert.ok(waUrl.startsWith('https://wa.me/916266954408?text='));
});

test('Migration 0030 & Telemedicine UI reopen COMPLETED rooms, support Rejoin, and subscribe to live updates', () => {
  const mig30 = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/202612190030_cliniq_reopen_completed_telemedicine_sessions.sql'),
    'utf8',
  );
  const rtSrc = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/components/common/RealtimeSyncManager.tsx'), 'utf8');
  const telePage = fs.readFileSync(
    path.join(REPO_ROOT, 'frontend/src/features/telemedicine/TelemedicineWorkspacePage.tsx'),
    'utf8',
  );

  assert.match(mig30, /status IN \('CANCELLED', 'COMPLETED'\) AND v_appt_open/);
  assert.match(mig30, /p_consent AND ts\.status IN \('SCHEDULED', 'COMPLETED'\)/);
  assert.match(mig30, /REVOKE ALL ON FUNCTION public\.create_telemedicine_session_atomic\(JSONB\) FROM PUBLIC, anon/);
  assert.match(mig30, /REVOKE ALL ON FUNCTION public\.record_telemedicine_patient_consent_service\(TEXT, BOOLEAN, TEXT\) FROM PUBLIC, anon, authenticated/);
  assert.match(rtSrc, /'telemedicine_sessions'/);
  assert.match(telePage, /cliniq:realtime-sync/);
  assert.match(telePage, /Rejoin/);
});

test('Public origin helper blocks SSO preview hash URLs and telemedicine room auto-scrolls into view', () => {
  assert.equal(isProtectedDeploymentPreviewOrigin('https://frontend-43gadjvon-lordhariwansh.vercel.app'), true);
  assert.equal(isProtectedDeploymentPreviewOrigin('https://frontend-40hqcbfgi-lordhariwansh.vercel.app'), true);
  assert.equal(isProtectedDeploymentPreviewOrigin(DEFAULT_PUBLIC_APP_URL), false);
  assert.equal(isProtectedDeploymentPreviewOrigin('http://localhost:5173'), false);
  assert.equal(isProtectedDeploymentPreviewOrigin('https://clinic.example.com'), false);

  assert.equal(
    resolvePublicAppOrigin('https://frontend-43gadjvon-lordhariwansh.vercel.app'),
    DEFAULT_PUBLIC_APP_URL,
  );
  assert.equal(resolvePublicAppOrigin(`${DEFAULT_PUBLIC_APP_URL}/`), DEFAULT_PUBLIC_APP_URL);
  assert.equal(resolvePublicAppOrigin('http://localhost:5173'), 'http://localhost:5173');
  assert.equal(resolvePublicAppOrigin('https://clinic.example.com'), 'https://clinic.example.com');

  const telePage = fs.readFileSync(
    path.join(REPO_ROOT, 'frontend/src/features/telemedicine/TelemedicineWorkspacePage.tsx'),
    'utf8',
  );
  const apptPage = fs.readFileSync(
    path.join(REPO_ROOT, 'frontend/src/features/reception/appointments/AppointmentsWorkspacePage.tsx'),
    'utf8',
  );
  const p6Routes = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/lib/supabasePhase6Routes.ts'), 'utf8');
  const autoRoutes = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/lib/supabaseAutomationRoutes.ts'), 'utf8');

  assert.match(telePage, /videoRoomRef/);
  assert.match(telePage, /scrollIntoView/);
  assert.match(telePage, /key=\{activeSession\.id\}/);
  assert.match(telePage, /Go to Video Room/);
  assert.match(telePage, /Open Video/);
  assert.match(telePage, /resolvePublicAppOrigin/);
  assert.doesNotMatch(telePage, /buildTelemedicineJoinUrl\([^,]+,\s*window\.location\.origin\s*\)/);
  assert.doesNotMatch(apptPage, /buildTelemedicineJoinUrl\([^,]+,\s*window\.location\.origin\s*\)/);
  assert.match(p6Routes, /resolvePublicAppOrigin/);
  assert.match(autoRoutes, /resolvePublicAppOrigin/);
});
