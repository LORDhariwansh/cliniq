-- ============================================================================
-- CLINIQ Migration 0026 (Phase 5): Multi-Branch Management, Patient Loyalty &
-- Memberships, Doctor Performance Analytics, Custom Roles & Accountant Role,
-- Login History & Append-Only Audit Log Viewer
-- Additive & idempotent. Preserves all existing tables and clinic RLS isolation.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Multi-Branch Management Schema
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.branches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    code VARCHAR(40) NOT NULL,
    name VARCHAR(200) NOT NULL,
    is_headquarters BOOLEAN NOT NULL DEFAULT false,
    phone VARCHAR(50),
    email VARCHAR(255),
    gstin VARCHAR(30),
    address TEXT,
    city VARCHAR(100),
    state VARCHAR(100),
    postal_code VARCHAR(20),
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_branches_clinic_code
    ON public.branches (clinic_id, upper(code))
    WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_branches_clinic
    ON public.branches (clinic_id)
    WHERE is_deleted = false;

CREATE TABLE IF NOT EXISTS public.branch_staff (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    branch_role VARCHAR(50) NOT NULL DEFAULT 'STAFF',
    is_primary BOOLEAN NOT NULL DEFAULT false,
    can_view_all_branches BOOLEAN NOT NULL DEFAULT false,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_branch_staff_unique
    ON public.branch_staff (branch_id, user_id)
    WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_branch_staff_user
    ON public.branch_staff (clinic_id, user_id)
    WHERE is_deleted = false;

-- Branch attribution columns across existing operational tables
ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS default_branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL;
ALTER TABLE public.doctors
    ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL;
ALTER TABLE public.appointments
    ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL;
ALTER TABLE public.invoices
    ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL;
ALTER TABLE public.inventory_batches
    ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL;
ALTER TABLE public.pharmacy_sales
    ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL;
ALTER TABLE public.expenses
    ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_doctors_branch_id ON public.doctors (branch_id) WHERE branch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_appointments_branch_id ON public.appointments (branch_id) WHERE branch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_invoices_branch_id ON public.invoices (branch_id) WHERE branch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_inventory_batches_branch_id ON public.inventory_batches (branch_id) WHERE branch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pharmacy_sales_branch_id ON public.pharmacy_sales (branch_id) WHERE branch_id IS NOT NULL;

ALTER TABLE public.branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.branch_staff ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS branches_select ON public.branches;
CREATE POLICY branches_select ON public.branches
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false);

DROP POLICY IF EXISTS branches_write ON public.branches;
CREATE POLICY branches_write ON public.branches
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_permission('admin:all'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_permission('admin:all'));

DROP POLICY IF EXISTS branch_staff_select ON public.branch_staff;
CREATE POLICY branch_staff_select ON public.branch_staff
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false);

DROP POLICY IF EXISTS branch_staff_write ON public.branch_staff;
CREATE POLICY branch_staff_write ON public.branch_staff
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_permission('admin:all'))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_permission('admin:all'));

-- ----------------------------------------------------------------------------
-- 2. Patient Loyalty & Membership Management Schema
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.membership_plans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    code VARCHAR(40) NOT NULL,
    name VARCHAR(200) NOT NULL,
    description TEXT,
    tier VARCHAR(40) NOT NULL DEFAULT 'GOLD',
    price NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (price >= 0),
    duration_days INTEGER NOT NULL DEFAULT 365 CHECK (duration_days > 0),
    consultation_discount_pct NUMERIC(5,2) NOT NULL DEFAULT 10,
    procedure_discount_pct NUMERIC(5,2) NOT NULL DEFAULT 10,
    pharmacy_discount_pct NUMERIC(5,2) NOT NULL DEFAULT 5,
    points_multiplier NUMERIC(5,2) NOT NULL DEFAULT 1.0,
    welcome_bonus_points INTEGER NOT NULL DEFAULT 100,
    free_followups_included INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_membership_plans_code
    ON public.membership_plans (clinic_id, upper(code))
    WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_membership_plans_clinic
    ON public.membership_plans (clinic_id)
    WHERE is_deleted = false;

CREATE TABLE IF NOT EXISTS public.patient_memberships (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
    plan_id UUID NOT NULL REFERENCES public.membership_plans(id) ON DELETE RESTRICT,
    membership_number VARCHAR(50) NOT NULL,
    start_date DATE NOT NULL DEFAULT CURRENT_DATE,
    expiry_date DATE NOT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'EXPIRED', 'CANCELLED', 'SUSPENDED')),
    auto_renew BOOLEAN NOT NULL DEFAULT false,
    referral_code VARCHAR(30) NOT NULL,
    referred_by_patient_id UUID REFERENCES public.patients(id) ON DELETE SET NULL,
    points_balance INTEGER NOT NULL DEFAULT 0 CHECK (points_balance >= 0),
    total_points_earned INTEGER NOT NULL DEFAULT 0,
    total_points_redeemed INTEGER NOT NULL DEFAULT 0,
    amount_paid NUMERIC(12,2) NOT NULL DEFAULT 0,
    notes TEXT,
    created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_patient_memberships_no
    ON public.patient_memberships (clinic_id, membership_number)
    WHERE is_deleted = false;
CREATE UNIQUE INDEX IF NOT EXISTS uq_patient_memberships_ref
    ON public.patient_memberships (clinic_id, referral_code)
    WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_patient_memberships_patient
    ON public.patient_memberships (clinic_id, patient_id, expiry_date DESC)
    WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_patient_memberships_plan
    ON public.patient_memberships (plan_id);

