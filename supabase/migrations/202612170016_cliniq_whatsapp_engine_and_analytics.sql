-- ============================================================================
-- CLINIQ Migration 0016: Structured WhatsApp AI Queue, State Tracking & Analytics
-- - Adds durable async queue table `whatsapp_ai_jobs`
-- - Adds latency tracking columns on `whatsapp_messages`
-- - Adds `greeting_message` & `booking_behavior` on `whatsapp_ai_configs`
-- - Provides `enqueue_whatsapp_ai_job` (durable DB queue + pg_net worker wake)
-- - Provides `get_whatsapp_analytics` (avg / p50 / p95 response latencies)
-- ============================================================================

ALTER TABLE public.whatsapp_ai_configs
    ADD COLUMN IF NOT EXISTS greeting_message TEXT,
    ADD COLUMN IF NOT EXISTS booking_behavior JSONB NOT NULL DEFAULT '{"auto_book_slots":true,"send_ack_message":true,"slot_step_minutes":30}'::JSONB;

ALTER TABLE public.whatsapp_messages
    ADD COLUMN IF NOT EXISTS ack_latency_ms INTEGER,
    ADD COLUMN IF NOT EXISTS ai_latency_ms INTEGER,
    ADD COLUMN IF NOT EXISTS total_latency_ms INTEGER;

CREATE TABLE IF NOT EXISTS public.whatsapp_ai_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    conversation_id UUID NOT NULL REFERENCES public.whatsapp_conversations(id) ON DELETE CASCADE,
    contact_id UUID NOT NULL REFERENCES public.whatsapp_contacts(id) ON DELETE CASCADE,
    inbound_message_id UUID REFERENCES public.whatsapp_messages(id) ON DELETE SET NULL,
    recipient_phone VARCHAR(50) NOT NULL,
    inbound_text TEXT NOT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    retry_count INTEGER NOT NULL DEFAULT 0,
    max_retries INTEGER NOT NULL DEFAULT 3,
    ack_latency_ms INTEGER,
    ai_latency_ms INTEGER,
    total_latency_ms INTEGER,
    state_before VARCHAR(60),
    state_after VARCHAR(60),
    intent VARCHAR(60),
    error_message TEXT,
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS idx_wa_ai_jobs_pending
    ON public.whatsapp_ai_jobs (status, created_at)
    WHERE is_deleted = false AND status IN ('PENDING', 'FAILED');

CREATE INDEX IF NOT EXISTS idx_wa_ai_jobs_clinic_created
    ON public.whatsapp_ai_jobs (clinic_id, created_at DESC)
    WHERE is_deleted = false;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_whatsapp_ai_jobs_updated_at') THEN
        CREATE TRIGGER trg_whatsapp_ai_jobs_updated_at
            BEFORE UPDATE ON public.whatsapp_ai_jobs
            FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
    END IF;
END $$;

ALTER TABLE public.whatsapp_ai_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_ai_jobs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.whatsapp_ai_jobs TO authenticated;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'whatsapp_ai_jobs' AND policyname = 'wa_ai_jobs_select') THEN
        CREATE POLICY wa_ai_jobs_select ON public.whatsapp_ai_jobs
            FOR SELECT TO authenticated
            USING (
                clinic_id = public.get_my_clinic_id()
                AND is_deleted = false
                AND public.has_any_permission(ARRAY['appointments:read', 'emr:read', 'admin:all'])
            );
    END IF;
END $$;

-- Update safe config getter to include greeting_message & booking_behavior (preserves write-only Vault secrets)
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
        'greeting_message', v_cfg.greeting_message,
        'booking_behavior', v_cfg.booking_behavior,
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

-- Update secure config writer to persist greeting_message & booking_behavior alongside existing Vault fields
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

    PERFORM public.get_whatsapp_ai_config_safe();

    SELECT * INTO v_cfg
    FROM public.whatsapp_ai_configs
    WHERE clinic_id = v_clinic_id AND is_deleted = false
    LIMIT 1;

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
        greeting_message = CASE WHEN p_payload ? 'greeting_message' THEN p_payload->>'greeting_message' ELSE greeting_message END,
        booking_behavior = CASE WHEN p_payload ? 'booking_behavior' AND jsonb_typeof(p_payload->'booking_behavior') = 'object' THEN (p_payload->'booking_behavior') ELSE booking_behavior END,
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

