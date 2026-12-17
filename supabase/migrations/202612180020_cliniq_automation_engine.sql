-- ============================================================================
-- CLINIQ Migration 0020: Central Event-Driven Automation Engine (Stage 2)
-- Implements durable, DB-backed event logging, clinic-configurable automation
-- rules, idempotent job queueing with retry & dead-letter handling, automatic
-- cancellation guards, and transactional triggers across appointments,
-- encounters, prescriptions, payments, and inventory batches.
-- ============================================================================

-- 1. Extend existing tables cleanly for document storage, delivery tracking & settings
ALTER TABLE public.clinics
    ADD COLUMN IF NOT EXISTS logo_url TEXT;

ALTER TABLE public.clinic_settings
    ADD COLUMN IF NOT EXISTS timezone VARCHAR(60) NOT NULL DEFAULT 'Asia/Kolkata',
    ADD COLUMN IF NOT EXISTS auto_share_prescription_whatsapp BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS auto_share_receipt_whatsapp BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS auto_send_checkin_link BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS feedback_delay_minutes INTEGER NOT NULL DEFAULT 60,
    ADD COLUMN IF NOT EXISTS daily_report_time VARCHAR(5) NOT NULL DEFAULT '21:00',
    ADD COLUMN IF NOT EXISTS owner_report_phone VARCHAR(30),
    ADD COLUMN IF NOT EXISTS payment_overdue_days INTEGER NOT NULL DEFAULT 3;

ALTER TABLE public.prescriptions
    ADD COLUMN IF NOT EXISTS is_signed BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS signed_at TIMESTAMPTZ DEFAULT now(),
    ADD COLUMN IF NOT EXISTS whatsapp_delivery_status VARCHAR(30),
    ADD COLUMN IF NOT EXISTS whatsapp_message_id VARCHAR(120),
    ADD COLUMN IF NOT EXISTS whatsapp_last_error TEXT;

ALTER TABLE public.payments
    ADD COLUMN IF NOT EXISTS storage_bucket VARCHAR(100) DEFAULT 'cliniq-documents',
    ADD COLUMN IF NOT EXISTS storage_path VARCHAR(500),
    ADD COLUMN IF NOT EXISTS is_refund BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS whatsapp_delivery_status VARCHAR(30),
    ADD COLUMN IF NOT EXISTS whatsapp_message_id VARCHAR(120),
    ADD COLUMN IF NOT EXISTS whatsapp_last_error TEXT;

ALTER TABLE public.invoices
    ADD COLUMN IF NOT EXISTS due_date DATE;

UPDATE public.invoices
SET due_date = COALESCE(due_date, invoice_date)
WHERE due_date IS NULL;

-- 2. Central Automation Rules
CREATE TABLE IF NOT EXISTS public.automation_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    rule_key VARCHAR(100) NOT NULL,
    title VARCHAR(180) NOT NULL,
    description TEXT,
    category VARCHAR(40) NOT NULL DEFAULT 'PATIENT_COMMUNICATION',
    event_type VARCHAR(80) NOT NULL,
    action_type VARCHAR(60) NOT NULL,
    channel VARCHAR(30) NOT NULL DEFAULT 'WHATSAPP',
    is_enabled BOOLEAN NOT NULL DEFAULT true,
    delay_minutes INTEGER NOT NULL DEFAULT 0,
    offset_hours INTEGER,
    schedule_time VARCHAR(5),
    template_name VARCHAR(120),
    conditions_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    requires_consent BOOLEAN NOT NULL DEFAULT true,
    requires_whatsapp BOOLEAN NOT NULL DEFAULT false,
    allow_retry BOOLEAN NOT NULL DEFAULT true,
    max_retries INTEGER NOT NULL DEFAULT 3,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_automation_rules_clinic_key
    ON public.automation_rules (clinic_id, rule_key)
    WHERE is_deleted = false;

CREATE INDEX IF NOT EXISTS idx_automation_rules_event
    ON public.automation_rules (clinic_id, event_type)
    WHERE is_deleted = false AND is_enabled = true;

