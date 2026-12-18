# CLINIQ by AI VARSH — Security & Row-Level Security (RLS) Reference

> **Scope:** Covers full cloud architecture (`0001`–`0028`), Supabase Auth, Postgres RLS, Private Storage, Edge Functions, AI/Telemedicine safeguards, and Indian DPDP Act readiness posture.
> **Note:** Implementation safeguards align with Indian healthcare & DPDP principles; formal regulatory certification requires an independent compliance assessment.

---

## 1. Multi-Tenant & Role-Based Isolation Model

### Tenant Isolation (`clinic_id = public.get_my_clinic_id()`)
- Every operational clinical, inventory, financial, AI, telemedicine, governance, and backup table carries `clinic_id UUID NOT NULL REFERENCES clinics(id)`.
- Row Level Security (`ENABLE ROW LEVEL SECURITY`) is enabled across all `21` newly added Phase 2–7 tables as well as all `69` baseline tables live in `msylaywmeypgontlbfne`.
- Browser and Tauri desktop builds only hold `VITE_SUPABASE_URL` and the public `VITE_SUPABASE_ANON_KEY` / publishable key (`isPublishableKeySafe()` blocks `service_role` JWTs and `sb_secret_` tokens).

### Role-Based Access Matrix
| Portal / Role | Access Scope |
|---|---|
| `ADMIN` (Clinic Owner) | Full clinic operations, branches, billing/GST/financials, staff provisioning (`staff-admin`), custom role permission matrix, append-only `audit_logs`, login history, encrypted backups & verified production restore. |
| `DOCTOR` | Appointments queue, EMR consultations, structured SOAP notes, allergies & history, `en`/`hi`/`mr` prescriptions & custom templates, lab orders/reviews, document scanning/OCR, AI Scribe (`DOCTOR`/`ADMIN` only), Telemedicine rooms, Pharmacy POS, Clinical & Doctor Performance reports. |
| `RECEPTIONIST` | Front-desk scheduling, Smart Queue/Waiting Room, registration, follow-ups, billing/GST invoices & credit notes, receipts, lab ordering/document uploads, WhatsApp operations inbox, loyalty enrollment & points redemption, telemedicine scheduling/links. |
| `PHARMACIST` | Dedicated `/pharmacist/*` portal: FEFO dispensing POS with expired-batch blocking, returns/restock, medicine catalogue & supplier ledger (`/pharmacist/inventory`), authorized sales reports. |
| `ACCOUNTANT` | Billing, GST invoices/credit notes, financial/P&L/GSTR reports, expense ledger, supplier ledger (`billing:read`, `billing:write`, `reports:read`, `pharmacy:read`, `patients:read`). |
| Custom Clinic Roles | Configurable via `ClinicGovernancePage.tsx` (`get_clinic_roles_and_permissions`, `upsert_custom_role_permissions_atomic`) against granular permission codes (`emr:read`, `emr:write`, `patients:write`, `billing:write`, etc.). |
| `PATIENT` (External) | Passwordless OTP (`WhatsApp` or `Email`, SMS disabled by design) issued cleanly via `public-portal` Edge Function, stored hashed (`SHA-256`) in `patient_portal_sessions` (no Postgres RLS bypass), scoped strictly to own `patient_id`. |
| `VENDOR` | SaaS registry & multi-clinic onboarding metadata (`saas_clinic_registry`) isolated strictly to `is_vendor_user()`. |

---

## 2. Database & RPC Security Discipline (`0023`–`0028`)

- **Least-Privilege Function Execution:** Every transactional `SECURITY DEFINER` RPC explicitly runs `SET search_path = public` and issues `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon`.
- **`service_role`-Only Functions:** Public portal, telemedicine token context, cron automation, and raw backup export/restore RPCs (`*_service`) revoke execute from `PUBLIC`, `anon`, and `authenticated`, granting execution solely to `service_role` inside Edge Functions.
- **Trigger Function Isolation:** Trigger functions (`trg_*`, `prevent_audit_log_mutation`, `sync_noshow_prediction_outcome`) revoke direct execution from `PUBLIC`, `anon`, and `authenticated`.
- **Immutable Audit History:** `trg_audit_logs_append_only` (`BEFORE UPDATE OR DELETE ON public.audit_logs`) raises SQLSTATE `42501`, guaranteeing append-only records across login sessions, `VIEW_CHART` reads, prescriptions, billing, branches, roles, AI scribe approvals, and restores.

---

## 3. Private Storage & Secrets Handling

| Resource | Visibility | Access Control |
|---|---|---|
| `cliniq-documents` | `public = false` | Staff RLS checks clinic & folder (`clinic/patients/<uuid>/<category>/<file>`). Patient portal fetches 120-second signed URLs generated server-side in `public-portal` after validating hashed session & matching `patient_id`. |
| `cliniq-backups` | `public = false` | Zero `anon`/`authenticated` storage policies — strictly `service_role` inside `backup-manager`. Snapshots are AES-256-GCM encrypted (`PBKDF2` derived per clinic) with plaintext `SHA-256` checksum verification. |
| Vault & Edge Secrets | Server-only | `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `GEMINI_API_KEY`, `BACKUP_ENCRYPTION_KEY`, `REMINDER_CRON_SECRET`, and `CLINIQ_ROUTER_SECRET` remain strictly in Supabase Vault / Deno Edge Secrets — never returned to browser clients. |

---

## 4. AI, Telemedicine & Offline Data Safety

- **AI Medical Documentation (`ai-clinical-scribe`):** Blocks execution unless `patient_consent_captured === true`. Redacts patient names, phone numbers, email addresses, Aadhaar (`12` digits), PAN, DOB hints, and `6`-digit PINs both client-side and server-side prior to calling Gemini. System instructions forbid independent diagnosis or prescribing; mandatory clinician verification gate (`approve_ai_doc_draft_atomic`) runs before applying to SOAP/EMR.
- **AI No-Show Prediction (`no_show_predictions`):** Uses strictly behavioral/scheduling attendance inputs (prior visits, prior no-shows, cancellations, advance lead days, confirmation state). Zero demographic or discriminatory fields are read or scored.
- **Telemedicine (`telemedicine_sessions`):** Peer-to-peer WebRTC media (`DTLS-SRTP`) signaled via Supabase Realtime Broadcast; external join tokens stored hashed (`SHA-256`); patient consent recorded before joining call (`record_telemedicine_patient_consent_service`).
- **Offline Mode (`offlineStore.ts` + `sync_offline_operation_atomic`):** Cached reads and offline queued mutations (`REGISTER_PATIENT_OFFLINE`, `BOOK_APPOINTMENT_OFFLINE`, `SAVE_SOAP_NOTE_OFFLINE`) enforce unique `client_idempotency_key` deduplication and compare `client_base_updated_at` against server timestamps so newer cloud EMR records are **never** silently overwritten.
