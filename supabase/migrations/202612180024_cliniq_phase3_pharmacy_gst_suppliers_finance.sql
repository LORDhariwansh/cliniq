-- ============================================================================
-- CLINIQ Migration 0024 (Phase 3): Suppliers, Medicine Catalogue, Pharmacy POS
-- Returns, HSN/CGST/SGST/IGST Invoicing, Credit Notes & Advanced Financials
-- Additive & idempotent. Preserves all existing tables and clinic isolation.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Extend Core Catalogue, Clinic Settings, Suppliers, Billing & Pharmacy
-- ----------------------------------------------------------------------------
ALTER TABLE public.clinic_settings
    ADD COLUMN IF NOT EXISTS gst_enabled BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS gst_mode VARCHAR(30) NOT NULL DEFAULT 'INTRA_STATE',
    ADD COLUMN IF NOT EXISTS default_sac_code VARCHAR(30) NOT NULL DEFAULT '999312',
    ADD COLUMN IF NOT EXISTS place_of_supply_state VARCHAR(100);

ALTER TABLE public.medicines
    ADD COLUMN IF NOT EXISTS manufacturer VARCHAR(200),
    ADD COLUMN IF NOT EXISTS purchase_price NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS selling_price NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS unit_pack_size VARCHAR(50) NOT NULL DEFAULT '1x10',
    ADD COLUMN IF NOT EXISTS schedule_category VARCHAR(30) NOT NULL DEFAULT 'OTC';

ALTER TABLE public.procedure_catalogues
    ADD COLUMN IF NOT EXISTS hsn_code VARCHAR(30) NOT NULL DEFAULT '999312',
    ADD COLUMN IF NOT EXISTS gst_rate NUMERIC(5,2) NOT NULL DEFAULT 0;

ALTER TABLE public.suppliers
    ADD COLUMN IF NOT EXISTS payment_terms VARCHAR(80) NOT NULL DEFAULT 'Net 30',
    ADD COLUMN IF NOT EXISTS opening_balance NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS notes TEXT;

ALTER TABLE public.invoices
    ADD COLUMN IF NOT EXISTS due_date DATE,
    ADD COLUMN IF NOT EXISTS cgst_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS sgst_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS igst_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS supply_type VARCHAR(20) NOT NULL DEFAULT 'INTRA_STATE',
    ADD COLUMN IF NOT EXISTS patient_gstin VARCHAR(30),
    ADD COLUMN IF NOT EXISTS place_of_supply VARCHAR(100),
    ADD COLUMN IF NOT EXISTS refund_amount NUMERIC(12,2) NOT NULL DEFAULT 0;

ALTER TABLE public.invoice_items
    ADD COLUMN IF NOT EXISTS hsn_code VARCHAR(30),
    ADD COLUMN IF NOT EXISTS gst_rate NUMERIC(5,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS cgst_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS sgst_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS igst_amount NUMERIC(12,2) NOT NULL DEFAULT 0;

ALTER TABLE public.payments
    ADD COLUMN IF NOT EXISTS is_refund BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS refund_reason TEXT;

ALTER TABLE public.pharmacy_sales
    ADD COLUMN IF NOT EXISTS patient_name_walkin VARCHAR(255),
    ADD COLUMN IF NOT EXISTS patient_phone_walkin VARCHAR(30),
    ADD COLUMN IF NOT EXISTS cgst_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS sgst_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS igst_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS supply_type VARCHAR(20) NOT NULL DEFAULT 'INTRA_STATE',
    ADD COLUMN IF NOT EXISTS returned_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS notes TEXT,
    ADD COLUMN IF NOT EXISTS created_by UUID REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE public.pharmacy_sale_items
    ADD COLUMN IF NOT EXISTS medicine_id UUID REFERENCES public.medicines(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS hsn_code VARCHAR(30),
    ADD COLUMN IF NOT EXISTS gst_rate NUMERIC(5,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS cgst_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS sgst_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS igst_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS returned_quantity INTEGER NOT NULL DEFAULT 0;

-- ----------------------------------------------------------------------------
-- 2. Supplier Transactions & Ledger
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.supplier_transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    supplier_id UUID NOT NULL REFERENCES public.suppliers(id) ON DELETE CASCADE,
    purchase_order_id UUID REFERENCES public.purchase_orders(id) ON DELETE SET NULL,
    transaction_type VARCHAR(30) NOT NULL CHECK (transaction_type IN ('PURCHASE', 'PAYMENT', 'CREDIT_NOTE', 'ADJUSTMENT')),
    transaction_date DATE NOT NULL DEFAULT CURRENT_DATE,
    reference_number VARCHAR(100),
    invoice_number VARCHAR(100),
    amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
    gst_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    payment_method VARCHAR(50),
    notes TEXT,
    created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS idx_supplier_tx_clinic_supplier
    ON public.supplier_transactions (clinic_id, supplier_id, transaction_date DESC)
    WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_supplier_tx_po
    ON public.supplier_transactions (purchase_order_id)
    WHERE purchase_order_id IS NOT NULL;

ALTER TABLE public.supplier_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS supplier_tx_select ON public.supplier_transactions;
CREATE POLICY supplier_tx_select ON public.supplier_transactions
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['pharmacy:read', 'billing:read', 'reports:read', 'admin:all'])
    );

DROP POLICY IF EXISTS supplier_tx_write ON public.supplier_transactions;
CREATE POLICY supplier_tx_write ON public.supplier_transactions
    FOR ALL TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['pharmacy:write', 'billing:write', 'admin:all'])
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['pharmacy:write', 'billing:write', 'admin:all'])
    );

-- ----------------------------------------------------------------------------
-- 3. Credit Notes & Invoice Refunds
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.credit_notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    invoice_id UUID NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
    credit_note_number VARCHAR(50) NOT NULL,
    credit_date DATE NOT NULL DEFAULT CURRENT_DATE,
    reason TEXT NOT NULL,
    subtotal NUMERIC(12,2) NOT NULL DEFAULT 0,
    cgst_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    sgst_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    igst_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    tax_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    total_amount NUMERIC(12,2) NOT NULL CHECK (total_amount > 0),
    refund_mode VARCHAR(40) NOT NULL DEFAULT 'UPI',
    status VARCHAR(30) NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'REFUNDED', 'APPLIED')),
    issued_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_credit_notes_clinic_no
    ON public.credit_notes (clinic_id, credit_note_number)
    WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_credit_notes_invoice
    ON public.credit_notes (clinic_id, invoice_id, credit_date DESC)
    WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_credit_notes_patient
    ON public.credit_notes (patient_id);

ALTER TABLE public.credit_notes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS credit_notes_select ON public.credit_notes;
CREATE POLICY credit_notes_select ON public.credit_notes
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['billing:read', 'reports:read', 'admin:all'])
    );

DROP POLICY IF EXISTS credit_notes_write ON public.credit_notes;
CREATE POLICY credit_notes_write ON public.credit_notes
    FOR ALL TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['billing:write', 'admin:all'])
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['billing:write', 'admin:all'])
    );

-- ----------------------------------------------------------------------------
-- 4. Pharmacy Returns & Refunds + Missing pharmacy_sale_items Read Policy
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS pharmacy_sale_items_select ON public.pharmacy_sale_items;
CREATE POLICY pharmacy_sale_items_select ON public.pharmacy_sale_items
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['pharmacy:read', 'billing:read', 'reports:read', 'admin:all'])
    );

CREATE TABLE IF NOT EXISTS public.pharmacy_returns (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    sale_id UUID NOT NULL REFERENCES public.pharmacy_sales(id) ON DELETE CASCADE,
    patient_id UUID REFERENCES public.patients(id) ON DELETE SET NULL,
    return_number VARCHAR(50) NOT NULL,
    return_date DATE NOT NULL DEFAULT CURRENT_DATE,
    reason TEXT NOT NULL,
    refund_method VARCHAR(50) NOT NULL DEFAULT 'Cash',
    subtotal NUMERIC(12,2) NOT NULL DEFAULT 0,
    tax_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    total_refund NUMERIC(12,2) NOT NULL CHECK (total_refund >= 0),
    items_json JSONB NOT NULL DEFAULT '[]'::JSONB,
    created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_pharmacy_returns_clinic_no
    ON public.pharmacy_returns (clinic_id, return_number)
    WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_pharmacy_returns_sale
    ON public.pharmacy_returns (clinic_id, sale_id, return_date DESC)
    WHERE is_deleted = false;

ALTER TABLE public.pharmacy_returns ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS pharmacy_returns_select ON public.pharmacy_returns;
CREATE POLICY pharmacy_returns_select ON public.pharmacy_returns
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['pharmacy:read', 'billing:read', 'reports:read', 'admin:all'])
    );

DROP POLICY IF EXISTS pharmacy_returns_write ON public.pharmacy_returns;
CREATE POLICY pharmacy_returns_write ON public.pharmacy_returns
    FOR ALL TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['pharmacy:write', 'billing:write', 'admin:all'])
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['pharmacy:write', 'billing:write', 'admin:all'])
    );

