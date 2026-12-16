# CLINIQ Conversion — Complete Feature Inventory

> **Stage 1 Deliverable (`docs/FEATURE_INVENTORY.md`)**  
> Maps every existing module, screen, backend endpoint (`141` total), database table (`52` ORM + `2` join tables), and test coverage (`38` pytest tests), along with its exact **CLINIQ Supabase + Tauri 2 conversion plan**.

---

## 1. Roles & Portal Separation

Implemented in `backend/app/main.py` (`seed_initial_data`), `api/v1/auth.py`, `core/dependencies.py`, and `frontend/src/App.tsx`:

| Role / Portal | Login Route | Permissions Seeded | Desktop Role in CLINIQ Pilot |
|---|---|---|---|
| **ADMIN** (`admin`) | `/doctor/login` or `/reception/login` | `*` (all 16 permission codes) | Clinic Owner / Senior Dermatologist configuring settings & users |
| **DOCTOR** | `/doctor/login` (`/doctor/*`) | `patients:*`, `appointments:*`, `emr:*`, `prescriptions:*`, `procedures:*`, `billing:read`, `reports:read` | Doctor PC primary workflow |
| **RECEPTIONIST** (`reception`) | `/reception/login` (`/reception/*`) | `patients:*`, `appointments:*`, `billing:*` *(explicitly denied `emr:*`, `prescriptions:*` write, `pharmacy:*`, `admin:all`)* | Reception PC primary workflow |
| **PHARMACIST** | `/reception/login` or `/legacy/*` | `prescriptions:read`, `pharmacy:*`, `billing:*` | Optional/future staff role |
| **VENDOR (`SUPER_ADMIN` / `SUPPORT`)** | `/admin/login` (`/admin/*`) | Isolated `VendorUser` table; denied direct clinic PHI access (`403` in `get_current_user`) unless Clinic Admin approves a `RemoteSupportSession` | Out-of-scope for clinic PCs (keep isolated from standard clinic login) |

---

## 2. Complete Module-by-Module Inventory

### Module 1: Authentication & Session Security
- **Frontend:** `ReceptionLogin.tsx` (253 lines), `DoctorLogin.tsx` (320 lines), `AdminLogin.tsx` (264 lines), legacy `Login.tsx` (229 lines), `AuthContext.tsx` (253 lines).
- **Backend:** `api/v1/auth.py` (9 routes: password login, portal-specific logins rejecting wrong roles, loopback-only Quick PIN unlock, `/me`, `/logout`, vendor `/vendor/me` & `/vendor/logout`). `Account lockout` after `5` failed logins for `15` min. `LoginSession` & `RevokedToken` tables enforce JWT `jti` revocation.
- **Database Tables:** `users`, `roles`, `permissions`, `user_roles`, `role_permissions`, `login_sessions`, `revoked_tokens`.
- **CLINIQ Target:** Replace custom JWT/bcrypt verification with **Supabase Auth** (`signInWithPassword`, `signOut`, session refresh) paired with `users.auth_user_id` + RLS helper functions (`auth.uid()`, `public.current_clinic_id()`, `public.has_permission(...)`). Disable loopback Quick PIN backdoor on cloud-connected builds unless bound to OS lock/Supabase re-auth.

### Module 2: Reception Desk & Appointment Queue
- **Frontend:** `ReceptionDashboard.tsx` (777 lines), `Appointments.tsx` (702 lines), `Queue.tsx` (248 lines), `Reception.tsx` (1042 lines legacy), `ReceptionFollowups.tsx` (189 lines).
- **Features Verified:**
  - Live Today's Queue with token numbers (`#1`, `#2`…), status chips (`BOOKED`, `ARRIVED`/`WAITING`, `WITH_DOCTOR`, `COMPLETED`, `NO_SHOW`, `CANCELLED`), wait-time counter.
  - One-click Check-in / Send to Doctor / No-show / Walk-in immediate check-in.
  - Quick patient modal (mobile search + duplicate warning + instant registration + booking).
  - Real-time doctor slot availability calculation against `DoctorSchedule`, `ClinicHoliday`, and existing non-cancelled bookings.
  - Multi-doctor schedules (day-of-week, start/end, slot duration, max patients) & clinic holidays.