-- Durable enqueue + pg_net worker wake (returns immediately so Meta webhook responds < 2s p95)
CREATE OR REPLACE FUNCTION public.enqueue_whatsapp_ai_job(
    p_clinic_id UUID,
    p_conversation_id UUID,
    p_contact_id UUID,
    p_inbound_message_id UUID,
    p_recipient_phone TEXT,
    p_inbound_text TEXT,
    p_ack_latency_ms INTEGER DEFAULT NULL,
    p_state_before TEXT DEFAULT 'NEW',
    p_worker_url TEXT DEFAULT NULL,
    p_internal_secret TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, net
AS $$
DECLARE
    v_job_id UUID;
    v_req_id BIGINT := NULL;
BEGIN
    INSERT INTO public.whatsapp_ai_jobs (
        clinic_id, conversation_id, contact_id, inbound_message_id,
        recipient_phone, inbound_text, status, ack_latency_ms, state_before
    )
    VALUES (
        p_clinic_id, p_conversation_id, p_contact_id, p_inbound_message_id,
        p_recipient_phone, p_inbound_text, 'PENDING', p_ack_latency_ms, p_state_before
    )
    RETURNING id INTO v_job_id;

    IF p_worker_url IS NOT NULL AND length(trim(p_worker_url)) > 8
       AND p_internal_secret IS NOT NULL AND length(trim(p_internal_secret)) >= 12 THEN
        SELECT net.http_post(
            url := p_worker_url,
            headers := jsonb_build_object(
                'Content-Type', 'application/json',
                'x-cliniq-cron-secret', p_internal_secret
            ),
            body := jsonb_build_object('action', 'process_ai_job', 'job_id', v_job_id, 'clinic_id', p_clinic_id)
        ) INTO v_req_id;
    END IF;

    RETURN jsonb_build_object('job_id', v_job_id, 'pg_net_request_id', v_req_id);
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_whatsapp_ai_job(UUID, UUID, UUID, UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_whatsapp_ai_job(UUID, UUID, UUID, UUID, TEXT, TEXT, INTEGER, TEXT, TEXT, TEXT) TO service_role;

-- Analytics aggregator: counts + avg, p50 & p95 latency telemetry
CREATE OR REPLACE FUNCTION public.get_whatsapp_analytics()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_failed_rows JSONB;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['appointments:read', 'emr:read', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(jsonb_agg(item), '[]'::JSONB) INTO v_failed_rows
    FROM (
        SELECT
            id,
            message_content AS content,
            error_message,
            delivery_status,
            created_at
        FROM public.whatsapp_messages
        WHERE clinic_id = v_clinic_id
          AND is_deleted = false
          AND delivery_status = 'FAILED'
        ORDER BY created_at DESC
        LIMIT 15
    ) item;

    RETURN jsonb_build_object(
        'incoming_messages', (
            SELECT count(*) FROM public.whatsapp_messages
            WHERE clinic_id = v_clinic_id AND is_deleted = false AND direction = 'INBOUND'
        ),
        'outgoing_messages', (
            SELECT count(*) FROM public.whatsapp_messages
            WHERE clinic_id = v_clinic_id AND is_deleted = false AND direction = 'OUTBOUND'
        ),
        'ai_responses', (
            SELECT count(*) FROM public.whatsapp_messages
            WHERE clinic_id = v_clinic_id AND is_deleted = false AND direction = 'OUTBOUND' AND sender_type = 'AI_BOT'
        ),
        'human_handoffs', (
            SELECT count(*) FROM public.whatsapp_conversations
            WHERE clinic_id = v_clinic_id AND is_deleted = false AND status = 'HUMAN_REQUIRED'
        ),
        'failed_messages', (
            SELECT count(*) FROM public.whatsapp_messages
            WHERE clinic_id = v_clinic_id AND is_deleted = false AND delivery_status = 'FAILED'
        ),
        'avg_response_latency_ms', COALESCE((
            SELECT ROUND(AVG(total_latency_ms))::INT FROM public.whatsapp_ai_jobs
            WHERE clinic_id = v_clinic_id AND is_deleted = false AND total_latency_ms IS NOT NULL
        ), 0),
        'p50_response_latency_ms', COALESCE((
            SELECT ROUND(percentile_cont(0.50) WITHIN GROUP (ORDER BY total_latency_ms))::INT FROM public.whatsapp_ai_jobs
            WHERE clinic_id = v_clinic_id AND is_deleted = false AND total_latency_ms IS NOT NULL
        ), 0),
        'p95_response_latency_ms', COALESCE((
            SELECT ROUND(percentile_cont(0.95) WITHIN GROUP (ORDER BY total_latency_ms))::INT FROM public.whatsapp_ai_jobs
            WHERE clinic_id = v_clinic_id AND is_deleted = false AND total_latency_ms IS NOT NULL
        ), 0),
        'p95_ack_latency_ms', COALESCE((
            SELECT ROUND(percentile_cont(0.95) WITHIN GROUP (ORDER BY ack_latency_ms))::INT FROM public.whatsapp_ai_jobs
            WHERE clinic_id = v_clinic_id AND is_deleted = false AND ack_latency_ms IS NOT NULL
        ), 0),
        'jobs_pending', (
            SELECT count(*) FROM public.whatsapp_ai_jobs
            WHERE clinic_id = v_clinic_id AND is_deleted = false AND status IN ('PENDING', 'PROCESSING')
        ),
        'jobs_completed', (
            SELECT count(*) FROM public.whatsapp_ai_jobs
            WHERE clinic_id = v_clinic_id AND is_deleted = false AND status = 'COMPLETED'
        ),
        'recent_failed', v_failed_rows
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_whatsapp_analytics() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_whatsapp_analytics() TO authenticated;

UPDATE public.saas_clinic_registry
SET database_schema_version = '0016',
    updated_at = now()
WHERE is_deleted = false;