-- ----------------------------------------------------------------------------
-- 5. Clinic Expenses Ledger (P&L & Financial Reconciliation)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.expenses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    expense_number VARCHAR(50) NOT NULL,
    expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
    category VARCHAR(80) NOT NULL DEFAULT 'OTHER',
    vendor_name VARCHAR(255) NOT NULL,
    supplier_id UUID REFERENCES public.suppliers(id) ON DELETE SET NULL,
    description TEXT,
    amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
    gst_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
    payment_method VARCHAR(50) NOT NULL DEFAULT 'UPI',
    reference_number VARCHAR(100),
    recorded_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_expenses_clinic_no
    ON public.expenses (clinic_id, expense_number)
    WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_expenses_clinic_date
    ON public.expenses (clinic_id, expense_date DESC)
    WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_expenses_supplier
    ON public.expenses (supplier_id)
    WHERE supplier_id IS NOT NULL;

ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS expenses_select ON public.expenses;
CREATE POLICY expenses_select ON public.expenses
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['billing:read', 'reports:read', 'admin:all'])
    );

DROP POLICY IF EXISTS expenses_write ON public.expenses;
CREATE POLICY expenses_write ON public.expenses
    FOR ALL TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['billing:write', 'pharmacy:write', 'admin:all'])
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['billing:write', 'pharmacy:write', 'admin:all'])
    );

-- Additional helpful FK indexes on existing Phase 3 columns
CREATE INDEX IF NOT EXISTS idx_pharmacy_sale_items_medicine_id
    ON public.pharmacy_sale_items (medicine_id)
    WHERE medicine_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pharmacy_sales_clinic_date
    ON public.pharmacy_sales (clinic_id, sale_date DESC)
    WHERE is_deleted = false;

-- ----------------------------------------------------------------------------
-- 6. Atomic RPCs (Medicine Catalogue, Suppliers, GST Invoices, Credit Notes,
--    Pharmacy POS & Returns, and Advanced Financial Reporting)
-- ----------------------------------------------------------------------------

-- 6A. Medicine Catalogue Upsert
CREATE OR REPLACE FUNCTION public.upsert_medicine_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_id UUID := NULLIF(p_payload->>'id', '')::UUID;
    v_name TEXT := NULLIF(trim(COALESCE(p_payload->>'name', '')), '');
    v_row RECORD;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['pharmacy:write', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized to manage medicine catalogue' USING ERRCODE = '42501';
    END IF;
    IF v_name IS NULL THEN
        RAISE EXCEPTION 'Medicine name is required' USING ERRCODE = '22023';
    END IF;

    IF v_id IS NULL THEN
        INSERT INTO public.medicines (
            clinic_id, name, brand_name, generic_name, category, dosage_form, strength,
            hsn_code, gst_rate, reorder_level, manufacturer, purchase_price, selling_price,
            unit_pack_size, schedule_category, is_active
        )
        VALUES (
            v_clinic_id,
            v_name,
            NULLIF(trim(COALESCE(p_payload->>'brand_name', '')), ''),
            COALESCE(NULLIF(trim(COALESCE(p_payload->>'generic_name', '')), ''), v_name),
            COALESCE(NULLIF(trim(COALESCE(p_payload->>'category', '')), ''), 'Dermatology'),
            COALESCE(NULLIF(trim(COALESCE(p_payload->>'dosage_form', '')), ''), 'Tablet'),
            NULLIF(trim(COALESCE(p_payload->>'strength', '')), ''),
            COALESCE(NULLIF(trim(COALESCE(p_payload->>'hsn_code', '')), ''), '3004'),
            GREATEST(COALESCE((p_payload->>'gst_rate')::NUMERIC, 12), 0),
            GREATEST(COALESCE((p_payload->>'reorder_level')::INT, 10), 0),
            NULLIF(trim(COALESCE(p_payload->>'manufacturer', '')), ''),
            GREATEST(COALESCE((p_payload->>'purchase_price')::NUMERIC, 0), 0),
            GREATEST(COALESCE((p_payload->>'selling_price')::NUMERIC, 0), 0),
            COALESCE(NULLIF(trim(COALESCE(p_payload->>'unit_pack_size', '')), ''), '1x10'),
            COALESCE(NULLIF(trim(COALESCE(p_payload->>'schedule_category', '')), ''), 'OTC'),
            COALESCE((p_payload->>'is_active')::BOOLEAN, true)
        )
        RETURNING * INTO v_row;
    ELSE
        UPDATE public.medicines
        SET name = v_name,
            brand_name = COALESCE(NULLIF(trim(COALESCE(p_payload->>'brand_name', '')), ''), brand_name),
            generic_name = COALESCE(NULLIF(trim(COALESCE(p_payload->>'generic_name', '')), ''), generic_name),
            category = COALESCE(NULLIF(trim(COALESCE(p_payload->>'category', '')), ''), category),
            dosage_form = COALESCE(NULLIF(trim(COALESCE(p_payload->>'dosage_form', '')), ''), dosage_form),
            strength = COALESCE(NULLIF(p_payload->>'strength', ''), strength),
            hsn_code = COALESCE(NULLIF(trim(COALESCE(p_payload->>'hsn_code', '')), ''), hsn_code),
            gst_rate = COALESCE((p_payload->>'gst_rate')::NUMERIC, gst_rate),
            reorder_level = COALESCE((p_payload->>'reorder_level')::INT, reorder_level),
            manufacturer = COALESCE(NULLIF(p_payload->>'manufacturer', ''), manufacturer),
            purchase_price = COALESCE((p_payload->>'purchase_price')::NUMERIC, purchase_price),
            selling_price = COALESCE((p_payload->>'selling_price')::NUMERIC, selling_price),
            unit_pack_size = COALESCE(NULLIF(p_payload->>'unit_pack_size', ''), unit_pack_size),
            schedule_category = COALESCE(NULLIF(p_payload->>'schedule_category', ''), schedule_category),
            is_active = COALESCE((p_payload->>'is_active')::BOOLEAN, is_active),
            updated_at = now()
        WHERE id = v_id AND clinic_id = v_clinic_id AND is_deleted = false
        RETURNING * INTO v_row;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Medicine not found' USING ERRCODE = 'P0002';
        END IF;
    END IF;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        v_clinic_id, v_user_id,
        CASE WHEN v_id IS NULL THEN 'CREATE_MEDICINE' ELSE 'UPDATE_MEDICINE' END,
        'Medicine', v_row.id::TEXT,
        format('Saved medicine %s (HSN %s, GST %s%%)', v_row.name, v_row.hsn_code, v_row.gst_rate)
    );

    RETURN to_jsonb(v_row);
END;
$$;

-- 6B. Supplier Upsert
CREATE OR REPLACE FUNCTION public.upsert_supplier_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_id UUID := NULLIF(p_payload->>'id', '')::UUID;
    v_name TEXT := NULLIF(trim(COALESCE(p_payload->>'name', '')), '');
    v_phone TEXT := NULLIF(trim(COALESCE(p_payload->>'phone', '')), '');
    v_row RECORD;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['pharmacy:write', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized to manage suppliers' USING ERRCODE = '42501';
    END IF;
    IF v_name IS NULL OR v_phone IS NULL THEN
        RAISE EXCEPTION 'Supplier name and phone are required' USING ERRCODE = '22023';
    END IF;

    IF v_id IS NULL THEN
        INSERT INTO public.suppliers (
            clinic_id, name, contact_person, phone, email, gstin, address, city, state,
            payment_terms, opening_balance, notes, is_active
        )
        VALUES (
            v_clinic_id,
            v_name,
            NULLIF(trim(COALESCE(p_payload->>'contact_person', '')), ''),
            v_phone,
            NULLIF(trim(COALESCE(p_payload->>'email', '')), ''),
            NULLIF(UPPER(trim(COALESCE(p_payload->>'gstin', ''))), ''),
            NULLIF(trim(COALESCE(p_payload->>'address', '')), ''),
            NULLIF(trim(COALESCE(p_payload->>'city', '')), ''),
            NULLIF(trim(COALESCE(p_payload->>'state', '')), ''),
            COALESCE(NULLIF(trim(COALESCE(p_payload->>'payment_terms', '')), ''), 'Net 30'),
            COALESCE((p_payload->>'opening_balance')::NUMERIC, 0),
            NULLIF(trim(COALESCE(p_payload->>'notes', '')), ''),
            COALESCE((p_payload->>'is_active')::BOOLEAN, true)
        )
        RETURNING * INTO v_row;
    ELSE
        UPDATE public.suppliers
        SET name = v_name,
            contact_person = COALESCE(NULLIF(p_payload->>'contact_person', ''), contact_person),
            phone = v_phone,
            email = COALESCE(NULLIF(p_payload->>'email', ''), email),
            gstin = COALESCE(NULLIF(UPPER(trim(COALESCE(p_payload->>'gstin', ''))), ''), gstin),
            address = COALESCE(NULLIF(p_payload->>'address', ''), address),
            city = COALESCE(NULLIF(p_payload->>'city', ''), city),
            state = COALESCE(NULLIF(p_payload->>'state', ''), state),
            payment_terms = COALESCE(NULLIF(p_payload->>'payment_terms', ''), payment_terms),
            opening_balance = COALESCE((p_payload->>'opening_balance')::NUMERIC, opening_balance),
            notes = COALESCE(NULLIF(p_payload->>'notes', ''), notes),
            is_active = COALESCE((p_payload->>'is_active')::BOOLEAN, is_active),
            updated_at = now()
        WHERE id = v_id AND clinic_id = v_clinic_id AND is_deleted = false
        RETURNING * INTO v_row;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Supplier not found' USING ERRCODE = 'P0002';
        END IF;
    END IF;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        v_clinic_id, v_user_id,
        CASE WHEN v_id IS NULL THEN 'CREATE_SUPPLIER' ELSE 'UPDATE_SUPPLIER' END,
        'Supplier', v_row.id::TEXT,
        format('Saved supplier %s (GSTIN: %s)', v_row.name, COALESCE(v_row.gstin, 'Unregistered'))
    );

    RETURN to_jsonb(v_row);