- **Backend:** `api/v1/appointments.py` (12 routes), `api/v1/dashboard.py` (1 route).
- **Database Tables:** `appointments`, `doctor_schedules`, `clinic_holidays`, `rooms`.
- **CLINIQ Target:** Preserve 100% of Reception UX; back queue queries with Postgres views/RPC + **Supabase Realtime** (`appointments` & `patients` table subscriptions) so Doctor PC sees checked-in patients immediately and Reception PC sees consultation completion live. Enforce atomic slot collision lock via DB unique/exclusion constraint or RPC transaction.

### Module 3: Patient Management, Duplicate Merge & Private Documents
- **Frontend:** `Patients.tsx` (1154 lines), `Documents.tsx` (384 lines).
- **Features Verified:**
  - Patient registration with clinic-scoped `PT-XXXX` ID, duplicate phone/name detection (`/check-duplicates`), and duplicate patient merge (`/merge`).
  - Dermatology medical history (`fitzpatrick_type`, `skin_type`, allergies, current medications, chronic conditions, previous treatments).
  - Patient attachments upload/list/authenticated download (`PDF`, `JPG`, `PNG`, `WEBP`, max 15 MB, magic-byte validated, `Content-Security-Policy: sandbox` download headers).
- **Backend:** `api/v1/patients.py` (10 routes).
- **Database Tables:** `patients`, `patient_medical_histories`, `patient_attachments`.
- **CLINIQ Target:** Move `patient_attachments` binary storage from local `./uploads/documents/{patient_id}/` into private Supabase Storage bucket **`cliniq-documents`** under `clinic/patients/{patient_id}/documents/` and `reports/`, checking quota before upload and serving via short-lived authenticated signed URLs. Expose `DocumentsPage` directly inside Reception and Doctor shells too (currently only on `/legacy/documents`).

### Module 4: Doctor Workspace & Dermatology EMR
- **Frontend:** `DoctorHome.tsx` (345 lines), `DoctorConsultation.tsx` (1105 lines), `Consultations.tsx` (804 lines legacy), `BodyMap.tsx`.
- **Features Verified:**
  - One-click **Start Consultation** loading patient profile, allergies, past encounters, past prescriptions, clinical photos, and medical history.
  - 1-click dermatology templates (`Acne Vulgaris`, `Melasma & Pigmentation`, `Atopic Dermatitis / Eczema`, `Alopecia`, `Tinea / Fungal Infection`, etc.) and diagnoses catalogue (`/templates`, `/diagnoses-catalogue`).
  - Structured SOAP documentation, `ExaminationFinding` (morphology, distribution, laterality, Fitzpatrick/lesion metrics), interactive `BodyMap` (`BodyMapAnnotation`), follow-up date calculation, and **Finish Consultation & Sign Rx** transitioning queue + auto-generating Rx + booking follow-up.
- **Backend:** `api/v1/consultations.py` (10 routes).
- **Database Tables:** `encounters`, `examination_findings`, `diagnoses`, `body_map_annotations`.
- **CLINIQ Target:** Persist atomic "Finish Consultation" workflow via Supabase RPC (`save_encounter_and_prescription`) + RLS (`DOCTOR`/`ADMIN` only for EMR tables — Reception explicitly blocked from reading clinical notes unless permitted summary). Sync completion status to Reception via Realtime.

### Module 5: Clinical Photography
- **Frontend:** `Photography.tsx` (575 lines) + inline photo panel inside `DoctorConsultation.tsx` (`AuthenticatedPhoto`).
- **Features Verified:**
  - Categorized photos (`BEFORE`, `AFTER`, `PROGRESS`, `DERMOSCOPY`), body area tags, clinical notes, separate clinical consent vs promotional consent booleans.
  - Magic-byte check, JPEG/PNG/WebP re-encoding via Pillow stripping EXIF/GPS metadata, auto-generated `300x300` thumbnail, soft-delete.
