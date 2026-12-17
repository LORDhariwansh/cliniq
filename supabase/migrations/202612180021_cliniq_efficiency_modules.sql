-- ============================================================================
-- CLINIQ Migration 0021: Phase 1 & Phase 2 Clinic Efficiency Automations
-- Covers:
--   1. Storage RLS support for Payment Receipts & Daily Owner Report PDFs
--   2. Smart Waiting Queue (SKIPPED, timestamps, dynamic estimated wait time)
--   3. Digital Patient Check-In Tokens (single-patient scoped, zero duplicate check-in)
--   4. Automatic Post-Visit Patient Feedback (private ratings, complaint escalation)
--   5. Inventory Transactions, Expired-Batch Dispensing Block & Purchase Orders
--   6. Daily Owner Summary Reports & Overdue Payment Alert Auto-Cancellation
--   7. Scheduled Automation Sweeps (Reminders, Follow-Ups, Stock, Overdue, Reports)
-- ============================================================================

-- 1. Storage policy upgrade: allow Billing Receipts (`receipts`) & Clinic Owner Reports (`clinic/reports/<clinic_uuid>/...`)
CREATE OR REPLACE FUNCTION public.can_access_cliniq_storage_object(p_object_name TEXT, p_write BOOLEAN)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_parts TEXT[];
    v_patient_id UUID;
    v_target_clinic_id UUID;
    v_category TEXT;
    v_clinic_id UUID;
BEGIN
    v_clinic_id := public.get_my_clinic_id();
    IF v_clinic_id IS NULL THEN
        RETURN false;
    END IF;

    v_parts := string_to_array(p_object_name, '/');

    -- Clinic-level owner report PDFs: clinic/reports/<clinic_uuid>/<filename>
    IF array_length(v_parts, 1) >= 4 AND v_parts[1] = 'clinic' AND v_parts[2] = 'reports' THEN
        BEGIN
            v_target_clinic_id := v_parts[3]::UUID;
        EXCEPTION WHEN OTHERS THEN
            RETURN false;
        END;
        IF v_target_clinic_id <> v_clinic_id THEN
            RETURN false;
        END IF;
        RETURN CASE
            WHEN p_write THEN (public.has_role('ADMIN') OR public.has_any_permission(ARRAY['reports:read', 'billing:write', 'settings:write']))
            ELSE (public.has_role('ADMIN') OR public.has_any_permission(ARRAY['reports:read', 'billing:read']))
        END;
    END IF;

    -- Expect: clinic/patients/<patient_uuid>/<category>/<filename>
    IF array_length(v_parts, 1) < 5 OR v_parts[1] <> 'clinic' OR v_parts[2] <> 'patients' THEN
        RETURN false;
    END IF;

    BEGIN
        v_patient_id := v_parts[3]::UUID;
    EXCEPTION WHEN OTHERS THEN
        RETURN false;
    END;

    v_category := v_parts[4];

    IF NOT EXISTS (
        SELECT 1 FROM public.patients pt
        WHERE pt.id = v_patient_id AND pt.clinic_id = v_clinic_id AND pt.is_deleted = false
    ) THEN
        RETURN false;
    END IF;

    IF v_category = 'images' THEN
        RETURN CASE
            WHEN p_write THEN public.has_permission('emr:write')
            ELSE public.has_permission('emr:read')
        END;
    ELSIF v_category = 'prescriptions' THEN
        RETURN CASE
            WHEN p_write THEN public.has_permission('prescriptions:write')
            ELSE public.has_any_permission(ARRAY['prescriptions:read', 'appointments:read', 'billing:read'])
        END;
    ELSIF v_category IN ('receipts', 'invoices') THEN
        RETURN CASE
            WHEN p_write THEN public.has_any_permission(ARRAY['billing:write', 'admin:all'])
            ELSE public.has_any_permission(ARRAY['billing:read', 'reports:read', 'patients:read'])
        END;
    ELSIF v_category IN ('documents', 'reports') THEN
        RETURN CASE
            WHEN p_write THEN public.has_any_permission(ARRAY['patients:write', 'emr:write', 'billing:write'])
            ELSE public.has_any_permission(ARRAY['patients:read', 'emr:read', 'billing:read'])
        END;
    END IF;

    RETURN false;
END;
$$;

-- 2. Smart Waiting Queue Timestamps & Transitions
ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS checked_in_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS consultation_started_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS checkin_method VARCHAR(30);

CREATE OR REPLACE FUNCTION public.transition_appointment_status(
    p_appointment_id UUID,
    p_status TEXT,
    p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_norm_status TEXT := UPPER(trim(COALESCE(p_status, '')));
    v_appt RECORD;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['appointments:write', 'emr:write']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    IF v_norm_status NOT IN (
        'BOOKED', 'SCHEDULED', 'CONFIRMED', 'RESCHEDULED',
        'CHECKED_IN', 'ARRIVED', 'WAITING',
        'IN_CONSULTATION', 'WITH_DOCTOR',
        'COMPLETED', 'DONE', 'SKIPPED', 'CANCELLED', 'NO_SHOW'
    ) THEN
        RAISE EXCEPTION 'Unsupported appointment status transition: %', p_status USING ERRCODE = '22023';
    END IF;

    -- Canonicalize aliases cleanly
    IF v_norm_status = 'ARRIVED' THEN v_norm_status := 'WAITING'; END IF;
    IF v_norm_status = 'WITH_DOCTOR' THEN v_norm_status := 'IN_CONSULTATION'; END IF;
    IF v_norm_status = 'DONE' THEN v_norm_status := 'COMPLETED'; END IF;

    UPDATE public.appointments
    SET status = v_norm_status,
        cancellation_reason = COALESCE(NULLIF(p_reason, ''), cancellation_reason),
        checked_in_at = CASE
            WHEN v_norm_status IN ('CHECKED_IN', 'WAITING') AND checked_in_at IS NULL THEN now()
            ELSE checked_in_at
        END,
        checkin_method = CASE
            WHEN v_norm_status IN ('CHECKED_IN', 'WAITING') AND checkin_method IS NULL THEN 'DESK'
            ELSE checkin_method
        END,
        consultation_started_at = CASE
            WHEN v_norm_status = 'IN_CONSULTATION' THEN COALESCE(consultation_started_at, now())
            ELSE consultation_started_at
        END,
        completed_at = CASE
            WHEN v_norm_status = 'COMPLETED' THEN COALESCE(completed_at, now())
            ELSE completed_at
        END,
        updated_at = now()
    WHERE id = p_appointment_id
      AND clinic_id = v_clinic_id
      AND is_deleted = false
    RETURNING * INTO v_appt;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Appointment not found' USING ERRCODE = 'P0002';
    END IF;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        v_clinic_id, v_user_id, 'STATUS_CHANGE', 'Appointment', v_appt.id::TEXT,
        format('Appointment %s transitioned to %s', v_appt.appointment_number, v_norm_status)
    );

    RETURN to_jsonb(v_appt);
END;
$$;

