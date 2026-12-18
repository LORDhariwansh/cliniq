-- ============================================================================
-- CLINIQ Migration 0023 (Phase 2): SOAP Notes, Medical History & Allergies,
-- Multilingual & Custom Rx Templates, and Lab Report Management
-- Purely additive & backward-compatible; enforces clinic-level RLS and atomic RPCs.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. Phase 1 Advisor Security & Performance Hygiene
-- ----------------------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = '_sanitize_meta_err'
    ) THEN
        ALTER FUNCTION public._sanitize_meta_err(INTEGER, JSONB, TEXT) SET search_path = public;
    END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

DO $$
DECLARE
    v_fn RECORD;
BEGIN
    FOR v_fn IN
        SELECT p.oid::regprocedure AS sig
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public'
          AND p.proname IN (
              'trg_appointments_emit_automation',
              'trg_encounters_emit_automation',
              'trg_enforce_whatsapp_daily_limit',
              'trg_invoices_cancel_overdue_automation',
              'trg_payments_emit_automation',
              'trg_prescriptions_emit_automation',
              'trg_seed_clinic_automation_rules'
          )
    LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', v_fn.sig);
    END LOOP;
END $$;

-- Fix auth_rls_initplan on users & vendor_users
DROP POLICY IF EXISTS vendor_users_self_select ON public.vendor_users;
CREATE POLICY vendor_users_self_select ON public.vendor_users
    FOR SELECT TO authenticated
    USING (auth_user_id = (SELECT auth.uid()) OR public.is_vendor_user());

DROP POLICY IF EXISTS users_select_own_or_admin ON public.users;
CREATE POLICY users_select_own_or_admin ON public.users
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND (auth_user_id = (SELECT auth.uid()) OR public.has_role('ADMIN'))
    );

DROP POLICY IF EXISTS users_self_update_safe ON public.users;
CREATE POLICY users_self_update_safe ON public.users
    FOR UPDATE TO authenticated
    USING (auth_user_id = (SELECT auth.uid()) AND is_deleted = false)
    WITH CHECK (auth_user_id = (SELECT auth.uid()) AND clinic_id = public.get_my_clinic_id());

-- ----------------------------------------------------------------------------
-- 1. Extend Existing Tables for Multilingual Rx, A4/A5, and Medical History
-- ----------------------------------------------------------------------------
ALTER TABLE public.clinic_settings
    ADD COLUMN IF NOT EXISTS default_prescription_language VARCHAR(10) NOT NULL DEFAULT 'en';

ALTER TABLE public.prescriptions
    ADD COLUMN IF NOT EXISTS language VARCHAR(10) NOT NULL DEFAULT 'en',
    ADD COLUMN IF NOT EXISTS paper_format VARCHAR(10) NOT NULL DEFAULT 'A4',
    ADD COLUMN IF NOT EXISTS template_id UUID,
    ADD COLUMN IF NOT EXISTS custom_header TEXT,
    ADD COLUMN IF NOT EXISTS custom_footer TEXT;

ALTER TABLE public.patient_medical_histories
    ADD COLUMN IF NOT EXISTS previous_diseases TEXT,
    ADD COLUMN IF NOT EXISTS medical_conditions JSONB NOT NULL DEFAULT '[]'::JSONB,
    ADD COLUMN IF NOT EXISTS surgical_history TEXT,
    ADD COLUMN IF NOT EXISTS blood_pressure VARCHAR(30),
    ADD COLUMN IF NOT EXISTS diabetes_status VARCHAR(40),
    ADD COLUMN IF NOT EXISTS pregnancy_lactation_status VARCHAR(60),
    ADD COLUMN IF NOT EXISTS smoking_alcohol_history VARCHAR(120),
    ADD COLUMN IF NOT EXISTS updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_pmh_updated_by ON public.patient_medical_histories(updated_by);

-- ----------------------------------------------------------------------------
-- 2. Custom Prescription Templates (Specialty & Reusable Medicine Bundles)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.prescription_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    doctor_id UUID REFERENCES public.doctors(id) ON DELETE SET NULL,
    name VARCHAR(150) NOT NULL,
    specialty VARCHAR(100) NOT NULL DEFAULT 'Dermatology',
    diagnosis VARCHAR(255),
    chief_complaint TEXT,
    exam_findings TEXT,
    advice TEXT,
    investigations_advised TEXT,
    default_language VARCHAR(10) NOT NULL DEFAULT 'en',
    paper_format VARCHAR(10) NOT NULL DEFAULT 'A4',
    custom_header TEXT,
    custom_footer TEXT,
    follow_up_days INTEGER NOT NULL DEFAULT 14,
    items JSONB NOT NULL DEFAULT '[]'::JSONB,
    is_shared BOOLEAN NOT NULL DEFAULT true,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS idx_rx_templates_clinic ON public.prescription_templates(clinic_id);
CREATE INDEX IF NOT EXISTS idx_rx_templates_doctor ON public.prescription_templates(doctor_id);
CREATE INDEX IF NOT EXISTS idx_rx_templates_created_by ON public.prescription_templates(created_by);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.table_constraints
        WHERE constraint_schema = 'public'
          AND table_name = 'prescriptions'
          AND constraint_name = 'fk_prescriptions_template'
    ) THEN
        ALTER TABLE public.prescriptions
            ADD CONSTRAINT fk_prescriptions_template
            FOREIGN KEY (template_id) REFERENCES public.prescription_templates(id) ON DELETE SET NULL;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_prescriptions_template_id ON public.prescriptions(template_id);

-- ----------------------------------------------------------------------------
-- 3. Structured SOAP Notes Table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.soap_notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
    doctor_id UUID NOT NULL REFERENCES public.doctors(id) ON DELETE CASCADE,
    encounter_id UUID REFERENCES public.encounters(id) ON DELETE CASCADE,
    appointment_id UUID REFERENCES public.appointments(id) ON DELETE SET NULL,
    note_date DATE NOT NULL DEFAULT CURRENT_DATE,
    subjective TEXT NOT NULL DEFAULT '',
    objective TEXT NOT NULL DEFAULT '',
    assessment TEXT NOT NULL DEFAULT '',
    plan TEXT NOT NULL DEFAULT '',
    vitals_json JSONB NOT NULL DEFAULT '{}'::JSONB,
    structured_data JSONB NOT NULL DEFAULT '{}'::JSONB,
    is_signed BOOLEAN NOT NULL DEFAULT true,
    signed_at TIMESTAMPTZ DEFAULT now(),
    created_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS idx_soap_notes_clinic_patient ON public.soap_notes(clinic_id, patient_id, note_date DESC);