- **Backend:** `api/v1/photos.py` (5 routes).
- **Database Tables:** `clinical_photos`.
- **CLINIQ Target:** Strip EXIF/GPS client-side in Browser Canvas + generate WebP/JPEG thumbnail before uploading to `cliniq-documents` under `clinic/patients/{patient_id}/images/`. Restrict `clinical_photos` RLS & storage folder strictly to `DOCTOR`/`ADMIN` (or clinic-approved consent rules), never exposing public URLs.

### Module 6: Prescriptions & Print/PDF Generation
- **Frontend:** `Prescriptions.tsx` (702 lines) + Rx builder inside `DoctorConsultation.tsx`.
- **Features Verified:**
  - Quick medicine lookup, custom medicine items (`medicine_name`, `brand_name`, `dosage_form`, `strength`, `frequency`, `timing`, `duration`, `quantity`, `instructions`), investigations, general advice, follow-up days.
  - Branded A4 PDF generation (`RX-YYYY-XXXX.pdf`) with doctor MCI registration, patient details, medicine table, and bilingual English/Hindi warning footer.
- **Backend:** `api/v1/prescriptions.py` (8 routes), `services/pdf_generator.py` (`generate_prescription_pdf`).
- **Database Tables:** `prescriptions`, `prescription_items`.
- **CLINIQ Target:** Render/generate prescription PDF cleanly inside the Tauri/React client (supporting native Windows print & full UTF-8 Devanagari Hindi rendering) and upload the finalized PDF copy to `cliniq-documents/clinic/patients/{patient_id}/prescriptions/`. Reception receives read-only notice/download permission for finalized prescription PDFs if authorized.

### Module 7: Billing, Payments, Patient Ledger & Financial Reports
- **Frontend:** `ReceptionBilling.tsx` (490 lines), `Billing.tsx` (733 lines), `Reports.tsx` (185 lines).
- **Features Verified:**
  - Multi-line invoices (`CONSULTATION`, `PROCEDURE`, `PACKAGE`, `PHARMACY`), configurable GST/tax %, discounts, partial/split payments (`Cash`, `UPI`, `Card`), running `PatientLedger` (`DEBIT`/`CREDIT`), daily summary endpoint, CSV export, and A4 PDF invoice/receipt (`INV-YYYY-XXXX.pdf`).
- **Backend:** `api/v1/billing.py` (15 routes), `services/pdf_generator.py` (`generate_invoice_pdf`).
- **Database Tables:** `invoices`, `invoice_items`, `payments`, `patient_ledger`.
- **CLINIQ Target:** Implement invoice creation & payment recording as atomic Postgres RPCs (preventing race conditions or negative amount tampering); enforce RLS allowing `RECEPTIONIST` + `DOCTOR` + `ADMIN` authorized invoice/payment actions while separating full clinic profit analytics if restricted.

### Module 8: Cosmetic Procedures & Treatment Packages
- **Frontend:** `Procedures.tsx` (669 lines).
- **Features Verified:**
  - Procedure catalogue & pricing, package bundles with validity months & session totals, `PatientPackage` enrollment, `ProcedureSession` deduction & machine/aftercare logging.
- **Backend:** `api/v1/procedures.py` (7 routes).
- **Database Tables:** `procedure_catalogues`, `treatment_packages`, `patient_packages`, `procedure_sessions`.
- **CLINIQ Target:** Direct PostgREST + Postgres transaction RPC (`record_procedure_session`) ensuring sessions remaining cannot underflow below `0`.

