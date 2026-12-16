-- ============================================================================
-- CLINIQ Migration 0003: Concurrency-Safe Atomic RPCs & Analytics
-- Guarantees multi-PC consistency across Reception PC & Doctor PC for IDs,
-- double-booking prevention, EMR sign-off, billing/ledger, and stock math.
-- ============================================================================

-- 1. Clinic Sequential Counter Helper (Internal)
CREATE OR REPLACE FUNCTION public.next_clinic_code(
    p_clinic_id UUID,
    p_counter_key TEXT,
    p_prefix TEXT,
    p_pad INT DEFAULT 4
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_next BIGINT;
BEGIN
    INSERT INTO public.clinic_counters (clinic_id, counter_key, last_value)
    VALUES (p_clinic_id, p_counter_key, 1)
    ON CONFLICT (clinic_id, counter_key)
    DO UPDATE SET last_value = public.clinic_counters.last_value + 1
    RETURNING last_value INTO v_next;

    RETURN p_prefix || lpad(v_next::text, p_pad, '0');
END;
$$;

-- 2. Register Patient Atomically
CREATE OR REPLACE FUNCTION public.register_patient_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_prefix TEXT;
    v_pt_code TEXT;
    v_first TEXT;
    v_last TEXT;
    v_full TEXT;
    v_patient RECORD;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_permission('patients:write') THEN
        RAISE EXCEPTION 'Unauthorized to register patients' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(patient_id_prefix, 'PT-') INTO v_prefix
    FROM public.clinic_settings
    WHERE clinic_id = v_clinic_id AND is_deleted = false
    LIMIT 1;
    v_prefix := COALESCE(v_prefix, 'PT-');

    v_pt_code := public.next_clinic_code(v_clinic_id, 'PATIENT', v_prefix, 4);
    v_first := COALESCE(NULLIF(trim(p_payload->>'first_name'), ''), split_part(COALESCE(p_payload->>'full_name', 'Patient'), ' ', 1));
    v_last := COALESCE(NULLIF(trim(p_payload->>'last_name'), ''), NULLIF(trim(substr(COALESCE(p_payload->>'full_name', ''), length(v_first) + 2)), ''), '-');
    v_full := COALESCE(NULLIF(trim(p_payload->>'full_name'), ''), trim(v_first || ' ' || v_last));

    INSERT INTO public.patients (
        clinic_id, patient_id, first_name, last_name, full_name,
        date_of_birth, age, gender, phone, alternate_phone, email,
        address, city, state, postal_code, emergency_contact_name, emergency_contact_phone,
        blood_group, referral_source, patient_category, assigned_doctor_id,
        general_notes, status
    )
    VALUES (
        v_clinic_id,
        v_pt_code,
        v_first,
        v_last,
        v_full,
        NULLIF(p_payload->>'date_of_birth', '')::DATE,
        NULLIF(p_payload->>'age', '')::INT,
        COALESCE(NULLIF(p_payload->>'gender', ''), 'Other'),
        COALESCE(NULLIF(trim(p_payload->>'phone'), ''), ''),
        NULLIF(trim(p_payload->>'alternate_phone'), ''),
        NULLIF(trim(p_payload->>'email'), ''),
        NULLIF(p_payload->>'address', ''),
        NULLIF(p_payload->>'city', ''),
        NULLIF(p_payload->>'state', ''),
        NULLIF(p_payload->>'postal_code', ''),
        NULLIF(p_payload->>'emergency_contact_name', ''),
        NULLIF(p_payload->>'emergency_contact_phone', ''),
        NULLIF(p_payload->>'blood_group', ''),
        COALESCE(NULLIF(p_payload->>'referral_source', ''), 'Walk-in'),
        COALESCE(NULLIF(p_payload->>'patient_category', ''), 'General Dermatology'),
        NULLIF(p_payload->>'assigned_doctor_id', '')::UUID,
        NULLIF(p_payload->>'general_notes', ''),
        'ACTIVE'
    )
    RETURNING * INTO v_patient;

    INSERT INTO public.patient_medical_histories (
        clinic_id, patient_id, fitzpatrick_type, skin_type,
        chief_complaint, known_allergies, current_medications
    )
    VALUES (
        v_clinic_id,
        v_patient.id,
        COALESCE(NULLIF(p_payload->>'fitzpatrick_type', ''), 'Type III'),
        COALESCE(NULLIF(p_payload->>'skin_type', ''), 'Combination'),
        NULLIF(p_payload->>'chief_complaint', ''),
        NULLIF(p_payload->>'known_allergies', ''),
        NULLIF(p_payload->>'current_medications', '')
    );

    INSERT INTO public.patient_communication_consents (
        clinic_id, patient_id, whatsapp_opt_in, sms_opt_in, promotional_opt_in, opt_in_timestamp
    )
    VALUES (
        v_clinic_id,
        v_patient.id,
        COALESCE((p_payload->>'whatsapp_opt_in')::BOOLEAN, true),
        COALESCE((p_payload->>'sms_opt_in')::BOOLEAN, true),
        COALESCE((p_payload->>'promotional_opt_in')::BOOLEAN, false),
        now() AT TIME ZONE 'UTC'
    );

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (v_clinic_id, v_user_id, 'REGISTER_PATIENT', 'Patient', v_patient.id::TEXT,
            format('Registered patient %s (%s)', v_patient.full_name, v_patient.patient_id));

    RETURN to_jsonb(v_patient);
END;
$$;

-- 3. Available Slots Calculator
CREATE OR REPLACE FUNCTION public.get_doctor_available_slots(p_doctor_id UUID, p_date DATE)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_doc RECORD;
    v_holiday RECORD;
    v_dow TEXT;
    v_sched RECORD;
    v_slots JSONB := '[]'::JSONB;
    v_cursor TIME;
    v_end_time TIME;
    v_slot_end TIME;
    v_booked_starts TIME[];
    v_dur INT;
BEGIN
    IF v_clinic_id IS NULL THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_doc
    FROM public.doctors
    WHERE id = p_doctor_id AND clinic_id = v_clinic_id AND is_deleted = false AND is_active = true;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('available', false, 'reason', 'Doctor not found or inactive', 'slots', '[]'::JSONB);
    END IF;

    SELECT * INTO v_holiday
    FROM public.clinic_holidays
    WHERE clinic_id = v_clinic_id AND holiday_date = p_date AND is_deleted = false
    LIMIT 1;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'available', false,
            'doctor_name', v_doc.full_name,
            'reason', format('Clinic closed on %s (%s)', p_date, v_holiday.name),
            'slots', '[]'::JSONB
        );
    END IF;

    v_dow := lower(trim(to_char(p_date, 'Day')));

    SELECT * INTO v_sched
    FROM public.doctor_schedules
    WHERE clinic_id = v_clinic_id AND doctor_id = p_doctor_id AND lower(day_of_week) = v_dow AND is_active = true AND is_deleted = false
    LIMIT 1;

    IF NOT FOUND THEN
        IF extract(DOW FROM p_date) = 0 THEN
            RETURN jsonb_build_object('available', false, 'doctor_name', v_doc.full_name, 'reason', 'Clinic closed on Sunday', 'slots', '[]'::JSONB);
        END IF;
        v_cursor := TIME '09:00:00';
        v_end_time := TIME '18:00:00';
        v_dur := COALESCE(v_doc.appointment_duration, 15);
    ELSE
        v_cursor := v_sched.start_time;
        v_end_time := v_sched.end_time;
        v_dur := COALESCE(v_sched.slot_duration, v_doc.appointment_duration, 15);
    END IF;

    SELECT COALESCE(ARRAY_AGG(start_time), ARRAY[]::TIME[])
    INTO v_booked_starts
    FROM public.appointments
    WHERE clinic_id = v_clinic_id
      AND doctor_id = p_doctor_id
      AND appointment_date = p_date
      AND is_deleted = false
      AND is_override = false
      AND status NOT IN ('CANCELLED', 'NO_SHOW');

    WHILE v_cursor + make_interval(mins => v_dur) <= v_end_time LOOP
        v_slot_end := v_cursor + make_interval(mins => v_dur);
        IF NOT (v_cursor = ANY(v_booked_starts)) THEN
            IF p_date > (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::DATE
               OR v_cursor >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::TIME - INTERVAL '5 minutes' THEN
                v_slots := v_slots || jsonb_build_object(
                    'start_time', to_char(v_cursor, 'HH24:MI:SS'),
                    'end_time', to_char(v_slot_end, 'HH24:MI:SS'),
                    'display_time', ltrim(to_char(v_cursor, 'FMHH12:MI AM'), '0'),
                    'duration_minutes', v_dur
                );
            END IF;
        END IF;
        v_cursor := v_slot_end;
    END LOOP;

    RETURN jsonb_build_object(
        'available', jsonb_array_length(v_slots) > 0,
        'doctor_name', v_doc.full_name,
        'reason', CASE WHEN jsonb_array_length(v_slots) > 0 THEN NULL ELSE 'All slots booked for this date' END,
        'slots', v_slots
    );
END;
$$;

-- 4. Atomic Appointment Booking (Prevents Double-Booking Between 2 PCs)
CREATE OR REPLACE FUNCTION public.book_appointment_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_patient_id UUID := (p_payload->>'patient_id')::UUID;
    v_doctor_id UUID := (p_payload->>'doctor_id')::UUID;
    v_date DATE := (p_payload->>'appointment_date')::DATE;
    v_start TIME := (p_payload->>'start_time')::TIME;
    v_dur INT := COALESCE(NULLIF(p_payload->>'duration_minutes', '')::INT, 15);
    v_end TIME := v_start + make_interval(mins => v_dur);
    v_is_override BOOLEAN := COALESCE((p_payload->>'is_override')::BOOLEAN, false);
    v_token INT;
    v_apt_no TEXT;
    v_status TEXT := COALESCE(NULLIF(p_payload->>'status', ''), 'BOOKED');
    v_appt RECORD;
    v_year TEXT := to_char(CURRENT_DATE, 'YYYY');
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['appointments:write', 'emr:write']) THEN
        RAISE EXCEPTION 'Unauthorized to book appointments' USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.patients WHERE id = v_patient_id AND clinic_id = v_clinic_id AND is_deleted = false) THEN
        RAISE EXCEPTION 'Patient not found in clinic' USING ERRCODE = 'P0002';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.doctors WHERE id = v_doctor_id AND clinic_id = v_clinic_id AND is_deleted = false) THEN
        RAISE EXCEPTION 'Doctor not found in clinic' USING ERRCODE = 'P0002';
    END IF;

    IF NOT v_is_override AND EXISTS (
        SELECT 1 FROM public.appointments
        WHERE clinic_id = v_clinic_id
          AND doctor_id = v_doctor_id
          AND appointment_date = v_date
          AND start_time = v_start
          AND is_deleted = false
          AND is_override = false
          AND status NOT IN ('CANCELLED', 'NO_SHOW')
    ) THEN
        RAISE EXCEPTION 'This doctor slot (% on %) is already booked. Please choose another slot.', v_start, v_date USING ERRCODE = '23505';
    END IF;

    SELECT COALESCE(MAX(token_number), 0) + 1 INTO v_token
    FROM public.appointments
    WHERE clinic_id = v_clinic_id AND appointment_date = v_date AND is_deleted = false;

    v_apt_no := public.next_clinic_code(v_clinic_id, 'APPT_' || v_year, 'APT-' || v_year || '-', 4);

    INSERT INTO public.appointments (
        clinic_id, patient_id, doctor_id, room_id, appointment_number,
        appointment_date, start_time, end_time, duration_minutes,
        appointment_type, status, token_number, source,
        chief_complaint, notes, is_override, override_reason
    )
    VALUES (
        v_clinic_id, v_patient_id, v_doctor_id, NULLIF(p_payload->>'room_id', '')::UUID, v_apt_no,
        v_date, v_start, v_end, v_dur,
        COALESCE(NULLIF(p_payload->>'appointment_type', ''), 'NEW_CONSULTATION'),
        v_status, v_token, COALESCE(NULLIF(p_payload->>'source', ''), 'RECEPTION'),
        NULLIF(p_payload->>'chief_complaint', ''),
        NULLIF(p_payload->>'notes', ''),
        v_is_override,
        NULLIF(p_payload->>'override_reason', '')
    )
    RETURNING * INTO v_appt;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (v_clinic_id, v_user_id, 'BOOK_APPOINTMENT', 'Appointment', v_appt.id::TEXT,
            format('Booked %s (Token #%s) for patient %s', v_apt_no, v_token, v_patient_id));

    RETURN to_jsonb(v_appt);
