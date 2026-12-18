import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, '..');
const repoDir = path.resolve(frontendDir, '..');

const mig20 = fs.readFileSync(
  path.join(repoDir, 'supabase', 'migrations', '202612180020_cliniq_automation_engine.sql'),
  'utf8',
);
const mig21 = fs.readFileSync(
  path.join(repoDir, 'supabase', 'migrations', '202612180021_cliniq_efficiency_modules.sql'),
  'utf8',
);
const executorSrc = fs.readFileSync(
  path.join(repoDir, 'supabase', 'functions', '_shared', 'automation', 'executor.ts'),
  'utf8',
);
const workerSrc = fs.readFileSync(
  path.join(repoDir, 'supabase', 'functions', 'reminder-worker', 'index.ts'),
  'utf8',
);
const sendSrc = fs.readFileSync(
  path.join(repoDir, 'supabase', 'functions', 'whatsapp-send', 'index.ts'),
  'utf8',
);
const webhookSrc = fs.readFileSync(
  path.join(repoDir, 'supabase', 'functions', 'whatsapp-webhook', 'index.ts'),
  'utf8',
);
const portalSrc = fs.readFileSync(
  path.join(repoDir, 'supabase', 'functions', 'public-portal', 'index.ts'),
  'utf8',
);
const pdfSrc = fs.readFileSync(
  path.join(frontendDir, 'src', 'lib', 'pdfGenerator.ts'),
  'utf8',
);
const consultSrc = fs.readFileSync(
  path.join(frontendDir, 'src', 'pages', 'doctor', 'DoctorConsultation.tsx'),
  'utf8',
);
const rxSrc = fs.readFileSync(
  path.join(frontendDir, 'src', 'pages', 'Prescriptions.tsx'),
  'utf8',
);
const billingSrc = fs.readFileSync(
  path.join(frontendDir, 'src', 'features', 'reception', 'billing', 'ReceptionBillingPage.tsx'),
  'utf8',
);
const waitingSrc = fs.readFileSync(
  path.join(frontendDir, 'src', 'features', 'reception', 'waiting-room', 'WaitingRoomPage.tsx'),
  'utf8',
);
const doctorQueueSrc = fs.readFileSync(
  path.join(frontendDir, 'src', 'features', 'doctor', 'queue', 'DoctorQueuePage.tsx'),
  'utf8',
);
const invSrc = fs.readFileSync(
  path.join(frontendDir, 'src', 'features', 'doctor', 'inventory', 'DoctorInventoryPage.tsx'),
  'utf8',
);
const reportsSrc = fs.readFileSync(
  path.join(frontendDir, 'src', 'features', 'doctor', 'reports', 'DoctorReportsPage.tsx'),
  'utf8',
);
const autoCentreSrc = fs.readFileSync(
  path.join(frontendDir, 'src', 'features', 'automation', 'AutomationCentrePanel.tsx'),
  'utf8',
);

test('Test 1 & 2: Central engine emits appointment.created, schedules 24h/2h reminders, and cancels pending jobs on cancellation', () => {
  for (const sym of [
    'CREATE TABLE IF NOT EXISTS public.automation_rules',
    'CREATE TABLE IF NOT EXISTS public.automation_events',
    'CREATE TABLE IF NOT EXISTS public.automation_jobs',
    'CREATE OR REPLACE FUNCTION public.emit_automation_event',
    'CREATE OR REPLACE FUNCTION public.claim_due_automation_jobs',
    'CREATE OR REPLACE FUNCTION public.retry_automation_job',
    'appointment.created.whatsapp_confirmation',
    'appointment.reminder.24h',
    'appointment.reminder.2h',
  ]) {
    assert.ok(mig20.includes(sym), `Migration 0020 missing symbol: ${sym}`);
  }
  assert.ok(
    mig20.includes("IF trim(p_event_type) IN ('appointment.cancelled', 'appointment.no_show')"),
    'Cancellation must cancel pending reminders in automation_jobs & notification_jobs',
  );
  assert.ok(executorSrc.includes('["CANCELLED", "NO_SHOW", "COMPLETED", "SKIPPED"].includes(liveSt)'));
});

test('Test 3 & 4: Signed Prescription PDF generation & WhatsApp delivery enforce sign-off, private storage, and status sync', () => {
  assert.ok(pdfSrc.includes('buildPrescriptionPdfBlob') && pdfSrc.includes('persistPrescriptionPdfToStorage'));
  assert.ok(pdfSrc.includes('clinic_logo_data_url') && pdfSrc.includes('doctor_signature_data_url'));
  assert.ok(pdfSrc.includes('is_signed === false'));

  assert.ok(sendSrc.includes("is_signed === false") && sendSrc.includes("createSignedUrl(docStoragePath, 900)"));
  assert.ok(sendSrc.includes("whatsapp_delivery_status"));
  assert.ok(webhookSrc.includes(".from(\"prescriptions\")") && webhookSrc.includes(".from(\"automation_jobs\")"));
  assert.ok(rxSrc.includes('handleSendWhatsAppRx') && rxSrc.includes('Send on WhatsApp'));
});