CREATE INDEX IF NOT EXISTS idx_soap_notes_doctor ON public.soap_notes(doctor_id);
CREATE INDEX IF NOT EXISTS idx_soap_notes_encounter ON public.soap_notes(encounter_id);
CREATE INDEX IF NOT EXISTS idx_soap_notes_appointment ON public.soap_notes(appointment_id);
CREATE INDEX IF NOT EXISTS idx_soap_notes_created_by ON public.soap_notes(created_by);

-- ----------------------------------------------------------------------------
-- 4. Normalized Patient Allergies Table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.patient_allergies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
    allergen VARCHAR(200) NOT NULL,
    allergy_type VARCHAR(40) NOT NULL DEFAULT 'DRUG',
    severity VARCHAR(30) NOT NULL DEFAULT 'MODERATE',
    reaction TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    notes TEXT,
    recorded_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS idx_patient_allergies_clinic_pt ON public.patient_allergies(clinic_id, patient_id);
CREATE INDEX IF NOT EXISTS idx_patient_allergies_recorded_by ON public.patient_allergies(recorded_by);

-- ----------------------------------------------------------------------------
-- 5. Lab Report Management Tables (lab_tests, lab_orders, lab_results)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.lab_tests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    code VARCHAR(50) NOT NULL,
    name VARCHAR(200) NOT NULL,
    category VARCHAR(100) NOT NULL DEFAULT 'Pathology',
    sample_type VARCHAR(80) NOT NULL DEFAULT 'Blood',
    turnaround_hours INTEGER NOT NULL DEFAULT 24,
    price DOUBLE PRECISION NOT NULL DEFAULT 0,
    parameters JSONB NOT NULL DEFAULT '[]'::JSONB,
    preparation_instructions TEXT,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT uq_lab_tests_clinic_code UNIQUE (clinic_id, code)
);

CREATE INDEX IF NOT EXISTS idx_lab_tests_clinic ON public.lab_tests(clinic_id);

CREATE TABLE IF NOT EXISTS public.lab_orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    order_number VARCHAR(50) NOT NULL,
    patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
    doctor_id UUID REFERENCES public.doctors(id) ON DELETE SET NULL,
    encounter_id UUID REFERENCES public.encounters(id) ON DELETE SET NULL,
    order_date DATE NOT NULL DEFAULT CURRENT_DATE,
    priority VARCHAR(20) NOT NULL DEFAULT 'ROUTINE',
    status VARCHAR(30) NOT NULL DEFAULT 'ORDERED',
    clinical_notes TEXT,
    requisition_notes TEXT,
    reviewed_by_doctor_id UUID REFERENCES public.doctors(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    review_notes TEXT,
    ordered_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT uq_lab_orders_clinic_num UNIQUE (clinic_id, order_number)
);

CREATE INDEX IF NOT EXISTS idx_lab_orders_clinic_date ON public.lab_orders(clinic_id, order_date DESC);
CREATE INDEX IF NOT EXISTS idx_lab_orders_patient ON public.lab_orders(patient_id);
CREATE INDEX IF NOT EXISTS idx_lab_orders_doctor ON public.lab_orders(doctor_id);
CREATE INDEX IF NOT EXISTS idx_lab_orders_encounter ON public.lab_orders(encounter_id);
CREATE INDEX IF NOT EXISTS idx_lab_orders_reviewed_by ON public.lab_orders(reviewed_by_doctor_id);
CREATE INDEX IF NOT EXISTS idx_lab_orders_ordered_by ON public.lab_orders(ordered_by);

CREATE TABLE IF NOT EXISTS public.lab_results (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    lab_order_id UUID NOT NULL REFERENCES public.lab_orders(id) ON DELETE CASCADE,
    lab_test_id UUID NOT NULL REFERENCES public.lab_tests(id) ON DELETE RESTRICT,
    patient_id UUID NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
    test_name VARCHAR(200) NOT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
    result_values JSONB NOT NULL DEFAULT '[]'::JSONB,
    summary_interpretation TEXT,
    abnormal_flag VARCHAR(20) NOT NULL DEFAULT 'NORMAL',
    attachment_bucket VARCHAR(100) NOT NULL DEFAULT 'cliniq-documents',
    attachment_path VARCHAR(600),
    entered_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    entered_at TIMESTAMPTZ,
    verified_by_doctor_id UUID REFERENCES public.doctors(id) ON DELETE SET NULL,
    verified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS idx_lab_results_clinic_order ON public.lab_results(clinic_id, lab_order_id);
CREATE INDEX IF NOT EXISTS idx_lab_results_patient ON public.lab_results(patient_id);
CREATE INDEX IF NOT EXISTS idx_lab_results_test ON public.lab_results(lab_test_id);
CREATE INDEX IF NOT EXISTS idx_lab_results_entered_by ON public.lab_results(entered_by);
CREATE INDEX IF NOT EXISTS idx_lab_results_verified_by ON public.lab_results(verified_by_doctor_id);

-- ----------------------------------------------------------------------------
-- 6. Row Level Security Policies on New Phase 2 Tables
-- ----------------------------------------------------------------------------
ALTER TABLE public.prescription_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.soap_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.patient_allergies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_tests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lab_results ENABLE ROW LEVEL SECURITY;

-- Prescription Templates
DROP POLICY IF EXISTS rx_templates_select ON public.prescription_templates;
CREATE POLICY rx_templates_select ON public.prescription_templates
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['prescriptions:read', 'emr:read', 'appointments:read'])
    );

DROP POLICY IF EXISTS rx_templates_write ON public.prescription_templates;
CREATE POLICY rx_templates_write ON public.prescription_templates
    FOR ALL TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['prescriptions:write', 'emr:write', 'admin:all'])
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['prescriptions:write', 'emr:write', 'admin:all'])
    );

-- SOAP Notes (Doctor / Admin EMR restricted)
DROP POLICY IF EXISTS soap_notes_select ON public.soap_notes;
CREATE POLICY soap_notes_select ON public.soap_notes
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_permission('emr:read')
    );

DROP POLICY IF EXISTS soap_notes_write ON public.soap_notes;
CREATE POLICY soap_notes_write ON public.soap_notes
    FOR ALL TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND public.has_permission('emr:write')
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND public.has_permission('emr:write')
    );

