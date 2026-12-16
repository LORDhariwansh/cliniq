# CLINIQ Conversion — Comprehensive Security Review

> **Stage 1 Deliverable (`docs/SECURITY_REVIEW.md`)**  
> Combines verified baseline posture from `FINAL_PRODUCTION_READINESS.md` with **new cloud, RLS, Supabase Auth, Private Storage, Edge Function, and Windows desktop threat analysis** for the 2-PC CLINIQ pilot.

---

## 1. Current Baseline Security Posture (`backend/` + `frontend/`)

Earlier Red Team -> Blue Team -> Re-Attack verification (`FINAL_PRODUCTION_READINESS.md`) confirmed:
- **17 / 17 Application-Layer Vulnerabilities Remediated & Verified (`38 / 38` pytest tests passing):**
  - Eliminated unauthenticated `/static` upload exposure (`photos` & `attachments` served via authenticated endpoints with `ensure_safe_upload_path` + `Content-Security-Policy: sandbox` + `X-Content-Type-Options: nosniff`).
  - Added clinic tenant ownership validators (`verify_clinic_patient`, `verify_clinic_doctor`, `verify_clinic_encounter`, `verify_clinic_prescription`, etc.) stopping cross-clinic IDORs.
  - Enforced Pillow re-encoding on all clinical photos to strip EXIF/GPS metadata.
  - Locked WhatsApp webhook `POST` with mandatory `X-Hub-Signature-256` HMAC verification resolved strictly by `phone_number_id`, plus prompt-injection guards & locked patient booking phone inside `GeminiAIService`.
  - Enforced PostgreSQL trigger `trg_audit_logs_immutable` (`BEFORE UPDATE OR DELETE`) preserving append-only audit logs.
- **5 Baseline Local Deployment Blockers (`DEP-01`..`DEP-05`) Superseded / Addressed by Cloud Migration:**
  - `DEP-01` (local Postgres `--auth=trust`) & `DEP-04` (plaintext HTTP over clinic LAN) are **eliminated** by migrating to Supabase PostgreSQL over TLS (`HTTPS`/`WSS`).
  - `DEP-02` (default `admin123` / `reception123` / PIN `1234`), `DEP-03` (shared `.env` keys), and `DEP-05` (Tauri Windows build verification) remain **critical checklist items** for the new Supabase + Tauri 2 build.

---

## 2. New Threat Model for Cloud Supabase + Dual Windows Desktop Pilot

Moving from localhost FastAPI to two Windows desktop binaries talking directly to Supabase introduces new attack surfaces that **must** be enforced server-side before pilot go-live:

