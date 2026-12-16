-- ============================================================================
-- CLINIQ Migration 0002: Role-Based Row Level Security & Private Storage
-- Enforces tenant & role isolation (RECEPTIONIST vs DOCTOR vs ADMIN vs ANON),
-- protects secret columns, and locks private storage bucket `cliniq-documents`.
-- ============================================================================

-- 1. Column-level credential/secret lockdown on PostgREST
REVOKE SELECT (hashed_password, quick_pin_hash) ON public.users FROM anon, authenticated;
REVOKE SELECT (hashed_password) ON public.vendor_users FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE (
    gemini_api_key_override,
    whatsapp_access_token_override,
    whatsapp_app_secret_override
) ON public.whatsapp_ai_configs FROM anon, authenticated;

-- 2. SECURITY DEFINER Auth & RBAC Helpers (safe search_path, zero recursion)
CREATE OR REPLACE FUNCTION public.get_my_user_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT id
    FROM public.users
    WHERE auth_user_id = auth.uid()
      AND is_active = true
      AND is_deleted = false
    LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.get_my_clinic_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT clinic_id
    FROM public.users
    WHERE auth_user_id = auth.uid()
      AND is_active = true
      AND is_deleted = false
    LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.has_role(p_role TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.users u
        LEFT JOIN public.user_roles ur ON ur.user_id = u.id
        LEFT JOIN public.roles r ON r.id = ur.role_id AND r.is_deleted = false
        WHERE u.auth_user_id = auth.uid()
          AND u.is_active = true
          AND u.is_deleted = false
          AND (u.is_superuser = true OR UPPER(r.name) = UPPER(p_role))
    );
$$;

CREATE OR REPLACE FUNCTION public.has_permission(p_code TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.users u
        LEFT JOIN public.user_roles ur ON ur.user_id = u.id
        LEFT JOIN public.roles r ON r.id = ur.role_id AND r.is_deleted = false
        LEFT JOIN public.role_permissions rp ON rp.role_id = r.id
        LEFT JOIN public.permissions p ON p.id = rp.permission_id AND p.is_deleted = false
        WHERE u.auth_user_id = auth.uid()
          AND u.is_active = true
          AND u.is_deleted = false
          AND (
              u.is_superuser = true
              OR p.code = 'admin:all'
              OR p.code = p_code
          )
    );
$$;

CREATE OR REPLACE FUNCTION public.has_any_permission(p_codes TEXT[])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.users u
        LEFT JOIN public.user_roles ur ON ur.user_id = u.id
        LEFT JOIN public.roles r ON r.id = ur.role_id AND r.is_deleted = false
        LEFT JOIN public.role_permissions rp ON rp.role_id = r.id
        LEFT JOIN public.permissions p ON p.id = rp.permission_id AND p.is_deleted = false
        WHERE u.auth_user_id = auth.uid()
          AND u.is_active = true
          AND u.is_deleted = false
          AND (
              u.is_superuser = true
              OR p.code = 'admin:all'
              OR p.code = ANY(p_codes)
          )
    );
$$;

CREATE OR REPLACE FUNCTION public.get_my_profile()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user RECORD;
    v_roles TEXT[];
    v_perms TEXT[];
BEGIN
    SELECT u.id, u.clinic_id, c.name AS clinic_name, u.username, u.email,
           u.full_name, u.phone, u.is_active, u.is_superuser
    INTO v_user
    FROM public.users u
    JOIN public.clinics c ON c.id = u.clinic_id
    WHERE u.auth_user_id = auth.uid()
      AND u.is_deleted = false
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    SELECT COALESCE(ARRAY_AGG(DISTINCT r.name ORDER BY r.name), ARRAY[]::TEXT[])
    INTO v_roles
    FROM public.user_roles ur
    JOIN public.roles r ON r.id = ur.role_id AND r.is_deleted = false
    WHERE ur.user_id = v_user.id;

    IF v_user.is_superuser THEN
        v_perms := ARRAY['*'];
    ELSE
        SELECT COALESCE(ARRAY_AGG(DISTINCT p.code ORDER BY p.code), ARRAY[]::TEXT[])
        INTO v_perms
        FROM public.user_roles ur
        JOIN public.role_permissions rp ON rp.role_id = ur.role_id
        JOIN public.permissions p ON p.id = rp.permission_id AND p.is_deleted = false
        WHERE ur.user_id = v_user.id;
    END IF;

    RETURN jsonb_build_object(
        'id', v_user.id,
        'clinic_id', v_user.clinic_id,
        'clinic_name', v_user.clinic_name,
        'username', v_user.username,
        'email', v_user.email,
        'full_name', v_user.full_name,
        'phone', v_user.phone,
        'roles', to_jsonb(v_roles),
        'permissions', to_jsonb(v_perms),
        'is_active', v_user.is_active,
        'is_superuser', v_user.is_superuser
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_storage_usage_bytes()
RETURNS BIGINT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, storage
AS $$
    SELECT CASE
        WHEN public.get_my_clinic_id() IS NULL THEN 0
        ELSE COALESCE(
            (
                SELECT SUM(COALESCE((metadata->>'size')::bigint, 0))
                FROM storage.objects
                WHERE bucket_id = 'cliniq-documents'
            ),
            0
        )::bigint
    END;
$$;

-- 3. Enable RLS on EVERY table in public schema
DO $$
DECLARE
    r RECORD;
BEGIN
    FOR r IN
        SELECT tablename FROM pg_tables WHERE schemaname = 'public'
    LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tablename);
    END LOOP;