-- Smart Queue View/RPC with Dynamic Estimated Waiting Times
CREATE OR REPLACE FUNCTION public.get_smart_waiting_queue(p_date DATE DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_tz TEXT := 'Asia/Kolkata';
    v_today DATE;
    v_rows JSONB;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['appointments:read', 'emr:read']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(NULLIF(timezone, ''), 'Asia/Kolkata') INTO v_tz
    FROM public.clinic_settings WHERE clinic_id = v_clinic_id AND is_deleted = false LIMIT 1;
    v_today := COALESCE(p_date, (now() AT TIME ZONE COALESCE(v_tz, 'Asia/Kolkata'))::DATE);

    WITH doc_avg AS (
        SELECT
            d.id AS doctor_id,
            GREATEST(
                10,
                LEAST(
                    45,
                    COALESCE(
                        ROUND(AVG(EXTRACT(EPOCH FROM (a.completed_at - a.consultation_started_at)) / 60.0))::INT,
                        d.appointment_duration,
                        15
                    )
                )
            ) AS avg_consult_mins,
            EXISTS (
                SELECT 1 FROM public.appointments ac
                WHERE ac.clinic_id = v_clinic_id
                  AND ac.doctor_id = d.id
                  AND ac.appointment_date = v_today
                  AND ac.status = 'IN_CONSULTATION'
                  AND ac.is_deleted = false
            ) AS doctor_busy
        FROM public.doctors d
        LEFT JOIN public.appointments a
          ON a.doctor_id = d.id
         AND a.clinic_id = v_clinic_id
         AND a.consultation_started_at IS NOT NULL
         AND a.completed_at IS NOT NULL
         AND a.completed_at > a.consultation_started_at
         AND a.appointment_date >= v_today - 30
        WHERE d.clinic_id = v_clinic_id AND d.is_deleted = false
        GROUP BY d.id, d.appointment_duration
    ),
    base AS (
        SELECT
            a.*,
            pt.patient_id AS patient_code,
            pt.full_name AS patient_name,
            pt.phone AS patient_phone,
            pt.age AS patient_age,
            pt.gender AS patient_gender,
            d.full_name AS doctor_name,
            r.name AS room_name,
            COALESCE(da.avg_consult_mins, 15) AS avg_consult_mins,
            COALESCE(da.doctor_busy, false) AS doctor_busy,
            CASE
                WHEN UPPER(a.status) IN ('WAITING', 'CHECKED_IN', 'ARRIVED') THEN
                    ROW_NUMBER() OVER (
                        PARTITION BY a.doctor_id, (UPPER(a.status) IN ('WAITING', 'CHECKED_IN', 'ARRIVED'))
                        ORDER BY COALESCE(a.checked_in_at, a.created_at) ASC, a.token_number ASC
                    )
                ELSE NULL
            END AS wait_pos
        FROM public.appointments a
        JOIN public.patients pt ON pt.id = a.patient_id AND pt.is_deleted = false
        LEFT JOIN public.doctors d ON d.id = a.doctor_id
        LEFT JOIN public.rooms r ON r.id = a.room_id
        LEFT JOIN doc_avg da ON da.doctor_id = a.doctor_id
        WHERE a.clinic_id = v_clinic_id
          AND a.appointment_date = v_today
          AND a.is_deleted = false
    )
    SELECT COALESCE(
        jsonb_agg(
            to_jsonb(base.*) || jsonb_build_object(
                'queue_position', base.wait_pos,
                'estimated_wait_minutes', CASE
                    WHEN UPPER(base.status) IN ('WAITING', 'CHECKED_IN', 'ARRIVED') THEN
                        GREATEST(
                            0,
                            ((COALESCE(base.wait_pos, 1) - 1) * base.avg_consult_mins)
                            + CASE WHEN base.doctor_busy THEN CEIL(base.avg_consult_mins * 0.5)::INT ELSE 0 END
                        )
                    ELSE 0
                END
            )
            ORDER BY base.token_number ASC, base.start_time ASC
        ),
        '[]'::jsonb
    )
    INTO v_rows
    FROM base;

    RETURN v_rows;
END;
$$;

-- Also update finish_consultation_atomic so completed_at & followup_days = 0 ("No follow-up") work cleanly
CREATE OR REPLACE FUNCTION public.finish_consultation_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_patient_id UUID := (p_payload->>'patient_id')::UUID;
    v_doctor_id UUID := NULLIF(p_payload->>'doctor_id', '')::UUID;
    v_appt_id UUID := NULLIF(p_payload->>'appointment_id', '')::UUID;
    v_enc_id UUID;
    v_rx_id UUID := NULL;
    v_rx_no TEXT := NULL;
    v_followup_id UUID := NULL;
    v_year TEXT := to_char(CURRENT_DATE, 'YYYY');
    v_rx_prefix TEXT;
    v_rx_items JSONB := COALESCE(p_payload->'prescription_items', '[]'::JSONB);
    v_findings JSONB := p_payload->'examination_findings';
    v_diagnoses JSONB := COALESCE(p_payload->'diagnoses', '[]'::JSONB);
    v_pins JSONB := COALESCE(p_payload->'body_map_annotations', '[]'::JSONB);
    v_item JSONB;
    v_follow_days INT := GREATEST(COALESCE(NULLIF(p_payload->>'follow_up_days', '')::INT, 0), 0);
    v_follow_date DATE := NULLIF(p_payload->>'follow_up_date', '')::DATE;
    v_next_appt JSONB;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_permission('emr:write') THEN
        RAISE EXCEPTION 'Unauthorized: Only doctors/admins may sign consultations' USING ERRCODE = '42501';
    END IF;

    IF v_doctor_id IS NULL THEN
        SELECT id INTO v_doctor_id
        FROM public.doctors
        WHERE clinic_id = v_clinic_id AND (user_id = v_user_id OR is_active = true) AND is_deleted = false
        ORDER BY (user_id = v_user_id) DESC
        LIMIT 1;
    END IF;

    IF v_follow_date IS NULL AND v_follow_days > 0 THEN
        v_follow_date := CURRENT_DATE + v_follow_days;
    ELSIF v_follow_date IS NOT NULL AND v_follow_days = 0 THEN
        v_follow_days := GREATEST(0, (v_follow_date - CURRENT_DATE));
    END IF;

    INSERT INTO public.encounters (
        clinic_id, patient_id, doctor_id, appointment_id, encounter_date, encounter_type,
        chief_complaint, hpi, duration, symptoms, past_treatments, current_medications,
        relevant_medical_history, allergies, assessment, treatment_plan,
        follow_up_instructions, follow_up_date, doctor_notes
    )
    VALUES (
        v_clinic_id, v_patient_id, v_doctor_id, v_appt_id,
        COALESCE(NULLIF(p_payload->>'encounter_date', '')::DATE, CURRENT_DATE),
        COALESCE(NULLIF(p_payload->>'encounter_type', ''), 'OUTPATIENT'),
        NULLIF(p_payload->>'chief_complaint', ''),
        NULLIF(p_payload->>'hpi', ''),
        NULLIF(p_payload->>'duration', ''),
        COALESCE(p_payload->'symptoms', '[]'::JSONB),
        NULLIF(p_payload->>'past_treatments', ''),
        NULLIF(p_payload->>'current_medications', ''),
        NULLIF(p_payload->>'relevant_medical_history', ''),
        NULLIF(p_payload->>'allergies', ''),
        NULLIF(p_payload->>'assessment', ''),
        NULLIF(p_payload->>'treatment_plan', ''),
        NULLIF(p_payload->>'follow_up_instructions', ''),
        v_follow_date,
        NULLIF(p_payload->>'doctor_notes', '')
    )
    RETURNING id INTO v_enc_id;

    IF v_findings IS NOT NULL AND v_findings <> 'null'::JSONB THEN
        INSERT INTO public.examination_findings (
            clinic_id, encounter_id, primary_lesion_morphology, secondary_lesion_morphology,
            distribution, body_location, laterality, lesion_size, color,
            border_characteristics, surface_appearance, scaling, erythema,
            dermoscopy_findings, clinician_observations
        )
        VALUES (
            v_clinic_id, v_enc_id,
            v_findings->>'primary_lesion_morphology', v_findings->>'secondary_lesion_morphology',
            v_findings->>'distribution', v_findings->>'body_location',
            v_findings->>'laterality', v_findings->>'lesion_size', v_findings->>'color',
            v_findings->>'border_characteristics', v_findings->>'surface_appearance',
            v_findings->>'scaling', v_findings->>'erythema',
            v_findings->>'dermoscopy_findings', v_findings->>'clinician_observations'
        );
    END IF;

    FOR v_item IN SELECT * FROM jsonb_array_elements(v_diagnoses) LOOP
        INSERT INTO public.diagnoses (clinic_id, encounter_id, diagnosis_name, category, is_primary, notes)
        VALUES (
            v_clinic_id, v_enc_id,
            COALESCE(v_item->>'diagnosis_name', 'Dermatology Condition'),
            COALESCE(v_item->>'category', 'General Dermatology'),
            COALESCE((v_item->>'is_primary')::BOOLEAN, true),
            v_item->>'notes'
        );
    END LOOP;

    FOR v_item IN SELECT * FROM jsonb_array_elements(v_pins) LOOP
        INSERT INTO public.body_map_annotations (clinic_id, encounter_id, body_region, coordinates_json, notes)
        VALUES (
            v_clinic_id, v_enc_id,
            COALESCE(v_item->>'body_region', 'Face'),
            COALESCE(v_item->'coordinates_json', jsonb_build_object('x', v_item->'x', 'y', v_item->'y', 'label', v_item->'label')),
            v_item->>'notes'
        );
    END LOOP;

    IF jsonb_array_length(v_rx_items) > 0 AND public.has_permission('prescriptions:write') THEN
        SELECT COALESCE(prescription_prefix, 'RX-') INTO v_rx_prefix
        FROM public.clinic_settings WHERE clinic_id = v_clinic_id AND is_deleted = false LIMIT 1;
        v_rx_prefix := COALESCE(v_rx_prefix, 'RX-');
        v_rx_no := public.next_clinic_code(v_clinic_id, 'RX_' || v_year, v_rx_prefix || v_year || '-', 4);

        INSERT INTO public.prescriptions (
            clinic_id, patient_id, doctor_id, encounter_id, prescription_number, prescription_date,
            diagnosis_summary, general_advice, investigations_advised, follow_up_days,
            is_signed, signed_at, storage_bucket, storage_path
        )
        VALUES (
            v_clinic_id, v_patient_id, v_doctor_id, v_enc_id, v_rx_no, CURRENT_DATE,
            NULLIF(p_payload->>'diagnosis_summary', ''),
            NULLIF(p_payload->>'general_advice', ''),
            NULLIF(p_payload->>'investigations_advised', ''),
            GREATEST(v_follow_days, 0),
            true, now(),
            'cliniq-documents',
            format('clinic/patients/%s/prescriptions/%s.pdf', v_patient_id, v_rx_no)
        )
        RETURNING id INTO v_rx_id;

        FOR v_item IN SELECT * FROM jsonb_array_elements(v_rx_items) LOOP
            INSERT INTO public.prescription_items (
                clinic_id, prescription_id, medicine_name, brand_name, dosage_form,
                strength, frequency, timing, duration, quantity, instructions
            )
            VALUES (
                v_clinic_id, v_rx_id,
                COALESCE(v_item->>'medicine_name', v_item->>'name', 'Medicine'),
                v_item->>'brand_name',
                COALESCE(v_item->>'dosage_form', v_item->>'form', 'Topical'),
                COALESCE(v_item->>'strength', v_item->>'dosage'),
                COALESCE(v_item->>'frequency', 'Once daily'),
                v_item->>'timing',
                COALESCE(v_item->>'duration', '14 days'),
                v_item->>'quantity',
                v_item->>'instructions'
            );
        END LOOP;
    END IF;

    IF v_appt_id IS NOT NULL THEN
        UPDATE public.appointments
        SET status = 'COMPLETED',
            completed_at = COALESCE(completed_at, now()),
            updated_at = now()
        WHERE id = v_appt_id AND clinic_id = v_clinic_id AND is_deleted = false;
    END IF;

    IF COALESCE((p_payload->>'auto_book_followup')::BOOLEAN, false) AND v_follow_date IS NOT NULL THEN
        v_next_appt := public.book_appointment_atomic(jsonb_build_object(
            'patient_id', v_patient_id,
            'doctor_id', v_doctor_id,
            'appointment_date', v_follow_date::TEXT,
            'start_time', COALESCE(NULLIF(p_payload->>'follow_up_time', ''), '10:00:00'),
            'appointment_type', 'FOLLOW_UP',
            'status', 'BOOKED',
            'source', 'DOCTOR_FOLLOWUP',
            'chief_complaint', COALESCE(p_payload->>'diagnosis_summary', 'Follow-up consultation'),
            'is_override', true
        ));
        v_followup_id := (v_next_appt->>'id')::UUID;
    END IF;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (v_clinic_id, v_user_id, 'FINISH_CONSULTATION', 'Encounter', v_enc_id::TEXT,
            format('Signed encounter %s%s', v_enc_id, CASE WHEN v_rx_no IS NOT NULL THEN ' with Rx ' || v_rx_no ELSE '' END));

    RETURN jsonb_build_object(
        'encounter_id', v_enc_id,
        'prescription_id', v_rx_id,
        'prescription_number', v_rx_no,
        'follow_up_date', v_follow_date,
        'followup_appointment_id', v_followup_id
    );
END;
$$;

-- 3. Digital Patient Check-In Tokens (unguessable 144-bit token, single appointment scope)
CREATE TABLE IF NOT EXISTS public.patient_checkin_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    appointment_id UUID NOT NULL REFERENCES public.appointments(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
    public_token VARCHAR(80) NOT NULL UNIQUE DEFAULT ('chk_' || encode(gen_random_bytes(18), 'hex')),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_checkin_token_appointment
    ON public.patient_checkin_tokens (clinic_id, appointment_id)
    WHERE is_deleted = false;

ALTER TABLE public.patient_checkin_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS checkin_tokens_clinic_select ON public.patient_checkin_tokens;
CREATE POLICY checkin_tokens_clinic_select ON public.patient_checkin_tokens
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false);

CREATE OR REPLACE FUNCTION public.create_appointment_checkin_token(p_appointment_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_appt RECORD;
    v_tok RECORD;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['appointments:write', 'appointments:read', 'emr:read']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_appt
    FROM public.appointments
    WHERE id = p_appointment_id AND clinic_id = v_clinic_id AND is_deleted = false
    LIMIT 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Appointment not found' USING ERRCODE = 'P0002';
    END IF;

    SELECT * INTO v_tok
    FROM public.patient_checkin_tokens
    WHERE clinic_id = v_clinic_id AND appointment_id = v_appt.id AND is_deleted = false
    LIMIT 1;

    IF NOT FOUND THEN
        INSERT INTO public.patient_checkin_tokens (clinic_id, appointment_id, patient_id, expires_at)
        VALUES (
            v_clinic_id,
            v_appt.id,
            v_appt.patient_id,
            (v_appt.appointment_date + interval '2 days')::TIMESTAMPTZ
        )
        RETURNING * INTO v_tok;
    END IF;

    RETURN to_jsonb(v_tok);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_or_create_checkin_token_service(p_clinic_id UUID, p_appointment_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_appt RECORD;
    v_tok RECORD;
BEGIN
    SELECT * INTO v_appt
    FROM public.appointments
    WHERE id = p_appointment_id AND clinic_id = p_clinic_id AND is_deleted = false
    LIMIT 1;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    SELECT * INTO v_tok
    FROM public.patient_checkin_tokens
    WHERE clinic_id = p_clinic_id AND appointment_id = p_appointment_id AND is_deleted = false
    LIMIT 1;

    IF NOT FOUND THEN
        INSERT INTO public.patient_checkin_tokens (clinic_id, appointment_id, patient_id, expires_at)
        VALUES (p_clinic_id, v_appt.id, v_appt.patient_id, (v_appt.appointment_date + interval '2 days')::TIMESTAMPTZ)
        RETURNING * INTO v_tok;
    END IF;
    RETURN to_jsonb(v_tok);
END;
$$;

-- Safe Single-Patient Scoped Public Check-In Reader & Executor (strictly zero cross-patient data)
CREATE OR REPLACE FUNCTION public.get_digital_checkin_context(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_rec RECORD;
    v_ahead INT := 0;
    v_avg INT := 15;
BEGIN
    IF NULLIF(trim(COALESCE(p_token, '')), '') IS NULL THEN
        RETURN jsonb_build_object('valid', false, 'error', 'Missing check-in token');
    END IF;

    SELECT
        t.*,
        a.appointment_number, a.appointment_date, a.start_time, a.status AS appt_status, a.token_number,
        a.checked_in_at, a.doctor_id,
        pt.first_name,
        d.full_name AS doctor_name, d.appointment_duration,
        c.name AS clinic_name, c.address AS clinic_address, c.phone AS clinic_phone
    INTO v_rec
    FROM public.patient_checkin_tokens t
    JOIN public.appointments a ON a.id = t.appointment_id AND a.is_deleted = false
    JOIN public.patients pt ON pt.id = t.patient_id AND pt.is_deleted = false
    LEFT JOIN public.doctors d ON d.id = a.doctor_id
    JOIN public.clinics c ON c.id = t.clinic_id
    WHERE t.public_token = trim(p_token) AND t.is_deleted = false
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('valid', false, 'error', 'Check-in link not found');
    END IF;

    IF v_rec.expires_at < now() THEN
        RETURN jsonb_build_object('valid', false, 'error', 'Check-in link has expired');
    END IF;

    v_avg := GREATEST(10, COALESCE(v_rec.appointment_duration, 15));

    SELECT count(*)::INT INTO v_ahead
    FROM public.appointments q
    WHERE q.clinic_id = v_rec.clinic_id
      AND q.doctor_id = v_rec.doctor_id
      AND q.appointment_date = v_rec.appointment_date
      AND q.is_deleted = false
      AND UPPER(q.status) IN ('WAITING', 'CHECKED_IN', 'ARRIVED')
      AND (
          v_rec.checked_in_at IS NULL
          OR COALESCE(q.checked_in_at, q.created_at) < v_rec.checked_in_at
      )
      AND q.id <> v_rec.appointment_id;

    RETURN jsonb_build_object(
        'valid', true,
        'clinic_name', v_rec.clinic_name,
        'clinic_address', v_rec.clinic_address,
        'clinic_phone', v_rec.clinic_phone,
        'patient_first_name', COALESCE(v_rec.first_name, 'Patient'),
        'doctor_name', COALESCE(v_rec.doctor_name, 'Clinic Doctor'),
        'appointment_number', v_rec.appointment_number,
        'appointment_date', v_rec.appointment_date::TEXT,
        'start_time', v_rec.start_time::TEXT,
        'token_number', v_rec.token_number,
        'status', v_rec.appt_status,
        'already_checked_in', UPPER(v_rec.appt_status) IN ('CHECKED_IN', 'WAITING', 'ARRIVED', 'IN_CONSULTATION', 'COMPLETED'),
        'patients_ahead', v_ahead,
        'estimated_wait_minutes', v_ahead * v_avg
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_digital_checkin(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_rec RECORD;
    v_st TEXT;
BEGIN
    SELECT t.*, a.status AS appt_status, a.appointment_date, a.appointment_number, a.token_number,
           pt.first_name
    INTO v_rec
    FROM public.patient_checkin_tokens t
    JOIN public.appointments a ON a.id = t.appointment_id AND a.is_deleted = false
    JOIN public.patients pt ON pt.id = t.patient_id AND pt.is_deleted = false
    WHERE t.public_token = trim(COALESCE(p_token, '')) AND t.is_deleted = false
    FOR UPDATE OF t, a;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Invalid check-in link');
    END IF;

    IF v_rec.expires_at < now() THEN
        RETURN jsonb_build_object('success', false, 'error', 'This check-in link has expired');
    END IF;

    v_st := UPPER(COALESCE(v_rec.appt_status, ''));
    IF v_st IN ('CANCELLED', 'NO_SHOW') THEN
        RETURN jsonb_build_object('success', false, 'error', 'This appointment has been cancelled and cannot be checked in');
    END IF;

    IF v_st IN ('CHECKED_IN', 'WAITING', 'ARRIVED', 'IN_CONSULTATION', 'COMPLETED') THEN
        RETURN public.get_digital_checkin_context(p_token) || jsonb_build_object('success', true, 'duplicate_prevented', true);
    END IF;

    UPDATE public.appointments
    SET status = 'WAITING',
        checked_in_at = COALESCE(checked_in_at, now()),
        checkin_method = 'DIGITAL_SELF_CHECKIN',
        updated_at = now()
    WHERE id = v_rec.appointment_id;

    UPDATE public.patient_checkin_tokens
    SET used_at = COALESCE(used_at, now())
    WHERE id = v_rec.id;

    INSERT INTO public.audit_logs (clinic_id, action, entity_type, entity_id, details)
    VALUES (
        v_rec.clinic_id, 'DIGITAL_CHECKIN', 'Appointment', v_rec.appointment_id::TEXT,
        format('Patient %s checked in digitally for %s (Token #%s)', v_rec.first_name, v_rec.appointment_number, v_rec.token_number)
    );

    RETURN public.get_digital_checkin_context(p_token) || jsonb_build_object('success', true, 'duplicate_prevented', false);
END;
$$;

-- 4. Automatic Patient Feedback & Low-Rating Escalation
CREATE TABLE IF NOT EXISTS public.patient_feedback (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
    appointment_id UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
    encounter_id UUID REFERENCES public.encounters(id) ON DELETE SET NULL,
    doctor_id UUID REFERENCES public.doctors(id) ON DELETE SET NULL,
    feedback_token VARCHAR(80) NOT NULL UNIQUE DEFAULT ('fb_' || encode(gen_random_bytes(16), 'hex')),
    rating INTEGER CHECK (rating IS NULL OR (rating >= 1 AND rating <= 5)),
    comment TEXT,
    source VARCHAR(30) NOT NULL DEFAULT 'LINK',
    status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    is_negative_alert BOOLEAN NOT NULL DEFAULT false,
    published_approved BOOLEAN NOT NULL DEFAULT false,
    submitted_at TIMESTAMPTZ,
    acknowledged_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    acknowledged_at TIMESTAMPTZ,
    staff_resolution_notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_patient_feedback_appt
    ON public.patient_feedback (clinic_id, appointment_id)
    WHERE appointment_id IS NOT NULL AND is_deleted = false;

CREATE INDEX IF NOT EXISTS idx_patient_feedback_clinic
    ON public.patient_feedback (clinic_id, created_at DESC)
    WHERE is_deleted = false;

ALTER TABLE public.patient_feedback ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS patient_feedback_select ON public.patient_feedback;
CREATE POLICY patient_feedback_select ON public.patient_feedback
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false);

DROP POLICY IF EXISTS patient_feedback_staff_update ON public.patient_feedback;
CREATE POLICY patient_feedback_staff_update ON public.patient_feedback
    FOR UPDATE TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_any_permission(ARRAY['appointments:write', 'reports:read', 'admin:all']))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_any_permission(ARRAY['appointments:write', 'reports:read', 'admin:all']));

CREATE OR REPLACE FUNCTION public.get_or_create_feedback_invite(
    p_clinic_id UUID,
    p_patient_id UUID,
    p_appointment_id UUID DEFAULT NULL,
    p_encounter_id UUID DEFAULT NULL,
    p_doctor_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_fb RECORD;
BEGIN
    IF p_appointment_id IS NOT NULL THEN
        SELECT * INTO v_fb
        FROM public.patient_feedback
        WHERE clinic_id = p_clinic_id AND appointment_id = p_appointment_id AND is_deleted = false
        LIMIT 1;
    END IF;

    IF NOT FOUND THEN
        INSERT INTO public.patient_feedback (
            clinic_id, patient_id, appointment_id, encounter_id, doctor_id,
            status, published_approved
        )
        VALUES (
            p_clinic_id, p_patient_id, p_appointment_id, p_encounter_id, p_doctor_id,
            'PENDING', false
        )
        ON CONFLICT (clinic_id, appointment_id) WHERE appointment_id IS NOT NULL AND is_deleted = false
        DO NOTHING
        RETURNING * INTO v_fb;

        IF v_fb.id IS NULL AND p_appointment_id IS NOT NULL THEN
            SELECT * INTO v_fb
            FROM public.patient_feedback
            WHERE clinic_id = p_clinic_id AND appointment_id = p_appointment_id AND is_deleted = false
            LIMIT 1;
        END IF;
    END IF;

    RETURN to_jsonb(v_fb);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_feedback_context(p_token TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_rec RECORD;
BEGIN
    SELECT
        fb.*,
        pt.first_name,
        d.full_name AS doctor_name,
        c.name AS clinic_name,
        a.appointment_date
    INTO v_rec
    FROM public.patient_feedback fb
    JOIN public.patients pt ON pt.id = fb.patient_id AND pt.is_deleted = false
    LEFT JOIN public.doctors d ON d.id = fb.doctor_id
    LEFT JOIN public.appointments a ON a.id = fb.appointment_id
    JOIN public.clinics c ON c.id = fb.clinic_id
    WHERE fb.feedback_token = trim(COALESCE(p_token, '')) AND fb.is_deleted = false
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('valid', false, 'error', 'Feedback link not found');
    END IF;

    RETURN jsonb_build_object(
        'valid', true,
        'clinic_name', v_rec.clinic_name,
        'patient_first_name', COALESCE(v_rec.first_name, 'Patient'),
        'doctor_name', COALESCE(v_rec.doctor_name, 'Clinic Doctor'),
        'visit_date', COALESCE(v_rec.appointment_date::TEXT, v_rec.created_at::DATE::TEXT),
        'status', v_rec.status,
        'rating', v_rec.rating,
        'submitted', v_rec.status <> 'PENDING'
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_patient_feedback(
    p_token TEXT,
    p_rating INT,
    p_comment TEXT DEFAULT NULL,
    p_source TEXT DEFAULT 'LINK'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_fb RECORD;
BEGIN
    IF p_rating IS NULL OR p_rating < 1 OR p_rating > 5 THEN
        RETURN jsonb_build_object('success', false, 'error', 'Rating must be between 1 and 5');
    END IF;

    SELECT * INTO v_fb
    FROM public.patient_feedback
    WHERE feedback_token = trim(COALESCE(p_token, '')) AND is_deleted = false
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', false, 'error', 'Feedback link not found');
    END IF;

    UPDATE public.patient_feedback
    SET rating = p_rating,
        comment = NULLIF(trim(COALESCE(p_comment, '')), ''),
        source = COALESCE(NULLIF(trim(COALESCE(p_source, '')), ''), 'LINK'),
        status = 'SUBMITTED',
        is_negative_alert = (p_rating <= 3),
        published_approved = false,
        submitted_at = COALESCE(submitted_at, now()),
        updated_at = now()
    WHERE id = v_fb.id
    RETURNING * INTO v_fb;

    PERFORM public.emit_automation_event(
        v_fb.clinic_id,
        'feedback.submitted',
        'PatientFeedback',
        v_fb.id,
        v_fb.patient_id,
        jsonb_build_object(
            'feedback_id', v_fb.id,
            'rating', v_fb.rating,
            'is_negative_alert', v_fb.is_negative_alert,
            'comment', v_fb.comment
        ),
        format('feedback_submitted:%s', v_fb.id)
    );

    RETURN jsonb_build_object('success', true, 'rating', v_fb.rating, 'status', v_fb.status);
END;
$$;

-- 5. Inventory Transactions Ledger, Expired Stock Block & Purchase Orders
CREATE TABLE IF NOT EXISTS public.inventory_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    medicine_id UUID NOT NULL REFERENCES public.medicines(id) ON DELETE CASCADE,
    batch_id UUID REFERENCES public.inventory_batches(id) ON DELETE SET NULL,
    transaction_type VARCHAR(40) NOT NULL,
    quantity_delta INTEGER NOT NULL,
    stock_before INTEGER NOT NULL,
    stock_after INTEGER NOT NULL,
    reference_type VARCHAR(40),
    reference_id UUID,
    reason TEXT,
    performed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS idx_inventory_transactions_clinic
    ON public.inventory_transactions (clinic_id, created_at DESC)
    WHERE is_deleted = false;

CREATE TABLE IF NOT EXISTS public.purchase_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    po_number VARCHAR(50) NOT NULL,
    supplier_id UUID REFERENCES public.suppliers(id) ON DELETE SET NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'SUGGESTED_DRAFT',
    total_estimated_cost FLOAT NOT NULL DEFAULT 0,
    expected_date DATE,
    notes TEXT,
    created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    approved_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    approved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_purchase_orders_number
    ON public.purchase_orders (clinic_id, po_number)
    WHERE is_deleted = false;

CREATE TABLE IF NOT EXISTS public.purchase_order_items (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    purchase_order_id UUID NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
    medicine_id UUID NOT NULL REFERENCES public.medicines(id) ON DELETE CASCADE,
    medicine_name VARCHAR(255) NOT NULL,
    current_stock INTEGER NOT NULL DEFAULT 0,
    reorder_level INTEGER NOT NULL DEFAULT 10,
    suggested_quantity INTEGER NOT NULL,
    unit_cost FLOAT NOT NULL DEFAULT 0,
    total_cost FLOAT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

ALTER TABLE public.inventory_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_order_items ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS inv_tx_select ON public.inventory_transactions;
CREATE POLICY inv_tx_select ON public.inventory_transactions
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_any_permission(ARRAY['pharmacy:read', 'emr:read', 'admin:all']));

DROP POLICY IF EXISTS po_select ON public.purchase_orders;
CREATE POLICY po_select ON public.purchase_orders
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_any_permission(ARRAY['pharmacy:read', 'emr:read', 'admin:all']));

DROP POLICY IF EXISTS po_write ON public.purchase_orders;
CREATE POLICY po_write ON public.purchase_orders
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_any_permission(ARRAY['pharmacy:write', 'admin:all']))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_any_permission(ARRAY['pharmacy:write', 'admin:all']));

DROP POLICY IF EXISTS po_items_select ON public.purchase_order_items;
CREATE POLICY po_items_select ON public.purchase_order_items
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_any_permission(ARRAY['pharmacy:read', 'emr:read', 'admin:all']));

DROP POLICY IF EXISTS po_items_write ON public.purchase_order_items;
CREATE POLICY po_items_write ON public.purchase_order_items
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_any_permission(ARRAY['pharmacy:write', 'admin:all']))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_any_permission(ARRAY['pharmacy:write', 'admin:all']));

-- Hardened dispense_pharmacy_sale_atomic: BLOCK expired stock consumption + write inventory_transactions + emit low_stock event
CREATE OR REPLACE FUNCTION public.dispense_pharmacy_sale_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_sale_no TEXT;
    v_year TEXT := to_char(CURRENT_DATE, 'YYYY');
    v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::DATE;
    v_subtotal FLOAT := 0;
    v_disc FLOAT := GREATEST(COALESCE(NULLIF(p_payload->>'discount_amount', '')::FLOAT, 0), 0);
    v_item JSONB;
    v_batch RECORD;
    v_qty INT;
    v_before INT;
    v_after INT;
    v_total_med_stock INT;
    v_sale RECORD;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_permission('pharmacy:write') THEN
        RAISE EXCEPTION 'Unauthorized to dispense pharmacy stock' USING ERRCODE = '42501';
    END IF;

    v_sale_no := public.next_clinic_code(v_clinic_id, 'PHARM_' || v_year, 'PH-' || v_year || '-', 4);

    FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'items', '[]'::JSONB)) LOOP
        v_qty := GREATEST((v_item->>'quantity')::INT, 1);
        SELECT ib.*, m.name AS med_name, m.reorder_level INTO v_batch
        FROM public.inventory_batches ib
        JOIN public.medicines m ON m.id = ib.medicine_id
        WHERE ib.id = (v_item->>'batch_id')::UUID
          AND ib.clinic_id = v_clinic_id
          AND ib.is_deleted = false
        FOR UPDATE OF ib;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Inventory batch not found' USING ERRCODE = 'P0002';
        END IF;
        IF v_batch.expiry_date < v_today THEN
            RAISE EXCEPTION 'Cannot dispense expired stock: % (Batch % expired on %)',
                v_batch.med_name, v_batch.batch_number, v_batch.expiry_date USING ERRCODE = '22023';
        END IF;
        IF v_batch.current_stock < v_qty THEN
            RAISE EXCEPTION 'Insufficient stock in batch % (available: %, requested: %)',
                v_batch.batch_number, v_batch.current_stock, v_qty USING ERRCODE = '22023';
        END IF;
        v_subtotal := v_subtotal + (v_batch.mrp * v_qty);
    END LOOP;

    INSERT INTO public.pharmacy_sales (
        clinic_id, patient_id, prescription_id, invoice_id, sale_number, sale_date,
        subtotal, tax_amount, discount_amount, total_amount, payment_method, status
    )
    VALUES (
        v_clinic_id,
        NULLIF(p_payload->>'patient_id', '')::UUID,
        NULLIF(p_payload->>'prescription_id', '')::UUID,
        NULLIF(p_payload->>'invoice_id', '')::UUID,
        v_sale_no, CURRENT_DATE,
        v_subtotal, 0, v_disc, GREATEST(v_subtotal - v_disc, 0),
        COALESCE(NULLIF(p_payload->>'payment_method', ''), 'Cash'),
        'COMPLETED'
    )
    RETURNING * INTO v_sale;

    FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'items', '[]'::JSONB)) LOOP
        v_qty := GREATEST((v_item->>'quantity')::INT, 1);
        SELECT ib.*, m.name AS med_name, m.reorder_level INTO v_batch
        FROM public.inventory_batches ib
        JOIN public.medicines m ON m.id = ib.medicine_id
        WHERE ib.id = (v_item->>'batch_id')::UUID AND ib.clinic_id = v_clinic_id;

        v_before := v_batch.current_stock;
        v_after := v_before - v_qty;

        UPDATE public.inventory_batches
        SET current_stock = v_after, updated_at = now()
        WHERE id = v_batch.id;

        INSERT INTO public.pharmacy_sale_items (
            clinic_id, sale_id, batch_id, medicine_name, batch_number,
            expiry_date, quantity, unit_price, total_price
        )
        VALUES (
            v_clinic_id, v_sale.id, v_batch.id, v_batch.med_name,
            v_batch.batch_number, v_batch.expiry_date, v_qty, v_batch.mrp, v_batch.mrp * v_qty
        );

        INSERT INTO public.inventory_transactions (
            clinic_id, medicine_id, batch_id, transaction_type, quantity_delta,
            stock_before, stock_after, reference_type, reference_id, reason, performed_by
        )
        VALUES (
            v_clinic_id, v_batch.medicine_id, v_batch.id, 'DISPENSE_SALE', -v_qty,
            v_before, v_after, 'PharmacySale', v_sale.id,
            format('Dispensed %s (Batch %s)', v_sale_no, v_batch.batch_number), v_user_id
        );

        SELECT COALESCE(SUM(current_stock), 0)::INT INTO v_total_med_stock
        FROM public.inventory_batches
        WHERE clinic_id = v_clinic_id AND medicine_id = v_batch.medicine_id AND is_deleted = false AND expiry_date >= v_today;

        IF v_total_med_stock <= COALESCE(v_batch.reorder_level, 10) THEN
            PERFORM public.emit_automation_event(
                v_clinic_id, 'inventory.low_stock', 'Medicine', v_batch.medicine_id, NULL,
                jsonb_build_object(
                    'medicine_id', v_batch.medicine_id,
                    'medicine_name', v_batch.med_name,
                    'current_stock', v_total_med_stock,
                    'reorder_level', COALESCE(v_batch.reorder_level, 10)
                ),
                format('low_stock:%s:%s', v_batch.medicine_id, v_today::TEXT),
                v_user_id
            );
        END IF;
    END LOOP;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (v_clinic_id, v_user_id, 'PHARMACY_SALE', 'PharmacySale', v_sale.id::TEXT,
            format('Dispensed pharmacy sale %s total Rs. %s', v_sale_no, v_sale.total_amount));

    RETURN to_jsonb(v_sale);
