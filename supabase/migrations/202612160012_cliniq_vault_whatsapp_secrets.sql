-- ============================================================================
-- CLINIQ Migration 0012: Encrypted Supabase Vault Persistence for WhatsApp/Gemini
-- Stores WHATSAPP_ACCESS_TOKEN, WHATSAPP_APP_SECRET, and GEMINI_API_KEY inside
-- Supabase Vault (pgsodium AEAD encrypted at rest). Secrets are strictly write-only
-- from the browser and NEVER returned to clients. Includes server-side pg_net test.
-- ============================================================================

-- 1. Correlation table for clinic-scoped server-side Meta Graph connection checks
CREATE TABLE IF NOT EXISTS public.whatsapp_connection_test_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    phone_req_id BIGINT,
    perm_req_id BIGINT,
    status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.whatsapp_connection_test_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_connection_test_runs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.whatsapp_connection_test_runs TO authenticated;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'whatsapp_connection_test_runs' AND policyname = 'wa_test_runs_clinic_read') THEN
        CREATE POLICY wa_test_runs_clinic_read ON public.whatsapp_connection_test_runs
            FOR SELECT TO authenticated
            USING (clinic_id = public.get_my_clinic_id());
    END IF;
END $$;

-- 2. Internal Vault Upsert Helper (only callable by SECURITY DEFINER owner functions)
CREATE OR REPLACE FUNCTION public._upsert_cliniq_vault_secret(
    p_secret_name TEXT,
    p_plaintext TEXT,
    p_description TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault
AS $$
DECLARE
    v_secret_id UUID;
BEGIN
    SELECT id INTO v_secret_id
    FROM vault.secrets
    WHERE name = p_secret_name
    LIMIT 1;

    IF v_secret_id IS NOT NULL THEN
        PERFORM vault.update_secret(v_secret_id, p_plaintext, p_secret_name, p_description);
    ELSE
        v_secret_id := vault.create_secret(p_plaintext, p_secret_name, p_description);
    END IF;

    RETURN v_secret_id;
END;
$$;

REVOKE ALL ON FUNCTION public._upsert_cliniq_vault_secret(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated, service_role;

-- 3. Internal Edge-Function-Only Decryption Helper (service_role ONLY)
CREATE OR REPLACE FUNCTION public.get_clinic_vault_secrets(p_clinic_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, vault
AS $$
DECLARE
    v_cfg RECORD;
    v_wa_token TEXT;
    v_wa_secret TEXT;
    v_gemini_key TEXT;
BEGIN
    IF p_clinic_id IS NULL THEN
        RETURN '{}'::JSONB;
    END IF;

    SELECT whatsapp_access_token_override, whatsapp_app_secret_override, gemini_api_key_override
    INTO v_cfg
    FROM public.whatsapp_ai_configs
    WHERE clinic_id = p_clinic_id AND is_deleted = false
    LIMIT 1;

    SELECT decrypted_secret INTO v_wa_token
    FROM vault.decrypted_secrets
    WHERE name = 'cliniq_wa_access_token_' || p_clinic_id::TEXT
    LIMIT 1;

    SELECT decrypted_secret INTO v_wa_secret
    FROM vault.decrypted_secrets
    WHERE name = 'cliniq_wa_app_secret_' || p_clinic_id::TEXT
    LIMIT 1;

    SELECT decrypted_secret INTO v_gemini_key
    FROM vault.decrypted_secrets
    WHERE name = 'cliniq_gemini_api_key_' || p_clinic_id::TEXT
    LIMIT 1;

    IF NULLIF(trim(v_wa_token), '') IS NULL AND v_cfg.whatsapp_access_token_override IS NOT NULL AND NOT v_cfg.whatsapp_access_token_override LIKE 'vault:%' THEN
        v_wa_token := NULLIF(trim(v_cfg.whatsapp_access_token_override), '');
    END IF;
    IF NULLIF(trim(v_wa_secret), '') IS NULL AND v_cfg.whatsapp_app_secret_override IS NOT NULL AND NOT v_cfg.whatsapp_app_secret_override LIKE 'vault:%' THEN
        v_wa_secret := NULLIF(trim(v_cfg.whatsapp_app_secret_override), '');
    END IF;
    IF NULLIF(trim(v_gemini_key), '') IS NULL AND v_cfg.gemini_api_key_override IS NOT NULL AND NOT v_cfg.gemini_api_key_override LIKE 'vault:%' THEN
        v_gemini_key := NULLIF(trim(v_cfg.gemini_api_key_override), '');
    END IF;

    RETURN jsonb_build_object(
        'whatsapp_access_token', COALESCE(v_wa_token, ''),
        'whatsapp_app_secret', COALESCE(v_wa_secret, ''),
        'gemini_api_key', COALESCE(v_gemini_key, '')
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_clinic_vault_secrets(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_clinic_vault_secrets(UUID) TO service_role;

-- 4. Masked Config Reader (never returns plaintext or cipher bytes; checks Vault presence)
CREATE OR REPLACE FUNCTION public.get_whatsapp_ai_config_safe()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_cfg RECORD;
    v_has_wa_token BOOLEAN := false;
    v_has_wa_secret BOOLEAN := false;
    v_has_gemini_key BOOLEAN := false;
    v_is_admin BOOLEAN := public.has_role('ADMIN');
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['appointments:read', 'emr:read', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized to view WhatsApp AI configuration' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_cfg
    FROM public.whatsapp_ai_configs
    WHERE clinic_id = v_clinic_id AND is_deleted = false
    LIMIT 1;

    IF NOT FOUND THEN
        INSERT INTO public.whatsapp_ai_configs (
            clinic_id, ai_enabled, gemini_model, supported_languages, temperature,
            max_history_turns, auto_handover_on_unknown, unknown_threshold,
            require_otp_for_cancel_reschedule, reminder_24h_enabled, reminder_2h_enabled,
            followup_reminder_enabled, advance_booking_days, cancellation_cutoff_hours,
            whatsapp_enabled
        )
        VALUES (
            v_clinic_id, true, 'gemini-2.5-flash', '["English","Hindi","Hinglish"]'::json, 0.2,
            8, true, 2, true, true, true, true, 30, 2, false
        )
        RETURNING * INTO v_cfg;
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM vault.decrypted_secrets
        WHERE name = 'cliniq_wa_access_token_' || v_clinic_id::TEXT AND length(trim(decrypted_secret)) > 0
    ) OR (
        v_cfg.whatsapp_access_token_override IS NOT NULL
        AND length(trim(v_cfg.whatsapp_access_token_override)) > 0
        AND NOT v_cfg.whatsapp_access_token_override LIKE 'vault:%'
    ) INTO v_has_wa_token;

    SELECT EXISTS (
        SELECT 1 FROM vault.decrypted_secrets
        WHERE name = 'cliniq_wa_app_secret_' || v_clinic_id::TEXT AND length(trim(decrypted_secret)) > 0
    ) OR (
        v_cfg.whatsapp_app_secret_override IS NOT NULL
        AND length(trim(v_cfg.whatsapp_app_secret_override)) > 0
        AND NOT v_cfg.whatsapp_app_secret_override LIKE 'vault:%'
    ) INTO v_has_wa_secret;

    SELECT EXISTS (
        SELECT 1 FROM vault.decrypted_secrets
        WHERE name = 'cliniq_gemini_api_key_' || v_clinic_id::TEXT AND length(trim(decrypted_secret)) > 0
    ) OR (
        v_cfg.gemini_api_key_override IS NOT NULL
        AND length(trim(v_cfg.gemini_api_key_override)) > 0
        AND NOT v_cfg.gemini_api_key_override LIKE 'vault:%'
    ) INTO v_has_gemini_key;

    RETURN jsonb_build_object(
        'id', v_cfg.id,
        'clinic_id', v_cfg.clinic_id,
        'ai_enabled', v_cfg.ai_enabled,
        'gemini_model', v_cfg.gemini_model,
        'gemini_api_key_configured', v_has_gemini_key,
        'system_instructions', v_cfg.system_instructions,
        'supported_languages', v_cfg.supported_languages,
        'temperature', v_cfg.temperature,
        'max_history_turns', v_cfg.max_history_turns,
        'auto_handover_on_unknown', v_cfg.auto_handover_on_unknown,
        'unknown_threshold', v_cfg.unknown_threshold,
        'require_otp_for_cancel_reschedule', v_cfg.require_otp_for_cancel_reschedule,
        'reminder_24h_enabled', v_cfg.reminder_24h_enabled,
        'reminder_2h_enabled', v_cfg.reminder_2h_enabled,
        'followup_reminder_enabled', v_cfg.followup_reminder_enabled,
        'advance_booking_days', v_cfg.advance_booking_days,
        'cancellation_cutoff_hours', v_cfg.cancellation_cutoff_hours,
        'whatsapp_enabled', v_cfg.whatsapp_enabled,
        'whatsapp_phone_number_id', v_cfg.whatsapp_phone_number_id,
        'whatsapp_business_account_id', v_cfg.whatsapp_business_account_id,
        'whatsapp_verify_token', CASE WHEN v_is_admin THEN v_cfg.whatsapp_verify_token ELSE NULL END,
        'whatsapp_access_token_configured', v_has_wa_token,
        'whatsapp_app_secret_configured', v_has_wa_secret
    );
END;
$$;

-- 5. Secure Write-Only Config Updater (preserves saved Vault secrets when inputs are empty)
CREATE OR REPLACE FUNCTION public.update_whatsapp_ai_config_secure(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_cfg RECORD;
    v_tok TEXT := NULLIF(trim(COALESCE(p_payload->>'whatsapp_access_token', '')), '');
    v_sec TEXT := NULLIF(trim(COALESCE(p_payload->>'whatsapp_app_secret', '')), '');
    v_gem TEXT := NULLIF(trim(COALESCE(p_payload->>'gemini_api_key', '')), '');
    v_tok_id UUID;
    v_sec_id UUID;
    v_gem_id UUID;
    v_updated_secrets TEXT[] := ARRAY[]::TEXT[];
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_role('ADMIN') THEN
        RAISE EXCEPTION 'Only Clinic Administrators can modify WhatsApp & AI credentials' USING ERRCODE = '42501';
    END IF;

    -- Ensure config row exists
    PERFORM public.get_whatsapp_ai_config_safe();

    SELECT * INTO v_cfg
    FROM public.whatsapp_ai_configs
    WHERE clinic_id = v_clinic_id AND is_deleted = false
    LIMIT 1;

    -- Replace secrets in Supabase Vault ONLY when explicitly supplied non-empty
    IF v_tok IS NOT NULL THEN
        v_tok_id := public._upsert_cliniq_vault_secret(
            'cliniq_wa_access_token_' || v_clinic_id::TEXT,
            v_tok,
            'Meta WhatsApp Cloud API Access Token for clinic ' || v_clinic_id::TEXT
        );
        v_updated_secrets := array_append(v_updated_secrets, 'WHATSAPP_ACCESS_TOKEN');
    END IF;

    IF v_sec IS NOT NULL THEN
        v_sec_id := public._upsert_cliniq_vault_secret(
            'cliniq_wa_app_secret_' || v_clinic_id::TEXT,
            v_sec,
            'Meta WhatsApp App Secret for HMAC webhook verification for clinic ' || v_clinic_id::TEXT
        );
        v_updated_secrets := array_append(v_updated_secrets, 'WHATSAPP_APP_SECRET');
    END IF;

    IF v_gem IS NOT NULL THEN
        v_gem_id := public._upsert_cliniq_vault_secret(
            'cliniq_gemini_api_key_' || v_clinic_id::TEXT,
            v_gem,
            'Google Gemini API Key for clinic ' || v_clinic_id::TEXT
        );
        v_updated_secrets := array_append(v_updated_secrets, 'GEMINI_API_KEY');
    END IF;

    UPDATE public.whatsapp_ai_configs
    SET
        ai_enabled = COALESCE((p_payload->>'ai_enabled')::BOOLEAN, ai_enabled),
        gemini_model = COALESCE(NULLIF(trim(p_payload->>'gemini_model'), ''), gemini_model),
        system_instructions = CASE WHEN p_payload ? 'system_instructions' THEN p_payload->>'system_instructions' ELSE system_instructions END,
        supported_languages = CASE WHEN p_payload ? 'supported_languages' AND jsonb_typeof(p_payload->'supported_languages') = 'array' THEN (p_payload->'supported_languages')::JSON ELSE supported_languages END,
        temperature = COALESCE(NULLIF(p_payload->>'temperature', '')::FLOAT, temperature),
        max_history_turns = COALESCE(NULLIF(p_payload->>'max_history_turns', '')::INT, max_history_turns),
        auto_handover_on_unknown = COALESCE((p_payload->>'auto_handover_on_unknown')::BOOLEAN, auto_handover_on_unknown),
        unknown_threshold = COALESCE(NULLIF(p_payload->>'unknown_threshold', '')::INT, unknown_threshold),
        require_otp_for_cancel_reschedule = COALESCE((p_payload->>'require_otp_for_cancel_reschedule')::BOOLEAN, require_otp_for_cancel_reschedule),
        reminder_24h_enabled = COALESCE((p_payload->>'reminder_24h_enabled')::BOOLEAN, reminder_24h_enabled),
        reminder_2h_enabled = COALESCE((p_payload->>'reminder_2h_enabled')::BOOLEAN, reminder_2h_enabled),
        followup_reminder_enabled = COALESCE((p_payload->>'followup_reminder_enabled')::BOOLEAN, followup_reminder_enabled),
        advance_booking_days = COALESCE(NULLIF(p_payload->>'advance_booking_days', '')::INT, advance_booking_days),
        cancellation_cutoff_hours = COALESCE(NULLIF(p_payload->>'cancellation_cutoff_hours', '')::INT, cancellation_cutoff_hours),
        whatsapp_enabled = COALESCE((p_payload->>'whatsapp_enabled')::BOOLEAN, whatsapp_enabled),
        whatsapp_phone_number_id = CASE WHEN p_payload ? 'whatsapp_phone_number_id' THEN NULLIF(trim(p_payload->>'whatsapp_phone_number_id'), '') ELSE whatsapp_phone_number_id END,
        whatsapp_business_account_id = CASE WHEN p_payload ? 'whatsapp_business_account_id' THEN NULLIF(trim(p_payload->>'whatsapp_business_account_id'), '') ELSE whatsapp_business_account_id END,
        whatsapp_verify_token = CASE WHEN p_payload ? 'whatsapp_verify_token' THEN NULLIF(trim(p_payload->>'whatsapp_verify_token'), '') ELSE whatsapp_verify_token END,
        whatsapp_access_token_override = COALESCE('vault:' || v_tok_id::TEXT, whatsapp_access_token_override),
        whatsapp_app_secret_override = COALESCE('vault:' || v_sec_id::TEXT, whatsapp_app_secret_override),
        gemini_api_key_override = COALESCE('vault:' || v_gem_id::TEXT, gemini_api_key_override)
    WHERE id = v_cfg.id;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        v_clinic_id,
        v_user_id,
        'UPDATE_WHATSAPP_AI_CONFIG',
        'WhatsAppAIConfig',
        v_cfg.id::TEXT,
        CASE
            WHEN array_length(v_updated_secrets, 1) > 0 THEN format('Updated WhatsApp/AI config and rotated encrypted Vault secrets: %s', array_to_string(v_updated_secrets, ', '))
            ELSE 'Updated WhatsApp/AI configuration metadata (existing encrypted secrets preserved)'
        END
    );

    RETURN public.get_whatsapp_ai_config_safe();
END;
$$;

-- 6. Server-Side Meta Cloud API Connection Test (pg_net + Vault, never exposes tokens)
CREATE OR REPLACE FUNCTION public.start_whatsapp_connection_test()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault, net
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_cfg RECORD;
    v_secrets JSONB;
    v_token TEXT;
    v_app_secret TEXT;
    v_gemini_key TEXT;
    v_phone_id TEXT;
    v_waba_id TEXT;
    v_phone_req_id BIGINT;
    v_perm_req_id BIGINT;
    v_test_run_id UUID;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['appointments:read', 'emr:read', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_cfg
    FROM public.whatsapp_ai_configs
    WHERE clinic_id = v_clinic_id AND is_deleted = false
    LIMIT 1;

    v_secrets := public.get_clinic_vault_secrets(v_clinic_id);
    v_token := NULLIF(trim(v_secrets->>'whatsapp_access_token'), '');
    v_app_secret := NULLIF(trim(v_secrets->>'whatsapp_app_secret'), '');
    v_gemini_key := NULLIF(trim(v_secrets->>'gemini_api_key'), '');
    v_phone_id := NULLIF(trim(COALESCE(v_cfg.whatsapp_phone_number_id, '')), '');
    v_waba_id := NULLIF(trim(COALESCE(v_cfg.whatsapp_business_account_id, '')), '');

    IF v_phone_id IS NULL OR v_token IS NULL THEN
        RETURN jsonb_build_object(
            'pending', false,
            'whatsapp', jsonb_build_object(
                'status', 'NOT_CONFIGURED',
                'phone_number_id_configured', v_phone_id IS NOT NULL,
                'access_token_configured', v_token IS NOT NULL,
                'app_secret_configured', v_app_secret IS NOT NULL,
                'verify_token_configured', NULLIF(trim(COALESCE(v_cfg.whatsapp_verify_token, '')), '') IS NOT NULL,
                'message', CASE
                    WHEN v_phone_id IS NULL THEN 'Enter WhatsApp Phone Number ID and save configuration first.'
                    ELSE 'Enter a Meta Access Token and save configuration first.'
                END
            ),
            'gemini', jsonb_build_object(
                'model', COALESCE(v_cfg.gemini_model, 'gemini-2.5-flash'),
                'api_key_configured', v_gemini_key IS NOT NULL
            )
        );
    END IF;

    IF v_phone_id !~ '^[0-9]{5,40}$' THEN
        RETURN jsonb_build_object(
            'pending', false,
            'whatsapp', jsonb_build_object(
                'status', 'ERROR',
                'app_secret_configured', v_app_secret IS NOT NULL,
                'message', 'WhatsApp Phone Number ID must be a valid numeric Meta ID.'
            ),
            'gemini', jsonb_build_object(
                'model', COALESCE(v_cfg.gemini_model, 'gemini-2.5-flash'),
                'api_key_configured', v_gemini_key IS NOT NULL
            )
        );
    END IF;

    v_phone_req_id := net.http_get(
        url := 'https://graph.facebook.com/v21.0/' || v_phone_id || '?fields=id,display_phone_number,verified_name,quality_rating',
        headers := jsonb_build_object('Authorization', 'Bearer ' || v_token),
        timeout_milliseconds := 7000
    );

    v_perm_req_id := net.http_get(
        url := 'https://graph.facebook.com/v21.0/me/permissions',
        headers := jsonb_build_object('Authorization', 'Bearer ' || v_token),
        timeout_milliseconds := 7000
    );

    INSERT INTO public.whatsapp_connection_test_runs (clinic_id, user_id, phone_req_id, perm_req_id, status)
    VALUES (v_clinic_id, v_user_id, v_phone_req_id, v_perm_req_id, 'PENDING')
    RETURNING id INTO v_test_run_id;

    RETURN jsonb_build_object(
        'pending', true,
        'test_run_id', v_test_run_id
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.poll_whatsapp_connection_test(p_test_run_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, vault, net
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_run RECORD;
    v_cfg RECORD;
    v_secrets JSONB;
    v_phone_resp RECORD;
    v_perm_resp RECORD;
    v_phone_json JSONB := '{}'::JSONB;
    v_perm_json JSONB := '{}'::JSONB;
    v_granted_perms TEXT[] := ARRAY[]::TEXT[];
    v_app_secret_ok BOOLEAN := false;
    v_gemini_ok BOOLEAN := false;
    v_err_msg TEXT;
BEGIN
    IF v_clinic_id IS NULL THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_run
    FROM public.whatsapp_connection_test_runs
    WHERE id = p_test_run_id AND clinic_id = v_clinic_id
    LIMIT 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Connection test run not found' USING ERRCODE = 'P0002';
    END IF;

    SELECT * INTO v_phone_resp FROM net._http_response WHERE id = v_run.phone_req_id;
    SELECT * INTO v_perm_resp FROM net._http_response WHERE id = v_run.perm_req_id;

    IF v_phone_resp.id IS NULL AND now() - v_run.created_at < INTERVAL '8 seconds' THEN
        RETURN jsonb_build_object('pending', true, 'test_run_id', p_test_run_id);
    END IF;

    SELECT * INTO v_cfg
    FROM public.whatsapp_ai_configs
    WHERE clinic_id = v_clinic_id AND is_deleted = false
    LIMIT 1;

    v_secrets := public.get_clinic_vault_secrets(v_clinic_id);
    v_app_secret_ok := NULLIF(trim(v_secrets->>'whatsapp_app_secret'), '') IS NOT NULL;
    v_gemini_ok := NULLIF(trim(v_secrets->>'gemini_api_key'), '') IS NOT NULL;

    IF v_phone_resp.id IS NULL THEN
        UPDATE public.whatsapp_connection_test_runs SET status = 'TIMEOUT' WHERE id = v_run.id;
        RETURN jsonb_build_object(
            'pending', false,
            'whatsapp', jsonb_build_object(
                'status', 'ERROR',
                'app_secret_configured', v_app_secret_ok,
                'message', 'Timed out waiting for Meta Graph API response.'
            ),
            'gemini', jsonb_build_object(
                'model', COALESCE(v_cfg.gemini_model, 'gemini-2.5-flash'),
                'api_key_configured', v_gemini_ok
            )
        );
    END IF;

    BEGIN
        v_phone_json := COALESCE(v_phone_resp.content::JSONB, '{}'::JSONB);
    EXCEPTION WHEN OTHERS THEN
        v_phone_json := '{}'::JSONB;
    END;

    IF v_perm_resp.id IS NOT NULL THEN
        BEGIN
            v_perm_json := COALESCE(v_perm_resp.content::JSONB, '{}'::JSONB);
            IF jsonb_typeof(v_perm_json->'data') = 'array' THEN
                SELECT COALESCE(ARRAY_AGG(elem->>'permission'), ARRAY[]::TEXT[])
                INTO v_granted_perms
                FROM jsonb_array_elements(v_perm_json->'data') AS elem
                WHERE elem->>'status' = 'granted'
                  AND (elem->>'permission') IN ('whatsapp_business_messaging', 'whatsapp_business_management', 'business_management');
            END IF;
        EXCEPTION WHEN OTHERS THEN
            v_granted_perms := ARRAY[]::TEXT[];
        END;
    END IF;

    UPDATE public.whatsapp_connection_test_runs SET status = 'COMPLETED' WHERE id = v_run.id;

    IF v_phone_resp.status_code = 200 THEN
        RETURN jsonb_build_object(
            'pending', false,
            'whatsapp', jsonb_build_object(
                'status', 'CONNECTED',
                'phone_number_id', v_phone_json->>'id',
                'display_phone_number', v_phone_json->>'display_phone_number',
                'verified_name', v_phone_json->>'verified_name',
                'quality_rating', v_phone_json->>'quality_rating',
                'permissions_granted', to_jsonb(v_granted_perms),
                'app_secret_configured', v_app_secret_ok,
                'hmac_ready', v_app_secret_ok,
                'verify_token_configured', NULLIF(trim(COALESCE(v_cfg.whatsapp_verify_token, '')), '') IS NOT NULL,
                'message', format(
                    'Verified Meta number %s (%s). Webhook HMAC Secret: %s.',
                    COALESCE(v_phone_json->>'display_phone_number', v_cfg.whatsapp_phone_number_id),
                    COALESCE(v_phone_json->>'verified_name', 'Business Account'),
                    CASE WHEN v_app_secret_ok THEN 'Configured' ELSE 'Missing WHATSAPP_APP_SECRET' END
                )
            ),
            'gemini', jsonb_build_object(
                'model', COALESCE(v_cfg.gemini_model, 'gemini-2.5-flash'),
                'api_key_configured', v_gemini_ok
            )
        );
    END IF;

    v_err_msg := COALESCE(
        v_phone_json->'error'->>'message',
        v_phone_resp.error_msg,
        format('Meta Graph API returned HTTP %s', COALESCE(v_phone_resp.status_code, 502))
    );
    -- Defensive redaction so no token fragment ever leaves error string
    v_err_msg := regexp_replace(v_err_msg, 'EAAP[A-Za-z0-9]+', '[REDACTED_TOKEN]', 'g');

    RETURN jsonb_build_object(
        'pending', false,
        'whatsapp', jsonb_build_object(
            'status', 'ERROR',
            'http_status', v_phone_resp.status_code,
            'app_secret_configured', v_app_secret_ok,
            'hmac_ready', v_app_secret_ok,
            'permissions_granted', to_jsonb(v_granted_perms),
            'message', v_err_msg
        ),
        'gemini', jsonb_build_object(
            'model', COALESCE(v_cfg.gemini_model, 'gemini-2.5-flash'),
            'api_key_configured', v_gemini_ok
        )
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_whatsapp_ai_config_safe() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_whatsapp_ai_config_secure(JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.start_whatsapp_connection_test() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.poll_whatsapp_connection_test(UUID) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.get_whatsapp_ai_config_safe() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_whatsapp_ai_config_secure(JSONB) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.start_whatsapp_connection_test() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.poll_whatsapp_connection_test(UUID) TO authenticated, service_role;

UPDATE public.saas_clinic_registry
SET database_schema_version = '0012'
WHERE clinic_slug = 'cliniq-pilot';
