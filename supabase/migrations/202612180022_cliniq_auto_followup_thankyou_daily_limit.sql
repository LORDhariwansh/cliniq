-- Migration 0022: CLINIQ Zero-Touch Auto Follow-Up, 15-Minute Post-Visit Thank You WhatsApp, and 1-Per-Day WhatsApp Booking Limit
-- Safe, idempotent, preserves existing records and strict clinic isolation + non-PHI messaging rules.

-- 1. Configure 15-minute post-consultation delay on clinic_settings and update existing rows cleanly
ALTER TABLE public.clinic_settings
    ALTER COLUMN feedback_delay_minutes SET DEFAULT 15;

UPDATE public.clinic_settings
SET feedback_delay_minutes = 15,
    updated_at = now()
WHERE feedback_delay_minutes = 60
  AND is_deleted = false;

-- 2. Update default seed function & existing clinic automation rules:
--    a) consultation.completed.feedback_request -> delay_minutes = 15 (Thank You + Feedback)
--    b) followup.created.whatsapp_confirmation -> delay_minutes = 0 (Zero-touch follow-up confirmation)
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
            'followup.created.whatsapp_confirmation',
            'Zero-Touch Auto Follow-Up Booking & Confirmation',
            'Automatically schedule follow-up slot and notify patient on WhatsApp immediately when doctor completes consultation.',
            'PATIENT_COMMUNICATION',
            'followup.created',
            'WHATSAPP_TEMPLATE',
            'WHATSAPP',
            true, 0, NULL, NULL,
            'followup_confirmation',
            '{"redact_clinical_details": true, "auto_schedule_followup": true}'::jsonb,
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
            'Post-Consultation Thank You & Feedback (15m Delay)',
            'Automatically send a polite Thank You message & optional rating link on WhatsApp 15 minutes after consultation completion.',
            'PATIENT_COMMUNICATION',
            'consultation.completed',
            'FEEDBACK_INVITE',
            'WHATSAPP',
            true, 15, NULL, NULL,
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

-- Apply rule updates & upsert followup.created rule for all existing active clinics
UPDATE public.automation_rules
SET title = 'Post-Consultation Thank You & Feedback (15m Delay)',
    description = 'Automatically send a polite Thank You message & optional rating link on WhatsApp 15 minutes after consultation completion.',
    delay_minutes = 15,
    is_enabled = true,
    updated_at = now()
WHERE rule_key = 'consultation.completed.feedback_request'
  AND is_deleted = false;

DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN SELECT id FROM public.clinics WHERE is_deleted = false LOOP
        PERFORM public.seed_default_automation_rules(r.id);
    END LOOP;
END $$;

UPDATE public.automation_rules
SET is_enabled = true,
    delay_minutes = 0,
    updated_at = now()
WHERE rule_key = 'followup.created.whatsapp_confirmation'
  AND is_deleted = false;

