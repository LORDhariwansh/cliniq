# CLINIQ by AI VARSH
### Smart Clinic Management. Simplified.

CLINIQ is a production-grade clinic management SaaS and Windows desktop application engineered for Indian clinics (Dermatology, Trichology, Aesthetics, and Multi-Specialty OPDs), powered by React 19, TypeScript, Tailwind CSS, Tauri 2, Supabase (PostgreSQL, Auth, Realtime, Storage, Edge Functions), Google Gemini API, and Meta WhatsApp Cloud API.

---

## Core Capabilities

- **Clinical EMR & Multilingual Prescriptions:** Structured SOAP notes & vitals, normalized medical history & real-time drug allergy warnings, interactive anatomical BodyMap & clinical photography, custom A4/A5 prescription templates, English/Hindi/Marathi Unicode PDF generation, and full Lab Requisition & Results workflow.
- **Pharmacy, Suppliers & Indian GST Billing:** Dedicated Pharmacist Portal (`/pharmacist/pos`), FEFO non-expired batch selection, automatic stock deduction & restock returns, supplier payable ledger, medicine catalogue with HSN codes, intra-state CGST+SGST & inter-state IGST billing, credit notes, expense ledger, and P&L / GSTR-ready financial analytics.
- **Public Online Booking, Patient Portal & Document OCR:** Passwordless OTP booking (`/book`), self-service reschedule/cancel, Patient Portal (`/patient`) with DPDP consent controls & PDF downloads, and camera document scanning + on-device Tesseract OCR indexing.
- **Multi-Branch, Doctor Analytics, Loyalty & Governance:** Branch rosters and Consolidated Owner Dashboard (`/reception/branches`), Doctor Performance KPIs, Patient Memberships/Loyalty Points & Referrals (`/reception/loyalty`), granular custom RBAC roles including `ACCOUNTANT`, `login_sessions` tracking, and append-only Audit Log Viewer (`/reception/governance`).
- **AI Clinical Scribe, No-Show Prediction & Telemedicine:** Consent-gated & PHI-redacted AI Medical Documentation Assistant (`ai-clinical-scribe`), behavioral AI No-Show Predictor with preventive WhatsApp reminders, encrypted P2P WebRTC Telemedicine signaled over Supabase Realtime (`/doctor/telemedicine`, `/telemedicine/join/:token`), and 24/7 Meta WhatsApp AI automation engine.
- **Cloud Backup, Verified Restore & Offline Mode:** Automated AES-256-GCM cloud backups to locked private storage (`backup-manager`), SHA-256 verified restore with automatic pre-restore rollback snapshots (`/reception/backups`), and IndexedDB local read-cache + idempotent outbox synchronization with clinical conflict detection.

---

## Technology Stack

- **Frontend Web & Desktop UI:** React 19, TypeScript, Vite 6, Tailwind CSS, Lucide Icons, jsPDF, Tesseract.js
- **Desktop Wrapper:** Tauri 2 (Windows NSIS installer via `frontend/src-tauri/`)
- **Backend & Database:** Supabase Cloud (PostgreSQL 17 with Row-Level Security, Supabase Auth, Realtime Broadcast & Postgres Changes, Private Storage, Deno Edge Functions)
- **Serverless Control Plane:** Vercel serverless routes (`frontend/api/*`) + Meta Embedded Signup & Webhook Router
- **AI & Messaging:** Google Gemini API (`gemini-2.5-flash` / `2.0-flash`) + Meta WhatsApp Cloud API (`v21.0`)

---

## Repository Structure

```text
cms/
├── frontend/
│   ├── api/                 # Vercel serverless routes (clinic-lookup, health, meta webhooks)
│   ├── src/
│   │   ├── components/      # Shared UI, EMR (SOAP, Allergies, BodyMap, AI Scribe), Telemedicine WebRTC, Scanner
│   │   ├── context/         # AuthContext, StatusContext
│   │   ├── features/        # Reception, Doctor, Pharmacist, Branches, Loyalty, Governance, Backup/Offline
│   │   ├── lib/             # Supabase client, modular routers (Phase 2-7), IndexedDB store, PDF & GST helpers
│   │   └── pages/           # Login portals, Public Booking, Patient Portal, Telemedicine Join, Consultation
│   ├── src-tauri/           # Tauri 2 desktop configuration & Rust shell
│   └── tests/               # Node test runner suite (npm test)
├── supabase/
│   ├── migrations/          # SQL schema, RLS, atomic RPCs & triggers (0001 - 0028)
│   ├── functions/           # 8 hardened Deno Edge Functions + _shared WhatsApp & security libraries
│   └── config.toml          # Edge Function JWT verification settings
├── docs/
│   ├── SECURITY_AND_RLS.md  # Multi-tenant isolation, RBAC matrix, Vault, AI & backup security controls
│   └── DEPLOYMENT_GUIDE.md  # Supabase push, Edge deploy, pg_cron, Vercel & Tauri release runbook
└── CLINIQ_COMPLETE_FEATURE_IMPLEMENTATION.md
```

---

## Local Verification Commands

```powershell
cd frontend
npm install
npm run lint     # TypeScript check (tsc --noEmit)
npm test         # Automated Node test suite across baseline & Phases 2-8
npm run build    # Production bundle (tsc && vite build)
```

For live cloud deployment steps, database migrations, Edge Function secrets, and Windows desktop packaging, see [DEPLOYMENT_GUIDE.md](docs/DEPLOYMENT_GUIDE.md) and [SECURITY_AND_RLS.md](docs/SECURITY_AND_RLS.md).
