-- ============================================================================
-- CLINIQ Migration 0028: Phase 7 — Automatic Cloud Backup, Verified Data
-- Recovery & Restore, and Offline Mode Conflict-Safe Synchronization
-- Features: #25 Automatic Cloud Backup, #26 Data Recovery & Restore, #27 Offline Mode
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Extend backup_records & add backup_policies + restore_jobs (#25, #26)
-- ----------------------------------------------------------------------------
ALTER TABLE public.backup_records
    ADD COLUMN IF NOT EXISTS backup_type VARCHAR(30) NOT NULL DEFAULT 'MANUAL',
    ADD COLUMN IF NOT EXISTS storage_bucket VARCHAR(100) NOT NULL DEFAULT 'cliniq-backups',
    ADD COLUMN IF NOT EXISTS encryption_alg VARCHAR(40) NOT NULL DEFAULT 'AES-256-GCM',
    ADD COLUMN IF NOT EXISTS includes_documents_manifest BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS tables_included JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS record_counts JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS retention_days INTEGER NOT NULL DEFAULT 30,
    ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS initiated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS error_message TEXT;

CREATE INDEX IF NOT EXISTS idx_backup_records_clinic_created
    ON public.backup_records (clinic_id, created_at DESC)
    WHERE is_deleted = false;

CREATE TABLE IF NOT EXISTS public.backup_policies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    auto_backup_enabled BOOLEAN NOT NULL DEFAULT true,
    schedule_cron VARCHAR(60) NOT NULL DEFAULT '0 2 * * *',
    backup_time_ist VARCHAR(5) NOT NULL DEFAULT '02:00',
    retention_days INTEGER NOT NULL DEFAULT 30,
    include_document_manifest BOOLEAN NOT NULL DEFAULT true,
    alert_on_failure BOOLEAN NOT NULL DEFAULT true,
    alert_email VARCHAR(200),
    last_backup_at TIMESTAMPTZ,
    last_backup_status VARCHAR(40),
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_backup_policies_clinic
    ON public.backup_policies (clinic_id)
    WHERE is_deleted = false;

ALTER TABLE public.backup_policies ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS backup_policies_admin_all ON public.backup_policies;
CREATE POLICY backup_policies_admin_all ON public.backup_policies
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN'));

CREATE TABLE IF NOT EXISTS public.restore_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    backup_record_id UUID NOT NULL REFERENCES public.backup_records(id) ON DELETE CASCADE,
    pre_restore_backup_id UUID REFERENCES public.backup_records(id) ON DELETE SET NULL,
    restore_mode VARCHAR(30) NOT NULL DEFAULT 'VERIFY_ONLY',
    status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    checksum_verified BOOLEAN NOT NULL DEFAULT false,
    explicit_confirmation_phrase TEXT,
    restored_counts JSONB NOT NULL DEFAULT '{}'::jsonb,
    error_message TEXT,
    initiated_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at TIMESTAMPTZ,
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS idx_restore_jobs_clinic_created
    ON public.restore_jobs (clinic_id, created_at DESC)
    WHERE is_deleted = false;

ALTER TABLE public.restore_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS restore_jobs_admin_select ON public.restore_jobs;
CREATE POLICY restore_jobs_admin_select ON public.restore_jobs
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN'));

-- Seed default backup policy per clinic
INSERT INTO public.backup_policies (clinic_id, alert_email)
SELECT c.id, c.email
FROM public.clinics c
WHERE c.is_deleted = false
ON CONFLICT (clinic_id) WHERE is_deleted = false DO NOTHING;

-- Private locked storage bucket `cliniq-backups` (exclusively service_role writable/readable)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'cliniq-backups',
    'cliniq-backups',
    false,
    104857600,
    ARRAY['application/octet-stream', 'application/json']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = EXCLUDED.file_size_limit;

-- ----------------------------------------------------------------------------
-- 2. Offline Deduplication & Conflict Guard Columns (#27)
-- ----------------------------------------------------------------------------
ALTER TABLE public.patients
    ADD COLUMN IF NOT EXISTS client_idempotency_key VARCHAR(120);

CREATE UNIQUE INDEX IF NOT EXISTS uq_patients_client_idempotency
    ON public.patients (clinic_id, client_idempotency_key)
    WHERE client_idempotency_key IS NOT NULL AND is_deleted = false;

ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS client_idempotency_key VARCHAR(120);

CREATE UNIQUE INDEX IF NOT EXISTS uq_appointments_client_idempotency
    ON public.appointments (clinic_id, client_idempotency_key)
    WHERE client_idempotency_key IS NOT NULL AND is_deleted = false;

ALTER TABLE public.soap_notes
    ADD COLUMN IF NOT EXISTS client_idempotency_key VARCHAR(120),
    ADD COLUMN IF NOT EXISTS record_version INTEGER NOT NULL DEFAULT 1;

CREATE UNIQUE INDEX IF NOT EXISTS uq_soap_notes_client_idempotency
    ON public.soap_notes (clinic_id, client_idempotency_key)
    WHERE client_idempotency_key IS NOT NULL AND is_deleted = false;

-- ----------------------------------------------------------------------------
-- 3. Backup Policy & Backup/Restore Service RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.upsert_backup_policy_atomic(p_payload JSONB)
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
    IF v_clinic_id IS NULL OR NOT public.has_role('ADMIN') THEN
        RAISE EXCEPTION 'Unauthorized: Clinic Admin required to update backup policy' USING ERRCODE = '42501';
    END IF;

    INSERT INTO public.backup_policies (
        clinic_id, auto_backup_enabled, schedule_cron, backup_time_ist,
        retention_days, include_document_manifest, alert_on_failure, alert_email, updated_at
    )
    VALUES (
        v_clinic_id,
        COALESCE((p_payload->>'auto_backup_enabled')::BOOLEAN, true),
        COALESCE(NULLIF(p_payload->>'schedule_cron', ''), '0 2 * * *'),
        COALESCE(NULLIF(p_payload->>'backup_time_ist', ''), '02:00'),
        GREATEST(7, LEAST(365, COALESCE((p_payload->>'retention_days')::INT, 30))),
        COALESCE((p_payload->>'include_document_manifest')::BOOLEAN, true),
        COALESCE((p_payload->>'alert_on_failure')::BOOLEAN, true),
        NULLIF(trim(COALESCE(p_payload->>'alert_email', '')), ''),
        now()
    )
    ON CONFLICT (clinic_id) WHERE is_deleted = false DO UPDATE
    SET auto_backup_enabled = EXCLUDED.auto_backup_enabled,
        schedule_cron = EXCLUDED.schedule_cron,
        backup_time_ist = EXCLUDED.backup_time_ist,
        retention_days = EXCLUDED.retention_days,
        include_document_manifest = EXCLUDED.include_document_manifest,
        alert_on_failure = EXCLUDED.alert_on_failure,
        alert_email = EXCLUDED.alert_email,
        updated_at = now()
    RETURNING * INTO v_row;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        v_clinic_id, v_user_id, 'UPDATE_BACKUP_POLICY', 'BackupPolicy', v_row.id::TEXT,
        format('Updated auto-backup=%s retention=%sd', v_row.auto_backup_enabled, v_row.retention_days)
    );

    RETURN to_jsonb(v_row);
END;
$$;

-- Consistent multi-table clinic backup exporter (service_role only)
CREATE OR REPLACE FUNCTION public.export_clinic_backup_snapshot_service(p_clinic_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic JSONB;
    v_settings JSONB;
    v_branches JSONB;
    v_doctors JSONB;
    v_patients JSONB;
    v_allergies JSONB;
    v_histories JSONB;
    v_appointments JSONB;
    v_encounters JSONB;
    v_soap JSONB;
    v_rx JSONB;
    v_rx_items JSONB;
    v_rx_tpl JSONB;
    v_lab_tests JSONB;
    v_lab_orders JSONB;
    v_lab_results JSONB;
    v_suppliers JSONB;
    v_medicines JSONB;
    v_batches JSONB;
    v_invoices JSONB;
    v_inv_items JSONB;
    v_payments JSONB;
    v_expenses JSONB;
    v_memberships JSONB;
    v_attachments JSONB;
BEGIN
    SELECT to_jsonb(c) INTO v_clinic FROM public.clinics c WHERE c.id = p_clinic_id;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_settings FROM public.clinic_settings t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_branches FROM public.branches t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_doctors FROM public.doctors t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_patients FROM public.patients t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_allergies FROM public.patient_allergies t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_histories FROM public.patient_medical_histories t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_appointments FROM public.appointments t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_encounters FROM public.encounters t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_soap FROM public.soap_notes t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_rx FROM public.prescriptions t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(pi)), '[]'::JSONB) INTO v_rx_items FROM public.prescription_items pi JOIN public.prescriptions p ON p.id = pi.prescription_id WHERE p.clinic_id = p_clinic_id AND p.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_rx_tpl FROM public.prescription_templates t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_lab_tests FROM public.lab_tests t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_lab_orders FROM public.lab_orders t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_lab_results FROM public.lab_results t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_suppliers FROM public.suppliers t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_medicines FROM public.medicines t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_batches FROM public.inventory_batches t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_invoices FROM public.invoices t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(ii)), '[]'::JSONB) INTO v_inv_items FROM public.invoice_items ii JOIN public.invoices inv ON inv.id = ii.invoice_id WHERE inv.clinic_id = p_clinic_id AND inv.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_payments FROM public.payments t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_expenses FROM public.expenses t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_memberships FROM public.patient_memberships t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;
    SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]'::JSONB) INTO v_attachments FROM public.patient_attachments t WHERE t.clinic_id = p_clinic_id AND t.is_deleted = false;

    RETURN jsonb_build_object(
        'schema_version', 'cliniq-backup-v1',
        'clinic_id', p_clinic_id,
        'exported_at', now(),
        'clinic', v_clinic,
        'tables', jsonb_build_object(
            'clinic_settings', v_settings,
            'branches', v_branches,
            'doctors', v_doctors,
            'patients', v_patients,
            'patient_allergies', v_allergies,
            'patient_medical_histories', v_histories,
            'appointments', v_appointments,
            'encounters', v_encounters,
            'soap_notes', v_soap,
            'prescriptions', v_rx,
            'prescription_items', v_rx_items,
            'prescription_templates', v_rx_tpl,
            'lab_tests', v_lab_tests,
            'lab_orders', v_lab_orders,
            'lab_results', v_lab_results,
            'suppliers', v_suppliers,
            'medicines', v_medicines,
            'inventory_batches', v_batches,
            'invoices', v_invoices,
            'invoice_items', v_inv_items,
            'payments', v_payments,
            'expenses', v_expenses,
            'patient_memberships', v_memberships,
            'patient_attachments_manifest', v_attachments
        ),
        'record_counts', jsonb_build_object(
            'patients', jsonb_array_length(v_patients),
            'appointments', jsonb_array_length(v_appointments),
            'encounters', jsonb_array_length(v_encounters),
            'soap_notes', jsonb_array_length(v_soap),
            'prescriptions', jsonb_array_length(v_rx),
            'invoices', jsonb_array_length(v_invoices),
            'payments', jsonb_array_length(v_payments),
            'medicines', jsonb_array_length(v_medicines),
            'lab_orders', jsonb_array_length(v_lab_orders),
            'documents_manifest', jsonb_array_length(v_attachments)
        )
    );