END $$;

-- 4. Clinic Foundation & Staff Policies
CREATE POLICY clinics_select_own ON public.clinics
    FOR SELECT TO authenticated
    USING (id = public.get_my_clinic_id() AND is_deleted = false);

CREATE POLICY clinics_admin_update ON public.clinics
    FOR UPDATE TO authenticated
    USING (id = public.get_my_clinic_id() AND public.has_role('ADMIN'))
    WITH CHECK (id = public.get_my_clinic_id() AND public.has_role('ADMIN'));

CREATE POLICY clinic_settings_select ON public.clinic_settings
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false);

CREATE POLICY clinic_settings_admin_all ON public.clinic_settings
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN'));

CREATE POLICY doctors_select ON public.doctors
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false);

CREATE POLICY doctors_admin_all ON public.doctors
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN'));

CREATE POLICY rooms_select ON public.rooms
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false);

CREATE POLICY rooms_admin_all ON public.rooms
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN'));

CREATE POLICY users_select_own_or_admin ON public.users
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND (auth_user_id = auth.uid() OR public.has_role('ADMIN'))
    );

CREATE POLICY users_admin_modify ON public.users
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN'));

CREATE POLICY permissions_read_auth ON public.permissions
    FOR SELECT TO authenticated
    USING (is_deleted = false);

CREATE POLICY roles_select_own ON public.roles
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false);

CREATE POLICY role_permissions_select ON public.role_permissions
    FOR SELECT TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.roles r
            WHERE r.id = role_id AND r.clinic_id = public.get_my_clinic_id()
        )
    );

CREATE POLICY user_roles_select ON public.user_roles
    FOR SELECT TO authenticated
    USING (
        user_id = public.get_my_user_id()
        OR public.has_role('ADMIN')
    );

CREATE POLICY user_roles_admin_write ON public.user_roles
    FOR ALL TO authenticated
    USING (
        public.has_role('ADMIN')
        AND EXISTS (
            SELECT 1 FROM public.users u
            WHERE u.id = user_id AND u.clinic_id = public.get_my_clinic_id()
        )
    )
    WITH CHECK (
        public.has_role('ADMIN')
        AND EXISTS (
            SELECT 1 FROM public.users u
            WHERE u.id = user_id AND u.clinic_id = public.get_my_clinic_id()
        )
    );

-- 5. Patients, Histories, Attachments
CREATE POLICY patients_select ON public.patients
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['patients:read', 'appointments:read', 'emr:read', 'billing:read'])
    );

CREATE POLICY patients_write ON public.patients
    FOR ALL TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND public.has_permission('patients:write')
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND public.has_permission('patients:write')
    );

CREATE POLICY histories_select ON public.patient_medical_histories
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['patients:read', 'emr:read'])
    );

CREATE POLICY histories_write ON public.patient_medical_histories
    FOR ALL TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['patients:write', 'emr:write'])
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['patients:write', 'emr:write'])
    );

CREATE POLICY attachments_select ON public.patient_attachments
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['patients:read', 'emr:read'])
    );

CREATE POLICY attachments_write ON public.patient_attachments
    FOR ALL TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['patients:write', 'emr:write'])
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['patients:write', 'emr:write'])
    );

-- 6. Appointments, Schedules & Holidays
CREATE POLICY appointments_select ON public.appointments
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['appointments:read', 'emr:read', 'billing:read'])
    );

CREATE POLICY appointments_write ON public.appointments
    FOR ALL TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['appointments:write', 'emr:write'])
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['appointments:write', 'emr:write'])
    );

CREATE POLICY schedules_select ON public.doctor_schedules
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false);

CREATE POLICY schedules_admin ON public.doctor_schedules
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN'));

CREATE POLICY holidays_select ON public.clinic_holidays
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false);