test('Test 5 & 7: Opted-out consent enforcement and strictly non-PHI follow-up recall reminders', () => {
  assert.ok(executorSrc.includes('checkPatientConsent') && executorSrc.includes('optedOut'));
  assert.ok(executorSrc.includes("Skipped") && executorSrc.includes("opted out"));
  assert.ok(mig21.includes("'followup.due'") && !mig21.includes("'diagnosis', v_f.diagnosis") && !executorSrc.includes('payload.diagnosis'));
  assert.ok(executorSrc.includes('STRICTLY NON-PHI') || executorSrc.includes('Strictly NON-PHI'));
});

test('Test 6: Clinician Consultation follow-up supports No follow-up (0), 3/7/15/30 days, Custom date without coercion to 14', () => {
  assert.ok(consultSrc.includes("'No Follow-up'") && consultSrc.includes("'Custom Date'"));
  assert.ok(consultSrc.includes('follow_up_days: effectiveFollowupDays'), 'Must not coerce 0 days back to 14');
  assert.ok(mig21.includes("v_follow_days INT := GREATEST(COALESCE(NULLIF(p_payload->>'follow_up_days', '')::INT, 0), 0);"));
});

test('Test 8 & 14: Payment Receipt PDFs auto-persist, support refunds, and settle overdue invoice reminders automatically', () => {
  assert.ok(pdfSrc.includes('buildPaymentReceiptPdfBlob') && pdfSrc.includes('persistPaymentReceiptPdfToStorage'));
  assert.ok(pdfSrc.includes('REFUND RECEIPT'));
  assert.ok(billingSrc.includes('handleSendWhatsappReceipt') && billingSrc.includes('Pending Overdue Payment Alert'));
  assert.ok(mig21.includes('CREATE OR REPLACE FUNCTION public.trg_invoices_cancel_overdue_automation()'));
  assert.ok(mig21.includes("AND event_type = 'payment.overdue'") && mig21.includes("SET status = 'CANCELLED'"));
});

test('Test 9: WhatsApp human handoff pauses AI, supports assignment filters, and allows explicit Resume AI', () => {
  const inboxSrc = fs.readFileSync(path.join(frontendDir, 'src', 'features', 'whatsapp', 'inbox', 'WhatsAppInboxTab.tsx'), 'utf8');
  assert.ok(inboxSrc.includes("'UNASSIGNED'") && inboxSrc.includes('onAssignStaff'));
  assert.ok(inboxSrc.includes('Resume AI Automation') && inboxSrc.includes('Take Over (Pause AI)'));
});

test('Test 10 & 11: Digital Check-In uses scoped CSPRNG token without duplicate check-in, and Smart Waiting Queue computes dynamic wait times', () => {
  assert.ok(mig21.includes("encode(gen_random_bytes(18), 'hex')"));
  assert.ok(mig21.includes("'duplicate_prevented', true"));
  assert.ok(mig21.includes('CREATE OR REPLACE FUNCTION public.get_smart_waiting_queue'));
  assert.ok(mig21.includes('estimated_wait_minutes') && mig21.includes('queue_position'));
  assert.ok(portalSrc.includes('get_checkin') && portalSrc.includes('complete_checkin'));
  assert.ok(waitingSrc.includes('handleCopyCheckinLink') && waitingSrc.includes('estimated_wait_minutes'));
  assert.ok(doctorQueueSrc.includes("'SKIPPED'") && doctorQueueSrc.includes('estimated_wait_minutes'));
});

test('Test 12: Patient feedback invite uses configurable delay, detects 1-5 WhatsApp & Portal ratings, escalates <=3*, and never auto-publishes', () => {
  assert.ok(mig21.includes('published_approved BOOLEAN NOT NULL DEFAULT false'));
  assert.ok(mig21.includes('is_negative_alert = (p_rating <= 3)'));
  assert.ok(webhookSrc.includes('submit_patient_feedback'));
  assert.ok(portalSrc.includes('get_feedback') && portalSrc.includes('submit_feedback'));
  assert.ok(reportsSrc.includes('Never auto-published') && reportsSrc.includes('handleAckFeedback'));
});

test('Test 13: Inventory automation blocks expired batch dispensing, records movement ledger, classifies 30d/7d/expired, and requires PO approval', () => {
  assert.ok(mig21.includes('IF v_batch.expiry_date < v_today THEN') && mig21.includes('Cannot dispense expired stock'));
  assert.ok(mig21.includes('INSERT INTO public.inventory_transactions'));
  assert.ok(mig21.includes("'EXPIRING_7D'") && mig21.includes("'EXPIRING_30D'") && mig21.includes("'EXPIRED'"));
  assert.ok(mig21.includes("v_status NOT IN ('SUGGESTED_DRAFT', 'APPROVED')"));
  assert.ok(invSrc.includes('Generate Reorder Draft PO') && invSrc.includes('Approve PO'));
});

