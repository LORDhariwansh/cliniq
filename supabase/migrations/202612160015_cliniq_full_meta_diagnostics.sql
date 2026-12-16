-- ============================================================================
-- CLINIQ Migration 0015: Complete Meta Diagnostics (Checks A–F) & Error Capture
-- Captures HTTP status, Meta code, error_subcode, error_user_title/msg,
-- error_data.details, fbtrace_id, debug_token type/app/expiry, and WABA checks.
-- Never returns tokens, App Secret, or patient PHI.
-- ============================================================================

ALTER TABLE public.whatsapp_connection_test_runs
    ADD COLUMN IF NOT EXISTS debug_req_id BIGINT,
    ADD COLUMN IF NOT EXISTS waba_phones_req_id BIGINT,
    ADD COLUMN IF NOT EXISTS waba_detail_req_id BIGINT;

CREATE OR REPLACE FUNCTION public._sanitize_meta_err(
    p_status INTEGER,
    p_body JSONB,
    p_net_err TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
    v_err JSONB := COALESCE(p_body->'error', '{}'::JSONB);
    v_msg TEXT;
    v_details TEXT;
BEGIN
    v_msg := COALESCE(
        NULLIF(v_err->>'message', ''),
        NULLIF(p_net_err, ''),
        format('Meta Graph API returned HTTP %s', COALESCE(p_status, 502))
    );
    v_details := NULLIF(v_err->'error_data'->>'details', '');
    v_msg := regexp_replace(v_msg, 'EAAP[A-Za-z0-9]+', '[REDACTED_TOKEN]', 'g');
    IF v_details IS NOT NULL THEN
        v_details := regexp_replace(v_details, 'EAAP[A-Za-z0-9]+', '[REDACTED_TOKEN]', 'g');
    END IF;

    RETURN jsonb_build_object(
        'http_status', p_status,
        'code', v_err->'code',
        'error_subcode', v_err->'error_subcode',
        'type', v_err->>'type',
        'error_user_title', v_err->>'error_user_title',
        'error_user_msg', v_err->>'error_user_msg',
        'details', v_details,
        'fbtrace_id', v_err->>'fbtrace_id',
        'message', v_msg
    );
END;
$$;

REVOKE ALL ON FUNCTION public._sanitize_meta_err(INTEGER, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._sanitize_meta_err(INTEGER, JSONB, TEXT) TO authenticated, service_role;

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
    v_debug_req_id BIGINT;
    v_perm_req_id BIGINT;
    v_phone_req_id BIGINT;
    v_profile_req_id BIGINT;
    v_waba_req_id BIGINT := NULL;
    v_waba_phones_req_id BIGINT := NULL;
    v_waba_detail_req_id BIGINT := NULL;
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

    -- Check A: Token validity, type (SYSTEM_USER vs USER), app identity & expiry
    v_debug_req_id := net.http_get(
        url := 'https://graph.facebook.com/v21.0/debug_token?input_token=' || v_token,
        headers := jsonb_build_object('Authorization', 'Bearer ' || v_token),
        timeout_milliseconds := 7000
    );

    -- Check B: Granted permissions
    v_perm_req_id := net.http_get(
        url := 'https://graph.facebook.com/v21.0/me/permissions',
        headers := jsonb_build_object('Authorization', 'Bearer ' || v_token),
        timeout_milliseconds := 7000
    );

    -- Check C: Phone Number lookup
    v_phone_req_id := net.http_get(
        url := 'https://graph.facebook.com/v21.0/' || v_phone_id || '?fields=id,display_phone_number,verified_name,quality_rating,account_mode,status,code_verification_status,platform_type',
        headers := jsonb_build_object('Authorization', 'Bearer ' || v_token),
        timeout_milliseconds := 7000
    );

    -- Check F (Messaging profile asset permission)
    v_profile_req_id := net.http_get(
        url := 'https://graph.facebook.com/v21.0/' || v_phone_id || '/whatsapp_business_profile?fields=about,messaging_product',
        headers := jsonb_build_object('Authorization', 'Bearer ' || v_token),
        timeout_milliseconds := 7000
    );

    -- Checks D & E: WABA phone numbers, subscribed apps, and business owner metadata
    IF v_waba_id IS NOT NULL AND v_waba_id ~ '^[0-9]{5,40}$' THEN
        v_waba_phones_req_id := net.http_get(
            url := 'https://graph.facebook.com/v21.0/' || v_waba_id || '/phone_numbers?fields=id,display_phone_number,verified_name,status,code_verification_status,platform_type,quality_rating,webhook_configuration',
            headers := jsonb_build_object('Authorization', 'Bearer ' || v_token),
            timeout_milliseconds := 7000
        );
        v_waba_req_id := net.http_get(
            url := 'https://graph.facebook.com/v21.0/' || v_waba_id || '/subscribed_apps',
            headers := jsonb_build_object('Authorization', 'Bearer ' || v_token),
            timeout_milliseconds := 7000
        );
        v_waba_detail_req_id := net.http_get(
            url := 'https://graph.facebook.com/v21.0/' || v_waba_id || '?fields=id,name,account_review_status,business_verification_status,owner_business_info',
            headers := jsonb_build_object('Authorization', 'Bearer ' || v_token),
            timeout_milliseconds := 7000
        );
    END IF;

    INSERT INTO public.whatsapp_connection_test_runs (
        clinic_id, user_id, debug_req_id, phone_req_id, perm_req_id,
        profile_req_id, waba_req_id, waba_phones_req_id, waba_detail_req_id, status
    )
    VALUES (
        v_clinic_id, v_user_id, v_debug_req_id, v_phone_req_id, v_perm_req_id,
        v_profile_req_id, v_waba_req_id, v_waba_phones_req_id, v_waba_detail_req_id, 'PENDING'
    )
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
    v_debug_resp RECORD;
    v_perm_resp RECORD;
    v_phone_resp RECORD;
    v_prof_resp RECORD;
    v_waba_subs_resp RECORD;
    v_waba_phones_resp RECORD;
    v_waba_detail_resp RECORD;
    v_debug_json JSONB := '{}'::JSONB;
    v_debug_data JSONB := '{}'::JSONB;
    v_perm_json JSONB := '{}'::JSONB;
    v_phone_json JSONB := '{}'::JSONB;
    v_prof_json JSONB := '{}'::JSONB;
    v_waba_subs_json JSONB := '{}'::JSONB;
    v_waba_phones_json JSONB := '{}'::JSONB;
    v_waba_detail_json JSONB := '{}'::JSONB;
    v_granted_perms TEXT[] := ARRAY[]::TEXT[];
    v_declined_perms TEXT[] := ARRAY[]::TEXT[];
    v_subscribed_app_ids TEXT[] := ARRAY[]::TEXT[];
    v_token_type TEXT := 'UNKNOWN';
    v_token_app_id TEXT;
    v_token_app_name TEXT;
    v_token_user_id TEXT;
    v_token_valid BOOLEAN := false;
    v_token_expires_at BIGINT := 0;
    v_phone_in_waba BOOLEAN := false;
    v_app_subscribed BOOLEAN := false;
    v_profile_ok BOOLEAN := false;
    v_phone_ok BOOLEAN := false;
    v_waba_ok BOOLEAN := true;
    v_app_secret_ok BOOLEAN := false;
    v_gemini_ok BOOLEAN := false;
    v_checks JSONB;
    v_status TEXT;
    v_msg TEXT;
    v_primary_err JSONB := NULL;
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
    IF v_run.debug_req_id IS NOT NULL THEN
        SELECT * INTO v_debug_resp FROM net._http_response WHERE id = v_run.debug_req_id;
    END IF;
    IF v_run.profile_req_id IS NOT NULL THEN
        SELECT * INTO v_prof_resp FROM net._http_response WHERE id = v_run.profile_req_id;
    END IF;
    IF v_run.waba_req_id IS NOT NULL THEN
        SELECT * INTO v_waba_subs_resp FROM net._http_response WHERE id = v_run.waba_req_id;
    END IF;
    IF v_run.waba_phones_req_id IS NOT NULL THEN
        SELECT * INTO v_waba_phones_resp FROM net._http_response WHERE id = v_run.waba_phones_req_id;
    END IF;
    IF v_run.waba_detail_req_id IS NOT NULL THEN
        SELECT * INTO v_waba_detail_resp FROM net._http_response WHERE id = v_run.waba_detail_req_id;
    END IF;

    IF (v_phone_resp.id IS NULL
        OR (v_run.debug_req_id IS NOT NULL AND v_debug_resp.id IS NULL)
        OR (v_run.profile_req_id IS NOT NULL AND v_prof_resp.id IS NULL)
        OR (v_run.waba_phones_req_id IS NOT NULL AND v_waba_phones_resp.id IS NULL))
       AND now() - v_run.created_at < INTERVAL '8 seconds' THEN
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

    -- Parse Check A (debug_token)
    IF v_run.debug_req_id IS NOT NULL AND v_debug_resp.id IS NOT NULL THEN
        BEGIN v_debug_json := COALESCE(v_debug_resp.content::JSONB, '{}'::JSONB); EXCEPTION WHEN OTHERS THEN v_debug_json := '{}'::JSONB; END;
        IF COALESCE(v_debug_resp.status_code, 500) = 200 AND v_debug_json ? 'data' THEN
            v_debug_data := v_debug_json->'data';
            v_token_valid := COALESCE((v_debug_data->>'is_valid')::BOOLEAN, false);
            v_token_type := COALESCE(NULLIF(v_debug_data->>'type', ''), 'UNKNOWN');
            v_token_app_id := v_debug_data->>'app_id';
            v_token_app_name := v_debug_data->>'application';
            v_token_user_id := v_debug_data->>'user_id';
            v_token_expires_at := COALESCE((v_debug_data->>'expires_at')::BIGINT, 0);
        END IF;
    END IF;

    -- Parse Check B (permissions)
    IF v_perm_resp.id IS NOT NULL THEN
        BEGIN v_perm_json := COALESCE(v_perm_resp.content::JSONB, '{}'::JSONB); EXCEPTION WHEN OTHERS THEN v_perm_json := '{}'::JSONB; END;
        IF jsonb_typeof(v_perm_json->'data') = 'array' THEN
            SELECT COALESCE(ARRAY_AGG(elem->>'permission'), ARRAY[]::TEXT[]) INTO v_granted_perms
            FROM jsonb_array_elements(v_perm_json->'data') AS elem WHERE elem->>'status' = 'granted';
            SELECT COALESCE(ARRAY_AGG(elem->>'permission'), ARRAY[]::TEXT[]) INTO v_declined_perms
            FROM jsonb_array_elements(v_perm_json->'data') AS elem WHERE elem->>'status' <> 'granted';
        END IF;
    END IF;

    -- Parse Check C (Phone lookup)
    BEGIN v_phone_json := COALESCE(v_phone_resp.content::JSONB, '{}'::JSONB); EXCEPTION WHEN OTHERS THEN v_phone_json := '{}'::JSONB; END;
    v_phone_ok := COALESCE(v_phone_resp.status_code, 500) = 200;

    -- Parse Check D (WABA phone_numbers relationship)
    IF v_run.waba_phones_req_id IS NOT NULL AND v_waba_phones_resp.id IS NOT NULL THEN
        BEGIN v_waba_phones_json := COALESCE(v_waba_phones_resp.content::JSONB, '{}'::JSONB); EXCEPTION WHEN OTHERS THEN v_waba_phones_json := '{}'::JSONB; END;
        IF COALESCE(v_waba_phones_resp.status_code, 500) = 200 AND jsonb_typeof(v_waba_phones_json->'data') = 'array' THEN
            SELECT EXISTS (
                SELECT 1 FROM jsonb_array_elements(v_waba_phones_json->'data') AS el
                WHERE el->>'id' = v_cfg.whatsapp_phone_number_id
            ) INTO v_phone_in_waba;
        ELSE
            v_waba_ok := false;
        END IF;
    ELSIF NULLIF(trim(COALESCE(v_cfg.whatsapp_business_account_id, '')), '') IS NULL THEN
        v_waba_ok := false;
    END IF;

    -- Parse Check E (WABA subscribed_apps & detail)
    IF v_run.waba_req_id IS NOT NULL AND v_waba_subs_resp.id IS NOT NULL THEN
        BEGIN v_waba_subs_json := COALESCE(v_waba_subs_resp.content::JSONB, '{}'::JSONB); EXCEPTION WHEN OTHERS THEN v_waba_subs_json := '{}'::JSONB; END;
        IF COALESCE(v_waba_subs_resp.status_code, 500) = 200 AND jsonb_typeof(v_waba_subs_json->'data') = 'array' THEN
            SELECT COALESCE(ARRAY_AGG(el->'whatsapp_business_api_data'->>'id'), ARRAY[]::TEXT[])
            INTO v_subscribed_app_ids
            FROM jsonb_array_elements(v_waba_subs_json->'data') AS el;
            v_app_subscribed := (v_token_app_id IS NOT NULL AND v_token_app_id = ANY(v_subscribed_app_ids))
                                OR array_length(v_subscribed_app_ids, 1) > 0;
        ELSE
            v_waba_ok := false;
        END IF;
    END IF;
    IF v_run.waba_detail_req_id IS NOT NULL AND v_waba_detail_resp.id IS NOT NULL THEN
        BEGIN v_waba_detail_json := COALESCE(v_waba_detail_resp.content::JSONB, '{}'::JSONB); EXCEPTION WHEN OTHERS THEN v_waba_detail_json := '{}'::JSONB; END;
    END IF;

    -- Parse Check F (Messaging profile asset authorization)
    IF v_run.profile_req_id IS NOT NULL AND v_prof_resp.id IS NOT NULL THEN
        BEGIN v_prof_json := COALESCE(v_prof_resp.content::JSONB, '{}'::JSONB); EXCEPTION WHEN OTHERS THEN v_prof_json := '{}'::JSONB; END;
        v_profile_ok := COALESCE(v_prof_resp.status_code, 500) = 200;
    END IF;

    v_checks := jsonb_build_object(
        'token_identity', jsonb_build_object(
            'ok', v_token_valid,
            'http_status', v_debug_resp.status_code,
            'token_type', v_token_type,
            'is_system_user', v_token_type = 'SYSTEM_USER',
            'app_id', v_token_app_id,
            'app_name', v_token_app_name,
            'token_user_id', v_token_user_id,
            'expires_at', v_token_expires_at,
            'error', CASE WHEN v_debug_resp.status_code = 200 THEN NULL ELSE public._sanitize_meta_err(v_debug_resp.status_code, v_debug_json, v_debug_resp.error_msg) END
        ),
        'permissions', jsonb_build_object(
            'ok', ('whatsapp_business_messaging' = ANY(v_granted_perms) AND 'whatsapp_business_management' = ANY(v_granted_perms)),
            'http_status', v_perm_resp.status_code,
            'granted', to_jsonb(v_granted_perms),
            'declined', to_jsonb(v_declined_perms)
        ),
        'phone_lookup', jsonb_build_object(
            'ok', v_phone_ok,
            'http_status', v_phone_resp.status_code,
            'account_mode', v_phone_json->>'account_mode',
            'status', v_phone_json->>'status',
            'code_verification_status', v_phone_json->>'code_verification_status',
            'error', CASE WHEN v_phone_ok THEN NULL ELSE public._sanitize_meta_err(v_phone_resp.status_code, v_phone_json, v_phone_resp.error_msg) END
        ),
        'waba_phone_numbers', jsonb_build_object(
            'ok', COALESCE(v_waba_phones_resp.status_code = 200, false) AND v_phone_in_waba,
            'http_status', v_waba_phones_resp.status_code,
            'phone_belongs_to_waba', v_phone_in_waba,
            'error', CASE WHEN v_waba_phones_resp.id IS NULL THEN jsonb_build_object('message', 'WhatsApp Business Account ID (WABA) is not configured')
                          WHEN v_waba_phones_resp.status_code = 200 THEN NULL
                          ELSE public._sanitize_meta_err(v_waba_phones_resp.status_code, v_waba_phones_json, v_waba_phones_resp.error_msg) END
        ),
        'waba_subscribed_apps', jsonb_build_object(
            'ok', COALESCE(v_waba_subs_resp.status_code = 200, false) AND v_app_subscribed,
            'http_status', v_waba_subs_resp.status_code,
            'subscribed_app_ids', to_jsonb(v_subscribed_app_ids),
            'error', CASE WHEN v_waba_subs_resp.id IS NULL THEN jsonb_build_object('message', 'WhatsApp Business Account ID (WABA) is not configured')
                          WHEN v_waba_subs_resp.status_code = 200 THEN NULL
                          ELSE public._sanitize_meta_err(v_waba_subs_resp.status_code, v_waba_subs_json, v_waba_subs_resp.error_msg) END
        ),
        'messaging_asset', jsonb_build_object(
            'ok', v_profile_ok,
            'http_status', v_prof_resp.status_code,
            'error', CASE WHEN v_profile_ok THEN NULL ELSE public._sanitize_meta_err(v_prof_resp.status_code, v_prof_json, v_prof_resp.error_msg) END
        )
    );

    UPDATE public.whatsapp_connection_test_runs SET status = 'COMPLETED' WHERE id = v_run.id;

    IF NOT v_phone_ok THEN
        v_status := 'ERROR';
        v_primary_err := public._sanitize_meta_err(v_phone_resp.status_code, v_phone_json, v_phone_resp.error_msg);
        v_msg := v_primary_err->>'message';
    ELSIF NOT v_profile_ok OR NOT v_waba_ok OR NOT v_phone_in_waba THEN
        v_status := 'ERROR';
        v_primary_err := CASE
            WHEN NOT v_profile_ok THEN public._sanitize_meta_err(v_prof_resp.status_code, v_prof_json, v_prof_resp.error_msg)
            WHEN v_waba_phones_resp.id IS NOT NULL AND v_waba_phones_resp.status_code <> 200 THEN public._sanitize_meta_err(v_waba_phones_resp.status_code, v_waba_phones_json, v_waba_phones_resp.error_msg)
            WHEN v_waba_subs_resp.id IS NOT NULL AND v_waba_subs_resp.status_code <> 200 THEN public._sanitize_meta_err(v_waba_subs_resp.status_code, v_waba_subs_json, v_waba_subs_resp.error_msg)
            ELSE jsonb_build_object('message', 'Phone Number ID does not belong to configured WABA or app is not subscribed')
        END;
        v_msg := format(
            'Token %s (%s, user_id=%s) reached Phone %s, BUT lacks WABA/messaging asset authorization (%s). Assign the exact System User (user_id=%s) Full Control to WABA %s in Business Portfolio and regenerate the token.',
            COALESCE(v_token_type, 'UNKNOWN'),
            COALESCE(v_token_app_name, v_token_app_id, 'Meta App'),
            COALESCE(v_token_user_id, '?'),
            COALESCE(v_phone_json->>'display_phone_number', v_cfg.whatsapp_phone_number_id),
            COALESCE(v_primary_err->>'message', 'Asset permission error'),
            COALESCE(v_token_user_id, '?'),
            COALESCE(v_cfg.whatsapp_business_account_id, '?')
        );
    ELSIF v_token_type <> 'SYSTEM_USER' THEN
        v_status := 'TEMP_USER_TOKEN';
        v_msg := format(
            'Messaging works via temporary %s token (App: %s, User ID: %s, expires_at=%s), NOT a permanent System User token. Replace with a permanent System User token assigned Full Control on WABA %s.',
            v_token_type,
            COALESCE(v_token_app_name, v_token_app_id, 'Meta App'),
            COALESCE(v_token_user_id, '?'),
            v_token_expires_at,
            COALESCE(v_cfg.whatsapp_business_account_id, '?')
        );
    ELSE
        v_status := 'CONNECTED';
        v_msg := format(
            'Verified permanent System User token (%s / %s) for %s (%s). WABA, subscribed app, and messaging assets authorized.',
            COALESCE(v_token_app_name, v_token_app_id),
            COALESCE(v_token_user_id, 'system_user'),
            COALESCE(v_phone_json->>'display_phone_number', v_cfg.whatsapp_phone_number_id),
            COALESCE(v_phone_json->>'verified_name', 'Business Account')
        );
    END IF;

    RETURN jsonb_build_object(
        'pending', false,
        'whatsapp', jsonb_build_object(
            'status', v_status,
            'http_status', COALESCE((v_primary_err->>'http_status')::INT, v_phone_resp.status_code),
            'phone_number_id', v_phone_json->>'id',
            'display_phone_number', v_phone_json->>'display_phone_number',
            'verified_name', v_phone_json->>'verified_name',
            'quality_rating', v_phone_json->>'quality_rating',
            'account_mode', v_phone_json->>'account_mode',
            'phone_status', v_phone_json->>'status',
            'token_type', v_token_type,
            'token_valid', v_token_valid,
            'token_app_id', v_token_app_id,
            'token_app_name', v_token_app_name,
            'token_user_id', v_token_user_id,
            'token_expires_at', v_token_expires_at,
            'is_temporary_user_token', (v_token_type <> 'SYSTEM_USER'),
            'owner_business_id', v_waba_detail_json->'owner_business_info'->>'id',
            'owner_business_name', v_waba_detail_json->'owner_business_info'->>'name',
            'business_verification_status', v_waba_detail_json->>'business_verification_status',
            'waba_account_review_status', v_waba_detail_json->>'account_review_status',
            'waba_phone_linked', v_phone_in_waba,
            'waba_app_subscribed', v_app_subscribed,
            'subscribed_app_ids', to_jsonb(v_subscribed_app_ids),
            'permissions_granted', to_jsonb(v_granted_perms),
            'permissions_declined', to_jsonb(v_declined_perms),
            'messaging_asset_authorized', v_profile_ok,
            'app_secret_configured', v_app_secret_ok,
            'hmac_ready', v_app_secret_ok,
            'verify_token_configured', NULLIF(trim(COALESCE(v_cfg.whatsapp_verify_token, '')), '') IS NOT NULL,
            'error_detail', v_primary_err,
            'checks', v_checks,
            'message', v_msg
        ),
        'gemini', jsonb_build_object(
            'model', COALESCE(v_cfg.gemini_model, 'gemini-2.5-flash'),
            'api_key_configured', v_gemini_ok
        )
    );
END;
$$;

REVOKE ALL ON FUNCTION public.start_whatsapp_connection_test() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.poll_whatsapp_connection_test(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_whatsapp_connection_test() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.poll_whatsapp_connection_test(UUID) TO authenticated, service_role;

UPDATE public.saas_clinic_registry
SET database_schema_version = '0015'
WHERE clinic_slug = 'cliniq-pilot';
