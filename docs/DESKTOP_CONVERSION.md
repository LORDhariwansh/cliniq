# CLINIQ Conversion — Tauri 2 Windows Desktop & Branding Plan

> **Stage 1 Deliverable (`docs/DESKTOP_CONVERSION.md`)**  
> **Scope:** Converting the React + Vite frontend and Tauri 2 shell into the unified **CLINIQ – Clinic Management System** Windows x64 installer (`CLINIQ_Installer_x64.exe`).

---

## 1. Current Desktop Shell State (`frontend/src-tauri/`)

Inspected files:
- `frontend/src-tauri/Cargo.toml`: `name = "ponytail-clinic-app"`, `version = "1.0.0"`, `description = "Ponytail Dermatology Clinic Management System - Windows Desktop"`, `tauri = "2.0.0"`, `tauri-build = "2.0.0"`.
- `frontend/src-tauri/tauri.conf.json`:
  - `productName`: `"Ponytail Dermatology Clinic"`
  - `identifier`: `"com.ponytail.clinicms"`
  - Window: `1440x900` (`minWidth: 1100`, `minHeight: 700`), `title: "Ponytail Dermatology Clinic Management System"`
  - Bundle `targets`: `"all"`, icons at `icons/{32x32,128x128,128x128@2x}.{png,ico,icns}`
  - **CSP Block:** Currently locks `connect-src` and `img-src` to `'self' http://127.0.0.1:8000 http://localhost:8000` (must be updated for Supabase HTTPS/WSS + signed Storage URLs).
- `frontend/src-tauri/src/main.rs`: Minimal 8-line launcher (`tauri::Builder::default().run(...)`) — currently defines zero Tauri plugins or custom Rust IPC commands, meaning security surface is very clean and simple.
- `frontend/package.json`: Missing `@tauri-apps/api` and `@tauri-apps/cli` npm scripts (`dev` / `build` only target Vite right now).

---

## 2. Windows Build Toolchain Audit (Verified on This Host)

Direct system checks (`rustc`, `cargo`, `vswhere.exe`, `makensis.exe`) on `2026-12-16` revealed:

| Build Prerequisite | Current Status on Host | Action Needed Before Stage 10 Build |
|---|---|---|
| Node.js `v24.18.1` & npm | Installed (`PASS`) | Add `@tauri-apps/cli@^2` & `@tauri-apps/api@^2` + `@supabase/supabase-js` |
| Rust (`rustc` / `cargo`) | **Missing** (`False` in PATH & `%USERPROFILE%\.cargo\bin`) | Install `rustup-init.exe` (MSVC x86_64 target) |
| Microsoft Visual Studio C++ Build Tools | **Missing** (`vswhere.exe` not found) | Install VS Build Tools 2022 ("Desktop development with C++") |
| NSIS (`makensis.exe`) / WiX | **Missing** (`False` at default NSIS path) | Tauri CLI auto-downloads NSIS or install NSIS `3.x` for `.exe` NSIS installer (`targets: ["nsis"]`) |
| Windows WebView2 Runtime | Typically pre-installed on Windows 10/11 | Verify WebView2 present or keep Tauri default `downloadBootstrapper` |

> **Target Installer Setting:** In `tauri.conf.json`, set `"targets": ["nsis"]` so `cargo tauri build` emits the single-file NSIS `.exe` installer (which we verify and package/name as `CLINIQ_Installer_x64.exe`), including a **Desktop Shortcut**, **Start Menu entry**, and clean **Add/Remove Programs** uninstaller.

---

## 3. Complete Branding Conversion Inventory (`Ponytail` -> `CLINIQ`)

Our repository scan found **39 active source/config files** (plus `.md` docs and `.bat` scripts) referencing `"Ponytail"`. Every user-facing brand reference will be updated consistently to **`CLINIQ – Clinic Management System`** without breaking database clinic configurability:

