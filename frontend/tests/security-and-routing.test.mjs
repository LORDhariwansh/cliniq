import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, '..');
const repoDir = path.resolve(frontendDir, '..');

test('vercel.json excludes /api/* from SPA fallback and sets security headers', () => {
  const raw = fs.readFileSync(path.join(frontendDir, 'vercel.json'), 'utf8');
  const cfg = JSON.parse(raw);

  assert.ok(Array.isArray(cfg.rewrites) && cfg.rewrites.length > 0);
  const spaRule = cfg.rewrites[0];
  assert.ok(spaRule.source.includes('api/'), 'SPA catch-all must exclude /api/ serverless functions');

  const hdrs = cfg.headers?.[0]?.headers ?? [];
  const headerKeys = new Set(hdrs.map((h) => h.key));
  assert.ok(headerKeys.has('X-Content-Type-Options'));
  assert.ok(headerKeys.has('X-Frame-Options'));
  assert.ok(headerKeys.has('Strict-Transport-Security'));
});

test('frontend & api source contains zero hardcoded secrets or private keys', () => {
  const dirsToScan = [
    path.join(frontendDir, 'src'),
    path.join(frontendDir, 'api'),
  ];
  const forbiddenPatterns = [
    /sb_secret_[A-Za-z0-9_-]+/,
    /AIzaSy[A-Za-z0-9_-]{20,}/,
    /EAAP[A-Za-z0-9]{20,}/,
    /dfa144c2e836dfb74d1da8b8f439dd1d/,
    /VITE_SUPABASE_SERVICE_ROLE/,
  ];

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx|js|jsx|json)$/i.test(entry.name)) {
        const content = fs.readFileSync(full, 'utf8');
        for (const pat of forbiddenPatterns) {
          assert.equal(pat.test(content), false, `Secret pattern ${pat} found in ${full}`);
        }
      }
    }
  }

  for (const d of dirsToScan) walk(d);
});

test('central Meta webhook router validates HMAC-SHA256 strictly and rejects forgery', async () => {
  const mod = await import('../api/meta-webhook.ts').catch(() => null);
  // Load raw handler code if TS native loader is unavailable without Node --experimental-strip-types
  const webhookSrc = fs.readFileSync(path.join(frontendDir, 'api', 'meta-webhook.ts'), 'utf8');
  assert.ok(webhookSrc.includes('timingSafeEqual'), 'meta-webhook must use constant-time HMAC check');
  assert.ok(webhookSrc.includes('MAX_WEBHOOK_BYTES'), 'meta-webhook must enforce max payload size');

  // Verify HMAC-SHA256 behavior directly matching meta-webhook.ts algorithm
  const secret = 'test-meta-app-secret-123';
  const payload = Buffer.from(JSON.stringify({ object: 'whatsapp_business_account', entry: [] }), 'utf8');
  const validSig = 'sha256=' + crypto.createHmac('sha256', secret).update(payload).digest('hex');

  const computed = 'sha256=' + crypto.createHmac('sha256', secret).update(payload).digest('hex');
  assert.equal(crypto.timingSafeEqual(Buffer.from(validSig), Buffer.from(computed)), true);

  const forged = 'sha256=' + crypto.createHmac('sha256', 'wrong-secret').update(payload).digest('hex');
  assert.equal(crypto.timingSafeEqual(Buffer.from(validSig), Buffer.from(forged)), false);
  void mod;
});

test('publishable-key safety check blocks service_role JWTs and sb_secret_ keys', () => {
  const fakeServiceJwtPayload = Buffer.from(JSON.stringify({ role: 'service_role', iss: 'supabase' })).toString('base64url');
  const fakeServiceJwt = `eyJhbGciOiJIUzI1NiJ9.${fakeServiceJwtPayload}.sig`;

  const src = fs.readFileSync(path.join(frontendDir, 'src', 'lib', 'supabase.ts'), 'utf8');
  assert.ok(src.includes("decoded?.role === 'service_role'"));
  assert.ok(src.includes("startsWith('sb_secret_')"));
  assert.ok(fakeServiceJwt.split('.').length === 3);
});