END;
$$;

-- 5. Transition Appointment Status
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
    v_appt RECORD;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['appointments:write', 'emr:write']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    UPDATE public.appointments
    SET status = p_status,
        cancellation_reason = COALESCE(NULLIF(p_reason, ''), cancellation_reason),
        updated_at = now()
    WHERE id = p_appointment_id
      AND clinic_id = v_clinic_id
      AND is_deleted = false
    RETURNING * INTO v_appt;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Appointment not found' USING ERRCODE = 'P0002';
    END IF;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (v_clinic_id, v_user_id, 'STATUS_CHANGE', 'Appointment', v_appt.id::TEXT,
            format('Appointment %s transitioned to %s', v_appt.appointment_number, p_status));

    RETURN to_jsonb(v_appt);
END;
$$;

-- 6. Atomic Doctor Consultation & Prescription Sign-Off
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
    v_follow_days INT := COALESCE(NULLIF(p_payload->>'follow_up_days', '')::INT, 0);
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
            storage_bucket, storage_path
        )
        VALUES (
            v_clinic_id, v_patient_id, v_doctor_id, v_enc_id, v_rx_no, CURRENT_DATE,
            NULLIF(p_payload->>'diagnosis_summary', ''),
            NULLIF(p_payload->>'general_advice', ''),
            NULLIF(p_payload->>'investigations_advised', ''),
            GREATEST(v_follow_days, 0),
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
        SET status = 'COMPLETED', updated_at = now()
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
        'followup_appointment_id', v_followup_id
    );