| Category | Exact Files to Update | Target CLINIQ Branding |
|---|---|---|
| **HTML & CSS Entry** | `frontend/index.html`, `frontend/src/index.css`, `frontend/tailwind.config.js` | `<title>CLINIQ – Clinic Management System</title>`, remove `fonts.googleapis.com` offline reliance or gracefully fallback so CSP stays strict |
| **Tauri Config & Rust** | `frontend/src-tauri/tauri.conf.json`, `Cargo.toml`, `src/main.rs`, `src-tauri/icons/*` | `productName: "CLINIQ"`, window title `"CLINIQ – Clinic Management System"`, identifier `"com.cliniq.desktop"`, custom medical **CLINIQ** `.ico`/`.png` icon set, installer metadata (`CLINIQ_Installer_x64`) |
| **Package Manifest** | `frontend/package.json` | `"name": "cliniq-desktop"`, add `"tauri": "tauri"` script |
| **Login Screens** | `ReceptionLogin.tsx`, `DoctorLogin.tsx`, `AdminLogin.tsx`, `Login.tsx` | Unified **CLINIQ** medical emblem + portal subtitle (`Reception Desk` / `Doctor Consultation Suite`), persistent session handling without hardcoded demo credentials shown as live in production |
| **Shells, Sidebar, StatusBar & About** | `ReceptionShell.tsx`, `DoctorShell.tsx`, `AdminShell.tsx`, `Sidebar.tsx`, `TopNav.tsx`, `StatusBar.tsx` | **CLINIQ** header/logo, version badge (`CLINIQ v1.0.0`), **About CLINIQ** dialog/footer, accurate live **Supabase + Realtime Connection Status** pill (`Connected`, `Connecting`, `Disconnected`, `Synchronizing`, `Error`) |
| **Pages & Exports** | `Dashboard.tsx`, `DoctorHome.tsx`, `Messages.tsx`, `ReceptionFollowups.tsx`, `ReceptionWhatsApp.tsx`, `Reports.tsx`, `WhatsAppAIAssistant.tsx` | **CLINIQ** export filenames (`CLINIQ_Financial_Report_...csv`), clinic labels, error messages (remove *"Operating in offline mode"* claim in `lib/api.ts`) |
| **Auth Storage Keys** | `frontend/src/context/AuthContext.tsx`, `lib/api.ts` | Clean session storage under Supabase Auth client + `cliniq_portal` preference *(clear legacy `ponytail_*` keys cleanly on upgrade)* |
| **PDF Reports & Prescriptions** | Client PDF generator (replacing/migrating `backend/app/services/pdf_generator.py`) | **CLINIQ** header/watermark alongside configured clinic name/address/reg #, bilingual English + clean UTF-8 Hindi advice footer |
| **Backend/Edge Templates** | `notification_service.py` / Edge Function templates, `ai_conversation_service.py` | Default clinic fallback label (`CLINIQ Clinic`) while preserving dynamic `clinics.name` from DB |

---

## 4. Handling FastAPI Backend in the Desktop Application

Per Section 4 of the Master Conversion Prompt, there is **no local Python/Postgres installation required on clinic PCs** in this pilot:
- **Zero Sidecar Needed for Core Clinical Flows:** Reception PC and Doctor PC run a single ~15–25 MB Tauri 2 + WebView2 desktop binary communicating over HTTPS/WSS directly with Supabase Free (`PostgREST`, `Auth`, `Storage`, `Realtime`, `Edge Functions`).
- **Why No Python Sidecar Is Needed for PDFs:** Bundling Python 3.14 + FastAPI + ReportLab + Pillow (~150+ MB PyInstaller bundle) solely to generate PDFs adds fragility and installer bloat. Moving A4 Prescription & Invoice PDF rendering to a lightweight React/TypeScript PDF component (or WebView print / `pdfmake` + direct upload of generated PDF Blob to `cliniq-documents`) works identically across both Reception and Doctor PCs, supports full Devanagari Unicode fonts natively, and reduces the installer to pure Tauri + WebView2.
- **Native Desktop UX Enhancements:**
  - Single unified installer for both computers — **logged-in Supabase user's role** determines whether `/reception/dashboard` or `/doctor/dashboard` loads immediately after login (no separate binaries).
  - Native loading splash/state, network disconnect banner disabling optimistic writes when offline, clean exit confirmation if unsaved consultation notes exist, and React ErrorBoundary crash-safe recovery screen.

---

## 5. Tauri 2 CSP & Build Configuration Adjustments Required (Stage 2 & 10)

Update `frontend/src-tauri/tauri.conf.json` security policy for cloud Supabase (with exact project ref URL injected/configured safely):
- `default-src 'self'`
- `script-src 'self'`
- `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com` *(or self-host fonts in `public/fonts/` so CSP stays 100% `'self'` with zero external font leakage!)*
- `font-src 'self' https://fonts.gstatic.com data:` *(best: bundle fonts locally in `src/assets`!)*
- `img-src 'self' blob: data: https://*.supabase.co`
- `connect-src 'self' https://*.supabase.co wss://*.supabase.co`
- `object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'`

> **Font Recommendation:** Bundle **Plus Jakarta Sans** & **Inter** WOFF2 files locally via Vite instead of fetching from `fonts.googleapis.com` at runtime so CSP remains strictly locked to `'self'` and `'*.supabase.co'`.