END;
$$;

-- Manual Inventory Adjustment / Expiry Write-Off RPC with Ledger Audit
CREATE OR REPLACE FUNCTION public.adjust_inventory_batch_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_batch_id UUID := (p_payload->>'batch_id')::UUID;
    v_delta INT := COALESCE((p_payload->>'quantity_delta')::INT, 0);
    v_tx_type TEXT := UPPER(COALESCE(NULLIF(p_payload->>'transaction_type', ''), 'MANUAL_ADJUSTMENT'));
    v_reason TEXT := COALESCE(NULLIF(p_payload->>'reason', ''), 'Manual inventory adjustment');
    v_batch RECORD;
    v_after INT;
    v_tx RECORD;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['pharmacy:write', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_batch
    FROM public.inventory_batches
    WHERE id = v_batch_id AND clinic_id = v_clinic_id AND is_deleted = false
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Batch not found' USING ERRCODE = 'P0002';
    END IF;

    v_after := v_batch.current_stock + v_delta;
    IF v_after < 0 THEN
        RAISE EXCEPTION 'Adjustment would result in negative stock (% + % = %)', v_batch.current_stock, v_delta, v_after USING ERRCODE = '22023';
    END IF;

    UPDATE public.inventory_batches
    SET current_stock = v_after, updated_at = now()
    WHERE id = v_batch.id;

    INSERT INTO public.inventory_transactions (
        clinic_id, medicine_id, batch_id, transaction_type, quantity_delta,
        stock_before, stock_after, reference_type, reference_id, reason, performed_by
    )
    VALUES (
        v_clinic_id, v_batch.medicine_id, v_batch.id, v_tx_type, v_delta,
        v_batch.current_stock, v_after, 'InventoryBatch', v_batch.id, v_reason, v_user_id
    )
    RETURNING * INTO v_tx;

    RETURN to_jsonb(v_tx) || jsonb_build_object('new_stock', v_after);
END;
$$;

-- Upgraded get_inventory_alerts() returning Expired, 7d, 30d, Low Stock, and Suggested Purchase Items (non-auto-ordered)
CREATE OR REPLACE FUNCTION public.get_inventory_alerts()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::DATE;
    v_low JSONB;
    v_exp JSONB;
    v_expired JSONB;
    v_exp7 JSONB;
    v_exp30 JSONB;
    v_suggestions JSONB;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['pharmacy:read', 'appointments:read', 'emr:read']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(jsonb_agg(row_to_json(sub)), '[]'::JSONB) INTO v_low
    FROM (
        SELECT m.id, m.name, m.brand_name, m.reorder_level,
               COALESCE(SUM(b.current_stock), 0)::INT AS current_stock,
               GREATEST(COALESCE(m.reorder_level, 10) * 2 - COALESCE(SUM(b.current_stock), 0)::INT, 10) AS suggested_reorder_qty
        FROM public.medicines m
        LEFT JOIN public.inventory_batches b
          ON b.medicine_id = m.id AND b.is_deleted = false AND b.expiry_date >= v_today
        WHERE m.clinic_id = v_clinic_id AND m.is_deleted = false AND m.is_active = true
        GROUP BY m.id, m.name, m.brand_name, m.reorder_level
        HAVING COALESCE(SUM(b.current_stock), 0) <= COALESCE(m.reorder_level, 10)
        ORDER BY current_stock ASC
    ) sub;

    SELECT COALESCE(jsonb_agg(row_to_json(sub)), '[]'::JSONB) INTO v_expired
    FROM (
        SELECT b.id, b.medicine_id, b.batch_number, b.expiry_date::TEXT, b.current_stock, m.name AS medicine_name,
               'EXPIRED' AS severity
        FROM public.inventory_batches b
        JOIN public.medicines m ON m.id = b.medicine_id
        WHERE b.clinic_id = v_clinic_id AND b.is_deleted = false AND b.current_stock > 0 AND b.expiry_date < v_today
        ORDER BY b.expiry_date ASC
    ) sub;

    SELECT COALESCE(jsonb_agg(row_to_json(sub)), '[]'::JSONB) INTO v_exp7
    FROM (
        SELECT b.id, b.medicine_id, b.batch_number, b.expiry_date::TEXT, b.current_stock, m.name AS medicine_name,
               (b.expiry_date - v_today)::INT AS days_remaining,
               'EXPIRING_7D' AS severity
        FROM public.inventory_batches b
        JOIN public.medicines m ON m.id = b.medicine_id
        WHERE b.clinic_id = v_clinic_id AND b.is_deleted = false AND b.current_stock > 0
          AND b.expiry_date >= v_today AND b.expiry_date <= v_today + 7
        ORDER BY b.expiry_date ASC
    ) sub;

    SELECT COALESCE(jsonb_agg(row_to_json(sub)), '[]'::JSONB) INTO v_exp30
    FROM (
        SELECT b.id, b.medicine_id, b.batch_number, b.expiry_date::TEXT, b.current_stock, m.name AS medicine_name,
               (b.expiry_date - v_today)::INT AS days_remaining,
               'EXPIRING_30D' AS severity
        FROM public.inventory_batches b
        JOIN public.medicines m ON m.id = b.medicine_id
        WHERE b.clinic_id = v_clinic_id AND b.is_deleted = false AND b.current_stock > 0
          AND b.expiry_date > v_today + 7 AND b.expiry_date <= v_today + 30
        ORDER BY b.expiry_date ASC
    ) sub;

    SELECT COALESCE(jsonb_agg(row_to_json(sub)), '[]'::JSONB) INTO v_exp
    FROM (
        SELECT b.id, b.medicine_id, b.batch_number, b.expiry_date::TEXT, b.current_stock, m.name AS medicine_name,
               (b.expiry_date - v_today)::INT AS days_remaining,
               CASE WHEN b.expiry_date < v_today THEN 'EXPIRED' WHEN b.expiry_date <= v_today + 7 THEN 'EXPIRING_7D' ELSE 'EXPIRING_30D' END AS severity
        FROM public.inventory_batches b
        JOIN public.medicines m ON m.id = b.medicine_id
        WHERE b.clinic_id = v_clinic_id AND b.is_deleted = false AND b.current_stock > 0 AND b.expiry_date <= v_today + 30
        ORDER BY b.expiry_date ASC
    ) sub;

    v_suggestions := v_low;

    RETURN jsonb_build_object(
        'low_stock', v_low,
        'expired', v_expired,
        'expiring_7d', v_exp7,
        'expiring_30d', v_exp30,
        'expiring_soon', v_exp,
        'near_expiry', v_exp,
        'suggested_purchase_items', v_suggestions,
        'low_stock_count', jsonb_array_length(v_low),
        'expired_count', jsonb_array_length(v_expired),
        'expiring_count', jsonb_array_length(v_exp),
        'total_alerts', jsonb_array_length(v_low) + jsonb_array_length(v_exp)
    );
END;
$$;

-- Create Staff-Reviewed Purchase Order (Draft / Approved — never auto-orders)
CREATE OR REPLACE FUNCTION public.create_purchase_order_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_po_no TEXT;
    v_year TEXT := to_char(CURRENT_DATE, 'YYYY');
    v_status TEXT := UPPER(COALESCE(NULLIF(p_payload->>'status', ''), 'SUGGESTED_DRAFT'));
    v_po RECORD;
    v_item JSONB;
    v_total FLOAT := 0;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['pharmacy:write', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;
    IF v_status NOT IN ('SUGGESTED_DRAFT', 'APPROVED') THEN
        v_status := 'SUGGESTED_DRAFT';
    END IF;

    v_po_no := public.next_clinic_code(v_clinic_id, 'PO_' || v_year, 'PO-' || v_year || '-', 4);

    FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'items', '[]'::JSONB)) LOOP
        v_total := v_total + (GREATEST(COALESCE((v_item->>'quantity')::INT, 1), 1) * GREATEST(COALESCE((v_item->>'unit_cost')::FLOAT, 0), 0));
    END LOOP;

    INSERT INTO public.purchase_orders (
        clinic_id, po_number, supplier_id, status, total_estimated_cost, expected_date, notes,
        created_by, approved_by, approved_at
    )
    VALUES (
        v_clinic_id, v_po_no, NULLIF(p_payload->>'supplier_id', '')::UUID, v_status, v_total,
        NULLIF(p_payload->>'expected_date', '')::DATE,
        NULLIF(p_payload->>'notes', ''),
        v_user_id,
        CASE WHEN v_status = 'APPROVED' THEN v_user_id ELSE NULL END,
        CASE WHEN v_status = 'APPROVED' THEN now() ELSE NULL END
    )
    RETURNING * INTO v_po;

    FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'items', '[]'::JSONB)) LOOP
        INSERT INTO public.purchase_order_items (
            clinic_id, purchase_order_id, medicine_id, medicine_name,
            current_stock, reorder_level, suggested_quantity, unit_cost, total_cost
        )
        VALUES (
            v_clinic_id, v_po.id, (v_item->>'medicine_id')::UUID,
            COALESCE(v_item->>'medicine_name', 'Medicine'),
            COALESCE((v_item->>'current_stock')::INT, 0),
            COALESCE((v_item->>'reorder_level')::INT, 10),
            GREATEST(COALESCE((v_item->>'quantity')::INT, 10), 1),
            GREATEST(COALESCE((v_item->>'unit_cost')::FLOAT, 0), 0),
            GREATEST(COALESCE((v_item->>'quantity')::INT, 10), 1) * GREATEST(COALESCE((v_item->>'unit_cost')::FLOAT, 0), 0)
        );
    END LOOP;

    RETURN to_jsonb(v_po);