CREATE TABLE IF NOT EXISTS public.loyalty_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
    membership_id UUID REFERENCES public.patient_memberships(id) ON DELETE SET NULL,
    transaction_type VARCHAR(30) NOT NULL CHECK (transaction_type IN ('EARN', 'REDEEM', 'BONUS', 'REFERRAL_REWARD', 'EXPIRY_ADJUSTMENT', 'REVERSAL')),
    points_delta INTEGER NOT NULL,
    balance_after INTEGER NOT NULL,
    rupee_value NUMERIC(12,2) NOT NULL DEFAULT 0,
    reference_type VARCHAR(40),
    reference_id UUID,
    description TEXT,
    created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS idx_loyalty_tx_patient
    ON public.loyalty_transactions (clinic_id, patient_id, created_at DESC)
    WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_loyalty_tx_membership
    ON public.loyalty_transactions (membership_id)
    WHERE membership_id IS NOT NULL;

ALTER TABLE public.membership_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patient_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loyalty_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS membership_plans_select ON public.membership_plans;
CREATE POLICY membership_plans_select ON public.membership_plans
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false);

DROP POLICY IF EXISTS membership_plans_write ON public.membership_plans;
CREATE POLICY membership_plans_write ON public.membership_plans
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_any_permission(ARRAY['admin:all', 'billing:write']))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_any_permission(ARRAY['admin:all', 'billing:write']));

DROP POLICY IF EXISTS patient_memberships_select ON public.patient_memberships;
CREATE POLICY patient_memberships_select ON public.patient_memberships
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false AND public.has_any_permission(ARRAY['patients:read', 'billing:read', 'admin:all']));

DROP POLICY IF EXISTS patient_memberships_write ON public.patient_memberships;
CREATE POLICY patient_memberships_write ON public.patient_memberships
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_any_permission(ARRAY['patients:write', 'billing:write', 'admin:all']))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_any_permission(ARRAY['patients:write', 'billing:write', 'admin:all']));

DROP POLICY IF EXISTS loyalty_tx_select ON public.loyalty_transactions;
CREATE POLICY loyalty_tx_select ON public.loyalty_transactions
    FOR SELECT TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND is_deleted = false AND public.has_any_permission(ARRAY['patients:read', 'billing:read', 'admin:all']));

DROP POLICY IF EXISTS loyalty_tx_write ON public.loyalty_transactions;
CREATE POLICY loyalty_tx_write ON public.loyalty_transactions
    FOR ALL TO authenticated
    USING (clinic_id = public.get_my_clinic_id() AND public.has_any_permission(ARRAY['patients:write', 'billing:write', 'admin:all']))
    WITH CHECK (clinic_id = public.get_my_clinic_id() AND public.has_any_permission(ARRAY['patients:write', 'billing:write', 'admin:all']));

-- ----------------------------------------------------------------------------
-- 3. Seed Headquarters Branches, Default Membership Plans & ACCOUNTANT Role
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_clinic RECORD;
    v_hq_id UUID;
    v_acct_role_id UUID;
    v_perm RECORD;
