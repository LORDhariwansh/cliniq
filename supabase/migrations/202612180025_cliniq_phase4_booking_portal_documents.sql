-- ============================================================================
-- CLINIQ Migration 0025 (Phase 4): Public Online Appointment Booking (OTP),
-- Complete Patient Portal (Sessions, Records, Consents), and Document Scanning
-- & Client-Side OCR Metadata
-- Additive & idempotent. Preserves all existing tables and RLS isolation.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Extend Patient Attachments (OCR Text & Scan Metadata)
-- ----------------------------------------------------------------------------
ALTER TABLE public.patient_attachments
    ADD COLUMN IF NOT EXISTS extracted_text TEXT,
    ADD COLUMN IF NOT EXISTS ocr_confidence NUMERIC(5,2),
    ADD COLUMN IF NOT EXISTS ocr_engine VARCHAR(50),
    ADD COLUMN IF NOT EXISTS scan_source VARCHAR(40) NOT NULL DEFAULT 'FILE_UPLOAD',
    ADD COLUMN IF NOT EXISTS rotation_degrees SMALLINT NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS cropped_applied BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_patient_attachments_ocr_fts
    ON public.patient_attachments
    USING gin (to_tsvector('english', COALESCE(extracted_text, '') || ' ' || COALESCE(notes, '') || ' ' || COALESCE(file_name, '')));

-- ----------------------------------------------------------------------------
-- 2. Extend Patient OTPs, Consents & Appointments for Public Portal/Booking
-- ----------------------------------------------------------------------------
ALTER TABLE public.patient_otps
    ADD COLUMN IF NOT EXISTS delivery_channel VARCHAR(30) NOT NULL DEFAULT 'WHATSAPP',
    ADD COLUMN IF NOT EXISTS email VARCHAR(255),
    ADD COLUMN IF NOT EXISTS challenge_metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_patient_otps_lookup
    ON public.patient_otps (clinic_id, phone_number, purpose, is_used, expires_at DESC)
    WHERE is_deleted = false;

ALTER TABLE public.patient_communication_consents
    ADD COLUMN IF NOT EXISTS email_opt_in BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS telemedicine_consent BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS dpdp_data_consent BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS consent_source VARCHAR(40) NOT NULL DEFAULT 'CLINIC_DESK',
    ADD COLUMN IF NOT EXISTS updated_via_portal_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS uq_patient_comm_consent_clinic_patient
    ON public.patient_communication_consents (clinic_id, patient_id)
    WHERE is_deleted = false;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS public_booking_token VARCHAR(120),
    ADD COLUMN IF NOT EXISTS public_booking_token_expires_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS uq_appointments_public_booking_token
    ON public.appointments (public_booking_token)
    WHERE public_booking_token IS NOT NULL AND is_deleted = false;

-- ----------------------------------------------------------------------------
-- 3. Patient Portal Sessions (Tokenized Passwordless Patient Access)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.patient_portal_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
    phone_number VARCHAR(50) NOT NULL,
    email VARCHAR(255),
    token_hash TEXT NOT NULL,
    verified_channel VARCHAR(30) NOT NULL DEFAULT 'WHATSAPP',
    expires_at TIMESTAMPTZ NOT NULL,
    last_active_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_patient_portal_sessions_hash
    ON public.patient_portal_sessions (token_hash)
    WHERE revoked_at IS NULL AND is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_patient_portal_sessions_patient
    ON public.patient_portal_sessions (clinic_id, patient_id, expires_at DESC);

ALTER TABLE public.patient_portal_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS patient_portal_sessions_staff_read ON public.patient_portal_sessions;
CREATE POLICY patient_portal_sessions_staff_read ON public.patient_portal_sessions
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['admin:all', 'patients:read'])
    );

-- ----------------------------------------------------------------------------
-- 4. Public Online Booking & Patient Portal Service-Role RPCs
--    (Executed strictly by `public-portal` Edge Function via service_role)
-- ----------------------------------------------------------------------------