| ID | Risk Area | Severity | Root Threat if Unaddressed | Mandatory CLINIQ Control |
|---|---|---|---|---|
| **SEC-01** | Missing or Permissive Supabase RLS | **Critical** | With `VITE_SUPABASE_URL` & `VITE_SUPABASE_ANON_KEY` bundled in the desktop app, anyone extracting the anon key can query PostgREST directly. Without strict RLS on all `52+` tables, an unauthenticated or Reception user could read/modify Doctor clinical notes, prescriptions, or other tenants' records. | **Enable `ALTER TABLE ... ENABLE ROW LEVEL SECURITY`** on **every** `public.*` table + deny-all default + role-based policies using `auth.uid()` mapped via `SECURITY DEFINER` helpers (`public.get_my_clinic_id()`, `public.has_permission(text)`). Verify anon (`auth.uid() IS NULL`) receives **zero rows** on every clinical table. |
| **SEC-02** | `SUPABASE_SERVICE_ROLE_KEY` Exposure in Desktop App / Installer | **Critical** | Bundling the service-role key anywhere in `frontend/`, `VITE_*` env vars, or Rust `src-tauri/` completely bypasses all RLS and exposes the entire database & storage bucket. | Strictly restrict frontend/Tauri `.env` to `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. Add CI/build verification check grepping `dist/` and compiled Tauri binary for `service_role` or secret strings before shipping `CLINIQ_Installer_x64.exe`. Store `SUPABASE_SERVICE_ROLE_KEY` exclusively in Supabase Edge Function Secrets. |
| **SEC-03** | Private Storage Leakage (`cliniq-documents`) | **High** | Making the storage bucket public or guessing predictable paths leaks patient clinical photographs, medical PDFs, and tax invoices on public internet URLs. | Create **`cliniq-documents`** with **`public = false`**, folder isolation `clinic/patients/{patient_id}/...`, and `storage.objects` RLS policies checking authenticated clinic membership & role (`DOCTOR`/`ADMIN` for `/images/`, `RECEPTIONIST` permitted only `/documents/`, `/reports/`, `/prescriptions/`). Serve downloads via **60-second signed URLs** only. Enforce client magic-byte/MIME validation + Canvas EXIF/GPS strip before upload. |
| **SEC-04** | Secret Leakage (`META_ACCESS_TOKEN`, `META_APP_SECRET`, `GEMINI_API_KEY`) in Postgres Config Table | **High** | Currently `whatsapp_ai_configs` stores encrypted overrides on the same DB row returned via admin config workflows. If `whatsapp_ai_configs` has a `SELECT` RLS policy for desktop users, secrets or ciphertexts must **never** be exposed to the desktop binary or anon key. | Move all third-party API secrets exclusively to **Supabase Edge Function Secrets** (`Deno.env.get(...)`). Keep only safe display/non-secret metadata (`phone_number_id`, `gemini_model`, `ai_enabled`, masked `configured: true/false`) in client-readable tables. |
| **SEC-05** | Shared Logins / Quick PIN Escalation on Cloud Terminals | **High** | Currently `/auth/quick-pin-login` checks loopback IP (`127.0.0.1`) and seeds weak PINs (`1234`, `0000`). On a cloud database accessed by 2 separate PCs, PIN-switching weakens per-staff accountability and audit trails. | Enforce **separate individual Supabase Auth accounts** (unique email + strong password) for Reception PC vs Doctor PC. Disable passwordless Quick PIN escalation for cloud sessions. Configure Supabase Auth session lifetime & explicit sign-out (`supabase.auth.signOut()`). |
| **SEC-06** | Race Conditions & Client Price/Ledger Tampering | **High** | If Billing, Pharmacy Dispensing, Package Deduction, or Appointment Booking perform client-side `INSERT`/`UPDATE` math (`total_amount`, `balance_amount`, `current_stock`), a modified client could forge `Rs. 0` invoices or double-book slots. | Wrap Invoice/Payment creation, Package session deduction, Pharmacy sale stock deduction, and Appointment booking inside **atomic PostgreSQL RPCs (`SECURITY DEFINER` with internal `auth.uid()` permission check)** that compute totals from server catalogue prices, validate `amount > 0`, and check slot/stock locks inside `SERIALIZABLE`/`FOR UPDATE` transactions. |
| **SEC-07** | Patient PHI Exposure to Google Gemini API | **High** | Sending medical notes, diagnoses, clinical photos, attachments, or full patient histories to external LLMs violates clinic privacy expectations (`"Do not upload files containing patient information to Gemini"`). | Keep Clinical Photography, EMR Notes, Encounters, Diagnoses, Prescriptions, and Attachments **100% isolated from Gemini**. Only invoke Gemini inside the server-side `whatsapp-webhook` / `ai-assistant` Edge Function for conversational scheduling/FAQ intents using minimal sanitized text & non-PHI clinic slot data. |
| **SEC-08** | Forged WhatsApp Webhooks | **Critical** | Public Edge Function webhook URL could be spoofed by attackers to inject fake messages or cancel appointments. | Enforce mandatory **Meta `X-Hub-Signature-256` HMAC-SHA256 verification** using constant-time crypto comparison inside the `whatsapp-webhook` Edge Function (`401`/`403` on missing/invalid signature), plus duplicate `event_id` idempotency and OTP verification for appointment view/reschedule/cancel. |
| **SEC-09** | Audit Log Integrity & Non-Repudiation | **Medium** | Reception or compromised accounts deleting/editing `audit_logs`. | Preserve Postgres `trg_audit_logs_immutable` trigger (`BEFORE UPDATE OR DELETE`) + allow `INSERT` only through trusted server functions/triggers (`auth.uid()` recorded automatically via `COALESCE(auth.uid(), ...)`), with `SELECT` restricted to Clinic `ADMIN`/Doctor owner. |
| **SEC-10** | Windows Desktop Binary & Local WebView Cache | **Medium** | Default `tauri.conf.json` allows `unsafe-inline` styles or external font origins; unauthenticated local browser/WebView cache could retain PDF blobs or Supabase session tokens after logout. | Restrict Tauri CSP strictly (`default-src 'self'`, `connect-src 'self' https://<ref>.supabase.co wss://<ref>.supabase.co`, `object-src 'none'`), keep Rust `main.rs` free of shell/filesystem backdoors, revoke blob URLs promptly after PDF print/view, and clear local state cleanly on sign-out. |

---

## 3. Role-Based Access Control Matrix (Supabase RLS Target)

