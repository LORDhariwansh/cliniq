-- ============================================================================
-- CLINIQ Migration 0018: WhatsApp AI Receptionist Dashboard KPIs, Policy & FAQs
-- - Adds `walkin_accepted`, `what_to_bring`, `cancellation_policy_text` to clinic_settings
-- - Fixes `get_whatsapp_ai_overview()` field names & WHATSAPP source filtering
-- - Extends `book_whatsapp_appointment_atomic` with optional age & patient_type
-- - Seeds missing non-destructive Dermatology & Practical FAQs for existing clinics
-- ============================================================================

ALTER TABLE public.clinic_settings
    ADD COLUMN IF NOT EXISTS walkin_accepted BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS what_to_bring TEXT DEFAULT 'Please carry any previous dermatology prescriptions, skincare products, or lab reports.',
    ADD COLUMN IF NOT EXISTS cancellation_policy_text TEXT DEFAULT 'You can reschedule or cancel free of charge up to 2 hours before your appointment via WhatsApp or reception.';

CREATE OR REPLACE FUNCTION public.get_whatsapp_ai_overview()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['appointments:read', 'emr:read', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    RETURN jsonb_build_object(
        'total_conversations', (
            SELECT count(*) FROM public.whatsapp_conversations
            WHERE clinic_id = v_clinic_id AND is_deleted = false
        ),
        'unread_conversations', (
            SELECT count(*) FROM public.whatsapp_conversations
            WHERE clinic_id = v_clinic_id AND is_deleted = false AND unread_count > 0
        ),
        'new_enquiries', (
            SELECT count(*) FROM public.whatsapp_conversations
            WHERE clinic_id = v_clinic_id AND is_deleted = false AND status IN ('ACTIVE', 'OPEN')
        ),
        'appointments_booked_via_whatsapp', (
            SELECT count(*) FROM public.appointments
            WHERE clinic_id = v_clinic_id AND is_deleted = false AND source IN ('WHATSAPP', 'WHATSAPP_AI', 'WHATSAPP_BOT')
        ),
        'pending_appointment_requests', (
            SELECT count(*) FROM public.whatsapp_conversations
            WHERE clinic_id = v_clinic_id AND is_deleted = false
              AND upper(COALESCE(conversation_state->>'state', '')) IN (
                'APPOINTMENT_INTENT', 'SELECTING_DOCTOR', 'SELECTING_DATE',
                'SELECTING_SLOT', 'COLLECTING_PATIENT_DETAILS', 'AWAITING_CONFIRMATION', 'BOOKING_IN_PROGRESS'
              )
        ),
        'appointments_cancelled_via_whatsapp', (
            SELECT count(*) FROM public.appointments
            WHERE clinic_id = v_clinic_id AND is_deleted = false
              AND source IN ('WHATSAPP', 'WHATSAPP_AI', 'WHATSAPP_BOT')
              AND status = 'CANCELLED'
        ),
        'ai_resolved_conversations', (
            SELECT count(*) FROM public.whatsapp_conversations
            WHERE clinic_id = v_clinic_id AND is_deleted = false AND status = 'RESOLVED'
        ),
        'human_assistance_required', (
            SELECT count(*) FROM public.whatsapp_conversations
            WHERE clinic_id = v_clinic_id AND is_deleted = false AND status = 'HUMAN_REQUIRED'
        ),
        'ai_responses', (
            SELECT count(*) FROM public.whatsapp_messages
            WHERE clinic_id = v_clinic_id AND is_deleted = false AND direction = 'OUTBOUND' AND sender_type = 'AI_BOT'
        ),
        'failed_messages', (
            SELECT count(*) FROM public.whatsapp_messages
            WHERE clinic_id = v_clinic_id AND is_deleted = false AND delivery_status = 'FAILED'
        )
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_whatsapp_ai_overview() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_whatsapp_ai_overview() TO authenticated;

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
    v_age INT := NULLIF(regexp_replace(COALESCE(p_payload->>'age', ''), '\D', '', 'g'), '')::INT;
    v_patient_type TEXT := upper(COALESCE(NULLIF(trim(COALESCE(p_payload->>'patient_type', '')), ''), 'NEW'));
    v_appt_type TEXT := 'NEW_CONSULTATION';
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

    IF v_age IS NOT NULL AND (v_age < 0 OR v_age > 120) THEN
        v_age := NULL;
    END IF;

    PERFORM pg_advisory_xact_lock(
        hashtext(p_clinic_id::TEXT || '|' || v_doctor_id::TEXT || '|' || v_date::TEXT || '|' || v_start::TEXT)
    );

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

    IF NOT EXISTS (
        SELECT 1 FROM public.doctors
        WHERE id = v_doctor_id AND clinic_id = p_clinic_id AND is_active = true AND is_deleted = false
    ) THEN
        RETURN jsonb_build_object('ok', false, 'collision', false, 'reason', 'Selected doctor is currently unavailable.');
    END IF;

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

    IF v_patient_id IS NOT NULL THEN
        v_appt_type := CASE WHEN v_patient_type = 'FOLLOW_UP' THEN 'FOLLOW_UP' ELSE 'FOLLOW_UP' END;
        IF v_age IS NOT NULL THEN
            UPDATE public.patients
            SET age = COALESCE(age, v_age)
            WHERE id = v_patient_id AND age IS NULL;
        END IF;
    ELSE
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
            age, gender, phone, referral_source, patient_category, status
        )
        VALUES (
            p_clinic_id, v_pt_code, v_first, v_last, v_patient_name,
            v_age, 'Other', v_phone, 'WhatsApp', 'General Dermatology', 'ACTIVE'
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
        v_appt_type, 'BOOKED', v_token, 'WHATSAPP',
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

-- Seed non-destructive Dermatology & Practical FAQs for clinics missing them
DO $$
DECLARE
    v_clinic RECORD;
    v_faq RECORD;
BEGIN
    FOR v_clinic IN SELECT id FROM public.clinics WHERE is_deleted = false LOOP
        FOR v_faq IN
            SELECT * FROM (VALUES
                ('Which dermatology treatments and services do you offer?',
                 'We provide consultations and care for acne & acne scars, hair fall/PRP, skin allergies, pigmentation/melasma, eczema & psoriasis, cosmetic dermatology, and laser treatments.',
                 'DERMATOLOGY_SERVICES',
                 '["acne","hair","allergy","pigmentation","eczema","psoriasis","laser","cosmetic","service","services","treatment","treatments","skin"]'::json),
                ('Do you accept walk-in patients or follow-up consultations?',
                 'Prior appointments help avoid waiting, and limited walk-in slots are accommodated when available. Follow-up consultations are also available at clinic follow-up rates.',
                 'PRACTICAL',
                 '["walk-in","walkin","walk in","follow up","followup","bring","documents","appointment needed"]'::json),
                ('What is the cancellation and rescheduling policy?',
                 'You can reschedule or cancel your appointment directly on WhatsApp (verified by OTP) or by contacting reception at least 2 hours before your visit.',
                 'PRACTICAL',
                 '["cancel policy","reschedule policy","policy","cancellation","refund","rescheduling"]'::json)
            ) AS t(question, answer, category, keywords)
        LOOP
            IF NOT EXISTS (
                SELECT 1 FROM public.whatsapp_faqs f
                WHERE f.clinic_id = v_clinic.id AND f.is_deleted = false AND lower(f.question) = lower(v_faq.question)
            ) THEN
                INSERT INTO public.whatsapp_faqs (clinic_id, question, answer, category, keywords, language, is_active)
                VALUES (v_clinic.id, v_faq.question, v_faq.answer, v_faq.category, v_faq.keywords, 'en', true);
            END IF;
        END LOOP;
    END LOOP;
END $$;

UPDATE public.saas_clinic_registry
SET database_schema_version = '0018',
    updated_at = now()
WHERE is_deleted = false;