-- 4A. Public Clinic & Doctor Directory (Zero PHI)
CREATE OR REPLACE FUNCTION public.get_public_booking_clinic_context(p_slug TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic RECORD;
    v_settings RECORD;
    v_doctors JSONB;
    v_wa_cfg RECORD;
BEGIN
    IF NULLIF(trim(COALESCE(p_slug, '')), '') IS NOT NULL THEN
        SELECT c.* INTO v_clinic
        FROM public.clinics c
        LEFT JOIN public.saas_clinic_registry r
          ON (lower(r.clinic_slug) = lower(trim(p_slug)) OR lower(r.clinic_code) = lower(trim(p_slug)))
         AND r.is_deleted = false
        WHERE c.is_deleted = false
          AND c.is_active = true
          AND (
              lower(c.code) = lower(trim(p_slug))
              OR (r.clinic_name IS NOT NULL AND lower(c.name) = lower(r.clinic_name))
          )
        ORDER BY c.created_at ASC
        LIMIT 1;
    END IF;

    IF v_clinic.id IS NULL THEN
        SELECT c.* INTO v_clinic
        FROM public.clinics c
        WHERE c.is_deleted = false AND c.is_active = true
        ORDER BY c.created_at ASC
        LIMIT 1;
    END IF;

    IF v_clinic.id IS NULL THEN
        RETURN jsonb_build_object('valid', false, 'error', 'No active clinic found for online booking.');
    END IF;

    SELECT * INTO v_settings
    FROM public.clinic_settings
    WHERE clinic_id = v_clinic.id AND is_deleted = false
    LIMIT 1;

    SELECT * INTO v_wa_cfg
    FROM public.whatsapp_ai_configs
    WHERE clinic_id = v_clinic.id AND is_deleted = false
    LIMIT 1;

    SELECT COALESCE(jsonb_agg(row_to_json(d_sub)), '[]'::JSONB) INTO v_doctors
    FROM (
        SELECT id, full_name, qualification, specialization, department,
               consultation_fee, appointment_duration
        FROM public.doctors
        WHERE clinic_id = v_clinic.id AND is_deleted = false AND is_active = true
        ORDER BY full_name ASC
    ) d_sub;

    RETURN jsonb_build_object(
        'valid', true,
        'clinic', jsonb_build_object(
            'id', v_clinic.id,
            'name', v_clinic.name,
            'code', v_clinic.code,
            'phone', v_clinic.phone,
            'address', v_clinic.address,
            'city', v_clinic.city,
            'state', v_clinic.state,
            'default_appointment_duration', COALESCE(v_settings.default_appointment_duration, 15),
            'working_hours', v_settings.working_hours,
            'emergency_contact', v_settings.emergency_contact,
            'advance_booking_days', COALESCE(v_wa_cfg.advance_booking_days, 30),
            'cancellation_cutoff_hours', COALESCE(v_wa_cfg.cancellation_cutoff_hours, 4)
        ),
        'doctors', v_doctors
    );
END;
$$;

-- 4B. Unauthenticated Public Slot Availability Calculator
CREATE OR REPLACE FUNCTION public.get_public_doctor_available_slots(
    p_clinic_id UUID,
    p_doctor_id UUID,
    p_date DATE
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_dow INT := EXTRACT(ISODOW FROM p_date)::INT;
    v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::DATE;
    v_now_time TIME := (now() AT TIME ZONE 'Asia/Kolkata')::TIME;
    v_is_holiday BOOLEAN := false;
    v_sched RECORD;
    v_slot_start TIME;
    v_slot_end TIME;
    v_dur INT := 15;
    v_is_booked BOOLEAN;
    v_slots JSONB := '[]'::JSONB;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.clinics WHERE id = p_clinic_id AND is_deleted = false AND is_active = true) THEN
        RAISE EXCEPTION 'Clinic not found' USING ERRCODE = 'P0002';
    END IF;
    IF p_date < v_today THEN
        RETURN jsonb_build_object('date', p_date, 'slots', '[]'::JSONB, 'reason', 'Past date');
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.clinic_holidays
        WHERE clinic_id = p_clinic_id AND holiday_date = p_date AND is_deleted = false
    ) INTO v_is_holiday;
    IF v_is_holiday THEN
        RETURN jsonb_build_object('date', p_date, 'slots', '[]'::JSONB, 'reason', 'Clinic holiday');
    END IF;

    SELECT appointment_duration INTO v_dur
    FROM public.doctors WHERE id = p_doctor_id AND clinic_id = p_clinic_id AND is_deleted = false;
    v_dur := GREATEST(COALESCE(v_dur, 15), 10);

    FOR v_sched IN
        SELECT start_time, end_time, slot_duration_minutes, break_start, break_end
        FROM public.doctor_schedules
        WHERE clinic_id = p_clinic_id
          AND doctor_id = p_doctor_id
          AND day_of_week = (v_dow - 1)
          AND is_available = true
          AND is_deleted = false
        ORDER BY start_time ASC
    LOOP
        v_slot_start := v_sched.start_time;
        WHILE v_slot_start + make_interval(mins => COALESCE(v_sched.slot_duration_minutes, v_dur)) <= v_sched.end_time LOOP
            v_slot_end := v_slot_start + make_interval(mins => COALESCE(v_sched.slot_duration_minutes, v_dur));

            IF (p_date > v_today OR v_slot_start > (v_now_time + interval '15 minutes')) THEN
                IF v_sched.break_start IS NULL OR v_sched.break_end IS NULL
                   OR NOT (v_slot_start < v_sched.break_end AND v_slot_end > v_sched.break_start) THEN
                    SELECT EXISTS (
                        SELECT 1 FROM public.appointments
                        WHERE clinic_id = p_clinic_id
                          AND doctor_id = p_doctor_id
                          AND appointment_date = p_date
                          AND is_deleted = false
                          AND upper(COALESCE(status, 'BOOKED')) NOT IN ('CANCELLED', 'NO_SHOW')
                          AND start_time IS NOT NULL
                          AND start_time < v_slot_end
                          AND COALESCE(end_time, start_time + make_interval(mins => COALESCE(duration_minutes, 15))) > v_slot_start
                    ) INTO v_is_booked;

                    IF NOT v_is_booked THEN
                        v_slots := v_slots || jsonb_build_object(
                            'start_time', to_char(v_slot_start, 'HH24:MI'),
                            'end_time', to_char(v_slot_end, 'HH24:MI'),
                            'label', to_char(v_slot_start, 'FMHH12:MI AM')
                        );
                    END IF;
                END IF;
            END IF;
            v_slot_start := v_slot_end;
        END LOOP;
    END LOOP;

    -- Fallback default hours (10:00–13:00 & 16:00–19:00) if doctor has no explicit schedule rows configured yet
    IF jsonb_array_length(v_slots) = 0 AND NOT EXISTS (
        SELECT 1 FROM public.doctor_schedules WHERE clinic_id = p_clinic_id AND doctor_id = p_doctor_id AND is_deleted = false
    ) THEN
        v_slot_start := TIME '10:00';
        WHILE v_slot_start < TIME '19:00' LOOP
            v_slot_end := v_slot_start + make_interval(mins => v_dur);
            IF (v_slot_start < TIME '13:00' OR v_slot_start >= TIME '16:00')
               AND (p_date > v_today OR v_slot_start > (v_now_time + interval '15 minutes')) THEN
                SELECT EXISTS (
                    SELECT 1 FROM public.appointments
                    WHERE clinic_id = p_clinic_id
                      AND doctor_id = p_doctor_id
                      AND appointment_date = p_date
                      AND is_deleted = false
                      AND upper(COALESCE(status, 'BOOKED')) NOT IN ('CANCELLED', 'NO_SHOW')
                      AND start_time IS NOT NULL
                      AND start_time < v_slot_end
                      AND COALESCE(end_time, start_time + make_interval(mins => COALESCE(duration_minutes, 15))) > v_slot_start
                ) INTO v_is_booked;
                IF NOT v_is_booked THEN
                    v_slots := v_slots || jsonb_build_object(
                        'start_time', to_char(v_slot_start, 'HH24:MI'),
                        'end_time', to_char(v_slot_end, 'HH24:MI'),
                        'label', to_char(v_slot_start, 'FMHH12:MI AM')
                    );
                END IF;
            END IF;
            v_slot_start := v_slot_end;
        END LOOP;
    END IF;

    RETURN jsonb_build_object('date', p_date, 'slots', v_slots);
