import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  classifyOfflineQueueableMutation,
  detectOfflineClinicalConflict,
  formatByteSize,
  generateClientIdempotencyKey,
  isOfflineReadableEndpoint,
  RESTORE_CONFIRMATION_PHRASE,
  summarizeOutboxState,
} from '../src/lib/phase7Helpers.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..');

test('detectOfflineClinicalConflict prevents silent overwrite of newer server EMR records', () => {
  const conflict = detectOfflineClinicalConflict('2026-12-18T10:00:00Z', '2026-12-18T10:05:00Z', false);
  assert.equal(conflict.hasConflict, true);
  assert.match(String(conflict.reason), /Newer clinical record/i);

  const forced = detectOfflineClinicalConflict('2026-12-18T10:00:00Z', '2026-12-18T10:05:00Z', true);
  assert.equal(forced.hasConflict, false);

  const noConflict = detectOfflineClinicalConflict('2026-12-18T10:05:00Z', '2026-12-18T10:00:00Z', false);
  assert.equal(noConflict.hasConflict, false);
});

test('Offline route classification, idempotency keys, outbox counts & formatting work reliably', () => {
  assert.equal(isOfflineReadableEndpoint('/patients?q=aarav', 'GET'), true);
  assert.equal(isOfflineReadableEndpoint('/appointments?appointment_date=2026-12-18', 'GET'), true);
  assert.equal(isOfflineReadableEndpoint('/backups', 'GET'), false);
  assert.equal(isOfflineReadableEndpoint('/patients', 'POST'), false);

  assert.equal(classifyOfflineQueueableMutation('/patients', 'POST'), 'REGISTER_PATIENT_OFFLINE');
  assert.equal(classifyOfflineQueueableMutation('/appointments', 'POST'), 'BOOK_APPOINTMENT_OFFLINE');
  assert.equal(classifyOfflineQueueableMutation('/consultations/soap-notes', 'POST'), 'SAVE_SOAP_NOTE_OFFLINE');
  assert.equal(classifyOfflineQueueableMutation('/billing/invoices', 'POST'), null);

  const k1 = generateClientIdempotencyKey('SAVE_SOAP_NOTE_OFFLINE');
  const k2 = generateClientIdempotencyKey('SAVE_SOAP_NOTE_OFFLINE');
  assert.notEqual(k1, k2);
  assert.match(k1, /^offline_save_soap_note_offline_/);

  const summary = summarizeOutboxState([
    { status: 'PENDING' },
    { status: 'CONFLICT' },
    { status: 'FAILED' },
    { status: 'SYNCED' },
    { status: 'DEDUPLICATED' },
  ]);
  assert.deepEqual(summary, {
    pending: 1,
    conflicts: 1,
    failed: 1,
    synced: 2,
    attentionCount: 3,
  });

  assert.equal(formatByteSize(1536), '1.5 KB');
  assert.equal(RESTORE_CONFIRMATION_PHRASE, 'RESTORE PRODUCTION DATA');
});

test('Migration 0028 defines encrypted backup storage, restore jobs, idempotency & conflict RPCs', () => {
  const sql = fs.readFileSync(
    path.join(REPO_ROOT, 'supabase/migrations/202612180028_cliniq_phase7_backup_restore_offline.sql'),
    'utf8',
  );

  assert.match(sql, /ALTER TABLE public\.backup_records/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.backup_policies/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.restore_jobs/);
  assert.match(sql, /'cliniq-backups'/);
  assert.match(sql, /uq_patients_client_idempotency/);
  assert.match(sql, /uq_appointments_client_idempotency/);
  assert.match(sql, /uq_soap_notes_client_idempotency/);
  assert.match(sql, /RESTORE PRODUCTION DATA/);
  assert.match(sql, /A newer clinical SOAP note was recorded in cloud EMR while offline/);

  for (const fn of ['upsert_backup_policy_atomic', 'sync_offline_operation_atomic']) {
    assert.match(sql, new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}.*FROM PUBLIC, anon`), `missing revoke on ${fn}`);
  }
  for (const svcFn of [
    'export_clinic_backup_snapshot_service',
    'restore_clinic_backup_snapshot_service',
  ]) {
    assert.match(sql, new RegExp(`REVOKE ALL ON FUNCTION public\\.${svcFn}.*FROM PUBLIC, anon, authenticated`), `service fn exposed: ${svcFn}`);
  }
});

test('Edge Function backup-manager enforces AES-256-GCM encryption, SHA-256 verification & safe rollback', () => {
  const fn = fs.readFileSync(path.join(REPO_ROOT, 'supabase/functions/backup-manager/index.ts'), 'utf8');
  assert.match(fn, /AES-GCM/);
  assert.match(fn, /PBKDF2/);
  assert.match(fn, /timingSafeEqualStr/);
  assert.match(fn, /PRE_RESTORE_SNAPSHOT/);
  assert.match(fn, /RESTORE PRODUCTION DATA/);
  assert.match(fn, /rollback_restore/);
  assert.match(fn, /authenticateStaffCaller\(req, svc, \["ADMIN"\]\)/);
});

test('Frontend wires IndexedDB offline store, auto-sync banner, conflict UI & Backup Center routes', () => {
  const api = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/lib/api.ts'), 'utf8');
  const store = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/lib/offlineStore.ts'), 'utf8');
  const router = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/lib/supabaseRouter.ts'), 'utf8');
  const syncMgr = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/components/common/RealtimeSyncManager.tsx'), 'utf8');
  const app = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/App.tsx'), 'utf8');

  assert.match(store, /indexedDB/);
  assert.match(api, /enqueueOfflineOperation/);
  assert.match(api, /readOfflineCache/);
  assert.match(router, /routeSupabasePhase7Request/);
  assert.match(syncMgr, /flushOfflineOutbox/);
  assert.match(syncMgr, /Offline Mode Active/);
  assert.match(app, /path="backups"/);
});
