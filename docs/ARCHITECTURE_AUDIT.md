# CLINIQ Conversion — Repository Architecture Audit

> **Stage 1 Deliverable (`docs/ARCHITECTURE_AUDIT.md`)**  
> **Inspected Baseline:** Commit `154e43f` on branch `main` (`F:\AI-Varsh\cms`)  
> **Scope:** Source code, database migrations, Tauri shell, local Windows toolchain, and live Supabase organization status — audited prior to any destructive migrations or code edits.

---

## 1. Executive Summary

The existing **Ponytail Dermatology Clinic Management System** is a complete, database-backed, offline-first monolithic application consisting of:
- A **React 19 + TypeScript + Vite 6 + Tailwind CSS 3** web frontend (`33` pages + `7` layout shells) wrapped in an initial **Tauri 2** Rust shell (`frontend/src-tauri/`).
- A **Python 3.14 + FastAPI 0.141.1** REST backend exposing **141 endpoints across 17 API routers**, backed by **SQLAlchemy 2.0.51** and **Alembic 1.18.5** managing **52 ORM model classes (+ 2 M2M association tables = 54 PostgreSQL tables)** on a local PostgreSQL `18.4` cluster (`port 5433`).
- Integrated modules for **Official Meta WhatsApp Business Cloud API (`v21.0`)**, **Google Gemini Interactions API (`google-genai`)**, **ReportLab PDF generation** (A4 prescriptions and invoices), **Pillow image sanitization** (EXIF/GPS stripping + thumbnails), **Fernet-encrypted database fields & ZIP backups**, and an **asyncio background reminder loop** running inside FastAPI lifespan.

Converting this system into **CLINIQ – Clinic Management System** for a **zero-budget two-PC pilot (1 Reception PC + 1 Doctor PC sharing one Supabase Free project)** is very feasible without rewriting working UI workflows, **provided we solve four structural gaps identified in this audit**:
1. **Desktop-to-Cloud Architecture Shift:** The current frontend communicates exclusively with local FastAPI at `/api/v1/*` (`frontend/src/lib/api.ts`, proxied in `vite.config.ts`). Two separate PCs cannot share local PostgreSQL on `127.0.0.1:5433` or local `./uploads/` disk folders. Data, auth, files, and realtime events must move to **one shared Supabase Free project**.
2. **Backend Execution Split (FastAPI vs Supabase):** Supabase Free Edge Functions run Deno (TypeScript/WASM), **not** a persistent Python FastAPI server. Business logic must be explicitly partitioned across: Supabase PostgREST + RLS (`@supabase/supabase-js`), Supabase PostgreSQL RPC/triggers, Supabase Edge Functions (WhatsApp webhook, Gemini AI, notifications/cron dispatcher), and client-side or Tauri-side PDF rendering.
3. **Existing Supabase Account State (`LORDhariwansh's Org`):** Supabase MCP inspection revealed 1 active Free project (`aivarsh`, ref `xjysclusuypizuusfjbl`, `ap-south-1`) that **already contains 7 tables including `public.whatsapp_contacts`, `public.tenants`, and `public.webhook_events`**, plus 4 paused `INACTIVE` projects. Creating CLINIQ cleanly requires using the remaining Free active project slot (or explicit isolation) rather than overwriting `aivarsh` blindly.
4. **Missing Windows Build Toolchain:** On this development machine, `rustc` / `cargo`, Visual Studio C++ Build Tools (`vswhere.exe`), NSIS (`makensis.exe`), WiX, and `@tauri-apps/cli` are **not installed yet**, and must be provisioned before Stage 10 can produce `CLINIQ_Installer_x64.exe`.

---

## 2. Inspected Current Technology Stack