-- 3. Automatic Zero-Human-Interaction Follow-Up Slot Scheduler
CREATE OR REPLACE FUNCTION public.auto_schedule_encounter_followup(p_encounter_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_enc RECORD;
    v_existing RECORD;
    v_today_ist DATE := (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::DATE;
    v_now_ist TIME := (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::TIME;
    v_doctor_id UUID;
    v_doc RECORD;
    v_sched RECORD;
    v_dow TEXT;
    v_sched_start TIME;
    v_sched_end TIME;
    v_dur INT := 15;
    v_cursor TIME;
    v_picked TIME := NULL;
    v_end TIME;
    v_booked_starts TIME[];
    v_token INT;
    v_apt_no TEXT;
    v_appt RECORD;
BEGIN
    IF p_encounter_id IS NULL THEN
        RETURN jsonb_build_object('auto_booked', false, 'reason', 'missing_encounter_id');
    END IF;

    SELECT id, clinic_id, patient_id, doctor_id, encounter_date, follow_up_date
    INTO v_enc
    FROM public.encounters
    WHERE id = p_encounter_id AND is_deleted = false
    LIMIT 1;

    IF NOT FOUND OR v_enc.follow_up_date IS NULL THEN
        RETURN jsonb_build_object('auto_booked', false, 'reason', 'no_followup_date');
    END IF;

    -- Do not back-book follow-up dates strictly in the past relative to encounter date or IST today
    IF v_enc.follow_up_date < v_today_ist OR (v_enc.encounter_date IS NOT NULL AND v_enc.follow_up_date < v_enc.encounter_date) THEN
        RETURN jsonb_build_object('auto_booked', false, 'reason', 'past_followup_date');
    END IF;

    PERFORM pg_advisory_xact_lock(
        hashtext(v_enc.clinic_id::TEXT || ':auto_followup:' || v_enc.patient_id::TEXT || ':' || v_enc.follow_up_date::TEXT)
    );

    -- Reuse if an active appointment already exists for this patient on follow_up_date
    SELECT id, appointment_number, start_time, token_number, doctor_id
    INTO v_existing
    FROM public.appointments
    WHERE clinic_id = v_enc.clinic_id
      AND patient_id = v_enc.patient_id
      AND appointment_date = v_enc.follow_up_date
      AND is_deleted = false
      AND status NOT IN ('CANCELLED', 'NO_SHOW')
    ORDER BY created_at DESC
    LIMIT 1;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'auto_booked', true,
            'reused_existing', true,
            'appointment_id', v_existing.id,
            'appointment_number', v_existing.appointment_number,
            'start_time', v_existing.start_time::TEXT,
            'token_number', v_existing.token_number
        );
    END IF;

    -- Check clinic holiday calendar
    IF EXISTS (
        SELECT 1 FROM public.clinic_holidays
        WHERE clinic_id = v_enc.clinic_id
          AND holiday_date = v_enc.follow_up_date
          AND is_deleted = false
    ) THEN
        RETURN jsonb_build_object('auto_booked', false, 'reason', 'clinic_holiday');
    END IF;

    v_doctor_id := v_enc.doctor_id;
    IF v_doctor_id IS NULL THEN
        SELECT id INTO v_doctor_id
        FROM public.doctors
        WHERE clinic_id = v_enc.clinic_id AND is_active = true AND is_deleted = false
        ORDER BY created_at ASC
        LIMIT 1;
    END IF;

    IF v_doctor_id IS NULL THEN
        RETURN jsonb_build_object('auto_booked', false, 'reason', 'no_active_doctor');
    END IF;

    SELECT id, appointment_duration
    INTO v_doc
    FROM public.doctors
    WHERE id = v_doctor_id AND clinic_id = v_enc.clinic_id AND is_deleted = false
    LIMIT 1;

    v_dow := lower(trim(to_char(v_enc.follow_up_date, 'Day')));
    SELECT start_time, end_time, slot_duration
    INTO v_sched
    FROM public.doctor_schedules
    WHERE clinic_id = v_enc.clinic_id
      AND doctor_id = v_doctor_id
      AND lower(day_of_week) = v_dow
      AND is_active = true
      AND is_deleted = false
    LIMIT 1;

    IF NOT FOUND THEN
        IF extract(DOW FROM v_enc.follow_up_date) = 0 THEN
            RETURN jsonb_build_object('auto_booked', false, 'reason', 'sunday_closed');
        END IF;
        v_sched_start := TIME '09:00:00';
        v_sched_end := TIME '18:00:00';
        v_dur := GREATEST(10, COALESCE(v_doc.appointment_duration, 15));
    ELSE
        v_sched_start := v_sched.start_time;
        v_sched_end := v_sched.end_time;
        v_dur := GREATEST(10, COALESCE(v_sched.slot_duration, v_doc.appointment_duration, 15));
    END IF;

    SELECT COALESCE(ARRAY_AGG(start_time), ARRAY[]::TIME[])
    INTO v_booked_starts
    FROM public.appointments
    WHERE clinic_id = v_enc.clinic_id
      AND doctor_id = v_doctor_id
      AND appointment_date = v_enc.follow_up_date
      AND is_deleted = false
      AND is_override = false
      AND status NOT IN ('CANCELLED', 'NO_SHOW');

    -- Prefer mid-morning open slot (>= 10:00 AM) first, then any earlier morning slot
    v_cursor := GREATEST(v_sched_start, TIME '10:00:00');
    WHILE v_cursor + make_interval(mins => v_dur) <= v_sched_end LOOP
        IF NOT (v_cursor = ANY(v_booked_starts))
           AND (v_enc.follow_up_date > v_today_ist OR v_cursor >= v_now_ist) THEN
            v_picked := v_cursor;
            EXIT;
        END IF;
        v_cursor := v_cursor + make_interval(mins => v_dur);
    END LOOP;

    IF v_picked IS NULL THEN
        v_cursor := v_sched_start;
        WHILE v_cursor < LEAST(v_sched_end, TIME '10:00:00') AND v_cursor + make_interval(mins => v_dur) <= v_sched_end LOOP
            IF NOT (v_cursor = ANY(v_booked_starts))
               AND (v_enc.follow_up_date > v_today_ist OR v_cursor >= v_now_ist) THEN
                v_picked := v_cursor;
                EXIT;
            END IF;
            v_cursor := v_cursor + make_interval(mins => v_dur);
        END LOOP;
    END IF;

    IF v_picked IS NULL THEN
        RETURN jsonb_build_object('auto_booked', false, 'reason', 'schedule_full');
    END IF;

    v_end := v_picked + make_interval(mins => v_dur);

    SELECT COALESCE(MAX(token_number), 0) + 1
    INTO v_token
    FROM public.appointments
    WHERE clinic_id = v_enc.clinic_id
      AND appointment_date = v_enc.follow_up_date
      AND is_deleted = false;

    v_apt_no := public.next_clinic_code(
        v_enc.clinic_id,
        'APPT_' || to_char(v_enc.follow_up_date, 'YYYY'),
        'APT-' || to_char(v_enc.follow_up_date, 'YYYY') || '-',
        4
    );

    -- Strictly non-PHI chief_complaint for scheduling visibility without leaking diagnoses
    INSERT INTO public.appointments (
        clinic_id, patient_id, doctor_id, appointment_number,
        appointment_date, start_time, end_time, duration_minutes,
        appointment_type, status, token_number, source,
        chief_complaint, is_override
    )
    VALUES (
        v_enc.clinic_id, v_enc.patient_id, v_doctor_id, v_apt_no,
        v_enc.follow_up_date, v_picked, v_end, v_dur,
        'FOLLOW_UP', 'BOOKED', v_token, 'AUTO_FOLLOWUP',
        'Scheduled follow-up visit', false
    )
    RETURNING * INTO v_appt;

    INSERT INTO public.audit_logs (clinic_id, action, entity_type, entity_id, details)
    VALUES (
        v_enc.clinic_id,
        'AUTO_FOLLOWUP_BOOKED',
        'Appointment',
        v_appt.id::TEXT,
        format('Zero-touch auto-scheduled follow-up %s on %s %s from encounter %s', v_apt_no, v_enc.follow_up_date, v_picked, p_encounter_id)
    );

    RETURN jsonb_build_object(
        'auto_booked', true,
        'reused_existing', false,
        'appointment_id', v_appt.id,
        'appointment_number', v_appt.appointment_number,
        'start_time', v_appt.start_time::TEXT,
        'token_number', v_appt.token_number
    );
END;
$$;

REVOKE ALL ON FUNCTION public.auto_schedule_encounter_followup(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_schedule_encounter_followup(UUID) TO service_role;

-- 4. Update emit_automation_event to avoid duplicate booking confirmation for AUTO_FOLLOWUP
--    (while keeping 24h & 2h reminders & digital check-in links intact!)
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

    SELECT COALESCE(NULLIF(timezone, ''), 'Asia/Kolkata') INTO v_tz
    FROM public.clinic_settings
    WHERE clinic_id = p_clinic_id AND is_deleted = false
    LIMIT 1;
    v_tz := COALESCE(v_tz, 'Asia/Kolkata');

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

    IF v_phone IS NULL AND p_patient_id IS NOT NULL THEN
        SELECT NULLIF(trim(phone), '') INTO v_phone
        FROM public.patients
        WHERE id = p_patient_id AND clinic_id = p_clinic_id AND is_deleted = false
        LIMIT 1;
    END IF;

    IF (p_payload ? 'appointment_date') AND (p_payload ? 'start_time') THEN
        BEGIN
            v_appt_ts := ((p_payload->>'appointment_date') || ' ' || (p_payload->>'start_time'))::TIMESTAMP AT TIME ZONE v_tz;
        EXCEPTION WHEN OTHERS THEN
            v_appt_ts := NULL;
        END;
    END IF;

    FOR v_rule IN
        SELECT *
        FROM public.automation_rules
        WHERE clinic_id = p_clinic_id
          AND event_type = trim(p_event_type)
          AND is_enabled = true
          AND is_deleted = false
        ORDER BY created_at ASC
    LOOP
        IF v_rule.rule_key = 'feedback.low_rating_alert' THEN
            IF COALESCE((p_payload->>'rating')::INT, 5) > COALESCE((v_rule.conditions_json->>'rating_lte')::INT, 3) THEN
                CONTINUE;
            END IF;
        END IF;

        -- Auto-booked follow-ups already trigger dedicated followup.created.whatsapp_confirmation
        IF v_rule.rule_key = 'appointment.created.whatsapp_confirmation'
           AND upper(COALESCE(p_payload->>'source', '')) IN ('AUTO_FOLLOWUP', 'DOCTOR_FOLLOWUP') THEN
            CONTINUE;
        END IF;

        v_scheduled := now() + make_interval(mins => GREATEST(COALESCE(v_rule.delay_minutes, 0), 0));
        IF v_rule.offset_hours IS NOT NULL AND v_appt_ts IS NOT NULL THEN
            v_scheduled := v_appt_ts - make_interval(hours => v_rule.offset_hours);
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

REVOKE ALL ON FUNCTION public.emit_automation_event(UUID, TEXT, TEXT, UUID, UUID, JSONB, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.emit_automation_event(UUID, TEXT, TEXT, UUID, UUID, JSONB, TEXT, UUID) TO service_role;

-- 5. Update encounter trigger so finishing a consultation with follow_up_date automatically:
--    a) Schedules the follow-up slot in public.appointments (zero human action)
--    b) Emits non-PHI followup.created event with booked slot details
--    c) Emits consultation.completed event with doctor_name (triggers 15-min Thank You message)
CREATE OR REPLACE FUNCTION public.trg_encounters_emit_automation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_patient RECORD;
    v_doctor_name TEXT;
    v_payload JSONB;
    v_followup_res JSONB := '{}'::jsonb;
    v_followup_payload JSONB;
BEGIN
    SELECT full_name, phone INTO v_patient
    FROM public.patients WHERE id = NEW.patient_id LIMIT 1;

    IF NEW.doctor_id IS NOT NULL THEN
        SELECT full_name INTO v_doctor_name
        FROM public.doctors WHERE id = NEW.doctor_id LIMIT 1;
    END IF;

    v_payload := jsonb_build_object(
        'encounter_id', NEW.id,
        'appointment_id', NEW.appointment_id,
        'doctor_id', NEW.doctor_id,
        'doctor_name', COALESCE(v_doctor_name, 'your doctor'),
        'patient_name', COALESCE(v_patient.full_name, 'Patient'),
        'recipient_phone', v_patient.phone,
        'encounter_date', NEW.encounter_date::TEXT,
        'follow_up_date', NEW.follow_up_date
    );

    IF TG_OP = 'INSERT' THEN
        PERFORM public.emit_automation_event(
            NEW.clinic_id,
            'consultation.completed',
            CASE WHEN NEW.appointment_id IS NOT NULL THEN 'Appointment' ELSE 'Encounter' END,
            COALESCE(NEW.appointment_id, NEW.id),
            NEW.patient_id,
            v_payload,
            format('consult_completed:appt:%s', COALESCE(NEW.appointment_id, NEW.id))
        );
    END IF;

    IF NEW.follow_up_date IS NOT NULL
       AND (TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.follow_up_date IS DISTINCT FROM OLD.follow_up_date)) THEN
        v_followup_res := public.auto_schedule_encounter_followup(NEW.id);
        v_followup_payload := v_payload || jsonb_build_object(
            'followup_auto_booked', COALESCE((v_followup_res->>'auto_booked')::BOOLEAN, false),
            'followup_appointment_id', v_followup_res->>'appointment_id',
            'followup_appointment_number', v_followup_res->>'appointment_number',
            'followup_start_time', v_followup_res->>'start_time',
            'followup_token_number', v_followup_res->>'token_number',
            'followup_reason', v_followup_res->>'reason'
        );
        PERFORM public.emit_automation_event(
            NEW.clinic_id,
            'followup.created',
            'Encounter',
            NEW.id,
            NEW.patient_id,
            v_followup_payload,
            format('followup_created:%s:%s', NEW.id, NEW.follow_up_date::TEXT)
        );
    END IF;

    RETURN NEW;
