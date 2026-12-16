-- ============================================================================
-- CLINIQ Migration 0014: Extend Meta Cloud API Test with Asset Permission Probe
-- Probes /{phone_id}/whatsapp_business_profile alongside /{phone_id} so missing
-- System User WhatsApp Account asset assignment (#10 / #100) is detected right away.
-- ============================================================================

ALTER TABLE public.whatsapp_connection_test_runs
    ADD COLUMN IF NOT EXISTS profile_req_id BIGINT,
    ADD COLUMN IF NOT EXISTS waba_req_id BIGINT;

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
    v_profile_req_id BIGINT;
    v_waba_req_id BIGINT := NULL;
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

    v_profile_req_id := net.http_get(
        url := 'https://graph.facebook.com/v21.0/' || v_phone_id || '/whatsapp_business_profile?fields=about,messaging_product',
        headers := jsonb_build_object('Authorization', 'Bearer ' || v_token),
        timeout_milliseconds := 7000
    );

    IF v_waba_id IS NOT NULL AND v_waba_id ~ '^[0-9]{5,40}$' THEN
        v_waba_req_id := net.http_get(
            url := 'https://graph.facebook.com/v21.0/' || v_waba_id || '/subscribed_apps',
            headers := jsonb_build_object('Authorization', 'Bearer ' || v_token),
            timeout_milliseconds := 7000
        );
    END IF;

    INSERT INTO public.whatsapp_connection_test_runs (clinic_id, user_id, phone_req_id, perm_req_id, profile_req_id, waba_req_id, status)
    VALUES (v_clinic_id, v_user_id, v_phone_req_id, v_perm_req_id, v_profile_req_id, v_waba_req_id, 'PENDING')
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
    v_prof_resp RECORD;
    v_waba_resp RECORD;
    v_phone_json JSONB := '{}'::JSONB;
    v_perm_json JSONB := '{}'::JSONB;
    v_prof_json JSONB := '{}'::JSONB;
    v_waba_json JSONB := '{}'::JSONB;
    v_granted_perms TEXT[] := ARRAY[]::TEXT[];
    v_app_secret_ok BOOLEAN := false;
    v_gemini_ok BOOLEAN := false;
    v_asset_ok BOOLEAN := true;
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
    IF v_run.profile_req_id IS NOT NULL THEN
        SELECT * INTO v_prof_resp FROM net._http_response WHERE id = v_run.profile_req_id;
    END IF;
    IF v_run.waba_req_id IS NOT NULL THEN
        SELECT * INTO v_waba_resp FROM net._http_response WHERE id = v_run.waba_req_id;
    END IF;

    IF (v_phone_resp.id IS NULL OR (v_run.profile_req_id IS NOT NULL AND v_prof_resp.id IS NULL))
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

    IF v_run.profile_req_id IS NOT NULL AND v_prof_resp.id IS NOT NULL THEN
        BEGIN
            v_prof_json := COALESCE(v_prof_resp.content::JSONB, '{}'::JSONB);
        EXCEPTION WHEN OTHERS THEN
            v_prof_json := '{}'::JSONB;
        END;
        IF COALESCE(v_prof_resp.status_code, 500) <> 200 THEN
            v_asset_ok := false;
        END IF;
    END IF;

    UPDATE public.whatsapp_connection_test_runs SET status = 'COMPLETED' WHERE id = v_run.id;

    IF v_phone_resp.status_code = 200 AND v_asset_ok THEN
        RETURN jsonb_build_object(
            'pending', false,
            'whatsapp', jsonb_build_object(
                'status', 'CONNECTED',
                'phone_number_id', v_phone_json->>'id',
                'display_phone_number', v_phone_json->>'display_phone_number',
                'verified_name', v_phone_json->>'verified_name',
                'quality_rating', v_phone_json->>'quality_rating',
                'permissions_granted', to_jsonb(v_granted_perms),
                'messaging_asset_authorized', true,
                'app_secret_configured', v_app_secret_ok,
                'hmac_ready', v_app_secret_ok,
                'verify_token_configured', NULLIF(trim(COALESCE(v_cfg.whatsapp_verify_token, '')), '') IS NOT NULL,
                'message', format(
                    'Verified Meta number %s (%s) with messaging permission. Webhook HMAC Secret: %s.',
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

    IF v_phone_resp.status_code = 200 AND NOT v_asset_ok THEN
        v_err_msg := format(
            'Meta Token reached Phone %s (%s), BUT lacks messaging asset authorization (%s). In Meta Business Settings -> Users -> System Users -> Assign Assets -> WhatsApp Accounts, assign your WABA with Full Control & regenerate token.',
            COALESCE(v_phone_json->>'display_phone_number', v_cfg.whatsapp_phone_number_id),
            COALESCE(v_phone_json->>'verified_name', 'Business Account'),
            COALESCE(v_prof_json->'error'->>'message', 'Application does not have permission for this action')
        );
    ELSE
        v_err_msg := COALESCE(
            v_phone_json->'error'->>'message',
            v_phone_resp.error_msg,
            format('Meta Graph API returned HTTP %s', COALESCE(v_phone_resp.status_code, 502))
        );
    END IF;
    v_err_msg := regexp_replace(v_err_msg, 'EAAP[A-Za-z0-9]+', '[REDACTED_TOKEN]', 'g');

    RETURN jsonb_build_object(
        'pending', false,
        'whatsapp', jsonb_build_object(
            'status', 'ERROR',
            'http_status', CASE WHEN v_phone_resp.status_code = 200 AND NOT v_asset_ok THEN v_prof_resp.status_code ELSE v_phone_resp.status_code END,
            'display_phone_number', v_phone_json->>'display_phone_number',
            'verified_name', v_phone_json->>'verified_name',
            'messaging_asset_authorized', v_asset_ok,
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

REVOKE ALL ON FUNCTION public.start_whatsapp_connection_test() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.poll_whatsapp_connection_test(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_whatsapp_connection_test() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.poll_whatsapp_connection_test(UUID) TO authenticated, service_role;

UPDATE public.saas_clinic_registry
SET database_schema_version = '0014'
WHERE clinic_slug = 'cliniq-pilot';