END;
$$;

-- 4C. Issue OTP Challenge (WhatsApp / Email — No SMS required)
CREATE OR REPLACE FUNCTION public.create_patient_otp_challenge_service(
    p_clinic_id UUID,
    p_phone TEXT,
    p_email TEXT DEFAULT NULL,
    p_purpose TEXT DEFAULT 'BOOKING',
    p_channel TEXT DEFAULT 'WHATSAPP'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_digits10 TEXT := right(regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g'), 10);
    v_clean_phone TEXT := COALESCE(NULLIF(trim(COALESCE(p_phone, '')), ''), v_digits10);
    v_purpose TEXT := UPPER(COALESCE(NULLIF(p_purpose, ''), 'BOOKING'));
    v_channel TEXT := UPPER(COALESCE(NULLIF(p_channel, ''), 'WHATSAPP'));
    v_otp_code TEXT := lpad((floor(random() * 900000 + 100000))::INT::TEXT, 6, '0');
    v_hash TEXT := encode(digest(v_otp_code || ':' || v_digits10 || ':' || v_purpose, 'sha256'), 'hex');
    v_expires TIMESTAMPTZ := now() + interval '10 minutes';
    v_otp_id UUID;
BEGIN
    IF length(v_digits10) < 10 THEN
        RAISE EXCEPTION 'Valid 10-digit mobile number is required' USING ERRCODE = '22023';
    END IF;

    UPDATE public.patient_otps
    SET is_used = true, updated_at = now()
    WHERE clinic_id = p_clinic_id
      AND right(regexp_replace(phone_number, '\D', '', 'g'), 10) = v_digits10
      AND purpose = v_purpose
      AND is_used = false
      AND is_deleted = false;

    INSERT INTO public.patient_otps (
        clinic_id, phone_number, email, delivery_channel, otp_hash, purpose, expires_at, attempts, is_used
    )
    VALUES (
        p_clinic_id, v_clean_phone, NULLIF(trim(COALESCE(p_email, '')), ''), v_channel, v_hash, v_purpose, v_expires, 0, false
    )
    RETURNING id INTO v_otp_id;

    RETURN jsonb_build_object(
        'otp_id', v_otp_id,
        'otp_code', v_otp_code,
        'expires_at', v_expires,
        'delivery_channel', v_channel,
        'digits10', v_digits10
    );
END;
$$;

-- 4D. Verify OTP & Optional Patient Portal Session Issue
CREATE OR REPLACE FUNCTION public.verify_patient_otp_service(
    p_clinic_id UUID,
    p_phone TEXT,
    p_otp_code TEXT,
    p_purpose TEXT DEFAULT 'PORTAL_LOGIN',
    p_session_token_hash TEXT DEFAULT NULL,
    p_full_name TEXT DEFAULT NULL,
    p_email TEXT DEFAULT NULL,
    p_gender TEXT DEFAULT 'Other',
    p_age INT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_digits10 TEXT := right(regexp_replace(COALESCE(p_phone, ''), '\D', '', 'g'), 10);
    v_purpose TEXT := UPPER(COALESCE(NULLIF(p_purpose, ''), 'PORTAL_LOGIN'));
    v_expected_hash TEXT := encode(digest(trim(COALESCE(p_otp_code, '')) || ':' || v_digits10 || ':' || v_purpose, 'sha256'), 'hex');
    v_otp RECORD;
    v_patient RECORD;
    v_year TEXT := to_char(CURRENT_DATE, 'YYYY');
    v_pat_no TEXT;
    v_first TEXT;
    v_last TEXT;
BEGIN
    IF length(v_digits10) < 10 OR length(trim(COALESCE(p_otp_code, ''))) < 4 THEN
        RAISE EXCEPTION 'Mobile number and 6-digit OTP are required' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_otp
    FROM public.patient_otps
    WHERE clinic_id = p_clinic_id
      AND right(regexp_replace(phone_number, '\D', '', 'g'), 10) = v_digits10
      AND purpose = v_purpose
      AND is_used = false
      AND is_deleted = false
    ORDER BY created_at DESC
    LIMIT 1
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'No active verification code found. Request a new OTP.' USING ERRCODE = 'P0002';
    END IF;

    IF v_otp.expires_at < now() THEN
        UPDATE public.patient_otps SET is_used = true, updated_at = now() WHERE id = v_otp.id;
        RAISE EXCEPTION 'Verification code has expired. Request a new OTP.' USING ERRCODE = '22023';
    END IF;

    IF v_otp.attempts >= 5 THEN
        UPDATE public.patient_otps SET is_used = true, updated_at = now() WHERE id = v_otp.id;
        RAISE EXCEPTION 'Too many failed OTP attempts. Request a new OTP.' USING ERRCODE = '42501';
    END IF;

    IF v_otp.otp_hash <> v_expected_hash THEN
        UPDATE public.patient_otps SET attempts = attempts + 1, updated_at = now() WHERE id = v_otp.id;
        RAISE EXCEPTION 'Incorrect OTP verification code' USING ERRCODE = '42501';
    END IF;

    UPDATE public.patient_otps
    SET is_used = true, verified_at = now(), updated_at = now()
    WHERE id = v_otp.id;

    SELECT * INTO v_patient
    FROM public.patients
    WHERE clinic_id = p_clinic_id
      AND right(regexp_replace(phone, '\D', '', 'g'), 10) = v_digits10
      AND is_deleted = false
    ORDER BY created_at ASC
    LIMIT 1;

    IF NOT FOUND AND NULLIF(trim(COALESCE(p_full_name, '')), '') IS NOT NULL THEN
        v_pat_no := public.next_clinic_code(p_clinic_id, 'PAT_' || v_year, 'PAT-' || v_year || '-', 4);
        v_first := split_part(trim(p_full_name), ' ', 1);
        v_last := NULLIF(trim(substr(trim(p_full_name), length(v_first) + 2)), '');
        INSERT INTO public.patients (
            clinic_id, patient_id, first_name, last_name, full_name, phone, email, gender, age, is_active
        )
        VALUES (
            p_clinic_id, v_pat_no, v_first, COALESCE(v_last, ''), trim(p_full_name),
            '+91' || v_digits10, NULLIF(trim(COALESCE(p_email, '')), ''), COALESCE(NULLIF(p_gender, ''), 'Other'),
            p_age, true
        )
        RETURNING * INTO v_patient;
    END IF;

    IF p_session_token_hash IS NOT NULL AND v_patient.id IS NOT NULL THEN
        INSERT INTO public.patient_portal_sessions (
            clinic_id, patient_id, phone_number, email, token_hash, verified_channel, expires_at
        )
        VALUES (
            p_clinic_id, v_patient.id, v_patient.phone, v_patient.email, p_session_token_hash,
            COALESCE(v_otp.delivery_channel, 'WHATSAPP'), now() + interval '24 hours'
        );
    END IF;

    RETURN jsonb_build_object(
        'verified', true,
        'patient_found', v_patient.id IS NOT NULL,
        'patient', CASE WHEN v_patient.id IS NOT NULL THEN jsonb_build_object(
            'id', v_patient.id,
            'patient_id', v_patient.patient_id,
            'full_name', v_patient.full_name,
            'phone', v_patient.phone,
            'email', v_patient.email
        ) ELSE NULL END
    );
END;
$$;

-- 4E. Atomic Public Appointment Booking (Duplicate Guard + Token + Reminders)
CREATE OR REPLACE FUNCTION public.book_public_appointment_atomic(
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
    v_phone TEXT := trim(COALESCE(p_payload->>'phone', ''));
    v_digits10 TEXT := right(regexp_replace(v_phone, '\D', '', 'g'), 10);
    v_full_name TEXT := trim(COALESCE(p_payload->>'full_name', ''));
    v_email TEXT := NULLIF(trim(COALESCE(p_payload->>'email', '')), '');
    v_gender TEXT := COALESCE(NULLIF(p_payload->>'gender', ''), 'Other');
    v_age INT := NULLIF(regexp_replace(COALESCE(p_payload->>'age', ''), '\D', '', 'g'), '')::INT;
    v_reason TEXT := COALESCE(NULLIF(trim(COALESCE(p_payload->>'reason', '')), ''), 'Online clinic appointment');
    v_booking_token TEXT := COALESCE(NULLIF(p_payload->>'booking_token', ''), encode(gen_random_bytes(18), 'hex'));
    v_year TEXT := to_char(CURRENT_DATE, 'YYYY');
    v_pat_no TEXT;
    v_appt_no TEXT;
    v_patient RECORD;
    v_appt RECORD;
    v_doc RECORD;
    v_first TEXT;
    v_last TEXT;
BEGIN
    IF length(v_digits10) < 10 THEN
        RAISE EXCEPTION 'Valid 10-digit patient mobile number is required' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_doc
    FROM public.doctors
    WHERE id = v_doctor_id AND clinic_id = p_clinic_id AND is_deleted = false AND is_active = true;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Selected doctor is not active at this clinic' USING ERRCODE = 'P0002';
    END IF;

    -- Duplicate prevention 1: doctor slot conflict
    IF EXISTS (
        SELECT 1 FROM public.appointments
        WHERE clinic_id = p_clinic_id
          AND doctor_id = v_doctor_id
          AND appointment_date = v_date
          AND is_deleted = false
          AND upper(COALESCE(status, 'BOOKED')) NOT IN ('CANCELLED', 'NO_SHOW')
          AND start_time IS NOT NULL
          AND start_time < v_end
          AND COALESCE(end_time, start_time + make_interval(mins => COALESCE(duration_minutes, 15))) > v_start
    ) THEN
        RAISE EXCEPTION 'Selected slot was just booked by another patient. Please pick a new slot.' USING ERRCODE = '23P01';
    END IF;

    -- Duplicate prevention 2: prevent same patient double-booking same day at clinic
    IF EXISTS (
        SELECT 1 FROM public.appointments a
        JOIN public.patients p ON p.id = a.patient_id
        WHERE a.clinic_id = p_clinic_id
          AND a.appointment_date = v_date
          AND a.is_deleted = false
          AND upper(COALESCE(a.status, 'BOOKED')) NOT IN ('CANCELLED', 'NO_SHOW')
          AND right(regexp_replace(p.phone, '\D', '', 'g'), 10) = v_digits10
    ) THEN
        RAISE EXCEPTION 'An active appointment already exists for your mobile number on %. Use Manage Booking to reschedule.', v_date USING ERRCODE = '23P01';
    END IF;

    SELECT * INTO v_patient
    FROM public.patients
    WHERE clinic_id = p_clinic_id
      AND right(regexp_replace(phone, '\D', '', 'g'), 10) = v_digits10
      AND is_deleted = false
    ORDER BY created_at ASC
    LIMIT 1;

    IF NOT FOUND THEN
        IF v_full_name = '' THEN
            RAISE EXCEPTION 'Patient full name is required for first-time registration' USING ERRCODE = '22023';
        END IF;
        v_pat_no := public.next_clinic_code(p_clinic_id, 'PAT_' || v_year, 'PAT-' || v_year || '-', 4);
        v_first := split_part(v_full_name, ' ', 1);
        v_last := NULLIF(trim(substr(v_full_name, length(v_first) + 2)), '');
        INSERT INTO public.patients (
            clinic_id, patient_id, first_name, last_name, full_name, phone, email, gender, age, is_active
        )
        VALUES (
            p_clinic_id, v_pat_no, v_first, COALESCE(v_last, ''), v_full_name,
            '+91' || v_digits10, v_email, v_gender, v_age, true
        )
        RETURNING * INTO v_patient;

        INSERT INTO public.patient_communication_consents (
            clinic_id, patient_id, whatsapp_opt_in, sms_opt_in, email_opt_in, promotional_opt_in,
            dpdp_data_consent, consent_source, opt_in_timestamp
        )
        VALUES (
            p_clinic_id, v_patient.id,
            COALESCE((p_payload->>'whatsapp_opt_in')::BOOLEAN, true),
            false,
            COALESCE((p_payload->>'email_opt_in')::BOOLEAN, true),
            false,
            COALESCE((p_payload->>'dpdp_data_consent')::BOOLEAN, true),
            'PUBLIC_BOOKING',
            (now() AT TIME ZONE 'UTC')
        )
        ON CONFLICT DO NOTHING;
    END IF;

    v_appt_no := public.next_clinic_code(p_clinic_id, 'APT_' || v_year, 'APT-' || v_year || '-', 4);

    INSERT INTO public.appointments (
        clinic_id, patient_id, doctor_id, appointment_number, appointment_date,
        start_time, end_time, duration_minutes, appointment_type, status,
        reason, source, public_booking_token, public_booking_token_expires_at
    )
    VALUES (
        p_clinic_id, v_patient.id, v_doctor_id, v_appt_no, v_date,
        v_start, v_end, v_dur, 'CONSULTATION', 'CONFIRMED',
        v_reason, 'ONLINE_PORTAL', v_booking_token, (v_date + interval '7 days')
    )
    RETURNING * INTO v_appt;

    INSERT INTO public.audit_logs (clinic_id, action, entity_type, entity_id, details)
    VALUES (
        p_clinic_id, 'PUBLIC_BOOKING', 'Appointment', v_appt.id::TEXT,
        format('Online booking %s for %s on %s at %s', v_appt_no, v_patient.full_name, v_date, v_start)
    );

    RETURN jsonb_build_object(
        'appointment_id', v_appt.id,
        'appointment_number', v_appt.appointment_number,
        'appointment_date', v_appt.appointment_date,
        'start_time', to_char(v_appt.start_time, 'HH24:MI'),
        'status', v_appt.status,
        'doctor_name', v_doc.full_name,
        'patient_id', v_patient.id,
        'patient_code', v_patient.patient_id,
        'patient_name', v_patient.full_name,
        'booking_token', v_booking_token
    );
END;
$$;

-- 4F. Public Booking Self-Service View / Reschedule / Cancel
CREATE OR REPLACE FUNCTION public.manage_public_booking_atomic(
    p_token TEXT,
    p_action TEXT,
    p_payload JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_appt RECORD;
    v_doc_name TEXT;
    v_clinic_name TEXT;
    v_new_date DATE;
    v_new_start TIME;
    v_new_end TIME;
    v_action TEXT := UPPER(COALESCE(p_action, 'VIEW'));
BEGIN
    SELECT a.*, d.full_name AS doc_name, c.name AS clinic_name
    INTO v_appt
    FROM public.appointments a
    JOIN public.doctors d ON d.id = a.doctor_id
    JOIN public.clinics c ON c.id = a.clinic_id
    WHERE a.public_booking_token = trim(COALESCE(p_token, ''))
      AND a.is_deleted = false
    LIMIT 1
    FOR UPDATE OF a;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('valid', false, 'error', 'Booking link not found or expired.');
    END IF;

    IF v_action = 'VIEW' THEN
        RETURN jsonb_build_object(
            'valid', true,
            'appointment_id', v_appt.id,
            'clinic_id', v_appt.clinic_id,
            'doctor_id', v_appt.doctor_id,
            'appointment_number', v_appt.appointment_number,
            'appointment_date', v_appt.appointment_date,
            'start_time', to_char(v_appt.start_time, 'HH24:MI'),
            'status', v_appt.status,
            'reason', v_appt.reason,
            'doctor_name', v_appt.doc_name,
            'clinic_name', v_appt.clinic_name,
            'booking_token', v_appt.public_booking_token
        );
    END IF;

    IF upper(COALESCE(v_appt.status, '')) IN ('COMPLETED', 'CANCELLED') THEN
        RAISE EXCEPTION 'Cannot modify a % appointment.', v_appt.status USING ERRCODE = '22023';
    END IF;

    IF v_action = 'CANCEL' THEN
        UPDATE public.appointments
        SET status = 'CANCELLED',
            updated_at = now()
        WHERE id = v_appt.id;

        INSERT INTO public.audit_logs (clinic_id, action, entity_type, entity_id, details)
        VALUES (
            v_appt.clinic_id, 'PUBLIC_CANCEL', 'Appointment', v_appt.id::TEXT,
            format('Patient cancelled %s via self-service link', v_appt.appointment_number)
        );

        RETURN jsonb_build_object('valid', true, 'status', 'CANCELLED', 'appointment_number', v_appt.appointment_number);
    END IF;

    IF v_action = 'RESCHEDULE' THEN
        v_new_date := (p_payload->>'appointment_date')::DATE;
        v_new_start := (p_payload->>'start_time')::TIME;
        v_new_end := v_new_start + make_interval(mins => GREATEST(COALESCE(v_appt.duration_minutes, 15), 10));

        IF EXISTS (
            SELECT 1 FROM public.appointments
            WHERE clinic_id = v_appt.clinic_id
              AND doctor_id = v_appt.doctor_id
              AND appointment_date = v_new_date
              AND id <> v_appt.id
              AND is_deleted = false
              AND upper(COALESCE(status, 'BOOKED')) NOT IN ('CANCELLED', 'NO_SHOW')
              AND start_time IS NOT NULL
              AND start_time < v_new_end
              AND COALESCE(end_time, start_time + make_interval(mins => COALESCE(duration_minutes, 15))) > v_new_start
        ) THEN
            RAISE EXCEPTION 'Requested new slot is already occupied.' USING ERRCODE = '23P01';
        END IF;

        UPDATE public.appointments
        SET appointment_date = v_new_date,
            start_time = v_new_start,
            end_time = v_new_end,
            status = 'CONFIRMED',
            updated_at = now()
        WHERE id = v_appt.id;

        INSERT INTO public.audit_logs (clinic_id, action, entity_type, entity_id, details)
        VALUES (
            v_appt.clinic_id, 'PUBLIC_RESCHEDULE', 'Appointment', v_appt.id::TEXT,
            format('Patient rescheduled %s to %s at %s', v_appt.appointment_number, v_new_date, v_new_start)
        );

        RETURN jsonb_build_object(
            'valid', true,
            'status', 'CONFIRMED',
            'appointment_number', v_appt.appointment_number,
            'appointment_date', v_new_date,
            'start_time', to_char(v_new_start, 'HH24:MI')
        );
    END IF;

    RAISE EXCEPTION 'Invalid booking management action' USING ERRCODE = '22023';
END;
$$;

-- 4G. Authenticated Patient Portal Workspace Fetch (Strictly Own Records)
CREATE OR REPLACE FUNCTION public.get_patient_portal_workspace_service(p_session_token_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_sess RECORD;
    v_patient RECORD;
    v_clinic RECORD;
    v_med_hist JSONB;
    v_allergies JSONB;
    v_appointments JSONB;
    v_prescriptions JSONB;
    v_invoices JSONB;
    v_labs JSONB;
    v_documents JSONB;
    v_consents JSONB;
    v_doctors JSONB;
BEGIN
    SELECT * INTO v_sess
    FROM public.patient_portal_sessions
    WHERE token_hash = trim(COALESCE(p_session_token_hash, ''))
      AND revoked_at IS NULL
      AND expires_at > now()
      AND is_deleted = false
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('valid', false, 'error', 'Session expired or invalid. Please sign in again.');
    END IF;

    UPDATE public.patient_portal_sessions SET last_active_at = now() WHERE id = v_sess.id;

    SELECT * INTO v_patient FROM public.patients WHERE id = v_sess.patient_id AND clinic_id = v_sess.clinic_id;
    SELECT id, name, code, phone, email, address, city, state, tax_id INTO v_clinic
    FROM public.clinics WHERE id = v_sess.clinic_id;

    SELECT row_to_json(m)::JSONB INTO v_med_hist
    FROM public.patient_medical_histories m
    WHERE m.clinic_id = v_sess.clinic_id AND m.patient_id = v_sess.patient_id AND m.is_deleted = false
    LIMIT 1;

    SELECT COALESCE(jsonb_agg(row_to_json(a_sub)), '[]'::JSONB) INTO v_allergies
    FROM (
        SELECT id, allergen, category, severity, reaction, is_nkda, is_active
        FROM public.patient_allergies
        WHERE clinic_id = v_sess.clinic_id AND patient_id = v_sess.patient_id AND is_deleted = false AND is_active = true
        ORDER BY created_at DESC
    ) a_sub;

    SELECT COALESCE(jsonb_agg(row_to_json(apt_sub)), '[]'::JSONB) INTO v_appointments
    FROM (
        SELECT a.id, a.appointment_number, a.appointment_date, to_char(a.start_time, 'HH24:MI') AS start_time,
               a.appointment_type, a.status, a.reason, a.public_booking_token, d.full_name AS doctor_name, d.id AS doctor_id
        FROM public.appointments a
        LEFT JOIN public.doctors d ON d.id = a.doctor_id
        WHERE a.clinic_id = v_sess.clinic_id AND a.patient_id = v_sess.patient_id AND a.is_deleted = false
        ORDER BY a.appointment_date DESC, a.start_time DESC NULLS LAST
        LIMIT 50
    ) apt_sub;

    SELECT COALESCE(jsonb_agg(row_to_json(rx_sub)), '[]'::JSONB) INTO v_prescriptions
    FROM (
        SELECT p.id, p.prescription_number, p.prescription_date, p.diagnosis_summary,
               p.general_advice, p.follow_up_days, p.language, p.paper_format,
               d.full_name AS doctor_name, d.qualification AS doctor_qualification,
               d.registration_number AS doctor_registration,
               COALESCE((SELECT jsonb_agg(row_to_json(pi)) FROM public.prescription_items pi WHERE pi.prescription_id = p.id AND pi.is_deleted = false), '[]'::JSONB) AS items
        FROM public.prescriptions p
        LEFT JOIN public.doctors d ON d.id = p.doctor_id
        WHERE p.clinic_id = v_sess.clinic_id AND p.patient_id = v_sess.patient_id AND p.is_deleted = false
        ORDER BY p.prescription_date DESC, p.created_at DESC
        LIMIT 30
    ) rx_sub;

    SELECT COALESCE(jsonb_agg(row_to_json(inv_sub)), '[]'::JSONB) INTO v_invoices
    FROM (
        SELECT i.id, i.invoice_number, i.invoice_date, i.subtotal, i.discount_amount,
               i.tax_rate, i.tax_amount, i.cgst_amount, i.sgst_amount, i.igst_amount,
               i.total_amount, i.amount_paid, i.balance_amount, i.status, i.supply_type,
               COALESCE((SELECT jsonb_agg(row_to_json(ii)) FROM public.invoice_items ii WHERE ii.invoice_id = i.id AND ii.is_deleted = false), '[]'::JSONB) AS items
        FROM public.invoices i
        WHERE i.clinic_id = v_sess.clinic_id AND i.patient_id = v_sess.patient_id AND i.is_deleted = false
        ORDER BY i.invoice_date DESC, i.created_at DESC
        LIMIT 40
    ) inv_sub;

    SELECT COALESCE(jsonb_agg(row_to_json(lab_sub)), '[]'::JSONB) INTO v_labs
    FROM (
        SELECT lo.id, lo.order_number, lo.order_date, lo.priority, lo.status, lo.clinical_notes, lo.reviewed_at, lo.review_notes,
               d.full_name AS doctor_name,
               COALESCE((SELECT jsonb_agg(row_to_json(lr)) FROM public.lab_results lr WHERE lr.lab_order_id = lo.id AND lr.is_deleted = false), '[]'::JSONB) AS results
        FROM public.lab_orders lo
        LEFT JOIN public.doctors d ON d.id = lo.doctor_id
        WHERE lo.clinic_id = v_sess.clinic_id AND lo.patient_id = v_sess.patient_id AND lo.is_deleted = false
        ORDER BY lo.order_date DESC, lo.created_at DESC
        LIMIT 30
    ) lab_sub;

    SELECT COALESCE(jsonb_agg(row_to_json(doc_sub)), '[]'::JSONB) INTO v_documents
    FROM (
        SELECT id, file_name, category, mime_type, file_size_bytes, notes, is_consent_signed, created_at
        FROM public.patient_attachments
        WHERE clinic_id = v_sess.clinic_id AND patient_id = v_sess.patient_id AND is_deleted = false
        ORDER BY created_at DESC
        LIMIT 50
    ) doc_sub;

    SELECT row_to_json(c_sub)::JSONB INTO v_consents
    FROM (
        SELECT whatsapp_opt_in, email_opt_in, promotional_opt_in, telemedicine_consent, dpdp_data_consent, opt_in_timestamp, updated_via_portal_at
        FROM public.patient_communication_consents
        WHERE clinic_id = v_sess.clinic_id AND patient_id = v_sess.patient_id AND is_deleted = false
        LIMIT 1
    ) c_sub;

    SELECT COALESCE(jsonb_agg(row_to_json(doc_list)), '[]'::JSONB) INTO v_doctors
    FROM (
        SELECT id, full_name, specialization, consultation_fee, appointment_duration
        FROM public.doctors
        WHERE clinic_id = v_sess.clinic_id AND is_deleted = false AND is_active = true
        ORDER BY full_name ASC
    ) doc_list;

    RETURN jsonb_build_object(
        'valid', true,
        'clinic', to_jsonb(v_clinic),
        'patient', jsonb_build_object(
            'id', v_patient.id,
            'patient_id', v_patient.patient_id,
            'full_name', v_patient.full_name,
            'phone', v_patient.phone,
            'email', v_patient.email,
            'gender', v_patient.gender,
            'age', v_patient.age,
            'address', v_patient.address,
            'city', v_patient.city,
            'emergency_contact_name', v_patient.emergency_contact_name,
            'emergency_contact_phone', v_patient.emergency_contact_phone
        ),
        'medical_history', COALESCE(v_med_hist, '{}'::JSONB),
        'allergies', v_allergies,
        'appointments', v_appointments,
        'prescriptions', v_prescriptions,
        'invoices', v_invoices,
        'lab_orders', v_labs,
        'documents', v_documents,
        'consents', COALESCE(v_consents, jsonb_build_object(
            'whatsapp_opt_in', true, 'email_opt_in', true, 'promotional_opt_in', false,
            'telemedicine_consent', false, 'dpdp_data_consent', true
        )),
        'doctors', v_doctors
    );
END;
$$;

-- 4H. Patient Self-Service Profile & Consent Update
CREATE OR REPLACE FUNCTION public.update_patient_portal_profile_and_consent_service(
    p_session_token_hash TEXT,
    p_payload JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_sess RECORD;
BEGIN
    SELECT * INTO v_sess
    FROM public.patient_portal_sessions
    WHERE token_hash = trim(COALESCE(p_session_token_hash, ''))
      AND revoked_at IS NULL AND expires_at > now() AND is_deleted = false
    LIMIT 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Unauthorized patient session' USING ERRCODE = '42501';
    END IF;

    UPDATE public.patients
    SET email = COALESCE(NULLIF(trim(p_payload->>'email'), ''), email),
        address = COALESCE(NULLIF(trim(p_payload->>'address'), ''), address),
        city = COALESCE(NULLIF(trim(p_payload->>'city'), ''), city),
        emergency_contact_name = COALESCE(NULLIF(trim(p_payload->>'emergency_contact_name'), ''), emergency_contact_name),
        emergency_contact_phone = COALESCE(NULLIF(trim(p_payload->>'emergency_contact_phone'), ''), emergency_contact_phone),
        updated_at = now()
    WHERE id = v_sess.patient_id AND clinic_id = v_sess.clinic_id;

    IF (p_payload ? 'consents') THEN
        INSERT INTO public.patient_communication_consents (
            clinic_id, patient_id, whatsapp_opt_in, sms_opt_in, email_opt_in,
            promotional_opt_in, telemedicine_consent, dpdp_data_consent,
            consent_source, opt_in_timestamp, updated_via_portal_at
        )
        VALUES (
            v_sess.clinic_id, v_sess.patient_id,
            COALESCE((p_payload->'consents'->>'whatsapp_opt_in')::BOOLEAN, true),
            false,
            COALESCE((p_payload->'consents'->>'email_opt_in')::BOOLEAN, true),
            COALESCE((p_payload->'consents'->>'promotional_opt_in')::BOOLEAN, false),
            COALESCE((p_payload->'consents'->>'telemedicine_consent')::BOOLEAN, false),
            COALESCE((p_payload->'consents'->>'dpdp_data_consent')::BOOLEAN, true),
            'PATIENT_PORTAL',
            (now() AT TIME ZONE 'UTC'),
            now()
        )
        ON CONFLICT (clinic_id, patient_id) WHERE is_deleted = false DO UPDATE
        SET whatsapp_opt_in = COALESCE((p_payload->'consents'->>'whatsapp_opt_in')::BOOLEAN, public.patient_communication_consents.whatsapp_opt_in),
            email_opt_in = COALESCE((p_payload->'consents'->>'email_opt_in')::BOOLEAN, public.patient_communication_consents.email_opt_in),
            promotional_opt_in = COALESCE((p_payload->'consents'->>'promotional_opt_in')::BOOLEAN, public.patient_communication_consents.promotional_opt_in),
            telemedicine_consent = COALESCE((p_payload->'consents'->>'telemedicine_consent')::BOOLEAN, public.patient_communication_consents.telemedicine_consent),
            dpdp_data_consent = COALESCE((p_payload->'consents'->>'dpdp_data_consent')::BOOLEAN, public.patient_communication_consents.dpdp_data_consent),
            consent_source = 'PATIENT_PORTAL',
            updated_via_portal_at = now(),
            updated_at = now();
    END IF;

    INSERT INTO public.audit_logs (clinic_id, action, entity_type, entity_id, details)
    VALUES (
        v_sess.clinic_id, 'PATIENT_PORTAL_UPDATE', 'Patient', v_sess.patient_id::TEXT,
        'Patient updated profile/consents via Patient Portal'
    );

    RETURN jsonb_build_object('success', true);
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Strict Service-Role Only Execution Grants
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.get_public_booking_clinic_context(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_booking_clinic_context(TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.get_public_doctor_available_slots(UUID, UUID, DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_public_doctor_available_slots(UUID, UUID, DATE) TO service_role;

REVOKE ALL ON FUNCTION public.create_patient_otp_challenge_service(UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_patient_otp_challenge_service(UUID, TEXT, TEXT, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.verify_patient_otp_service(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_patient_otp_service(UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, INT) TO service_role;

REVOKE ALL ON FUNCTION public.book_public_appointment_atomic(UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.book_public_appointment_atomic(UUID, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.manage_public_booking_atomic(TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manage_public_booking_atomic(TEXT, TEXT, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.get_patient_portal_workspace_service(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_patient_portal_workspace_service(TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.update_patient_portal_profile_and_consent_service(TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_patient_portal_profile_and_consent_service(TEXT, JSONB) TO service_role;

UPDATE public.saas_clinic_registry
SET database_schema_version = '0025'
WHERE clinic_slug = 'cliniq-pilot';
