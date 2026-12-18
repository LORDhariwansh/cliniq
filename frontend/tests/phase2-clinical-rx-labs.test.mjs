import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  RX_UI_LABELS,
  detectAllergyConflicts,
  normalizeRxLanguage,
  translateClinicalPhrase,
} from '../src/lib/prescriptionTranslations.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, '..');
const repoDir = path.resolve(frontendDir, '..');

const mig23 = fs.readFileSync(
  path.join(repoDir, 'supabase', 'migrations', '202612180023_cliniq_phase2_clinical_rx_labs.sql'),
  'utf8',
);

test('Migration 0023 defines SOAP notes, normalized allergies, Rx templates, and Lab tables with RLS & RPC grants', () => {
  for (const sym of [
    'CREATE TABLE IF NOT EXISTS public.soap_notes',
    'CREATE TABLE IF NOT EXISTS public.patient_allergies',
    'CREATE TABLE IF NOT EXISTS public.prescription_templates',
    'CREATE TABLE IF NOT EXISTS public.lab_tests',
    'CREATE TABLE IF NOT EXISTS public.lab_orders',
    'CREATE TABLE IF NOT EXISTS public.lab_results',
    'CREATE POLICY soap_notes_select ON public.soap_notes',
    'CREATE POLICY patient_allergies_select ON public.patient_allergies',
    'CREATE POLICY rx_templates_select ON public.prescription_templates',
    'CREATE POLICY lab_orders_select ON public.lab_orders',
    'CREATE OR REPLACE FUNCTION public.upsert_patient_medical_history_atomic',
    'CREATE OR REPLACE FUNCTION public.manage_patient_allergy_atomic',
    'CREATE OR REPLACE FUNCTION public.save_soap_note_atomic',
    'CREATE OR REPLACE FUNCTION public.create_lab_order_atomic',
    'CREATE OR REPLACE FUNCTION public.save_lab_result_atomic',
    'CREATE OR REPLACE FUNCTION public.review_lab_order_atomic',
    'REVOKE ALL ON FUNCTION public.save_soap_note_atomic(JSONB) FROM PUBLIC, anon;',
    'REVOKE ALL ON FUNCTION public.review_lab_order_atomic(JSONB) FROM PUBLIC, anon;',
  ]) {
    assert.ok(mig23.includes(sym), `Migration 0023 missing expected SQL symbol: ${sym}`);
  }
});

test('Multilingual prescription dictionaries translate English, Hindi, and Marathi dosing phrases cleanly', () => {
  assert.equal(normalizeRxLanguage('English + हिंदी (Hindi)'), 'hi');
  assert.equal(normalizeRxLanguage('English + मराठी (Marathi)'), 'mr');
  assert.equal(normalizeRxLanguage('English'), 'en');

  assert.ok(RX_UI_LABELS.hi.precautionTitle.includes('सावधानी'));
  assert.ok(RX_UI_LABELS.mr.precautionTitle.includes('सावधानता'));

  const hiNight = translateClinicalPhrase('Once Daily (Night)', 'hi');
  assert.ok(hiNight.includes('दिन में 1 बार'), `Unexpected Hindi phrase: ${hiNight}`);

  const mrNight = translateClinicalPhrase('Once Daily (Night)', 'mr');
  assert.ok(mrNight.includes('दिवसातून 1 वेळ'), `Unexpected Marathi phrase: ${mrNight}`);

  assert.equal(translateClinicalPhrase('14 Days', 'hi'), '14 दिन');
  assert.equal(translateClinicalPhrase('14 Days', 'mr'), '14 दिवस');
});

test('Allergy conflict detector flags direct drug matches & cross-reactivity while ignoring NKDA', () => {
  const nkda = detectAllergyConflicts(
    [{ medicine_name: 'Amoxicillin 500mg' }],
    'None known (NKDA)',
    [],
  );
  assert.equal(nkda.length, 0);

  const cross = detectAllergyConflicts(
    [{ medicine_name: 'Amoxicillin + Clavulanate 625mg' }],
    null,
    [{ allergen: 'Penicillin', severity: 'SEVERE', status: 'ACTIVE', reaction: 'Anaphylaxis' }],
  );
  assert.equal(cross.length, 1);
  assert.equal(cross[0].matchedAllergen, 'Penicillin');
  assert.equal(cross[0].severity, 'SEVERE');

  const direct = detectAllergyConflicts(
    [{ medicine_name: 'Adapalene 0.1% + Benzoyl Peroxide 2.5% Gel' }],
    'Benzoyl Peroxide, Fragrance',
    [],
  );
  assert.equal(direct.length, 1);
  assert.ok(direct[0].matchedAllergen.toLowerCase().includes('benzoyl'));
});

test('Frontend Phase 2 modules wire SOAP notes, Medical History/Allergies, A4/A5 Multilingual PDFs, Templates & Labs cleanly', () => {
  const consultSrc = fs.readFileSync(path.join(frontendDir, 'src', 'pages', 'doctor', 'DoctorConsultation.tsx'), 'utf8');
  assert.ok(consultSrc.includes('soap_note') && consultSrc.includes('SOAP Notes & Vitals'));
  assert.ok(consultSrc.includes('detectAllergyConflicts'));
  assert.ok(consultSrc.includes('PrescriptionTemplatesModal'));
  assert.ok(consultSrc.includes('rxPaperFormat'));

  const recPatientsSrc = fs.readFileSync(path.join(frontendDir, 'src', 'features', 'reception', 'patients', 'ReceptionPatientsPage.tsx'), 'utf8');
  assert.ok(recPatientsSrc.includes('PatientAllergiesAndHistoryPanel'));

  const pdfSrc = fs.readFileSync(path.join(frontendDir, 'src', 'lib', 'pdfGenerator.ts'), 'utf8');
  assert.ok(pdfSrc.includes("isA5 ? 'a5' : 'a4'"));
  assert.ok(pdfSrc.includes('buildLabRequisitionPdfBlob'));
  assert.ok(pdfSrc.includes('buildLabReportPdfBlob'));

  const appSrc = fs.readFileSync(path.join(frontendDir, 'src', 'App.tsx'), 'utf8');
  assert.ok(appSrc.includes('LabReportsPage'));
  assert.ok(appSrc.includes('path="labs"'));
});
