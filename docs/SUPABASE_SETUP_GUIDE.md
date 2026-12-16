# CLINIQ – Supabase Cloud Setup & Operations Guide

## 1. Shared Pilot Project Details

- **Project Name:** `cliniq-pilot`
- **Project Reference (`project_id`):** `msylaywmeypgontlbfne`
- **Region:** `ap-south-1` (Mumbai — low latency for Indian clinic pilot)
- **Supabase API URL:** `https://msylaywmeypgontlbfne.supabase.co`
- **Frontend Publishable Key (`VITE_SUPABASE_ANON_KEY`):** `sb_publishable_ewL5-vK774KQL1raBnrNvw_wTn0YSgP`
- **Private Storage Bucket:** `cliniq-documents` (`public = false`, max 15 MB/file, MIME whitelist: PDF/JPEG/PNG/WebP)
- **Security Isolation:** `55 / 55` public tables have PostgreSQL Row Level Security (RLS) enabled; secret columns on `users`, `vendor_users`, and `whatsapp_ai_configs` are column-revoked from `anon` and `authenticated`.

> [!CAUTION]
> **Never place `SUPABASE_SERVICE_ROLE_KEY`, Meta Access Tokens, Meta App Secrets, or `GEMINI_API_KEY` inside `frontend/` or any built Windows installer.** Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` belong in `frontend/.env`.

---

## 2. Database Migrations Applied (Already Live on `msylaywmeypgontlbfne`)

All 7 versioned SQL migrations live in `supabase/migrations/`:
1. `202612160001_cliniq_core_schema.sql` — Extensions, 55 tenant-aware tables, triggers (`trg_audit_logs_immutable`), indexes.
2. `202612160002_cliniq_rls_and_storage.sql` — Role helpers (`get_my_clinic_id`, `has_role`, `has_permission`, `get_my_profile`), RLS policies for all 55 tables, private `cliniq-documents` bucket + folder/role policies (`clinic/patients/<uuid>/{images,prescriptions,documents,reports}/`).
3. `202612160003_cliniq_atomic_rpcs.sql` — Race-safe counters (`next_clinic_code`), `register_patient_atomic`, `get_doctor_available_slots`, `book_appointment_atomic` (prevents 2-PC double booking), `transition_appointment_status`, `finish_consultation_atomic`, `create_invoice_atomic`, `record_payment_atomic`, `record_procedure_session_atomic`, `dispense_pharmacy_sale_atomic`, `get_dashboard_stats`.
4. `202612160004_cliniq_seed_and_realtime.sql` — Initial clinic (`CLINIQ Dermatology & Hair Clinic`), 16 RBAC permissions, 4 roles (`ADMIN`, `DOCTOR`, `RECEPTIONIST`, `PHARMACIST`), Dr. Sarah Jenkins schedule, rooms, procedures, WhatsApp FAQs, and `supabase_realtime` publication across 9 core tables.
5. `202612160005_cliniq_helpers_and_catalog.sql` — `get_followup_queue`, `get_daily_billing_summary`, `get_inventory_alerts`, `assign_patient_package_atomic`, `get_whatsapp_ai_overview`, starter dermatology medicine catalogue + packages + WhatsApp message templates + Vendor Zero-Trust policies.
6. `202612160006_cliniq_doctor_settings_and_rx_rpc.sql` — Doctor clinic settings policies + atomic `create_prescription_atomic`.
7. `202612160007_cliniq_lock_secret_columns.sql` — Explicit column whitelists revoking `hashed_password`, `quick_pin_hash`, and secret override columns (`0` secret columns exposed).

---

## 3. Deploying Supabase Edge Functions (WhatsApp, Gemini & Staff Provisioning)

Five Edge Functions are authored in `supabase/functions/` with gateway JWT verification rules in `supabase/config.toml`:
- `staff-admin` (`verify_jwt = false` for initial 1-time empty-DB bootstrap; strictly JWT+Admin/Doctor verified once active users exist)
- `whatsapp-webhook` (`verify_jwt = false`, verifies Meta `X-Hub-Signature-256` HMAC-SHA256 & `hub.verify_token`)
- `whatsapp-send` (`verify_jwt = true`)
- `ai-assistant` (`verify_jwt = true`, sends only non-PHI clinic metadata & FAQs to Gemini)
- `reminder-worker` (`verify_jwt = true`, processes `PENDING`/`RETRY` WhatsApp notification jobs)

### Deploy via Supabase CLI
On a machine with Supabase CLI installed and logged in (`supabase login`):

```powershell
cd F:\AI-Varsh\cms
supabase link --project-ref msylaywmeypgontlbfne
supabase functions deploy staff-admin --no-verify-jwt
supabase functions deploy whatsapp-webhook --no-verify-jwt
supabase functions deploy whatsapp-send
supabase functions deploy ai-assistant
supabase functions deploy reminder-worker
```

### Set Server-Side Edge Function Secrets (Never in Frontend!)
```powershell
supabase secrets set `
  WHATSAPP_ACCESS_TOKEN="<your-meta-permanent-system-user-token>" `
  WHATSAPP_APP_SECRET="<your-meta-app-secret>" `
  WHATSAPP_VERIFY_TOKEN="AI_VARSH_WHATSAPP_2026" `
  WHATSAPP_PHONE_NUMBER_ID="<your-meta-phone-number-id>" `
  GEMINI_API_KEY="<your-gemini-api-key>"
```