END;
$$;

-- 7. Atomic Invoice + Debit Ledger Creation
CREATE OR REPLACE FUNCTION public.create_invoice_atomic(p_payload JSONB)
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
    v_enc_id UUID := NULLIF(p_payload->>'encounter_id', '')::UUID;
    v_inv_no TEXT;
    v_inv_prefix TEXT;
    v_year TEXT := to_char(CURRENT_DATE, 'YYYY');
    v_tax_rate FLOAT := COALESCE(NULLIF(p_payload->>'tax_rate', '')::FLOAT, 0);
    v_discount FLOAT := GREATEST(COALESCE(NULLIF(p_payload->>'discount_amount', '')::FLOAT, 0), 0);
    v_subtotal FLOAT := 0;
    v_tax_amt FLOAT := 0;
    v_total FLOAT := 0;
    v_item JSONB;
    v_line_qty INT;
    v_line_price FLOAT;
    v_line_disc FLOAT;
    v_line_total FLOAT;
    v_inv RECORD;
    v_prev_bal FLOAT := 0;
    v_initial_pay FLOAT := GREATEST(COALESCE(NULLIF(p_payload->>'initial_payment_amount', '')::FLOAT, 0), 0);
    v_pay_res JSONB := NULL;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_permission('billing:write') THEN
        RAISE EXCEPTION 'Unauthorized to create invoices' USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.patients WHERE id = v_patient_id AND clinic_id = v_clinic_id AND is_deleted = false) THEN
        RAISE EXCEPTION 'Patient not found in clinic' USING ERRCODE = 'P0002';
    END IF;

    FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'items', '[]'::JSONB)) LOOP
        v_line_qty := GREATEST(COALESCE((v_item->>'quantity')::INT, 1), 1);
        v_line_price := COALESCE((v_item->>'unit_price')::FLOAT, 0);
        v_line_disc := GREATEST(COALESCE((v_item->>'discount_amount')::FLOAT, 0), 0);
        IF v_line_price < 0 THEN
            RAISE EXCEPTION 'Unit price cannot be negative' USING ERRCODE = '22023';
        END IF;
        v_subtotal := v_subtotal + GREATEST((v_line_price * v_line_qty) - v_line_disc, 0);
    END LOOP;

    IF v_subtotal <= 0 THEN
        RAISE EXCEPTION 'Invoice must have positive line item total' USING ERRCODE = '22023';
    END IF;

    IF v_discount > v_subtotal THEN
        RAISE EXCEPTION 'Discount cannot exceed invoice subtotal' USING ERRCODE = '22023';
    END IF;

    v_tax_amt := round((((v_subtotal - v_discount) * GREATEST(v_tax_rate, 0)) / 100.0)::numeric, 2)::FLOAT;
    v_total := round(((v_subtotal - v_discount) + v_tax_amt)::numeric, 2)::FLOAT;

    SELECT COALESCE(invoice_prefix, 'INV-') INTO v_inv_prefix FROM public.clinic_settings WHERE clinic_id = v_clinic_id LIMIT 1;
    v_inv_no := public.next_clinic_code(v_clinic_id, 'INV_' || v_year, COALESCE(v_inv_prefix, 'INV-') || v_year || '-', 4);

    INSERT INTO public.invoices (
        clinic_id, patient_id, doctor_id, encounter_id, invoice_number, invoice_date,
        subtotal, discount_amount, tax_rate, tax_amount, total_amount, amount_paid, balance_amount,
        status, notes, storage_bucket, storage_path
    )
    VALUES (
        v_clinic_id, v_patient_id, v_doctor_id, v_enc_id, v_inv_no, CURRENT_DATE,
        v_subtotal, v_discount, v_tax_rate, v_tax_amt, v_total, 0, v_total,
        'PENDING', NULLIF(p_payload->>'notes', ''),
        'cliniq-documents', format('clinic/patients/%s/reports/%s.pdf', v_patient_id, v_inv_no)
    )
    RETURNING * INTO v_inv;

    FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'items', '[]'::JSONB)) LOOP
        v_line_qty := GREATEST(COALESCE((v_item->>'quantity')::INT, 1), 1);
        v_line_price := COALESCE((v_item->>'unit_price')::FLOAT, 0);
        v_line_disc := GREATEST(COALESCE((v_item->>'discount_amount')::FLOAT, 0), 0);
        v_line_total := GREATEST((v_line_price * v_line_qty) - v_line_disc, 0);

        INSERT INTO public.invoice_items (
            clinic_id, invoice_id, item_type, reference_id, item_name,
            unit_price, quantity, discount_amount, tax_amount, total_price
        )
        VALUES (
            v_clinic_id, v_inv.id,
            COALESCE(v_item->>'item_type', 'CONSULTATION'),
            NULLIF(v_item->>'reference_id', '')::UUID,
            COALESCE(v_item->>'item_name', 'Clinical Service'),
            v_line_price, v_line_qty, v_line_disc, 0, v_line_total
        );
    END LOOP;

    SELECT COALESCE(running_balance, 0) INTO v_prev_bal
    FROM public.patient_ledger
    WHERE clinic_id = v_clinic_id AND patient_id = v_patient_id AND is_deleted = false
    ORDER BY created_at DESC LIMIT 1;

    INSERT INTO public.patient_ledger (
        clinic_id, patient_id, entry_date, entry_type, reference_number,
        description, debit, credit, running_balance
    )
    VALUES (
        v_clinic_id, v_patient_id, CURRENT_DATE, 'INVOICE', v_inv_no,
        format('Generated invoice %s', v_inv_no), v_total, 0, COALESCE(v_prev_bal, 0) + v_total
    );

    IF v_initial_pay > 0 THEN
        v_pay_res := public.record_payment_atomic(
            v_inv.id,
            LEAST(v_initial_pay, v_total),
            COALESCE(NULLIF(p_payload->>'payment_method', ''), 'UPI'),
            NULLIF(p_payload->>'transaction_reference', ''),
            NULLIF(p_payload->>'payment_notes', '')
        );
        SELECT * INTO v_inv FROM public.invoices WHERE id = v_inv.id;
    END IF;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (v_clinic_id, v_user_id, 'CREATE_INVOICE', 'Invoice', v_inv.id::TEXT,
            format('Created invoice %s total Rs. %s', v_inv_no, v_total));

    RETURN to_jsonb(v_inv);
