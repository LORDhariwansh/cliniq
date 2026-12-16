-- ============================================================================
-- CLINIQ Migration 0008: Idempotent Reminder Queue Generator & pg_cron Setup
-- Enqueues due 24h/2h appointment reminders and clinical follow-up reminders
-- cleanly inside PostgreSQL with unique `dedup_key` idempotency protection,
-- and registers a safe pg_cron schedule.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.enqueue_due_reminders()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_now TIMESTAMPTZ := now();
    v_ist_today DATE := (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::DATE;
    v_ist_tomorrow DATE := v_ist_today + 1;
    v_24h_count INT := 0;
    v_2h_count INT := 0;
    v_fu_count INT := 0;
BEGIN
    -- 1. Enqueue 24-hour reminders for tomorrow's active booked appointments
    WITH ins_24h AS (
        INSERT INTO public.notification_jobs (
            clinic_id, patient_id, appointment_id, channel, event_type,
            recipient_phone, template_name, template_params, rendered_message,
            status, retry_count, max_retries, scheduled_for, dedup_key
        )
        SELECT
            a.clinic_id,
            a.patient_id,
            a.id,
            'WHATSAPP',
            'REMINDER_24H',
            p.phone,
            'appointment_reminder',
            json_build_array(to_char(a.appointment_date, 'DD Mon YYYY'), ltrim(to_char(a.start_time, 'FMHH12:MI AM'), '0')),
            format('Reminder: Your CLINIQ dermatology appointment with %s is tomorrow (%s) at %s. Reply STOP to opt out.',
                COALESCE(d.full_name, 'your doctor'),
                to_char(a.appointment_date, 'DD Mon YYYY'),
                ltrim(to_char(a.start_time, 'FMHH12:MI AM'), '0')
            ),
            'PENDING',
            0,
            3,
            v_now,
            'appt_24h_' || a.id::text
        FROM public.appointments a
        JOIN public.patients p ON p.id = a.patient_id AND p.is_deleted = false
        LEFT JOIN public.doctors d ON d.id = a.doctor_id
        JOIN public.whatsapp_ai_configs cfg ON cfg.clinic_id = a.clinic_id AND cfg.is_deleted = false AND cfg.reminder_24h_enabled = true
        LEFT JOIN public.patient_communication_consents pcc ON pcc.clinic_id = a.clinic_id AND pcc.patient_id = p.id AND pcc.is_deleted = false
        WHERE a.is_deleted = false
          AND a.appointment_date = v_ist_tomorrow
          AND a.status IN ('BOOKED', 'CONFIRMED', 'RESCHEDULED')
          AND COALESCE(pcc.whatsapp_opt_in, true) = true
          AND length(regexp_replace(COALESCE(p.phone, ''), '[^0-9]', '', 'g')) >= 10
        ON CONFLICT (clinic_id, dedup_key) WHERE dedup_key IS NOT NULL DO NOTHING
        RETURNING 1
    )
    SELECT count(*) INTO v_24h_count FROM ins_24h;

    -- 2. Enqueue 2-hour reminders for today's upcoming appointments (1h30m to 2h30m ahead IST)
    WITH ins_2h AS (
        INSERT INTO public.notification_jobs (
            clinic_id, patient_id, appointment_id, channel, event_type,
            recipient_phone, template_name, template_params, rendered_message,
            status, retry_count, max_retries, scheduled_for, dedup_key
        )
        SELECT
            a.clinic_id,
            a.patient_id,
            a.id,
            'WHATSAPP',
            'REMINDER_2H',
            p.phone,
            'appointment_reminder',
            json_build_array('Today', ltrim(to_char(a.start_time, 'FMHH12:MI AM'), '0')),
            format('Reminder: Your CLINIQ appointment with %s starts in ~2 hours (%s today). Please arrive 10 mins early.',
                COALESCE(d.full_name, 'your doctor'),
                ltrim(to_char(a.start_time, 'FMHH12:MI AM'), '0')
            ),
            'PENDING',
            0,
            3,
            v_now,
            'appt_2h_' || a.id::text
        FROM public.appointments a
        JOIN public.patients p ON p.id = a.patient_id AND p.is_deleted = false
        LEFT JOIN public.doctors d ON d.id = a.doctor_id
        JOIN public.whatsapp_ai_configs cfg ON cfg.clinic_id = a.clinic_id AND cfg.is_deleted = false AND cfg.reminder_2h_enabled = true
        LEFT JOIN public.patient_communication_consents pcc ON pcc.clinic_id = a.clinic_id AND pcc.patient_id = p.id AND pcc.is_deleted = false
        WHERE a.is_deleted = false
          AND a.appointment_date = v_ist_today
          AND a.status IN ('BOOKED', 'CONFIRMED', 'RESCHEDULED')
          AND ((a.appointment_date + a.start_time) AT TIME ZONE 'Asia/Kolkata')
              BETWEEN (v_now + INTERVAL '90 minutes') AND (v_now + INTERVAL '150 minutes')
          AND COALESCE(pcc.whatsapp_opt_in, true) = true
          AND length(regexp_replace(COALESCE(p.phone, ''), '[^0-9]', '', 'g')) >= 10
        ON CONFLICT (clinic_id, dedup_key) WHERE dedup_key IS NOT NULL DO NOTHING
        RETURNING 1
    )
    SELECT count(*) INTO v_2h_count FROM ins_2h;

    -- 3. Enqueue follow-up reminders due today when no future appointment exists
    WITH ins_fu AS (
        INSERT INTO public.notification_jobs (
            clinic_id, patient_id, appointment_id, channel, event_type,
            recipient_phone, template_name, template_params, rendered_message,
            status, retry_count, max_retries, scheduled_for, dedup_key
        )
        SELECT
            e.clinic_id,
            e.patient_id,
            NULL,
            'WHATSAPP',
            'FOLLOWUP_REMINDER',
            p.phone,
            'followup_reminder',
            json_build_array(p.first_name, to_char(e.follow_up_date, 'DD Mon YYYY')),
            format('Hello %s, your dermatology follow-up review is due today (%s) at CLINIQ. Reply BOOK to schedule your slot.',
                p.full_name,
                to_char(e.follow_up_date, 'DD Mon YYYY')
            ),
            'PENDING',
            0,
            3,
            v_now,
            'followup_' || e.id::text || '_' || v_ist_today::text
        FROM public.encounters e
        JOIN public.patients p ON p.id = e.patient_id AND p.is_deleted = false
        JOIN public.whatsapp_ai_configs cfg ON cfg.clinic_id = e.clinic_id AND cfg.is_deleted = false AND cfg.followup_reminder_enabled = true
        LEFT JOIN public.patient_communication_consents pcc ON pcc.clinic_id = e.clinic_id AND pcc.patient_id = p.id AND pcc.is_deleted = false
        WHERE e.is_deleted = false
          AND e.follow_up_date = v_ist_today
          AND COALESCE(pcc.whatsapp_opt_in, true) = true
          AND length(regexp_replace(COALESCE(p.phone, ''), '[^0-9]', '', 'g')) >= 10
          AND NOT EXISTS (
              SELECT 1 FROM public.appointments a2
              WHERE a2.clinic_id = e.clinic_id
                AND a2.patient_id = e.patient_id
                AND a2.appointment_date >= v_ist_today
                AND a2.is_deleted = false
                AND a2.status NOT IN ('CANCELLED', 'NO_SHOW')
          )
        ON CONFLICT (clinic_id, dedup_key) WHERE dedup_key IS NOT NULL DO NOTHING
        RETURNING 1
    )
    SELECT count(*) INTO v_fu_count FROM ins_fu;

    RETURN jsonb_build_object(
        'enqueued_24h', v_24h_count,
        'enqueued_2h', v_2h_count,
        'enqueued_followup', v_fu_count
    );
END;
$$;

-- Helper invoked by pg_cron to dispatch due reminders via pg_net when vault secret REMINDER_CRON_SECRET is set
CREATE OR REPLACE FUNCTION public.dispatch_reminders_via_cron()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, net, vault
AS $$
DECLARE
    v_cron_secret TEXT;
BEGIN
    PERFORM public.enqueue_due_reminders();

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

-- Register 15-minute pg_cron schedule cleanly without duplicates
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'cliniq_reminder_worker_15m') THEN
            PERFORM cron.schedule(
                'cliniq_reminder_worker_15m',
                '*/15 * * * *',
                'SELECT public.dispatch_reminders_via_cron();'
            );
        END IF;
    END IF;
END $$;
