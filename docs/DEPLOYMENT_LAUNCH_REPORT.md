# CLINIQ — Multi-Clinic SaaS Production Launch & Readiness Report

**Status:** `BLOCKED — ACTION REQUIRED` (Core web app, database schema `0010`, central registry, BYOS onboarding wizard, Vercel `/api/*` control plane, and hardened Edge Functions are built and pushed to GitHub; live Vercel project provisioning returned `403 forbidden` on MCP project creation and Supabase Edge Function deployment requires Supabase CLI login/token.)

---

## 1. Architecture Summary

- **One Central Frontend & Control Plane (`frontend/`)**:
  - React 19 + TypeScript + Vite SPA built cleanly (`tsc && vite build`, `dist/`).
  - Central Serverless Control Plane routes (`frontend/api/`):
    - `/api/health` — Central SaaS, registry, Meta Embedded Signup, and webhook router readiness.
    - `/api/clinic-lookup` — Resolves non-secret clinic workspace (`supabase_project_url`, `supabase_publishable_key`) via `resolve_clinic_workspace` and validates BYOS Supabase HTTPS endpoints cleanly (rejects `service_role` / `sb_secret_` keys).
    - `/api/meta-embedded-signup` — Server-side OAuth code exchange and WABA webhook subscription handler (requires `META_APP_ID`, `META_APP_SECRET`, `META_CONFIG_ID`).
    - `/api/meta-webhook` — Central Meta Webhook Router verifying `X-Hub-Signature-256` HMAC-SHA256 in constant time, rejecting payloads > 256 KB, and forwarding verified events to each clinic's own Supabase webhook via `saas_webhook_routing`.
  - Dynamic Per-Clinic BYOS Workstation Binding (`frontend/src/lib/supabase.ts` + `/onboarding`): Allows workstations to resolve a clinic code or connect to an independent clinic Supabase project using ONLY public HTTPS URL + publishable/anon key.

- **Independent Per-Clinic Database & Edge Layer (`supabase/`)**:
  - Applied live to pilot project `msylaywmeypgontlbfne` (`ap-south-1`): migrations `0001`–`0010`.
  - **RLS Coverage:** 58 / 58 `public` tables have Row Level Security enabled (`saas_clinic_registry`, `saas_webhook_routing`, `saas_onboarding_events` restricted strictly to `is_vendor_user()`).
  - **Anon Isolation Verified:** Live HTTP requests with publishable key return `401 Unauthorized` on `users`, `saas_clinic_registry`, `enqueue_due_reminders`, and `get_dashboard_stats`, while `resolve_clinic_workspace('cliniq-pilot')` exposes non-PHI public routing fields only.
  - **Storage & Realtime:** Private bucket `cliniq-documents` (`public = false`) with 4 object policies; 9 Realtime tables; `pg_cron` 15-minute schedule `cliniq_reminder_worker_15m`.
  - **Hardened Edge Functions (`supabase/functions/`):** `whatsapp-webhook`, `whatsapp-send`, `reminder-worker`, `ai-assistant`, `staff-admin` sharing constant-time HMAC, E.164 normalization, PII redaction, and RBAC checks in `_shared/security.ts`. (`config.toml` updated so cron `x-cliniq-cron-secret` calls to `reminder-worker` are verified directly by constant-time secret comparison.)

---

## 2. Automated Verification Results

Executed after final source edits (`frontend/`):
- `npm run lint` (`tsc --noEmit`): **PASS**
- `npm test` (`node --test tests/*.test.mjs`): **5 / 5 PASS**
- `npm run build` (`tsc && vite build`): **PASS** (`2539` modules bundled)
- Existing `aivarsh` Vercel project (`prj_s2e9ssYbAIlE6Hcuqh3upIjr5rBr`): **Untouched**

---

## 3. Verified External Blockers & Required Manual Steps

### Blocker 1 — Create & Deploy Vercel Project (`cliniq`)
`vercel-plugin_vercel` (`team_pcrru4EyueCtNT048fZGtDru`) failed on `create_git_project` and `create_project` with:
`403 forbidden: You don't have permission to create the project` (and no local `VERCEL_TOKEN` or `vercel` CLI session exists on disk).

**How to unblock (choose one):**
1. **Vercel Dashboard (Recommended):** Open https://vercel.com/new -> import GitHub repo `LORDhariwansh/cliniq` -> set **Root Directory** to `frontend` -> add ONLY public env vars (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`) -> click **Deploy**.
2. **Vercel CLI:** Run `npx vercel login` then `npx vercel --cwd frontend --prod` and configure the env vars cleanly in Vercel Project Settings.
3. **Custom Domain Question:** Before adding any custom domain or altering external DNS for `aivarsh.in`, confirm whether you want `cliniq` on its generated `.vercel.app` URL or on a subdomain such as `cliniq.aivarsh.in`.

### Blocker 2 — Deploy All 5 Supabase Edge Functions & Configure Secrets
`supabase_mcp/deploy_edge_function` failed due to MCP tool schema serialization on `files`, and neither global `supabase` CLI nor `SUPABASE_ACCESS_TOKEN` is installed locally (`list_edge_functions` returned `[]`).

**Run on an authorized workstation with Supabase CLI installed:**
```powershell
supabase login
supabase link --project-ref msylaywmeypgontlbfne
supabase functions deploy whatsapp-webhook --project-ref msylaywmeypgontlbfne
supabase functions deploy whatsapp-send --project-ref msylaywmeypgontlbfne
supabase functions deploy reminder-worker --project-ref msylaywmeypgontlbfne
supabase functions deploy ai-assistant --project-ref msylaywmeypgontlbfne
supabase functions deploy staff-admin --project-ref msylaywmeypgontlbfne
```

**Set Supabase Edge Function Secrets & Cron Vault:**
- Edge secrets (`supabase secrets set`): `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `GEMINI_API_KEY`, `REMINDER_CRON_SECRET`, `CLINIQ_ROUTER_SECRET`.
- Supabase Vault (SQL Editor): store `REMINDER_CRON_SECRET` (matching Edge secret) and optionally `REMINDER_WORKER_URL`.

### Blocker 3 — Provision Initial Staff Accounts
`msylaywmeypgontlbfne` currently has `0` authenticated `auth.users` clinic staff linked. After deploying `staff-admin` (or via Supabase Dashboard -> Authentication -> Users + linking `public.users.auth_user_id`), create initial Doctor and Receptionist credentials and test two-workstation workflows end-to-end.

---

## 4. Backup & Plan Limits Disclosure
- **Supabase Free Plan:** Does not include continuous Point-in-Time Recovery (PITR). Daily automated platform backups apply within Free-tier retention limits; clinics should export critical invoices/records periodically from **Reports** and keep migration scripts versioned in Git.