### Module 9: Pharmacy & Inventory
- **Frontend:** `Inventory.tsx` (633 lines) *(currently routed at `/legacy/pharmacy`)*.
- **Features Verified:**
  - Supplier master, Medicine master (HSN code, GST, reorder level), `InventoryBatch` (batch #, expiry date, MRP, purchase rate, quantity), FEFO pharmacy dispensing sales, low-stock & near-expiry alerts.
- **Backend:** `api/v1/inventory.py` (8 routes).
- **Database Tables:** `suppliers`, `medicines`, `inventory_batches`, `pharmacy_sales`, `pharmacy_sale_items`.
- **CLINIQ Target:** Direct PostgREST + atomic RPC (`dispense_pharmacy_sale`) deducting batch stock inside DB transaction; check RLS access for `PHARMACIST`/`ADMIN`/`DOCTOR`.

### Module 10: WhatsApp Cloud API, Gemini AI Receptionist & Notifications
- **Frontend:** `WhatsAppAIAssistant.tsx` (1560 lines — Overview, Live Inbox, WhatsApp Config, AI Config, Appointments & Reminders, FAQ Management), `ReceptionWhatsApp.tsx` (238 lines), `Messages.tsx` (408 lines).
- **Features Verified:**
  - Official Meta WhatsApp Cloud API (`v21.0`) webhook verification (`GET`), HMAC-SHA256 signature verification (`POST`), duplicate event deduplication (`WhatsAppWebhookEvent`), delivery/read status tracking, interactive buttons & lists.
  - Multi-turn appointment booking state machine (`GREETING` through `CONFIRMED` + `Token #` receipt, duplicate booking prevention, self-recovery `"Menu"` wake keyword) + optional Google Gemini Interactions API tool calling (`gemini-3.5-flash-lite`) + OTP-verified check/reschedule/cancel + emergency detection + human receptionist handover + dynamic CMS FAQs + reminder scheduler (`24h`, `2h`, follow-ups).
- **Backend:** `api/v1/whatsapp_ai.py` (22 routes), `api/v1/notifications.py` (10 routes), 9 service modules under `app/services/whatsapp_ai/`.
- **Database Tables:** `whatsapp_contacts`, `whatsapp_conversations`, `whatsapp_messages`, `whatsapp_faqs`, `whatsapp_message_templates`, `whatsapp_webhook_events`, `whatsapp_ai_configs`, `patient_otps`, `notification_jobs`, `whatsapp_templates`, `patient_communication_consents`.
- **CLINIQ Target:** Port `webhook`, `outbound sender`, `Gemini proxy` (no clinical PHI/attachments sent), and `reminder processor` cleanly to **Supabase Edge Functions** (`Deno` TypeScript). Store Meta & Gemini secrets strictly in Supabase Edge Function Secrets (never in `whatsapp_ai_configs` readable by desktop clients!).

### Module 11: Settings, Audit, Backups & Vendor Admin
- **Frontend:** `Settings.tsx` (920 lines), `/admin/*` pages (`AdminOverview`, `AdminClinics`, `AdminMonitoring`, `AdminTickets`, `AdminSupport`, `AdminUsers`).
- **Backend:** `api/v1/clinic.py` (8 routes), `users.py` (3 routes), `backup.py` (3 routes), `admin.py` (9 routes), `health.py` (1 route).
- **Database Tables:** `clinics`, `clinic_settings`, `doctors`, `audit_logs` (PostgreSQL `BEFORE UPDATE OR DELETE` immutability trigger!), `backup_records`, `vendor_users`, `clinic_installations`, `support_tickets`, `remote_support_sessions`.
- **CLINIQ Target:** Retain `clinic`, `clinic_settings`, `doctors`, and append-only `audit_logs` in Supabase; move admin clinic data export to JSON/CSV download in desktop client; gate vendor tables behind dedicated internal vendor claim/Edge Function rather than exposing in normal clinic PCs.

---

## 3. Existing Test Suite Summary

All `8` pytest files in `backend/tests/` (`38` tests total) were observed passing (`38 passed in 45.27s`) against local PostgreSQL `ponytail_cms_test`:
- `test_health_and_auth.py` (`7` tests)
- `test_users_and_clinic.py` (`3` tests)
- `test_patients_and_appointments.py` (`3` tests)
- `test_emr_and_prescriptions.py` (`4` tests)
- `test_billing_and_operations.py` (`4` tests)
- `test_clinical_workflow_e2e.py` (`1` E2E test)
- `test_security_audit_fixes.py` (`8` security regression tests covering `15` Red Team vectors)
- `test_whatsapp_ai_receptionist.py` (`8` WhatsApp AI & OTP/handover/HMAC/dedup tests)

When migrating to Supabase + Tauri 2, these scenarios must be mirrored in the two-PC validation suite (`TEST 1` through `TEST 9`: Supabase Auth, RLS, Realtime sync, Private Storage, Internet disconnect recovery, Edge Function webhook/WhatsApp, and Windows installer verification).