END;
$$;

-- 6. Daily Clinic Owner Reports + Overdue Payment Auto-Cancellation Trigger
CREATE TABLE IF NOT EXISTS public.daily_owner_reports (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    report_date DATE NOT NULL,
    timezone VARCHAR(60) NOT NULL DEFAULT 'Asia/Kolkata',
    appointments_total INTEGER NOT NULL DEFAULT 0,
    appointments_completed INTEGER NOT NULL DEFAULT 0,
    appointments_cancelled INTEGER NOT NULL DEFAULT 0,
    appointments_no_show INTEGER NOT NULL DEFAULT 0,
    consultations_count INTEGER NOT NULL DEFAULT 0,
    new_patients_count INTEGER NOT NULL DEFAULT 0,
    total_billed FLOAT NOT NULL DEFAULT 0,
    total_collected FLOAT NOT NULL DEFAULT 0,
    cash_collected FLOAT NOT NULL DEFAULT 0,
    upi_collected FLOAT NOT NULL DEFAULT 0,
    card_collected FLOAT NOT NULL DEFAULT 0,
    pending_payments_total FLOAT NOT NULL DEFAULT 0,
    overdue_invoices_count INTEGER NOT NULL DEFAULT 0,
    low_stock_count INTEGER NOT NULL DEFAULT 0,
    expiring_batches_count INTEGER NOT NULL DEFAULT 0,
    whatsapp_conversations_count INTEGER NOT NULL DEFAULT 0,
    human_handoffs_count INTEGER NOT NULL DEFAULT 0,
    feedback_avg_rating FLOAT,
    feedback_count INTEGER NOT NULL DEFAULT 0,
    summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    whatsapp_delivery_status VARCHAR(30),
    generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_daily_owner_report_date
    ON public.daily_owner_reports (clinic_id, report_date)
    WHERE is_deleted = false;

ALTER TABLE public.daily_owner_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS owner_reports_select ON public.daily_owner_reports;
CREATE POLICY owner_reports_select ON public.daily_owner_reports
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND (public.has_role('ADMIN') OR public.has_role('DOCTOR') OR public.has_permission('reports:read'))
    );