CREATE POLICY holidays_admin ON public.clinic_holidays
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN'));

-- 7. Doctor-Restricted EMR & Clinical Photography (Reception explicitly DENIED!)
CREATE POLICY encounters_select ON public.encounters
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false AND public.has_permission('emr:read'));

CREATE POLICY encounters_write ON public.encounters
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_permission('emr:write'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_permission('emr:write'));

CREATE POLICY findings_select ON public.examination_findings
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false AND public.has_permission('emr:read'));

CREATE POLICY findings_write ON public.examination_findings
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_permission('emr:write'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_permission('emr:write'));

CREATE POLICY diagnoses_select ON public.diagnoses
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false AND public.has_permission('emr:read'));

CREATE POLICY diagnoses_write ON public.diagnoses
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_permission('emr:write'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_permission('emr:write'));

CREATE POLICY bodymap_select ON public.body_map_annotations
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false AND public.has_permission('emr:read'));

CREATE POLICY bodymap_write ON public.body_map_annotations
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_permission('emr:write'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_permission('emr:write'));

CREATE POLICY photos_select ON public.clinical_photos
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false AND public.has_permission('emr:read'));

CREATE POLICY photos_write ON public.clinical_photos
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_permission('emr:write'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_permission('emr:write'));

-- 8. Prescriptions (Doctor creates/updates; authorized Reception/Pharmacist may view finalized Rx)
CREATE POLICY prescriptions_select ON public.prescriptions
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['prescriptions:read', 'appointments:read', 'billing:read'])
    );

CREATE POLICY prescriptions_write ON public.prescriptions
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_permission('prescriptions:write'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_permission('prescriptions:write'));

CREATE POLICY rx_items_select ON public.prescription_items
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['prescriptions:read', 'appointments:read', 'billing:read'])
    );

CREATE POLICY rx_items_write ON public.prescription_items
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_permission('prescriptions:write'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_permission('prescriptions:write'));

-- 9. Billing & Financial Ledger (Reads governed by RLS; writes go through validated RPCs + billing:write)
CREATE POLICY invoices_select ON public.invoices
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['billing:read', 'reports:read'])
    );

CREATE POLICY invoice_items_select ON public.invoice_items
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['billing:read', 'reports:read'])
    );

CREATE POLICY payments_select ON public.payments
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['billing:read', 'reports:read'])
    );

CREATE POLICY ledger_select ON public.patient_ledger
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['billing:read', 'reports:read'])
    );

-- 10. Procedures & Pharmacy Inventory
CREATE POLICY proc_cat_select ON public.procedure_catalogues
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['procedures:read', 'billing:read'])
    );

CREATE POLICY proc_cat_write ON public.procedure_catalogues
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_permission('procedures:write'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_permission('procedures:write'));

CREATE POLICY pkg_select ON public.treatment_packages
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['procedures:read', 'billing:read'])
    );

CREATE POLICY pkg_write ON public.treatment_packages
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_permission('procedures:write'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_permission('procedures:write'));

CREATE POLICY pat_pkg_select ON public.patient_packages
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['procedures:read', 'billing:read'])
    );

CREATE POLICY pat_pkg_write ON public.patient_packages
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_permission('procedures:write'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_permission('procedures:write'));

CREATE POLICY proc_sess_select ON public.procedure_sessions
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false AND public.has_permission('procedures:read'));

CREATE POLICY proc_sess_write ON public.procedure_sessions
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_permission('procedures:write'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_permission('procedures:write'));

CREATE POLICY suppliers_select ON public.suppliers
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false AND public.has_permission('pharmacy:read'));

CREATE POLICY suppliers_write ON public.suppliers
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_permission('pharmacy:write'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_permission('pharmacy:write'));

CREATE POLICY medicines_select ON public.medicines
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['pharmacy:read', 'prescriptions:read', 'emr:read', 'billing:read'])
    );

CREATE POLICY medicines_write ON public.medicines
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_permission('pharmacy:write'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_permission('pharmacy:write'));

CREATE POLICY batches_select ON public.inventory_batches
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['pharmacy:read', 'emr:read', 'appointments:read'])
    );

CREATE POLICY batches_write ON public.inventory_batches
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_permission('pharmacy:write'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_permission('pharmacy:write'));

CREATE POLICY pharmacy_sales_select ON public.pharmacy_sales
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false AND public.has_any_permission(ARRAY['pharmacy:read', 'billing:read']));

CREATE POLICY pharmacy_sale_items_select ON public.pharmacy_sale_items
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false AND public.has_any_permission(ARRAY['pharmacy:read', 'billing:read']));

