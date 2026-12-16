# CLINIQ – Troubleshooting Guide

## 1. Login & Portal Access Issues
- **"Portal access denied: Reception accounts cannot access Doctor Suite"**
  - By design, Receptionist and Doctor logins are strictly role-isolated. Use `/reception/login` for front-desk accounts and `/doctor/login` for consulting doctors.
- **"No active clinic staff profile is linked to this login"**
  - A Supabase Auth login exists in `auth.users`, but no corresponding row exists in `public.users` (`auth_user_id`). Provision clinic staff through **Settings → Staff & Passwords** or the `staff-admin` Edge Function so both `auth.users` and `public.users` + `user_roles` are created atomically.
- **Forgot Password on Desktop**
  - Enter your staff email in the username/email field and click **Forgot Password?**. Ensure Supabase Auth email templates and redirect URLs are enabled in the Supabase Dashboard.

## 2. Connectivity & Realtime Sync Issues
- **Red Banner: "Internet Disconnected — CLINIQ requires internet access..."**
  - CLINIQ shares one cloud PostgreSQL database across both clinic PCs and never falsifies offline saves. Restore internet connectivity and click **Retry Sync**; CLINIQ automatically refreshes queues and dashboards on reconnect.
- **StatusBar shows `Error` or `Disconnected` while internet works**
  - Check Windows Defender / clinic firewall allows outbound HTTPS (`443`) and WebSocket (`wss://`) traffic to `https://msylaywmeypgontlbfne.supabase.co`.

## 3. Private Document & Photo Storage Errors
- **Clinical photo fails to render or shows "Loading photo..."**
  - Clinical photos (`/images/`) are strictly restricted to `DOCTOR` / `emr:read` roles via Storage policies on `cliniq-documents`. Reception logins intentionally cannot view clinical photographs.
- **"Storage quota nearly full (98% of 1 GB Supabase Free limit)"**
  - Supabase Free tier includes 1 GB private storage. Archive/download older non-essential scanned documents or upgrade storage quota cleanly before continuing uploads.
- **File rejected on upload**
  - Only `PDF`, `JPEG`, `PNG`, and `WebP` files up to **15 MB** are accepted. Clinical photos are automatically re-encoded via HTML5 Canvas to strip camera EXIF/GPS metadata.

## 4. WhatsApp & Gemini AI Assistant Issues
- **"WhatsApp Cloud API credentials not configured in Edge Secrets" / `HTTP 401`**
  - Verify `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, and `WHATSAPP_PHONE_NUMBER_ID` are set using `supabase secrets set` (never stored in desktop `.env`).
  - Meta Graph API error `#190` / `Session has expired`: replace temporary Graph API Explorer token with a **Permanent System User Access Token** in Meta Business Settings.
- **AI Replies falling back to static Clinic Info / FAQ match**
  - Set `GEMINI_API_KEY` as a Supabase Edge Function secret (`supabase secrets set GEMINI_API_KEY=...`) and confirm Gemini quota is available. No clinical records or photos are sent to Gemini.
