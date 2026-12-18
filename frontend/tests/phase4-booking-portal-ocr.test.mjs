import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  formatSlotTimeLabel,
  isValidIndianMobile,
  normalizeIndianPhoneDigits,
} from '../src/lib/publicPortalHelpers.ts';
import {
  clampCropBox,
  DEFAULT_SCAN_TRANSFORM,
  normalizeExtractedOcrText,
} from '../src/lib/documentScanner.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(FRONTEND_DIR, '..');

test('Phase 4 public portal helpers normalize Indian numbers and slot labels accurately', () => {
  assert.equal(normalizeIndianPhoneDigits('+91 98765-43210'), '9876543210');
  assert.equal(isValidIndianMobile('09876543210'), true);
  assert.equal(isValidIndianMobile('1234567890'), false);
  assert.equal(formatSlotTimeLabel('09:30'), '9:30 AM');
  assert.equal(formatSlotTimeLabel('13:05'), '1:05 PM');
  assert.equal(formatSlotTimeLabel('00:15'), '12:15 AM');
});

test('Phase 4 document scanner helpers clamp crop coordinates and normalize extracted OCR text', () => {
  const defaultCrop = clampCropBox(DEFAULT_SCAN_TRANSFORM);
  assert.equal(defaultCrop.leftFrac, 0);
  assert.equal(defaultCrop.widthFrac, 1);

  const tightCrop = clampCropBox({
    rotationDegrees: 90,
    cropTopPct: 10,
    cropBottomPct: 15,
    cropLeftPct: 5,
    cropRightPct: 10,
    highContrast: true,
  });
  assert.equal(Number(tightCrop.widthFrac.toFixed(2)), 0.85);
  assert.equal(Number(tightCrop.heightFrac.toFixed(2)), 0.75);

  const normalized = normalizeExtractedOcrText('  CBC Report   \r\n\r\n\r\nHemoglobin: 13.8 g/dL  \n');
  assert.equal(normalized, 'CBC Report\n\nHemoglobin: 13.8 g/dL');
});

test('Migration 0025 defines OCR columns, Patient Portal sessions, WhatsApp/Email OTP & duplicate booking guard', () => {
  const migPath = path.join(
    REPO_ROOT,
    'supabase',
    'migrations',
    '202612180025_cliniq_phase4_booking_portal_documents.sql',
  );
  assert.ok(fs.existsSync(migPath), 'Migration 0025 must exist');
  const sql = fs.readFileSync(migPath, 'utf8');

  assert.ok(sql.includes('extracted_text TEXT'));
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.patient_portal_sessions'));
  assert.ok(sql.includes('public_booking_token VARCHAR(120)'));
  assert.ok(sql.includes('An active appointment already exists for your mobile number'));

  for (const rpc of [
    'get_public_booking_clinic_context(TEXT)',
    'get_public_doctor_available_slots(UUID, UUID, DATE)',
    'create_patient_otp_challenge_service(UUID, TEXT, TEXT, TEXT, TEXT)',
    'verify_patient_otp_service(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INT)',
    'book_public_appointment_atomic(UUID, JSONB)',
    'manage_public_booking_atomic(TEXT, TEXT, JSONB)',
    'get_patient_portal_workspace_service(TEXT)',
    'update_patient_portal_profile_and_consent_service(TEXT, JSONB)',
  ]) {
    assert.ok(
      sql.includes(`REVOKE ALL ON FUNCTION public.${rpc} FROM PUBLIC, anon, authenticated`),
      `Missing service_role restriction for ${rpc}`,
    );
  }
});

test('Edge function public-portal and frontend Phase 4 routes preserve zero-SMS OTP & client-side OCR', () => {
  const fnSrc = fs.readFileSync(path.join(REPO_ROOT, 'supabase/functions/public-portal/index.ts'), 'utf8');
  for (const action of [
    'get_checkin',
    'complete_checkin',
    'get_feedback',
    'submit_feedback',
    'get_booking_clinic',
    'get_booking_slots',
    'request_otp',
    'create_public_booking',
    'manage_public_booking',
    'verify_portal_login',
    'portal_get_workspace',
    'portal_update_profile_consent',
    'portal_book_followup',
    'portal_get_attachment_url',
  ]) {
    assert.ok(fnSrc.includes(action), `Missing action ${action} in public-portal`);
  }
  assert.ok(!/twilio|msg91|textlocal/i.test(fnSrc), 'No SMS provider code should exist per user instruction');

  const appSrc = fs.readFileSync(path.join(FRONTEND_DIR, 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes('path="/book"'));
  assert.ok(appSrc.includes('path="/patient/login"'));
  assert.ok(appSrc.includes('path="/patient/portal"'));

  const scanSrc = fs.readFileSync(
    path.join(FRONTEND_DIR, 'src/components/documents/DocumentScannerModal.tsx'),
    'utf8',
  );
  assert.ok(scanSrc.includes('getUserMedia'));
  assert.ok(scanSrc.includes('runClientSideOcr'));

  const docShellSrc = fs.readFileSync(
    path.join(FRONTEND_DIR, 'src/components/layout/DoctorShell.tsx'),
    'utf8',
  );
  assert.ok(docShellSrc.includes('/doctor/documents'));
});