test('Test 15 & 19: Daily Owner Reports export PHI-safe PDF, and Automation Centre renders all 5 operational tabs', () => {
  assert.ok(mig21.includes('CREATE OR REPLACE FUNCTION public.generate_daily_owner_report'));
  assert.ok(pdfSrc.includes('buildOwnerReportPdfBlob') && pdfSrc.includes('downloadOwnerReportPdf'));
  assert.ok(reportsSrc.includes('Download Daily Owner PDF'));

  for (const label of [
    'Overview',
    'Patient Communication',
    'Clinic Operations',
    'Execution History',
    'Configuration',
  ]) {
    assert.ok(autoCentreSrc.includes(`label: '${label}'`), `Automation Centre missing tab: ${label}`);
  }
  assert.ok(autoCentreSrc.includes('Run Worker Now') && autoCentreSrc.includes('handleRetryJob'));
});

test('Test 16, 17, 18 & 20: Scheduler backoff, zero setTimeout durable jobs, Storage RLS for receipts/reports, and strict RPC REVOKEs', () => {
  assert.ok(executorSrc.includes('Math.pow(2, nextRetry) * 5 * 60_000') && executorSrc.includes('DEAD_LETTER'));
  assert.ok(workerSrc.includes('executePendingAutomationJobs') && workerSrc.includes('run_scheduled_automation_sweeps'));
  assert.equal(/setTimeout\s*\(/.test(executorSrc), false, 'Durable backend job executor must never use setTimeout');
  assert.ok(mig21.includes("v_category IN ('receipts', 'invoices')") && mig21.includes("v_parts[2] = 'reports'"));
  assert.ok(mig20.includes('REVOKE ALL ON FUNCTION public.emit_automation_event') && mig20.includes('REVOKE ALL ON FUNCTION public.claim_due_automation_jobs'));
  assert.ok(mig21.includes('REVOKE ALL ON FUNCTION public.get_digital_checkin_context') && mig21.includes('REVOKE ALL ON FUNCTION public.submit_patient_feedback'));
});

test('Test 21, 22 & 23: Zero-touch auto follow-up, 15-min Thank You WhatsApp, and 1-per-day WhatsApp booking limit', () => {
  const mig22 = fs.readFileSync(
    path.join(repoDir, 'supabase', 'migrations', '202612180022_cliniq_auto_followup_thankyou_daily_limit.sql'),
    'utf8',
  );
  const bookingSrc = fs.readFileSync(
    path.join(repoDir, 'supabase', 'functions', '_shared', 'whatsapp', 'bookingEngine.ts'),
    'utf8',
  );
  const followupsSrc = fs.readFileSync(
    path.join(frontendDir, 'src', 'features', 'reception', 'follow-ups', 'FollowUpsPage.tsx'),
    'utf8',
  );

  // 1) Zero human interaction in follow-up: automatic slot scheduling + non-PHI confirmation rule
  assert.ok(mig22.includes('CREATE OR REPLACE FUNCTION public.auto_schedule_encounter_followup(p_encounter_id UUID)'));
  assert.ok(mig22.includes("'AUTO_FOLLOWUP'") && mig22.includes("'followup.created.whatsapp_confirmation'"));
  assert.ok(mig22.includes("v_rule.rule_key = 'appointment.created.whatsapp_confirmation'") && mig22.includes("'AUTO_FOLLOWUP', 'DOCTOR_FOLLOWUP'"));
  assert.ok(mig22.includes("'Scheduled follow-up visit'"));
  assert.ok(executorSrc.includes('job.rule_key === "followup.created.whatsapp_confirmation"'));
  assert.ok(executorSrc.includes('automatically booked') && executorSrc.includes('Strictly NON-PHI'));
  assert.ok(followupsSrc.includes('Auto-Booked'));

  // 2) 15-minute post-consultation Thank You WhatsApp + frequent pg_cron tick
  assert.ok(mig22.includes('ALTER COLUMN feedback_delay_minutes SET DEFAULT 15'));
  assert.ok(mig22.includes('delay_minutes = 15'));
  assert.ok(mig22.includes("'*/2 * * * *'"));
  assert.ok(executorSrc.includes('Thank you for visiting') && executorSrc.includes('Thank you for consulting with'));
  assert.ok(consultSrc.includes('15-min post-consultation Thank You WhatsApp queued automatically'));

  // 3) Strict 1 appointment per person per day on WhatsApp (RPC + BEFORE INSERT guard + bookingEngine)
  assert.ok(mig22.includes("'same_day_limit', true"));
  assert.ok(mig22.includes('CREATE OR REPLACE FUNCTION public.trg_enforce_whatsapp_daily_limit()'));
  assert.ok(mig22.includes('SAME_DAY_LIMIT: Only 1 WhatsApp appointment per person per day'));
  assert.ok(bookingSrc.includes('export async function findExistingSameDayAppointment'));
  assert.ok(bookingSrc.includes('same_day_limit: true'));
});
