# CLINIQ – Verification & Test Results

**Target Project:** `cliniq-pilot` (`msylaywmeypgontlbfne`, `ap-south-1`)  
**Verification Standard:** Strict separation between actually executed & observed checks vs pending deployment steps. Zero simulated passes claimed.

| Test ID | Scope | Status | Observed Evidence & Details |
|---|---|---|---|
| **Build & Type Check** | Frontend TypeScript & Vite production bundle (`dist/`) | **PASSED (Executed)** | `cd F:\AI-Varsh\cms\frontend; npm run build` -> exit code `0`, `tsc` clean, Vite built `2537` modules in `18.97s`. |
| **Secret Scan (`TEST 9`)** | Zero service-role keys, Meta tokens, Gemini keys, or hardcoded demo passwords in `src/` or `dist/` | **PASSED (Executed)** | `Select-String` across `frontend/dist` and `frontend/src` returned `CLEAN: 0 secret/hardcoded-password matches`. |
| **Schema, RLS & Privilege Lock (`TEST 9`)** | PostgreSQL RLS + secret column lockdown on `msylaywmeypgontlbfne` | **PASSED (Executed)** | SQL catalog audit confirmed: `rls_tables: 55` of `total_tables: 55`, `policy_count: 97`, `storage_policy_count: 4`, `revoked_secret_columns_exposed_to_auth: 0` (fixed in migration `0007`). |
| **Unauthenticated REST & Private Storage (`TEST 9`)** | Public `anon` HTTP probes against PostgREST & Storage bucket | **PASSED (Executed)** | Live `curl` probes with `sb_publishable_...` key returned `42501 permission denied` on `users`, `vendor_users`, `whatsapp_ai_configs`; `[]` (0 rows) on `patients`, `appointments`, `encounters`, `prescriptions`, `invoices`, `audit_logs`; and `HTTP 400 NoSuchBucket` on `storage/v1/object/public/cliniq-documents/...`. |
| **Extensions (`pg_cron`, `pg_net`, `btree_gist`)** | Free-tier scheduled worker readiness | **PASSED (Installed)** | Verified `pg_cron` (`1.6.4`), `pg_net` (`0.20.4`), `btree_gist` (`1.7`) installed on `msylaywmeypgontlbfne`. |
| **TEST 1 — Windows `.exe` Installer** | `CLINIQ_Installer_x64.exe` compilation & install on 2 PCs | **BLOCKED (Toolchain Missing on Build Machine)** | Inspected host via PowerShell: `rustc`, `cargo`, `vswhere.exe` (Visual Studio C++ Build Tools), and `makensis` (NSIS) are not installed on this workstation. Tauri config (`tauri.conf.json`, icons, `capabilities/default.json`) is ready; build requires running `npm run tauri build -- --bundles nsis` on a configured Windows x64 Rust/MSVC machine. |
| **Edge Function Cloud Deploy (`TEST 8`)** | Deploying `staff-admin`, `whatsapp-webhook`, `whatsapp-send`, `ai-assistant`, `reminder-worker` | **PENDING CLI DEPLOY** | All 5 Edge Functions & `supabase/config.toml` are implemented on disk under `supabase/functions/`. Live upload via `supabase_mcp` (`deploy_edge_function`) failed in this environment because `call_mcp_tool` serialized nested `files` object arrays as booleans (`ZodError`). Deploy cleanly via `supabase functions deploy`. |
| **TEST 2–7 — Live 2-PC Interactive Staff Workflow** | Signed-in Reception vs Doctor E2E flows across 2 Windows PCs, Realtime latency, Storage signed upload/download, A4 Rx/Invoice PDFs, internet drop test | **PENDING PILOT PROVISIONING** | Requires provisioning the initial Receptionist & Doctor Auth logins (Section 4 of `SUPABASE_SETUP_GUIDE.md`) and launching two instances/PCs against `msylaywmeypgontlbfne`. Static + RLS + schema + storage-policy prerequisites are all verified active. |

---

## Security Defect Caught & Remediated During Verification

- **Finding:** During live verification of `0002`, `information_schema.column_privileges` revealed that table-level `SELECT` remained active on `users.hashed_password`, `users.quick_pin_hash`, and `vendor_users.hashed_password` for `anon`/`authenticated` (`revoked_secret_columns_exposed_to_auth: 6`).
- **Fix Applied:** Authored and applied migration `202612160007_cliniq_lock_secret_columns.sql` performing `REVOKE ALL ON ... FROM PUBLIC, anon, authenticated` followed by explicit safe-column whitelisting (`GRANT SELECT (...)`).
- **Retest Result:** Verified `revoked_secret_columns_exposed_to_auth = 0` and `42501 permission denied` on `anon` REST queries to `users` and `vendor_users`.