END;
$$;

-- 6C. Record Supplier Purchase / Payment / Credit Note Ledger Transaction
CREATE OR REPLACE FUNCTION public.record_supplier_transaction_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_supplier_id UUID := (p_payload->>'supplier_id')::UUID;
    v_type TEXT := UPPER(COALESCE(NULLIF(p_payload->>'transaction_type', ''), 'PAYMENT'));
    v_amount NUMERIC(12,2) := ROUND(COALESCE((p_payload->>'amount')::NUMERIC, 0), 2);
    v_gst NUMERIC(12,2) := ROUND(GREATEST(COALESCE((p_payload->>'gst_amount')::NUMERIC, 0), 0), 2);
    v_tx_date DATE := COALESCE(NULLIF(p_payload->>'transaction_date', '')::DATE, (now() AT TIME ZONE 'Asia/Kolkata')::DATE);
    v_supplier RECORD;
    v_tx RECORD;
    v_exp_no TEXT;
    v_year TEXT := to_char(CURRENT_DATE, 'YYYY');
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['pharmacy:write', 'billing:write', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized to record supplier transactions' USING ERRCODE = '42501';
    END IF;
    IF v_type NOT IN ('PURCHASE', 'PAYMENT', 'CREDIT_NOTE', 'ADJUSTMENT') THEN
        RAISE EXCEPTION 'Invalid supplier transaction type: %', v_type USING ERRCODE = '22023';
    END IF;
    IF v_amount <= 0 THEN
        RAISE EXCEPTION 'Transaction amount must be positive' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_supplier
    FROM public.suppliers
    WHERE id = v_supplier_id AND clinic_id = v_clinic_id AND is_deleted = false;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Supplier not found' USING ERRCODE = 'P0002';
    END IF;

    INSERT INTO public.supplier_transactions (
        clinic_id, supplier_id, purchase_order_id, transaction_type, transaction_date,
        reference_number, invoice_number, amount, gst_amount, payment_method, notes, created_by
    )
    VALUES (
        v_clinic_id,
        v_supplier_id,
        NULLIF(p_payload->>'purchase_order_id', '')::UUID,
        v_type,
        v_tx_date,
        NULLIF(p_payload->>'reference_number', ''),
        NULLIF(p_payload->>'invoice_number', ''),
        v_amount,
        v_gst,
        NULLIF(p_payload->>'payment_method', ''),
        NULLIF(p_payload->>'notes', ''),
        v_user_id
    )
    RETURNING * INTO v_tx;

    -- Log clinic expense ledger entry automatically when paying supplier if requested
    IF v_type = 'PAYMENT' AND COALESCE((p_payload->>'log_expense')::BOOLEAN, true) THEN
        v_exp_no := public.next_clinic_code(v_clinic_id, 'EXP_' || v_year, 'EXP-' || v_year || '-', 4);
        INSERT INTO public.expenses (
            clinic_id, expense_number, expense_date, category, vendor_name, supplier_id,
            description, amount, gst_amount, payment_method, reference_number, recorded_by
        )
        VALUES (
            v_clinic_id, v_exp_no, v_tx_date, 'PHARMACY_PURCHASE', v_supplier.name, v_supplier_id,
            COALESCE(NULLIF(p_payload->>'notes', ''), format('Supplier settlement (%s)', v_supplier.name)),
            v_amount, v_gst, COALESCE(NULLIF(p_payload->>'payment_method', ''), 'UPI'),
            COALESCE(NULLIF(p_payload->>'reference_number', ''), NULLIF(p_payload->>'invoice_number', '')),
            v_user_id
        );
    END IF;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        v_clinic_id, v_user_id, 'SUPPLIER_TX', 'SupplierTransaction', v_tx.id::TEXT,
        format('%s ₹%s for supplier %s', v_type, v_amount, v_supplier.name)
    );

    RETURN to_jsonb(v_tx);
END;
$$;

