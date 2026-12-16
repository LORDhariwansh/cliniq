-- ============================================================================
-- CLINIQ Migration 0009: Central Multi-Clinic SaaS Registry & Readiness Checks
-- Operational metadata ONLY (zero patient PHI and zero confidential secrets).
-- Also provides clinic-level live readiness inspection RPC & portable cron URL.
-- ============================================================================

-- 1. Central SaaS Clinic Registry (operational metadata only, zero PHI)
CREATE TABLE IF NOT EXISTS public.saas_clinic_registry (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    clinic_code VARCHAR(50) NOT NULL UNIQUE,
    clinic_name VARCHAR(255) NOT NULL,
    clinic_slug VARCHAR(100) NOT NULL UNIQUE,
    clinic_status VARCHAR(30) NOT NULL DEFAULT 'ONBOARDING',
    supabase_project_ref VARCHAR(64) NOT NULL,
    supabase_project_url VARCHAR(500) NOT NULL,
    supabase_publishable_key VARCHAR(500) NOT NULL,
    supabase_connection_status VARCHAR(30) NOT NULL DEFAULT 'NOT_CONFIGURED',
    database_schema_version VARCHAR(30) NOT NULL DEFAULT '0009',
    meta_business_id VARCHAR(100),
    whatsapp_business_account_id VARCHAR(100),
    whatsapp_phone_number_id VARCHAR(100),
    whatsapp_connection_status VARCHAR(30) NOT NULL DEFAULT 'NOT_CONFIGURED',
    ai_connection_status VARCHAR(30) NOT NULL DEFAULT 'NOT_CONFIGURED',
    onboarding_status VARCHAR(30) NOT NULL DEFAULT 'IN_PROGRESS',
    last_health_check_at TIMESTAMPTZ,
    health_summary JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

-- 2. Central Meta Webhook Routing Map (routes WABA / Phone Number ID -> clinic webhook URL; no secrets)
CREATE TABLE IF NOT EXISTS public.saas_webhook_routing (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    registry_id UUID NOT NULL REFERENCES public.saas_clinic_registry(id) ON DELETE CASCADE,
    whatsapp_business_account_id VARCHAR(100),
    whatsapp_phone_number_id VARCHAR(100) NOT NULL UNIQUE,
    target_webhook_url VARCHAR(500) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT true,
    last_routed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS idx_saas_webhook_waba
    ON public.saas_webhook_routing (whatsapp_business_account_id)
    WHERE is_deleted = false AND is_active = true;

-- 3. Onboarding & Provisioning Operational Events (zero PHI)
CREATE TABLE IF NOT EXISTS public.saas_onboarding_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    registry_id UUID NOT NULL REFERENCES public.saas_clinic_registry(id) ON DELETE CASCADE,
    step_key VARCHAR(64) NOT NULL,
    status VARCHAR(30) NOT NULL,
    summary TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_deleted BOOLEAN NOT NULL DEFAULT false
);

-- Updated-at triggers (idempotent without DROP statements)
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_saas_clinic_registry_updated_at') THEN
        CREATE TRIGGER trg_saas_clinic_registry_updated_at
            BEFORE UPDATE ON public.saas_clinic_registry
            FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_saas_webhook_routing_updated_at') THEN
        CREATE TRIGGER trg_saas_webhook_routing_updated_at
            BEFORE UPDATE ON public.saas_webhook_routing
            FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_saas_onboarding_events_updated_at') THEN
        CREATE TRIGGER trg_saas_onboarding_events_updated_at
            BEFORE UPDATE ON public.saas_onboarding_events
            FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();
    END IF;
END $$;

-- Strict RLS: Vendor Team ONLY (never exposed directly to clinic staff or anon)
ALTER TABLE public.saas_clinic_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saas_webhook_routing ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saas_onboarding_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.saas_clinic_registry FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.saas_webhook_routing FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.saas_onboarding_events FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE ON public.saas_clinic_registry TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.saas_webhook_routing TO authenticated;
GRANT SELECT, INSERT ON public.saas_onboarding_events TO authenticated;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'saas_clinic_registry' AND policyname = 'saas_registry_vendor_only') THEN
        CREATE POLICY saas_registry_vendor_only ON public.saas_clinic_registry
            FOR ALL TO authenticated
            USING (public.is_vendor_user())
            WITH CHECK (public.is_vendor_user());
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'saas_webhook_routing' AND policyname = 'saas_webhook_vendor_only') THEN
        CREATE POLICY saas_webhook_vendor_only ON public.saas_webhook_routing
            FOR ALL TO authenticated
            USING (public.is_vendor_user())
            WITH CHECK (public.is_vendor_user());
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'saas_onboarding_events' AND policyname = 'saas_onboarding_events_vendor_only') THEN
        CREATE POLICY saas_onboarding_events_vendor_only ON public.saas_onboarding_events
            FOR ALL TO authenticated
            USING (public.is_vendor_user())
            WITH CHECK (public.is_vendor_user());
    END IF;