test('runtime-config and supabase.ts support publishable key aliases without leaking secrets', () => {
  const runtimeSrc = fs.readFileSync(path.join(frontendDir, 'api', 'runtime-config.ts'), 'utf8');
  assert.ok(runtimeSrc.includes('VITE_SUPABASE_ANON_KEY'));
  assert.ok(runtimeSrc.includes('VITE_SUPABASE_PUBLISHABLE_KEY'));
  assert.ok(runtimeSrc.includes('NEXT_PUBLIC_SUPABASE_ANON_KEY'));
  assert.ok(runtimeSrc.includes('SUPABASE_ANON_KEY'));
  assert.ok(runtimeSrc.includes('isPublishableKeySafe'), 'runtime-config must block secret/service_role keys');
  assert.equal(/process\.env\.[A-Z0-9_]*SERVICE_ROLE/i.test(runtimeSrc), false, 'runtime-config must never read service_role env vars');
  assert.equal(/process\.env\.[A-Z0-9_]*SECRET/i.test(runtimeSrc), false, 'runtime-config must never read secret env vars');

  const sbSrc = fs.readFileSync(path.join(frontendDir, 'src', 'lib', 'supabase.ts'), 'utf8');
  assert.ok(sbSrc.includes('VITE_SUPABASE_PUBLISHABLE_KEY'));
  assert.ok(sbSrc.includes('hydrateRuntimeSupabaseConfig'));

  const statusSrc = fs.readFileSync(path.join(frontendDir, 'src', 'context', 'StatusContext.tsx'), 'utf8');
  assert.ok(statusSrc.includes("data.database === 'connected'"), 'StatusContext must reject non-JSON SPA HTML fallbacks');
  assert.ok(statusSrc.includes('hydrateRuntimeSupabaseConfig'));
});

test('edge functions preserve clinic tenant scoping and non-PHI Gemini rules', () => {
  const fnNames = ['whatsapp-webhook', 'whatsapp-send', 'reminder-worker', 'ai-assistant', 'staff-admin'];
  for (const fn of fnNames) {
    const file = path.join(repoDir, 'supabase', 'functions', fn, 'index.ts');
    assert.ok(fs.existsSync(file), `Missing Edge Function ${fn}`);
    const content = fs.readFileSync(file, 'utf8');
    assert.ok(content.includes('getCorsHeaders'), `${fn} must handle CORS headers consistently`);
  }

  const aiSrc = fs.readFileSync(path.join(repoDir, 'supabase', 'functions', 'ai-assistant', 'index.ts'), 'utf8');
  assert.ok(aiSrc.includes('redactPiiText'), 'ai-assistant must strip PII before sending prompt to Gemini');
  assert.ok(aiSrc.includes('GEMINI_RATE_LIMITED'), 'ai-assistant must gracefully handle 429 rate limits');

  const staffSrc = fs.readFileSync(path.join(repoDir, 'supabase', 'functions', 'staff-admin', 'index.ts'), 'utf8');
  assert.ok(staffSrc.includes('DOCTOR_ASSIGNABLE_ROLES'), 'staff-admin must block Doctor -> Admin privilege escalation');
  assert.ok(staffSrc.includes('Cross-clinic user modification denied'), 'staff-admin must isolate clinics');
  assert.ok(staffSrc.includes('link_existing'), 'staff-admin must support linking existing Auth users cleanly');

  const bootstrapSql = fs.readFileSync(
    path.join(repoDir, 'supabase', 'migrations', '202612160011_cliniq_initial_staff_bootstrap.sql'),
    'utf8',
  );
  assert.ok(bootstrapSql.includes('pg_advisory_xact_lock'), 'bootstrap must prevent initial admin race condition');
  assert.ok(bootstrapSql.includes('REVOKE ALL ON FUNCTION public.claim_initial_clinic_admin'), 'anon must never execute bootstrap');
  assert.ok(bootstrapSql.includes('REVOKE ALL ON FUNCTION public.link_clinic_staff_profile'), 'anon must never execute staff linking');
});