-- 6D. Upgraded GST-Aware create_invoice_atomic (backward compatible)
CREATE OR REPLACE FUNCTION public.create_invoice_atomic(p_payload JSONB)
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
    v_encounter_id UUID := NULLIF(p_payload->>'encounter_id', '')::UUID;
    v_inv_date DATE := COALESCE(NULLIF(p_payload->>'invoice_date', '')::DATE, CURRENT_DATE);
    v_due_date DATE := NULLIF(p_payload->>'due_date', '')::DATE;
    v_discount NUMERIC(12,2) := GREATEST(COALESCE((p_payload->>'discount_amount')::NUMERIC, 0), 0);
    v_tax_rate NUMERIC(5,2) := GREATEST(COALESCE((p_payload->>'tax_rate')::NUMERIC, 0), 0);
    v_supply_type TEXT := UPPER(COALESCE(NULLIF(p_payload->>'supply_type', ''), 'INTRA_STATE'));
    v_patient_gstin TEXT := NULLIF(UPPER(trim(COALESCE(p_payload->>'patient_gstin', ''))), '');
    v_place_of_supply TEXT := NULLIF(trim(COALESCE(p_payload->>'place_of_supply', '')), '');
    v_amount_paid NUMERIC(12,2) := GREATEST(COALESCE((p_payload->>'amount_paid')::NUMERIC, 0), 0);
    v_pay_method TEXT := COALESCE(NULLIF(p_payload->>'payment_method', ''), 'Cash');
    v_notes TEXT := NULLIF(p_payload->>'notes', '');
    v_year TEXT := to_char(CURRENT_DATE, 'YYYY');
    v_inv_no TEXT;
    v_pay_no TEXT;
    v_subtotal NUMERIC(12,2) := 0;
    v_tax_amt NUMERIC(12,2) := 0;
    v_cgst NUMERIC(12,2) := 0;
    v_sgst NUMERIC(12,2) := 0;
    v_igst NUMERIC(12,2) := 0;
    v_total NUMERIC(12,2);
    v_balance NUMERIC(12,2);
    v_status TEXT;
    v_item JSONB;
    v_inv RECORD;
    v_pay RECORD;
    v_running_balance FLOAT := 0;
    v_line_qty INT;
    v_line_price NUMERIC(12,2);
    v_line_disc NUMERIC(12,2);
    v_line_taxable NUMERIC(12,2);
    v_line_gst_rate NUMERIC(5,2);
    v_line_tax NUMERIC(12,2);
    v_line_cgst NUMERIC(12,2);
    v_line_sgst NUMERIC(12,2);
    v_line_igst NUMERIC(12,2);
    v_line_total NUMERIC(12,2);
    v_has_item_tax BOOLEAN := false;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['billing:write', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized: billing write permission required' USING ERRCODE = '42501';
    END IF;

    IF v_supply_type NOT IN ('INTRA_STATE', 'INTER_STATE') THEN
        v_supply_type := 'INTRA_STATE';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.patients WHERE id = v_patient_id AND clinic_id = v_clinic_id AND is_deleted = false) THEN
        RAISE EXCEPTION 'Patient does not belong to clinic' USING ERRCODE = 'P0002';
    END IF;

    IF jsonb_array_length(COALESCE(p_payload->'items', '[]'::JSONB)) = 0 THEN
        RAISE EXCEPTION 'At least one invoice item is required' USING ERRCODE = '22023';
    END IF;

    -- Pass 1: Aggregate line items and detect item-level GST vs invoice-level tax_rate
    FOR v_item IN SELECT * FROM jsonb_array_elements(p_payload->'items') LOOP
        v_line_qty := GREATEST(COALESCE((v_item->>'quantity')::INT, 1), 1);
        v_line_price := GREATEST(COALESCE((v_item->>'unit_price')::NUMERIC, 0), 0);
        v_line_disc := GREATEST(COALESCE((v_item->>'discount_amount')::NUMERIC, 0), 0);
        v_line_taxable := GREATEST((v_line_qty * v_line_price) - v_line_disc, 0);
        v_subtotal := v_subtotal + v_line_taxable;

        IF (v_item ? 'gst_rate') AND (v_item->>'gst_rate') IS NOT NULL AND (v_item->>'gst_rate') <> '' THEN
            v_has_item_tax := true;
            v_line_gst_rate := GREATEST(COALESCE((v_item->>'gst_rate')::NUMERIC, 0), 0);
        ELSE
            v_line_gst_rate := v_tax_rate;
        END IF;
        v_line_tax := ROUND(v_line_taxable * v_line_gst_rate / 100.0, 2);
        IF v_supply_type = 'INTER_STATE' THEN
            v_line_cgst := 0;
            v_line_sgst := 0;
            v_line_igst := v_line_tax;
        ELSE
            v_line_cgst := ROUND(v_line_tax / 2.0, 2);
            v_line_sgst := ROUND(v_line_tax - v_line_cgst, 2);
            v_line_igst := 0;
        END IF;
        v_tax_amt := v_tax_amt + v_line_tax;
        v_cgst := v_cgst + v_line_cgst;
        v_sgst := v_sgst + v_line_sgst;
        v_igst := v_igst + v_line_igst;
    END LOOP;

    -- Apply header-level discount proportionally on invoice-level tax when item-level GST wasn't itemized
    IF NOT v_has_item_tax THEN
        v_tax_amt := ROUND(GREATEST(v_subtotal - v_discount, 0) * (v_tax_rate / 100.0), 2);
        IF v_supply_type = 'INTER_STATE' THEN
            v_cgst := 0; v_sgst := 0; v_igst := v_tax_amt;
        ELSE
            v_cgst := ROUND(v_tax_amt / 2.0, 2);
            v_sgst := ROUND(v_tax_amt - v_cgst, 2);
            v_igst := 0;
        END IF;
    ELSIF v_subtotal > 0 AND v_tax_amt > 0 THEN
        v_tax_rate := ROUND((v_tax_amt / v_subtotal) * 100.0, 2);
    END IF;

    v_total := ROUND(GREATEST(v_subtotal - v_discount, 0) + v_tax_amt, 2);
    v_amount_paid := LEAST(v_amount_paid, v_total);
    v_balance := ROUND(GREATEST(v_total - v_amount_paid, 0), 2);

    IF v_balance = 0 AND v_total > 0 THEN
        v_status := 'PAID';
    ELSIF v_amount_paid > 0 THEN
        v_status := 'PARTIAL';
    ELSE
        v_status := 'UNPAID';
    END IF;

    v_inv_no := public.next_clinic_code(v_clinic_id, 'INV_' || v_year, 'INV-' || v_year || '-', 4);

    INSERT INTO public.invoices (
        clinic_id, patient_id, doctor_id, encounter_id,
        invoice_number, invoice_date, due_date, subtotal, discount_amount,
        tax_rate, tax_amount, cgst_amount, sgst_amount, igst_amount,
        supply_type, patient_gstin, place_of_supply,
        total_amount, amount_paid, balance_amount, status, notes
    )
    VALUES (
        v_clinic_id, v_patient_id, v_doctor_id, v_encounter_id,
        v_inv_no, v_inv_date, v_due_date, v_subtotal, v_discount,
        v_tax_rate, v_tax_amt, v_cgst, v_sgst, v_igst,
        v_supply_type, v_patient_gstin, v_place_of_supply,
        v_total, v_amount_paid, v_balance, v_status, v_notes
    )
    RETURNING * INTO v_inv;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_payload->'items') LOOP
        v_line_qty := GREATEST(COALESCE((v_item->>'quantity')::INT, 1), 1);
        v_line_price := GREATEST(COALESCE((v_item->>'unit_price')::NUMERIC, 0), 0);
        v_line_disc := GREATEST(COALESCE((v_item->>'discount_amount')::NUMERIC, 0), 0);
        v_line_taxable := GREATEST((v_line_qty * v_line_price) - v_line_disc, 0);
        v_line_gst_rate := COALESCE(NULLIF((v_item->>'gst_rate'), '')::NUMERIC, v_tax_rate);
        v_line_tax := ROUND(v_line_taxable * v_line_gst_rate / 100.0, 2);
        IF v_supply_type = 'INTER_STATE' THEN
            v_line_cgst := 0; v_line_sgst := 0; v_line_igst := v_line_tax;
        ELSE
            v_line_cgst := ROUND(v_line_tax / 2.0, 2);
            v_line_sgst := ROUND(v_line_tax - v_line_cgst, 2);
            v_line_igst := 0;
        END IF;
        v_line_total := ROUND(v_line_taxable + v_line_tax, 2);

        INSERT INTO public.invoice_items (
            clinic_id, invoice_id, item_type, reference_id, item_name,
            unit_price, quantity, discount_amount, tax_amount,
            hsn_code, gst_rate, cgst_amount, sgst_amount, igst_amount, total_price
        )
        VALUES (
            v_clinic_id, v_inv.id,
            COALESCE(NULLIF(v_item->>'item_type', ''), 'CONSULTATION'),
            NULLIF(v_item->>'reference_id', '')::UUID,
            COALESCE(v_item->>'item_name', v_item->>'description', 'Clinic Service'),
            v_line_price, v_line_qty, v_line_disc, v_line_tax,
            COALESCE(NULLIF(v_item->>'hsn_code', ''), '999312'),
            v_line_gst_rate, v_line_cgst, v_line_sgst, v_line_igst, v_line_total
        );
    END LOOP;

    SELECT COALESCE(balance_after, 0) INTO v_running_balance
    FROM public.patient_ledger
    WHERE clinic_id = v_clinic_id AND patient_id = v_patient_id AND is_deleted = false
    ORDER BY created_at DESC LIMIT 1;

    v_running_balance := COALESCE(v_running_balance, 0) + v_total;

    INSERT INTO public.patient_ledger (
        clinic_id, patient_id, invoice_id, transaction_type, amount, balance_after, description
    )
    VALUES (
        v_clinic_id, v_patient_id, v_inv.id, 'DEBIT', v_total, v_running_balance,
        format('Invoice %s generated (Tax ₹%s)', v_inv_no, v_tax_amt)
    );

    IF v_amount_paid > 0 THEN
        v_pay_no := public.next_clinic_code(v_clinic_id, 'PAY_' || v_year, 'PAY-' || v_year || '-', 4);
        INSERT INTO public.payments (
            clinic_id, invoice_id, patient_id, payment_number, payment_date,
            amount, payment_method, transaction_reference, received_by_user_id, notes
        )
        VALUES (
            v_clinic_id, v_inv.id, v_patient_id, v_pay_no, v_inv_date,
            v_amount_paid, v_pay_method, NULLIF(p_payload->>'transaction_reference', ''), v_user_id,
            'Initial payment with invoice'
        )
        RETURNING * INTO v_pay;

        v_running_balance := GREATEST(v_running_balance - v_amount_paid, 0);
        INSERT INTO public.patient_ledger (
            clinic_id, patient_id, invoice_id, payment_id, transaction_type, amount, balance_after, description
        )
        VALUES (
            v_clinic_id, v_patient_id, v_inv.id, v_pay.id, 'CREDIT', v_amount_paid, v_running_balance,
            format('Payment %s via %s', v_pay_no, v_pay_method)
        );
    END IF;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        v_clinic_id, v_user_id, 'CREATE_INVOICE', 'Invoice', v_inv.id::TEXT,
        format('Created GST invoice %s (Total: ₹%s, Paid: ₹%s)', v_inv_no, v_total, v_amount_paid)
    );

    RETURN jsonb_build_object(
        'invoice', to_jsonb(v_inv),
        'payment', CASE WHEN v_pay.id IS NOT NULL THEN to_jsonb(v_pay) ELSE NULL END
    );
END;
$$;