-- Patient Allergies (Readable by reception/doctors/pharmacists, writable by reception/doctors)
DROP POLICY IF EXISTS patient_allergies_select ON public.patient_allergies;
CREATE POLICY patient_allergies_select ON public.patient_allergies
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['patients:read', 'emr:read', 'prescriptions:read'])
    );

DROP POLICY IF EXISTS patient_allergies_write ON public.patient_allergies;
CREATE POLICY patient_allergies_write ON public.patient_allergies
    FOR ALL TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['patients:write', 'emr:write'])
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['patients:write', 'emr:write'])
    );

-- Lab Tests Catalogue
DROP POLICY IF EXISTS lab_tests_select ON public.lab_tests;
CREATE POLICY lab_tests_select ON public.lab_tests
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['patients:read', 'emr:read', 'appointments:read', 'billing:read'])
    );

DROP POLICY IF EXISTS lab_tests_write ON public.lab_tests;
CREATE POLICY lab_tests_write ON public.lab_tests
    FOR ALL TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['emr:write', 'admin:all'])
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['emr:write', 'admin:all'])
    );

-- Lab Orders
DROP POLICY IF EXISTS lab_orders_select ON public.lab_orders;
CREATE POLICY lab_orders_select ON public.lab_orders
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['patients:read', 'emr:read', 'appointments:read'])
    );

DROP POLICY IF EXISTS lab_orders_write ON public.lab_orders;
CREATE POLICY lab_orders_write ON public.lab_orders
    FOR ALL TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['emr:write', 'patients:write'])
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['emr:write', 'patients:write'])
    );

-- Lab Results
DROP POLICY IF EXISTS lab_results_select ON public.lab_results;
CREATE POLICY lab_results_select ON public.lab_results
    FOR SELECT TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND is_deleted = false
        AND public.has_any_permission(ARRAY['patients:read', 'emr:read', 'appointments:read'])
    );

DROP POLICY IF EXISTS lab_results_write ON public.lab_results;
CREATE POLICY lab_results_write ON public.lab_results
    FOR ALL TO authenticated
    USING (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['emr:write', 'patients:write'])
    )
    WITH CHECK (
        clinic_id = public.get_my_clinic_id()
        AND public.has_any_permission(ARRAY['emr:write', 'patients:write'])
    );

-- ----------------------------------------------------------------------------
-- 7. Seed Default Prescription Templates & Lab Tests per Existing Clinic
-- ----------------------------------------------------------------------------
DO $$
DECLARE
    v_clinic RECORD;
