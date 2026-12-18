# CLINIQ by AI VARSH — Production Deployment Guide

This guide covers full production deployment for **CLINIQ** (React/Vite Web + Vercel Serverless Control Plane + Supabase PostgreSQL & Edge Functions + Tauri 2 Windows Desktop).

---

## 1. Prerequisites

- Node.js `20+` and npm
- Supabase CLI (`npm i -g supabase` or official installer) authenticated with `supabase login`
- Vercel project linked to `frontend/` (or Vercel CLI)
- *(For Windows Desktop builds only)*: Rust toolchain (`rustup`, `cargo`), MSVC Build Tools, WebView2 runtime

---

## 2. Database Migrations (`supabase/`)

Migrations `0001`–`0028` (33 entries ending at `202612180028`) are **applied live** on target project `msylaywmeypgontlbfne` (`ap-south-1`, `database_schema_version = 0028`, `90 / 90` public tables with RLS enabled).

For a fresh clinic database or future migration, note that Supabase CLI `3.x` targets `--local` by default, so always pass `--remote`:

```powershell
npx supabase link --project-ref msylaywmeypgontlbfne
npx supabase db push --remote
```

*(Note: When prior baseline migrations were pushed via `supabase_mcp` with server timestamps, apply targeted incremental SQL files cleanly with `npx supabase db query --remote --yes --file <migration.sql>` and record versions in `supabase_migrations.schema_migrations` so existing baseline migrations are never re-run out of order.)*

Phase 2–7 migrations applied in this release:
- `202612180023_cliniq_phase2_clinical_rx_labs.sql` — SOAP Notes, Normalized Allergies, Custom Rx Templates, Labs & Security Advisor hardening
- `202612180024_cliniq_phase3_pharmacy_gst_suppliers_finance.sql` — Suppliers, Medicine Catalogue, Pharmacy POS/Returns, HSN/CGST/SGST/IGST Invoicing, Expenses & Financial Reports
- `202612180025_cliniq_phase4_booking_portal_documents.sql` — Document OCR Indexing, Public Booking Slots, WhatsApp/Email OTP & Patient Portal Sessions
- `202612180026_cliniq_phase5_branches_loyalty_staff_audit_analytics.sql` — Multi-Branch, Loyalty/Memberships, Doctor Performance RPC, `ACCOUNTANT` Role, Custom Roles/Permissions, `login_sessions` RLS & Append-Only Audit Trigger
- `202612180027_cliniq_phase6_ai_noshow_telemedicine_whatsapp.sql` — AI Documentation Drafts, AI No-Show Predictions, Telemedicine Sessions & WhatsApp Automation Rules
- `202612180028_cliniq_phase7_backup_restore_offline.sql` — Backup Policies, `cliniq-backups` Storage Bucket, Atomic Verified Restore/Rollback & Offline Deduplication/Conflict RPC

---

## 3. Supabase Edge Functions & Secrets

All `8` Edge Functions are **deployed and ACTIVE** on `msylaywmeypgontlbfne` (`whatsapp-webhook`, `whatsapp-send`, `reminder-worker`, `ai-assistant`, `staff-admin`, `public-portal`, `ai-clinical-scribe`, `backup-manager`) with JWT settings enforced from `supabase/config.toml` and `BACKUP_ENCRYPTION_KEY` configured. To redeploy after future edits:

```powershell
npx supabase functions deploy whatsapp-webhook --project-ref msylaywmeypgontlbfne
npx supabase functions deploy whatsapp-send --project-ref msylaywmeypgontlbfne
npx supabase functions deploy reminder-worker --project-ref msylaywmeypgontlbfne
npx supabase functions deploy ai-assistant --project-ref msylaywmeypgontlbfne
npx supabase functions deploy staff-admin --project-ref msylaywmeypgontlbfne
npx supabase functions deploy public-portal --project-ref msylaywmeypgontlbfne
npx supabase functions deploy ai-clinical-scribe --project-ref msylaywmeypgontlbfne
npx supabase functions deploy backup-manager --project-ref msylaywmeypgontlbfne
```

Configure Edge Function secrets (`supabase secrets set --project-ref msylaywmeypgontlbfne`):
- `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`
- `GEMINI_API_KEY` *(also configurable per-clinic inside Supabase Vault)*
- `REMINDER_CRON_SECRET` / `CLINIQ_INTERNAL_SECRET`
- `CLINIQ_ROUTER_SECRET` *(for Vercel central Meta webhook forwarding)*
- `BACKUP_ENCRYPTION_KEY` *(strong 32+ char CSPRNG secret for `backup-manager` AES-256-GCM snapshots)*
- `APP_PUBLIC_URL` *(production frontend HTTPS origin for check-in, feedback, portal, and telemedicine links)*
- `ALLOWED_ORIGINS` *(comma-separated allowed origins for strict CORS)*

---

## 4. Scheduled Jobs (`pg_cron`) & Auth Hardening

1. **Auth Dashboard Security *(Operator Action Required)*:** In Supabase Dashboard -> Authentication -> Settings, enable **Leaked Password Protection (`auth_leaked_password_protection`)**.
2. **Scheduled Cloud Backups (`pg_cron` — Active on `msylaywmeypgontlbfne`):** `cliniq_daily_cloud_backup` (`30 20 * * *`, 02:00 AM IST daily) calls `public.dispatch_daily_backups_via_cron()`, which reads `REMINDER_CRON_SECRET` from Supabase Vault and invokes `backup-manager` (`{"action":"run_scheduled_backups"}`). Reference setup SQL:
   ```sql
   SELECT cron.schedule(
     'cliniq_daily_cloud_backup',
     '30 20 * * *', -- 02:00 AM IST daily
     'SELECT public.dispatch_daily_backups_via_cron();'
   );
   ```
3. **24/7 Reminder & WhatsApp Worker (`pg_cron` — Active on `msylaywmeypgontlbfne`):** `cliniq_reminder_worker_15m` (`*/2 * * * *`) executes `public.dispatch_reminders_via_cron()` targeting `https://msylaywmeypgontlbfne.supabase.co/functions/v1/reminder-worker`.

---

## 5. Frontend Web Deployment (Vercel)

- Root Directory: `frontend`
- Build Command: `npm run build` (`tsc && vite build`)
- Output Directory: `dist`
- Environment Variables (Public client keys only — **never** put `SUPABASE_SERVICE_ROLE_KEY` in `VITE_*`):
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_ANON_KEY` *(or `VITE_SUPABASE_PUBLISHABLE_KEY`)*
  - Server-side Vercel API routes (`frontend/api/*`): `CLINIQ_CENTRAL_SUPABASE_URL`, `CLINIQ_CENTRAL_SERVICE_ROLE_KEY`, `META_APP_ID`, `META_APP_SECRET`, `META_CONFIG_ID`, `CLINIQ_ROUTER_SECRET`

---

## 6. Windows Desktop Build (Tauri 2)

On a Windows workstation with Rust & WebView2 installed:

```powershell
cd frontend
npm install
npm run build
npx tauri build
```

Verify the generated NSIS installer (`frontend/src-tauri/target/release/bundle/nsis/`) contains zero service-role keys before distribution.