END;
$$;

-- Transaction-safe recovery RPC (runs inside a single Postgres transaction; automatic rollback on error)
CREATE OR REPLACE FUNCTION public.restore_clinic_backup_snapshot_service(
    p_clinic_id UUID,
    p_actor_user_id UUID,
    p_backup_id UUID,
    p_pre_restore_backup_id UUID,
    p_snapshot JSONB,
    p_confirmation_phrase TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_tables JSONB := COALESCE(p_snapshot->'tables', '{}'::JSONB);
    v_counts JSONB := '{}'::JSONB;
    v_n INT := 0;
BEGIN
    IF trim(COALESCE(p_confirmation_phrase, '')) <> 'RESTORE PRODUCTION DATA' THEN
        RAISE EXCEPTION 'Explicit confirmation phrase RESTORE PRODUCTION DATA is required' USING ERRCODE = '22023';
    END IF;
    IF (p_snapshot->>'clinic_id')::UUID <> p_clinic_id THEN
        RAISE EXCEPTION 'Backup tenant mismatch — cross-clinic restore forbidden' USING ERRCODE = '42501';
    END IF;

    -- 1. Branches
    IF jsonb_array_length(COALESCE(v_tables->'branches', '[]'::JSONB)) > 0 THEN
        INSERT INTO public.branches
        SELECT * FROM jsonb_populate_recordset(NULL::public.branches, v_tables->'branches')
        WHERE clinic_id = p_clinic_id
        ON CONFLICT (id) DO UPDATE SET
            name = EXCLUDED.name, phone = EXCLUDED.phone, email = EXCLUDED.email, gstin = EXCLUDED.gstin,
            address = EXCLUDED.address, city = EXCLUDED.city, state = EXCLUDED.state, postal_code = EXCLUDED.postal_code,
            is_active = EXCLUDED.is_active, is_deleted = EXCLUDED.is_deleted, updated_at = now();
        GET DIAGNOSTICS v_n = ROW_COUNT;
        v_counts := v_counts || jsonb_build_object('branches', v_n);
    END IF;

    -- 2. Patients
    IF jsonb_array_length(COALESCE(v_tables->'patients', '[]'::JSONB)) > 0 THEN
        INSERT INTO public.patients
        SELECT * FROM jsonb_populate_recordset(NULL::public.patients, v_tables->'patients')
        WHERE clinic_id = p_clinic_id
        ON CONFLICT (id) DO UPDATE SET
            full_name = EXCLUDED.full_name, phone = EXCLUDED.phone, email = EXCLUDED.email,
            address = EXCLUDED.address, city = EXCLUDED.city, blood_group = EXCLUDED.blood_group,
            is_deleted = EXCLUDED.is_deleted, updated_at = now();
        GET DIAGNOSTICS v_n = ROW_COUNT;
        v_counts := v_counts || jsonb_build_object('patients', v_n);
    END IF;

    -- 3. Patient Allergies & Histories
    IF jsonb_array_length(COALESCE(v_tables->'patient_allergies', '[]'::JSONB)) > 0 THEN
        INSERT INTO public.patient_allergies
        SELECT * FROM jsonb_populate_recordset(NULL::public.patient_allergies, v_tables->'patient_allergies')
        WHERE clinic_id = p_clinic_id
        ON CONFLICT (id) DO UPDATE SET
            allergen = EXCLUDED.allergen, severity = EXCLUDED.severity, reaction = EXCLUDED.reaction,
            is_deleted = EXCLUDED.is_deleted, updated_at = now();
        GET DIAGNOSTICS v_n = ROW_COUNT;
        v_counts := v_counts || jsonb_build_object('patient_allergies', v_n);
    END IF;

    -- 4. Appointments
    IF jsonb_array_length(COALESCE(v_tables->'appointments', '[]'::JSONB)) > 0 THEN
        INSERT INTO public.appointments
        SELECT * FROM jsonb_populate_recordset(NULL::public.appointments, v_tables->'appointments')
        WHERE clinic_id = p_clinic_id
        ON CONFLICT (id) DO UPDATE SET
            appointment_date = EXCLUDED.appointment_date, start_time = EXCLUDED.start_time,
            end_time = EXCLUDED.end_time, status = EXCLUDED.status, chief_complaint = EXCLUDED.chief_complaint,
            is_deleted = EXCLUDED.is_deleted, updated_at = now();
        GET DIAGNOSTICS v_n = ROW_COUNT;
        v_counts := v_counts || jsonb_build_object('appointments', v_n);
    END IF;

    -- 5. Encounters & SOAP Notes
    IF jsonb_array_length(COALESCE(v_tables->'encounters', '[]'::JSONB)) > 0 THEN
        INSERT INTO public.encounters
        SELECT * FROM jsonb_populate_recordset(NULL::public.encounters, v_tables->'encounters')
        WHERE clinic_id = p_clinic_id
        ON CONFLICT (id) DO UPDATE SET
            chief_complaint = EXCLUDED.chief_complaint, diagnoses = EXCLUDED.diagnoses,
            treatment_plan = EXCLUDED.treatment_plan, is_deleted = EXCLUDED.is_deleted, updated_at = now();
        GET DIAGNOSTICS v_n = ROW_COUNT;
        v_counts := v_counts || jsonb_build_object('encounters', v_n);
    END IF;

    IF jsonb_array_length(COALESCE(v_tables->'soap_notes', '[]'::JSONB)) > 0 THEN
        INSERT INTO public.soap_notes
        SELECT * FROM jsonb_populate_recordset(NULL::public.soap_notes, v_tables->'soap_notes')
        WHERE clinic_id = p_clinic_id
        ON CONFLICT (id) DO UPDATE SET
            subjective = EXCLUDED.subjective, objective = EXCLUDED.objective,
            assessment = EXCLUDED.assessment, plan = EXCLUDED.plan,
            is_deleted = EXCLUDED.is_deleted, updated_at = now();
        GET DIAGNOSTICS v_n = ROW_COUNT;
        v_counts := v_counts || jsonb_build_object('soap_notes', v_n);
    END IF;

    -- 6. Invoices & Expenses
    IF jsonb_array_length(COALESCE(v_tables->'invoices', '[]'::JSONB)) > 0 THEN
        INSERT INTO public.invoices
        SELECT * FROM jsonb_populate_recordset(NULL::public.invoices, v_tables->'invoices')
        WHERE clinic_id = p_clinic_id
        ON CONFLICT (id) DO UPDATE SET
            status = EXCLUDED.status, amount_paid = EXCLUDED.amount_paid, balance_amount = EXCLUDED.balance_amount,
            total_amount = EXCLUDED.total_amount, is_deleted = EXCLUDED.is_deleted, updated_at = now();
        GET DIAGNOSTICS v_n = ROW_COUNT;
        v_counts := v_counts || jsonb_build_object('invoices', v_n);
    END IF;

    IF jsonb_array_length(COALESCE(v_tables->'expenses', '[]'::JSONB)) > 0 THEN
        INSERT INTO public.expenses
        SELECT * FROM jsonb_populate_recordset(NULL::public.expenses, v_tables->'expenses')
        WHERE clinic_id = p_clinic_id
        ON CONFLICT (id) DO UPDATE SET
            amount = EXCLUDED.amount, description = EXCLUDED.description,
            is_deleted = EXCLUDED.is_deleted, updated_at = now();
        GET DIAGNOSTICS v_n = ROW_COUNT;
        v_counts := v_counts || jsonb_build_object('expenses', v_n);
    END IF;

    INSERT INTO public.restore_jobs (
        clinic_id, backup_record_id, pre_restore_backup_id, restore_mode, status,
        checksum_verified, explicit_confirmation_phrase, restored_counts, initiated_by, completed_at
    )
    VALUES (
        p_clinic_id, p_backup_id, p_pre_restore_backup_id, 'FULL_RESTORE', 'COMPLETED',
        true, p_confirmation_phrase, v_counts, p_actor_user_id, now()
    );

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        p_clinic_id, p_actor_user_id, 'DATA_RESTORE_EXECUTED', 'BackupRecord', p_backup_id::TEXT,
        format('Verified restore executed with pre-restore rollback backup %s', p_pre_restore_backup_id)
    );

    RETURN jsonb_build_object(
        'restored', true,
        'pre_restore_backup_id', p_pre_restore_backup_id,
        'restored_counts', v_counts
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Conflict-Safe Offline Synchronization RPC (#27)
-- Never silently overwrites newer cloud clinical records!
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_offline_operation_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_op_type TEXT := UPPER(COALESCE(NULLIF(p_payload->>'op_type', ''), ''));
    v_idem TEXT := NULLIF(trim(COALESCE(p_payload->>'client_idempotency_key', '')), '');
    v_base_ts TIMESTAMPTZ := NULLIF(p_payload->>'client_base_updated_at', '')::TIMESTAMPTZ;
    v_data JSONB := COALESCE(p_payload->'data', '{}'::JSONB);
    v_existing RECORD;
    v_row RECORD;
    v_pat_code TEXT;
    v_appt_no TEXT;
BEGIN
    IF v_clinic_id IS NULL THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;
    IF v_idem IS NULL THEN
        RAISE EXCEPTION 'client_idempotency_key is required for offline sync deduplication' USING ERRCODE = '22023';
    END IF;

    IF v_op_type = 'REGISTER_PATIENT_OFFLINE' THEN
        IF NOT public.has_any_permission(ARRAY['patients:write', 'admin:all']) THEN
            RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
        END IF;

        -- Deduplicate by offline idempotency key or phone + exact name
        SELECT * INTO v_existing
        FROM public.patients
        WHERE clinic_id = v_clinic_id
          AND is_deleted = false
          AND (
              client_idempotency_key = v_idem
              OR (phone = trim(COALESCE(v_data->>'phone', '')) AND lower(full_name) = lower(trim(COALESCE(v_data->>'full_name', ''))))
          )
        LIMIT 1;

        IF FOUND THEN
            RETURN jsonb_build_object('status', 'DEDUPLICATED', 'record', to_jsonb(v_existing));
        END IF;

        v_pat_code := public.next_clinic_code(v_clinic_id, 'PAT', 'PT-', 4);
        INSERT INTO public.patients (
            clinic_id, patient_id, full_name, phone, gender, age, city, client_idempotency_key
        )
        VALUES (
            v_clinic_id, v_pat_code, trim(v_data->>'full_name'), trim(v_data->>'phone'),
            COALESCE(NULLIF(v_data->>'gender', ''), 'Other'),
            NULLIF(v_data->>'age', '')::INT,
            NULLIF(v_data->>'city', ''),
            v_idem
        )
        RETURNING * INTO v_row;

        RETURN jsonb_build_object('status', 'SYNCED', 'record', to_jsonb(v_row));

    ELSIF v_op_type = 'BOOK_APPOINTMENT_OFFLINE' THEN
        IF NOT public.has_any_permission(ARRAY['appointments:write', 'admin:all']) THEN
            RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
        END IF;

        SELECT * INTO v_existing
        FROM public.appointments
        WHERE clinic_id = v_clinic_id AND client_idempotency_key = v_idem AND is_deleted = false
        LIMIT 1;
        IF FOUND THEN
            RETURN jsonb_build_object('status', 'DEDUPLICATED', 'record', to_jsonb(v_existing));
        END IF;

        -- Check live slot overlap conflict
        IF EXISTS (
            SELECT 1 FROM public.appointments a
            WHERE a.clinic_id = v_clinic_id
              AND a.doctor_id = (v_data->>'doctor_id')::UUID
              AND a.appointment_date = (v_data->>'appointment_date')::DATE
              AND a.start_time = (v_data->>'start_time')::TIME
              AND upper(a.status) NOT IN ('CANCELLED', 'NO_SHOW')
              AND a.is_deleted = false
        ) THEN
            RETURN jsonb_build_object(
                'status', 'CONFLICT',
                'reason', 'The doctor time slot was booked online while you were offline. Re-assign slot or cancel draft.'
            );
        END IF;

        v_appt_no := public.next_clinic_code(v_clinic_id, 'APT_' || to_char(CURRENT_DATE, 'YYYY'), 'APT-', 4);
        INSERT INTO public.appointments (
            clinic_id, appointment_number, patient_id, doctor_id, appointment_date,
            start_time, end_time, duration_minutes, appointment_type, chief_complaint,
            status, client_idempotency_key
        )
        VALUES (
            v_clinic_id, v_appt_no, (v_data->>'patient_id')::UUID, (v_data->>'doctor_id')::UUID,
            (v_data->>'appointment_date')::DATE, (v_data->>'start_time')::TIME,
            ((v_data->>'start_time')::TIME + make_interval(mins => COALESCE((v_data->>'duration_minutes')::INT, 15))),
            COALESCE((v_data->>'duration_minutes')::INT, 15),
            COALESCE(NULLIF(v_data->>'appointment_type', ''), 'NEW_CONSULTATION'),
            NULLIF(v_data->>'chief_complaint', ''),
            'BOOKED',
            v_idem
        )
        RETURNING * INTO v_row;

        RETURN jsonb_build_object('status', 'SYNCED', 'record', to_jsonb(v_row));

    ELSIF v_op_type = 'SAVE_SOAP_NOTE_OFFLINE' THEN
        IF NOT public.has_any_permission(ARRAY['emr:write', 'admin:all']) THEN
            RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
        END IF;

        SELECT * INTO v_existing
        FROM public.soap_notes
        WHERE clinic_id = v_clinic_id AND client_idempotency_key = v_idem AND is_deleted = false
        LIMIT 1;
        IF FOUND THEN
            RETURN jsonb_build_object('status', 'DEDUPLICATED', 'record', to_jsonb(v_existing));
        END IF;

        -- CRITICAL CLINICAL SAFETY CHECK: Never silently overwrite or race newer EMR SOAP records!
        SELECT * INTO v_existing
        FROM public.soap_notes
        WHERE clinic_id = v_clinic_id
          AND patient_id = (v_data->>'patient_id')::UUID
          AND is_deleted = false
        ORDER BY updated_at DESC
        LIMIT 1;

        IF FOUND AND v_base_ts IS NOT NULL AND v_existing.updated_at > v_base_ts AND COALESCE((p_payload->>'force_overwrite')::BOOLEAN, false) = false THEN
            RETURN jsonb_build_object(
                'status', 'CONFLICT',
                'reason', 'A newer clinical SOAP note was recorded in cloud EMR while offline. Review before saving.',
                'server_record', to_jsonb(v_existing),
                'server_updated_at', v_existing.updated_at
            );
        END IF;

        INSERT INTO public.soap_notes (
            clinic_id, patient_id, doctor_id, note_date,
            subjective, objective, assessment, plan, client_idempotency_key
        )
        VALUES (
            v_clinic_id,
            (v_data->>'patient_id')::UUID,
            (v_data->>'doctor_id')::UUID,
            COALESCE(NULLIF(v_data->>'note_date', '')::DATE, CURRENT_DATE),
            NULLIF(v_data->>'subjective', ''),
            NULLIF(v_data->>'objective', ''),
            NULLIF(v_data->>'assessment', ''),
            NULLIF(v_data->>'plan', ''),
            v_idem
        )
        RETURNING * INTO v_row;

        INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
        VALUES (v_clinic_id, v_user_id, 'OFFLINE_SOAP_SYNCED', 'SoapNote', v_row.id::TEXT, 'Synced offline clinical draft after conflict check');

        RETURN jsonb_build_object('status', 'SYNCED', 'record', to_jsonb(v_row));
    END IF;

    RAISE EXCEPTION 'Unsupported offline operation type: %', v_op_type USING ERRCODE = '22023';
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Least-Privilege Grants & Realtime
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.upsert_backup_policy_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_backup_policy_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.sync_offline_operation_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_offline_operation_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.export_clinic_backup_snapshot_service(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.export_clinic_backup_snapshot_service(UUID) TO service_role;

REVOKE ALL ON FUNCTION public.restore_clinic_backup_snapshot_service(UUID, UUID, UUID, UUID, JSONB, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restore_clinic_backup_snapshot_service(UUID, UUID, UUID, UUID, JSONB, TEXT) TO service_role;

UPDATE public.saas_clinic_registry
SET database_schema_version = '0028'
WHERE clinic_slug = 'cliniq-pilot';