BEGIN
    FOR v_clinic IN SELECT id FROM public.clinics WHERE is_deleted = false LOOP
        IF NOT EXISTS (SELECT 1 FROM public.prescription_templates WHERE clinic_id = v_clinic.id AND is_deleted = false) THEN
            INSERT INTO public.prescription_templates (
                clinic_id, name, specialty, diagnosis, chief_complaint, exam_findings,
                advice, investigations_advised, default_language, paper_format, follow_up_days, items
            ) VALUES
            (
                v_clinic.id,
                'Acne Vulgaris (Grade II)',
                'Dermatology',
                'Acne Vulgaris (Grade II - Papulopustular)',
                'Inflammatory papules and pustules on cheeks and forehead.',
                'Multiple erythematous papules and closed comedones on cheeks. No keloidal scarring.',
                'Gentle salicylic cleanser twice daily. Avoid picking lesions. Non-comedogenic sunscreen SPF 50.',
                'Baseline LFT if systemic retinoids planned.',
                'en', 'A4', 14,
                '[
                  {"medicine_name":"Adapalene 0.1% + Benzoyl Peroxide 2.5% Gel","dosage_form":"Gel","strength":"0.1% / 2.5%","frequency":"Once Daily (Night)","timing":"Bedtime","duration":"30 Days","quantity":"1 Tube","instructions":"Apply thin layer at bedtime"},
                  {"medicine_name":"Doxycycline 100mg Capsules","dosage_form":"Capsule","strength":"100mg","frequency":"Once Daily","timing":"After meals","duration":"14 Days","quantity":"14 Caps","instructions":"Take with full glass of water"}
                ]'::JSONB
            ),
            (
                v_clinic.id,
                'Melasma & Pigmentation',
                'Dermatology',
                'Melasma (Centrofacial Pattern - Epidermal)',
                'Bilateral brownish hyperpigmented patches across malar cheeks.',
                'Irregular light-to-dark brown macules on bilateral zygomatic arches and bridge of nose.',
                'Strict UV protection with mineral sunscreen. Avoid hot steam facials.',
                NULL,
                'en', 'A4', 21,
                '[
                  {"medicine_name":"Azelaic Acid 20% Cream","dosage_form":"Cream","strength":"20%","frequency":"Twice Daily","timing":"After Cleansing","duration":"30 Days","quantity":"1 Tube","instructions":"Apply thinly over hyperpigmented spots"},
                  {"medicine_name":"Mineral Sunscreen SPF 50+ PA++++","dosage_form":"Gel","strength":"SPF 50+","frequency":"Every 3 hours","timing":"Morning & Daytime","duration":"Ongoing","quantity":"1 Tube","instructions":"Apply 20 mins before sun exposure"}
                ]'::JSONB
            ),
            (
                v_clinic.id,
                'Atopic Dermatitis / Eczema',
                'Dermatology',
                'Atopic Eczema (Subacute Stage)',
                'Pruritic dry scaling patches over flexural creases with nocturnal itch.',
                'Xerosis, lichenification, and excoriations on antecubital and popliteal fossae.',
                'Apply ceramide barrier cream within 3 minutes of bathing. Use lukewarm water.',
                'Serum IgE if refractory.',
                'en', 'A4', 10,
                '[
                  {"medicine_name":"Mometasone Furoate 0.1% Cream","dosage_form":"Cream","strength":"0.1%","frequency":"Once Daily (Morning)","timing":"Morning","duration":"7 Days","quantity":"1 Tube","instructions":"Apply thinly on inflamed areas only"},
                  {"medicine_name":"Levocetirizine 5mg Tablets","dosage_form":"Tablet","strength":"5mg","frequency":"Once Daily (Bedtime)","timing":"Bedtime","duration":"10 Days","quantity":"10 Tabs","instructions":"Take at bedtime for pruritus"}
                ]'::JSONB
            ),
            (
                v_clinic.id,
                'Alopecia (Hair Loss)',
                'Trichology',
                'Androgenetic Alopecia',
                'Progressive diffuse hair thinning over crown and frontoparietal area.',
                'Increased miniaturization on trichoscopy. Scalp clean without erythema.',
                'Gentle sulfate-free shampoo twice weekly. Massage minoxidil onto dry scalp.',
                'CBC, Serum Ferritin, Vitamin D (25-OH), Vitamin B12, TSH.',
                'en', 'A4', 30,
                '[
                  {"medicine_name":"Minoxidil 5% Topical Solution","dosage_form":"Solution","strength":"1 ml","frequency":"Twice Daily","timing":"Morning & Night","duration":"60 Days","quantity":"1 Bottle","instructions":"Apply 1ml to dry scalp gently"},
                  {"medicine_name":"Biotin + Amino Acids Hair Supplement","dosage_form":"Tablet","strength":"1 Tab","frequency":"Once Daily","timing":"After meals","duration":"30 Days","quantity":"30 Tabs","instructions":"Take after breakfast"}
                ]'::JSONB
            ),
            (
                v_clinic.id,
                'Tinea / Fungal Infection',
                'Dermatology',
                'Tinea Corporis & Cruris',
                'Centrifugally expanding annular erythematous plaques with central clearing.',
                'Annular erythematous scaly plaques with active vesicular border.',
                'Keep skin folds dry. Wear loose cotton clothing. Wash clothes in warm water.',
                'KOH Mount if atypical presentation.',
                'en', 'A4', 14,
                '[
                  {"medicine_name":"Luliconazole 1% Cream","dosage_form":"Cream","strength":"1%","frequency":"Once Daily","timing":"Night","duration":"21 Days","quantity":"1 Tube","instructions":"Apply 2 cm beyond active margin"},
                  {"medicine_name":"Itraconazole 100mg Capsules","dosage_form":"Capsule","strength":"100mg","frequency":"Twice Daily","timing":"After meals","duration":"14 Days","quantity":"28 Caps","instructions":"Take immediately after heavy meals"}
                ]'::JSONB
            );
        END IF;

        IF NOT EXISTS (SELECT 1 FROM public.lab_tests WHERE clinic_id = v_clinic.id AND is_deleted = false) THEN
            INSERT INTO public.lab_tests (
                clinic_id, code, name, category, sample_type, turnaround_hours, price, parameters, preparation_instructions
            ) VALUES
            (
                v_clinic.id, 'LAB-CBC', 'Complete Blood Count (CBC)', 'Hematology', 'EDTA Blood', 6, 350,
                '[{"name":"Hemoglobin","unit":"g/dL","reference_range":"12.0 - 16.5","min_value":12.0,"max_value":16.5},{"name":"Total WBC Count","unit":"cells/mcL","reference_range":"4000 - 11000","min_value":4000,"max_value":11000},{"name":"Platelet Count","unit":"lakhs/mcL","reference_range":"1.5 - 4.5","min_value":1.5,"max_value":4.5}]'::JSONB,
                'No fasting required.'
            ),
            (
                v_clinic.id, 'LAB-FERR', 'Serum Ferritin (Hair Loss Panel)', 'Biochemistry', 'Serum', 24, 650,
                '[{"name":"Serum Ferritin","unit":"ng/mL","reference_range":"30 - 300","min_value":30,"max_value":300}]'::JSONB,
                'Morning sample preferred.'
            ),
            (
                v_clinic.id, 'LAB-VITD', 'Vitamin D Total (25-Hydroxy)', 'Biochemistry', 'Serum', 24, 1100,
                '[{"name":"25-OH Vitamin D","unit":"ng/mL","reference_range":"30 - 100","min_value":30,"max_value":100}]'::JSONB,
                'No special preparation.'
            ),
            (
                v_clinic.id, 'LAB-B12', 'Vitamin B12 Level', 'Biochemistry', 'Serum', 24, 800,
                '[{"name":"Vitamin B12","unit":"pg/mL","reference_range":"200 - 900","min_value":200,"max_value":900}]'::JSONB,
                'Overnight fasting preferred.'
            ),
            (
                v_clinic.id, 'LAB-TFT', 'Thyroid Profile (T3, T4, TSH)', 'Endocrinology', 'Serum', 24, 600,
                '[{"name":"TSH","unit":"uIU/mL","reference_range":"0.4 - 4.5","min_value":0.4,"max_value":4.5},{"name":"Free T4","unit":"ng/dL","reference_range":"0.8 - 1.8","min_value":0.8,"max_value":1.8},{"name":"Total T3","unit":"ng/dL","reference_range":"80 - 200","min_value":80,"max_value":200}]'::JSONB,
                'Morning sample before thyroid medication if applicable.'
            ),
            (
                v_clinic.id, 'LAB-LFT', 'Liver Function & Lipid Screen (Retinoid Baseline)', 'Biochemistry', 'Serum', 12, 750,
                '[{"name":"SGOT (AST)","unit":"U/L","reference_range":"10 - 40","min_value":10,"max_value":40},{"name":"SGPT (ALT)","unit":"U/L","reference_range":"10 - 45","min_value":10,"max_value":45},{"name":"Triglycerides","unit":"mg/dL","reference_range":"< 150","min_value":0,"max_value":150}]'::JSONB,
                '10-12 hours fasting required.'
            ),
            (
                v_clinic.id, 'LAB-HBA1C', 'HbA1c (Glycated Hemoglobin)', 'Biochemistry', 'EDTA Blood', 12, 550,
                '[{"name":"HbA1c","unit":"%","reference_range":"4.0 - 5.6","min_value":4.0,"max_value":5.6}]'::JSONB,
                'No fasting required.'
            ),
            (
                v_clinic.id, 'LAB-KOH', 'KOH Mount / Skin Fungal Scraping', 'Microbiology', 'Skin Scraping / Nail', 4, 300,
                '[{"name":"Hyphae / Spores","unit":"Microscopy","reference_range":"Negative / Absent","min_value":null,"max_value":null}]'::JSONB,
                'Avoid applying topical antifungal cream for 48h prior.'
            );
        END IF;
    END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 8. Atomic RPCs for Phase 2 Features
-- ----------------------------------------------------------------------------

