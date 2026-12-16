-- ============================================================================
-- CLINIQ Migration 0013: Safe default for notification_jobs.template_name
-- Prevents NULL constraint errors when queuing ad-hoc direct WhatsApp/SMS jobs.
-- ============================================================================

ALTER TABLE IF EXISTS public.notification_jobs
    ALTER COLUMN template_name SET DEFAULT 'direct_message';

UPDATE public.saas_clinic_registry
SET database_schema_version = '0013'
WHERE clinic_slug = 'cliniq-pilot';
