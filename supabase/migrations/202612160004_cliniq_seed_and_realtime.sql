-- ============================================================================
-- CLINIQ Migration 0004: Initial Clinic Configuration, RBAC Seed & Realtime
-- Safe, idempotent clinic/role/permission/catalogue seeding (zero plaintext
-- credentials!) + Supabase Realtime publication for live Reception <-> Doctor sync.
-- ============================================================================

DO $$
DECLARE
    v_clinic_id UUID := 'c1148049-f577-4e00-84bf-5a3a688b54e3';
    v_admin_role_id UUID;
    v_doc_role_id UUID;
    v_rec_role_id UUID;
    v_pharm_role_id UUID;
    v_doc_id UUID;
    v_dow TEXT;
BEGIN
    INSERT INTO public.clinics (id, name, code, phone, email, address, city, state, postal_code, tax_id, is_active)
    VALUES (
        v_clinic_id,
        'CLINIQ Dermatology & Hair Clinic',
        'CLINIQ-PILOT',
        '+91 98765 43210',
        'contact@cliniq.local',
        'Suite 101, Medical Enclave',
        'Mumbai',
        'Maharashtra',
        '400001',
        '27AAAAA0000A1Z5',
        true
    )
    ON CONFLICT (id) DO NOTHING;

    IF NOT EXISTS (SELECT 1 FROM public.clinic_settings WHERE clinic_id = v_clinic_id) THEN
        INSERT INTO public.clinic_settings (
            clinic_id, currency, currency_symbol, timezone,
            default_consultation_fee, default_follow_up_fee, default_appointment_duration,
            working_hours, weekly_holidays, invoice_prefix, patient_id_prefix,
            prescription_prefix, receipt_prefix, default_tax_rate,
            prescription_footer, invoice_footer, payment_methods, print_format, departments
        )
        VALUES (
            v_clinic_id, 'INR', '₹', 'Asia/Kolkata',
            600.0, 400.0, 15,
            '{"monday":{"start":"09:00","end":"19:00"},"tuesday":{"start":"09:00","end":"19:00"},"wednesday":{"start":"09:00","end":"19:00"},"thursday":{"start":"09:00","end":"19:00"},"friday":{"start":"09:00","end":"19:00"},"saturday":{"start":"09:00","end":"17:00"}}'::json,
            '["Sunday"]'::json,
            'INV-', 'PT-', 'RX-', 'REC-', 0.0,
            'CLINIQ – Clinic Management System • Follow prescribed topical and oral instructions carefully.',
            'Thank you for choosing CLINIQ.',
            '["Cash","UPI","Debit/Credit Card","Net Banking"]'::json,
            'A4',
            '["Dermatology","Trichology","Cosmetology"]'::json
        );
    END IF;

    -- Seed all 16 permissions cleanly
    INSERT INTO public.permissions (code, name, category, description) VALUES
        ('patients:read', 'View Patients', 'Patients', 'Search & view patient profiles and non-clinical attachments'),
        ('patients:write', 'Register & Edit Patients', 'Patients', 'Register new patients, edit demographics, merge duplicates'),
        ('appointments:read', 'View Appointments', 'Appointments', 'View calendar, live waiting queue and doctor slots'),
        ('appointments:write', 'Manage Appointments', 'Appointments', 'Book, reschedule, cancel and update queue status'),
        ('emr:read', 'View Consultations & EMR', 'Clinical', 'View encounters, lesion morphology, body maps and clinical photos'),
        ('emr:write', 'Record Consultations', 'Clinical', 'Create encounters, body maps and clinical photography'),
        ('prescriptions:read', 'View Prescriptions', 'Prescriptions', 'View finalized patient prescriptions and printouts'),
        ('prescriptions:write', 'Sign Prescriptions', 'Prescriptions', 'Create and sign digital prescriptions'),
        ('procedures:read', 'View Procedures & Packages', 'Procedures', 'View procedure catalogue and package balances'),
        ('procedures:write', 'Record Procedure Sessions', 'Procedures', 'Log sessions and deduct package credits'),
        ('billing:read', 'View Invoices & Ledger', 'Billing', 'Inspect patient invoices, receipts and ledger entries'),
        ('billing:write', 'Create Invoices & Payments', 'Billing', 'Issue invoices and post Cash/UPI/Card payments'),
        ('pharmacy:read', 'View Pharmacy Inventory', 'Pharmacy', 'Inspect medicine catalogue and stock batches'),
        ('pharmacy:write', 'Dispense & Adjust Stock', 'Pharmacy', 'Record sales and manage medicine batches'),
        ('reports:read', 'View Financial & Ops Reports', 'Reports', 'View clinic collection and operational summaries'),
        ('admin:all', 'Clinic Administration', 'Admin', 'Full clinic settings, schedules and staff management')
    ON CONFLICT DO NOTHING;

    -- Seed Roles for CLINIQ-PILOT
    INSERT INTO public.roles (clinic_id, name, description) VALUES
        (v_clinic_id, 'ADMIN', 'Clinic Administrator with full operational access'),
        (v_clinic_id, 'DOCTOR', 'Consulting Doctor with full clinical EMR, photography and prescription authority'),
        (v_clinic_id, 'RECEPTIONIST', 'Front-Desk Receptionist for patient registration, queue, billing and WhatsApp desk'),
        (v_clinic_id, 'PHARMACIST', 'Dispensary and batch stock operator')
    ON CONFLICT DO NOTHING;

    SELECT id INTO v_admin_role_id FROM public.roles WHERE clinic_id = v_clinic_id AND name = 'ADMIN' LIMIT 1;
    SELECT id INTO v_doc_role_id FROM public.roles WHERE clinic_id = v_clinic_id AND name = 'DOCTOR' LIMIT 1;
    SELECT id INTO v_rec_role_id FROM public.roles WHERE clinic_id = v_clinic_id AND name = 'RECEPTIONIST' LIMIT 1;
    SELECT id INTO v_pharm_role_id FROM public.roles WHERE clinic_id = v_clinic_id AND name = 'PHARMACIST' LIMIT 1;

    -- Role -> Permission Mappings
    INSERT INTO public.role_permissions (role_id, permission_id)
    SELECT v_admin_role_id, id FROM public.permissions WHERE is_deleted = false
    ON CONFLICT DO NOTHING;

    INSERT INTO public.role_permissions (role_id, permission_id)
    SELECT v_doc_role_id, id FROM public.permissions
    WHERE code IN (
        'patients:read', 'patients:write', 'appointments:read', 'appointments:write',
        'emr:read', 'emr:write', 'prescriptions:read', 'prescriptions:write',
        'procedures:read', 'procedures:write', 'billing:read', 'reports:read'
    )
    ON CONFLICT DO NOTHING;

    INSERT INTO public.role_permissions (role_id, permission_id)
    SELECT v_rec_role_id, id FROM public.permissions
    WHERE code IN (
        'patients:read', 'patients:write', 'appointments:read', 'appointments:write',
        'billing:read', 'billing:write'
    )
    ON CONFLICT DO NOTHING;

    INSERT INTO public.role_permissions (role_id, permission_id)
    SELECT v_pharm_role_id, id FROM public.permissions
    WHERE code IN (
        'prescriptions:read', 'pharmacy:read', 'pharmacy:write', 'billing:read', 'billing:write'
    )
    ON CONFLICT DO NOTHING;

    -- Default Doctor Profile & Consultation Rooms
    IF NOT EXISTS (SELECT 1 FROM public.doctors WHERE clinic_id = v_clinic_id) THEN
        INSERT INTO public.doctors (
            clinic_id, full_name, qualification, specialization, department,
            registration_number, phone, email, consultation_fee, appointment_duration, is_active
        )
        VALUES (
            v_clinic_id, 'Dr. Sarah Jenkins', 'MBBS, MD (Dermatology)',
            'Consultant Dermatologist & Trichologist', 'Dermatology',
            'MMC-2016-04-1234', '+91 98765 43211', 'doctor@cliniq.local', 600.0, 15, true
        )
        RETURNING id INTO v_doc_id;

        FOREACH v_dow IN ARRAY ARRAY['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] LOOP
            INSERT INTO public.doctor_schedules (
                clinic_id, doctor_id, day_of_week, start_time, end_time, slot_duration, max_patients, is_active
            )
            VALUES (
                v_clinic_id, v_doc_id, v_dow, TIME '09:00:00',
                CASE WHEN v_dow = 'Saturday' THEN TIME '17:00:00' ELSE TIME '19:00:00' END,
                15, 32, true
            );
        END LOOP;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.rooms WHERE clinic_id = v_clinic_id) THEN
        INSERT INTO public.rooms (clinic_id, name, room_type, is_active) VALUES
            (v_clinic_id, 'Consultation Suite 1', 'Consultation', true),
            (v_clinic_id, 'Laser & Cosmetology Room', 'Procedure', true);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.procedure_catalogues WHERE clinic_id = v_clinic_id) THEN
        INSERT INTO public.procedure_catalogues (clinic_id, code, name, category, default_price, duration_minutes, body_area, is_active) VALUES
            (v_clinic_id, 'PROC-PEEL-01', 'Salicylic / Glycolic Chemical Peel', 'Chemical Peel', 2500.0, 30, 'Face', true),
            (v_clinic_id, 'PROC-PRP-01', 'PRP Hair Growth Therapy', 'Trichology', 4500.0, 45, 'Scalp', true),
            (v_clinic_id, 'PROC-LHR-01', 'Diode Laser Hair Reduction (Face/Neck)', 'Laser', 3500.0, 30, 'Face', true);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.whatsapp_ai_configs WHERE clinic_id = v_clinic_id) THEN
        INSERT INTO public.whatsapp_ai_configs (
            clinic_id, ai_enabled, gemini_model, supported_languages, temperature,
            max_history_turns, auto_handover_on_unknown, unknown_threshold,
            require_otp_for_cancel_reschedule, reminder_24h_enabled, reminder_2h_enabled,
            followup_reminder_enabled, advance_booking_days, cancellation_cutoff_hours,
            whatsapp_enabled
        )
        VALUES (
            v_clinic_id, true, 'gemini-3.5-flash-lite', '["en","hi","hinglish"]'::json, 0.2,
            8, true, 2, true, true, true, true, 30, 2, false
        );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.whatsapp_faqs WHERE clinic_id = v_clinic_id) THEN
        INSERT INTO public.whatsapp_faqs (clinic_id, question, answer, category, keywords, language, is_active) VALUES
            (v_clinic_id, 'What are the clinic timings?', 'CLINIQ Dermatology Clinic is open Monday to Friday 9:00 AM - 7:00 PM, Saturday 9:00 AM - 5:00 PM. Closed on Sundays.', 'TIMINGS', '["timing","hours","open","close","kab"]'::json, 'en', true),
            (v_clinic_id, 'What is the consultation fee?', 'New consultation fee is ₹600 and follow-up consultation is ₹400. Payments accepted via Cash, UPI, and Card.', 'FEES', '["fee","charge","cost","price","fees"]'::json, 'en', true);
    END IF;
END $$;

-- ============================================================================
-- Enable Supabase Realtime Synchronization Across Shared Reception <-> Doctor PCs
-- ============================================================================
DO $$
DECLARE
    v_tbl TEXT;
BEGIN
    FOREACH v_tbl IN ARRAY ARRAY[
        'appointments', 'patients', 'encounters', 'prescriptions',
        'invoices', 'payments', 'whatsapp_conversations', 'whatsapp_messages', 'notification_jobs'
    ]
    LOOP
        EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', v_tbl);
        IF NOT EXISTS (
            SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = v_tbl
        ) THEN
            EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
        END IF;
    END LOOP;
END $$;
