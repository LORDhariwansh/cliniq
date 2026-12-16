# CLINIQ Conversion — Shared Supabase Free Migration Blueprint

> **Stage 1 Deliverable (`docs/SUPABASE_MIGRATION.md`)**  
> **Scope:** Schema preservation, Supabase Auth, Storage (`cliniq-documents`), Realtime sync, Edge Functions, Cron/free-tier validation, and zero-budget project provisioning.  
> **Status:** Planning blueprint — **no destructive migrations or project edits executed yet**.

---

## 1. Shared Pilot Architecture (Two Windows PCs -> One Supabase Free Project)

```
┌───────────────────────────┐              ┌───────────────────────────┐
│   RECEPTION WINDOWS PC    │              │     DOCTOR WINDOWS PC     │
│  CLINIQ Desktop (Tauri 2) │              │  CLINIQ Desktop (Tauri 2) │
│   User: reception@...     │              │    User: doctor@...       │
└─────────────┬─────────────┘              └─────────────┬─────────────┘
              │  HTTPS / WSS (@supabase/supabase-js)     │
              │  VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY
              └────────────────────┬─────────────────────┘
                                   ▼
                 ┌──────────────────────────────────┐
                 │      SUPABASE FREE PROJECT       │
                 │         Region: ap-south-1       │
                 ├──────────────────────────────────┤
                 │ • Postgres 17 + Strict RLS       │
                 │ • Supabase Auth (JWT per staff)  │
                 │ • Storage: cliniq-documents (pvt)│
                 │ • Realtime (Postgres Changes)    │
                 │ • Edge Functions (Meta + Gemini) │
                 └─────────────────┬────────────────┘
                                   │ HTTPS (Server Secrets Only)
                      ┌────────────┴────────────┐
                      ▼                         ▼
             Meta WhatsApp Cloud API      Google Gemini API
```

- **Connectivity Rule:** Internet is **mandatory** for clinical reads/writes, document downloads, and Realtime updates in this shared-DB pilot. The application must accurately show `Connected / Connecting / Synchronizing / Disconnected / Error` and never falsely report an offline save as persisted.

---

## 2. Existing Organization & Target Project Decision

From `supabase_mcp` (`list_projects` on `LORDhariwansh's Org` — Free Plan):
- **Active Project `1/2`:** `aivarsh` (`ref: xjysclusuypizuusfjbl`, `ap-south-1`, Postgres `17.12.0.002`) **already contains** `tenants`, `whatsapp_integrations`, `oauth_states`, `webhook_events`, `message_logs`, and `whatsapp_contacts`.
- **Paused Projects (`4`):** `meanifest11`, `Courier FMS`, `sales_order`, `iron-foundry-ott`.

**Migration Recommendation (Safe Non-Destructive Path):**
1. Provision a **clean second Free project** (e.g., `cliniq-pilot`, `ap-south-1` Mumbai — within the Free organization limit of 2 active projects), OR pause/archive `aivarsh` only if explicitly approved. Never run CLINIQ migrations blindly over `aivarsh`'s existing tables (`public.whatsapp_contacts` name conflict).

---

## 3. Supabase Free Plan Quotas & Hard Limits (Verified)

Checked against live Supabase documentation via `supabase_mcp` (`search_docs`):

