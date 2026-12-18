-- ============================================================================
-- CLINIQ Migration 0027: Phase 6 — AI Medical Scribe, AI No-Show Prediction,
-- Telemedicine Integration (WebRTC Signaled via Realtime) & WhatsApp AI Hooks
-- Features: #19 AI Medical Documentation Assistant, #20 AI No-Show Prediction,
--           #21 Telemedicine Integration, #22 WhatsApp AI Automation Enhancement
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. AI Medical Documentation Drafts (#19)
-- Strictly non-diagnostic assistive scribing; requires explicit patient consent
-- & mandatory clinician review/approval before committing into SOAP / EMR.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_documentation_drafts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
    appointment_id UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
    encounter_id UUID REFERENCES public.encounters(id) ON DELETE SET NULL,
    doctor_id UUID REFERENCES public.doctors(id) ON DELETE SET NULL,
    created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    patient_consent_captured BOOLEAN NOT NULL DEFAULT false,
    consent_timestamp TIMESTAMPTZ,
    recording_mode VARCHAR(30) NOT NULL DEFAULT 'DICTATION',
    transcript_text TEXT NOT NULL,
    medical_terms JSONB NOT NULL DEFAULT '[]'::jsonb,
    draft_subjective TEXT,
    draft_objective TEXT,
    draft_assessment TEXT,
    draft_plan TEXT,
    clinical_summary TEXT,
    ai_model_used VARCHAR(80),
    phi_redacted BOOLEAN NOT NULL DEFAULT true,
    status VARCHAR(30) NOT NULL DEFAULT 'DRAFT',
    approved_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    approved_at TIMESTAMPTZ,
    saved_soap_note_id UUID REFERENCES public.soap_notes(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT chk_ai_doc_consent_before_approve CHECK (
        status <> 'APPROVED_SAVED' OR patient_consent_captured = true
    )
);

CREATE INDEX IF NOT EXISTS idx_ai_doc_drafts_patient
    ON public.ai_documentation_drafts (clinic_id, patient_id, created_at DESC)
    WHERE is_deleted = false;

ALTER TABLE public.ai_documentation_drafts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ai_doc_drafts_select ON public.ai_documentation_drafts;
CREATE POLICY ai_doc_drafts_select ON public.ai_documentation_drafts
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['emr:read', 'emr:write', 'admin:all'])
    );

DROP POLICY IF EXISTS ai_doc_drafts_write ON public.ai_documentation_drafts;
CREATE POLICY ai_doc_drafts_write ON public.ai_documentation_drafts
    FOR ALL TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['emr:write', 'admin:all'])
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['emr:write', 'admin:all'])
    );

-- ----------------------------------------------------------------------------
-- 2. AI No-Show Prediction Records (#20)
-- Uses strictly behavioral, scheduling & attendance history (never protected
-- demographic traits like age, gender, religion, or locality).
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.no_show_predictions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    appointment_id UUID NOT NULL REFERENCES public.appointments(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
    doctor_id UUID REFERENCES public.doctors(id) ON DELETE SET NULL,
    risk_score INTEGER NOT NULL DEFAULT 0 CHECK (risk_score >= 0 AND risk_score <= 100),
    risk_level VARCHAR(20) NOT NULL DEFAULT 'LOW',
    risk_factors JSONB NOT NULL DEFAULT '[]'::jsonb,
    recommended_actions JSONB NOT NULL DEFAULT '[]'::jsonb,
    extra_reminder_scheduled BOOLEAN NOT NULL DEFAULT false,
    extra_reminder_sent_at TIMESTAMPTZ,
    model_version VARCHAR(40) NOT NULL DEFAULT 'behavior-v1.0',
    actual_outcome VARCHAR(20) NOT NULL DEFAULT 'PENDING',
    prediction_correct BOOLEAN,
    computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    evaluated_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_noshow_prediction_appt
    ON public.no_show_predictions (appointment_id)
    WHERE is_deleted = false;

CREATE INDEX IF NOT EXISTS idx_noshow_predictions_clinic_level
    ON public.no_show_predictions (clinic_id, risk_level, computed_at DESC)
    WHERE is_deleted = false;

ALTER TABLE public.no_show_predictions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS noshow_predictions_select ON public.no_show_predictions;
CREATE POLICY noshow_predictions_select ON public.no_show_predictions
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['appointments:read', 'emr:read', 'reports:read', 'admin:all'])
    );