-- 11. WhatsApp AI Inbox, FAQs & Notification Logs
CREATE POLICY wa_contacts_select ON public.whatsapp_contacts
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['appointments:read', 'emr:read', 'admin:all'])
    );

CREATE POLICY wa_convs_select ON public.whatsapp_conversations
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['appointments:read', 'emr:read', 'admin:all'])
    );

CREATE POLICY wa_convs_write ON public.whatsapp_conversations
    FOR UPDATE TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['appointments:write', 'emr:write', 'admin:all'])
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['appointments:write', 'emr:write', 'admin:all'])
    );

CREATE POLICY wa_msgs_select ON public.whatsapp_messages
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['appointments:read', 'emr:read', 'admin:all'])
    );

CREATE POLICY wa_faqs_select ON public.whatsapp_faqs
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['appointments:read', 'emr:read', 'admin:all'])
    );

CREATE POLICY wa_faqs_write ON public.whatsapp_faqs
    FOR ALL TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['appointments:write', 'admin:all'])
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['appointments:write', 'admin:all'])
    );

CREATE POLICY wa_msg_tmpls_select ON public.whatsapp_message_templates
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['appointments:read', 'admin:all'])
    );

CREATE POLICY wa_msg_tmpls_admin ON public.whatsapp_message_templates
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN'));

CREATE POLICY wa_tmpls_select ON public.whatsapp_templates
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['appointments:read', 'admin:all'])
    );

CREATE POLICY wa_ai_cfg_select ON public.whatsapp_ai_configs
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['appointments:read', 'emr:read', 'admin:all'])
    );

CREATE POLICY wa_ai_cfg_admin ON public.whatsapp_ai_configs
    FOR UPDATE TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN'));

CREATE POLICY notif_jobs_select ON public.notification_jobs
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['appointments:read', 'emr:read', 'admin:all'])
    );

CREATE POLICY consents_select ON public.patient_communication_consents
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['patients:read', 'appointments:read'])
    );

CREATE POLICY consents_write ON public.patient_communication_consents
    FOR ALL TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['patients:write', 'appointments:write'])
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['patients:write', 'appointments:write'])
    );

-- 12. Audit Logs & Backups
CREATE POLICY audit_logs_admin_select ON public.audit_logs
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN'));

CREATE POLICY audit_logs_auth_insert ON public.audit_logs
    FOR INSERT TO authenticated
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND (user_id IS NULL OR user_id = public.get_my_user_id())
    );

CREATE POLICY backups_admin_select ON public.backup_records
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_role('ADMIN'));

-- ============================================================================
-- 13. Private Storage Bucket `cliniq-documents` + Folder/Role Storage Policies
-- Logical key paths: clinic/patients/<patient_uuid>/<category>/<filename>
-- Categories: prescriptions | reports | documents | images
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'cliniq-documents',
    'cliniq-documents',
    false,
    15728640,
    ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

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
    v_category TEXT;
    v_clinic_id UUID;
BEGIN
    v_clinic_id := public.get_my_clinic_id();
    IF v_clinic_id IS NULL THEN
        RETURN false;
    END IF;

    v_parts := string_to_array(p_object_name, '/');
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
    ELSIF v_category IN ('documents', 'reports') THEN
        RETURN CASE
            WHEN p_write THEN public.has_any_permission(ARRAY['patients:write', 'emr:write'])
            ELSE public.has_any_permission(ARRAY['patients:read', 'emr:read'])
        END;
    END IF;

    RETURN false;
END;
$$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'cliniq_docs_select') THEN
        CREATE POLICY cliniq_docs_select ON storage.objects
            FOR SELECT TO authenticated
            USING (bucket_id = 'cliniq-documents' AND public.can_access_cliniq_storage_object(name, false));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'cliniq_docs_insert') THEN
        CREATE POLICY cliniq_docs_insert ON storage.objects
            FOR INSERT TO authenticated
            WITH CHECK (bucket_id = 'cliniq-documents' AND public.can_access_cliniq_storage_object(name, true));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'cliniq_docs_update') THEN
        CREATE POLICY cliniq_docs_update ON storage.objects
            FOR UPDATE TO authenticated
            USING (bucket_id = 'cliniq-documents' AND public.can_access_cliniq_storage_object(name, true))
            WITH CHECK (bucket_id = 'cliniq-documents' AND public.can_access_cliniq_storage_object(name, true));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'cliniq_docs_delete') THEN
        CREATE POLICY cliniq_docs_delete ON storage.objects
            FOR DELETE TO authenticated
            USING (bucket_id = 'cliniq-documents' AND public.can_access_cliniq_storage_object(name, true));
    END IF;
END $$;