-- 3. Durable Automation Events
CREATE TABLE IF NOT EXISTS public.automation_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    event_type VARCHAR(80) NOT NULL,
    entity_type VARCHAR(60) NOT NULL,
    entity_id UUID,
    patient_id UUID REFERENCES public.patients(id) ON DELETE SET NULL,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    idempotency_key VARCHAR(180),
    status VARCHAR(30) NOT NULL DEFAULT 'RECORDED',
    jobs_created INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    processed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_automation_events_idempotency
    ON public.automation_events (clinic_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL AND is_deleted = false;

CREATE INDEX IF NOT EXISTS idx_automation_events_clinic_created
    ON public.automation_events (clinic_id, created_at DESC)
    WHERE is_deleted = false;

-- 4. Durable Automation Jobs Queue (retries, backoff, dead-letter)
CREATE TABLE IF NOT EXISTS public.automation_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    event_id UUID REFERENCES public.automation_events(id) ON DELETE SET NULL,
    rule_id UUID REFERENCES public.automation_rules(id) ON DELETE SET NULL,
    rule_key VARCHAR(100) NOT NULL,
    event_type VARCHAR(80) NOT NULL,
    action_type VARCHAR(60) NOT NULL,
    channel VARCHAR(30) NOT NULL DEFAULT 'WHATSAPP',
    entity_type VARCHAR(60) NOT NULL,
    entity_id UUID,
    patient_id UUID REFERENCES public.patients(id) ON DELETE SET NULL,
    notification_job_id UUID REFERENCES public.notification_jobs(id) ON DELETE SET NULL,
    recipient_phone VARCHAR(30),
    template_name VARCHAR(120),
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    idempotency_key VARCHAR(200) NOT NULL,
    scheduled_for TIMESTAMPTZ NOT NULL DEFAULT now(),
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    retry_count INTEGER NOT NULL DEFAULT 0,
    max_retries INTEGER NOT NULL DEFAULT 3,
    last_error TEXT,
    execution_result JSONB,
    provider_message_id VARCHAR(120),
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_automation_jobs_idempotency
    ON public.automation_jobs (clinic_id, idempotency_key)
    WHERE is_deleted = false;

CREATE INDEX IF NOT EXISTS idx_automation_jobs_due
    ON public.automation_jobs (status, next_attempt_at)
    WHERE is_deleted = false AND status IN ('PENDING', 'FAILED');

CREATE INDEX IF NOT EXISTS idx_automation_jobs_clinic_created
    ON public.automation_jobs (clinic_id, created_at DESC)
    WHERE is_deleted = false;

CREATE INDEX IF NOT EXISTS idx_automation_jobs_entity
    ON public.automation_jobs (clinic_id, entity_type, entity_id)
    WHERE is_deleted = false;

-- 5. Enable RLS cleanly with strict clinic tenant scoping
ALTER TABLE public.automation_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS automation_rules_select ON public.automation_rules;
CREATE POLICY automation_rules_select ON public.automation_rules
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false);

DROP POLICY IF EXISTS automation_rules_admin_write ON public.automation_rules;
CREATE POLICY automation_rules_admin_write ON public.automation_rules
    FOR ALL TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND (public.has_role('ADMIN') OR public.has_permission('settings:write'))
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND (public.has_role('ADMIN') OR public.has_permission('settings:write'))
    );

DROP POLICY IF EXISTS automation_events_select ON public.automation_events;
CREATE POLICY automation_events_select ON public.automation_events
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false);

DROP POLICY IF EXISTS automation_jobs_select ON public.automation_jobs;
CREATE POLICY automation_jobs_select ON public.automation_jobs
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false);