-- 8A. Upsert Patient Medical History (Reception + Doctor)
CREATE OR REPLACE FUNCTION public.upsert_patient_medical_history_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_patient_id UUID := (p_payload->>'patient_id')::UUID;
    v_existing_id UUID;
    v_row RECORD;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['patients:write', 'emr:write']) THEN
        RAISE EXCEPTION 'Unauthorized to update medical history' USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.patients WHERE id = v_patient_id AND clinic_id = v_clinic_id AND is_deleted = false) THEN
        RAISE EXCEPTION 'Patient not found' USING ERRCODE = 'P0002';
    END IF;

    SELECT id INTO v_existing_id
    FROM public.patient_medical_histories
    WHERE clinic_id = v_clinic_id AND patient_id = v_patient_id AND is_deleted = false
    LIMIT 1;

    IF v_existing_id IS NULL THEN
        INSERT INTO public.patient_medical_histories (
            clinic_id, patient_id, fitzpatrick_type, skin_type,
            chief_complaint, complaint_duration, affected_body_areas, symptoms,
            hair_complaint, nail_complaint, past_dermatology_treatments,
            current_medications, known_allergies, personal_family_history,
            known_triggers, previous_diseases, medical_conditions,
            surgical_history, blood_pressure, diabetes_status,
            pregnancy_lactation_status, smoking_alcohol_history, updated_by
        )
        VALUES (
            v_clinic_id, v_patient_id,
            COALESCE(NULLIF(p_payload->>'fitzpatrick_type', ''), 'Type III'),
            COALESCE(NULLIF(p_payload->>'skin_type', ''), 'Combination'),
            NULLIF(p_payload->>'chief_complaint', ''),
            NULLIF(p_payload->>'complaint_duration', ''),
            COALESCE(p_payload->'affected_body_areas', '[]'::JSONB)::JSON,
            COALESCE(p_payload->'symptoms', '[]'::JSONB)::JSON,
            NULLIF(p_payload->>'hair_complaint', ''),
            NULLIF(p_payload->>'nail_complaint', ''),
            NULLIF(p_payload->>'past_dermatology_treatments', ''),
            NULLIF(p_payload->>'current_medications', ''),
            NULLIF(p_payload->>'known_allergies', ''),
            NULLIF(p_payload->>'personal_family_history', ''),
            NULLIF(p_payload->>'known_triggers', ''),
            NULLIF(p_payload->>'previous_diseases', ''),
            COALESCE(p_payload->'medical_conditions', '[]'::JSONB),
            NULLIF(p_payload->>'surgical_history', ''),
            NULLIF(p_payload->>'blood_pressure', ''),
            NULLIF(p_payload->>'diabetes_status', ''),
            NULLIF(p_payload->>'pregnancy_lactation_status', ''),
            NULLIF(p_payload->>'smoking_alcohol_history', ''),
            v_user_id
        )
        RETURNING * INTO v_row;
    ELSE
        UPDATE public.patient_medical_histories
        SET fitzpatrick_type = COALESCE(NULLIF(p_payload->>'fitzpatrick_type', ''), fitzpatrick_type),
            skin_type = COALESCE(NULLIF(p_payload->>'skin_type', ''), skin_type),
            chief_complaint = COALESCE(NULLIF(p_payload->>'chief_complaint', ''), chief_complaint),
            complaint_duration = COALESCE(NULLIF(p_payload->>'complaint_duration', ''), complaint_duration),
            past_dermatology_treatments = COALESCE(NULLIF(p_payload->>'past_dermatology_treatments', ''), past_dermatology_treatments),
            current_medications = COALESCE(p_payload->>'current_medications', current_medications),
            known_allergies = COALESCE(p_payload->>'known_allergies', known_allergies),
            personal_family_history = COALESCE(p_payload->>'personal_family_history', personal_family_history),
            known_triggers = COALESCE(p_payload->>'known_triggers', known_triggers),
            previous_diseases = COALESCE(p_payload->>'previous_diseases', previous_diseases),
            medical_conditions = COALESCE(p_payload->'medical_conditions', medical_conditions),
            surgical_history = COALESCE(p_payload->>'surgical_history', surgical_history),
            blood_pressure = COALESCE(p_payload->>'blood_pressure', blood_pressure),
            diabetes_status = COALESCE(p_payload->>'diabetes_status', diabetes_status),
            pregnancy_lactation_status = COALESCE(p_payload->>'pregnancy_lactation_status', pregnancy_lactation_status),
            smoking_alcohol_history = COALESCE(p_payload->>'smoking_alcohol_history', smoking_alcohol_history),
            updated_by = v_user_id,
            updated_at = now()
        WHERE id = v_existing_id
        RETURNING * INTO v_row;
    END IF;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        v_clinic_id, v_user_id, 'UPDATE_MEDICAL_HISTORY', 'PatientMedicalHistory', v_row.id::TEXT,
        format('Updated medical history & allergies for patient %s', v_patient_id)
    );

    RETURN to_jsonb(v_row);
END;
$$;