After setting secrets, configure Meta App Dashboard → WhatsApp → Configuration:
- **Callback URL:** `https://msylaywmeypgontlbfne.supabase.co/functions/v1/whatsapp-webhook`
- **Verify Token:** Same value set in `WHATSAPP_VERIFY_TOKEN`.
- Subscribe to webhook field: `messages`.

---

## 4. Provisioning Receptionist & Doctor Accounts (Separate Logins)

Once `staff-admin` is deployed, create the initial pilot clinic logins (one Receptionist account and one Doctor account) using a one-time setup request while zero staff logins exist:

```powershell
$anon = "sb_publishable_ewL5-vK774KQL1raBnrNvw_wTn0YSgP"
$body = @{
  action = "bootstrap"
  clinic_id = "c1148049-f577-4e00-84bf-5a3a688b54e3"
  accounts = @(
    @{
      full_name = "Dr. Sarah Jenkins"
      email = "doctor@cliniq.local"
      username = "doctor"
      password = "<STRONG_DOCTOR_PASSWORD>"
      role = "DOCTOR"
    },
    @{
      full_name = "Priya Sharma"
      email = "reception@cliniq.local"
      username = "reception"
      password = "<STRONG_RECEPTION_PASSWORD>"
      role = "RECEPTIONIST"
    }
  )
} | ConvertTo-Json -Depth 5

Invoke-RestMethod -Method Post `
  -Uri "https://msylaywmeypgontlbfne.supabase.co/functions/v1/staff-admin" `
  -Headers @{ apikey = $anon; "Content-Type" = "application/json" } `
  -Body $body
```

Once those two accounts exist, the `bootstrap` action automatically locks itself (`403 Bootstrap locked`). Future receptionists or doctors are added from **Settings → Staff & Passwords** while signed in as a Doctor or Admin.

---

## 5. Free Plan Quota Guardrails (Zero-Budget Pilot)

- **Database:** 500 MB (text/clinical rows use < 5 MB initially).
- **Private Storage (`cliniq-documents`):** **1 GB**. `storageHelper.ts` strips EXIF/GPS metadata client-side, caps uploaded clinical photos at 2000px JPEG, generates 320px thumbnails, warns at **85%** usage, and blocks uploads above **98%**.
- **Scheduled Reminders (`pg_cron` + `pg_net`):** Both `pg_cron` (`1.6.4`) and `pg_net` (`0.20.4`) are enabled on `msylaywmeypgontlbfne`. However, automated cron schedules are not yet registered until `reminder-worker` is deployed; meanwhile staff can also trigger `Process Due Reminders` manually in **WhatsApp AI Assistant → Appointments & Reminders**.