CREATE OR REPLACE FUNCTION public.generate_daily_owner_report(p_clinic_id UUID, p_date DATE DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_tz TEXT := 'Asia/Kolkata';
    v_date DATE;
    v_appts_total INT := 0;
    v_appts_done INT := 0;
    v_appts_cancel INT := 0;
    v_appts_noshow INT := 0;
    v_consults INT := 0;
    v_new_pts INT := 0;
    v_billed FLOAT := 0;
    v_collected FLOAT := 0;
    v_cash FLOAT := 0;
    v_upi FLOAT := 0;
    v_card FLOAT := 0;
    v_pending FLOAT := 0;
    v_overdue_cnt INT := 0;
    v_low_stock INT := 0;
    v_expiring INT := 0;
    v_wa_convs INT := 0;
    v_handoffs INT := 0;
    v_fb_avg FLOAT := NULL;
    v_fb_cnt INT := 0;
    v_report RECORD;
BEGIN
    SELECT COALESCE(NULLIF(timezone, ''), 'Asia/Kolkata') INTO v_tz
    FROM public.clinic_settings WHERE clinic_id = p_clinic_id AND is_deleted = false LIMIT 1;
    v_tz := COALESCE(v_tz, 'Asia/Kolkata');
    v_date := COALESCE(p_date, (now() AT TIME ZONE v_tz)::DATE);

    SELECT
        count(*),
        count(*) FILTER (WHERE UPPER(status) = 'COMPLETED'),
        count(*) FILTER (WHERE UPPER(status) = 'CANCELLED'),
        count(*) FILTER (WHERE UPPER(status) IN ('NO_SHOW', 'SKIPPED'))
    INTO v_appts_total, v_appts_done, v_appts_cancel, v_appts_noshow
    FROM public.appointments
    WHERE clinic_id = p_clinic_id AND appointment_date = v_date AND is_deleted = false;

    SELECT count(*) INTO v_consults
    FROM public.encounters
    WHERE clinic_id = p_clinic_id AND encounter_date = v_date AND is_deleted = false;

    SELECT count(*) INTO v_new_pts
    FROM public.patients
    WHERE clinic_id = p_clinic_id AND (created_at AT TIME ZONE v_tz)::DATE = v_date AND is_deleted = false;

    SELECT COALESCE(SUM(total_amount), 0) INTO v_billed
    FROM public.invoices
    WHERE clinic_id = p_clinic_id AND invoice_date = v_date AND is_deleted = false;

    SELECT
        COALESCE(SUM(amount), 0),
        COALESCE(SUM(CASE WHEN lower(payment_method) LIKE '%cash%' THEN amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN lower(payment_method) LIKE '%upi%' THEN amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN lower(payment_method) LIKE '%card%' THEN amount ELSE 0 END), 0)
    INTO v_collected, v_cash, v_upi, v_card
    FROM public.payments
    WHERE clinic_id = p_clinic_id AND payment_date = v_date AND is_deleted = false;

    SELECT COALESCE(SUM(balance_amount), 0), count(*) FILTER (WHERE COALESCE(due_date, invoice_date) < v_date)
    INTO v_pending, v_overdue_cnt
    FROM public.invoices
    WHERE clinic_id = p_clinic_id AND balance_amount > 0 AND status NOT IN ('PAID', 'CANCELLED') AND is_deleted = false;

    SELECT count(*) INTO v_low_stock
    FROM (
        SELECT m.id
        FROM public.medicines m
        LEFT JOIN public.inventory_batches b ON b.medicine_id = m.id AND b.is_deleted = false AND b.expiry_date >= v_date
        WHERE m.clinic_id = p_clinic_id AND m.is_deleted = false AND m.is_active = true
        GROUP BY m.id, m.reorder_level
        HAVING COALESCE(SUM(b.current_stock), 0) <= COALESCE(m.reorder_level, 10)
    ) s;

    SELECT count(*) INTO v_expiring
    FROM public.inventory_batches
    WHERE clinic_id = p_clinic_id AND is_deleted = false AND current_stock > 0 AND expiry_date <= v_date + 30;

    SELECT
        count(*) FILTER (WHERE (last_message_at AT TIME ZONE v_tz)::DATE = v_date),
        count(*) FILTER (WHERE status = 'HUMAN_REQUIRED')
    INTO v_wa_convs, v_handoffs
    FROM public.whatsapp_conversations
    WHERE clinic_id = p_clinic_id AND is_deleted = false;

    SELECT ROUND(AVG(rating)::numeric, 2)::FLOAT, count(*)
    INTO v_fb_avg, v_fb_cnt
    FROM public.patient_feedback
    WHERE clinic_id = p_clinic_id AND is_deleted = false AND rating IS NOT NULL
      AND (submitted_at AT TIME ZONE v_tz)::DATE = v_date;

    INSERT INTO public.daily_owner_reports (
        clinic_id, report_date, timezone,
        appointments_total, appointments_completed, appointments_cancelled, appointments_no_show,
        consultations_count, new_patients_count,
        total_billed, total_collected, cash_collected, upi_collected, card_collected,
        pending_payments_total, overdue_invoices_count,
        low_stock_count, expiring_batches_count,
        whatsapp_conversations_count, human_handoffs_count,
        feedback_avg_rating, feedback_count,
        summary_json, generated_at
    )
    VALUES (
        p_clinic_id, v_date, v_tz,
        v_appts_total, v_appts_done, v_appts_cancel, v_appts_noshow,
        v_consults, v_new_pts,
        v_billed, v_collected, v_cash, v_upi, v_card,
        v_pending, v_overdue_cnt,
        v_low_stock, v_expiring,
        v_wa_convs, v_handoffs,
        v_fb_avg, v_fb_cnt,
        jsonb_build_object(
            'report_date', v_date::TEXT,
            'timezone', v_tz,
            'appointments_total', v_appts_total,
            'appointments_completed', v_appts_done,
            'consultations_count', v_consults,
            'total_collected', v_collected,
            'pending_payments_total', v_pending,
            'overdue_invoices_count', v_overdue_cnt,
            'low_stock_count', v_low_stock,
            'expiring_batches_count', v_expiring
        ),
        now()
    )
    ON CONFLICT (clinic_id, report_date) WHERE is_deleted = false
    DO UPDATE SET
        timezone = EXCLUDED.timezone,
        appointments_total = EXCLUDED.appointments_total,
        appointments_completed = EXCLUDED.appointments_completed,
        appointments_cancelled = EXCLUDED.appointments_cancelled,
        appointments_no_show = EXCLUDED.appointments_no_show,
        consultations_count = EXCLUDED.consultations_count,
        new_patients_count = EXCLUDED.new_patients_count,
        total_billed = EXCLUDED.total_billed,
        total_collected = EXCLUDED.total_collected,
        cash_collected = EXCLUDED.cash_collected,
        upi_collected = EXCLUDED.upi_collected,
        card_collected = EXCLUDED.card_collected,
        pending_payments_total = EXCLUDED.pending_payments_total,
        overdue_invoices_count = EXCLUDED.overdue_invoices_count,
        low_stock_count = EXCLUDED.low_stock_count,
        expiring_batches_count = EXCLUDED.expiring_batches_count,
        whatsapp_conversations_count = EXCLUDED.whatsapp_conversations_count,
        human_handoffs_count = EXCLUDED.human_handoffs_count,
        feedback_avg_rating = EXCLUDED.feedback_avg_rating,
        feedback_count = EXCLUDED.feedback_count,
        summary_json = EXCLUDED.summary_json,
        generated_at = now()
    RETURNING * INTO v_report;

    RETURN to_jsonb(v_report);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_or_generate_daily_owner_report(p_date DATE DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
BEGIN
    IF v_clinic_id IS NULL OR NOT (public.has_role('ADMIN') OR public.has_role('DOCTOR') OR public.has_permission('reports:read')) THEN
        RAISE EXCEPTION 'Unauthorized to view daily owner report' USING ERRCODE = '42501';
    END IF;
    RETURN public.generate_daily_owner_report(v_clinic_id, p_date);
END;
$$;

-- Invoice Settlement Guard: auto-cancel overdue reminders immediately when invoice settles
CREATE OR REPLACE FUNCTION public.trg_invoices_cancel_overdue_automation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF COALESCE(NEW.balance_amount, 0) <= 0 OR UPPER(COALESCE(NEW.status, '')) IN ('PAID', 'CANCELLED') THEN
        UPDATE public.automation_jobs
        SET status = 'CANCELLED',
            last_error = 'Cancelled automatically after invoice settlement',
            updated_at = now()
        WHERE clinic_id = NEW.clinic_id
          AND event_type = 'payment.overdue'
          AND entity_id = NEW.id
          AND status IN ('PENDING', 'FAILED')
          AND is_deleted = false;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_invoices_overdue_cleanup ON public.invoices;
CREATE TRIGGER trg_invoices_overdue_cleanup
    AFTER UPDATE OF balance_amount, status ON public.invoices
    FOR EACH ROW EXECUTE FUNCTION public.trg_invoices_cancel_overdue_automation();

-- 7. Scheduled Automation Sweep (Follow-ups Due, Overdue Invoices, Inventory Alerts, Daily Reports)
CREATE OR REPLACE FUNCTION public.run_scheduled_automation_sweeps()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic RECORD;
    v_today DATE;
    v_now_hm TEXT;
    v_tz TEXT;
    v_followup_cnt INT := 0;
    v_overdue_cnt INT := 0;
    v_inv_cnt INT := 0;
    v_report_cnt INT := 0;
    v_f RECORD;
    v_inv RECORD;
    v_med RECORD;
    v_bat RECORD;
BEGIN
    -- Keep existing notification_jobs appointment reminders synchronized cleanly
    PERFORM public.enqueue_due_reminders();

    FOR v_clinic IN
        SELECT c.id,
               COALESCE(NULLIF(cs.timezone, ''), 'Asia/Kolkata') AS tz,
               COALESCE(NULLIF(cs.daily_report_time, ''), '21:00') AS report_time,
               COALESCE(cs.payment_overdue_days, 3) AS overdue_days
        FROM public.clinics c
        LEFT JOIN public.clinic_settings cs ON cs.clinic_id = c.id AND cs.is_deleted = false
        WHERE c.is_deleted = false AND c.is_active = true
    LOOP
        v_tz := v_clinic.tz;
        v_today := (now() AT TIME ZONE v_tz)::DATE;
        v_now_hm := to_char(now() AT TIME ZONE v_tz, 'HH24:MI');

        -- A. Due Follow-Ups (Zero Clinical Diagnosis Exposed!)
        FOR v_f IN
            SELECT e.id, e.patient_id, e.follow_up_date, p.full_name, p.phone
            FROM public.encounters e
            JOIN public.patients p ON p.id = e.patient_id AND p.is_deleted = false
            WHERE e.clinic_id = v_clinic.id
              AND e.is_deleted = false
              AND e.follow_up_date = v_today
              AND NOT EXISTS (
                  SELECT 1 FROM public.appointments a2
                  WHERE a2.clinic_id = v_clinic.id
                    AND a2.patient_id = e.patient_id
                    AND a2.appointment_date >= e.follow_up_date
                    AND a2.is_deleted = false
                    AND a2.status NOT IN ('CANCELLED', 'NO_SHOW')
              )
        LOOP
            PERFORM public.emit_automation_event(
                v_clinic.id, 'followup.due', 'Encounter', v_f.id, v_f.patient_id,
                jsonb_build_object(
                    'encounter_id', v_f.id,
                    'patient_name', v_f.full_name,
                    'recipient_phone', v_f.phone,
                    'due_date', v_f.follow_up_date::TEXT
                ),
                format('followup_due:%s:%s', v_f.id, v_today::TEXT)
            );
            v_followup_cnt := v_followup_cnt + 1;
        END LOOP;

        -- B. Overdue Pending Payment Alerts
        FOR v_inv IN
            SELECT inv.id, inv.patient_id, inv.invoice_number, inv.balance_amount,
                   COALESCE(inv.due_date, inv.invoice_date) AS effective_due_date,
                   p.full_name, p.phone
            FROM public.invoices inv
            JOIN public.patients p ON p.id = inv.patient_id AND p.is_deleted = false
            WHERE inv.clinic_id = v_clinic.id
              AND inv.is_deleted = false
              AND inv.balance_amount > 0
              AND UPPER(inv.status) IN ('UNPAID', 'PENDING', 'PARTIAL', 'PARTIALLY_PAID')
              AND COALESCE(inv.due_date, inv.invoice_date) <= (v_today - GREATEST(v_clinic.overdue_days, 1))
        LOOP
            PERFORM public.emit_automation_event(
                v_clinic.id, 'payment.overdue', 'Invoice', v_inv.id, v_inv.patient_id,
                jsonb_build_object(
                    'invoice_id', v_inv.id,
                    'invoice_number', v_inv.invoice_number,
                    'balance_amount', v_inv.balance_amount,
                    'due_date', v_inv.effective_due_date::TEXT,
                    'patient_name', v_inv.full_name,
                    'recipient_phone', v_inv.phone
                ),
                format('overdue_invoice:%s:%s', v_inv.id, v_today::TEXT)
            );
            v_overdue_cnt := v_overdue_cnt + 1;
        END LOOP;

        -- C. Inventory Low Stock
        FOR v_med IN
            SELECT m.id, m.name, m.reorder_level, COALESCE(SUM(b.current_stock), 0)::INT AS current_stock
            FROM public.medicines m
            LEFT JOIN public.inventory_batches b
              ON b.medicine_id = m.id AND b.is_deleted = false AND b.expiry_date >= v_today
            WHERE m.clinic_id = v_clinic.id AND m.is_deleted = false AND m.is_active = true
            GROUP BY m.id, m.name, m.reorder_level
            HAVING COALESCE(SUM(b.current_stock), 0) <= COALESCE(m.reorder_level, 10)
        LOOP
            PERFORM public.emit_automation_event(
                v_clinic.id, 'inventory.low_stock', 'Medicine', v_med.id, NULL,
                jsonb_build_object(
                    'medicine_id', v_med.id,
                    'medicine_name', v_med.name,
                    'current_stock', v_med.current_stock,
                    'reorder_level', COALESCE(v_med.reorder_level, 10)
                ),
                format('low_stock:%s:%s', v_med.id, v_today::TEXT)
            );
            v_inv_cnt := v_inv_cnt + 1;
        END LOOP;

        -- D. Inventory Expiry Alerts (Expired, <= 7d, <= 30d)
        FOR v_bat IN
            SELECT b.id, b.medicine_id, b.batch_number, b.expiry_date, b.current_stock, m.name AS medicine_name,
                   CASE
                       WHEN b.expiry_date < v_today THEN 'EXPIRED'
                       WHEN b.expiry_date <= v_today + 7 THEN 'EXPIRING_7D'
                       ELSE 'EXPIRING_30D'
                   END AS bucket
            FROM public.inventory_batches b
            JOIN public.medicines m ON m.id = b.medicine_id
            WHERE b.clinic_id = v_clinic.id
              AND b.is_deleted = false
              AND b.current_stock > 0
              AND b.expiry_date <= v_today + 30
        LOOP
            PERFORM public.emit_automation_event(
                v_clinic.id, 'inventory.expiring', 'InventoryBatch', v_bat.id, NULL,
                jsonb_build_object(
                    'batch_id', v_bat.id,
                    'medicine_id', v_bat.medicine_id,
                    'medicine_name', v_bat.medicine_name,
                    'batch_number', v_bat.batch_number,
                    'expiry_date', v_bat.expiry_date::TEXT,
                    'current_stock', v_bat.current_stock,
                    'severity', v_bat.bucket
                ),
                format('expiring:%s:%s:%s', v_bat.id, v_bat.bucket, v_today::TEXT)
            );
            v_inv_cnt := v_inv_cnt + 1;
        END LOOP;

        -- E. Daily Clinic Owner Report (after configured clinic closing time)
        IF v_now_hm >= v_clinic.report_time THEN
            PERFORM public.generate_daily_owner_report(v_clinic.id, v_today);
            PERFORM public.emit_automation_event(
                v_clinic.id, 'report.daily_owner_due', 'DailyOwnerReport', NULL, NULL,
                jsonb_build_object('report_date', v_today::TEXT, 'timezone', v_tz),
                format('owner_report:%s:%s', v_clinic.id, v_today::TEXT)
            );
            v_report_cnt := v_report_cnt + 1;
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'followup_due_events', v_followup_cnt,
        'overdue_invoice_events', v_overdue_cnt,
        'inventory_events', v_inv_cnt,
        'owner_report_events', v_report_cnt
    );
END;
$$;

-- Upgrade dispatch_reminders_via_cron cleanly to include scheduled automation sweeps
CREATE OR REPLACE FUNCTION public.dispatch_reminders_via_cron()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, net, vault
AS $$
DECLARE
    v_cron_secret TEXT;
BEGIN
    PERFORM public.run_scheduled_automation_sweeps();

    SELECT decrypted_secret INTO v_cron_secret
    FROM vault.decrypted_secrets
    WHERE name = 'REMINDER_CRON_SECRET'
    LIMIT 1;

    IF v_cron_secret IS NOT NULL AND length(v_cron_secret) >= 16 THEN
        PERFORM net.http_post(
            url := 'https://msylaywmeypgontlbfne.supabase.co/functions/v1/reminder-worker',
            headers := jsonb_build_object(
                'Content-Type', 'application/json',
                'x-cliniq-cron-secret', v_cron_secret
            ),
            body := '{"action":"cron_tick"}'::jsonb
        );
    END IF;
END;
$$;

-- 8. Security Grants (least-privilege strict locking)
REVOKE ALL ON FUNCTION public.get_or_create_checkin_token_service(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_or_create_checkin_token_service(UUID, UUID) TO service_role;

REVOKE ALL ON FUNCTION public.get_digital_checkin_context(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_digital_checkin_context(TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.complete_digital_checkin(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_digital_checkin(TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.get_or_create_feedback_invite(UUID, UUID, UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_or_create_feedback_invite(UUID, UUID, UUID, UUID, UUID) TO service_role;

REVOKE ALL ON FUNCTION public.get_feedback_context(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_feedback_context(TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.submit_patient_feedback(TEXT, INT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_patient_feedback(TEXT, INT, TEXT, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.generate_daily_owner_report(UUID, DATE) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_daily_owner_report(UUID, DATE) TO service_role;

REVOKE ALL ON FUNCTION public.run_scheduled_automation_sweeps() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_scheduled_automation_sweeps() TO service_role;

-- Authenticated clinic staff RPCs
REVOKE ALL ON FUNCTION public.get_smart_waiting_queue(DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_smart_waiting_queue(DATE) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.create_appointment_checkin_token(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_appointment_checkin_token(UUID) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.adjust_inventory_batch_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.adjust_inventory_batch_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.create_purchase_order_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_purchase_order_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_or_generate_daily_owner_report(DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_or_generate_daily_owner_report(DATE) TO authenticated, service_role;

DO $$
DECLARE
    v_tbl TEXT;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        FOREACH v_tbl IN ARRAY ARRAY['patient_checkin_tokens', 'patient_feedback', 'inventory_transactions', 'purchase_orders', 'daily_owner_reports'] LOOP
            IF NOT EXISTS (
                SELECT 1 FROM pg_publication_tables
                WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = v_tbl
            ) THEN
                EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
            END IF;
        END LOOP;
    END IF;
END $$;

-- Update central schema metadata marker cleanly
UPDATE public.saas_clinic_registry
SET database_schema_version = '0021'
WHERE clinic_slug = 'cliniq-pilot';
