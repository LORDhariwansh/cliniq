-- ============================================================================
-- CLINIQ Migration 0011: Secure Initial Clinic Bootstrap & Staff Linking RPCs
-- Eliminates chicken-and-egg empty-clinic deadlock without exposing service_role
-- keys or weakening RLS. Supports linking pre-existing Supabase Auth users cleanly.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.can_bootstrap_clinic_admin(p_clinic_code TEXT DEFAULT 'CLINIQ-PILOT')
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_clinic RECORD;
    v_linked_count INT := 0;
    v_caller_linked BOOLEAN := false;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
    END IF;

    SELECT id, code, name INTO v_clinic
    FROM public.clinics
    WHERE lower(code) = lower(trim(COALESCE(p_clinic_code, 'CLINIQ-PILOT')))
      AND is_deleted = false
      AND is_active = true
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('can_bootstrap', false, 'reason', 'Clinic not found');
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.users WHERE auth_user_id = auth.uid() AND is_deleted = false
    ) INTO v_caller_linked;

    SELECT count(*) INTO v_linked_count
    FROM public.users
    WHERE clinic_id = v_clinic.id
      AND auth_user_id IS NOT NULL
      AND is_active = true
      AND is_deleted = false;

    RETURN jsonb_build_object(
        'can_bootstrap', (NOT v_caller_linked AND v_linked_count = 0),
        'clinic_id', v_clinic.id,
        'clinic_name', v_clinic.name,
        'linked_staff_count', v_linked_count
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_initial_clinic_admin(
    p_clinic_code TEXT DEFAULT 'CLINIQ-PILOT',
    p_full_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_auth RECORD;
    v_clinic RECORD;
    v_admin_role_id UUID;
    v_existing_count INT := 0;
    v_user_id UUID;
    v_username TEXT;
    v_display_name TEXT;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
    END IF;

    SELECT id, email, confirmed_at, raw_user_meta_data
    INTO v_auth
    FROM auth.users
    WHERE id = v_uid
    LIMIT 1;

    IF NOT FOUND OR v_auth.confirmed_at IS NULL THEN
        RAISE EXCEPTION 'Verified Supabase Auth account required to claim initial clinic admin' USING ERRCODE = '42501';
    END IF;

    IF EXISTS (SELECT 1 FROM public.users WHERE auth_user_id = v_uid AND is_deleted = false) THEN
        RAISE EXCEPTION 'This Auth account already has a linked clinic profile' USING ERRCODE = '23505';
    END IF;

    SELECT id, name, code INTO v_clinic
    FROM public.clinics
    WHERE lower(code) = lower(trim(COALESCE(p_clinic_code, 'CLINIQ-PILOT')))
      AND is_deleted = false
      AND is_active = true
    LIMIT 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Target clinic not found or inactive' USING ERRCODE = 'P0002';
    END IF;

    -- Prevent race condition on initial bootstrap
    PERFORM pg_advisory_xact_lock(hashtext(v_clinic.id::TEXT));

    SELECT count(*) INTO v_existing_count
    FROM public.users
    WHERE clinic_id = v_clinic.id
      AND auth_user_id IS NOT NULL
      AND is_active = true
      AND is_deleted = false;

    IF v_existing_count > 0 THEN
        RAISE EXCEPTION 'Initial clinic administrator is already provisioned; ask your Clinic Admin to link new staff accounts' USING ERRCODE = '42501';
    END IF;

    SELECT id INTO v_admin_role_id
    FROM public.roles
    WHERE clinic_id = v_clinic.id AND name = 'ADMIN' AND is_deleted = false
    LIMIT 1;

    IF v_admin_role_id IS NULL THEN
        INSERT INTO public.roles (clinic_id, name, description)
        VALUES (v_clinic.id, 'ADMIN', 'Clinic Administrator')
        RETURNING id INTO v_admin_role_id;
    END IF;

    v_display_name := COALESCE(
        NULLIF(trim(p_full_name), ''),
        NULLIF(trim(v_auth.raw_user_meta_data->>'full_name'), ''),
        split_part(COALESCE(v_auth.email, 'admin'), '@', 1)
    );
    v_username := regexp_replace(lower(split_part(COALESCE(v_auth.email, 'admin'), '@', 1)), '[^a-z0-9._-]', '_', 'g') || '_' || substr(v_uid::TEXT, 1, 4);

    INSERT INTO public.users (clinic_id, auth_user_id, username, email, full_name, is_active, is_superuser)
    VALUES (v_clinic.id, v_uid, v_username, lower(v_auth.email), v_display_name, true, false)
    RETURNING id INTO v_user_id;

    INSERT INTO public.user_roles (user_id, role_id)
    VALUES (v_user_id, v_admin_role_id)
    ON CONFLICT DO NOTHING;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (v_clinic.id, v_user_id, 'BOOTSTRAP_CLINIC_ADMIN', 'User', v_user_id::TEXT,
            format('Initial clinic administrator claimed by %s', lower(v_auth.email)));

    RETURN jsonb_build_object('ok', true, 'user_id', v_user_id, 'clinic_id', v_clinic.id, 'role', 'ADMIN');
END;
$$;

CREATE OR REPLACE FUNCTION public.link_clinic_staff_profile(
    p_email TEXT,
    p_role TEXT,
    p_full_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
    v_caller_clinic_id UUID := public.get_my_clinic_id();
    v_caller_user_id UUID := public.get_my_user_id();
    v_is_admin BOOLEAN := public.has_role('ADMIN');
    v_is_doctor BOOLEAN := public.has_role('DOCTOR');
    v_target_email TEXT := lower(trim(COALESCE(p_email, '')));
    v_role_name TEXT := upper(trim(COALESCE(p_role, '')));
    v_auth RECORD;
    v_role_id UUID;
    v_existing_user RECORD;
    v_target_user_id UUID;
    v_username TEXT;
    v_display_name TEXT;
BEGIN
    IF v_caller_clinic_id IS NULL OR (NOT v_is_admin AND NOT v_is_doctor) THEN
        RAISE EXCEPTION 'Unauthorized: only Clinic Administrators or Doctors may link staff profiles' USING ERRCODE = '42501';
    END IF;

    IF v_role_name NOT IN ('RECEPTIONIST', 'PHARMACIST', 'DOCTOR', 'ADMIN') THEN
        RAISE EXCEPTION 'Invalid role: %. Allowed: RECEPTIONIST, PHARMACIST, DOCTOR, ADMIN', v_role_name USING ERRCODE = '22023';
    END IF;

    IF NOT v_is_admin AND v_role_name NOT IN ('RECEPTIONIST', 'PHARMACIST') THEN
        RAISE EXCEPTION 'Doctors may only link RECEPTIONIST or PHARMACIST accounts' USING ERRCODE = '42501';
    END IF;

    IF v_target_email = '' OR position('@' IN v_target_email) = 0 THEN
        RAISE EXCEPTION 'Valid staff email address is required' USING ERRCODE = '22023';
    END IF;

    SELECT id, email, confirmed_at, raw_user_meta_data
    INTO v_auth
    FROM auth.users
    WHERE lower(email) = v_target_email
    LIMIT 1;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'No Supabase Auth account found for email %. Create or invite the user in Supabase Auth first.', v_target_email USING ERRCODE = 'P0002';
    END IF;

    IF v_auth.confirmed_at IS NULL THEN
        RAISE EXCEPTION 'Auth account % has not confirmed its email yet.', v_target_email USING ERRCODE = '42501';
    END IF;

    SELECT id INTO v_role_id
    FROM public.roles
    WHERE clinic_id = v_caller_clinic_id AND name = v_role_name AND is_deleted = false
    LIMIT 1;

    IF v_role_id IS NULL THEN
        INSERT INTO public.roles (clinic_id, name, description)
        VALUES (v_caller_clinic_id, v_role_name, format('%s role', v_role_name))
        RETURNING id INTO v_role_id;
    END IF;

    SELECT * INTO v_existing_user
    FROM public.users
    WHERE auth_user_id = v_auth.id AND is_deleted = false
    LIMIT 1;

    IF FOUND THEN
        IF v_existing_user.clinic_id <> v_caller_clinic_id THEN
            RAISE EXCEPTION 'Auth user belongs to a different clinic tenant' USING ERRCODE = '42501';
        END IF;
        IF NOT v_is_admin AND EXISTS (
            SELECT 1 FROM public.user_roles ur
            JOIN public.roles r ON r.id = ur.role_id
            WHERE ur.user_id = v_existing_user.id AND r.name IN ('ADMIN', 'DOCTOR')
        ) THEN
            RAISE EXCEPTION 'Doctors cannot modify ADMIN or DOCTOR role assignments' USING ERRCODE = '42501';
        END IF;

        v_target_user_id := v_existing_user.id;
        UPDATE public.users
        SET email = v_target_email,
            full_name = COALESCE(NULLIF(trim(p_full_name), ''), full_name),
            is_active = true
        WHERE id = v_target_user_id;
    ELSE
        v_display_name := COALESCE(
            NULLIF(trim(p_full_name), ''),
            NULLIF(trim(v_auth.raw_user_meta_data->>'full_name'), ''),
            split_part(v_target_email, '@', 1)
        );
        v_username := regexp_replace(lower(split_part(v_target_email, '@', 1)), '[^a-z0-9._-]', '_', 'g');
        IF EXISTS (SELECT 1 FROM public.users WHERE username = v_username AND is_deleted = false) THEN
            v_username := v_username || '_' || substr(v_auth.id::TEXT, 1, 4);
        END IF;

        INSERT INTO public.users (clinic_id, auth_user_id, username, email, full_name, is_active, is_superuser)
        VALUES (v_caller_clinic_id, v_auth.id, v_username, v_target_email, v_display_name, true, false)
        RETURNING id INTO v_target_user_id;
    END IF;

    -- Strict portal separation: never mix conflicting roles on one staff login
    IF EXISTS (
        SELECT 1 FROM public.user_roles ur
        JOIN public.roles r ON r.id = ur.role_id
        WHERE ur.user_id = v_target_user_id AND r.name <> v_role_name AND r.is_deleted = false
    ) THEN
        RAISE EXCEPTION 'Account already assigned to another portal role; use a separate Auth login per role' USING ERRCODE = '42501';
    END IF;

    INSERT INTO public.user_roles (user_id, role_id)
    VALUES (v_target_user_id, v_role_id)
    ON CONFLICT DO NOTHING;

    IF v_role_name = 'DOCTOR' THEN
        IF NOT EXISTS (SELECT 1 FROM public.doctors WHERE user_id = v_target_user_id AND is_deleted = false) THEN
            INSERT INTO public.doctors (
                clinic_id, user_id, full_name, qualification, specialization, department,
                registration_number, email, consultation_fee, appointment_duration, is_active
            )
            VALUES (
                v_caller_clinic_id, v_target_user_id,
                COALESCE(NULLIF(trim(p_full_name), ''), split_part(v_target_email, '@', 1)),
                'MBBS, MD (Dermatology)', 'Dermatologist', 'Dermatology',
                'REG-' || upper(substr(v_auth.id::TEXT, 1, 6)), v_target_email, 600, 15, true
            );
        END IF;
    END IF;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (v_caller_clinic_id, v_caller_user_id, 'STAFF_PROFILE_LINKED', 'User', v_target_user_id::TEXT,
            format('Linked %s to role %s in clinic', v_target_email, v_role_name));

    RETURN jsonb_build_object(
        'ok', true,
        'user_id', v_target_user_id,
        'auth_user_id', v_auth.id,
        'email', v_target_email,
        'role', v_role_name,
        'clinic_id', v_caller_clinic_id
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.list_clinic_staff_profiles()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
BEGIN
    IF v_clinic_id IS NULL OR (NOT public.has_role('ADMIN') AND NOT public.has_role('DOCTOR')) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    RETURN COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
            'id', u.id,
            'clinic_id', u.clinic_id,
            'username', u.username,
            'email', u.email,
            'full_name', u.full_name,
            'phone', u.phone,
            'auth_user_id', u.auth_user_id,
            'is_active', u.is_active,
            'roles', COALESCE((
                SELECT jsonb_agg(r.name)
                FROM public.user_roles ur
                JOIN public.roles r ON r.id = ur.role_id AND r.is_deleted = false
                WHERE ur.user_id = u.id
            ), '[]'::JSONB)
        ) ORDER BY u.full_name)
        FROM public.users u
        WHERE u.clinic_id = v_clinic_id AND u.is_deleted = false
    ), '[]'::JSONB);
END;
$$;

REVOKE ALL ON FUNCTION public.can_bootstrap_clinic_admin(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.claim_initial_clinic_admin(TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.link_clinic_staff_profile(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.list_clinic_staff_profiles() FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.can_bootstrap_clinic_admin(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_initial_clinic_admin(TEXT, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.link_clinic_staff_profile(TEXT, TEXT, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.list_clinic_staff_profiles() TO authenticated, service_role;

UPDATE public.saas_clinic_registry
SET database_schema_version = '0011'
WHERE clinic_slug = 'cliniq-pilot';