| Resource | Free Plan Limit | Pilot Impact (1 Clinic, 2 PCs) | Guardrail Required |
|---|---|---|---|
| **Active Projects** | `2` active projects/org (`paused` doesn't count) | `1` slot left on org (`aivarsh` uses #1) | Allocate #2 strictly to `cliniq-pilot` |
| **Database Size** | `500 MB` per project | Plenty for years of text EMR/billing (`~20-50 MB/yr`) | Never store image/PDF bytea blobs inside Postgres |
| **Storage Size** | `1 GB` total across buckets | Clinical photos (~200-500 KB after WebP/JPEG compression) + A4 PDFs (~100 KB) = ~2,000+ visits | Enforce client-side compression + pre-upload quota warning |
| **Max Upload File Size** | `50 MB` global Free limit | Fits CLINIQ's `15 MB` max attachment/photo rule | Enforce `<= 10-15 MB` client check before upload |
| **Egress (Bandwidth)** | `5 GB` cached + `5 GB` uncached | 2 clinic PCs fetching thumbnails + PDFs fits easily | Fetch `300px` thumbnails by default; load full photo only on click |
| **Auth MAU** | `50,000 MAU` (`SSO` unavailable on Free) | Pilot uses 2–5 staff email/password accounts | Use email+password Auth; avoid paid SSO |
| **Realtime Connections** | `200` concurrent, `100` msg/sec, `2M` msg/mo, `1,024 KB` Postgres payload | 2 PCs use `2` connections (<1% of quota) | Subscribe strictly to `appointments`, `encounters`, `prescriptions`, `whatsapp_conversations` |
| **Edge Functions** | `500,000` invocations/month | ~50–500/day WhatsApp/Gemini calls (<5% of quota) | Track invocation errors; rate-limit webhook abuse |
| **Inactivity Auto-Pause** | Pauses after **7 days** of zero API traffic | Normal daily clinic hours prevent pause | Notify clinic before >7-day closure; keep health check visible |
| **Cron (`pg_cron` + `pg_net`)** | Supported on hosted Supabase Postgres | Needs runtime verification (`SELECT extname FROM pg_extension`) on new Free project | Verify extension activation in Stage 4; show UI warning if unavailable rather than claiming auto-reminders work |

---

## 4. Database Schema Migration Plan (`52` ORM Tables + `2` M2M Tables)

All existing tables and UUID primary keys (`id`), clinic tenant foreign keys (`clinic_id`), relationships, timestamps (`created_at`, `updated_at`), and `is_deleted` soft-delete conventions are **preserved**:

### 4.1 Schema Mapping & Additions Required for Supabase
1. **Preserve Core Tables (`100%` relationship & ID compatibility):**
   - Foundation: `clinics`, `clinic_settings`, `doctors`, `rooms`, `users`, `roles`, `permissions`, `user_roles`, `role_permissions`
   - Patients & Visits: `patients`, `patient_medical_histories`, `patient_attachments`, `appointments`, `doctor_schedules`, `clinic_holidays`
   - EMR & Rx: `encounters`, `examination_findings`, `diagnoses`, `body_map_annotations`, `clinical_photos`, `prescriptions`, `prescription_items`
   - Billing & Ops: `invoices`, `invoice_items`, `payments`, `patient_ledger`, `procedure_catalogues`, `treatment_packages`, `patient_packages`, `procedure_sessions`, `suppliers`, `medicines`, `inventory_batches`, `pharmacy_sales`, `pharmacy_sale_items`
   - WhatsApp AI & Comms: `whatsapp_contacts`, `whatsapp_conversations`, `whatsapp_messages`, `whatsapp_faqs`, `whatsapp_message_templates`, `whatsapp_webhook_events`, `whatsapp_ai_configs`, `patient_otps`, `notification_jobs`, `whatsapp_templates`, `patient_communication_consents`
   - Security & Audit: `audit_logs` (preserve `prevent_audit_log_mutation` + `trg_audit_logs_immutable` trigger!)
2. **Targeted Additions / Adaptations (Additive Only):**
   - Add `auth_user_id UUID UNIQUE REFERENCES auth.users(id)` onto `public.users` so Supabase Auth JWT `auth.uid()` resolves directly to `clinic_id` + `roles` + `permissions`.
   - Remove plaintext secret reliance in client-readable `whatsapp_ai_configs`: split secret columns (`whatsapp_access_token_override`, `whatsapp_app_secret_override`, `gemini_api_key_override`) out of any table with `SELECT` RLS policy for desktop clients (store secrets solely in Supabase Edge Function Secrets or a server-only table with `FALSE` client RLS).
   - Add `storage_bucket TEXT` and `storage_path TEXT` (keeping existing `file_path` nullable/compatible) on `patient_attachments`, `clinical_photos`, `prescriptions`, and `invoices`.
   - Add PostgreSQL **sequences/RPCs** for concurrency-safe numbering across 2 PCs:
     - `next_clinic_number(p_clinic_id, p_prefix, p_type)` (`PT-0001`, `APT-2026-0001`, `RX-2026-0001`, `INV-2026-0001`, `REC-2026-0001`)
     - `book_appointment_atomic(...)` (checks doctor schedule, holidays, & slot conflict under `SELECT ... FOR UPDATE` / exclusion constraint to block double-bookings between Reception PC & WhatsApp AI)
     - `finish_consultation_atomic(...)` (saves encounter, findings, diagnoses, prescription + items, updates appointment `COMPLETED`, and books follow-up atomically)
     - `create_invoice_and_payment_atomic(...)` & `dispense_pharmacy_sale_atomic(...)` & `record_procedure_session_atomic(...)`
   - **Vendor Tables (`vendor_users`, `clinic_installations`, `support_tickets`, `remote_support_sessions`):** Keep zero RLS read/write policy for clinic desktop users (or exclude from pilot desktop UI unless vendor auth is explicitly enabled via Edge Function).

---

## 5. Authentication Migration (FastAPI JWT -> Supabase Auth)

- **Staff Account Provisioning:**
  - Receptionist PC signs in via Supabase Auth (`reception@<clinic>`) mapped to `users` + `RECEPTIONIST` role.
  - Doctor PC signs in via Supabase Auth (`doctor@<clinic>`) mapped to `users` + `DOCTOR` (+ `ADMIN` if clinic owner) role.
  - Sign-out calls `supabase.auth.signOut()`, clearing tokens & Realtime sockets cleanly.
  - Existing `login_sessions` / `revoked_tokens` custom FastAPI revocation tables are superseded by Supabase Auth short-lived access tokens (`exp`) + refresh token rotation + `onAuthStateChange` session listener.

---

## 6. Private Storage Bucket Architecture (`cliniq-documents`)

- **Bucket:** `cliniq-documents` (`public = false`, `file_size_limit = 15728640` [15 MB], allowed MIME types `application/pdf`, `image/jpeg`, `image/png`, `image/webp`).
- **Logical Object Key Hierarchy:**
  ```text
  clinic/
    patients/
      {patient_id}/
        prescriptions/{rx_id}.pdf
        reports/{uuid}.{ext}
        documents/{uuid}.{ext}
        images/{photo_uuid}.{ext}
        images/{photo_uuid}_thumb.jpg
  ```
- **Quota Check Before Upload:** Before each upload, query an RPC `get_storage_usage_bytes()` (reading `storage.objects` size sum for the bucket) against the `1 GB` (`1,073,741,824` bytes) Free quota; reject or show a clear warning banner once >`900 MB` (or if file exceeds remaining space).
- **Downloads:** Use `supabase.storage.from('cliniq-documents').createSignedUrl(path, 60)` only after DB RLS confirms record access; never use `getPublicUrl()`.

---

## 7. Realtime Synchronization Plan

Subscribe inside `StatusContext` / feature hooks using a single multiplexed Supabase Realtime WebSocket channel per logged-in PC:
- Channel `cliniq-sync-{clinic_id}` subscribing to `postgres_changes` (`filter: clinic_id=eq.{clinic_id}`) on:
  1. `appointments` -> Triggers TanStack Query invalidation for Reception Queue, Doctor Home Queue, Appointments Calendar, Follow-ups.
  2. `patients` -> Refreshes patient search & Reception/Doctor profile drawers.
  3. `prescriptions` & `invoices` -> Notifies Reception when Doctor signs a prescription (`rx_ready`) and Doctor/Reception when payment posts.
  4. `whatsapp_conversations` / `whatsapp_messages` -> Updates Reception inbox when a patient replies or human handover triggers.
- **Realtime Safety Rule:** Realtime payloads are treated strictly as **invalidation triggers**, followed immediately by an RLS-enforced authenticated fetch (`select(...)`), avoiding untrusted client cache mutation and duplicate handling via deterministic React Query keys + `reconnected` visibility/online refetch.

---

## 8. Edge Functions Migration Plan (Replacing Always-On FastAPI)

| Edge Function Name | HTTP Auth Mode | Responsibility | Secrets Used |
|---|---|---|---|
| `whatsapp-webhook` | Public (`verify_jwt = false`, verified via Meta `verify_token` on `GET` & `X-Hub-Signature-256` HMAC on `POST`) | Receives Meta WhatsApp webhooks, deduplicates `whatsapp_webhook_events`, invokes booking state machine / Gemini / handover, sends reply via Meta Cloud API | `META_APP_SECRET`, `META_VERIFY_TOKEN`, `META_ACCESS_TOKEN`, `META_PHONE_NUMBER_ID`, `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY` |
| `whatsapp-send` | Authenticated Supabase JWT (`RECEPTIONIST` / `DOCTOR` / `ADMIN` checked inside function) | Sends staff replies, manual WhatsApp confirmations, Rx PDF link notifications, or announcements via Meta Cloud API and updates `whatsapp_messages` / `notification_jobs` | `META_ACCESS_TOKEN`, `META_PHONE_NUMBER_ID`, `SUPABASE_SERVICE_ROLE_KEY` |
| `ai-assistant` | Authenticated Supabase JWT (`DOCTOR` / `ADMIN`) *(optional / non-PHI admin/FAQ helper only)* | Runs non-PHI clinic configuration/FAQ helpers or sandbox simulation without ever exposing `GEMINI_API_KEY` to desktop client | `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY` |
| `reminder-worker` | Service-role / `pg_cron` secret header | Scans `notification_jobs` due within window (`24h`, `2h`, follow-ups), respects `patient_communication_consents` opt-out, sends approved Meta templates with retry/backoff | `META_ACCESS_TOKEN`, `META_PHONE_NUMBER_ID`, `SUPABASE_SERVICE_ROLE_KEY` |
| `staff-admin` | Authenticated Supabase JWT (`ADMIN` role verified via DB) | Allows Clinic Admin (Dr.) to create/deactivate Receptionist or Doctor accounts via `supabase.auth.admin.createUser()` securely without exposing `SERVICE_ROLE_KEY` to desktop | `SUPABASE_SERVICE_ROLE_KEY` |

> **Free-Plan Cron Fallback:** Before enabling automated reminders, test `pg_cron` + `pg_net` on the target Supabase Free project. If unavailable or quota-throttled, display an explicit UI badge ("Scheduled reminders require manual trigger / external cron on this Free plan") and expose a one-click **"Process Due Reminders Now"** trigger inside `ReceptionFollowups` / `WhatsAppAIAssistant`.