END;
$$;

-- Sync finish_consultation_atomic with trigger-based zero-touch auto-followup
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

    -- Read back the follow-up appointment auto-scheduled by trg_encounters_emit_automation
    IF v_follow_date IS NOT NULL THEN
        SELECT id INTO v_followup_id
        FROM public.appointments
        WHERE clinic_id = v_clinic_id
          AND patient_id = v_patient_id
          AND appointment_date = v_follow_date
          AND is_deleted = false
          AND status NOT IN ('CANCELLED', 'NO_SHOW')
        ORDER BY created_at DESC
        LIMIT 1;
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

-- 6. Strict 1-Appointment-Per-Day Limit for WhatsApp Bookings (DB RPC + BEFORE INSERT guard)
CREATE OR REPLACE FUNCTION public.book_whatsapp_appointment_atomic(p_clinic_id UUID, p_payload JSONB)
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
    v_existing_appt RECORD;
BEGIN
    IF p_clinic_id IS NULL OR v_doctor_id IS NULL OR v_date IS NULL OR v_start IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'collision', false, 'reason', 'Missing required booking fields.');
    END IF;

    IF v_age IS NOT NULL AND (v_age < 0 OR v_age > 120) THEN
        v_age := NULL;
    END IF;

    -- Resolve existing patient first so daily lock covers patient_id and phone consistently
    IF v_patient_id IS NOT NULL THEN
        SELECT id, patient_id, full_name, right(regexp_replace(COALESCE(phone, ''), '\D', '', 'g'), 10)
        INTO v_patient_id, v_pt_code, v_patient_name, v_digits10
        FROM public.patients
        WHERE id = v_patient_id AND clinic_id = p_clinic_id AND is_deleted = false
        LIMIT 1;
    END IF;

    IF v_patient_id IS NULL AND length(v_digits10) >= 8 THEN
        SELECT id, patient_id, full_name
        INTO v_patient_id, v_pt_code, v_patient_name
        FROM public.patients
        WHERE clinic_id = p_clinic_id
          AND is_deleted = false
          AND right(regexp_replace(COALESCE(phone, ''), '\D', '', 'g'), 10) = v_digits10
        ORDER BY created_at DESC
        LIMIT 1;
    END IF;

    -- Deterministic lock order: 1) per-person per-day lock, 2) doctor slot lock
    PERFORM pg_advisory_xact_lock(
        hashtext(p_clinic_id::TEXT || ':wa_daily:' || COALESCE(NULLIF(v_digits10, ''), COALESCE(v_patient_id::TEXT, 'none')) || ':' || v_date::TEXT)
    );
    PERFORM pg_advisory_xact_lock(
        hashtext(p_clinic_id::TEXT || '|' || v_doctor_id::TEXT || '|' || v_date::TEXT || '|' || v_start::TEXT)
    );

    -- Strict 1 appointment per person per day from WhatsApp
    SELECT a.id, a.appointment_number, a.appointment_date, a.start_time, a.status,
           COALESCE(d.full_name, 'Clinic Doctor') AS doctor_name
    INTO v_existing_appt
    FROM public.appointments a
    JOIN public.patients p ON p.id = a.patient_id
    LEFT JOIN public.doctors d ON d.id = a.doctor_id
    WHERE a.clinic_id = p_clinic_id
      AND a.appointment_date = v_date
      AND a.is_deleted = false
      AND a.status NOT IN ('CANCELLED', 'NO_SHOW')
      AND (
          (v_patient_id IS NOT NULL AND a.patient_id = v_patient_id)
          OR (
              length(v_digits10) >= 8
              AND right(regexp_replace(COALESCE(p.phone, ''), '\D', '', 'g'), 10) = v_digits10
          )
      )
    ORDER BY a.created_at DESC
    LIMIT 1;

    IF FOUND THEN
        RETURN jsonb_build_object(
            'ok', false,
            'collision', false,
            'same_day_limit', true,
            'existing_appointment', jsonb_build_object(
                'id', v_existing_appt.id,
                'appointment_number', v_existing_appt.appointment_number,
                'appointment_date', v_existing_appt.appointment_date::TEXT,
                'start_time', v_existing_appt.start_time::TEXT,
                'display_time', ltrim(to_char(v_existing_appt.start_time, 'FMHH12:MI AM'), '0'),
                'doctor_name', v_existing_appt.doctor_name,
                'status', v_existing_appt.status
            ),
            'reason', format(
                'Only 1 appointment per person per day can be booked on WhatsApp. You already have %s at %s on %s with %s.',
                v_existing_appt.appointment_number,
                ltrim(to_char(v_existing_appt.start_time, 'FMHH12:MI AM'), '0'),
                v_date::TEXT,
                v_existing_appt.doctor_name
            )
        );
    END IF;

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