-- 6E. Issue Credit Note & Refund on Invoice
CREATE OR REPLACE FUNCTION public.issue_credit_note_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_invoice_id UUID := (p_payload->>'invoice_id')::UUID;
    v_amount NUMERIC(12,2) := ROUND(COALESCE((p_payload->>'total_amount')::NUMERIC, 0), 2);
    v_reason TEXT := COALESCE(NULLIF(trim(COALESCE(p_payload->>'reason', '')), ''), 'Invoice credit note / refund');
    v_refund_mode TEXT := COALESCE(NULLIF(p_payload->>'refund_mode', ''), 'UPI');
    v_process_refund BOOLEAN := COALESCE((p_payload->>'process_refund')::BOOLEAN, true);
    v_inv RECORD;
    v_cn RECORD;
    v_pay RECORD;
    v_cn_no TEXT;
    v_pay_no TEXT;
    v_year TEXT := to_char(CURRENT_DATE, 'YYYY');
    v_tax_ratio NUMERIC := 0;
    v_tax_amt NUMERIC(12,2) := 0;
    v_subtotal NUMERIC(12,2) := 0;
    v_cgst NUMERIC(12,2) := 0;
    v_sgst NUMERIC(12,2) := 0;
    v_igst NUMERIC(12,2) := 0;
    v_new_refund NUMERIC(12,2);
    v_new_balance NUMERIC(12,2);
    v_new_status TEXT;
    v_running_balance FLOAT := 0;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['billing:write', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized to issue credit notes' USING ERRCODE = '42501';
    END IF;
    IF v_amount <= 0 THEN
        RAISE EXCEPTION 'Credit note amount must be greater than zero' USING ERRCODE = '22023';
    END IF;

    SELECT * INTO v_inv
    FROM public.invoices
    WHERE id = v_invoice_id AND clinic_id = v_clinic_id AND is_deleted = false
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invoice not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_amount > (COALESCE(v_inv.total_amount, 0) - COALESCE(v_inv.refund_amount, 0) + 0.01) THEN
        RAISE EXCEPTION 'Credit amount ₹% exceeds refundable invoice amount ₹%',
            v_amount, ROUND((COALESCE(v_inv.total_amount, 0) - COALESCE(v_inv.refund_amount, 0))::NUMERIC, 2)
            USING ERRCODE = '22023';
    END IF;

    IF COALESCE(v_inv.total_amount, 0) > 0 AND COALESCE(v_inv.tax_amount, 0) > 0 THEN
        v_tax_ratio := COALESCE(v_inv.tax_amount, 0) / v_inv.total_amount;
    END IF;
    v_tax_amt := ROUND(v_amount * v_tax_ratio, 2);
    v_subtotal := ROUND(v_amount - v_tax_amt, 2);
    IF UPPER(COALESCE(v_inv.supply_type, 'INTRA_STATE')) = 'INTER_STATE' THEN
        v_igst := v_tax_amt;
    ELSE
        v_cgst := ROUND(v_tax_amt / 2.0, 2);
        v_sgst := ROUND(v_tax_amt - v_cgst, 2);
    END IF;

    v_cn_no := public.next_clinic_code(v_clinic_id, 'CN_' || v_year, 'CN-' || v_year || '-', 4);

    INSERT INTO public.credit_notes (
        clinic_id, invoice_id, patient_id, credit_note_number, credit_date, reason,
        subtotal, cgst_amount, sgst_amount, igst_amount, tax_amount, total_amount,
        refund_mode, status, issued_by
    )
    VALUES (
        v_clinic_id, v_inv.id, v_inv.patient_id, v_cn_no, (now() AT TIME ZONE 'Asia/Kolkata')::DATE, v_reason,
        v_subtotal, v_cgst, v_sgst, v_igst, v_tax_amt, v_amount,
        v_refund_mode, CASE WHEN v_process_refund THEN 'REFUNDED' ELSE 'APPLIED' END, v_user_id
    )
    RETURNING * INTO v_cn;

    v_new_refund := ROUND(COALESCE(v_inv.refund_amount, 0) + v_amount, 2);
    v_new_balance := ROUND(GREATEST(COALESCE(v_inv.total_amount, 0) - COALESCE(v_inv.amount_paid, 0) - v_new_refund, 0), 2);
    IF v_new_refund >= COALESCE(v_inv.total_amount, 0) THEN
        v_new_status := 'REFUNDED';
    ELSIF v_new_balance = 0 THEN
        v_new_status := 'PAID';
    ELSIF COALESCE(v_inv.amount_paid, 0) > 0 THEN
        v_new_status := 'PARTIAL';
    ELSE
        v_new_status := v_inv.status;
    END IF;

    UPDATE public.invoices
    SET refund_amount = v_new_refund,
        balance_amount = v_new_balance,
        status = v_new_status,
        updated_at = now()
    WHERE id = v_inv.id;

    SELECT COALESCE(balance_after, 0) INTO v_running_balance
    FROM public.patient_ledger
    WHERE clinic_id = v_clinic_id AND patient_id = v_inv.patient_id AND is_deleted = false
    ORDER BY created_at DESC LIMIT 1;

    v_running_balance := COALESCE(v_running_balance, 0) - v_amount;

    IF v_process_refund THEN
        v_pay_no := public.next_clinic_code(v_clinic_id, 'REF_' || v_year, 'REF-' || v_year || '-', 4);
        INSERT INTO public.payments (
            clinic_id, invoice_id, patient_id, payment_number, payment_date,
            amount, payment_method, received_by_user_id, notes, is_refund, refund_reason
        )
        VALUES (
            v_clinic_id, v_inv.id, v_inv.patient_id, v_pay_no, (now() AT TIME ZONE 'Asia/Kolkata')::DATE,
            v_amount, v_refund_mode, v_user_id, format('Credit Note %s: %s', v_cn_no, v_reason), true, v_reason
        )
        RETURNING * INTO v_pay;
    END IF;

    INSERT INTO public.patient_ledger (
        clinic_id, patient_id, invoice_id, payment_id, transaction_type, amount, balance_after, description
    )
    VALUES (
        v_clinic_id, v_inv.patient_id, v_inv.id, v_pay.id, 'CREDIT', v_amount, v_running_balance,
        format('Credit Note %s (%s)', v_cn_no, v_reason)
    );

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        v_clinic_id, v_user_id, 'ISSUE_CREDIT_NOTE', 'CreditNote', v_cn.id::TEXT,
        format('Issued credit note %s for invoice %s (₹%s)', v_cn_no, v_inv.invoice_number, v_amount)
    );

    RETURN jsonb_build_object(
        'credit_note', to_jsonb(v_cn),
        'refund_payment', CASE WHEN v_pay.id IS NOT NULL THEN to_jsonb(v_pay) ELSE NULL END,
        'new_balance', v_new_balance,
        'invoice_status', v_new_status
    );
END;
$$;

