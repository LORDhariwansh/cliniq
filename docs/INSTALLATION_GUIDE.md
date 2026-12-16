# CLINIQ – Windows Desktop Installation & Build Guide

## 1. Architecture Overview (2-PC Zero-Budget Clinic Pilot)

**CLINIQ – Clinic Management System** connects **two separate Windows workstations** (Reception PC and Doctor PC) to **one shared Supabase Cloud project** (`msylaywmeypgontlbfne`, `ap-south-1`):

```text
[ Reception Windows PC ]                      [ Doctor Windows PC ]
   CLINIQ Desktop (.exe)                         CLINIQ Desktop (.exe)
            \                                             /
             +---> HTTPS + WSS ---> Supabase Cloud <-----+
                                 - Auth (separate emails/roles)
                                 - PostgreSQL + 55-table RLS
                                 - Private Storage (`cliniq-documents`)
                                 - Realtime Sync (`cliniq-sync-<clinic_id>`)
                                 - Edge Functions (WhatsApp Cloud & Gemini)
```

> [!IMPORTANT]
> **Internet Connectivity Required:** This pilot shares one Supabase Cloud PostgreSQL database across both Windows computers without a local LAN server. Core data operations require an active internet connection. When internet drops, CLINIQ displays a red banner warning and does not falsely mark unsaved edits as saved.

---

## 2. Building `CLINIQ_Installer_x64.exe` (Build Machine Only)

> [!NOTE]
> The current workstation does not yet have Rust (`rustc`/`cargo`), Microsoft Visual Studio C++ Build Tools, or NSIS installed, so `CLINIQ_Installer_x64.exe` has not been compiled yet. Follow the steps below on a Windows x64 build machine to produce the installer.

### Step A — Install Windows x64 Prerequisites
1. **Microsoft Visual Studio C++ Build Tools:**
   Install Visual Studio 2022 Build Tools with the **"Desktop development with C++"** workload and **Windows 10/11 SDK**.
2. **Rust Toolchain (`x86_64-pc-windows-msvc`):**
   Download and run `rustup-init.exe` from https://rustup.rs and verify:
   ```powershell
   rustc --version
   cargo --version
   ```
3. **Node.js LTS (v20+ / v24+):** Verified present (`v24.18.1`).
4. **WebView2 Runtime:** Pre-installed on Windows 11 and downloadable from Microsoft Edge WebView2 Evergreen Bootstrapper for Windows 10.

### Step B — Configure Non-Secret Environment Variables
Create `frontend/.env` (never include `SUPABASE_SERVICE_ROLE_KEY`, Meta tokens, or Gemini keys):
```env
VITE_SUPABASE_URL=https://msylaywmeypgontlbfne.supabase.co
VITE_SUPABASE_ANON_KEY=sb_publishable_ewL5-vK774KQL1raBnrNvw_wTn0YSgP
```

### Step C — Build the Production Windows x64 NSIS Installer
```powershell
cd F:\AI-Varsh\cms\frontend
npm install
npm run build
npm run tauri build -- --bundles nsis
```

### Expected Output Artifact
- Tauri generates the NSIS installer under:
  `frontend/src-tauri/target/release/bundle/nsis/CLINIQ_1.0.0_x64-setup.exe`
- Copy/rename to deliver as `CLINIQ_Installer_x64.exe`.
- Verify zero secrets are compiled into `frontend/dist` or the installer before distribution.

---

## 3. Installing CLINIQ on Reception PC and Doctor PC

Use **the exact same `CLINIQ_Installer_x64.exe`** installer on both Windows computers:

1. **Reception Windows PC:**
   - Double-click `CLINIQ_Installer_x64.exe` and complete the setup wizard (`perMachine` install mode with desktop shortcut **CLINIQ**).
   - Launch **CLINIQ** from the Desktop shortcut or Start Menu.
   - Sign in on the **Reception Terminal** (`/reception/login`) using the **Receptionist email & password** (never share the Doctor's login).

2. **Doctor Windows PC:**
   - Run the same `CLINIQ_Installer_x64.exe`.
   - Launch **CLINIQ**, click **Doctor Login →** (`/doctor/login`), and sign in using the **Doctor email & password**.

3. **Verify Role Separation & Real-Time Sync:**
   - Reception sees: Today's Desk, Waiting Queue, Patient Registration, Appointments, Billing, Prescriptions (view/print finalized PDF), Follow-ups, and WhatsApp Inbox. Reception is **blocked** from clinical consultation notes, body maps, and clinical photos.
   - Doctor sees: Doctor Desk, Patient Queue, Consultation EMR, Clinical Templates, Body Map, Before/After Clinical Photos, Prescription creation & PDF generation, Clinic Reports, and Settings.
   - Add a walk-in or change an appointment status on Reception PC and verify it appears automatically on Doctor PC via Supabase Realtime (`cliniq-sync-<clinic_id>`).