END $$;

-- Safe public workspace lookup RPC (returns ONLY non-secret public URL + publishable key for non-suspended clinic slug)
CREATE OR REPLACE FUNCTION public.resolve_clinic_workspace(p_slug TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_row RECORD;
BEGIN
    IF p_slug IS NULL OR length(trim(p_slug)) < 2 THEN
        RETURN NULL;
    END IF;

    SELECT
        clinic_code,
        clinic_name,
        clinic_slug,
        clinic_status,
        onboarding_status,
        supabase_project_ref,
        supabase_project_url,
        supabase_publishable_key
    INTO v_row
    FROM public.saas_clinic_registry
    WHERE (lower(clinic_slug) = lower(trim(p_slug)) OR lower(clinic_code) = lower(trim(p_slug)))
      AND is_deleted = false
      AND clinic_status <> 'SUSPENDED'
    LIMIT 1;

    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_clinic_workspace(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_clinic_workspace(TEXT) TO anon, authenticated;

-- Live Clinic Infrastructure Readiness Check RPC (runs inside each clinic's own Supabase project)
CREATE OR REPLACE FUNCTION public.get_clinic_readiness()
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, storage, cron
AS $$
DECLARE
    v_total_tables INT := 0;
    v_rls_tables INT := 0;
    v_bucket_ok BOOLEAN := false;
    v_storage_policies INT := 0;
    v_realtime_tables INT := 0;
    v_cron_ok BOOLEAN := false;
    v_doctors_count INT := 0;
    v_staff_count INT := 0;
    v_wa_cfg RECORD;
    v_clinic RECORD;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
    END IF;

    SELECT count(*), count(*) FILTER (WHERE c.relrowsecurity)
    INTO v_total_tables, v_rls_tables
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r';

    SELECT EXISTS (
        SELECT 1 FROM storage.buckets WHERE id = 'cliniq-documents' AND public = false
    ) INTO v_bucket_ok;

    SELECT count(*)
    INTO v_storage_policies
    FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname LIKE 'cliniq_%';

    SELECT count(*)
    INTO v_realtime_tables
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public';

    SELECT EXISTS (
        SELECT 1 FROM cron.job WHERE jobname = 'cliniq_reminder_worker_15m'
    ) INTO v_cron_ok;

    SELECT count(*) INTO v_doctors_count
    FROM public.doctors WHERE is_deleted = false AND is_active = true;

    SELECT count(*) INTO v_staff_count
    FROM public.users WHERE is_deleted = false AND is_active = true AND auth_user_id IS NOT NULL;

    SELECT whatsapp_enabled, whatsapp_phone_number_id, whatsapp_business_account_id, whatsapp_verify_token, ai_enabled
    INTO v_wa_cfg
    FROM public.whatsapp_ai_configs WHERE is_deleted = false LIMIT 1;

    SELECT name, code INTO v_clinic
    FROM public.clinics WHERE is_deleted = false LIMIT 1;

    RETURN jsonb_build_object(
        'schema_version', '0009',
        'clinic_name', COALESCE(v_clinic.name, 'CLINIQ Clinic'),
        'clinic_code', COALESCE(v_clinic.code, 'UNSET'),
        'total_tables', v_total_tables,
        'rls_enabled_tables', v_rls_tables,
        'rls_ok', (v_total_tables > 0 AND v_total_tables = v_rls_tables),
        'storage_bucket_private', v_bucket_ok,
        'storage_policies', v_storage_policies,
        'realtime_tables', v_realtime_tables,
        'cron_scheduled', v_cron_ok,
        'active_doctors', v_doctors_count,
        'provisioned_auth_staff', v_staff_count,
        'whatsapp_configured', COALESCE(length(trim(v_wa_cfg.whatsapp_phone_number_id)) > 0, false),
        'whatsapp_enabled', COALESCE(v_wa_cfg.whatsapp_enabled, false),
        'ai_enabled', COALESCE(v_wa_cfg.ai_enabled, false),
        'checked_at', now()
    );
END;
$$;

REVOKE ALL ON FUNCTION public.get_clinic_readiness() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_clinic_readiness() TO authenticated;

-- Make reminder cron URL portable across independent clinic Supabase projects via Vault secret
CREATE OR REPLACE FUNCTION public.dispatch_reminders_via_cron()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, net, vault
AS $$
DECLARE
    v_cron_secret TEXT;
    v_worker_url TEXT;
BEGIN
    PERFORM public.enqueue_due_reminders();

    SELECT decrypted_secret INTO v_cron_secret
    FROM vault.decrypted_secrets
    WHERE name = 'REMINDER_CRON_SECRET'
    LIMIT 1;

    SELECT decrypted_secret INTO v_worker_url
    FROM vault.decrypted_secrets
    WHERE name = 'REMINDER_WORKER_URL'
    LIMIT 1;

    v_worker_url := COALESCE(NULLIF(trim(v_worker_url), ''), 'https://msylaywmeypgontlbfne.supabase.co/functions/v1/reminder-worker');

    IF v_cron_secret IS NOT NULL AND length(v_cron_secret) >= 16 THEN
        PERFORM net.http_post(
            url := v_worker_url,
            headers := jsonb_build_object(
                'Content-Type', 'application/json',
                'x-cliniq-cron-secret', v_cron_secret
            ),
            body := '{"action":"cron_tick"}'::jsonb
        );
    END IF;
END;
$$;

-- Seed pilot clinic row into central SaaS registry idempotently (metadata only)
INSERT INTO public.saas_clinic_registry (
    clinic_code,
    clinic_name,
    clinic_slug,
    clinic_status,
    supabase_project_ref,
    supabase_project_url,
    supabase_publishable_key,
    supabase_connection_status,
    database_schema_version,
    whatsapp_connection_status,
    ai_connection_status,
    onboarding_status,
    last_health_check_at,
    health_summary
)
VALUES (
    'CLINIQ-PILOT',
    'CLINIQ Dermatology & Hair Clinic',
    'cliniq-pilot',
    'ACTIVE',
    'msylaywmeypgontlbfne',
    'https://msylaywmeypgontlbfne.supabase.co',
    'sb_publishable_ewL5-vK774KQL1raBnrNvw_wTn0YSgP',
    'CONNECTED',
    '0009',
    'NEEDS_ATTENTION',
    'NEEDS_ATTENTION',
    'READY_FOR_ACTIVATION',
    now(),
    jsonb_build_object(
        'rls_ok', true,
        'storage_ok', true,
        'realtime_ok', true,
        'edge_functions_deployed', false,
        'notes', 'Pilot database schema 0009 verified; awaiting Edge Function deploy & staff provisioning'
    )
)
ON CONFLICT (clinic_slug) DO NOTHING;