| Layer | Current Implementation | Observed Files / Versions |
|---|---|---|
| **Frontend UI** | React `19.0.0`, TypeScript `5.8.2`, Vite `6.2.1`, Tailwind CSS `3.4.17`, React Router `7.3.0`, TanStack Query `5.67.2`, Lucide Icons `1.16.0` | `frontend/package.json`, `frontend/index.html` (`Plus Jakarta Sans` + `Inter`), `frontend/tailwind.config.js` |
| **Desktop Wrapper** | Tauri `2.0.0` (`tauri-build` `2.0.0`), Rust edition `2021`, `serde`/`serde_json` `1.0` | `frontend/src-tauri/Cargo.toml`, `tauri.conf.json`, `src/main.rs` (8 lines, no custom IPC commands) |
| **Backend API** | Python `3.14.6`, FastAPI `0.141.1`, Uvicorn `0.52.0`, Pydantic `2.13.4` / `pydantic-settings` `2.14.2`, HTTPX `0.28.1` | `backend/app/main.py`, `backend/app/api/api_v1.py`, 17 router files (`141` routes) |
| **Database & ORM** | PostgreSQL `18.4` (`127.0.0.1:5433`), SQLAlchemy `2.0.51`, Alembic `1.18.5`, `psycopg2-binary` `2.9.12` | `backend/app/core/database.py`, 12 model files (`52` classes + `2` join tables), 7 Alembic revisions |
| **Authentication** | Custom HS256 JWT (`python-jose` `3.5.0`), `bcrypt` `5.0.0` (`passlib`), `LoginSession` + `RevokedToken` tables, loopback-restricted Quick PIN | `backend/app/core/security.py`, `dependencies.py`, `api/v1/auth.py`, `frontend/src/context/AuthContext.tsx` |
| **File & PDF Engine** | Local disk (`./uploads/{photos,documents,generated_pdfs}`, `./backups`), **Pillow `12.3.0`** (EXIF strip + thumb), **ReportLab `5.1.0`** (A4 PDFs), **Fernet AES-128-CBC+HMAC** (`cryptography 51.0.1`) | `backend/app/api/v1/photos.py`, `patients.py`, `services/pdf_generator.py`, `services/backup_service.py` |
| **AI & Messaging** | Meta WhatsApp Cloud API (`v21.0`, `X-Hub-Signature-256` HMAC), Google Gemini (`google-genai >=3.5.0`, `gemini-3.5-flash-lite` active), mock SMS abstraction, in-process `asyncio` scheduler | `backend/app/services/whatsapp_ai/*` (9 service modules), `backend/app/main.py` (`_reminder_scheduler_loop`) |
| **Test Suite** | `pytest 8.4.2`, `pytest-asyncio`, isolated test DB `ponytail_cms_test` | `backend/tests/test_*.py` (`8` test files, `38` tests passing cleanly at baseline) |

---

## 3. Existing Frontend Route & Component Audit

### 3.1 Route Architecture (`frontend/src/App.tsx`)
Currently splits cleanly into three separate portal logins + role-guarded dashboards + legacy backward-compatible clinic tree:

1. **Public / Portal Authentication Routes:**
   - `/reception/login` (`ReceptionLogin.tsx`)
   - `/doctor/login` (`DoctorLogin.tsx`)
   - `/admin/login` (`AdminLogin.tsx`)
   - `/login` -> redirects to `/reception/login`
   - `/` -> `RootDispatcher` routes based on `userType` (`VENDOR` -> `/admin/overview`, `DOCTOR` -> `/doctor/dashboard`, else `/reception/dashboard`)
2. **Receptionist Portal (`/reception/*` — `ReceptionGuard` + `ReceptionShell.tsx`):**
   - `/reception/dashboard`, `/reception/queue`, `/reception/register` -> `ReceptionDashboard.tsx` (777 lines)
   - `/reception/appointments` -> `Appointments.tsx` (702 lines)
   - `/reception/patients` -> `Patients.tsx` (1154 lines)
   - `/reception/billing` -> `ReceptionBilling.tsx` (490 lines)
   - `/reception/followups` -> `ReceptionFollowups.tsx` (189 lines)
   - `/reception/whatsapp` -> `ReceptionWhatsApp.tsx` (238 lines)
   - `/reception/whatsapp-ai` -> `WhatsAppAIAssistant.tsx` (1560 lines)
3. **Doctor Portal (`/doctor/*` — `DoctorGuard` + `DoctorShell.tsx`):**
   - `/doctor/dashboard`, `/doctor/queue` -> `DoctorHome.tsx` (345 lines)
   - `/doctor/consultation` -> `DoctorConsultation.tsx` (1105 lines, uses `BodyMap.tsx` + EXIF-stripped photo thumbs)
   - `/doctor/prescriptions` -> `Prescriptions.tsx` (702 lines)
   - `/doctor/photography` -> `Photography.tsx` (575 lines)
   - `/doctor/procedures` -> `Procedures.tsx` (669 lines)
   - `/doctor/patients` -> `Patients.tsx` (1154 lines)
   - `/doctor/whatsapp-ai` -> `WhatsAppAIAssistant.tsx` (1560 lines)
   - `/doctor/settings` -> `Settings.tsx` (920 lines)
4. **Vendor Super Admin Portal (`/admin/*` — `VendorGuard` + `AdminShell.tsx`):**
   - `/admin/overview`, `/admin/clinics`, `/admin/monitoring`, `/admin/tickets`, `/admin/support`, `/admin/users`
5. **Legacy Routes (`/legacy/*` — `AppShell.tsx`):**
   - Preserves original full-clinic pages: `Dashboard`, `Reception`, `Patients`, `Appointments`, `Consultations`, `Photography`, `Prescriptions`, `Procedures`, `Billing`, `Inventory`, `Messages`, `WhatsAppAIAssistant`, `Reports`, `Documents`, `Settings`. *(Note: `DocumentsPage` & `Inventory` are currently linked under `/legacy/*`, while `ReceptionShell` / `DoctorShell` should expose Documents & Reports directly if needed.)*