BEGIN
    -- Add extra governance permissions if absent
    INSERT INTO public.permissions (code, name, category, description)
    VALUES
        ('patients:export', 'Export Patient Reports', 'Patients', 'Export clinical lists or audit logs'),
        ('staff:manage', 'Manage Clinic Staff & Roles', 'Admin', 'Create staff accounts and assign permissions')
    ON CONFLICT DO NOTHING;

    FOR v_clinic IN SELECT id, name, phone, email, tax_id, address, city, state, postal_code FROM public.clinics WHERE is_deleted = false LOOP
        -- Seed HQ branch if none exists
        SELECT id INTO v_hq_id
        FROM public.branches
        WHERE clinic_id = v_clinic.id AND is_deleted = false
        ORDER BY is_headquarters DESC, created_at ASC
        LIMIT 1;

        IF v_hq_id IS NULL THEN
            INSERT INTO public.branches (
                clinic_id, code, name, is_headquarters, phone, email, gstin, address, city, state, postal_code, is_active
            )
            VALUES (
                v_clinic.id, 'HQ', COALESCE(v_clinic.name, 'Main Branch') || ' — Main HQ', true,
                v_clinic.phone, v_clinic.email, v_clinic.tax_id, v_clinic.address, v_clinic.city, v_clinic.state, v_clinic.postal_code, true
            )
            RETURNING id INTO v_hq_id;
        END IF;

        -- Seed default membership plans if absent
        IF NOT EXISTS (SELECT 1 FROM public.membership_plans WHERE clinic_id = v_clinic.id AND is_deleted = false) THEN
            INSERT INTO public.membership_plans (
                clinic_id, code, name, description, tier, price, duration_days,
                consultation_discount_pct, procedure_discount_pct, pharmacy_discount_pct,
                points_multiplier, welcome_bonus_points, free_followups_included
            )
            VALUES
                (
                    v_clinic.id, 'CARE-SILVER', 'CLINIQ Care Annual (Silver)',
                    'Annual wellness membership with 10% consultation & procedure savings + loyalty rewards.',
                    'SILVER', 1999, 365, 10, 10, 5, 1.0, 200, 1
                ),
                (
                    v_clinic.id, 'GLOW-PLAT', 'CLINIQ Platinum Care',
                    'Priority VIP care plan with 20% procedure savings, 10% pharmacy savings, 2x loyalty points & 4 free follow-ups.',
                    'PLATINUM', 4999, 365, 15, 20, 10, 2.0, 500, 4
                );
        END IF;

        -- Seed ACCOUNTANT role + financial/reporting permissions per clinic
        SELECT id INTO v_acct_role_id
        FROM public.roles
        WHERE clinic_id = v_clinic.id AND upper(name) = 'ACCOUNTANT' AND is_deleted = false
        LIMIT 1;

        IF v_acct_role_id IS NULL THEN
            INSERT INTO public.roles (clinic_id, name, description)
            VALUES (v_clinic.id, 'ACCOUNTANT', 'Clinic Accountant: Billing, GST, Expenses, Suppliers & Financial Reports')
            RETURNING id INTO v_acct_role_id;
        END IF;

        FOR v_perm IN
            SELECT id FROM public.permissions
            WHERE code IN ('billing:read', 'billing:write', 'reports:read', 'pharmacy:read', 'patients:read')
              AND is_deleted = false
        LOOP
            INSERT INTO public.role_permissions (role_id, permission_id)
            VALUES (v_acct_role_id, v_perm.id)
            ON CONFLICT DO NOTHING;
        END LOOP;
    END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 4. Multi-Branch Atomic RPCs & Consolidated Reporting
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.upsert_branch_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_id UUID := NULLIF(p_payload->>'id', '')::UUID;
    v_code TEXT := UPPER(NULLIF(trim(COALESCE(p_payload->>'code', '')), ''));
    v_name TEXT := NULLIF(trim(COALESCE(p_payload->>'name', '')), '');
    v_row RECORD;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_permission('admin:all') THEN
        RAISE EXCEPTION 'Unauthorized: Clinic Admin privilege required to manage branches' USING ERRCODE = '42501';
    END IF;
    IF v_code IS NULL OR v_name IS NULL THEN
        RAISE EXCEPTION 'Branch code and name are required' USING ERRCODE = '22023';
    END IF;

    IF v_id IS NULL THEN
        INSERT INTO public.branches (
            clinic_id, code, name, is_headquarters, phone, email, gstin, address, city, state, postal_code, is_active
        )
        VALUES (
            v_clinic_id, v_code, v_name, COALESCE((p_payload->>'is_headquarters')::BOOLEAN, false),
            NULLIF(p_payload->>'phone', ''), NULLIF(p_payload->>'email', ''), NULLIF(UPPER(trim(COALESCE(p_payload->>'gstin', ''))), ''),
            NULLIF(p_payload->>'address', ''), NULLIF(p_payload->>'city', ''), NULLIF(p_payload->>'state', ''),
            NULLIF(p_payload->>'postal_code', ''), COALESCE((p_payload->>'is_active')::BOOLEAN, true)
        )
        RETURNING * INTO v_row;
    ELSE
        UPDATE public.branches
        SET code = v_code,
            name = v_name,
            is_headquarters = COALESCE((p_payload->>'is_headquarters')::BOOLEAN, is_headquarters),
            phone = COALESCE(NULLIF(p_payload->>'phone', ''), phone),
            email = COALESCE(NULLIF(p_payload->>'email', ''), email),
            gstin = COALESCE(NULLIF(UPPER(trim(COALESCE(p_payload->>'gstin', ''))), ''), gstin),
            address = COALESCE(NULLIF(p_payload->>'address', ''), address),
            city = COALESCE(NULLIF(p_payload->>'city', ''), city),
            state = COALESCE(NULLIF(p_payload->>'state', ''), state),
            postal_code = COALESCE(NULLIF(p_payload->>'postal_code', ''), postal_code),
            is_active = COALESCE((p_payload->>'is_active')::BOOLEAN, is_active),
            updated_at = now()
        WHERE id = v_id AND clinic_id = v_clinic_id AND is_deleted = false
        RETURNING * INTO v_row;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Branch not found' USING ERRCODE = 'P0002';
        END IF;
    END IF;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        v_clinic_id, v_user_id,
        CASE WHEN v_id IS NULL THEN 'CREATE_BRANCH' ELSE 'UPDATE_BRANCH' END,
        'Branch', v_row.id::TEXT,
        format('Saved clinic branch %s (%s)', v_row.name, v_row.code)
    );

    RETURN to_jsonb(v_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.assign_branch_staff_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_actor_id UUID := public.get_my_user_id();
    v_branch_id UUID := (p_payload->>'branch_id')::UUID;
    v_target_user_id UUID := NULLIF(p_payload->>'user_id', '')::UUID;
    v_doctor_id UUID := NULLIF(p_payload->>'doctor_id', '')::UUID;
    v_row RECORD;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_permission('admin:all') THEN
        RAISE EXCEPTION 'Unauthorized: Admin privilege required' USING ERRCODE = '42501';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.branches WHERE id = v_branch_id AND clinic_id = v_clinic_id AND is_deleted = false) THEN
        RAISE EXCEPTION 'Branch not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_doctor_id IS NOT NULL THEN
        UPDATE public.doctors
        SET branch_id = v_branch_id, updated_at = now()
        WHERE id = v_doctor_id AND clinic_id = v_clinic_id AND is_deleted = false;
    END IF;

    IF v_target_user_id IS NOT NULL THEN
        INSERT INTO public.branch_staff (
            clinic_id, branch_id, user_id, branch_role, is_primary, can_view_all_branches, is_active
        )
        VALUES (
            v_clinic_id, v_branch_id, v_target_user_id,
            COALESCE(NULLIF(p_payload->>'branch_role', ''), 'STAFF'),
            COALESCE((p_payload->>'is_primary')::BOOLEAN, true),
            COALESCE((p_payload->>'can_view_all_branches')::BOOLEAN, false),
            true
        )
        ON CONFLICT (branch_id, user_id) WHERE is_deleted = false DO UPDATE
        SET branch_role = COALESCE(NULLIF(p_payload->>'branch_role', ''), public.branch_staff.branch_role),
            is_primary = COALESCE((p_payload->>'is_primary')::BOOLEAN, public.branch_staff.is_primary),
            can_view_all_branches = COALESCE((p_payload->>'can_view_all_branches')::BOOLEAN, public.branch_staff.can_view_all_branches),
            is_active = true,
            updated_at = now()
        RETURNING * INTO v_row;

        IF COALESCE((p_payload->>'is_primary')::BOOLEAN, false) THEN
            UPDATE public.users SET default_branch_id = v_branch_id WHERE id = v_target_user_id AND clinic_id = v_clinic_id;
        END IF;
    END IF;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        v_clinic_id, v_actor_id, 'ASSIGN_BRANCH_STAFF', 'Branch', v_branch_id::TEXT,
        format('Assigned staff/doctor to branch %s', v_branch_id)
    );

    RETURN COALESCE(to_jsonb(v_row), jsonb_build_object('assigned', true, 'branch_id', v_branch_id));
END;
$$;

