-- ============================================================================
-- CLINIQ Migration 0017: Stateful WhatsApp Memory, Deduplication & Atomic RPC
-- - Ensures `whatsapp_conversations.last_message_preview` exists cleanly
-- - Enforces unique inbound webhook event deduplication at DB level
-- - Provides `book_whatsapp_appointment_atomic` (`service_role` only) using
--   advisory locks so concurrent WhatsApp / Reception bookings cannot collide
-- ============================================================================

ALTER TABLE public.whatsapp_conversations
    ADD COLUMN IF NOT EXISTS last_message_preview TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_webhook_events_clinic_event_unique
    ON public.whatsapp_webhook_events (clinic_id, event_id)
    WHERE is_deleted = false AND clinic_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.book_whatsapp_appointment_atomic(
    p_clinic_id UUID,
    p_payload JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_doctor_id UUID := (p_payload->>'doctor_id')::UUID;
    v_date DATE := (p_payload->>'appointment_date')::DATE;
    v_start TIME := (p_payload->>'start_time')::TIME;
    v_dur INT := GREATEST(10, COALESCE(NULLIF(p_payload->>'duration_minutes', '')::INT, 15));
    v_end TIME := v_start + make_interval(mins => v_dur);
    v_patient_id UUID := NULLIF(trim(COALESCE(p_payload->>'patient_id', '')), '')::UUID;
    v_contact_id UUID := NULLIF(trim(COALESCE(p_payload->>'contact_id', '')), '')::UUID;
    v_phone TEXT := trim(COALESCE(p_payload->>'phone', ''));
    v_digits10 TEXT := right(regexp_replace(v_phone, '\D', '', 'g'), 10);
    v_patient_name TEXT := COALESCE(NULLIF(trim(COALESCE(p_payload->>'patient_name', '')), ''), 'WhatsApp Patient');
    v_reason TEXT := COALESCE(NULLIF(trim(COALESCE(p_payload->>'reason', '')), ''), 'Dermatology consultation (WhatsApp)');
    v_first TEXT;
    v_last TEXT;
    v_prefix TEXT;
    v_pt_code TEXT;
    v_apt_no TEXT;
    v_year TEXT := to_char(v_date, 'YYYY');
    v_token INT;
    v_appt RECORD;
    v_holiday RECORD;
BEGIN
    IF p_clinic_id IS NULL OR v_doctor_id IS NULL OR v_date IS NULL OR v_start IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'collision', false, 'reason', 'Missing required booking fields.');
    END IF;

    -- Serialize concurrent booking attempts on the exact same clinic/doctor/date/slot
    PERFORM pg_advisory_xact_lock(
        hashtext(p_clinic_id::TEXT || '|' || v_doctor_id::TEXT || '|' || v_date::TEXT || '|' || v_start::TEXT)
    );

    -- Check holiday block
    SELECT name INTO v_holiday
    FROM public.clinic_holidays
    WHERE clinic_id = p_clinic_id AND holiday_date = v_date AND is_deleted = false
    LIMIT 1;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'ok', false,
            'collision', true,
            'reason', format('Clinic is closed on %s (%s).', v_date, v_holiday.name)
        );
    END IF;

    -- Verify doctor active
    IF NOT EXISTS (
        SELECT 1 FROM public.doctors
        WHERE id = v_doctor_id AND clinic_id = p_clinic_id AND is_active = true AND is_deleted = false
    ) THEN
        RETURN jsonb_build_object('ok', false, 'collision', false, 'reason', 'Selected doctor is currently unavailable.');
    END IF;

    -- Check double-booking inside advisory lock
    IF EXISTS (
        SELECT 1 FROM public.appointments
        WHERE clinic_id = p_clinic_id
          AND doctor_id = v_doctor_id
          AND appointment_date = v_date
          AND start_time = v_start
          AND is_deleted = false
          AND is_override = false
          AND status NOT IN ('CANCELLED', 'NO_SHOW')
    ) THEN
        RETURN jsonb_build_object(
            'ok', false,
            'collision', true,
            'reason', format('That %s slot on %s was just booked by someone else.', ltrim(to_char(v_start, 'FMHH12:MI AM'), '0'), v_date)
        );
    END IF;

    -- Resolve existing patient or create a new patient atomically
    IF v_patient_id IS NOT NULL THEN
        SELECT id, patient_id, full_name INTO v_patient_id, v_pt_code, v_patient_name
        FROM public.patients
        WHERE id = v_patient_id AND clinic_id = p_clinic_id AND is_deleted = false
        LIMIT 1;
    END IF;

    IF v_patient_id IS NULL AND length(v_digits10) >= 8 THEN
        SELECT id, patient_id, full_name INTO v_patient_id, v_pt_code, v_patient_name
        FROM public.patients
        WHERE clinic_id = p_clinic_id
          AND is_deleted = false
          AND right(regexp_replace(COALESCE(phone, ''), '\D', '', 'g'), 10) = v_digits10
        ORDER BY created_at DESC
        LIMIT 1;
    END IF;

    IF v_patient_id IS NULL THEN
        SELECT COALESCE(patient_id_prefix, 'PT-') INTO v_prefix
        FROM public.clinic_settings
        WHERE clinic_id = p_clinic_id AND is_deleted = false
        LIMIT 1;
        v_prefix := COALESCE(v_prefix, 'PT-');
        v_pt_code := public.next_clinic_code(p_clinic_id, 'PATIENT', v_prefix, 4);
        v_first := split_part(v_patient_name, ' ', 1);
        v_last := COALESCE(NULLIF(trim(substr(v_patient_name, length(v_first) + 2)), ''), '-');

        INSERT INTO public.patients (
            clinic_id, patient_id, first_name, last_name, full_name,
            gender, phone, referral_source, patient_category, status
        )
        VALUES (
            p_clinic_id, v_pt_code, v_first, v_last, v_patient_name,
            'Other', v_phone, 'WhatsApp', 'General Dermatology', 'ACTIVE'
        )
        RETURNING id INTO v_patient_id;

        INSERT INTO public.patient_medical_histories (
            clinic_id, patient_id, fitzpatrick_type, skin_type
        )
        VALUES (p_clinic_id, v_patient_id, 'Type III', 'Combination');

        INSERT INTO public.patient_communication_consents (
            clinic_id, patient_id, whatsapp_opt_in, sms_opt_in, promotional_opt_in, opt_in_timestamp
        )
        VALUES (p_clinic_id, v_patient_id, true, true, false, now() AT TIME ZONE 'UTC');

        INSERT INTO public.audit_logs (clinic_id, action, entity_type, entity_id, details)
        VALUES (p_clinic_id, 'WHATSAPP_PATIENT_REGISTERED', 'Patient', v_patient_id::TEXT,
                format('Registered WhatsApp patient %s (%s)', v_patient_name, v_pt_code));
    END IF;

    IF v_contact_id IS NOT NULL THEN
        UPDATE public.whatsapp_contacts
        SET patient_id = v_patient_id
        WHERE id = v_contact_id AND clinic_id = p_clinic_id AND patient_id IS DISTINCT FROM v_patient_id;
    END IF;

    SELECT COALESCE(MAX(token_number), 0) + 1 INTO v_token
    FROM public.appointments
    WHERE clinic_id = p_clinic_id AND appointment_date = v_date AND is_deleted = false;

    v_apt_no := public.next_clinic_code(p_clinic_id, 'APPT_' || v_year, 'APT-' || v_year || '-', 4);

    INSERT INTO public.appointments (
        clinic_id, patient_id, doctor_id, appointment_number,
        appointment_date, start_time, end_time, duration_minutes,
        appointment_type, status, token_number, source,
        chief_complaint, is_override
    )
    VALUES (
        p_clinic_id, v_patient_id, v_doctor_id, v_apt_no,
        v_date, v_start, v_end, v_dur,
        'NEW_CONSULTATION', 'BOOKED', v_token, 'WHATSAPP',
        v_reason, false
    )
    RETURNING * INTO v_appt;

    INSERT INTO public.audit_logs (clinic_id, action, entity_type, entity_id, details)
    VALUES (p_clinic_id, 'WHATSAPP_APPOINTMENT_BOOKED', 'Appointment', v_appt.id::TEXT,
            format('Booked %s (Token #%s) on %s %s via WhatsApp AI', v_apt_no, v_token, v_date, v_start));

    RETURN jsonb_build_object(
        'ok', true,
        'appointment_id', v_appt.id,
        'appointment_number', v_appt.appointment_number,
        'token_number', v_appt.token_number,
        'display_time', ltrim(to_char(v_start, 'FMHH12:MI AM'), '0'),
        'patient_id', v_patient_id,
        'patient_code', v_pt_code,
        'patient_name', v_patient_name
    );
END;
$$;

REVOKE ALL ON FUNCTION public.book_whatsapp_appointment_atomic(UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.book_whatsapp_appointment_atomic(UUID, JSONB) TO service_role;

UPDATE public.saas_clinic_registry
SET database_schema_version = '0017',
    updated_at = now()
WHERE is_deleted = false;
