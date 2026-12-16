-- ============================================================================
-- CLINIQ Migration 0006: Atomic Prescription RPC & Doctor Settings Permissions
-- Allows Doctors (and Admins) to manage clinic settings/rooms/schedules/templates
-- while strictly preserving Receptionist vs Doctor separation & data privacy.
-- Also provides atomic `create_prescription_atomic` for standalone Rx creation.
-- ============================================================================

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'clinics' AND policyname = 'clinics_doctor_update') THEN
        CREATE POLICY clinics_doctor_update ON public.clinics
            FOR UPDATE TO authenticated
            USING (id = public.get_my_clinic_id() AND public.has_role('DOCTOR'))
            WITH CHECK (id = public.get_my_clinic_id() AND public.has_role('DOCTOR'));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'clinic_settings' AND policyname = 'clinic_settings_doctor_all') THEN
        CREATE POLICY clinic_settings_doctor_all ON public.clinic_settings
            FOR ALL TO authenticated
            USING (clinic_id = public.get_my_clinic_id() AND public.has_role('DOCTOR'))
            WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_role('DOCTOR'));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'doctors' AND policyname = 'doctors_doctor_all') THEN
        CREATE POLICY doctors_doctor_all ON public.doctors
            FOR ALL TO authenticated
            USING (clinic_id = public.get_my_clinic_id() AND public.has_role('DOCTOR'))
            WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_role('DOCTOR'));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'rooms' AND policyname = 'rooms_doctor_all') THEN
        CREATE POLICY rooms_doctor_all ON public.rooms
            FOR ALL TO authenticated
            USING (clinic_id = public.get_my_clinic_id() AND public.has_role('DOCTOR'))
            WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_role('DOCTOR'));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'doctor_schedules' AND policyname = 'schedules_doctor_all') THEN
        CREATE POLICY schedules_doctor_all ON public.doctor_schedules
            FOR ALL TO authenticated
            USING (clinic_id = public.get_my_clinic_id() AND public.has_role('DOCTOR'))
            WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_role('DOCTOR'));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'clinic_holidays' AND policyname = 'holidays_doctor_all') THEN
        CREATE POLICY holidays_doctor_all ON public.clinic_holidays
            FOR ALL TO authenticated
            USING (clinic_id = public.get_my_clinic_id() AND public.has_role('DOCTOR'))
            WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_role('DOCTOR'));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'whatsapp_ai_configs' AND policyname = 'wa_ai_cfg_doctor_admin') THEN
        CREATE POLICY wa_ai_cfg_doctor_admin ON public.whatsapp_ai_configs
            FOR UPDATE TO authenticated
            USING (clinic_id = public.get_my_clinic_id() AND public.has_role('DOCTOR'))
            WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_role('DOCTOR'));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'whatsapp_message_templates' AND policyname = 'wa_msg_tmpls_doctor') THEN
        CREATE POLICY wa_msg_tmpls_doctor ON public.whatsapp_message_templates
            FOR ALL TO authenticated
            USING (clinic_id = public.get_my_clinic_id() AND public.has_role('DOCTOR'))
            WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_role('DOCTOR'));
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'notification_jobs' AND policyname = 'notif_jobs_auth_insert') THEN
        CREATE POLICY notif_jobs_auth_insert ON public.notification_jobs
            FOR INSERT TO authenticated
            WITH CHECK (
                clinic_id = public.get_my_clinic_id()
                AND public.has_any_permission(ARRAY['appointments:write', 'emr:write', 'admin:all'])
            );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'whatsapp_messages' AND policyname = 'wa_msgs_staff_insert') THEN
        CREATE POLICY wa_msgs_staff_insert ON public.whatsapp_messages
            FOR INSERT TO authenticated
            WITH CHECK (
                clinic_id = public.get_my_clinic_id()
                AND public.has_any_permission(ARRAY['appointments:write', 'emr:write', 'admin:all'])
            );
    END IF;
END $$;

CREATE OR REPLACE FUNCTION public.create_prescription_atomic(p_payload JSONB)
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
    v_rx_prefix TEXT;
    v_year TEXT := to_char(CURRENT_DATE, 'YYYY');
    v_rx_no TEXT;
    v_rx RECORD;
    v_item JSONB;
    v_follow_days INT := GREATEST(COALESCE(NULLIF(p_payload->>'follow_up_days', '')::INT, 14), 0);
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_permission('prescriptions:write') THEN
        RAISE EXCEPTION 'Unauthorized: only doctors may create prescriptions' USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.patients WHERE id = v_patient_id AND clinic_id = v_clinic_id AND is_deleted = false) THEN
        RAISE EXCEPTION 'Patient not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_doctor_id IS NULL THEN
        SELECT id INTO v_doctor_id FROM public.doctors WHERE clinic_id = v_clinic_id AND is_active = true AND is_deleted = false LIMIT 1;
    END IF;

    SELECT COALESCE(prescription_prefix, 'RX-') INTO v_rx_prefix FROM public.clinic_settings WHERE clinic_id = v_clinic_id LIMIT 1;
    v_rx_no := public.next_clinic_code(v_clinic_id, 'RX_' || v_year, COALESCE(v_rx_prefix, 'RX-') || v_year || '-', 4);

    INSERT INTO public.prescriptions (
        clinic_id, patient_id, doctor_id, encounter_id, prescription_number,
        prescription_date, diagnosis_summary, general_advice, investigations_advised,
        follow_up_days, storage_bucket, storage_path
    )
    VALUES (
        v_clinic_id, v_patient_id, v_doctor_id,
        NULLIF(p_payload->>'encounter_id', '')::UUID,
        v_rx_no,
        COALESCE(NULLIF(p_payload->>'prescription_date', '')::DATE, CURRENT_DATE),
        NULLIF(p_payload->>'diagnosis_summary', ''),
        NULLIF(p_payload->>'general_advice', ''),
        NULLIF(p_payload->>'investigations_advised', ''),
        v_follow_days,
        'cliniq-documents',
        format('clinic/patients/%s/prescriptions/%s.pdf', v_patient_id, v_rx_no)
    )
    RETURNING * INTO v_rx;

    FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'items', '[]'::JSONB)) LOOP
        INSERT INTO public.prescription_items (
            clinic_id, prescription_id, medicine_name, brand_name, dosage_form,
            strength, frequency, timing, duration, quantity, instructions
        )
        VALUES (
            v_clinic_id, v_rx.id,
            COALESCE(v_item->>'medicine_name', v_item->>'name', 'Medicine'),
            v_item->>'brand_name',
            COALESCE(v_item->>'dosage_form', v_item->>'form', 'Topical'),
            NULLIF(v_item->>'strength', ''),
            COALESCE(v_item->>'frequency', 'Once daily'),
            NULLIF(v_item->>'timing', ''),
            COALESCE(v_item->>'duration', '14 days'),
            NULLIF(v_item->>'quantity', ''),
            NULLIF(v_item->>'instructions', '')
        );
    END LOOP;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (v_clinic_id, v_user_id, 'CREATE_PRESCRIPTION', 'Prescription', v_rx.id::TEXT,
            format('Issued prescription %s for patient %s', v_rx_no, v_patient_id));

    RETURN to_jsonb(v_rx);
END;
$$;