-- 8B. Manage Patient Allergies & Auto-Sync Known Allergies Summary
CREATE OR REPLACE FUNCTION public.manage_patient_allergy_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_action TEXT := UPPER(COALESCE(NULLIF(p_payload->>'action', ''), 'ADD'));
    v_patient_id UUID := NULLIF(p_payload->>'patient_id', '')::UUID;
    v_allergy_id UUID := NULLIF(p_payload->>'allergy_id', '')::UUID;
    v_row RECORD;
    v_summary TEXT;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['patients:write', 'emr:write']) THEN
        RAISE EXCEPTION 'Unauthorized to manage allergies' USING ERRCODE = '42501';
    END IF;

    IF v_action = 'DELETE' THEN
        UPDATE public.patient_allergies
        SET is_deleted = true, updated_at = now()
        WHERE id = v_allergy_id AND clinic_id = v_clinic_id AND is_deleted = false
        RETURNING * INTO v_row;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Allergy record not found' USING ERRCODE = 'P0002';
        END IF;
        v_patient_id := v_row.patient_id;
    ELSIF v_action = 'UPDATE' THEN
        UPDATE public.patient_allergies
        SET allergen = COALESCE(NULLIF(trim(p_payload->>'allergen'), ''), allergen),
            allergy_type = COALESCE(NULLIF(p_payload->>'allergy_type', ''), allergy_type),
            severity = COALESCE(NULLIF(p_payload->>'severity', ''), severity),
            reaction = COALESCE(p_payload->>'reaction', reaction),
            status = COALESCE(NULLIF(p_payload->>'status', ''), status),
            notes = COALESCE(p_payload->>'notes', notes),
            updated_at = now()
        WHERE id = v_allergy_id AND clinic_id = v_clinic_id AND is_deleted = false
        RETURNING * INTO v_row;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Allergy record not found' USING ERRCODE = 'P0002';
        END IF;
        v_patient_id := v_row.patient_id;
    ELSE
        IF v_patient_id IS NULL OR NULLIF(trim(p_payload->>'allergen'), '') IS NULL THEN
            RAISE EXCEPTION 'Patient and allergen are required' USING ERRCODE = '22023';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM public.patients WHERE id = v_patient_id AND clinic_id = v_clinic_id AND is_deleted = false) THEN
            RAISE EXCEPTION 'Patient not found' USING ERRCODE = 'P0002';
        END IF;
        INSERT INTO public.patient_allergies (
            clinic_id, patient_id, allergen, allergy_type, severity, reaction, status, notes, recorded_by
        )
        VALUES (
            v_clinic_id, v_patient_id,
            trim(p_payload->>'allergen'),
            UPPER(COALESCE(NULLIF(p_payload->>'allergy_type', ''), 'DRUG')),
            UPPER(COALESCE(NULLIF(p_payload->>'severity', ''), 'MODERATE')),
            NULLIF(p_payload->>'reaction', ''),
            UPPER(COALESCE(NULLIF(p_payload->>'status', ''), 'ACTIVE')),
            NULLIF(p_payload->>'notes', ''),
            v_user_id
        )
        RETURNING * INTO v_row;
    END IF;

    -- Keep patient_medical_histories.known_allergies synchronized cleanly
    SELECT string_agg(
        format('%s (%s)', a.allergen, a.severity),
        ', ' ORDER BY a.created_at ASC
    )
    INTO v_summary
    FROM public.patient_allergies a
    WHERE a.clinic_id = v_clinic_id
      AND a.patient_id = v_patient_id
      AND a.status = 'ACTIVE'
      AND a.is_deleted = false;

    UPDATE public.patient_medical_histories
    SET known_allergies = COALESCE(v_summary, 'None known (NKDA)'),
        updated_at = now()
    WHERE clinic_id = v_clinic_id
      AND patient_id = v_patient_id
      AND is_deleted = false;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        v_clinic_id, v_user_id, 'ALLERGY_' || v_action, 'PatientAllergy', v_row.id::TEXT,
        format('%s allergy %s for patient %s', v_action, v_row.allergen, v_patient_id)
    );

    RETURN to_jsonb(v_row);
END;
$$;

-- 8C. Save / Update SOAP Note Atomically
CREATE OR REPLACE FUNCTION public.save_soap_note_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_soap_id UUID := NULLIF(p_payload->>'id', '')::UUID;
    v_patient_id UUID := (p_payload->>'patient_id')::UUID;
    v_doctor_id UUID := NULLIF(p_payload->>'doctor_id', '')::UUID;
    v_row RECORD;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_permission('emr:write') THEN
        RAISE EXCEPTION 'Unauthorized: only doctors/admins can save SOAP notes' USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.patients WHERE id = v_patient_id AND clinic_id = v_clinic_id AND is_deleted = false) THEN
        RAISE EXCEPTION 'Patient not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_doctor_id IS NULL THEN
        SELECT id INTO v_doctor_id
        FROM public.doctors
        WHERE clinic_id = v_clinic_id AND (user_id = v_user_id OR is_active = true) AND is_deleted = false
        ORDER BY (user_id = v_user_id) DESC
        LIMIT 1;
    END IF;

    IF v_soap_id IS NOT NULL THEN
        UPDATE public.soap_notes
        SET subjective = COALESCE(p_payload->>'subjective', subjective),
            objective = COALESCE(p_payload->>'objective', objective),
            assessment = COALESCE(p_payload->>'assessment', assessment),
            plan = COALESCE(p_payload->>'plan', plan),
            vitals_json = COALESCE(p_payload->'vitals_json', vitals_json),
            structured_data = COALESCE(p_payload->'structured_data', structured_data),
            is_signed = COALESCE((p_payload->>'is_signed')::BOOLEAN, is_signed),
            signed_at = CASE WHEN COALESCE((p_payload->>'is_signed')::BOOLEAN, is_signed) THEN COALESCE(signed_at, now()) ELSE NULL END,
            updated_at = now()
        WHERE id = v_soap_id AND clinic_id = v_clinic_id AND is_deleted = false
        RETURNING * INTO v_row;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'SOAP note not found' USING ERRCODE = 'P0002';
        END IF;
    ELSE
        INSERT INTO public.soap_notes (
            clinic_id, patient_id, doctor_id, encounter_id, appointment_id, note_date,
            subjective, objective, assessment, plan, vitals_json, structured_data,
            is_signed, signed_at, created_by
        )
        VALUES (
            v_clinic_id, v_patient_id, v_doctor_id,
            NULLIF(p_payload->>'encounter_id', '')::UUID,
            NULLIF(p_payload->>'appointment_id', '')::UUID,
            COALESCE(NULLIF(p_payload->>'note_date', '')::DATE, CURRENT_DATE),
            COALESCE(p_payload->>'subjective', ''),
            COALESCE(p_payload->>'objective', ''),
            COALESCE(p_payload->>'assessment', ''),
            COALESCE(p_payload->>'plan', ''),
            COALESCE(p_payload->'vitals_json', '{}'::JSONB),
            COALESCE(p_payload->'structured_data', '{}'::JSONB),
            COALESCE((p_payload->>'is_signed')::BOOLEAN, true),
            CASE WHEN COALESCE((p_payload->>'is_signed')::BOOLEAN, true) THEN now() ELSE NULL END,
            v_user_id
        )
        RETURNING * INTO v_row;
    END IF;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        v_clinic_id, v_user_id, 'SAVE_SOAP_NOTE', 'SoapNote', v_row.id::TEXT,
        format('Saved structured SOAP note for patient %s', v_patient_id)
    );

    RETURN to_jsonb(v_row);
END;
$$;