DROP POLICY IF EXISTS noshow_predictions_write ON public.no_show_predictions;
CREATE POLICY noshow_predictions_write ON public.no_show_predictions
    FOR ALL TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['appointments:write', 'emr:write', 'admin:all'])
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['appointments:write', 'emr:write', 'admin:all'])
    );

-- ----------------------------------------------------------------------------
-- 3. Telemedicine Sessions (#21)
-- Tokenized video rooms signaled via Supabase Realtime WebRTC channels.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.telemedicine_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL,
    appointment_id UUID NOT NULL REFERENCES public.appointments(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
    doctor_id UUID NOT NULL REFERENCES public.doctors(id) ON DELETE CASCADE,
    room_code VARCHAR(40) NOT NULL,
    patient_join_token_hash VARCHAR(128) NOT NULL,
    provider VARCHAR(30) NOT NULL DEFAULT 'WEBRTC_REALTIME',
    status VARCHAR(30) NOT NULL DEFAULT 'SCHEDULED',
    patient_consent_captured BOOLEAN NOT NULL DEFAULT false,
    patient_consent_at TIMESTAMPTZ,
    consent_notes TEXT,
    started_at TIMESTAMPTZ,
    ended_at TIMESTAMPTZ,
    duration_seconds INTEGER NOT NULL DEFAULT 0,
    session_notes TEXT,
    whatsapp_invite_sent_at TIMESTAMPTZ,
    created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_telemedicine_room_code
    ON public.telemedicine_sessions (clinic_id, room_code)
    WHERE is_deleted = false;

CREATE UNIQUE INDEX IF NOT EXISTS uq_telemedicine_token_hash
    ON public.telemedicine_sessions (patient_join_token_hash)
    WHERE is_deleted = false;

CREATE INDEX IF NOT EXISTS idx_telemedicine_clinic_status
    ON public.telemedicine_sessions (clinic_id, status, created_at DESC)
    WHERE is_deleted = false;

ALTER TABLE public.telemedicine_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS telemedicine_sessions_select ON public.telemedicine_sessions;
CREATE POLICY telemedicine_sessions_select ON public.telemedicine_sessions
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['appointments:read', 'emr:read', 'emr:write', 'admin:all'])
    );

DROP POLICY IF EXISTS telemedicine_sessions_write ON public.telemedicine_sessions;
CREATE POLICY telemedicine_sessions_write ON public.telemedicine_sessions
    FOR ALL TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['appointments:write', 'emr:write', 'admin:all'])
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['appointments:write', 'emr:write', 'admin:all'])
    );