-- 6F. Upgraded Pharmacy POS Dispensing (GST + Rx link + FEFO + Expired Block)
CREATE OR REPLACE FUNCTION public.dispense_pharmacy_sale_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::DATE;
    v_year TEXT := to_char(CURRENT_DATE, 'YYYY');
    v_sale_no TEXT;
    v_patient_id UUID := NULLIF(p_payload->>'patient_id', '')::UUID;
    v_rx_id UUID := NULLIF(p_payload->>'prescription_id', '')::UUID;
    v_walkin_name TEXT := NULLIF(trim(COALESCE(p_payload->>'patient_name_walkin', '')), '');
    v_walkin_phone TEXT := NULLIF(trim(COALESCE(p_payload->>'patient_phone_walkin', '')), '');
    v_pay_method TEXT := COALESCE(NULLIF(p_payload->>'payment_method', ''), 'Cash');
    v_supply_type TEXT := UPPER(COALESCE(NULLIF(p_payload->>'supply_type', ''), 'INTRA_STATE'));
    v_discount NUMERIC(12,2) := GREATEST(COALESCE((p_payload->>'discount_amount')::NUMERIC, 0), 0);
    v_notes TEXT := NULLIF(p_payload->>'notes', '');
    v_tax_inclusive BOOLEAN := COALESCE((p_payload->>'tax_inclusive')::BOOLEAN, false);
    v_subtotal NUMERIC(12,2) := 0;
    v_tax_amt NUMERIC(12,2) := 0;
    v_cgst NUMERIC(12,2) := 0;
    v_sgst NUMERIC(12,2) := 0;
    v_igst NUMERIC(12,2) := 0;
    v_total NUMERIC(12,2) := 0;
    v_item JSONB;
    v_batch RECORD;
    v_med RECORD;
    v_qty INT;
    v_unit_price NUMERIC(12,2);
    v_line_base NUMERIC(12,2);
    v_line_tax NUMERIC(12,2);
    v_line_cgst NUMERIC(12,2);
    v_line_sgst NUMERIC(12,2);
    v_line_igst NUMERIC(12,2);
    v_line_total NUMERIC(12,2);
    v_after INT;
    v_total_med_stock INT;
    v_sale RECORD;
    v_batch_id UUID;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['pharmacy:write', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized: pharmacy dispense permission required' USING ERRCODE = '42501';
    END IF;
    IF v_supply_type NOT IN ('INTRA_STATE', 'INTER_STATE') THEN
        v_supply_type := 'INTRA_STATE';
    END IF;
    IF jsonb_array_length(COALESCE(p_payload->'items', '[]'::JSONB)) = 0 THEN
        RAISE EXCEPTION 'At least one medicine item is required to complete POS sale' USING ERRCODE = '22023';
    END IF;

    v_sale_no := public.next_clinic_code(v_clinic_id, 'PHARM_' || v_year, 'PH-' || v_year || '-', 4);

    INSERT INTO public.pharmacy_sales (
        clinic_id, patient_id, prescription_id, sale_number, sale_date,
        patient_name_walkin, patient_phone_walkin,
        subtotal, tax_amount, discount_amount, total_amount,
        cgst_amount, sgst_amount, igst_amount, supply_type,
        payment_method, status, notes, created_by
    )
    VALUES (
        v_clinic_id, v_patient_id, v_rx_id, v_sale_no, v_today,
        v_walkin_name, v_walkin_phone,
        0, 0, v_discount, 0,
        0, 0, 0, v_supply_type,
        v_pay_method, 'COMPLETED', v_notes, v_user_id
    )
    RETURNING * INTO v_sale;

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_payload->'items') LOOP
        v_qty := GREATEST(COALESCE((v_item->>'quantity')::INT, 1), 1);
        v_batch_id := NULLIF(v_item->>'batch_id', '')::UUID;

        IF v_batch_id IS NOT NULL THEN
            SELECT b.*, m.name AS med_name, m.hsn_code AS med_hsn, m.gst_rate AS med_gst, m.reorder_level, m.selling_price
            INTO v_batch
            FROM public.inventory_batches b
            JOIN public.medicines m ON m.id = b.medicine_id
            WHERE b.id = v_batch_id AND b.clinic_id = v_clinic_id AND b.is_deleted = false
            FOR UPDATE OF b;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'Selected batch was not found in clinic inventory' USING ERRCODE = 'P0002';
            END IF;
        ELSIF NULLIF(v_item->>'medicine_id', '') IS NOT NULL THEN
            SELECT b.*, m.name AS med_name, m.hsn_code AS med_hsn, m.gst_rate AS med_gst, m.reorder_level, m.selling_price
            INTO v_batch
            FROM public.inventory_batches b
            JOIN public.medicines m ON m.id = b.medicine_id
            WHERE b.medicine_id = (v_item->>'medicine_id')::UUID
              AND b.clinic_id = v_clinic_id
              AND b.is_deleted = false
              AND b.expiry_date >= v_today
              AND b.current_stock >= v_qty
            ORDER BY b.expiry_date ASC
            LIMIT 1
            FOR UPDATE OF b;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'No valid non-expired stock batch available with sufficient quantity' USING ERRCODE = 'P0002';
            END IF;
        ELSE
            RAISE EXCEPTION 'Each pharmacy item must specify a batch_id or medicine_id' USING ERRCODE = '22023';
        END IF;

        IF v_batch.expiry_date < v_today THEN
            RAISE EXCEPTION 'Blocked: Batch % (%) expired on %. Expired medicines cannot be dispensed.',
                v_batch.batch_number, v_batch.med_name, v_batch.expiry_date USING ERRCODE = 'P0001';
        END IF;

        IF v_batch.current_stock < v_qty THEN
            RAISE EXCEPTION 'Insufficient stock for % (Batch %): available %, requested %',
                v_batch.med_name, v_batch.batch_number, v_batch.current_stock, v_qty USING ERRCODE = 'P0001';
        END IF;

        v_after := v_batch.current_stock - v_qty;
        UPDATE public.inventory_batches
        SET current_stock = v_after, updated_at = now()
        WHERE id = v_batch.id;

        v_unit_price := COALESCE(
            NULLIF((v_item->>'unit_price'), '')::NUMERIC,
            NULLIF(v_batch.mrp, 0),
            NULLIF(v_batch.selling_price, 0),
            0
        );

        IF v_tax_inclusive AND COALESCE(v_batch.med_gst, 0) > 0 THEN
            v_line_total := ROUND(v_unit_price * v_qty, 2);
            v_line_base := ROUND(v_line_total / (1 + (v_batch.med_gst / 100.0)), 2);
            v_line_tax := ROUND(v_line_total - v_line_base, 2);
        ELSE
            v_line_base := ROUND(v_unit_price * v_qty, 2);
            v_line_tax := ROUND(v_line_base * (COALESCE(v_batch.med_gst, 0) / 100.0), 2);
            v_line_total := ROUND(v_line_base + v_line_tax, 2);
        END IF;

        IF v_supply_type = 'INTER_STATE' THEN
            v_line_cgst := 0; v_line_sgst := 0; v_line_igst := v_line_tax;
        ELSE
            v_line_cgst := ROUND(v_line_tax / 2.0, 2);
            v_line_sgst := ROUND(v_line_tax - v_line_cgst, 2);
            v_line_igst := 0;
        END IF;

        INSERT INTO public.pharmacy_sale_items (
            clinic_id, sale_id, batch_id, medicine_id, medicine_name, batch_number, expiry_date,
            quantity, unit_price, hsn_code, gst_rate, tax_amount, cgst_amount, sgst_amount, igst_amount, total_price
        )
        VALUES (
            v_clinic_id, v_sale.id, v_batch.id, v_batch.medicine_id, v_batch.med_name, v_batch.batch_number,
            v_batch.expiry_date, v_qty, v_unit_price, COALESCE(v_batch.med_hsn, '3004'),
            COALESCE(v_batch.med_gst, 0), v_line_tax, v_line_cgst, v_line_sgst, v_line_igst, v_line_total
        );

        INSERT INTO public.inventory_transactions (
            clinic_id, medicine_id, batch_id, transaction_type, quantity_delta,
            stock_before, stock_after, reference_type, reference_id, reason, performed_by
        )
        VALUES (
            v_clinic_id, v_batch.medicine_id, v_batch.id, 'PHARMACY_DISPENSE', -v_qty,
            v_batch.current_stock, v_after, 'PharmacySale', v_sale.id,
            format('POS Sale %s (Batch %s)', v_sale_no, v_batch.batch_number), v_user_id
        );

        v_subtotal := v_subtotal + v_line_base;
        v_tax_amt := v_tax_amt + v_line_tax;
        v_cgst := v_cgst + v_line_cgst;
        v_sgst := v_sgst + v_line_sgst;
        v_igst := v_igst + v_line_igst;

        SELECT COALESCE(SUM(current_stock), 0)::INT INTO v_total_med_stock
        FROM public.inventory_batches
        WHERE clinic_id = v_clinic_id AND medicine_id = v_batch.medicine_id
          AND is_deleted = false AND expiry_date >= v_today;

        IF v_total_med_stock <= COALESCE(v_batch.reorder_level, 10) THEN
            PERFORM public.emit_automation_event(
                v_clinic_id,
                'inventory.low_stock',
                'Medicine',
                v_batch.medicine_id,
                v_patient_id,
                jsonb_build_object(
                    'medicine_name', v_batch.med_name,
                    'current_stock', v_total_med_stock,
                    'reorder_level', COALESCE(v_batch.reorder_level, 10)
                )
            );
        END IF;
    END LOOP;

    v_total := ROUND(GREATEST(v_subtotal + v_tax_amt - v_discount, 0), 2);

    UPDATE public.pharmacy_sales
    SET subtotal = v_subtotal,
        tax_amount = v_tax_amt,
        cgst_amount = v_cgst,
        sgst_amount = v_sgst,
        igst_amount = v_igst,
        total_amount = v_total,
        updated_at = now()
    WHERE id = v_sale.id
    RETURNING * INTO v_sale;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        v_clinic_id, v_user_id, 'PHARMACY_DISPENSE', 'PharmacySale', v_sale.id::TEXT,
        format('Dispensed pharmacy sale %s (Total ₹%s, GST ₹%s)', v_sale_no, v_total, v_tax_amt)
    );

    RETURN to_jsonb(v_sale);
END;
$$;