-- 8D. Update create_prescription_atomic with language & paper format & template tracking
CREATE OR REPLACE FUNCTION public.create_prescription_atomic(p_payload JSONB)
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
    v_rx_prefix TEXT;
    v_default_lang TEXT;
    v_default_fmt TEXT;
    v_year TEXT := to_char(CURRENT_DATE, 'YYYY');
    v_rx_no TEXT;
    v_rx RECORD;
    v_item JSONB;
    v_follow_days INT := GREATEST(COALESCE(NULLIF(p_payload->>'follow_up_days', '')::INT, 14), 0);
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_permission('prescriptions:write') THEN
        RAISE EXCEPTION 'Unauthorized: only doctors may create prescriptions' USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.patients WHERE id = v_patient_id AND clinic_id = v_clinic_id AND is_deleted = false) THEN
        RAISE EXCEPTION 'Patient not found' USING ERRCODE = 'P0002';
    END IF;

    IF v_doctor_id IS NULL THEN
        SELECT id INTO v_doctor_id FROM public.doctors WHERE clinic_id = v_clinic_id AND is_active = true AND is_deleted = false LIMIT 1;
    END IF;

    SELECT
        COALESCE(prescription_prefix, 'RX-'),
        COALESCE(default_prescription_language, 'en'),
        COALESCE(print_format, 'A4')
    INTO v_rx_prefix, v_default_lang, v_default_fmt
    FROM public.clinic_settings
    WHERE clinic_id = v_clinic_id AND is_deleted = false
    LIMIT 1;

    v_rx_no := public.next_clinic_code(v_clinic_id, 'RX_' || v_year, COALESCE(v_rx_prefix, 'RX-') || v_year || '-', 4);

    INSERT INTO public.prescriptions (
        clinic_id, patient_id, doctor_id, encounter_id, prescription_number,
        prescription_date, diagnosis_summary, general_advice, investigations_advised,
        follow_up_days, language, paper_format, template_id, custom_header, custom_footer,
        storage_bucket, storage_path
    )
    VALUES (
        v_clinic_id, v_patient_id, v_doctor_id,
        NULLIF(p_payload->>'encounter_id', '')::UUID,
        v_rx_no,
        COALESCE(NULLIF(p_payload->>'prescription_date', '')::DATE, CURRENT_DATE),
        NULLIF(p_payload->>'diagnosis_summary', ''),
        NULLIF(p_payload->>'general_advice', ''),
        NULLIF(p_payload->>'investigations_advised', ''),
        v_follow_days,
        COALESCE(NULLIF(p_payload->>'language', ''), v_default_lang, 'en'),
        UPPER(COALESCE(NULLIF(p_payload->>'paper_format', ''), v_default_fmt, 'A4')),
        NULLIF(p_payload->>'template_id', '')::UUID,
        NULLIF(p_payload->>'custom_header', ''),
        NULLIF(p_payload->>'custom_footer', ''),
        'cliniq-documents',
        format('clinic/patients/%s/prescriptions/%s.pdf', v_patient_id, v_rx_no)
    )
    RETURNING * INTO v_rx;

    FOR v_item IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'items', '[]'::JSONB)) LOOP
        INSERT INTO public.prescription_items (
            clinic_id, prescription_id, medicine_name, brand_name, dosage_form,
            strength, frequency, timing, duration, quantity, instructions
        )
        VALUES (
            v_clinic_id, v_rx.id,
            COALESCE(v_item->>'medicine_name', v_item->>'name', 'Medicine'),
            v_item->>'brand_name',
            COALESCE(v_item->>'dosage_form', v_item->>'form', 'Topical'),
            NULLIF(v_item->>'strength', ''),
            COALESCE(v_item->>'frequency', 'Once daily'),
            NULLIF(v_item->>'timing', ''),
            COALESCE(v_item->>'duration', '14 days'),
            NULLIF(v_item->>'quantity', ''),
            NULLIF(v_item->>'instructions', '')
        );
    END LOOP;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (v_clinic_id, v_user_id, 'CREATE_PRESCRIPTION', 'Prescription', v_rx.id::TEXT,
            format('Issued prescription %s (%s/%s) for patient %s', v_rx_no, v_rx.language, v_rx.paper_format, v_patient_id));

    RETURN to_jsonb(v_rx);
END;
$$;

-- 8E. Create Lab Order Atomically
CREATE OR REPLACE FUNCTION public.create_lab_order_atomic(p_payload JSONB)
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
    v_year TEXT := to_char(CURRENT_DATE, 'YYYY');
    v_order_no TEXT;
    v_order RECORD;
    v_test_ids JSONB := COALESCE(p_payload->'test_ids', '[]'::JSONB);
    v_tid UUID;
    v_test RECORD;
    v_count INT := 0;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['emr:write', 'patients:write']) THEN
        RAISE EXCEPTION 'Unauthorized to create lab orders' USING ERRCODE = '42501';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.patients WHERE id = v_patient_id AND clinic_id = v_clinic_id AND is_deleted = false) THEN
        RAISE EXCEPTION 'Patient not found' USING ERRCODE = 'P0002';
    END IF;

    IF jsonb_array_length(v_test_ids) = 0 THEN
        RAISE EXCEPTION 'Select at least one lab test' USING ERRCODE = '22023';
    END IF;

    IF v_doctor_id IS NULL THEN
        SELECT id INTO v_doctor_id FROM public.doctors WHERE clinic_id = v_clinic_id AND is_active = true AND is_deleted = false LIMIT 1;
    END IF;

    v_order_no := public.next_clinic_code(v_clinic_id, 'LAB_' || v_year, 'LAB-' || v_year || '-', 4);

    INSERT INTO public.lab_orders (
        clinic_id, order_number, patient_id, doctor_id, encounter_id, order_date,
        priority, status, clinical_notes, requisition_notes, ordered_by
    )
    VALUES (
        v_clinic_id, v_order_no, v_patient_id, v_doctor_id,
        NULLIF(p_payload->>'encounter_id', '')::UUID,
        COALESCE(NULLIF(p_payload->>'order_date', '')::DATE, CURRENT_DATE),
        UPPER(COALESCE(NULLIF(p_payload->>'priority', ''), 'ROUTINE')),
        'ORDERED',
        NULLIF(p_payload->>'clinical_notes', ''),
        NULLIF(p_payload->>'requisition_notes', ''),
        v_user_id
    )
    RETURNING * INTO v_order;

    FOR v_tid IN SELECT (value #>> '{}')::UUID FROM jsonb_array_elements(v_test_ids) LOOP
        SELECT * INTO v_test
        FROM public.lab_tests
        WHERE id = v_tid AND clinic_id = v_clinic_id AND is_deleted = false;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Invalid lab test % in order', v_tid USING ERRCODE = 'P0002';
        END IF;

        INSERT INTO public.lab_results (
            clinic_id, lab_order_id, lab_test_id, patient_id, test_name, status, result_values
        )
        VALUES (
            v_clinic_id, v_order.id, v_test.id, v_patient_id, v_test.name, 'PENDING',
            COALESCE(
                (
                    SELECT jsonb_agg(jsonb_build_object(
                        'parameter', elem->>'name',
                        'value', '',
                        'unit', COALESCE(elem->>'unit', ''),
                        'reference_range', COALESCE(elem->>'reference_range', ''),
                        'min_value', elem->'min_value',
                        'max_value', elem->'max_value',
                        'flag', 'NORMAL'
                    ))
                    FROM jsonb_array_elements(COALESCE(v_test.parameters, '[]'::JSONB)) elem
                ),
                '[]'::JSONB
            )
        );
        v_count := v_count + 1;
    END LOOP;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        v_clinic_id, v_user_id, 'CREATE_LAB_ORDER', 'LabOrder', v_order.id::TEXT,
        format('Created lab order %s (%s test(s)) for patient %s', v_order_no, v_count, v_patient_id)
    );

    RETURN to_jsonb(v_order);