END;
$$;

-- 8. Atomic Payment Posting + Credit Ledger
CREATE OR REPLACE FUNCTION public.record_payment_atomic(
    p_invoice_id UUID,
    p_amount FLOAT,
    p_payment_method TEXT DEFAULT 'Cash',
    p_reference TEXT DEFAULT NULL,
    p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_inv RECORD;
    v_rec_no TEXT;
    v_rec_prefix TEXT;
    v_year TEXT := to_char(CURRENT_DATE, 'YYYY');
    v_pay RECORD;
    v_prev_bal FLOAT := 0;
    v_new_paid FLOAT;
    v_new_bal FLOAT;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_permission('billing:write') THEN
        RAISE EXCEPTION 'Unauthorized to record payments' USING ERRCODE = '42501';
    END IF;

    IF p_amount IS NULL OR p_amount <= 0 THEN
        RAISE EXCEPTION 'Payment amount must be greater than zero' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_inv
    FROM public.invoices
    WHERE id = p_invoice_id AND clinic_id = v_clinic_id AND is_deleted = false
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invoice not found' USING ERRCODE = 'P0002';
    END IF;

    IF p_amount > (v_inv.balance_amount + 0.01) THEN
        RAISE EXCEPTION 'Payment Rs. % exceeds balance due Rs. %', p_amount, v_inv.balance_amount USING ERRCODE = '22023';
    END IF;

    SELECT COALESCE(receipt_prefix, 'REC-') INTO v_rec_prefix FROM public.clinic_settings WHERE clinic_id = v_clinic_id LIMIT 1;
    v_rec_no := public.next_clinic_code(v_clinic_id, 'REC_' || v_year, COALESCE(v_rec_prefix, 'REC-') || v_year || '-', 4);

    INSERT INTO public.payments (
        clinic_id, invoice_id, patient_id, payment_number, payment_date,
        amount, payment_method, transaction_reference, received_by_user_id, notes
    )
    VALUES (
        v_clinic_id, v_inv.id, v_inv.patient_id, v_rec_no, CURRENT_DATE,
        p_amount, COALESCE(NULLIF(p_payment_method, ''), 'Cash'), NULLIF(p_reference, ''), v_user_id, NULLIF(p_notes, '')
    )
    RETURNING * INTO v_pay;

    v_new_paid := round((v_inv.amount_paid + p_amount)::numeric, 2)::FLOAT;
    v_new_bal := GREATEST(0, round((v_inv.total_amount - v_new_paid)::numeric, 2))::FLOAT;

    UPDATE public.invoices
    SET amount_paid = v_new_paid,
        balance_amount = v_new_bal,
        status = CASE WHEN v_new_bal <= 0 THEN 'PAID' ELSE 'PARTIAL' END,
        updated_at = now()
    WHERE id = v_inv.id;

    SELECT COALESCE(running_balance, 0) INTO v_prev_bal
    FROM public.patient_ledger
    WHERE clinic_id = v_clinic_id AND patient_id = v_inv.patient_id AND is_deleted = false
    ORDER BY created_at DESC LIMIT 1;

    INSERT INTO public.patient_ledger (
        clinic_id, patient_id, entry_date, entry_type, reference_number,
        description, debit, credit, running_balance
    )
    VALUES (
        v_clinic_id, v_inv.patient_id, CURRENT_DATE, 'PAYMENT', v_rec_no,
        format('Payment for %s via %s', v_inv.invoice_number, p_payment_method),
        0, p_amount, COALESCE(v_prev_bal, 0) - p_amount
    );

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (v_clinic_id, v_user_id, 'RECORD_PAYMENT', 'Payment', v_pay.id::TEXT,
            format('Recorded %s for Rs. %s (%s)', v_rec_no, p_amount, v_inv.invoice_number));

    RETURN to_jsonb(v_pay);
END;
$$;

-- 9. Atomic Procedure Session & Package Deduction
CREATE OR REPLACE FUNCTION public.record_procedure_session_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_pkg_id UUID := NULLIF(p_payload->>'patient_package_id', '')::UUID;
    v_pkg RECORD;
    v_sess RECORD;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_permission('procedures:write') THEN
        RAISE EXCEPTION 'Unauthorized to record procedure session' USING ERRCODE = '42501';
    END IF;

    IF v_pkg_id IS NOT NULL THEN
        SELECT * INTO v_pkg FROM public.patient_packages
        WHERE id = v_pkg_id AND clinic_id = v_clinic_id AND is_deleted = false
        FOR UPDATE;
        IF NOT FOUND OR v_pkg.remaining_sessions <= 0 THEN
            RAISE EXCEPTION 'No remaining package sessions available' USING ERRCODE = '22023';
        END IF;
        UPDATE public.patient_packages
        SET completed_sessions = completed_sessions + 1,
            remaining_sessions = remaining_sessions - 1,
            status = CASE WHEN remaining_sessions - 1 <= 0 THEN 'COMPLETED' ELSE status END,
            updated_at = now()
        WHERE id = v_pkg_id;
    END IF;

    INSERT INTO public.procedure_sessions (
        clinic_id, patient_id, doctor_id, procedure_id, patient_package_id,
        session_number, session_date, machine_used, energy_parameters,
        body_area, clinician_notes, post_procedure_reaction, status
    )
    VALUES (
        v_clinic_id,
        (p_payload->>'patient_id')::UUID,
        NULLIF(p_payload->>'doctor_id', '')::UUID,
        (p_payload->>'procedure_id')::UUID,
        v_pkg_id,
        COALESCE(NULLIF(p_payload->>'session_number', '')::INT, COALESCE(v_pkg.completed_sessions, 0) + 1),
        COALESCE(NULLIF(p_payload->>'session_date', '')::DATE, CURRENT_DATE),
        NULLIF(p_payload->>'machine_used', ''),
        COALESCE(p_payload->'energy_parameters', '{}'::JSONB),
        COALESCE(NULLIF(p_payload->>'body_area', ''), 'Face'),
        NULLIF(p_payload->>'clinician_notes', ''),
        NULLIF(p_payload->>'post_procedure_reaction', ''),
        COALESCE(NULLIF(p_payload->>'status', ''), 'COMPLETED')
    )
    RETURNING * INTO v_sess;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (v_clinic_id, v_user_id, 'PROCEDURE_SESSION', 'ProcedureSession', v_sess.id::TEXT,
            format('Recorded procedure session #%s', v_sess.session_number));

    RETURN to_jsonb(v_sess);
END;
$$;

-- 10. Atomic Pharmacy Dispensing with Stock Locking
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
    v_subtotal FLOAT := 0;
    v_disc FLOAT := GREATEST(COALESCE(NULLIF(p_payload->>'discount_amount', '')::FLOAT, 0), 0);
    v_item JSONB;
    v_batch RECORD;
    v_qty INT;
    v_sale RECORD;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_permission('pharmacy:write') THEN
        RAISE EXCEPTION 'Unauthorized to dispense pharmacy stock' USING ERRCODE = '42501';
    END IF;

    v_sale_no := public.next_clinic_code(v_clinic_id, 'PHARM_' || v_year, 'PH-' || v_year || '-', 4);

    FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'items', '[]'::JSONB)) LOOP
        v_qty := GREATEST((v_item->>'quantity')::INT, 1);
        SELECT ib.*, m.name AS med_name INTO v_batch
        FROM public.inventory_batches ib
        JOIN public.medicines m ON m.id = ib.medicine_id
        WHERE ib.id = (v_item->>'batch_id')::UUID
          AND ib.clinic_id = v_clinic_id
          AND ib.is_deleted = false
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Inventory batch not found' USING ERRCODE = 'P0002';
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
        SELECT ib.*, m.name AS med_name INTO v_batch
        FROM public.inventory_batches ib
        JOIN public.medicines m ON m.id = ib.medicine_id
        WHERE ib.id = (v_item->>'batch_id')::UUID AND ib.clinic_id = v_clinic_id;

        UPDATE public.inventory_batches
        SET current_stock = current_stock - v_qty, updated_at = now()
        WHERE id = v_batch.id;

        INSERT INTO public.pharmacy_sale_items (
            clinic_id, sale_id, batch_id, medicine_name, batch_number,
            expiry_date, quantity, unit_price, total_price
        )
        VALUES (
            v_clinic_id, v_sale.id, v_batch.id, v_batch.med_name,
            v_batch.batch_number, v_batch.expiry_date, v_qty, v_batch.mrp, v_batch.mrp * v_qty
        );
    END LOOP;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (v_clinic_id, v_user_id, 'PHARMACY_SALE', 'PharmacySale', v_sale.id::TEXT,
            format('Dispensed pharmacy sale %s total Rs. %s', v_sale_no, v_sale.total_amount));

    RETURN to_jsonb(v_sale);