-- 6G. Atomic Pharmacy Return & Restock
CREATE OR REPLACE FUNCTION public.return_pharmacy_sale_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_sale_id UUID := (p_payload->>'sale_id')::UUID;
    v_reason TEXT := COALESCE(NULLIF(trim(COALESCE(p_payload->>'reason', '')), ''), 'Patient medicine return');
    v_refund_method TEXT := COALESCE(NULLIF(p_payload->>'refund_method', ''), 'Cash');
    v_today DATE := (now() AT TIME ZONE 'Asia/Kolkata')::DATE;
    v_year TEXT := to_char(CURRENT_DATE, 'YYYY');
    v_ret_no TEXT;
    v_sale RECORD;
    v_item JSONB;
    v_si RECORD;
    v_batch RECORD;
    v_ret_qty INT;
    v_prop_sub NUMERIC(12,2);
    v_prop_tax NUMERIC(12,2);
    v_prop_total NUMERIC(12,2);
    v_sub_sum NUMERIC(12,2) := 0;
    v_tax_sum NUMERIC(12,2) := 0;
    v_total_refund NUMERIC(12,2) := 0;
    v_ret_items JSONB := '[]'::JSONB;
    v_ret RECORD;
    v_total_remaining INT;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['pharmacy:write', 'billing:write', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized to process pharmacy returns' USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_sale
    FROM public.pharmacy_sales
    WHERE id = v_sale_id AND clinic_id = v_clinic_id AND is_deleted = false
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Pharmacy sale not found' USING ERRCODE = 'P0002';
    END IF;

    IF jsonb_array_length(COALESCE(p_payload->'items', '[]'::JSONB)) = 0 THEN
        RAISE EXCEPTION 'Select at least one sold item to return' USING ERRCODE = '22023';
    END IF;

    v_ret_no := public.next_clinic_code(v_clinic_id, 'PRET_' || v_year, 'PRET-' || v_year || '-', 4);

    FOR v_item IN SELECT * FROM jsonb_array_elements(p_payload->'items') LOOP
        v_ret_qty := GREATEST(COALESCE((v_item->>'return_quantity')::INT, 0), 0);
        IF v_ret_qty <= 0 THEN
            CONTINUE;
        END IF;

        SELECT * INTO v_si
        FROM public.pharmacy_sale_items
        WHERE id = (v_item->>'sale_item_id')::UUID
          AND sale_id = v_sale.id
          AND clinic_id = v_clinic_id
          AND is_deleted = false
        FOR UPDATE;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Sale line item not found' USING ERRCODE = 'P0002';
        END IF;

        IF (COALESCE(v_si.returned_quantity, 0) + v_ret_qty) > v_si.quantity THEN
            RAISE EXCEPTION 'Return quantity % exceeds remaining returnable quantity (% left) for %',
                v_ret_qty, v_si.quantity - COALESCE(v_si.returned_quantity, 0), v_si.medicine_name
                USING ERRCODE = '22023';
        END IF;

        SELECT * INTO v_batch
        FROM public.inventory_batches
        WHERE id = v_si.batch_id AND clinic_id = v_clinic_id
        FOR UPDATE;

        -- Restock batch automatically
        UPDATE public.inventory_batches
        SET current_stock = current_stock + v_ret_qty, updated_at = now()
        WHERE id = v_si.batch_id;

        UPDATE public.pharmacy_sale_items
        SET returned_quantity = COALESCE(returned_quantity, 0) + v_ret_qty,
            updated_at = now()
        WHERE id = v_si.id;

        INSERT INTO public.inventory_transactions (
            clinic_id, medicine_id, batch_id, transaction_type, quantity_delta,
            stock_before, stock_after, reference_type, reference_id, reason, performed_by
        )
        VALUES (
            v_clinic_id, COALESCE(v_si.medicine_id, v_batch.medicine_id), v_si.batch_id,
            'PHARMACY_RETURN', v_ret_qty, v_batch.current_stock, v_batch.current_stock + v_ret_qty,
            'PharmacyReturn', v_sale.id, format('Return %s (%s): %s', v_ret_no, v_si.medicine_name, v_reason), v_user_id
        );

        v_prop_total := ROUND((COALESCE(v_si.total_price, 0)::NUMERIC / GREATEST(v_si.quantity, 1)) * v_ret_qty, 2);
        v_prop_tax := ROUND((COALESCE(v_si.tax_amount, 0)::NUMERIC / GREATEST(v_si.quantity, 1)) * v_ret_qty, 2);
        v_prop_sub := ROUND(v_prop_total - v_prop_tax, 2);

        v_sub_sum := v_sub_sum + v_prop_sub;
        v_tax_sum := v_tax_sum + v_prop_tax;
        v_total_refund := v_total_refund + v_prop_total;

        v_ret_items := v_ret_items || jsonb_build_object(
            'sale_item_id', v_si.id,
            'medicine_name', v_si.medicine_name,
            'batch_number', v_si.batch_number,
            'return_quantity', v_ret_qty,
            'refund_amount', v_prop_total
        );
    END LOOP;

    IF v_total_refund <= 0 THEN
        RAISE EXCEPTION 'Return quantity must be greater than zero' USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.pharmacy_returns (
        clinic_id, sale_id, patient_id, return_number, return_date,
        reason, refund_method, subtotal, tax_amount, total_refund, items_json, created_by
    )
    VALUES (
        v_clinic_id, v_sale.id, v_sale.patient_id, v_ret_no, v_today,
        v_reason, v_refund_method, v_sub_sum, v_tax_sum, v_total_refund, v_ret_items, v_user_id
    )
    RETURNING * INTO v_ret;

    SELECT COALESCE(SUM(quantity - COALESCE(returned_quantity, 0)), 0)::INT INTO v_total_remaining
    FROM public.pharmacy_sale_items
    WHERE sale_id = v_sale.id AND is_deleted = false;

    UPDATE public.pharmacy_sales
    SET returned_amount = COALESCE(returned_amount, 0) + v_total_refund,
        status = CASE WHEN v_total_remaining <= 0 THEN 'RETURNED' ELSE 'PARTIAL_RETURN' END,
        updated_at = now()
    WHERE id = v_sale.id;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        v_clinic_id, v_user_id, 'PHARMACY_RETURN', 'PharmacyReturn', v_ret.id::TEXT,
        format('Returned %s against %s (Refund ₹%s via %s)', v_ret_no, v_sale.sale_number, v_total_refund, v_refund_method)
    );

    RETURN to_jsonb(v_ret);
END;
$$;