### 3.2 UI Component & Client Coupling Audit
- `frontend/src/components/ui/` and `frontend/src/components/common/` directories are currently **empty**; UI elements (buttons, modals, cards, tables) are authored inline with Tailwind utility classes inside page components and layout shells (`ReceptionShell`, `DoctorShell`, `AdminShell`, `TopNav`, `StatusBar`, `Sidebar`, `BodyMap`).
- **Tauri CSP vs Dev Mode:** `frontend/src-tauri/tauri.conf.json` restricts `connect-src` and `img-src` strictly to `'self' http://127.0.0.1:8000 http://localhost:8000`. Wait-to-cloud conversion **must** expand CSP to `https://<project-ref>.supabase.co wss://<project-ref>.supabase.co` while dropping unnecessary localhost backend dependencies in cloud mode.
- **Connection Polling (`StatusContext.tsx`):** Polls `GET /api/v1/health` every 15 seconds and listens to `window` `online`/`offline` events — labels network error in `lib/api.ts` as *"Operating in offline mode."* (which must be updated cleanly for online Supabase connectivity + Realtime status badges).

---

## 4. Existing Backend & FastAPI Decomposition Decision

Because the pilot deploys **no VPS and no persistent Python server** (and Supabase Free Edge Functions execute Deno TypeScript isolate handlers, **not** Python FastAPI), every FastAPI capability is explicitly classified below:

| FastAPI Subsystem | Current Location | Target CLINIQ Architecture | Rationale |
|---|---|---|---|
| **Authentication & Sessions** (`/auth/*`) | `api/v1/auth.py`, `security.py`, `dependencies.py` | **Migrate to Supabase Auth** (email+password JWT + `auth_user_id` mapped to `users` & `roles`) | Separate Reception/Doctor Supabase Auth accounts enforce DB-level RLS (`auth.uid()`). Custom password/PIN tokens cannot prove identity to Supabase PostgREST/Storage RLS safely. |
| **Core CRUD & Queries** (`patients`, `appointments`, `consultations`, `prescriptions`, `billing`, `procedures`, `inventory`, `clinic`, `dashboard`) | `api/v1/*.py` | **Migrate to `@supabase/supabase-js` + Postgres RPC + RLS Policies** | Eliminates VPS requirement. Multi-step transactional operations (invoice creation, payment+ledger update, sequential `PT-`/`APT-`/`RX-`/`INV-` numbering, atomic double-booking check, inventory FEFO batch deduction) become **Postgres `SECURITY DEFINER` / `SECURITY INVOKER` RPC functions** inside Supabase. |
| **Patient Documents & Clinical Photos** (`/photos/*`, `/patients/{id}/attachments`) | `api/v1/photos.py`, `patients.py` + `./uploads/` | **Migrate to Supabase Private Storage (`cliniq-documents`)** + client-side validation/thumbnail/EXIF strip | Both Reception PC and Doctor PC must read/upload the same private documents/photos. Browser Canvas re-encoding before upload preserves EXIF/GPS stripping cleanly without Python Pillow. Storage RLS + short-lived signed URLs protect access. |
| **PDF Generation** (`/prescriptions/{id}/pdf`, `/billing/{id}/pdf`) | `services/pdf_generator.py` (ReportLab) | **Client-Side / Tauri Native Print-to-PDF or Browser PDF Library** (`jsPDF`/`pdfmake` or React print stylesheet + optional upload to `cliniq-documents`) | Keeps zero-budget architecture clean without shipping a Python runtime inside the Windows installer. *(Also fixes ReportLab Helvetica lacking Devanagari Hindi font glyphs!)* |
| **WhatsApp Webhook & Cloud API & Gemini AI** (`/whatsapp-ai/*`, `/notifications/*`) | `api/v1/whatsapp_ai.py`, `services/whatsapp_ai/*` | **Migrate to Supabase Edge Functions** (`whatsapp-webhook`, `whatsapp-send`, `ai-chat`, `reminder-worker`) | Public HTTPS webhook required by Meta (`X-Hub-Signature-256`) and secret storage (`META_ACCESS_TOKEN`, `META_APP_SECRET`, `GEMINI_API_KEY`) must execute server-side in Supabase Edge Functions with `SUPABASE_SERVICE_ROLE_KEY`. |
| **Reminder Scheduler Loop** (`_reminder_scheduler_loop`) | `app/main.py` | **Conditional: Supabase `pg_cron` + `pg_net` -> Edge Function** (subject to Free plan verification) | Must verify whether `pg_cron` / `pg_net` are enabled & within Free quotas on target Supabase project; if disabled/limited, surface a clear UI warning. |
| **Local Encrypted `.zip.enc` Backups & Vendor Telemetry** (`backup.py`, `admin.py`) | `services/backup_service.py`, `api/v1/admin.py` | **Adapt / Retain selectively** | Database backups are handled at PostgreSQL/export level (client JSON/CSV clinic data export + Supabase platform backup caveats); Vendor portal tables can remain isolated from patient RLS or gated in Supabase for internal vendor accounts only. |