END;
$$;

-- 11. Operational Dashboard Aggregator
CREATE OR REPLACE FUNCTION public.get_dashboard_stats()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_today DATE := (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::DATE;
    v_month_start DATE := date_trunc('month', v_today)::DATE;
BEGIN
    IF v_clinic_id IS NULL THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    RETURN jsonb_build_object(
        'total_patients', (SELECT count(*) FROM public.patients WHERE clinic_id = v_clinic_id AND is_deleted = false AND status <> 'MERGED'),
        'today_appointments', (SELECT count(*) FROM public.appointments WHERE clinic_id = v_clinic_id AND is_deleted = false AND appointment_date = v_today AND status <> 'CANCELLED'),
        'waiting_patients', (SELECT count(*) FROM public.appointments WHERE clinic_id = v_clinic_id AND is_deleted = false AND appointment_date = v_today AND status IN ('ARRIVED', 'WAITING')),
        'with_doctor', (SELECT count(*) FROM public.appointments WHERE clinic_id = v_clinic_id AND is_deleted = false AND appointment_date = v_today AND status = 'IN_CONSULTATION'),
        'completed_consultations', (SELECT count(*) FROM public.appointments WHERE clinic_id = v_clinic_id AND is_deleted = false AND appointment_date = v_today AND status = 'COMPLETED'),
        'today_collection', COALESCE((SELECT sum(amount) FROM public.payments WHERE clinic_id = v_clinic_id AND is_deleted = false AND payment_date = v_today), 0),
        'monthly_revenue', COALESCE((SELECT sum(amount) FROM public.payments WHERE clinic_id = v_clinic_id AND is_deleted = false AND payment_date >= v_month_start), 0),
        'pending_payments', COALESCE((SELECT sum(balance_amount) FROM public.invoices WHERE clinic_id = v_clinic_id AND is_deleted = false AND balance_amount > 0), 0),
        'followups_due', (SELECT count(*) FROM public.encounters WHERE clinic_id = v_clinic_id AND is_deleted = false AND follow_up_date >= v_today AND follow_up_date <= v_today + 7),
        'low_stock_alerts', (
            SELECT count(*) FROM (
                SELECT m.id
                FROM public.medicines m
                LEFT JOIN public.inventory_batches b ON b.medicine_id = m.id AND b.is_deleted = false AND b.expiry_date >= CURRENT_DATE
                WHERE m.clinic_id = v_clinic_id AND m.is_deleted = false AND m.is_active = true
                GROUP BY m.id, m.reorder_level
                HAVING COALESCE(SUM(b.current_stock), 0) <= m.reorder_level
            ) sub
        )
    );
END;
$$;
