-- ============================================================================
-- CLINIQ Migration 0029: Fix Telemedicine Patient Consent Column &
-- Multi-Token Link Sharing Reliability
-- 1. Fixes record_telemedicine_patient_consent_service inserting non-existent
--    column "consented_at" instead of "opt_in_timestamp" + "updated_via_portal_at"
--    and ensures existing patients' telemedicine_consent is updated via upsert.
-- 2. Adds telemedicine_join_tokens so copying, refreshing, or portal-launching
--    a join link never invalidates previously shared WhatsApp join links.
-- 3. Returns automation_job_id & contact metadata from create_telemedicine_session_atomic
--    and avoids stamping whatsapp_invite_sent_at until Meta delivery succeeds.
-- ============================================================================

-- 1. Multi-token registry for active telemedicine sessions
CREATE TABLE IF NOT EXISTS public.telemedicine_join_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    session_id UUID NOT NULL REFERENCES public.telemedicine_sessions(id) ON DELETE CASCADE,
    token_hash VARCHAR(128) NOT NULL,
    source VARCHAR(40) NOT NULL DEFAULT 'STAFF_LINK',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_telemedicine_join_tokens_hash
    ON public.telemedicine_join_tokens (token_hash)
    WHERE is_deleted = false;

CREATE INDEX IF NOT EXISTS idx_telemedicine_join_tokens_session
    ON public.telemedicine_join_tokens (session_id, created_at DESC)
    WHERE is_deleted = false;

ALTER TABLE public.telemedicine_join_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS telemedicine_join_tokens_select ON public.telemedicine_join_tokens;
CREATE POLICY telemedicine_join_tokens_select ON public.telemedicine_join_tokens
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['appointments:read', 'emr:read', 'emr:write', 'admin:all'])
    );

DROP POLICY IF EXISTS telemedicine_join_tokens_write ON public.telemedicine_join_tokens;
CREATE POLICY telemedicine_join_tokens_write ON public.telemedicine_join_tokens
    FOR ALL TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['appointments:write', 'emr:write', 'admin:all'])
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['appointments:write', 'emr:write', 'admin:all'])
    );

-- Backfill current session hashes + previously queued/sent WhatsApp join tokens
INSERT INTO public.telemedicine_join_tokens (clinic_id, session_id, token_hash, source)
SELECT ts.clinic_id, ts.id, ts.patient_join_token_hash, 'BACKFILL_SESSION'
FROM public.telemedicine_sessions ts
WHERE ts.is_deleted = false
  AND NULLIF(trim(ts.patient_join_token_hash), '') IS NOT NULL
ON CONFLICT (token_hash) WHERE is_deleted = false DO NOTHING;

INSERT INTO public.telemedicine_join_tokens (clinic_id, session_id, token_hash, source)
SELECT
    ts.clinic_id,
    ts.id,
    encode(
        sha256(
            convert_to(
                split_part(aj.payload->>'join_url', '/telemedicine/join/', 2),
                'utf8'
            )
        ),
        'hex'
    ) AS token_hash,
    'BACKFILL_JOB'
FROM public.automation_jobs aj
JOIN public.telemedicine_sessions ts
  ON ts.id = aj.entity_id
 AND ts.clinic_id = aj.clinic_id
 AND ts.is_deleted = false
WHERE aj.action_type = 'TELEMEDICINE_LINK'
  AND aj.is_deleted = false
  AND (aj.payload->>'join_url') LIKE '%/telemedicine/join/%'
  AND NULLIF(trim(split_part(aj.payload->>'join_url', '/telemedicine/join/', 2)), '') IS NOT NULL
ON CONFLICT (token_hash) WHERE is_deleted = false DO NOTHING;