-- Database-level BEFORE INSERT guard for any WhatsApp appointment insert path
CREATE OR REPLACE FUNCTION public.trg_enforce_whatsapp_daily_limit()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_digits10 TEXT;
BEGIN
    IF NEW.is_deleted = false
       AND upper(COALESCE(NEW.source, '')) IN ('WHATSAPP', 'WHATSAPP_AI', 'WHATSAPP_BOT')
       AND upper(COALESCE(NEW.status, 'BOOKED')) NOT IN ('CANCELLED', 'NO_SHOW') THEN
        SELECT right(regexp_replace(COALESCE(phone, ''), '\D', '', 'g'), 10)
        INTO v_digits10
        FROM public.patients
        WHERE id = NEW.patient_id AND clinic_id = NEW.clinic_id
        LIMIT 1;

        PERFORM pg_advisory_xact_lock(
            hashtext(NEW.clinic_id::TEXT || ':wa_daily:' || COALESCE(NULLIF(v_digits10, ''), NEW.patient_id::TEXT) || ':' || NEW.appointment_date::TEXT)
        );

        IF EXISTS (
            SELECT 1
            FROM public.appointments a
            JOIN public.patients p ON p.id = a.patient_id
            WHERE a.clinic_id = NEW.clinic_id
              AND a.appointment_date = NEW.appointment_date
              AND a.is_deleted = false
              AND a.status NOT IN ('CANCELLED', 'NO_SHOW')
              AND a.id IS DISTINCT FROM NEW.id
              AND (
                  a.patient_id = NEW.patient_id
                  OR (
                      length(COALESCE(v_digits10, '')) >= 8
                      AND right(regexp_replace(COALESCE(p.phone, ''), '\D', '', 'g'), 10) = v_digits10
                  )
              )
        ) THEN
            RAISE EXCEPTION 'SAME_DAY_LIMIT: Only 1 WhatsApp appointment per person per day is allowed on %.', NEW.appointment_date
                USING ERRCODE = '23505';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_appointments_whatsapp_daily_limit ON public.appointments;
CREATE TRIGGER trg_appointments_whatsapp_daily_limit
    BEFORE INSERT ON public.appointments
    FOR EACH ROW EXECUTE FUNCTION public.trg_enforce_whatsapp_daily_limit();

-- 7. Increase pg_cron frequency to every 2 minutes so 15-minute Thank You messages run promptly
DO $$
DECLARE
    v_job_id BIGINT;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        SELECT jobid INTO v_job_id
        FROM cron.job
        WHERE jobname = 'cliniq_reminder_worker_15m'
        LIMIT 1;

        IF v_job_id IS NOT NULL THEN
            PERFORM cron.alter_job(
                job_id := v_job_id,
                schedule := '*/2 * * * *'
            );
        ELSE
            PERFORM cron.schedule(
                'cliniq_reminder_worker_15m',
                '*/2 * * * *',
                $cron$SELECT public.dispatch_reminders_via_cron();$cron$
            );
        END IF;
    END IF;
END $$;

UPDATE public.saas_clinic_registry
SET database_schema_version = '0022',
    updated_at = now()
WHERE clinic_slug = 'cliniq-pilot'
  AND is_deleted = false;