---

## 5. Supabase Existing Organization & Environment Audit

Inspection via `supabase_mcp` (`list_organizations`, `list_projects`, `list_tables`, `list_edge_functions`) returned:
- **Organization:** `LORDhariwansh's Org` (`id: vwzleidonixsmtgehcpv`, Free tier)
- **Active Project Count:** `1` of `2` Free active slots used:
  - `aivarsh` (`ref: xjysclusuypizuusfjbl`, region `ap-south-1`, PostgreSQL `17.12.0.002`, `status: ACTIVE_HEALTHY`)
  - Contains `7` existing tables (`public.schema_migrations`, `public.tenants`, `public.whatsapp_integrations`, `public.oauth_states`, `public.webhook_events`, `public.message_logs`, `public.whatsapp_contacts`) and `0` Edge Functions.
- **Inactive (Paused) Projects (`4`):** `meanifest11`, `Courier FMS`, `sales_order`, `iron-foundry-ott`.

> **Critical Architectural Finding:** Do **NOT** blindly deploy CLINIQ schema migrations onto `aivarsh` (`xjysclusuypizuusfjbl`) because `aivarsh` already uses table names (`whatsapp_contacts`, `webhook_events`) that would collide with CLINIQ! Instead, provision a **dedicated new Supabase Free project** (e.g., `cliniq-pilot` in `ap-south-1`, consuming the 2nd active slot) — or explicitly confirm with the user if `aivarsh` should be wiped/reused.

---

## 6. Environment Variables Audited

From `backend/.env.example` and `backend/app/core/config.py`:
- **Backend Today:** `DATABASE_URL`, `TEST_DATABASE_URL`, `SECRET_KEY`, `ALGORITHM`, `ACCESS_TOKEN_EXPIRE_MINUTES`, `UPLOAD_DIR`, `BACKUP_DIR`, `BACKUP_ENCRYPTION_KEY`, `CORS_ORIGINS`, `WHATSAPP_ENABLED`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_API_VERSION`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `AI_RECEPTIONIST_ENABLED`, `OTP_EXPIRY_MINUTES`, `REMINDER_SCHEDULER_ENABLED`, `DATA_RETENTION_DAYS`, `SMS_ENABLED`, `SMS_PROVIDER`.
- **Target Desktop App (`frontend/.env`):** Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (publishable key). **Zero server secrets (`SUPABASE_SERVICE_ROLE_KEY`, Meta tokens, Gemini key) in desktop `.exe` or `.env`.**
- **Target Edge Functions (Supabase Secrets):** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `GEMINI_API_KEY`.

---

## 7. Key Implementation Risks

1. **Supabase Free Project Quota & Inactivity Pause:** Free projects auto-pause after **7 days of complete API inactivity** (`500 MB` DB, `1 GB` Storage, `5 GB` Egress, `200` Realtime concurrent connections, `500k` Edge Function invocations/month). Active daily clinic traffic prevents pausing, while holidays >7 days need a lightweight keepalive or manual resume awareness.
2. **Existing `aivarsh` Project Collision Risk:** Must create a fresh `cliniq` project (using free slot #2) or isolate explicitly after review.
3. **Sequential Numbering & Race Conditions Without FastAPI Lock:** With Reception PC and Doctor PC writing concurrently, `PT-0001`, `APT-2026-0001`, `RX-2026-0001`, `INV-2026-0001`, and FEFO medicine stock deductions **must** run inside atomic PostgreSQL functions/sequences/transactions — never naive client-side `MAX + 1`.
4. **Quick PIN Login & Local Storage Tokens:** Existing Quick PIN (`1234`/`0000`) and shared browser `localStorage` tokens are unsafe if both computers point to cloud Supabase without per-staff Supabase Auth sessions.
5. **Hindi Devanagari PDF Rendering:** Current ReportLab `pdf_generator.py` uses `Helvetica` which does not natively embed Devanagari glyphs cleanly for `"सावधानी"`; converting PDF generation to browser/Chromium print or UTF-8 WebView PDF fixes multilingual rendering automatically.
6. **Windows Build Toolchain Absence:** `rustc`, `cargo`, MSVC C++ Build Tools, NSIS/WiX, and `@tauri-apps/cli` are currently missing on this Windows host and must be installed before building `CLINIQ_Installer_x64.exe`.