-- 2. Updated create_telemedicine_session_atomic
CREATE OR REPLACE FUNCTION public.create_telemedicine_session_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_appt_id UUID := (p_payload->>'appointment_id')::UUID;
    v_send_whatsapp BOOLEAN := COALESCE((p_payload->>'send_whatsapp')::BOOLEAN, false);
    v_base_url TEXT := COALESCE(NULLIF(p_payload->>'app_base_url', ''), '');
    v_appt RECORD;
    v_rule RECORD;
    v_raw_token TEXT;
    v_token_hash TEXT;
    v_room_code TEXT;
    v_existing RECORD;
    v_row RECORD;
    v_job_id UUID := NULL;
    v_has_phone BOOLEAN := false;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['appointments:write', 'emr:write', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    SELECT a.*, pt.full_name AS patient_name, pt.phone AS patient_phone, d.full_name AS doctor_name
    INTO v_appt
    FROM public.appointments a
    JOIN public.patients pt ON pt.id = a.patient_id
    JOIN public.doctors d ON d.id = a.doctor_id
    WHERE a.id = v_appt_id AND a.clinic_id = v_clinic_id AND a.is_deleted = false;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Appointment not found' USING ERRCODE = 'P0002';
    END IF;

    v_has_phone := NULLIF(trim(COALESCE(v_appt.patient_phone, '')), '') IS NOT NULL;
    v_raw_token := encode(sha256(convert_to(gen_random_uuid()::TEXT || clock_timestamp()::TEXT, 'utf8')), 'hex');
    v_token_hash := encode(sha256(convert_to(v_raw_token, 'utf8')), 'hex');

    SELECT * INTO v_existing
    FROM public.telemedicine_sessions
    WHERE clinic_id = v_clinic_id AND appointment_id = v_appt_id AND is_deleted = false
    LIMIT 1;

    IF FOUND THEN
        UPDATE public.telemedicine_sessions
        SET patient_join_token_hash = v_token_hash,
            status = CASE WHEN status = 'CANCELLED' THEN 'SCHEDULED' ELSE status END,
            ended_at = CASE WHEN status = 'CANCELLED' THEN NULL ELSE ended_at END,
            patient_consent_captured = CASE WHEN status = 'CANCELLED' THEN false ELSE patient_consent_captured END,
            patient_consent_at = CASE WHEN status = 'CANCELLED' THEN NULL ELSE patient_consent_at END,
            updated_at = now()
        WHERE id = v_existing.id
        RETURNING * INTO v_row;
    ELSE
        v_room_code := public.next_clinic_code(v_clinic_id, 'TM_' || to_char(CURRENT_DATE, 'YYYY'), 'TM-' || to_char(CURRENT_DATE, 'YYYY') || '-', 4);
        INSERT INTO public.telemedicine_sessions (
            clinic_id, branch_id, appointment_id, patient_id, doctor_id,
            room_code, patient_join_token_hash, provider, status, created_by
        )
        VALUES (
            v_clinic_id, v_appt.branch_id, v_appt_id, v_appt.patient_id, v_appt.doctor_id,
            v_room_code, v_token_hash, 'WEBRTC_REALTIME', 'SCHEDULED', v_user_id
        )
        RETURNING * INTO v_row;

        UPDATE public.appointments
        SET appointment_type = 'TELEMEDICINE', updated_at = now()
        WHERE id = v_appt_id AND upper(COALESCE(appointment_type, '')) <> 'TELEMEDICINE';
    END IF;

    INSERT INTO public.telemedicine_join_tokens (clinic_id, session_id, token_hash, source)
    VALUES (
        v_clinic_id,
        v_row.id,
        v_token_hash,
        CASE WHEN v_send_whatsapp THEN 'WHATSAPP_INVITE' ELSE 'STAFF_SHARE' END
    )
    ON CONFLICT (token_hash) WHERE is_deleted = false DO NOTHING;

    IF v_send_whatsapp AND v_has_phone THEN
        SELECT id, template_name, conditions_json
        INTO v_rule
        FROM public.automation_rules
        WHERE clinic_id = v_clinic_id
          AND rule_key = 'telemedicine.session.link'
          AND is_deleted = false
        LIMIT 1;

        INSERT INTO public.automation_jobs (
            clinic_id, rule_id, rule_key, event_type, action_type, channel, entity_type, entity_id,
            patient_id, recipient_phone, template_name, payload, idempotency_key, scheduled_for, next_attempt_at
        )
        VALUES (
            v_clinic_id,
            v_rule.id,
            'telemedicine.session.link',
            'TELEMEDICINE_SESSION_CREATED',
            'TELEMEDICINE_LINK',
            'WHATSAPP',
            'TelemedicineSession',
            v_row.id,
            v_appt.patient_id,
            v_appt.patient_phone,
            v_rule.template_name,
            jsonb_build_object(
                'patient_name', v_appt.patient_name,
                'doctor_name', v_appt.doctor_name,
                'appointment_date', v_appt.appointment_date,
                'start_time', v_appt.start_time,
                'room_code', v_row.room_code,
                'join_url', CASE WHEN v_base_url <> '' THEN rtrim(v_base_url, '/') || '/telemedicine/join/' || v_raw_token ELSE '/telemedicine/join/' || v_raw_token END,
                'rule_conditions', COALESCE(v_rule.conditions_json, '{}'::jsonb)
            ),
            format('telemed_link:%s:%s', v_row.id, substr(v_token_hash, 1, 10)),
            now(),
            now()
        )
        ON CONFLICT (clinic_id, idempotency_key) WHERE is_deleted = false DO NOTHING
        RETURNING id INTO v_job_id;
    END IF;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (v_clinic_id, v_user_id, 'TELEMEDICINE_SESSION_READY', 'TelemedicineSession', v_row.id::TEXT, format('Prepared video room %s', v_row.room_code));

    RETURN to_jsonb(v_row) || jsonb_build_object(
        'raw_join_token', v_raw_token,
        'automation_job_id', v_job_id,
        'has_patient_phone', v_has_phone,
        'patient_phone', v_appt.patient_phone,
        'patient_name', v_appt.patient_name,
        'doctor_name', v_appt.doctor_name,
        'appointment_date', v_appt.appointment_date,
        'start_time', v_appt.start_time
    );
END;
$$;

-- 3. Service-role RPCs: resolve any valid session token & fix consent upsert
CREATE OR REPLACE FUNCTION public.get_telemedicine_join_context_service(p_token_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_sess RECORD;
BEGIN
    SELECT ts.*, c.name AS clinic_name, c.phone AS clinic_phone,
           pt.full_name AS patient_name, pt.patient_id AS patient_code,
           d.full_name AS doctor_name, d.specialization AS doctor_specialization,
           a.appointment_date, a.start_time, a.appointment_number
    INTO v_sess
    FROM public.telemedicine_sessions ts
    JOIN public.clinics c ON c.id = ts.clinic_id
    JOIN public.patients pt ON pt.id = ts.patient_id
    JOIN public.doctors d ON d.id = ts.doctor_id
    JOIN public.appointments a ON a.id = ts.appointment_id
    WHERE ts.is_deleted = false
      AND (
          ts.patient_join_token_hash = p_token_hash
          OR EXISTS (
              SELECT 1 FROM public.telemedicine_join_tokens tjt
              WHERE tjt.session_id = ts.id
                AND tjt.token_hash = p_token_hash
                AND tjt.is_deleted = false
          )
      )
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('valid', false, 'error', 'Telemedicine link is invalid or expired.');
    END IF;

    IF v_sess.status = 'CANCELLED' THEN
        RETURN jsonb_build_object('valid', false, 'error', 'This teleconsultation appointment has been cancelled.');
    END IF;

    RETURN jsonb_build_object(
        'valid', true,
        'session', jsonb_build_object(
            'id', v_sess.id,
            'room_code', v_sess.room_code,
            'status', v_sess.status,
            'clinic_name', v_sess.clinic_name,
            'clinic_phone', v_sess.clinic_phone,
            'patient_name', v_sess.patient_name,
            'patient_code', v_sess.patient_code,
            'doctor_name', v_sess.doctor_name,
            'doctor_specialization', v_sess.doctor_specialization,
            'appointment_date', v_sess.appointment_date,
            'start_time', v_sess.start_time,
            'appointment_number', v_sess.appointment_number,
            'patient_consent_captured', v_sess.patient_consent_captured,
            'patient_consent_at', v_sess.patient_consent_at
        )
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.record_telemedicine_patient_consent_service(
    p_token_hash TEXT,
    p_consent BOOLEAN,
    p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_sess RECORD;
BEGIN
    UPDATE public.telemedicine_sessions ts
    SET patient_consent_captured = p_consent,
        patient_consent_at = CASE WHEN p_consent THEN COALESCE(ts.patient_consent_at, now()) ELSE ts.patient_consent_at END,
        consent_notes = COALESCE(NULLIF(p_notes, ''), ts.consent_notes),
        status = CASE WHEN p_consent AND ts.status = 'SCHEDULED' THEN 'WAITING_ROOM' ELSE ts.status END,
        updated_at = now()
    WHERE ts.is_deleted = false
      AND ts.status <> 'CANCELLED'
      AND (
          ts.patient_join_token_hash = p_token_hash
          OR EXISTS (
              SELECT 1 FROM public.telemedicine_join_tokens tjt
              WHERE tjt.session_id = ts.id
                AND tjt.token_hash = p_token_hash
                AND tjt.is_deleted = false
          )
      )
    RETURNING * INTO v_sess;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('valid', false, 'error', 'Telemedicine session not found');
    END IF;

    INSERT INTO public.patient_communication_consents (
        clinic_id,
        patient_id,
        telemedicine_consent,
        consent_source,
        opt_in_timestamp,
        updated_via_portal_at
    )
    VALUES (
        v_sess.clinic_id,
        v_sess.patient_id,
        p_consent,
        'TELEMEDICINE_JOIN',
        (now() AT TIME ZONE 'UTC'),
        now()
    )
    ON CONFLICT (clinic_id, patient_id) WHERE is_deleted = false DO UPDATE
    SET telemedicine_consent = CASE
            WHEN p_consent THEN true
            ELSE public.patient_communication_consents.telemedicine_consent
        END,
        consent_source = 'TELEMEDICINE_JOIN',
        updated_via_portal_at = now(),
        updated_at = now();

    RETURN jsonb_build_object(
        'valid', true,
        'status', v_sess.status,
        'patient_consent_captured', v_sess.patient_consent_captured,
        'patient_consent_at', v_sess.patient_consent_at
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.prepare_portal_telemedicine_join_service(
    p_session_token_hash TEXT,
    p_telemedicine_session_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_sess RECORD;
    v_raw_token TEXT;
    v_token_hash TEXT;
    v_updated_id UUID;
BEGIN
    SELECT s.clinic_id, s.patient_id
    INTO v_sess
    FROM public.patient_portal_sessions s
    WHERE s.token_hash = p_session_token_hash
      AND s.revoked_at IS NULL
      AND s.expires_at > now()
      AND s.is_deleted = false
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('valid', false, 'error', 'Unauthorized patient session');
    END IF;

    v_raw_token := encode(sha256(convert_to(gen_random_uuid()::TEXT || clock_timestamp()::TEXT, 'utf8')), 'hex');
    v_token_hash := encode(sha256(convert_to(v_raw_token, 'utf8')), 'hex');

    UPDATE public.telemedicine_sessions
    SET patient_join_token_hash = v_token_hash,
        updated_at = now()
    WHERE id = p_telemedicine_session_id
      AND clinic_id = v_sess.clinic_id
      AND patient_id = v_sess.patient_id
      AND is_deleted = false
      AND status <> 'CANCELLED'
    RETURNING id INTO v_updated_id;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('valid', false, 'error', 'Telemedicine session not available');
    END IF;

    INSERT INTO public.telemedicine_join_tokens (clinic_id, session_id, token_hash, source)
    VALUES (v_sess.clinic_id, v_updated_id, v_token_hash, 'PATIENT_PORTAL')
    ON CONFLICT (token_hash) WHERE is_deleted = false DO NOTHING;

    RETURN jsonb_build_object('valid', true, 'raw_join_token', v_raw_token);
END;
$$;

-- 4. Least-privilege function grants
REVOKE ALL ON FUNCTION public.create_telemedicine_session_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_telemedicine_session_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_telemedicine_join_context_service(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_telemedicine_join_context_service(TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.record_telemedicine_patient_consent_service(TEXT, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_telemedicine_patient_consent_service(TEXT, BOOLEAN, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.prepare_portal_telemedicine_join_service(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_portal_telemedicine_join_service(TEXT, UUID) TO service_role;

UPDATE public.saas_clinic_registry
SET database_schema_version = '0029'
WHERE clinic_slug = 'cliniq-pilot';
