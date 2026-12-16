-- ============================================================================
-- CLINIQ Migration 0010: Strict Least-Privilege EXECUTE Revocations on RPCs
-- Supabase projects grant default EXECUTE to `anon` and `authenticated` via
-- ALTER DEFAULT PRIVILEGES. Revoke `anon` from all clinical, RLS-helper, and
-- cron/internal SECURITY DEFINER functions (leaving only `resolve_clinic_workspace`).
-- ============================================================================

-- 1. Strictly internal / cron / counter functions: revoke PUBLIC, anon, AND authenticated
REVOKE ALL ON FUNCTION public.next_clinic_code(UUID, TEXT, TEXT, INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_clinic_code(UUID, TEXT, TEXT, INT) TO service_role;

REVOKE ALL ON FUNCTION public.enqueue_due_reminders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_due_reminders() TO service_role;

REVOKE ALL ON FUNCTION public.dispatch_reminders_via_cron() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_reminders_via_cron() TO service_role;

-- 2. Authenticated clinical & tenant functions: revoke PUBLIC and anon explicitly
REVOKE ALL ON FUNCTION public.assign_patient_package_atomic(JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.book_appointment_atomic(JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_access_cliniq_storage_object(TEXT, BOOLEAN) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_invoice_atomic(JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_prescription_atomic(JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.dispense_pharmacy_sale_atomic(JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.finish_consultation_atomic(JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_clinic_readiness() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_daily_billing_summary(DATE) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_dashboard_stats() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_doctor_available_slots(UUID, DATE) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_followup_queue() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_inventory_alerts() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_clinic_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_profile() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_my_user_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_storage_usage_bytes() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_vendor_profile() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_whatsapp_ai_overview() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_any_permission(TEXT[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_permission(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_role(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_vendor_user() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_payment_atomic(UUID, DOUBLE PRECISION, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_procedure_session_atomic(JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.register_patient_atomic(JSONB) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.transition_appointment_status(UUID, TEXT, TEXT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.assign_patient_package_atomic(JSONB) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.book_appointment_atomic(JSONB) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_access_cliniq_storage_object(TEXT, BOOLEAN) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_invoice_atomic(JSONB) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_prescription_atomic(JSONB) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.dispense_pharmacy_sale_atomic(JSONB) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.finish_consultation_atomic(JSONB) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_clinic_readiness() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_daily_billing_summary(DATE) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_dashboard_stats() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_doctor_available_slots(UUID, DATE) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_followup_queue() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_inventory_alerts() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_clinic_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_profile() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_my_user_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_storage_usage_bytes() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_vendor_profile() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_whatsapp_ai_overview() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_any_permission(TEXT[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_permission(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_role(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_vendor_user() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_payment_atomic(UUID, DOUBLE PRECISION, TEXT, TEXT, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_procedure_session_atomic(JSONB) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.register_patient_atomic(JSONB) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.transition_appointment_status(UUID, TEXT, TEXT) TO authenticated, service_role;

UPDATE public.saas_clinic_registry
SET database_schema_version = '0010'
WHERE clinic_slug = 'cliniq-pilot';
