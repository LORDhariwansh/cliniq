-- ============================================================================
-- CLINIQ Migration 0005: Operational RPCs, Vendor Zero-Trust Policies & Catalog
-- Adds safe follow-up queue, package punch-card RPC, billing/inventory/WhatsApp
-- aggregators, Vendor RBAC helpers (without patient PHI access), and starter catalog.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.is_vendor_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.vendor_users v
        WHERE v.auth_user_id = auth.uid()
          AND v.is_active = true
          AND v.is_deleted = false
    );
$$;

CREATE OR REPLACE FUNCTION public.get_vendor_profile()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_rec RECORD;
BEGIN
    SELECT id, username, email, full_name, phone, role, is_active
    INTO v_rec
    FROM public.vendor_users
    WHERE auth_user_id = auth.uid()
      AND is_deleted = false
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    RETURN jsonb_build_object(
        'id', v_rec.id,
        'username', v_rec.username,
        'email', v_rec.email,
        'full_name', v_rec.full_name,
        'phone', v_rec.phone,
        'role', v_rec.role,
        'is_active', v_rec.is_active,
        'user_type', 'VENDOR'
    );
END;
$$;

-- Zero-Trust Vendor policies (strictly metadata, monitoring, installations, tickets; NO clinical PHI)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'vendor_users' AND policyname = 'vendor_users_self_select') THEN
        CREATE POLICY vendor_users_self_select ON public.vendor_users
            FOR SELECT TO authenticated
            USING (auth_user_id = auth.uid() OR public.is_vendor_user());
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'clinics' AND policyname = 'clinics_vendor_select') THEN
        CREATE POLICY clinics_vendor_select ON public.clinics
            FOR SELECT TO authenticated
            USING (public.is_vendor_user() AND is_deleted = false);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'clinic_installations' AND policyname = 'installations_select') THEN
        CREATE POLICY installations_select ON public.clinic_installations
            FOR SELECT TO authenticated
            USING (public.is_vendor_user() OR clinic_id = public.get_my_clinic_id());
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'clinic_installations' AND policyname = 'installations_heartbeat') THEN
        CREATE POLICY installations_heartbeat ON public.clinic_installations
            FOR ALL TO authenticated
            USING (public.is_vendor_user() OR clinic_id = public.get_my_clinic_id())
            WITH CHECK (public.is_vendor_user() OR clinic_id = public.get_my_clinic_id());
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'support_tickets' AND policyname = 'tickets_select') THEN
        CREATE POLICY tickets_select ON public.support_tickets
            FOR SELECT TO authenticated
            USING (public.is_vendor_user() OR clinic_id = public.get_my_clinic_id());
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'support_tickets' AND policyname = 'tickets_write') THEN
        CREATE POLICY tickets_write ON public.support_tickets
            FOR ALL TO authenticated
            USING (public.is_vendor_user() OR clinic_id = public.get_my_clinic_id())
            WITH CHECK (public.is_vendor_user() OR clinic_id = public.get_my_clinic_id());
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'remote_support_sessions' AND policyname = 'remote_support_select') THEN
        CREATE POLICY remote_support_select ON public.remote_support_sessions
            FOR SELECT TO authenticated
            USING (public.is_vendor_user() OR clinic_id = public.get_my_clinic_id());
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'remote_support_sessions' AND policyname = 'remote_support_write') THEN
        CREATE POLICY remote_support_write ON public.remote_support_sessions
            FOR ALL TO authenticated
            USING (public.is_vendor_user() OR (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN')))
            WITH CHECK (public.is_vendor_user() OR (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN')));
    END IF;
END $$;

-- 1. Safe Follow-up Queue (exposes clinical diagnosis ONLY to emr:read callers; Reception sees review summary)
CREATE OR REPLACE FUNCTION public.get_followup_queue()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_today DATE := (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::DATE;
    v_can_emr BOOLEAN := public.has_permission('emr:read');
    v_rows JSONB;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['appointments:read', 'emr:read']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(jsonb_agg(item ORDER BY item->>'due_date' ASC), '[]'::JSONB)
    INTO v_rows
    FROM (
        SELECT jsonb_build_object(
            'id', e.id,
            'patient_id', p.id,
            'patient_code', p.patient_id,
            'patient_name', p.full_name,
            'phone', p.phone,
            'diagnosis', CASE WHEN v_can_emr THEN COALESCE(NULLIF(e.assessment, ''), 'Dermatology Review') ELSE 'Scheduled Follow-Up Review' END,
            'original_visit_date', e.encounter_date::TEXT,
            'due_date', e.follow_up_date::TEXT,
            'days_overdue', GREATEST(0, (v_today - e.follow_up_date)),
            'status', CASE
                WHEN EXISTS (
                    SELECT 1 FROM public.appointments a2
                    WHERE a2.clinic_id = v_clinic_id
                      AND a2.patient_id = p.id
                      AND a2.appointment_date >= e.follow_up_date
                      AND a2.is_deleted = false
                      AND a2.status NOT IN ('CANCELLED', 'NO_SHOW')
                ) THEN 'BOOKED'
                WHEN EXISTS (
                    SELECT 1 FROM public.notification_jobs nj
                    WHERE nj.clinic_id = v_clinic_id
                      AND nj.patient_id = p.id
                      AND nj.created_at::DATE >= e.encounter_date
                      AND nj.event_type IN ('FOLLOWUP_REMINDER', 'DIRECT_MESSAGE')
                ) THEN 'NOTIFIED'
                ELSE 'DUE'
            END
        ) AS item
        FROM public.encounters e
        JOIN public.patients p ON p.id = e.patient_id AND p.is_deleted = false
        WHERE e.clinic_id = v_clinic_id
          AND e.is_deleted = false
          AND e.follow_up_date IS NOT NULL
        ORDER BY e.follow_up_date ASC
        LIMIT 100
    ) sub;

    RETURN v_rows;
END;
$$;

-- 2. Daily Billing Summary
CREATE OR REPLACE FUNCTION public.get_daily_billing_summary(p_date DATE DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_target DATE := COALESCE(p_date, (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::DATE);
    v_billed FLOAT := 0;
    v_collected FLOAT := 0;
    v_pending FLOAT := 0;
    v_cash FLOAT := 0;
    v_upi FLOAT := 0;
    v_card FLOAT := 0;
    v_other FLOAT := 0;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['billing:read', 'reports:read']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(SUM(total_amount), 0), COALESCE(SUM(balance_amount), 0)
    INTO v_billed, v_pending
    FROM public.invoices
    WHERE clinic_id = v_clinic_id AND is_deleted = false AND invoice_date = v_target;

    SELECT
        COALESCE(SUM(amount), 0),
        COALESCE(SUM(CASE WHEN lower(payment_method) LIKE '%cash%' THEN amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN lower(payment_method) LIKE '%upi%' THEN amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN lower(payment_method) LIKE '%card%' THEN amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN lower(payment_method) NOT LIKE '%cash%' AND lower(payment_method) NOT LIKE '%upi%' AND lower(payment_method) NOT LIKE '%card%' THEN amount ELSE 0 END), 0)
    INTO v_collected, v_cash, v_upi, v_card, v_other
    FROM public.payments
    WHERE clinic_id = v_clinic_id AND is_deleted = false AND payment_date = v_target;

    RETURN jsonb_build_object(
        'date', v_target::TEXT,
        'total_billed', v_billed,
        'total_collected', v_collected,
        'balance_pending', v_pending,
        'by_payment_method', jsonb_build_object(
            'cash', v_cash,
            'upi', v_upi,
            'card', v_card,
            'other', v_other
        )
    );
END;
$$;

-- 3. Inventory Low-Stock & Expiry Alerts
CREATE OR REPLACE FUNCTION public.get_inventory_alerts()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_today DATE := (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::DATE;
    v_low JSONB;
    v_exp JSONB;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['pharmacy:read', 'appointments:read', 'emr:read']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(jsonb_agg(row_to_json(sub)), '[]'::JSONB) INTO v_low
    FROM (
        SELECT m.id, m.name, m.brand_name, m.reorder_level,
               COALESCE(SUM(b.current_stock), 0)::INT AS current_stock
        FROM public.medicines m
        LEFT JOIN public.inventory_batches b
          ON b.medicine_id = m.id AND b.is_deleted = false AND b.expiry_date >= v_today
        WHERE m.clinic_id = v_clinic_id AND m.is_deleted = false AND m.is_active = true
        GROUP BY m.id, m.name, m.brand_name, m.reorder_level
        HAVING COALESCE(SUM(b.current_stock), 0) <= m.reorder_level
        ORDER BY current_stock ASC
    ) sub;

    SELECT COALESCE(jsonb_agg(row_to_json(sub)), '[]'::JSONB) INTO v_exp
    FROM (
        SELECT b.id, b.batch_number, b.expiry_date::TEXT, b.current_stock,
               m.name AS medicine_name
        FROM public.inventory_batches b
        JOIN public.medicines m ON m.id = b.medicine_id
        WHERE b.clinic_id = v_clinic_id
          AND b.is_deleted = false
          AND b.current_stock > 0
          AND b.expiry_date <= v_today + 60
        ORDER BY b.expiry_date ASC
    ) sub;

    RETURN jsonb_build_object(
        'low_stock', v_low,
        'expiring_soon', v_exp,
        'low_stock_count', jsonb_array_length(v_low),
        'expiring_count', jsonb_array_length(v_exp)
    );
END;
$$;

-- 4. Atomic Treatment Package Assignment
CREATE OR REPLACE FUNCTION public.assign_patient_package_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_pkg_tpl RECORD;
    v_pat_pkg RECORD;
    v_code TEXT;
    v_year TEXT := to_char(CURRENT_DATE, 'YYYY');
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_permission('procedures:write') THEN
        RAISE EXCEPTION 'Unauthorized to assign treatment packages' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_pkg_tpl
    FROM public.treatment_packages
    WHERE id = (p_payload->>'package_id')::UUID
      AND clinic_id = v_clinic_id
      AND is_deleted = false;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Treatment package not found' USING ERRCODE = 'P0002';
    END IF;

    v_code := public.next_clinic_code(v_clinic_id, 'PKG_' || v_year, 'PKG-' || v_year || '-', 4);

    INSERT INTO public.patient_packages (
        clinic_id, patient_id, package_id, package_number,
        purchase_date, expiry_date, total_sessions, completed_sessions,
        remaining_sessions, status, notes
    )
    VALUES (
        v_clinic_id,
        (p_payload->>'patient_id')::UUID,
        v_pkg_tpl.id,
        v_code,
        CURRENT_DATE,
        CURRENT_DATE + make_interval(months => COALESCE(v_pkg_tpl.validity_months, 12)),
        v_pkg_tpl.total_sessions,
        0,
        v_pkg_tpl.total_sessions,
        'ACTIVE',
        NULLIF(p_payload->>'notes', '')
    )
    RETURNING * INTO v_pat_pkg;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (v_clinic_id, v_user_id, 'ASSIGN_PACKAGE', 'PatientPackage', v_pat_pkg.id::TEXT,
            format('Assigned %s (%s sessions) to patient %s', v_code, v_pkg_tpl.total_sessions, p_payload->>'patient_id'));

    RETURN to_jsonb(v_pat_pkg);
END;
$$;

-- 5. WhatsApp Overview Stats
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
    IF v_clinic_id IS NULL THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    RETURN jsonb_build_object(
        'total_conversations', (SELECT count(*) FROM public.whatsapp_conversations WHERE clinic_id = v_clinic_id AND is_deleted = false),
        'new_enquiries', (SELECT count(*) FROM public.whatsapp_conversations WHERE clinic_id = v_clinic_id AND is_deleted = false AND status = 'ACTIVE'),
        'appointments_booked', (SELECT count(*) FROM public.appointments WHERE clinic_id = v_clinic_id AND is_deleted = false AND source = 'WHATSAPP_AI'),
        'appointments_cancelled', (SELECT count(*) FROM public.appointments WHERE clinic_id = v_clinic_id AND is_deleted = false AND source = 'WHATSAPP_AI' AND status = 'CANCELLED'),
        'ai_resolved', (SELECT count(*) FROM public.whatsapp_conversations WHERE clinic_id = v_clinic_id AND is_deleted = false AND status = 'RESOLVED'),
        'handover_needed', (SELECT count(*) FROM public.whatsapp_conversations WHERE clinic_id = v_clinic_id AND is_deleted = false AND status = 'HUMAN_REQUIRED'),
        'unread_conversations', (SELECT count(*) FROM public.whatsapp_conversations WHERE clinic_id = v_clinic_id AND is_deleted = false AND unread_count > 0)
    );
END;
$$;

-- 6. Seed Starter Clinical Medicines, Packages, Notification Templates & Installation Record
DO $$
DECLARE
    v_clinic_id UUID := 'c1148049-f577-4e00-84bf-5a3a688b54e3';
    v_med_id UUID;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.treatment_packages WHERE clinic_id = v_clinic_id) THEN
        INSERT INTO public.treatment_packages (clinic_id, code, name, category, total_sessions, package_price, validity_months, description, is_active) VALUES
            (v_clinic_id, 'PKG-ACNE-6', 'Acne Scar Peel & LED 6-Session Pack', 'Acne', 6, 12000.0, 6, 'Complete 6-session salicylic/glycolic peel program', true),
            (v_clinic_id, 'PKG-PRP-4', 'PRP Hair Restoration 4-Session Pack', 'Trichology', 4, 15000.0, 6, 'Four autologous PRP scalp restoration sessions', true),
            (v_clinic_id, 'PKG-LHR-6', 'Diode Laser Reduction 6-Session Pack', 'Laser', 6, 18000.0, 12, 'Six diode laser sessions with cooling protection', true);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.medicines WHERE clinic_id = v_clinic_id) THEN
        INSERT INTO public.medicines (clinic_id, name, brand_name, generic_name, category, dosage_form, strength, hsn_code, gst_rate, reorder_level, is_active) VALUES
            (v_clinic_id, 'Clindamycin + Adapalene Gel', 'Deriva-CMS Gel', 'Adapalene 0.1% + Clindamycin 1%', 'Topical Anti-Acne', 'Gel', '15g Tube', '30049099', 12.0, 10, true)
            RETURNING id INTO v_med_id;

        INSERT INTO public.inventory_batches (clinic_id, medicine_id, batch_number, expiry_date, mrp, purchase_rate, current_stock, unit_measure) VALUES
            (v_clinic_id, v_med_id, 'BAT-DER-26A', DATE '2027-12-31', 360.0, 240.0, 35, 'Tube');

        INSERT INTO public.medicines (clinic_id, name, brand_name, generic_name, category, dosage_form, strength, hsn_code, gst_rate, reorder_level, is_active) VALUES
            (v_clinic_id, 'Broad Spectrum SPF 50+ Sunscreen', 'UV Doux Silicone Gel', 'SPF 50 PA+++', 'Photoprotection', 'Gel', '50g Tube', '33049990', 18.0, 10, true)
            RETURNING id INTO v_med_id;

        INSERT INTO public.inventory_batches (clinic_id, medicine_id, batch_number, expiry_date, mrp, purchase_rate, current_stock, unit_measure) VALUES
            (v_clinic_id, v_med_id, 'BAT-UVD-26B', DATE '2027-10-31', 699.0, 480.0, 28, 'Tube');

        INSERT INTO public.medicines (clinic_id, name, brand_name, generic_name, category, dosage_form, strength, hsn_code, gst_rate, reorder_level, is_active) VALUES
            (v_clinic_id, 'Azelaic Acid Cream 20%', 'Aziderm 20% Cream', 'Azelaic Acid', 'Pigmentation', 'Cream', '15g Tube', '30049099', 12.0, 8, true)
            RETURNING id INTO v_med_id;

        INSERT INTO public.inventory_batches (clinic_id, medicine_id, batch_number, expiry_date, mrp, purchase_rate, current_stock, unit_measure) VALUES
            (v_clinic_id, v_med_id, 'BAT-AZI-26C', DATE '2027-09-30', 310.0, 210.0, 22, 'Tube');
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.whatsapp_templates WHERE clinic_id = v_clinic_id) THEN
        INSERT INTO public.whatsapp_templates (clinic_id, template_name, category, language, body_text, status, is_active) VALUES
            (v_clinic_id, 'appointment_confirmation', 'UTILITY', 'en', 'Hello {{1}}, your appointment at CLINIQ Dermatology Clinic is confirmed for {{2}} at {{3}}. Token #{{4}}.', 'APPROVED', true),
            (v_clinic_id, 'appointment_reminder', 'UTILITY', 'en', 'Reminder: You have an upcoming consultation at CLINIQ Clinic on {{1}} at {{2}}. Reply STOP to opt out.', 'APPROVED', true),
            (v_clinic_id, 'followup_reminder', 'UTILITY', 'en', 'Hello {{1}}, your dermatology follow-up review is due on {{2}}. Reply BOOK to pick a slot at CLINIQ.', 'APPROVED', true);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.whatsapp_message_templates WHERE clinic_id = v_clinic_id) THEN
        INSERT INTO public.whatsapp_message_templates (clinic_id, template_name, template_type, language, template_content, variables, is_active) VALUES
            (v_clinic_id, 'appointment_confirmation', 'CONFIRMATION', 'en', 'Your appointment with {doctor_name} on {date} at {time} is confirmed at CLINIQ. Appointment ID: {appointment_number}.', '["doctor_name","date","time","appointment_number"]'::json, true),
            (v_clinic_id, 'reminder_24h', 'REMINDER_24H', 'en', 'Reminder: Your CLINIQ consultation with {doctor_name} is tomorrow ({date}) at {time}.', '["doctor_name","date","time"]'::json, true),
            (v_clinic_id, 'reminder_2h', 'REMINDER_2H', 'en', 'Your consultation at CLINIQ with {doctor_name} starts in 2 hours ({time}). Please arrive 10 mins early.', '["doctor_name","time"]'::json, true),
            (v_clinic_id, 'prescription_ready', 'PRESCRIPTION', 'en', 'Your CLINIQ digital prescription ({prescription_number}) is ready. View it securely: {link}', '["prescription_number","link"]'::json, true);
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.clinic_installations WHERE clinic_id = v_clinic_id) THEN
        INSERT INTO public.clinic_installations (clinic_id, installation_id, machine_name, app_version, os_version, database_engine, status, last_heartbeat_at, database_status, backup_status, integration_status, license_type, is_active)
        VALUES (v_clinic_id, 'CLINIQ-PILOT-DESK-01', 'PILOT-CLINIC-PC', '1.0.0', 'Windows 10/11 x64', 'Supabase PostgreSQL Cloud', 'ONLINE', now(), 'HEALTHY', 'CLOUD_MANAGED', 'CONFIGURED', 'PILOT', true);
    END IF;
END $$;