-- ----------------------------------------------------------------------------
-- 4. Seed New WhatsApp Automation Enhancement Rules (#22)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_clinic RECORD;
BEGIN
    FOR v_clinic IN SELECT id FROM public.clinics WHERE is_deleted = false LOOP
        INSERT INTO public.automation_rules (
            clinic_id, rule_key, title, description, category, event_type, action_type,
            channel, is_enabled, delay_minutes, requires_consent, requires_whatsapp
        )
        VALUES
            (
                v_clinic.id,
                'telemedicine.session.link',
                'Telemedicine Video Link Dispatch',
                'Sends secure patient video consultation join link & teleconsult consent notice via WhatsApp.',
                'PATIENT_COMMUNICATION',
                'TELEMEDICINE_SESSION_CREATED',
                'TELEMEDICINE_LINK',
                'WHATSAPP',
                true, 0, true, true
            ),
            (
                v_clinic.id,
                'appointment.noshow.preventive_reminder',
                'High-Risk No-Show Preventive Reminder',
                'Sends an extra confirmation reminder via WhatsApp for appointments flagged Medium/High no-show risk.',
                'PATIENT_COMMUNICATION',
                'NOSHOW_RISK_DETECTED',
                'NO_SHOW_PREVENTIVE_REMINDER',
                'WHATSAPP',
                true, 0, true, true
            ),
            (
                v_clinic.id,
                'lab.report.ready_whatsapp',
                'Lab Report Approved Notification',
                'Alerts patients via WhatsApp when lab test results are reviewed by the doctor and ready in Patient Portal.',
                'PATIENT_COMMUNICATION',
                'LAB_REPORT_APPROVED',
                'LAB_REPORT_READY',
                'WHATSAPP',
                true, 0, true, true
            ),
            (
                v_clinic.id,
                'loyalty.membership.expiry_reminder',
                'Membership Expiry Renewal Reminder',
                'Notifies patients before their clinic membership or care plan expires so benefits continue uninterrupted.',
                'PATIENT_COMMUNICATION',
                'MEMBERSHIP_EXPIRING_SOON',
                'MEMBERSHIP_EXPIRY_REMINDER',
                'WHATSAPP',
                true, 0, true, true
            )
        ON CONFLICT (clinic_id, rule_key) WHERE is_deleted = false DO NOTHING;
    END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 5. Atomic RPCs: AI Documentation Scribe (#19)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.save_ai_doc_draft_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_id UUID := NULLIF(p_payload->>'id', '')::UUID;
    v_patient_id UUID := (p_payload->>'patient_id')::UUID;
    v_consent BOOLEAN := COALESCE((p_payload->>'patient_consent_captured')::BOOLEAN, false);
    v_transcript TEXT := trim(COALESCE(p_payload->>'transcript_text', ''));
    v_row RECORD;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['emr:write', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;
    IF NOT v_consent THEN
        RAISE EXCEPTION 'Explicit patient consent must be recorded for AI clinical scribing' USING ERRCODE = '22023';
    END IF;
    IF v_transcript = '' THEN
        RAISE EXCEPTION 'Transcript text is required' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.patients WHERE id = v_patient_id AND clinic_id = v_clinic_id AND is_deleted = false) THEN
        RAISE EXCEPTION 'Patient not found in clinic' USING ERRCODE = 'P0002';
    END IF;

    IF v_id IS NULL THEN
        INSERT INTO public.ai_documentation_drafts (
            clinic_id, patient_id, appointment_id, encounter_id, doctor_id, created_by,
            patient_consent_captured, consent_timestamp, recording_mode, transcript_text,
            medical_terms, draft_subjective, draft_objective, draft_assessment, draft_plan,
            clinical_summary, ai_model_used, phi_redacted, status
        )
        VALUES (
            v_clinic_id,
            v_patient_id,
            NULLIF(p_payload->>'appointment_id', '')::UUID,
            NULLIF(p_payload->>'encounter_id', '')::UUID,
            NULLIF(p_payload->>'doctor_id', '')::UUID,
            v_user_id,
            true,
            COALESCE(NULLIF(p_payload->>'consent_timestamp', '')::TIMESTAMPTZ, now()),
            UPPER(COALESCE(NULLIF(p_payload->>'recording_mode', ''), 'DICTATION')),
            v_transcript,
            COALESCE(p_payload->'medical_terms', '[]'::JSONB),
            NULLIF(p_payload->>'draft_subjective', ''),
            NULLIF(p_payload->>'draft_objective', ''),
            NULLIF(p_payload->>'draft_assessment', ''),
            NULLIF(p_payload->>'draft_plan', ''),
            NULLIF(p_payload->>'clinical_summary', ''),
            COALESCE(NULLIF(p_payload->>'ai_model_used', ''), 'gemini-2.5-flash'),
            COALESCE((p_payload->>'phi_redacted')::BOOLEAN, true),
            UPPER(COALESCE(NULLIF(p_payload->>'status', ''), 'DRAFT'))
        )
        RETURNING * INTO v_row;
    ELSE
        UPDATE public.ai_documentation_drafts
        SET transcript_text = v_transcript,
            medical_terms = COALESCE(p_payload->'medical_terms', medical_terms),
            draft_subjective = COALESCE(NULLIF(p_payload->>'draft_subjective', ''), draft_subjective),
            draft_objective = COALESCE(NULLIF(p_payload->>'draft_objective', ''), draft_objective),
            draft_assessment = COALESCE(NULLIF(p_payload->>'draft_assessment', ''), draft_assessment),
            draft_plan = COALESCE(NULLIF(p_payload->>'draft_plan', ''), draft_plan),
            clinical_summary = COALESCE(NULLIF(p_payload->>'clinical_summary', ''), clinical_summary),
            status = UPPER(COALESCE(NULLIF(p_payload->>'status', ''), 'EDITED')),
            updated_at = now()
        WHERE id = v_id AND clinic_id = v_clinic_id AND is_deleted = false
        RETURNING * INTO v_row;
    END IF;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (v_clinic_id, v_user_id, 'AI_SCRIBE_DRAFT', 'PatientRecord', v_patient_id::TEXT, 'Saved doctor-reviewed AI scribe draft');

    RETURN to_jsonb(v_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.approve_ai_doc_draft_atomic(
    p_draft_id UUID,
    p_edits JSONB DEFAULT '{}'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_row RECORD;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['emr:write', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    UPDATE public.ai_documentation_drafts
    SET draft_subjective = COALESCE(NULLIF(p_edits->>'draft_subjective', ''), draft_subjective),
        draft_objective = COALESCE(NULLIF(p_edits->>'draft_objective', ''), draft_objective),
        draft_assessment = COALESCE(NULLIF(p_edits->>'draft_assessment', ''), draft_assessment),
        draft_plan = COALESCE(NULLIF(p_edits->>'draft_plan', ''), draft_plan),
        clinical_summary = COALESCE(NULLIF(p_edits->>'clinical_summary', ''), clinical_summary),
        saved_soap_note_id = COALESCE(NULLIF(p_edits->>'saved_soap_note_id', '')::UUID, saved_soap_note_id),
        status = 'APPROVED_SAVED',
        approved_by = v_user_id,
        approved_at = now(),
        updated_at = now()
    WHERE id = p_draft_id
      AND clinic_id = v_clinic_id
      AND is_deleted = false
      AND patient_consent_captured = true
    RETURNING * INTO v_row;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'AI draft not found or missing patient consent' USING ERRCODE = 'P0002';
    END IF;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (v_clinic_id, v_user_id, 'AI_SCRIBE_APPROVED', 'PatientRecord', v_row.patient_id::TEXT, 'Clinician verified and applied AI SOAP draft');

    RETURN to_jsonb(v_row);
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. Atomic RPCs & Triggers: AI No-Show Prediction (#20)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.compute_appointment_noshow_risk_atomic(
    p_appointment_id UUID DEFAULT NULL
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
    v_past_total INT;
    v_past_noshows INT;
    v_past_cancels INT;
    v_lead_days INT;
    v_score INT;
    v_level TEXT;
    v_factors JSONB;
    v_recs JSONB;
    v_count INT := 0;
    v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::DATE;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['appointments:read', 'appointments:write', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    FOR v_appt IN
        SELECT a.id, a.patient_id, a.doctor_id, a.appointment_date, a.start_time, a.status,
               a.appointment_type, a.is_walk_in, a.checkin_method, a.reminder_24h_sent, a.created_at
        FROM public.appointments a
        WHERE a.clinic_id = v_clinic_id
          AND a.is_deleted = false
          AND (
              (p_appointment_id IS NOT NULL AND a.id = p_appointment_id)
              OR (p_appointment_id IS NULL AND a.appointment_date >= v_today AND upper(a.status) IN ('BOOKED', 'SCHEDULED', 'CONFIRMED'))
          )
    LOOP
        SELECT count(*)::INT,
               count(*) FILTER (WHERE upper(status) = 'NO_SHOW')::INT,
               count(*) FILTER (WHERE upper(status) = 'CANCELLED')::INT
        INTO v_past_total, v_past_noshows, v_past_cancels
        FROM public.appointments
        WHERE clinic_id = v_clinic_id
          AND patient_id = v_appt.patient_id
          AND id <> v_appt.id
          AND is_deleted = false
          AND appointment_date <= v_appt.appointment_date;

        v_lead_days := GREATEST(0, (v_appt.appointment_date - COALESCE(v_appt.created_at::DATE, v_today)));
        v_score := 12;
        v_factors := '[]'::JSONB;

        IF v_appt.is_walk_in OR upper(COALESCE(v_appt.checkin_method, '')) = 'DIGITAL_SELF_CHECKIN' THEN
            v_score := 5;
            v_factors := v_factors || jsonb_build_array('Patient already checked in / walk-in present');
        ELSE
            IF v_past_noshows > 0 THEN
                v_score := v_score + LEAST(45, v_past_noshows * 22);
                v_factors := v_factors || jsonb_build_array(format('%s prior missed appointment(s) in clinic history', v_past_noshows));
            END IF;
            IF v_past_cancels >= 2 THEN
                v_score := v_score + 12;
                v_factors := v_factors || jsonb_build_array(format('%s prior appointment cancellations', v_past_cancels));
            END IF;
            IF v_past_total = 0 THEN
                v_score := v_score + 14;
                v_factors := v_factors || jsonb_build_array('First clinic visit (no prior attendance baseline)');
            ELSIF v_past_noshows = 0 AND v_past_total >= 2 THEN
                v_score := GREATEST(5, v_score - 8);
                v_factors := v_factors || jsonb_build_array(format('Consistent attendance history (%s prior visits, 0 no-shows)', v_past_total));
            END IF;
            IF v_lead_days >= 7 THEN
                v_score := v_score + 15;
                v_factors := v_factors || jsonb_build_array(format('Booked %s days in advance', v_lead_days));
            END IF;
            IF upper(v_appt.status) IN ('BOOKED', 'SCHEDULED') AND NOT COALESCE(v_appt.reminder_24h_sent, false) THEN
                v_score := v_score + 10;
                v_factors := v_factors || jsonb_build_array('Awaiting patient confirmation / 24h reminder pending');
            ELSIF upper(v_appt.status) = 'CONFIRMED' THEN
                v_score := GREATEST(5, v_score - 12);
                v_factors := v_factors || jsonb_build_array('Patient confirmed attendance');
            END IF;
        END IF;

        v_score := LEAST(98, GREATEST(2, v_score));
        v_level := CASE
            WHEN v_score >= 60 THEN 'HIGH'
            WHEN v_score >= 35 THEN 'MEDIUM'
            ELSE 'LOW'
        END;

        v_recs := CASE
            WHEN v_level = 'HIGH' THEN jsonb_build_array('Queue extra WhatsApp confirmation reminder', 'Call front desk if unconfirmed 3h before slot')
            WHEN v_level = 'MEDIUM' THEN jsonb_build_array('Ensure automated 24h/2h WhatsApp reminders are enabled')
            ELSE jsonb_build_array('Standard reminder workflow sufficient')
        END;

        INSERT INTO public.no_show_predictions (
            clinic_id, appointment_id, patient_id, doctor_id, risk_score, risk_level,
            risk_factors, recommended_actions, model_version, computed_at, updated_at
        )
        VALUES (
            v_clinic_id, v_appt.id, v_appt.patient_id, v_appt.doctor_id, v_score, v_level,
            v_factors, v_recs, 'behavior-v1.0', now(), now()
        )
        ON CONFLICT (appointment_id) WHERE is_deleted = false DO UPDATE
        SET risk_score = EXCLUDED.risk_score,
            risk_level = EXCLUDED.risk_level,
            risk_factors = EXCLUDED.risk_factors,
            recommended_actions = EXCLUDED.recommended_actions,
            computed_at = now(),
            updated_at = now();

        v_count := v_count + 1;
    END LOOP;

    RETURN jsonb_build_object('evaluated_appointments', v_count);
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_noshow_prediction_outcome()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_st TEXT := UPPER(COALESCE(NEW.status, ''));
BEGIN
    IF v_st IN ('WAITING', 'IN_CONSULTATION', 'COMPLETED') THEN
        UPDATE public.no_show_predictions
        SET actual_outcome = 'SHOW',
            prediction_correct = (risk_level IN ('LOW', 'MEDIUM')),
            evaluated_at = now(),
            updated_at = now()
        WHERE appointment_id = NEW.id AND is_deleted = false;
    ELSIF v_st = 'NO_SHOW' THEN
        UPDATE public.no_show_predictions
        SET actual_outcome = 'NO_SHOW',
            prediction_correct = (risk_level = 'HIGH' OR risk_level = 'MEDIUM'),
            evaluated_at = now(),
            updated_at = now()
        WHERE appointment_id = NEW.id AND is_deleted = false;
    ELSIF v_st = 'CANCELLED' THEN
        UPDATE public.no_show_predictions
        SET actual_outcome = 'CANCELLED',
            prediction_correct = NULL,
            evaluated_at = now(),
            updated_at = now()
        WHERE appointment_id = NEW.id AND is_deleted = false;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_appointments_sync_noshow_outcome ON public.appointments;
CREATE TRIGGER trg_appointments_sync_noshow_outcome
AFTER UPDATE OF status ON public.appointments
FOR EACH ROW
EXECUTE FUNCTION public.sync_noshow_prediction_outcome();

CREATE OR REPLACE FUNCTION public.get_noshow_prediction_summary()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_rows JSONB;
    v_eval INT := 0;
    v_correct INT := 0;
    v_high INT := 0;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['appointments:read', 'emr:read', 'reports:read', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    SELECT count(*) FILTER (WHERE actual_outcome IN ('SHOW', 'NO_SHOW') AND prediction_correct IS NOT NULL)::INT,
           count(*) FILTER (WHERE actual_outcome IN ('SHOW', 'NO_SHOW') AND prediction_correct = true)::INT,
           count(*) FILTER (WHERE actual_outcome = 'PENDING' AND risk_level = 'HIGH')::INT
    INTO v_eval, v_correct, v_high
    FROM public.no_show_predictions
    WHERE clinic_id = v_clinic_id AND is_deleted = false;

    SELECT COALESCE(jsonb_agg(row_to_json(sub)), '[]'::JSONB) INTO v_rows
    FROM (
        SELECT p.*, a.appointment_date, a.start_time, a.status AS appointment_status,
               pt.full_name AS patient_name, pt.phone AS patient_phone, d.full_name AS doctor_name
        FROM public.no_show_predictions p
        JOIN public.appointments a ON a.id = p.appointment_id
        JOIN public.patients pt ON pt.id = p.patient_id
        LEFT JOIN public.doctors d ON d.id = p.doctor_id
        WHERE p.clinic_id = v_clinic_id AND p.is_deleted = false AND a.is_deleted = false
        ORDER BY p.risk_score DESC, a.appointment_date ASC
        LIMIT 250
    ) sub;

    RETURN jsonb_build_object(
        'predictions', v_rows,
        'accuracy_metrics', jsonb_build_object(
            'evaluated_count', v_eval,
            'correct_count', v_correct,
            'accuracy_pct', CASE WHEN v_eval > 0 THEN ROUND((v_correct::NUMERIC / v_eval::NUMERIC) * 100, 1) ELSE NULL END,
            'pending_high_risk', v_high
        )
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.schedule_noshow_preventive_reminder_atomic(p_appointment_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_appt RECORD;
    v_job_id UUID;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['appointments:write', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    SELECT a.id, a.patient_id, a.appointment_date, a.start_time, a.token_number,
           pt.full_name AS patient_name, pt.phone AS patient_phone, d.full_name AS doctor_name
    INTO v_appt
    FROM public.appointments a
    JOIN public.patients pt ON pt.id = a.patient_id
    LEFT JOIN public.doctors d ON d.id = a.doctor_id
    WHERE a.id = p_appointment_id AND a.clinic_id = v_clinic_id AND a.is_deleted = false;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Appointment not found' USING ERRCODE = 'P0002';
    END IF;

    INSERT INTO public.automation_jobs (
        clinic_id, rule_key, event_type, action_type, channel, entity_type, entity_id,
        patient_id, recipient_phone, payload, idempotency_key, scheduled_for, next_attempt_at
    )
    VALUES (
        v_clinic_id,
        'appointment.noshow.preventive_reminder',
        'NOSHOW_RISK_DETECTED',
        'NO_SHOW_PREVENTIVE_REMINDER',
        'WHATSAPP',
        'Appointment',
        v_appt.id,
        v_appt.patient_id,
        v_appt.patient_phone,
        jsonb_build_object(
            'patient_name', v_appt.patient_name,
            'doctor_name', COALESCE(v_appt.doctor_name, 'your dermatologist'),
            'appointment_date', v_appt.appointment_date,
            'start_time', v_appt.start_time,
            'token_number', v_appt.token_number
        ),
        format('noshow_rem:%s:%s', v_appt.id, to_char(now(), 'YYYYMMDDHH24MI')),
        now(),
        now()
    )
    ON CONFLICT (clinic_id, idempotency_key) WHERE is_deleted = false DO NOTHING
    RETURNING id INTO v_job_id;

    UPDATE public.no_show_predictions
    SET extra_reminder_scheduled = true,
        updated_at = now()
    WHERE appointment_id = v_appt.id AND clinic_id = v_clinic_id AND is_deleted = false;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (v_clinic_id, v_user_id, 'NOSHOW_EXTRA_REMINDER', 'Appointment', v_appt.id::TEXT, 'Queued extra WhatsApp confirmation reminder');

    RETURN jsonb_build_object('queued', true, 'job_id', v_job_id, 'appointment_id', v_appt.id);
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. Atomic & Service RPCs: Telemedicine Integration (#21)
-- ----------------------------------------------------------------------------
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
    v_raw_token TEXT;
    v_token_hash TEXT;
    v_room_code TEXT;
    v_existing RECORD;
    v_row RECORD;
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

    v_raw_token := encode(sha256(convert_to(gen_random_uuid()::TEXT || now()::TEXT, 'utf8')), 'hex');
    v_token_hash := encode(sha256(convert_to(v_raw_token, 'utf8')), 'hex');

    SELECT * INTO v_existing
    FROM public.telemedicine_sessions
    WHERE clinic_id = v_clinic_id AND appointment_id = v_appt_id AND is_deleted = false
    LIMIT 1;

    IF FOUND THEN
        UPDATE public.telemedicine_sessions
        SET patient_join_token_hash = v_token_hash,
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

    IF v_send_whatsapp AND v_appt.patient_phone IS NOT NULL THEN
        INSERT INTO public.automation_jobs (
            clinic_id, rule_key, event_type, action_type, channel, entity_type, entity_id,
            patient_id, recipient_phone, payload, idempotency_key, scheduled_for, next_attempt_at
        )
        VALUES (
            v_clinic_id,
            'telemedicine.session.link',
            'TELEMEDICINE_SESSION_CREATED',
            'TELEMEDICINE_LINK',
            'WHATSAPP',
            'TelemedicineSession',
            v_row.id,
            v_appt.patient_id,
            v_appt.patient_phone,
            jsonb_build_object(
                'patient_name', v_appt.patient_name,
                'doctor_name', v_appt.doctor_name,
                'appointment_date', v_appt.appointment_date,
                'start_time', v_appt.start_time,
                'room_code', v_row.room_code,
                'join_url', CASE WHEN v_base_url <> '' THEN rtrim(v_base_url, '/') || '/telemedicine/join/' || v_raw_token ELSE '/telemedicine/join/' || v_raw_token END
            ),
            format('telemed_link:%s:%s', v_row.id, substr(v_token_hash, 1, 10)),
            now(),
            now()
        )
        ON CONFLICT (clinic_id, idempotency_key) WHERE is_deleted = false DO NOTHING;

        UPDATE public.telemedicine_sessions SET whatsapp_invite_sent_at = now() WHERE id = v_row.id;
    END IF;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (v_clinic_id, v_user_id, 'TELEMEDICINE_SESSION_READY', 'TelemedicineSession', v_row.id::TEXT, format('Prepared video room %s', v_row.room_code));

    RETURN to_jsonb(v_row) || jsonb_build_object('raw_join_token', v_raw_token);
END;
$$;

CREATE OR REPLACE FUNCTION public.update_telemedicine_session_status_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_session_id UUID := (p_payload->>'session_id')::UUID;
    v_status TEXT := UPPER(COALESCE(NULLIF(p_payload->>'status', ''), 'IN_PROGRESS'));
    v_row RECORD;
    v_dur INT;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['appointments:write', 'emr:write', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_row
    FROM public.telemedicine_sessions
    WHERE id = v_session_id AND clinic_id = v_clinic_id AND is_deleted = false
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Telemedicine session not found' USING ERRCODE = 'P0002';
    END IF;

    v_dur := v_row.duration_seconds;
    IF v_status = 'COMPLETED' AND v_row.started_at IS NOT NULL THEN
        v_dur := GREATEST(v_dur, EXTRACT(EPOCH FROM (now() - v_row.started_at))::INT);
    END IF;

    UPDATE public.telemedicine_sessions
    SET status = v_status,
        started_at = CASE WHEN v_status = 'IN_PROGRESS' AND started_at IS NULL THEN now() ELSE started_at END,
        ended_at = CASE WHEN v_status IN ('COMPLETED', 'CANCELLED') THEN now() ELSE ended_at END,
        duration_seconds = v_dur,
        session_notes = COALESCE(NULLIF(p_payload->>'session_notes', ''), session_notes),
        patient_consent_captured = COALESCE((p_payload->>'patient_consent_captured')::BOOLEAN, patient_consent_captured),
        patient_consent_at = CASE
            WHEN (p_payload->>'patient_consent_captured')::BOOLEAN = true AND patient_consent_at IS NULL THEN now()
            ELSE patient_consent_at
        END,
        updated_at = now()
    WHERE id = v_session_id
    RETURNING * INTO v_row;

    RETURN to_jsonb(v_row);
END;
$$;

-- Service-role RPCs for external patient join & portal telemedicine access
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
    WHERE ts.patient_join_token_hash = p_token_hash
      AND ts.is_deleted = false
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
    UPDATE public.telemedicine_sessions
    SET patient_consent_captured = p_consent,
        patient_consent_at = CASE WHEN p_consent THEN now() ELSE patient_consent_at END,
        consent_notes = COALESCE(NULLIF(p_notes, ''), consent_notes),
        status = CASE WHEN p_consent AND status = 'SCHEDULED' THEN 'WAITING_ROOM' ELSE status END,
        updated_at = now()
    WHERE patient_join_token_hash = p_token_hash AND is_deleted = false AND status <> 'CANCELLED'
    RETURNING * INTO v_sess;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('valid', false, 'error', 'Telemedicine session not found');
    END IF;

    INSERT INTO public.patient_communication_consents (clinic_id, patient_id, telemedicine_consent, consent_source, consented_at)
    VALUES (v_sess.clinic_id, v_sess.patient_id, p_consent, 'TELEMEDICINE_JOIN', now())
    ON CONFLICT DO NOTHING;

    RETURN jsonb_build_object(
        'valid', true,
        'status', v_sess.status,
        'patient_consent_captured', v_sess.patient_consent_captured,
        'patient_consent_at', v_sess.patient_consent_at
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_patient_portal_telemedicine_service(p_session_token_hash TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_sess RECORD;
    v_rows JSONB;
BEGIN
    SELECT s.clinic_id, s.patient_id
    INTO v_sess
    FROM public.patient_portal_sessions s
    WHERE s.token_hash = p_session_token_hash
      AND s.revoked_at IS NULL
      AND s.expires_at > now()
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN '[]'::JSONB;
    END IF;

    SELECT COALESCE(jsonb_agg(row_to_json(sub)), '[]'::JSONB) INTO v_rows
    FROM (
        SELECT ts.id, ts.room_code, ts.status, ts.patient_consent_captured, ts.started_at, ts.ended_at,
               ts.duration_seconds, a.appointment_date, a.start_time, a.appointment_number,
               d.full_name AS doctor_name, d.specialization
        FROM public.telemedicine_sessions ts
        JOIN public.appointments a ON a.id = ts.appointment_id
        JOIN public.doctors d ON d.id = ts.doctor_id
        WHERE ts.clinic_id = v_sess.clinic_id
          AND ts.patient_id = v_sess.patient_id
          AND ts.is_deleted = false
        ORDER BY a.appointment_date DESC, ts.created_at DESC
        LIMIT 20
    ) sub;

    RETURN v_rows;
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
BEGIN
    SELECT s.clinic_id, s.patient_id
    INTO v_sess
    FROM public.patient_portal_sessions s
    WHERE s.token_hash = p_session_token_hash
      AND s.revoked_at IS NULL
      AND s.expires_at > now()
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('valid', false, 'error', 'Unauthorized patient session');
    END IF;

    v_raw_token := encode(sha256(convert_to(gen_random_uuid()::TEXT || now()::TEXT, 'utf8')), 'hex');
    v_token_hash := encode(sha256(convert_to(v_raw_token, 'utf8')), 'hex');

    UPDATE public.telemedicine_sessions
    SET patient_join_token_hash = v_token_hash,
        updated_at = now()
    WHERE id = p_telemedicine_session_id
      AND clinic_id = v_sess.clinic_id
      AND patient_id = v_sess.patient_id
      AND is_deleted = false
      AND status <> 'CANCELLED';

    IF NOT FOUND THEN
        RETURN jsonb_build_object('valid', false, 'error', 'Telemedicine session not available');
    END IF;

    RETURN jsonb_build_object('valid', true, 'raw_join_token', v_raw_token);
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. Least-Privilege Grants & Realtime Publication
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.save_ai_doc_draft_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_ai_doc_draft_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.approve_ai_doc_draft_atomic(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_ai_doc_draft_atomic(UUID, JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.compute_appointment_noshow_risk_atomic(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.compute_appointment_noshow_risk_atomic(UUID) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_noshow_prediction_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_noshow_prediction_summary() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.schedule_noshow_preventive_reminder_atomic(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.schedule_noshow_preventive_reminder_atomic(UUID) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.create_telemedicine_session_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_telemedicine_session_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.update_telemedicine_session_status_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_telemedicine_session_status_atomic(JSONB) TO authenticated, service_role;

-- Service-only RPCs (never executable by anon or authenticated clients directly)
REVOKE ALL ON FUNCTION public.get_telemedicine_join_context_service(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_telemedicine_join_context_service(TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.record_telemedicine_patient_consent_service(TEXT, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_telemedicine_patient_consent_service(TEXT, BOOLEAN, TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.get_patient_portal_telemedicine_service(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_patient_portal_telemedicine_service(TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.prepare_portal_telemedicine_join_service(TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_portal_telemedicine_join_service(TEXT, UUID) TO service_role;

REVOKE ALL ON FUNCTION public.sync_noshow_prediction_outcome() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
    v_tbl TEXT;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        FOREACH v_tbl IN ARRAY ARRAY['ai_documentation_drafts', 'no_show_predictions', 'telemedicine_sessions'] LOOP
            EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', v_tbl);
            IF NOT EXISTS (
                SELECT 1 FROM pg_publication_tables
                WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = v_tbl
            ) THEN
                EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
            END IF;
        END LOOP;
    END IF;
END $$;

UPDATE public.saas_clinic_registry
SET database_schema_version = '0027'
WHERE clinic_slug = 'cliniq-pilot';
