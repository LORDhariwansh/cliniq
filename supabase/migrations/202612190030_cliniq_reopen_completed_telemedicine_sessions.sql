-- ============================================================================
-- CLINIQ Migration 0030: Reopen Completed Telemedicine Rooms on Link Re-share
-- & Patient Waiting Room Entry
-- 1. create_telemedicine_session_atomic reopens COMPLETED/CANCELLED rooms back
--    to SCHEDULED when the underlying appointment is still active.
-- 2. record_telemedicine_patient_consent_service transitions COMPLETED rooms
--    back to WAITING_ROOM when a patient opens the link and gives consent.
-- 3. Restores existing upcoming BOOKED test/live rooms (e.g., TM-2026-0001 with
--    patient consent already captured) so they show up in Active Video Queue.
-- ============================================================================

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
    v_appt_open BOOLEAN := true;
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

    v_appt_open := upper(COALESCE(v_appt.status, '')) NOT IN ('CANCELLED', 'NO_SHOW', 'COMPLETED');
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
            status = CASE
                WHEN status IN ('CANCELLED', 'COMPLETED') AND v_appt_open THEN
                    CASE WHEN status = 'COMPLETED' AND patient_consent_captured THEN 'WAITING_ROOM' ELSE 'SCHEDULED' END
                ELSE status
            END,
            ended_at = CASE
                WHEN status IN ('CANCELLED', 'COMPLETED') AND v_appt_open THEN NULL
                ELSE ended_at
            END,
            patient_consent_captured = CASE WHEN status = 'CANCELLED' AND v_appt_open THEN false ELSE patient_consent_captured END,
            patient_consent_at = CASE WHEN status = 'CANCELLED' AND v_appt_open THEN NULL ELSE patient_consent_at END,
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
        status = CASE
            WHEN p_consent AND ts.status IN ('SCHEDULED', 'COMPLETED') THEN 'WAITING_ROOM'
            ELSE ts.status
        END,
        ended_at = CASE
            WHEN p_consent AND ts.status = 'COMPLETED' THEN NULL
            ELSE ts.ended_at
        END,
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

-- Reopen currently upcoming BOOKED appointments whose telemedicine rooms were previously closed
UPDATE public.telemedicine_sessions ts
SET status = CASE WHEN ts.patient_consent_captured THEN 'WAITING_ROOM' ELSE 'SCHEDULED' END,
    ended_at = NULL,
    updated_at = now()
FROM public.appointments a
WHERE a.id = ts.appointment_id
  AND a.is_deleted = false
  AND ts.is_deleted = false
  AND ts.status = 'COMPLETED'
  AND upper(COALESCE(a.status, '')) NOT IN ('CANCELLED', 'NO_SHOW', 'COMPLETED')
  AND a.appointment_date >= CURRENT_DATE;

REVOKE ALL ON FUNCTION public.create_telemedicine_session_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_telemedicine_session_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.record_telemedicine_patient_consent_service(TEXT, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_telemedicine_patient_consent_service(TEXT, BOOLEAN, TEXT) TO service_role;

UPDATE public.saas_clinic_registry
SET database_schema_version = '0030'
WHERE clinic_slug = 'cliniq-pilot';