-- 6H. Advanced Financial Analytics, P&L, GST Report, Aging & Doctor Revenue
CREATE OR REPLACE FUNCTION public.get_advanced_financial_report(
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
    v_inv_billed NUMERIC(12,2) := 0;
    v_inv_tax NUMERIC(12,2) := 0;
    v_inv_cgst NUMERIC(12,2) := 0;
    v_inv_sgst NUMERIC(12,2) := 0;
    v_inv_igst NUMERIC(12,2) := 0;
    v_inv_discount NUMERIC(12,2) := 0;
    v_pharm_gross NUMERIC(12,2) := 0;
    v_pharm_tax NUMERIC(12,2) := 0;
    v_pharm_cgst NUMERIC(12,2) := 0;
    v_pharm_sgst NUMERIC(12,2) := 0;
    v_pharm_igst NUMERIC(12,2) := 0;
    v_pharm_returns NUMERIC(12,2) := 0;
    v_credit_notes NUMERIC(12,2) := 0;
    v_collected NUMERIC(12,2) := 0;
    v_refunds NUMERIC(12,2) := 0;
    v_expenses NUMERIC(12,2) := 0;
    v_outstanding NUMERIC(12,2) := 0;
    v_payment_modes JSONB;
    v_gst_breakdown JSONB;
    v_expenses_by_cat JSONB;
    v_doctor_revenue JSONB;
    v_aging JSONB;
    v_daily_series JSONB;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['reports:read', 'billing:read', 'admin:all']) THEN
        RAISE EXCEPTION 'Unauthorized to view financial reports' USING ERRCODE = '42501';
    END IF;

    SELECT
        COALESCE(SUM(total_amount), 0),
        COALESCE(SUM(tax_amount), 0),
        COALESCE(SUM(cgst_amount), 0),
        COALESCE(SUM(sgst_amount), 0),
        COALESCE(SUM(igst_amount), 0),
        COALESCE(SUM(discount_amount), 0)
    INTO v_inv_billed, v_inv_tax, v_inv_cgst, v_inv_sgst, v_inv_igst, v_inv_discount
    FROM public.invoices
    WHERE clinic_id = v_clinic_id AND is_deleted = false
      AND invoice_date >= v_start AND invoice_date <= v_end;

    SELECT
        COALESCE(SUM(total_amount), 0),
        COALESCE(SUM(tax_amount), 0),
        COALESCE(SUM(cgst_amount), 0),
        COALESCE(SUM(sgst_amount), 0),
        COALESCE(SUM(igst_amount), 0),
        COALESCE(SUM(returned_amount), 0)
    INTO v_pharm_gross, v_pharm_tax, v_pharm_cgst, v_pharm_sgst, v_pharm_igst, v_pharm_returns
    FROM public.pharmacy_sales
    WHERE clinic_id = v_clinic_id AND is_deleted = false
      AND sale_date >= v_start AND sale_date <= v_end;

    SELECT COALESCE(SUM(total_amount), 0)
    INTO v_credit_notes
    FROM public.credit_notes
    WHERE clinic_id = v_clinic_id AND is_deleted = false
      AND credit_date >= v_start AND credit_date <= v_end;

    SELECT
        COALESCE(SUM(CASE WHEN COALESCE(is_refund, false) = false THEN amount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN COALESCE(is_refund, false) = true THEN amount ELSE 0 END), 0)
    INTO v_collected, v_refunds
    FROM public.payments
    WHERE clinic_id = v_clinic_id AND is_deleted = false
      AND payment_date >= v_start AND payment_date <= v_end;

    SELECT COALESCE(SUM(amount), 0)
    INTO v_expenses
    FROM public.expenses
    WHERE clinic_id = v_clinic_id AND is_deleted = false
      AND expense_date >= v_start AND expense_date <= v_end;

    SELECT COALESCE(SUM(balance_amount), 0)
    INTO v_outstanding
    FROM public.invoices
    WHERE clinic_id = v_clinic_id AND is_deleted = false AND balance_amount > 0;

    -- Payment mode split (Collections + POS Net Sales)
    SELECT COALESCE(jsonb_agg(row_to_json(sub)), '[]'::JSONB) INTO v_payment_modes
    FROM (
        SELECT mode AS payment_method, SUM(amt) AS total, SUM(cnt)::INT AS count
        FROM (
            SELECT payment_method AS mode, amount AS amt, 1 AS cnt
            FROM public.payments
            WHERE clinic_id = v_clinic_id AND is_deleted = false AND COALESCE(is_refund, false) = false
              AND payment_date >= v_start AND payment_date <= v_end
            UNION ALL
            SELECT payment_method AS mode, GREATEST(total_amount - COALESCE(returned_amount, 0), 0) AS amt, 1 AS cnt
            FROM public.pharmacy_sales
            WHERE clinic_id = v_clinic_id AND is_deleted = false
              AND sale_date >= v_start AND sale_date <= v_end
        ) t
        GROUP BY mode
        ORDER BY total DESC
    ) sub;

    -- HSN / GST Summary across Invoices and Pharmacy POS
    SELECT COALESCE(jsonb_agg(row_to_json(sub)), '[]'::JSONB) INTO v_gst_breakdown
    FROM (
        SELECT hsn_code, gst_rate, SUM(taxable_value) AS taxable_value,
               SUM(cgst) AS cgst_amount, SUM(sgst) AS sgst_amount, SUM(igst) AS igst_amount,
               SUM(tax_amt) AS total_tax
        FROM (
            SELECT COALESCE(ii.hsn_code, '999312') AS hsn_code,
                   COALESCE(ii.gst_rate, 0) AS gst_rate,
                   GREATEST((ii.unit_price * ii.quantity) - COALESCE(ii.discount_amount, 0), 0) AS taxable_value,
                   COALESCE(ii.cgst_amount, 0) AS cgst,
                   COALESCE(ii.sgst_amount, 0) AS sgst,
                   COALESCE(ii.igst_amount, 0) AS igst,
                   COALESCE(ii.tax_amount, 0) AS tax_amt
            FROM public.invoice_items ii
            JOIN public.invoices inv ON inv.id = ii.invoice_id
            WHERE inv.clinic_id = v_clinic_id AND inv.is_deleted = false AND ii.is_deleted = false
              AND inv.invoice_date >= v_start AND inv.invoice_date <= v_end
            UNION ALL
            SELECT COALESCE(psi.hsn_code, '3004') AS hsn_code,
                   COALESCE(psi.gst_rate, 0) AS gst_rate,
                   GREATEST(psi.total_price - COALESCE(psi.tax_amount, 0), 0) AS taxable_value,
                   COALESCE(psi.cgst_amount, 0) AS cgst,
                   COALESCE(psi.sgst_amount, 0) AS sgst,
                   COALESCE(psi.igst_amount, 0) AS igst,
                   COALESCE(psi.tax_amount, 0) AS tax_amt
            FROM public.pharmacy_sale_items psi
            JOIN public.pharmacy_sales ps ON ps.id = psi.sale_id
            WHERE ps.clinic_id = v_clinic_id AND ps.is_deleted = false AND psi.is_deleted = false
              AND ps.sale_date >= v_start AND ps.sale_date <= v_end
        ) g
        GROUP BY hsn_code, gst_rate
        ORDER BY total_tax DESC, taxable_value DESC
    ) sub;

    -- Expenses by Category
    SELECT COALESCE(jsonb_agg(row_to_json(sub)), '[]'::JSONB) INTO v_expenses_by_cat
    FROM (
        SELECT category, SUM(amount) AS total, COUNT(*)::INT AS count
        FROM public.expenses
        WHERE clinic_id = v_clinic_id AND is_deleted = false
          AND expense_date >= v_start AND expense_date <= v_end
        GROUP BY category
        ORDER BY total DESC
    ) sub;

    -- Doctor-wise Revenue
    SELECT COALESCE(jsonb_agg(row_to_json(sub)), '[]'::JSONB) INTO v_doctor_revenue
    FROM (
        SELECT COALESCE(d.id::TEXT, 'clinic-general') AS doctor_id,
               COALESCE(d.full_name, 'General / Walk-in') AS doctor_name,
               COUNT(inv.id)::INT AS invoice_count,
               COALESCE(SUM(inv.total_amount), 0) AS billed_total,
               COALESCE(SUM(inv.amount_paid), 0) AS collected_total,
               COALESCE(SUM(inv.balance_amount), 0) AS pending_total
        FROM public.invoices inv
        LEFT JOIN public.doctors d ON d.id = inv.doctor_id
        WHERE inv.clinic_id = v_clinic_id AND inv.is_deleted = false
          AND inv.invoice_date >= v_start AND inv.invoice_date <= v_end
        GROUP BY d.id, d.full_name
        ORDER BY billed_total DESC
    ) sub;

    -- Outstanding Aging Buckets
    SELECT jsonb_build_object(
        'current_0_30', COALESCE(SUM(CASE WHEN (v_end - invoice_date) <= 30 THEN balance_amount ELSE 0 END), 0),
        'days_31_60', COALESCE(SUM(CASE WHEN (v_end - invoice_date) BETWEEN 31 AND 60 THEN balance_amount ELSE 0 END), 0),
        'days_60_plus', COALESCE(SUM(CASE WHEN (v_end - invoice_date) > 60 THEN balance_amount ELSE 0 END), 0),
        'open_invoices_count', COUNT(*)::INT
    ) INTO v_aging
    FROM public.invoices
    WHERE clinic_id = v_clinic_id AND is_deleted = false AND balance_amount > 0;

    -- Daily Revenue vs Expense Trend
    SELECT COALESCE(jsonb_agg(row_to_json(sub) ORDER BY sub.date), '[]'::JSONB) INTO v_daily_series
    FROM (
        SELECT d.dt::DATE::TEXT AS date,
               COALESCE((SELECT SUM(total_amount) FROM public.invoices i WHERE i.clinic_id = v_clinic_id AND i.is_deleted = false AND i.invoice_date = d.dt::DATE), 0)
               + COALESCE((SELECT SUM(total_amount - COALESCE(returned_amount, 0)) FROM public.pharmacy_sales ps WHERE ps.clinic_id = v_clinic_id AND ps.is_deleted = false AND ps.sale_date = d.dt::DATE), 0) AS gross_revenue,
               COALESCE((SELECT SUM(amount) FROM public.payments p WHERE p.clinic_id = v_clinic_id AND p.is_deleted = false AND COALESCE(p.is_refund, false) = false AND p.payment_date = d.dt::DATE), 0)
               + COALESCE((SELECT SUM(total_amount - COALESCE(returned_amount, 0)) FROM public.pharmacy_sales ps WHERE ps.clinic_id = v_clinic_id AND ps.is_deleted = false AND ps.sale_date = d.dt::DATE), 0) AS cash_inflow,
               COALESCE((SELECT SUM(amount) FROM public.expenses e WHERE e.clinic_id = v_clinic_id AND e.is_deleted = false AND e.expense_date = d.dt::DATE), 0) AS expenses
        FROM generate_series(GREATEST(v_start, v_end - 30), v_end, interval '1 day') AS d(dt)
    ) sub;

    RETURN jsonb_build_object(
        'start_date', v_start,
        'end_date', v_end,
        'summary', jsonb_build_object(
            'invoices_billed', v_inv_billed,
            'pharmacy_net_sales', GREATEST(v_pharm_gross - v_pharm_returns, 0),
            'total_gross_revenue', (v_inv_billed + GREATEST(v_pharm_gross - v_pharm_returns, 0) - v_credit_notes),
            'payments_collected', v_collected,
            'total_cash_inflow', (v_collected + GREATEST(v_pharm_gross - v_pharm_returns, 0) - v_refunds),
            'total_gst_collected', (v_inv_tax + v_pharm_tax),
            'cgst_total', (v_inv_cgst + v_pharm_cgst),
            'sgst_total', (v_inv_sgst + v_pharm_sgst),
            'igst_total', (v_inv_igst + v_pharm_igst),
            'discounts_total', v_inv_discount,
            'credit_notes_total', v_credit_notes,
            'refunds_total', (v_refunds + v_pharm_returns),
            'expenses_total', v_expenses,
            'net_profit_accrual', ((v_inv_billed + GREATEST(v_pharm_gross - v_pharm_returns, 0) - v_credit_notes) - v_expenses),
            'net_profit_cash', ((v_collected + GREATEST(v_pharm_gross - v_pharm_returns, 0) - v_refunds) - v_expenses),
            'outstanding_receivables', v_outstanding
        ),
        'payment_modes', v_payment_modes,
        'gst_breakdown', v_gst_breakdown,
        'expenses_by_category', v_expenses_by_cat,
        'doctor_revenue', v_doctor_revenue,
        'aging_receivables', v_aging,
        'daily_series', v_daily_series
    );
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. Least-Privilege Grants & Realtime Publication
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.upsert_medicine_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_medicine_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.upsert_supplier_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_supplier_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.record_supplier_transaction_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_supplier_transaction_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.create_invoice_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_invoice_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.issue_credit_note_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.issue_credit_note_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.dispense_pharmacy_sale_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dispense_pharmacy_sale_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.return_pharmacy_sale_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.return_pharmacy_sale_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_advanced_financial_report(DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_advanced_financial_report(DATE, DATE) TO authenticated, service_role;

DO $$
DECLARE
    v_tbl TEXT;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        FOREACH v_tbl IN ARRAY ARRAY['supplier_transactions', 'credit_notes', 'pharmacy_returns', 'expenses'] LOOP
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
SET database_schema_version = '0024'
WHERE clinic_slug = 'cliniq-pilot';