END;
$$;

-- 8F. Save Structured Lab Result / Report Upload Atomically
CREATE OR REPLACE FUNCTION public.save_lab_result_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_result_id UUID := (p_payload->>'result_id')::UUID;
    v_row RECORD;
    v_pending_count INT;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['emr:write', 'patients:write']) THEN
        RAISE EXCEPTION 'Unauthorized to enter lab results' USING ERRCODE = '42501';
    END IF;

    UPDATE public.lab_results
    SET result_values = COALESCE(p_payload->'result_values', result_values),
        summary_interpretation = COALESCE(p_payload->>'summary_interpretation', summary_interpretation),
        abnormal_flag = UPPER(COALESCE(NULLIF(p_payload->>'abnormal_flag', ''), abnormal_flag)),
        attachment_path = COALESCE(NULLIF(p_payload->>'attachment_path', ''), attachment_path),
        status = COALESCE(NULLIF(UPPER(p_payload->>'status'), ''), 'ENTERED'),
        entered_by = v_user_id,
        entered_at = now(),
        updated_at = now()
    WHERE id = v_result_id
      AND clinic_id = v_clinic_id
      AND is_deleted = false
    RETURNING * INTO v_row;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Lab result record not found' USING ERRCODE = 'P0002';
    END IF;

    SELECT COUNT(*) INTO v_pending_count
    FROM public.lab_results
    WHERE clinic_id = v_clinic_id
      AND lab_order_id = v_row.lab_order_id
      AND is_deleted = false
      AND status = 'PENDING';

    UPDATE public.lab_orders
    SET status = CASE
            WHEN v_pending_count = 0 AND status NOT IN ('REVIEWED', 'CANCELLED') THEN 'COMPLETED'
            WHEN v_pending_count > 0 AND status IN ('ORDERED', 'SAMPLE_COLLECTED') THEN 'IN_PROGRESS'
            ELSE status
        END,
        updated_at = now()
    WHERE id = v_row.lab_order_id AND clinic_id = v_clinic_id;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        v_clinic_id, v_user_id, 'SAVE_LAB_RESULT', 'LabResult', v_row.id::TEXT,
        format('Updated lab result for %s (flag=%s)', v_row.test_name, v_row.abnormal_flag)
    );

    RETURN to_jsonb(v_row);
END;
$$;

-- 8G. Doctor Review & Sign-off Approval on Lab Order
CREATE OR REPLACE FUNCTION public.review_lab_order_atomic(p_payload JSONB)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_clinic_id UUID := public.get_my_clinic_id();
    v_user_id UUID := public.get_my_user_id();
    v_order_id UUID := (p_payload->>'lab_order_id')::UUID;
    v_doctor_id UUID := NULLIF(p_payload->>'doctor_id', '')::UUID;
    v_order RECORD;
BEGIN
    IF v_clinic_id IS NULL OR NOT public.has_any_permission(ARRAY['emr:write', 'prescriptions:write']) THEN
        RAISE EXCEPTION 'Unauthorized: only doctors can review and approve lab reports' USING ERRCODE = '42501';
    END IF;

    IF v_doctor_id IS NULL THEN
        SELECT id INTO v_doctor_id
        FROM public.doctors
        WHERE clinic_id = v_clinic_id AND (user_id = v_user_id OR is_active = true) AND is_deleted = false
        ORDER BY (user_id = v_user_id) DESC
        LIMIT 1;
    END IF;

    UPDATE public.lab_orders
    SET status = 'REVIEWED',
        reviewed_by_doctor_id = v_doctor_id,
        reviewed_at = now(),
        review_notes = NULLIF(p_payload->>'review_notes', ''),
        updated_at = now()
    WHERE id = v_order_id
      AND clinic_id = v_clinic_id
      AND is_deleted = false
    RETURNING * INTO v_order;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Lab order not found' USING ERRCODE = 'P0002';
    END IF;

    UPDATE public.lab_results
    SET status = CASE WHEN status = 'ENTERED' THEN 'VERIFIED' ELSE status END,
        verified_by_doctor_id = v_doctor_id,
        verified_at = now(),
        updated_at = now()
    WHERE lab_order_id = v_order_id
      AND clinic_id = v_clinic_id
      AND is_deleted = false;

    INSERT INTO public.audit_logs (clinic_id, user_id, action, entity_type, entity_id, details)
    VALUES (
        v_clinic_id, v_user_id, 'REVIEW_LAB_ORDER', 'LabOrder', v_order.id::TEXT,
        format('Doctor approved & signed off lab order %s', v_order.order_number)
    );

    RETURN to_jsonb(v_order);
END;
$$;

-- ----------------------------------------------------------------------------
-- 9. Strict Least-Privilege RPC Grants & Realtime Publication
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.upsert_patient_medical_history_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_patient_medical_history_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.manage_patient_allergy_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.manage_patient_allergy_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.save_soap_note_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_soap_note_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.create_prescription_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_prescription_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.create_lab_order_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_lab_order_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.save_lab_result_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_lab_result_atomic(JSONB) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.review_lab_order_atomic(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_lab_order_atomic(JSONB) TO authenticated, service_role;

DO $$
DECLARE
    v_tbl TEXT;
BEGIN
    FOREACH v_tbl IN ARRAY ARRAY['lab_orders', 'lab_results', 'patient_allergies'] LOOP
        EXECUTE format('ALTER TABLE public.%I REPLICA IDENTITY FULL', v_tbl);
        IF NOT EXISTS (
            SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = v_tbl
        ) THEN
            EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
        END IF;
    END LOOP;
END $$;

UPDATE public.saas_clinic_registry
SET database_schema_version = '0023'
WHERE clinic_slug = 'cliniq-pilot';