CREATE OR REPLACE FUNCTION public.get_consolidated_branch_report(
    p_start_date DATE DEFAULT NULL,
    p_end_date DATE DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_end DATE := COALESCE(p_end_date, (now() AT TIME ZONE 'Asia/Kolkata')::DATE);
    v_start DATE := COALESCE(p_start_date, (date_trunc('month', v_end))::DATE);
    v_branches JSONB;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['reports:read', 'admin:all', 'billing:read']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(jsonb_agg(row_to_json(sub)), '[]'::JSONB) INTO v_branches
    FROM (
        SELECT
            b.id,
            b.code,
            b.name,
            b.city,
            b.state,
            b.is_headquarters,
            b.is_active,
            (SELECT count(*)::INT FROM public.branch_staff bs WHERE bs.branch_id = b.id AND bs.is_deleted = false AND bs.is_active = true) AS staff_count,
            (SELECT count(*)::INT FROM public.doctors d WHERE (d.branch_id = b.id OR (b.is_headquarters AND d.branch_id IS NULL)) AND d.clinic_id = v_clinic_id AND d.is_deleted = false) AS doctors_count,
            (SELECT count(*)::INT FROM public.appointments a WHERE (a.branch_id = b.id OR (b.is_headquarters AND a.branch_id IS NULL)) AND a.clinic_id = v_clinic_id AND a.is_deleted = false AND a.appointment_date BETWEEN v_start AND v_end) AS appointments_count,
            COALESCE((SELECT SUM(inv.total_amount) FROM public.invoices inv WHERE (inv.branch_id = b.id OR (b.is_headquarters AND inv.branch_id IS NULL)) AND inv.clinic_id = v_clinic_id AND inv.is_deleted = false AND inv.invoice_date BETWEEN v_start AND v_end), 0) AS billed_revenue,
            COALESCE((SELECT SUM(inv.amount_paid) FROM public.invoices inv WHERE (inv.branch_id = b.id OR (b.is_headquarters AND inv.branch_id IS NULL)) AND inv.clinic_id = v_clinic_id AND inv.is_deleted = false AND inv.invoice_date BETWEEN v_start AND v_end), 0) AS collected_revenue,
            COALESCE((SELECT SUM(ps.total_amount - COALESCE(ps.returned_amount, 0)) FROM public.pharmacy_sales ps WHERE (ps.branch_id = b.id OR (b.is_headquarters AND ps.branch_id IS NULL)) AND ps.clinic_id = v_clinic_id AND ps.is_deleted = false AND ps.sale_date BETWEEN v_start AND v_end), 0) AS pharmacy_revenue,
            COALESCE((SELECT SUM(ib.current_stock)::INT FROM public.inventory_batches ib WHERE (ib.branch_id = b.id OR (b.is_headquarters AND ib.branch_id IS NULL)) AND ib.clinic_id = v_clinic_id AND ib.is_deleted = false), 0) AS stock_units
        FROM public.branches b
        WHERE b.clinic_id = v_clinic_id AND b.is_deleted = false
        ORDER BY b.is_headquarters DESC, b.name ASC
    ) sub;

    RETURN jsonb_build_object(
        'start_date', v_start,
        'end_date', v_end,
        'branches', v_branches
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Loyalty & Membership Atomic RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.upsert_membership_plan_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_id UUID := NULLIF(p_payload->>'id', '')::UUID;
    v_code TEXT := UPPER(NULLIF(trim(COALESCE(p_payload->>'code', '')), ''));
    v_name TEXT := NULLIF(trim(COALESCE(p_payload->>'name', '')), '');
    v_row RECORD;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['admin:all', 'billing:write']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;
    IF v_code IS NULL OR v_name IS NULL THEN
        RAISE EXCEPTION 'Plan code and name are required' USING ERRCODE = '22023';
    END IF;

    IF v_id IS NULL THEN
        INSERT INTO public.membership_plans (
            clinic_id, code, name, description, tier, price, duration_days,
            consultation_discount_pct, procedure_discount_pct, pharmacy_discount_pct,
            points_multiplier, welcome_bonus_points, free_followups_included, is_active
        )
        VALUES (
            v_clinic_id, v_code, v_name, NULLIF(p_payload->>'description', ''),
            UPPER(COALESCE(NULLIF(p_payload->>'tier', ''), 'GOLD')),
            GREATEST(COALESCE((p_payload->>'price')::NUMERIC, 0), 0),
            GREATEST(COALESCE((p_payload->>'duration_days')::INT, 365), 1),
            GREATEST(COALESCE((p_payload->>'consultation_discount_pct')::NUMERIC, 10), 0),
            GREATEST(COALESCE((p_payload->>'procedure_discount_pct')::NUMERIC, 10), 0),
            GREATEST(COALESCE((p_payload->>'pharmacy_discount_pct')::NUMERIC, 5), 0),
            GREATEST(COALESCE((p_payload->>'points_multiplier')::NUMERIC, 1), 1),
            GREATEST(COALESCE((p_payload->>'welcome_bonus_points')::INT, 100), 0),
            GREATEST(COALESCE((p_payload->>'free_followups_included')::INT, 0), 0),
            COALESCE((p_payload->>'is_active')::BOOLEAN, true)
        )
        RETURNING * INTO v_row;
    ELSE
        UPDATE public.membership_plans
        SET code = v_code,
            name = v_name,
            description = COALESCE(NULLIF(p_payload->>'description', ''), description),
            tier = UPPER(COALESCE(NULLIF(p_payload->>'tier', ''), tier)),
            price = COALESCE((p_payload->>'price')::NUMERIC, price),
            duration_days = COALESCE((p_payload->>'duration_days')::INT, duration_days),
            consultation_discount_pct = COALESCE((p_payload->>'consultation_discount_pct')::NUMERIC, consultation_discount_pct),
            procedure_discount_pct = COALESCE((p_payload->>'procedure_discount_pct')::NUMERIC, procedure_discount_pct),
            pharmacy_discount_pct = COALESCE((p_payload->>'pharmacy_discount_pct')::NUMERIC, pharmacy_discount_pct),
            points_multiplier = COALESCE((p_payload->>'points_multiplier')::NUMERIC, points_multiplier),
            welcome_bonus_points = COALESCE((p_payload->>'welcome_bonus_points')::INT, welcome_bonus_points),
            free_followups_included = COALESCE((p_payload->>'free_followups_included')::INT, free_followups_included),
            is_active = COALESCE((p_payload->>'is_active')::BOOLEAN, is_active),
            updated_at = now()
        WHERE id = v_id AND clinic_id = v_clinic_id AND is_deleted = false
        RETURNING * INTO v_row;
    END IF;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (v_clinic_id, v_user_id, 'UPSERT_MEMBERSHIP_PLAN', 'MembershipPlan', v_row.id::TEXT, v_row.name);
    RETURN to_jsonb(v_row);
END;
$$;

CREATE OR REPLACE FUNCTION public.enroll_patient_membership_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_patient_id UUID := (p_payload->>'patient_id')::UUID;
    v_plan_id UUID := (p_payload->>'plan_id')::UUID;
    v_start DATE := COALESCE(NULLIF(p_payload->>'start_date', '')::DATE, (now() AT TIME ZONE 'Asia/Kolkata')::DATE);
    v_ref_code_input TEXT := UPPER(NULLIF(trim(COALESCE(p_payload->>'referred_by_code', '')), ''));
    v_plan RECORD;
    v_referrer RECORD;
    v_mem RECORD;
    v_mem_no TEXT;
    v_ref_code TEXT;
    v_year TEXT := to_char(CURRENT_DATE, 'YYYY');
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['patients:write', 'billing:write', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_plan FROM public.membership_plans WHERE id = v_plan_id AND clinic_id = v_clinic_id AND is_deleted = false;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Membership plan not found' USING ERRCODE = 'P0002';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.patients WHERE id = v_patient_id AND clinic_id = v_clinic_id AND is_deleted = false) THEN
        RAISE EXCEPTION 'Patient not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_ref_code_input IS NOT NULL THEN
        SELECT * INTO v_referrer
        FROM public.patient_memberships
        WHERE clinic_id = v_clinic_id AND referral_code = v_ref_code_input AND is_deleted = false AND patient_id <> v_patient_id
        LIMIT 1;
    END IF;

    v_mem_no := public.next_clinic_code(v_clinic_id, 'MEM_' || v_year, 'MEM-' || v_year || '-', 4);
    v_ref_code := 'REF-' || UPPER(substr(md5(gen_random_uuid()::TEXT), 1, 6));

    INSERT INTO public.patient_memberships (
        clinic_id, patient_id, plan_id, membership_number, start_date, expiry_date, status,
        auto_renew, referral_code, referred_by_patient_id, points_balance, total_points_earned,
        amount_paid, notes, created_by
    )
    VALUES (
        v_clinic_id, v_patient_id, v_plan_id, v_mem_no, v_start, (v_start + v_plan.duration_days), 'ACTIVE',
        COALESCE((p_payload->>'auto_renew')::BOOLEAN, false), v_ref_code, v_referrer.patient_id,
        v_plan.welcome_bonus_points, v_plan.welcome_bonus_points,
        COALESCE((p_payload->>'amount_paid')::NUMERIC, v_plan.price),
        NULLIF(p_payload->>'notes', ''), v_user_id
    )
    RETURNING * INTO v_mem;

    IF v_plan.welcome_bonus_points > 0 THEN
        INSERT INTO public.loyalty_transactions (
            clinic_id, patient_id, membership_id, transaction_type, points_delta, balance_after,
            rupee_value, reference_type, reference_id, description, created_by
        )
        VALUES (
            v_clinic_id, v_patient_id, v_mem.id, 'BONUS', v_plan.welcome_bonus_points, v_plan.welcome_bonus_points,
            v_plan.welcome_bonus_points, 'PatientMembership', v_mem.id,
            format('Welcome points for %s (%s)', v_plan.name, v_mem_no), v_user_id
        );
    END IF;

    -- Award referrer 250 bonus points if a valid clinic member referral code was used
    IF v_referrer.id IS NOT NULL THEN
        UPDATE public.patient_memberships
        SET points_balance = points_balance + 250,
            total_points_earned = total_points_earned + 250,
            updated_at = now()
        WHERE id = v_referrer.id;

        INSERT INTO public.loyalty_transactions (
            clinic_id, patient_id, membership_id, transaction_type, points_delta,
            balance_after, rupee_value, reference_type, reference_id, description, created_by
        )
        VALUES (
            v_clinic_id, v_referrer.patient_id, v_referrer.id, 'REFERRAL_REWARD', 250,
            v_referrer.points_balance + 250, 250, 'PatientMembership', v_mem.id,
            format('Referral reward from %s (%s)', v_mem_no, v_ref_code_input), v_user_id
        );
    END IF;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        v_clinic_id, v_user_id, 'ENROLL_MEMBERSHIP', 'PatientMembership', v_mem.id::TEXT,
        format('Enrolled patient in %s (%s)', v_plan.name, v_mem_no)
    );

    RETURN to_jsonb(v_mem);
END;
$$;

CREATE OR REPLACE FUNCTION public.record_loyalty_points_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_membership_id UUID := (p_payload->>'membership_id')::UUID;
    v_type TEXT := UPPER(COALESCE(NULLIF(p_payload->>'transaction_type', ''), 'EARN'));
    v_pts INT := ABS(COALESCE((p_payload->>'points')::INT, 0));
    v_mem RECORD;
    v_delta INT;
    v_after INT;
    v_tx RECORD;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['patients:write', 'billing:write', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;
    IF v_pts <= 0 THEN
        RAISE EXCEPTION 'Points must be positive' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_mem
    FROM public.patient_memberships
    WHERE id = v_membership_id AND clinic_id = v_clinic_id AND is_deleted = false
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Patient membership not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_type IN ('REDEEM', 'EXPIRY_ADJUSTMENT', 'REVERSAL') THEN
        IF v_mem.points_balance < v_pts THEN
            RAISE EXCEPTION 'Insufficient loyalty points balance (available: %, requested: %)', v_mem.points_balance, v_pts USING ERRCODE = '22023';
        END IF;
        v_delta := -v_pts;
        v_after := v_mem.points_balance - v_pts;
        UPDATE public.patient_memberships
        SET points_balance = v_after,
            total_points_redeemed = total_points_redeemed + CASE WHEN v_type = 'REDEEM' THEN v_pts ELSE 0 END,
            updated_at = now()
        WHERE id = v_mem.id;
    ELSE
        v_delta := v_pts;
        v_after := v_mem.points_balance + v_pts;
        UPDATE public.patient_memberships
        SET points_balance = v_after,
            total_points_earned = total_points_earned + v_pts,
            updated_at = now()
        WHERE id = v_mem.id;
    END IF;

    INSERT INTO public.loyalty_transactions (
        clinic_id, patient_id, membership_id, transaction_type, points_delta, balance_after,
        rupee_value, reference_type, description, created_by
    )
    VALUES (
        v_clinic_id, v_mem.patient_id, v_mem.id, v_type, v_delta, v_after,
        COALESCE((p_payload->>'rupee_value')::NUMERIC, v_pts),
        NULLIF(p_payload->>'reference_type', ''),
        COALESCE(NULLIF(p_payload->>'description', ''), format('%s %s pts', v_type, v_pts)),
        v_user_id
    )
    RETURNING * INTO v_tx;

    RETURN to_jsonb(v_tx);
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. Doctor Performance Analytics RPC (#14)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_doctor_performance_analytics(
    p_start_date DATE DEFAULT NULL,
    p_end_date DATE DEFAULT NULL,
    p_branch_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_end DATE := COALESCE(p_end_date, (now() AT TIME ZONE 'Asia/Kolkata')::DATE);
    v_start DATE := COALESCE(p_start_date, (date_trunc('month', v_end))::DATE);
    v_span INT := GREATEST((v_end - v_start) + 1, 1);
    v_prev_start DATE := v_start - v_span;
    v_prev_end DATE := v_start - 1;
    v_doctors JSONB;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['reports:read', 'admin:all', 'billing:read']) THEN
        RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(jsonb_agg(row_to_json(sub)), '[]'::JSONB) INTO v_doctors
    FROM (
        SELECT
            d.id AS doctor_id,
            d.full_name,
            d.specialization,
            d.department,
            (SELECT count(*)::INT FROM public.appointments a WHERE a.clinic_id = v_clinic_id AND a.doctor_id = d.id AND a.is_deleted = false AND (p_branch_id IS NULL OR a.branch_id = p_branch_id) AND a.appointment_date BETWEEN v_start AND v_end) AS total_appointments,
            (SELECT count(*)::INT FROM public.appointments a WHERE a.clinic_id = v_clinic_id AND a.doctor_id = d.id AND a.is_deleted = false AND (p_branch_id IS NULL OR a.branch_id = p_branch_id) AND a.appointment_date BETWEEN v_start AND v_end AND upper(a.status) = 'COMPLETED') AS completed_appointments,
            (SELECT count(*)::INT FROM public.appointments a WHERE a.clinic_id = v_clinic_id AND a.doctor_id = d.id AND a.is_deleted = false AND (p_branch_id IS NULL OR a.branch_id = p_branch_id) AND a.appointment_date BETWEEN v_start AND v_end AND upper(a.status) = 'NO_SHOW') AS no_show_appointments,
            (SELECT count(*)::INT FROM public.encounters e WHERE e.clinic_id = v_clinic_id AND e.doctor_id = d.id AND e.is_deleted = false AND e.encounter_date BETWEEN v_start AND v_end) AS consultations_count,
            COALESCE((SELECT SUM(inv.total_amount) FROM public.invoices inv WHERE inv.clinic_id = v_clinic_id AND inv.doctor_id = d.id AND inv.is_deleted = false AND (p_branch_id IS NULL OR inv.branch_id = p_branch_id) AND inv.invoice_date BETWEEN v_start AND v_end), 0) AS billed_revenue,
            COALESCE((SELECT SUM(inv.amount_paid) FROM public.invoices inv WHERE inv.clinic_id = v_clinic_id AND inv.doctor_id = d.id AND inv.is_deleted = false AND (p_branch_id IS NULL OR inv.branch_id = p_branch_id) AND inv.invoice_date BETWEEN v_start AND v_end), 0) AS collected_revenue,
            COALESCE((SELECT SUM(inv.total_amount) FROM public.invoices inv WHERE inv.clinic_id = v_clinic_id AND inv.doctor_id = d.id AND inv.is_deleted = false AND (p_branch_id IS NULL OR inv.branch_id = p_branch_id) AND inv.invoice_date BETWEEN v_prev_start AND v_prev_end), 0) AS prev_billed_revenue,
            (SELECT count(DISTINCT e.patient_id)::INT FROM public.encounters e WHERE e.clinic_id = v_clinic_id AND e.doctor_id = d.id AND e.is_deleted = false AND e.encounter_date BETWEEN v_start AND v_end) AS unique_patients,
            (SELECT count(*)::INT FROM (
                SELECT e.patient_id FROM public.encounters e
                WHERE e.clinic_id = v_clinic_id AND e.doctor_id = d.id AND e.is_deleted = false
                GROUP BY e.patient_id HAVING count(*) >= 2
            ) rep) AS repeat_patients,
            COALESCE((SELECT ROUND(AVG(GREATEST(COALESCE(a.duration_minutes, 15), 5))::NUMERIC, 1) FROM public.appointments a WHERE a.clinic_id = v_clinic_id AND a.doctor_id = d.id AND a.is_deleted = false AND upper(a.status) = 'COMPLETED' AND a.appointment_date BETWEEN v_start AND v_end), d.appointment_duration) AS avg_consult_minutes,
            (SELECT count(*)::INT FROM public.encounters e WHERE e.clinic_id = v_clinic_id AND e.doctor_id = d.id AND e.is_deleted = false AND e.follow_up_date IS NOT NULL AND e.encounter_date BETWEEN v_start AND v_end) AS followups_advised,
            (SELECT count(*)::INT FROM public.appointments a WHERE a.clinic_id = v_clinic_id AND a.doctor_id = d.id AND a.is_deleted = false AND upper(a.appointment_type) = 'FOLLOW_UP' AND upper(a.status) = 'COMPLETED' AND a.appointment_date BETWEEN v_start AND v_end) AS followups_completed,
            (SELECT ROUND(AVG(pf.rating)::NUMERIC, 2) FROM public.patient_feedback pf WHERE pf.clinic_id = v_clinic_id AND pf.doctor_id = d.id AND pf.is_deleted = false AND pf.rating IS NOT NULL AND pf.created_at::DATE BETWEEN v_start AND v_end) AS avg_rating,
            (SELECT count(*)::INT FROM public.patient_feedback pf WHERE pf.clinic_id = v_clinic_id AND pf.doctor_id = d.id AND pf.is_deleted = false AND pf.rating IS NOT NULL AND pf.created_at::DATE BETWEEN v_start AND v_end) AS feedback_count
        FROM public.doctors d
        WHERE d.clinic_id = v_clinic_id
          AND d.is_deleted = false
          AND d.is_active = true
          AND (p_branch_id IS NULL OR d.branch_id = p_branch_id OR d.branch_id IS NULL)
        ORDER BY billed_revenue DESC, consultations_count DESC
    ) sub;

    RETURN jsonb_build_object(
        'start_date', v_start,
        'end_date', v_end,
        'prev_start_date', v_prev_start,
        'prev_end_date', v_prev_end,
        'doctors', v_doctors
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. Staff Roles & Custom Permissions + Login Sessions + Audit Viewer RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_clinic_roles_and_permissions()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_roles JSONB;
    v_perms JSONB;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_permission('admin:all') THEN
        RAISE EXCEPTION 'Unauthorized: Admin privilege required' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(jsonb_agg(row_to_json(r_sub)), '[]'::JSONB) INTO v_roles
    FROM (
        SELECT r.id, r.name, r.description,
               COALESCE((SELECT jsonb_agg(p.code ORDER BY p.code)
                         FROM public.role_permissions rp
                         JOIN public.permissions p ON p.id = rp.permission_id
                         WHERE rp.role_id = r.id AND p.is_deleted = false), '[]'::JSONB) AS permission_codes,
               (SELECT count(*)::INT FROM public.user_roles ur JOIN public.users u ON u.id = ur.user_id WHERE ur.role_id = r.id AND u.is_deleted = false) AS user_count
        FROM public.roles r
        WHERE r.clinic_id = v_clinic_id AND r.is_deleted = false
        ORDER BY r.name ASC
    ) r_sub;

    SELECT COALESCE(jsonb_agg(row_to_json(p_sub)), '[]'::JSONB) INTO v_perms
    FROM (
        SELECT id, code, name, category, description
        FROM public.permissions
        WHERE is_deleted = false
        ORDER BY category ASC, code ASC
    ) p_sub;

    RETURN jsonb_build_object('roles', v_roles, 'permissions', v_perms);
END;
$$;

CREATE OR REPLACE FUNCTION public.upsert_custom_role_permissions_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_role_id UUID := NULLIF(p_payload->>'id', '')::UUID;
    v_name TEXT := UPPER(NULLIF(trim(COALESCE(p_payload->>'name', '')), ''));
    v_desc TEXT := NULLIF(trim(COALESCE(p_payload->>'description', '')), '');
    v_code TEXT;
    v_perm_id UUID;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_permission('admin:all') THEN
        RAISE EXCEPTION 'Unauthorized: Admin privilege required' USING ERRCODE = '42501';
    END IF;
    IF v_name IS NULL THEN
        RAISE EXCEPTION 'Role name is required' USING ERRCODE = '22023';
    END IF;

    IF v_role_id IS NULL THEN
        SELECT id INTO v_role_id
        FROM public.roles
        WHERE clinic_id = v_clinic_id AND upper(name) = v_name AND is_deleted = false
        LIMIT 1;
    END IF;

    IF v_role_id IS NULL THEN
        INSERT INTO public.roles (clinic_id, name, description)
        VALUES (v_clinic_id, v_name, COALESCE(v_desc, v_name || ' custom clinic role'))
        RETURNING id INTO v_role_id;
    ELSE
        UPDATE public.roles
        SET description = COALESCE(v_desc, description),
            updated_at = now()
        WHERE id = v_role_id AND clinic_id = v_clinic_id AND is_deleted = false;
    END IF;

    DELETE FROM public.role_permissions WHERE role_id = v_role_id;

    FOR v_code IN SELECT jsonb_array_elements_text(COALESCE(p_payload->'permission_codes', '[]'::JSONB)) LOOP
        SELECT id INTO v_perm_id FROM public.permissions WHERE code = v_code AND is_deleted = false LIMIT 1;
        IF v_perm_id IS NOT NULL THEN
            INSERT INTO public.role_permissions (role_id, permission_id) VALUES (v_role_id, v_perm_id)
            ON CONFLICT DO NOTHING;
        END IF;
    END LOOP;

    -- Safety guarantee: ADMIN role always keeps admin:all
    IF v_name = 'ADMIN' THEN
        SELECT id INTO v_perm_id FROM public.permissions WHERE code = 'admin:all' AND is_deleted = false LIMIT 1;
        IF v_perm_id IS NOT NULL THEN
            INSERT INTO public.role_permissions (role_id, permission_id) VALUES (v_role_id, v_perm_id)
            ON CONFLICT DO NOTHING;
        END IF;
    END IF;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        v_clinic_id, v_user_id, 'UPSERT_ROLE_PERMISSIONS', 'Role', v_role_id::TEXT,
        format('Updated permissions for role %s', v_name)
    );

    RETURN jsonb_build_object('role_id', v_role_id, 'name', v_name, 'saved', true);
END;
$$;

CREATE OR REPLACE FUNCTION public.get_clinic_audit_logs(p_filters JSONB DEFAULT '{}'::jsonb)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_action TEXT := NULLIF(UPPER(trim(COALESCE(p_filters->>'action', ''))), '');
    v_entity TEXT := NULLIF(trim(COALESCE(p_filters->>'entity_type', '')), '');
    v_user_id UUID := NULLIF(p_filters->>'user_id', '')::UUID;
    v_start DATE := NULLIF(p_filters->>'start_date', '')::DATE;
    v_end DATE := NULLIF(p_filters->>'end_date', '')::DATE;
    v_q TEXT := NULLIF(lower(trim(COALESCE(p_filters->>'q', ''))), '');
    v_limit INT := LEAST(GREATEST(COALESCE((p_filters->>'limit')::INT, 200), 10), 500);
    v_rows JSONB;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_permission('admin:all') THEN
        RAISE EXCEPTION 'Unauthorized: Admin privilege required to inspect clinic audit trail' USING ERRCODE = '42501';
    END IF;

    SELECT COALESCE(jsonb_agg(row_to_json(sub)), '[]'::JSONB) INTO v_rows
    FROM (
        SELECT al.id, al.action, al.entity_type, al.entity_id, al.details,
               al.ip_address, al.created_at, al.user_id,
               COALESCE(u.full_name, 'System / Public Portal') AS actor_name,
               u.email AS actor_email
        FROM public.audit_logs al
        LEFT JOIN public.users u ON u.id = al.user_id
        WHERE al.clinic_id = v_clinic_id
          AND al.is_deleted = false
          AND (v_action IS NULL OR upper(al.action) = v_action)
          AND (v_entity IS NULL OR lower(al.entity_type) = lower(v_entity))
          AND (v_user_id IS NULL OR al.user_id = v_user_id)
          AND (v_start IS NULL OR al.created_at::DATE >= v_start)
          AND (v_end IS NULL OR al.created_at::DATE <= v_end)
          AND (
              v_q IS NULL
              OR lower(COALESCE(al.details, '')) LIKE '%' || v_q || '%'
              OR lower(al.action) LIKE '%' || v_q || '%'
              OR lower(al.entity_type) LIKE '%' || v_q || '%'
              OR lower(COALESCE(u.full_name, '')) LIKE '%' || v_q || '%'
          )
        ORDER BY al.created_at DESC
        LIMIT v_limit
    ) sub;

    RETURN v_rows;
END;
$$;

CREATE OR REPLACE FUNCTION public.log_patient_access_event(
    p_patient_id UUID,
    p_access_type TEXT DEFAULT 'VIEW_CHART',
    p_details TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
BEGIN
    IF v_clinic_id IS NULL OR v_user_id IS NULL THEN
        RETURN;
    END IF;
    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        v_clinic_id,
        v_user_id,
        UPPER(COALESCE(NULLIF(p_access_type, ''), 'VIEW_CHART')),
        'PatientRecord',
        p_patient_id::TEXT,
        COALESCE(NULLIF(p_details, ''), 'Clinician/Staff accessed patient EMR/chart')
    );
END;
$$;

-- Append-only guard on audit_logs & tenant-scoped RLS on login_sessions
CREATE OR REPLACE FUNCTION public.prevent_audit_log_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    RAISE EXCEPTION 'Audit logs are strictly append-only and cannot be modified or deleted'
        USING ERRCODE = '42501';
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_audit_log_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_audit_logs_append_only ON public.audit_logs;
CREATE TRIGGER trg_audit_logs_append_only
BEFORE UPDATE OR DELETE ON public.audit_logs
FOR EACH ROW
EXECUTE FUNCTION public.prevent_audit_log_mutation();

ALTER TABLE public.login_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS login_sessions_select ON public.login_sessions;
CREATE POLICY login_sessions_select ON public.login_sessions
    FOR SELECT TO authenticated
    USING (
        user_id = public.get_my_user_id()
        OR (
            public.has_role('ADMIN')
            AND EXISTS (
                SELECT 1 FROM public.users u
                WHERE u.id = user_id AND u.clinic_id = public.get_my_clinic_id()
            )
        )
    );

DROP POLICY IF EXISTS login_sessions_insert_self ON public.login_sessions;
CREATE POLICY login_sessions_insert_self ON public.login_sessions
    FOR INSERT TO authenticated
    WITH CHECK (user_id = public.get_my_user_id());

-- ----------------------------------------------------------------------------
-- 8. Least-Privilege Grants & Realtime Publication
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.upsert_branch_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_branch_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.assign_branch_staff_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_branch_staff_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_consolidated_branch_report(DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_consolidated_branch_report(DATE, DATE) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.upsert_membership_plan_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_membership_plan_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.enroll_patient_membership_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.enroll_patient_membership_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.record_loyalty_points_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_loyalty_points_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_doctor_performance_analytics(DATE, DATE, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_doctor_performance_analytics(DATE, DATE, UUID) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_clinic_roles_and_permissions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_clinic_roles_and_permissions() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.upsert_custom_role_permissions_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_custom_role_permissions_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_clinic_audit_logs(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_clinic_audit_logs(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.log_patient_access_event(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.log_patient_access_event(UUID, TEXT, TEXT) TO authenticated, service_role;

DO $$
DECLARE
    v_tbl TEXT;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        FOREACH v_tbl IN ARRAY ARRAY['branches', 'patient_memberships', 'loyalty_transactions'] LOOP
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
SET database_schema_version = '0026'
WHERE clinic_slug = 'cliniq-pilot';