| Table Group | `RECEPTIONIST` | `DOCTOR` | `ADMIN` (Clinic Owner) | `anon` (Unauthenticated) |
|---|---|---|---|---|
| `clinics`, `clinic_settings`, `doctors`, `rooms`, `doctor_schedules`, `clinic_holidays` | `SELECT` (own clinic) | `SELECT` (own clinic) | `SELECT`, `INSERT`, `UPDATE` (own clinic) | **DENY** |
| `users`, `roles`, `permissions`, `user_roles` | `SELECT` own profile (`auth_user_id = auth.uid()`) | `SELECT` clinic staff summary | Full clinic user management (`staff-admin` Edge Fn + RLS) | **DENY** |
| `patients`, `patient_medical_histories` | `SELECT`, `INSERT`, `UPDATE` (`patients`) + view medical history summary as permitted | Full `SELECT`, `INSERT`, `UPDATE` (own clinic) | Full clinic access | **DENY** |
| `appointments` | `SELECT`, `INSERT`, `UPDATE` (via booking/status RPC) | `SELECT`, `INSERT`, `UPDATE` | Full clinic access | **DENY** |
| `encounters`, `examination_findings`, `diagnoses`, `body_map_annotations` | **DENY Clinical Notes** *(or status-only boolean view)* | Full `SELECT`, `INSERT`, `UPDATE` | Full clinic access | **DENY** |
| `clinical_photos` (+ `/images/` storage folder) | **DENY** *(strict clinical privacy unless clinic explicitly enables)* | Full `SELECT`, `INSERT`, `UPDATE` | Full clinic access | **DENY** |
| `prescriptions`, `prescription_items` (+ `/prescriptions/` PDFs) | `SELECT` finalized metadata & PDF download *(no clinical note edits)* | Full `SELECT`, `INSERT`, `UPDATE` | Full clinic access | **DENY** |
| `patient_attachments` (+ `/documents/`, `/reports/`) | `SELECT`, `INSERT` (upload/view reception documents) | `SELECT`, `INSERT`, `UPDATE` | Full clinic access | **DENY** |
| `invoices`, `invoice_items`, `payments`, `patient_ledger` | `SELECT`, `INSERT` via Billing RPC | `SELECT`, `INSERT` via Billing RPC | Full clinic access (including analytics) | **DENY** |
| `procedure_*`, `patient_packages`, `medicines`, `inventory_*`, `pharmacy_*` | View catalogue/medicines for billing; no stock adjustment | Full procedure clinical records | Full clinic access | **DENY** |
| `whatsapp_conversations`, `whatsapp_messages`, `whatsapp_faqs`, `notification_jobs` | `SELECT`, reply/handover via Edge Function | `SELECT`, reply/handover via Edge Function | Full clinic WhatsApp config & FAQ management | **DENY** |
| `whatsapp_secrets` *(server-only)* / `whatsapp_webhook_events` | **DENY** | **DENY** | **DENY** *(Edge Functions `service_role` only)* | **DENY** |
| `audit_logs` | `INSERT` via trigger/RPC only (`NO SELECT/UPDATE/DELETE`) | `INSERT` + own clinic read if permitted | `SELECT` + `INSERT` via trigger (`UPDATE`/`DELETE` blocked by DB trigger) | **DENY** |

---

## 4. Required Stage 12 Verification Checklist

Before declaring the CLINIQ Windows installer production/pilot-ready, all **9 tests** in Section 16 of the Master Conversion Prompt must pass on real separated Reception & Doctor Windows machines (and automated checks):
1. Two-PC fresh installer check (`CLINIQ_Installer_x64.exe` -> single shared Supabase project).
2. Independent auth check (`Reception` blocked from EMR/photos/admin settings via direct PostgREST `curl` check, not just UI hiding).
3. Shared patient create/update visibility across both PCs.
4. Real-time appointment status round-trip (`Reception` books -> `Doctor` sees -> `Doctor` marks `With Doctor` / `Completed` -> `Reception` updates).
5. Private document PDF upload (`Reception`) -> signed download (`Doctor`) + unauthenticated public URL fails (`400`/`403`).
6. Prescription PDF generation (`Doctor`) -> storage save + authorized Reception download + clean Hindi/English rendering.
7. Network disconnection drill (unplug/disable Wi-Fi -> banner shifts to `Disconnected`, failed write throws honest error toast, reconnect auto-refreshes queries).
8. End-to-end WhatsApp webhook `GET` verification, signed `POST`, dedup, delivery tracking, and failure logging via Edge Functions.
9. Static binary/bundle scan verifying zero `SUPABASE_SERVICE_ROLE_KEY`, Meta tokens, or Gemini keys inside `dist/` or `CLINIQ_Installer_x64.exe`.