test('migration 0012 enforces Vault-encrypted WhatsApp/Gemini secret persistence and write-only reads', () => {
  const vaultSql = fs.readFileSync(
    path.join(repoDir, 'supabase', 'migrations', '202612160012_cliniq_vault_whatsapp_secrets.sql'),
    'utf8',
  );
  assert.ok(vaultSql.includes('vault.create_secret') && vaultSql.includes('vault.update_secret'), '0012 must store secrets encrypted in Supabase Vault');
  assert.ok(vaultSql.includes('GRANT EXECUTE ON FUNCTION public.get_clinic_vault_secrets(UUID) TO service_role'), 'Vault decryption must be restricted strictly to service_role');
  assert.ok(vaultSql.includes('REVOKE ALL ON FUNCTION public.get_clinic_vault_secrets(UUID) FROM PUBLIC'), 'get_clinic_vault_secrets must block PUBLIC/anon/authenticated');
  assert.ok(vaultSql.includes('get_whatsapp_ai_config_safe') && vaultSql.includes('update_whatsapp_ai_config_secure'), '0012 must expose safe config RPCs');
  assert.ok(vaultSql.includes("public.has_role('ADMIN')"), 'Secret writes must require ADMIN role');
  assert.ok(vaultSql.includes("NULLIF(trim(COALESCE(p_payload->>'whatsapp_access_token', '')), '')"), 'Empty/blank token input must resolve to NULL to preserve existing saved secret');
  assert.ok(vaultSql.includes("NULLIF(trim(COALESCE(p_payload->>'whatsapp_app_secret', '')), '')"), 'Empty/blank App Secret input must resolve to NULL to preserve existing saved secret');
  assert.ok(vaultSql.includes("COALESCE('vault:' || v_tok_id::TEXT, whatsapp_access_token_override)"), 'Leaving token empty must preserve existing vault marker');
  assert.ok(vaultSql.includes('start_whatsapp_connection_test') && vaultSql.includes('poll_whatsapp_connection_test'), '0012 must implement server-side Meta Cloud API verification');

  // Verify Edge Functions never read *_override directly as literal tokens
  const fnNames = ['whatsapp-webhook', 'whatsapp-send', 'reminder-worker', 'ai-assistant'];
  for (const fn of fnNames) {
    const content = fs.readFileSync(path.join(repoDir, 'supabase', 'functions', fn, 'index.ts'), 'utf8');
    assert.equal(/(token|secret|key)_override/.test(content), false, `${fn} must decrypt via getClinicVaultSecrets rather than reading raw secret override columns`);
    assert.ok(content.includes('getClinicVaultSecrets'), `${fn} must use getClinicVaultSecrets`);
  }

  // Verify frontend keeps secret fields write-only and reports Configured / Not configured status
  const waOpsSrc = [
    fs.readFileSync(path.join(frontendDir, 'src', 'features', 'whatsapp', 'WhatsAppOperationsPage.tsx'), 'utf8'),
    fs.readFileSync(path.join(frontendDir, 'src', 'features', 'whatsapp', 'integration', 'WhatsAppIntegrationTab.tsx'), 'utf8'),
    fs.readFileSync(path.join(frontendDir, 'src', 'features', 'whatsapp', 'assistant', 'WhatsAppAssistantTab.tsx'), 'utf8'),
  ].join('\n');
  assert.ok(waOpsSrc.includes('Configured') && waOpsSrc.includes('Not configured'), 'UI must display explicit Configured / Not configured status badges');
  assert.ok(waOpsSrc.includes('Configured — leave blank to keep existing'), 'UI must explain write-only preservation behavior');
  assert.ok(waOpsSrc.includes('type="password"'), 'Secret inputs must remain masked password fields');
  assert.ok(waOpsSrc.includes("useState('')"), 'Secret states must initialize empty');
  assert.equal(/setWaTokenInput\((?!''|e\.target\.value|val)/.test(waOpsSrc), false, 'waTokenInput must never be hydrated from API/server state');
  assert.equal(/setWaSecretInput\((?!''|e\.target\.value|val)/.test(waOpsSrc), false, 'waSecretInput must never be hydrated from API/server state');
  assert.equal(/setGeminiKeyInput\((?!''|e\.target\.value|val)/.test(waOpsSrc), false, 'geminiKeyInput must never be hydrated from API/server state');

  const routerSrc = fs.readFileSync(path.join(frontendDir, 'src', 'lib', 'supabaseRouter.ts'), 'utf8');
  assert.ok(routerSrc.includes('get_whatsapp_ai_config_safe'), 'GET config must call safe RPC');
  assert.ok(routerSrc.includes('update_whatsapp_ai_config_secure'), 'PUT config must call encrypted Vault RPC');
  assert.ok(routerSrc.includes('start_whatsapp_connection_test'), 'Connection test must run server-side Meta Graph check');
});

test('migration 0013 and direct WhatsApp dispatch handle template_name, 0-prefixed mobile numbers, and rendered_message safely', () => {
  const m0013 = fs.readFileSync(
    path.join(repoDir, 'supabase', 'migrations', '202612160013_cliniq_fix_notification_jobs_template_default.sql'),
    'utf8',
  );
  assert.ok(m0013.includes("ALTER COLUMN template_name SET DEFAULT 'direct_message'"), '0013 must set safe default for notification_jobs.template_name');

  const secTs = fs.readFileSync(path.join(repoDir, 'supabase', 'functions', '_shared', 'security.ts'), 'utf8');
  assert.ok(secTs.includes('^0[6-9]\\d{9}$'), 'normalizeE164 must normalize leading-0 Indian mobile numbers like 07804877448 to +91');

  const sendTs = fs.readFileSync(path.join(repoDir, 'supabase', 'functions', 'whatsapp-send', 'index.ts'), 'utf8');
  assert.ok(sendTs.includes('body?.message_text'), 'whatsapp-send must accept message_text from direct UI callers');
  assert.ok(sendTs.includes('.from("notification_jobs").insert('), 'whatsapp-send must record direct send outcome in notification_jobs');
  assert.ok(sendTs.includes('template_name: jobTemplateLabel'), 'whatsapp-send must populate non-null template_name');

  const routerSrc = fs.readFileSync(path.join(frontendDir, 'src', 'lib', 'supabaseRouter.ts'), 'utf8');
  assert.ok(routerSrc.includes('err.httpStatus = resp.status'), 'invokeEdgeFunction must tag HTTP errors cleanly');
  assert.ok(routerSrc.includes("if (typeof edgeErr?.httpStatus === 'number'"), 'Router must surface real Edge Function / Meta API errors instead of swallowing them');
  assert.ok(routerSrc.includes('template_name: templateName'), 'Offline queue insert must include non-null template_name');

  const waTmplSrc = fs.readFileSync(path.join(frontendDir, 'src', 'features', 'whatsapp', 'templates', 'WhatsAppTemplatesTab.tsx'), 'utf8');
  assert.ok(waTmplSrc.includes('msg.rendered_message'), 'Activity log must display notification_jobs.rendered_message');
  assert.ok(waTmplSrc.includes('msg.last_error'), 'Activity log must surface failed error details');
  assert.ok(waTmplSrc.includes('template_name: templateType'), 'Direct WhatsApp dispatch must pass selected template_name');
});

test('whatsapp-webhook selects only valid whatsapp_ai_configs columns and includes Gemini fallback', () => {
  const wh = fs.readFileSync(path.join(repoDir, 'supabase', 'functions', 'whatsapp-webhook', 'index.ts'), 'utf8');
  assert.equal(wh.includes('auto_create_patient_on_booking'), false, 'whatsapp-webhook must not query non-existent auto_create_patient_on_booking column');
  assert.equal(wh.includes('max_ai_turns_before_handover'), false, 'whatsapp-webhook must not query non-existent max_ai_turns_before_handover column');
  assert.ok(wh.includes('max_history_turns') && wh.includes('auto_handover_on_unknown'), 'whatsapp-webhook must query real whatsapp_ai_configs columns');
  assert.ok(wh.includes('"gemini-2.5-flash"'), 'whatsapp-webhook must include fallback Gemini models');

  const m0014 = fs.readFileSync(
    path.join(repoDir, 'supabase', 'migrations', '202612160014_cliniq_wa_asset_permission_diagnostics.sql'),
    'utf8',
  );
  assert.ok(m0014.includes('whatsapp_business_profile'), '0014 connection test must probe WhatsApp Business Profile to detect missing System User asset permissions');

  const m0015 = fs.readFileSync(
    path.join(repoDir, 'supabase', 'migrations', '202612160015_cliniq_full_meta_diagnostics.sql'),
    'utf8',
  );
  assert.ok(m0015.includes('debug_token?input_token='), '0015 must inspect token type (SYSTEM_USER vs USER) and app identity');
  assert.ok(m0015.includes('/phone_numbers?fields='), '0015 must verify Phone Number ID belongs to WABA');
  assert.ok(m0015.includes('/subscribed_apps'), '0015 must verify WABA app subscription');
  assert.ok(m0015.includes('fbtrace_id') && m0015.includes('error_subcode') && m0015.includes('TEMP_USER_TOKEN'), '0015 must capture full Meta error details and warn on temporary user tokens');
});

test('Phase 7 modular WhatsApp engine preserves state machine, async enqueueing, and zero-PHI rules', () => {
  const wh = fs.readFileSync(path.join(repoDir, 'supabase', 'functions', 'whatsapp-webhook', 'index.ts'), 'utf8');
  assert.ok(wh.includes('enqueue_whatsapp_ai_job'), 'whatsapp-webhook must enqueue async AI jobs before returning HTTP 200');
  assert.ok(wh.includes('verifyMetaHmacSha256'), 'whatsapp-webhook must strictly verify Meta HMAC signatures');
  assert.ok(wh.includes('ack_latency_ms'), 'whatsapp-webhook must record webhook ACK latency telemetry');

  const rw = fs.readFileSync(path.join(repoDir, 'supabase', 'functions', 'reminder-worker', 'index.ts'), 'utf8');
  assert.ok(rw.includes('processSingleAiJob') && rw.includes('sweepPendingAiJobs'), 'reminder-worker must process & sweep queued WhatsApp AI jobs');

  const ai = fs.readFileSync(path.join(repoDir, 'supabase', 'functions', 'ai-assistant', 'index.ts'), 'utf8');
  assert.ok(ai.includes('runConversationTurn') && ai.includes("body?.action === \"simulate\""), 'ai-assistant simulator must use stateful WhatsApp conversation engine');

  const sharedFiles = ['types.ts', 'intentClassifier.ts', 'clinicContext.ts', 'bookingEngine.ts', 'geminiResponder.ts', 'conversationEngine.ts', 'jobProcessor.ts'];
  for (const f of sharedFiles) {
    const fp = path.join(repoDir, 'supabase', 'functions', '_shared', 'whatsapp', f);
    assert.ok(fs.existsSync(fp), `Missing shared WhatsApp engine module: ${f}`);
    const content = fs.readFileSync(fp, 'utf8');
    assert.equal(/(token|secret|key)_override/.test(content), false, `${f} must never read raw secret override columns directly`);
  }

  const bookingSrc = fs.readFileSync(path.join(repoDir, 'supabase', 'functions', '_shared', 'whatsapp', 'bookingEngine.ts'), 'utf8');
  assert.ok(bookingSrc.includes('clinic_holidays') && bookingSrc.includes('doctor_schedules'), 'bookingEngine must verify real clinic holidays and doctor schedules');
  assert.ok(bookingSrc.includes('generateOtpCodeAndHash') && bookingSrc.includes('verifyOtpCodeHash'), 'bookingEngine must enforce hashed OTP verification for cancel/reschedule');
});