-- 6. Seed Standard Clinic Automation Rules Idempotently
CREATE OR REPLACE FUNCTION public.seed_default_automation_rules(p_clinic_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF p_clinic_id IS NULL THEN
        RETURN;
    END IF;

    INSERT INTO public.automation_rules (
        clinic_id, rule_key, title, description, category, event_type, action_type,
        channel, is_enabled, delay_minutes, offset_hours, schedule_time,
        template_name, conditions_json, requires_consent, requires_whatsapp, max_retries
    )
    VALUES
        (
            p_clinic_id,
            'appointment.created.whatsapp_confirmation',
            'Appointment Booking Confirmation',
            'Send instant WhatsApp confirmation when a new appointment is booked.',
            'PATIENT_COMMUNICATION',
            'appointment.created',
            'WHATSAPP_TEMPLATE',
            'WHATSAPP',
            true, 0, NULL, NULL,
            'appointment_confirmation',
            '{"include_checkin_link": true}'::jsonb,
            true, true, 3
        ),
        (
            p_clinic_id,
            'appointment.reminder.24h',
            'Appointment Reminder (24 Hours Before)',
            'Send automated WhatsApp appointment reminder 24 hours prior to visit.',
            'PATIENT_COMMUNICATION',
            'appointment.created',
            'WHATSAPP_TEMPLATE',
            'WHATSAPP',
            true, 0, 24, NULL,
            'appointment_reminder',
            '{"window": "24h"}'::jsonb,
            true, true, 3
        ),
        (
            p_clinic_id,
            'appointment.reminder.2h',
            'Appointment Reminder (2 Hours Before)',
            'Send short final WhatsApp reminder 2 hours before scheduled slot.',
            'PATIENT_COMMUNICATION',
            'appointment.created',
            'WHATSAPP_TEMPLATE',
            'WHATSAPP',
            true, 0, 2, NULL,
            'appointment_reminder',
            '{"window": "2h"}'::jsonb,
            true, true, 3
        ),
        (
            p_clinic_id,
            'appointment.created.digital_checkin_link',
            'Digital Patient Check-In Link',
            'Generate a single-patient check-in link so the patient can mark arrival seamlessly.',
            'PATIENT_COMMUNICATION',
            'appointment.created',
            'CHECKIN_LINK',
            'SYSTEM',
            true, 0, NULL, NULL,
            'checkin_invite',
            '{"only_auto_send_if_setting_enabled": true}'::jsonb,
            true, false, 2
        ),
        (
            p_clinic_id,
            'patient.checked_in.notify_doctor',
            'Waiting Queue Doctor Alert',
            'Alert active clinician queue immediately when patient checks in.',
            'CLINIC_OPERATIONS',
            'patient.checked_in',
            'STAFF_ALERT',
            'IN_APP',
            true, 0, NULL, NULL,
            NULL,
            '{}'::jsonb,
            false, false, 2
        ),
        (
            p_clinic_id,
            'prescription.signed.whatsapp_pdf',
            'Auto-Send Prescription PDF on WhatsApp',
            'Send signed prescription PDF automatically on WhatsApp when consented & enabled.',
            'PATIENT_COMMUNICATION',
            'prescription.signed',
            'WHATSAPP_DOCUMENT',
            'WHATSAPP',
            true, 0, NULL, NULL,
            'prescription_document',
            '{"respect_clinic_auto_share": true, "doc_type": "PRESCRIPTION"}'::jsonb,
            true, true, 3
        ),
        (
            p_clinic_id,
            'payment.completed.whatsapp_receipt',
            'Auto-Send Payment Receipt on WhatsApp',
            'Generate and optionally deliver signed payment receipt PDF after collection.',
            'PATIENT_COMMUNICATION',
            'payment.completed',
            'WHATSAPP_DOCUMENT',
            'WHATSAPP',
            true, 0, NULL, NULL,
            'payment_receipt',
            '{"respect_clinic_auto_share": true, "doc_type": "RECEIPT"}'::jsonb,
            true, true, 3
        ),
        (
            p_clinic_id,
            'followup.due.whatsapp_reminder',
            'Non-Clinical Follow-Up Recall Reminder',
            'Send polite follow-up reminder (no diagnosis exposed) when follow-up date arrives.',
            'PATIENT_COMMUNICATION',
            'followup.due',
            'WHATSAPP_TEMPLATE',
            'WHATSAPP',
            true, 0, NULL, NULL,
            'followup_reminder',
            '{"redact_clinical_details": true}'::jsonb,
            true, true, 3
        ),
        (
            p_clinic_id,
            'consultation.completed.feedback_request',
            'Post-Visit Patient Feedback Invite',
            'Send private feedback link & rating request after completed consultation.',
            'PATIENT_COMMUNICATION',
            'consultation.completed',
            'FEEDBACK_INVITE',
            'WHATSAPP',
            true, 60, NULL, NULL,
            'patient_feedback_invite',
            '{"never_auto_publish": true}'::jsonb,
            true, true, 3
        ),
        (
            p_clinic_id,
            'feedback.low_rating_alert',
            'Negative Feedback Staff Escalation',
            'Notify reception & clinic admin when patient rating is 3 stars or below.',
            'CLINIC_OPERATIONS',
            'feedback.submitted',
            'STAFF_ALERT',
            'IN_APP',
            true, 0, NULL, NULL,
            NULL,
            '{"rating_lte": 3}'::jsonb,
            false, false, 2
        ),
        (
            p_clinic_id,
            'inventory.low_stock.alert',
            'Low Stock Alert & Reorder Suggestion',
            'Generate staff alert & suggested purchase list when stock drops below reorder level.',
            'CLINIC_OPERATIONS',
            'inventory.low_stock',
            'STAFF_ALERT',
            'IN_APP',
            true, 0, NULL, NULL,
            NULL,
            '{"never_auto_order": true}'::jsonb,
            false, false, 2
        ),
        (
            p_clinic_id,
            'inventory.expiring.alert',
            'Batch Expiry Alerts (30d / 7d / Expired)',
            'Generate expiry warnings at 30 days, 7 days, and expired cutoff; block expired dispensing.',
            'CLINIC_OPERATIONS',
            'inventory.expiring',
            'STAFF_ALERT',
            'IN_APP',
            true, 0, NULL, NULL,
            NULL,
            '{"thresholds_days": [30, 7, 0]}'::jsonb,
            false, false, 2
        ),
        (
            p_clinic_id,
            'payment.overdue.reminder',
            'Overdue Payment Balance Reminder',
            'Send polite payment reminder for unpaid invoices; stops automatically on full payment.',
            'PATIENT_COMMUNICATION',
            'payment.overdue',
            'WHATSAPP_TEMPLATE',
            'WHATSAPP',
            true, 0, NULL, NULL,
            'payment_overdue_reminder',
            '{"min_overdue_days": 3, "stop_on_paid": true}'::jsonb,
            true, true, 3
        ),
        (
            p_clinic_id,
            'report.daily_owner_summary',
            'Daily Clinic Owner Summary Report',
            'Compile daily collections, appointments, pending dues, and stock health at closing time.',
            'CLINIC_OPERATIONS',
            'report.daily_owner_due',
            'OWNER_REPORT',
            'WHATSAPP',
            true, 0, NULL, '21:00',
            'daily_owner_summary',
            '{"phi_safe": true}'::jsonb,
            false, false, 2
        )
    ON CONFLICT (clinic_id, rule_key) WHERE is_deleted = false DO NOTHING;
END;
$$;

-- Seed default rules for all active clinics now
DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN SELECT id FROM public.clinics WHERE is_deleted = false LOOP
        PERFORM public.seed_default_automation_rules(r.id);
    END LOOP;
END $$;

-- Sync trigger for newly created clinics
CREATE OR REPLACE FUNCTION public.trg_seed_clinic_automation_rules()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    PERFORM public.seed_default_automation_rules(NEW.id);
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_clinics_seed_automation ON public.clinics;
CREATE TRIGGER trg_clinics_seed_automation
    AFTER INSERT ON public.clinics
    FOR EACH ROW EXECUTE FUNCTION public.trg_seed_clinic_automation_rules();

-- 7. Central Automation Event Emitter & Rule Evaluator
CREATE OR REPLACE FUNCTION public.emit_automation_event(
    p_clinic_id UUID,
    p_event_type TEXT,
    p_entity_type TEXT,
    p_entity_id UUID DEFAULT NULL,
    p_patient_id UUID DEFAULT NULL,
    p_payload JSONB DEFAULT '{}'::jsonb,
    p_idempotency_key TEXT DEFAULT NULL,
    p_created_by UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_event_id UUID;
    v_inserted BOOLEAN := false;
    v_rule RECORD;
    v_job_id UUID;
    v_jobs_created INT := 0;
    v_scheduled TIMESTAMPTZ;
    v_appt_ts TIMESTAMPTZ;
    v_phone TEXT := NULLIF(trim(COALESCE(p_payload->>'recipient_phone', '')), '');
    v_tz TEXT := 'Asia/Kolkata';
    v_rule_idem TEXT;
    v_effective_key TEXT := COALESCE(
        NULLIF(trim(COALESCE(p_idempotency_key, '')), ''),
        format('%s:%s:%s', p_event_type, p_entity_type, COALESCE(p_entity_id::TEXT, gen_random_uuid()::TEXT))
    );
BEGIN
    IF p_clinic_id IS NULL OR NULLIF(trim(COALESCE(p_event_type, '')), '') IS NULL THEN
        RETURN jsonb_build_object('skipped', true, 'reason', 'missing_clinic_or_event_type');
    END IF;

    -- Fetch clinic timezone safely
    SELECT COALESCE(NULLIF(timezone, ''), 'Asia/Kolkata') INTO v_tz
    FROM public.clinic_settings
    WHERE clinic_id = p_clinic_id AND is_deleted = false
    LIMIT 1;
    v_tz := COALESCE(v_tz, 'Asia/Kolkata');

    -- Deduplicate event emission
    INSERT INTO public.automation_events (
        clinic_id, event_type, entity_type, entity_id, patient_id,
        payload, idempotency_key, created_by, status
    )
    VALUES (
        p_clinic_id, trim(p_event_type), COALESCE(NULLIF(trim(p_entity_type), ''), 'System'),
        p_entity_id, p_patient_id, COALESCE(p_payload, '{}'::jsonb), v_effective_key, p_created_by, 'RECORDED'
    )
    ON CONFLICT (clinic_id, idempotency_key) WHERE idempotency_key IS NOT NULL AND is_deleted = false
    DO NOTHING
    RETURNING id INTO v_event_id;

    IF v_event_id IS NULL THEN
        SELECT id INTO v_event_id
        FROM public.automation_events
        WHERE clinic_id = p_clinic_id AND idempotency_key = v_effective_key AND is_deleted = false
        LIMIT 1;
        RETURN jsonb_build_object('deduplicated', true, 'event_id', v_event_id, 'jobs_created', 0);
    END IF;

    -- Lifecycle cancellation guards
    IF trim(p_event_type) IN ('appointment.cancelled', 'appointment.no_show') AND p_entity_id IS NOT NULL THEN
        UPDATE public.automation_jobs
        SET status = 'CANCELLED',
            last_error = format('Cancelled automatically due to %s', p_event_type),
            updated_at = now()
        WHERE clinic_id = p_clinic_id
          AND entity_id = p_entity_id
          AND status IN ('PENDING', 'FAILED')
          AND is_deleted = false;

        UPDATE public.notification_jobs
        SET status = 'CANCELLED',
            last_error = format('Cancelled automatically due to %s', p_event_type),
            updated_at = now()
        WHERE clinic_id = p_clinic_id
          AND appointment_id = p_entity_id
          AND status IN ('PENDING', 'FAILED')
          AND is_deleted = false;
    END IF;

    IF trim(p_event_type) = 'payment.completed' AND (p_payload ? 'invoice_id') THEN
        IF COALESCE((p_payload->>'balance_amount')::NUMERIC, 0) <= 0 THEN
            UPDATE public.automation_jobs
            SET status = 'CANCELLED',
                last_error = 'Cancelled automatically after full payment',
                updated_at = now()
            WHERE clinic_id = p_clinic_id
              AND event_type = 'payment.overdue'
              AND entity_id = (p_payload->>'invoice_id')::UUID
              AND status IN ('PENDING', 'FAILED')
              AND is_deleted = false;
        END IF;
    END IF;

    -- Lookup patient phone if missing from payload
    IF v_phone IS NULL AND p_patient_id IS NOT NULL THEN
        SELECT NULLIF(trim(phone), '') INTO v_phone
        FROM public.patients
        WHERE id = p_patient_id AND clinic_id = p_clinic_id AND is_deleted = false
        LIMIT 1;
    END IF;

    -- Resolve appointment timestamp if supplied cleanly
    IF (p_payload ? 'appointment_date') AND (p_payload ? 'start_time') THEN
        BEGIN
            v_appt_ts := ((p_payload->>'appointment_date') || ' ' || (p_payload->>'start_time'))::TIMESTAMP AT TIME ZONE v_tz;
        EXCEPTION WHEN OTHERS THEN
            v_appt_ts := NULL;
        END;
    END IF;

    -- Evaluate matching enabled automation rules
    FOR v_rule IN
        SELECT *
        FROM public.automation_rules
        WHERE clinic_id = p_clinic_id
          AND event_type = trim(p_event_type)
          AND is_enabled = true
          AND is_deleted = false
        ORDER BY created_at ASC
    LOOP
        -- Condition: low rating escalation filter
        IF v_rule.rule_key = 'feedback.low_rating_alert' THEN
            IF COALESCE((p_payload->>'rating')::INT, 5) > COALESCE((v_rule.conditions_json->>'rating_lte')::INT, 3) THEN
                CONTINUE;
            END IF;
        END IF;

        -- Compute scheduled_for
        v_scheduled := now() + make_interval(mins => GREATEST(COALESCE(v_rule.delay_minutes, 0), 0));
        IF v_rule.offset_hours IS NOT NULL AND v_appt_ts IS NOT NULL THEN
            v_scheduled := v_appt_ts - make_interval(hours => v_rule.offset_hours);
            -- Skip stale past-due reminders (e.g. 24h reminder for a walk-in or slot <1h away)
            IF v_appt_ts <= now() OR v_scheduled < (now() - interval '20 minutes') THEN
                CONTINUE;
            END IF;
            IF v_scheduled < now() THEN
                v_scheduled := now();
            END IF;
        END IF;

        v_rule_idem := format('%s:%s', v_rule.rule_key, v_effective_key);

        INSERT INTO public.automation_jobs (
            clinic_id, event_id, rule_id, rule_key, event_type, action_type, channel,
            entity_type, entity_id, patient_id, recipient_phone, template_name,
            payload, idempotency_key, scheduled_for, next_attempt_at,
            status, retry_count, max_retries
        )
        VALUES (
            p_clinic_id, v_event_id, v_rule.id, v_rule.rule_key, trim(p_event_type),
            v_rule.action_type, v_rule.channel,
            COALESCE(NULLIF(trim(p_entity_type), ''), 'System'), p_entity_id, p_patient_id,
            v_phone, v_rule.template_name,
            COALESCE(p_payload, '{}'::jsonb) || jsonb_build_object(
                'requires_consent', v_rule.requires_consent,
                'requires_whatsapp', v_rule.requires_whatsapp,
                'rule_conditions', v_rule.conditions_json
            ),
            v_rule_idem, v_scheduled, v_scheduled,
            'PENDING', 0, GREATEST(COALESCE(v_rule.max_retries, 3), 1)
        )
        ON CONFLICT (clinic_id, idempotency_key) WHERE is_deleted = false DO NOTHING
        RETURNING id INTO v_job_id;

        IF v_job_id IS NOT NULL THEN
            v_jobs_created := v_jobs_created + 1;
        END IF;
    END LOOP;

    UPDATE public.automation_events
    SET status = 'EVALUATED',
        jobs_created = v_jobs_created,
        processed_at = now()
    WHERE id = v_event_id;

    RETURN jsonb_build_object(
        'event_id', v_event_id,
        'event_type', trim(p_event_type),
        'jobs_created', v_jobs_created
    );
END;
$$;

-- Staff-accessible event emitter wrapper (strictly scoped to caller's own clinic)
CREATE OR REPLACE FUNCTION public.emit_my_clinic_automation_event(
    p_event_type TEXT,
    p_entity_type TEXT,
    p_entity_id UUID DEFAULT NULL,
    p_patient_id UUID DEFAULT NULL,
    p_payload JSONB DEFAULT '{}'::jsonb,
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
BEGIN
    IF v_clinic_id IS NULL THEN
        RAISE EXCEPTION 'Unauthorized: no active clinic session' USING ERRCODE = '42501';
    END IF;
    RETURN public.emit_automation_event(
        v_clinic_id,
        p_event_type,
        p_entity_type,
        p_entity_id,
        p_patient_id,
        p_payload,
        p_idempotency_key,
        v_user_id
    );
END;
$$;

-- Atomic job claimer for reminder-worker using FOR UPDATE SKIP LOCKED
CREATE OR REPLACE FUNCTION public.claim_due_automation_jobs(p_limit INT DEFAULT 25, p_clinic_id UUID DEFAULT NULL)
RETURNS SETOF public.automation_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    RETURN QUERY
    WITH due AS (
        SELECT id
        FROM public.automation_jobs
        WHERE is_deleted = false
          AND (p_clinic_id IS NULL OR clinic_id = p_clinic_id)
          AND status IN ('PENDING', 'FAILED')
          AND next_attempt_at <= now()
          AND retry_count < max_retries
        ORDER BY next_attempt_at ASC
        LIMIT LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100)
        FOR UPDATE SKIP LOCKED
    )
    UPDATE public.automation_jobs j
    SET status = 'PROCESSING',
        started_at = now(),
        updated_at = now()
    FROM due
    WHERE j.id = due.id
    RETURNING j.*;
END;
$$;

-- Retry a failed / dead-lettered job safely from Reception / Admin Automation Centre
CREATE OR REPLACE FUNCTION public.retry_automation_job(p_job_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_job RECORD;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['settings:write', 'appointments:write', 'billing:write', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized to retry automation job' USING ERRCODE = '42501';
    END IF;

    UPDATE public.automation_jobs
    SET status = 'PENDING',
        retry_count = 0,
        last_error = NULL,
        next_attempt_at = now(),
        updated_at = now()
    WHERE id = p_job_id
      AND clinic_id = v_clinic_id
      AND is_deleted = false
      AND status IN ('FAILED', 'DEAD_LETTER', 'SKIPPED')
    RETURNING * INTO v_job;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Retryable automation job not found in clinic' USING ERRCODE = 'P0002';
    END IF;

    RETURN to_jsonb(v_job);
END;
$$;

-- 8. Durable PostgreSQL Triggers on Core Entities (zero client-side timer dependency)
CREATE OR REPLACE FUNCTION public.trg_appointments_emit_automation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_patient RECORD;
    v_doctor_name TEXT;
    v_payload JSONB;
BEGIN
    SELECT full_name, phone INTO v_patient
    FROM public.patients WHERE id = NEW.patient_id LIMIT 1;
    SELECT full_name INTO v_doctor_name
    FROM public.doctors WHERE id = NEW.doctor_id LIMIT 1;

    v_payload := jsonb_build_object(
        'appointment_id', NEW.id,
        'appointment_number', NEW.appointment_number,
        'appointment_date', NEW.appointment_date::TEXT,
        'start_time', NEW.start_time::TEXT,
        'patient_name', COALESCE(v_patient.full_name, 'Patient'),
        'recipient_phone', v_patient.phone,
        'doctor_id', NEW.doctor_id,
        'doctor_name', COALESCE(v_doctor_name, 'Clinic Doctor'),
        'token_number', NEW.token_number,
        'source', NEW.source,
        'status', NEW.status
    );

    IF TG_OP = 'INSERT' THEN
        PERFORM public.emit_automation_event(
            NEW.clinic_id, 'appointment.created', 'Appointment', NEW.id, NEW.patient_id,
            v_payload, format('appt_created:%s', NEW.id)
        );
        IF UPPER(NEW.status) IN ('CHECKED_IN', 'WAITING', 'ARRIVED') THEN
            PERFORM public.emit_automation_event(
                NEW.clinic_id, 'patient.checked_in', 'Appointment', NEW.id, NEW.patient_id,
                v_payload, format('appt_checkedin:%s:%s', NEW.id, to_char(now(), 'YYYYMMDDHH24'))
            );
        END IF;
        RETURN NEW;
    END IF;

    IF OLD.status IS DISTINCT FROM NEW.status THEN
        IF UPPER(NEW.status) = 'CONFIRMED' THEN
            PERFORM public.emit_automation_event(
                NEW.clinic_id, 'appointment.confirmed', 'Appointment', NEW.id, NEW.patient_id,
                v_payload, format('appt_confirmed:%s', NEW.id)
            );
        ELSIF UPPER(NEW.status) IN ('CANCELLED', 'NO_SHOW') THEN
            PERFORM public.emit_automation_event(
                NEW.clinic_id,
                CASE WHEN UPPER(NEW.status) = 'NO_SHOW' THEN 'appointment.no_show' ELSE 'appointment.cancelled' END,
                'Appointment', NEW.id, NEW.patient_id,
                v_payload, format('appt_cancelled:%s:%s', NEW.id, NEW.status)
            );
        ELSIF UPPER(NEW.status) IN ('CHECKED_IN', 'WAITING', 'ARRIVED') AND UPPER(OLD.status) NOT IN ('CHECKED_IN', 'WAITING', 'ARRIVED') THEN
            PERFORM public.emit_automation_event(
                NEW.clinic_id, 'patient.checked_in', 'Appointment', NEW.id, NEW.patient_id,
                v_payload, format('appt_checkedin:%s', NEW.id)
            );
        ELSIF UPPER(NEW.status) = 'COMPLETED' THEN
            PERFORM public.emit_automation_event(
                NEW.clinic_id, 'consultation.completed', 'Appointment', NEW.id, NEW.patient_id,
                v_payload, format('consult_completed:appt:%s', NEW.id)
            );
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_appointments_automation ON public.appointments;
CREATE TRIGGER trg_appointments_automation
    AFTER INSERT OR UPDATE OF status ON public.appointments
    FOR EACH ROW EXECUTE FUNCTION public.trg_appointments_emit_automation();

CREATE OR REPLACE FUNCTION public.trg_encounters_emit_automation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_patient RECORD;
    v_payload JSONB;
BEGIN
    SELECT full_name, phone INTO v_patient
    FROM public.patients WHERE id = NEW.patient_id LIMIT 1;

    v_payload := jsonb_build_object(
        'encounter_id', NEW.id,
        'appointment_id', NEW.appointment_id,
        'doctor_id', NEW.doctor_id,
        'patient_name', COALESCE(v_patient.full_name, 'Patient'),
        'recipient_phone', v_patient.phone,
        'encounter_date', NEW.encounter_date::TEXT,
        'follow_up_date', NEW.follow_up_date
    );

    PERFORM public.emit_automation_event(
        NEW.clinic_id,
        'consultation.completed',
        CASE WHEN NEW.appointment_id IS NOT NULL THEN 'Appointment' ELSE 'Encounter' END,
        COALESCE(NEW.appointment_id, NEW.id),
        NEW.patient_id,
        v_payload,
        format('consult_completed:appt:%s', COALESCE(NEW.appointment_id, NEW.id))
    );

    IF NEW.follow_up_date IS NOT NULL THEN
        PERFORM public.emit_automation_event(
            NEW.clinic_id,
            'followup.created',
            'Encounter',
            NEW.id,
            NEW.patient_id,
            v_payload,
            format('followup_created:%s:%s', NEW.id, NEW.follow_up_date::TEXT)
        );
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_encounters_automation ON public.encounters;
CREATE TRIGGER trg_encounters_automation
    AFTER INSERT OR UPDATE OF follow_up_date ON public.encounters
    FOR EACH ROW EXECUTE FUNCTION public.trg_encounters_emit_automation();

CREATE OR REPLACE FUNCTION public.trg_prescriptions_emit_automation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_patient RECORD;
BEGIN
    SELECT full_name, phone INTO v_patient
    FROM public.patients WHERE id = NEW.patient_id LIMIT 1;

    PERFORM public.emit_automation_event(
        NEW.clinic_id,
        'prescription.generated',
        'Prescription',
        NEW.id,
        NEW.patient_id,
        jsonb_build_object(
            'prescription_id', NEW.id,
            'prescription_number', NEW.prescription_number,
            'patient_name', COALESCE(v_patient.full_name, 'Patient'),
            'recipient_phone', v_patient.phone,
            'storage_path', NEW.storage_path
        ),
        format('rx_generated:%s', NEW.id)
    );

    IF COALESCE(NEW.is_signed, true) THEN
        PERFORM public.emit_automation_event(
            NEW.clinic_id,
            'prescription.signed',
            'Prescription',
            NEW.id,
            NEW.patient_id,
            jsonb_build_object(
                'prescription_id', NEW.id,
                'prescription_number', NEW.prescription_number,
                'patient_name', COALESCE(v_patient.full_name, 'Patient'),
                'recipient_phone', v_patient.phone,
                'storage_path', NEW.storage_path
            ),
            format('rx_signed:%s', NEW.id)
        );
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prescriptions_automation ON public.prescriptions;
CREATE TRIGGER trg_prescriptions_automation
    AFTER INSERT OR UPDATE OF is_signed ON public.prescriptions
    FOR EACH ROW EXECUTE FUNCTION public.trg_prescriptions_emit_automation();

CREATE OR REPLACE FUNCTION public.trg_payments_emit_automation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_patient RECORD;
    v_inv RECORD;
    v_effective_balance NUMERIC;
BEGIN
    SELECT full_name, phone INTO v_patient
    FROM public.patients WHERE id = NEW.patient_id LIMIT 1;
    SELECT invoice_number, balance_amount, total_amount INTO v_inv
    FROM public.invoices WHERE id = NEW.invoice_id LIMIT 1;

    v_effective_balance := GREATEST(
        0,
        COALESCE(v_inv.balance_amount, 0) - CASE WHEN COALESCE(NEW.is_refund, false) THEN -COALESCE(NEW.amount, 0) ELSE COALESCE(NEW.amount, 0) END
    );

    PERFORM public.emit_automation_event(
        NEW.clinic_id,
        'payment.completed',
        'Payment',
        NEW.id,
        NEW.patient_id,
        jsonb_build_object(
            'payment_id', NEW.id,
            'payment_number', NEW.payment_number,
            'invoice_id', NEW.invoice_id,
            'invoice_number', v_inv.invoice_number,
            'amount', NEW.amount,
            'payment_method', NEW.payment_method,
            'balance_amount', v_effective_balance,
            'is_refund', COALESCE(NEW.is_refund, false),
            'patient_name', COALESCE(v_patient.full_name, 'Patient'),
            'recipient_phone', v_patient.phone
        ),
        format('payment_completed:%s', NEW.id)
    );
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_payments_automation ON public.payments;
CREATE TRIGGER trg_payments_automation
    AFTER INSERT ON public.payments
    FOR EACH ROW EXECUTE FUNCTION public.trg_payments_emit_automation();

-- 9. Strict Least-Privilege Function EXECUTE Grants
REVOKE ALL ON FUNCTION public.seed_default_automation_rules(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.seed_default_automation_rules(UUID) TO service_role;

REVOKE ALL ON FUNCTION public.emit_automation_event(UUID, TEXT, TEXT, UUID, UUID, JSONB, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.emit_automation_event(UUID, TEXT, TEXT, UUID, UUID, JSONB, TEXT, UUID) TO service_role;

REVOKE ALL ON FUNCTION public.claim_due_automation_jobs(INT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_automation_jobs(INT, UUID) TO service_role;

REVOKE ALL ON FUNCTION public.emit_my_clinic_automation_event(TEXT, TEXT, UUID, UUID, JSONB, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.emit_my_clinic_automation_event(TEXT, TEXT, UUID, UUID, JSONB, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.retry_automation_job(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.retry_automation_job(UUID) TO authenticated, service_role;

DO $$
DECLARE
    v_tbl TEXT;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        FOREACH v_tbl IN ARRAY ARRAY['automation_rules', 'automation_events', 'automation_jobs'] LOOP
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
SET database_schema_version = '0020'
WHERE clinic_slug = 'cliniq-pilot';
