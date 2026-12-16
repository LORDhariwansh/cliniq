-- ============================================================================
-- CLINIQ Migration 0007: Strict Column-Level Least Privilege on Secret Tables
-- Replaces broad table privileges with explicit column whitelists on `users`,
-- `vendor_users`, and `whatsapp_ai_configs` so credential hashes & secret keys
-- are NEVER readable or writable via PostgREST by `anon` or `authenticated`.
-- ============================================================================

REVOKE ALL ON public.users FROM PUBLIC, anon, authenticated;
GRANT SELECT (
    id, clinic_id, username, email, full_name, phone, auth_user_id,
    is_active, is_superuser, last_login_at, failed_login_attempts,
    created_at, updated_at, is_deleted
) ON public.users TO authenticated;
GRANT UPDATE (last_login_at, full_name, phone) ON public.users TO authenticated;

REVOKE ALL ON public.vendor_users FROM PUBLIC, anon, authenticated;
GRANT SELECT (
    id, username, email, full_name, phone, role, auth_user_id,
    is_active, last_login_at, created_at, updated_at, is_deleted
) ON public.vendor_users TO authenticated;

REVOKE ALL ON public.whatsapp_ai_configs FROM PUBLIC, anon, authenticated;
GRANT SELECT (
    id, clinic_id, ai_enabled, gemini_model, system_instructions,
    supported_languages, temperature, max_history_turns,
    auto_handover_on_unknown, unknown_threshold,
    require_otp_for_cancel_reschedule, reminder_24h_enabled,
    reminder_2h_enabled, followup_reminder_enabled,
    advance_booking_days, cancellation_cutoff_hours,
    whatsapp_enabled, whatsapp_phone_number_id,
    whatsapp_business_account_id, whatsapp_verify_token,
    created_at, updated_at, is_deleted
) ON public.whatsapp_ai_configs TO authenticated;
GRANT UPDATE (
    ai_enabled, gemini_model, system_instructions,
    supported_languages, temperature, max_history_turns,
    auto_handover_on_unknown, unknown_threshold,
    require_otp_for_cancel_reschedule, reminder_24h_enabled,
    reminder_2h_enabled, followup_reminder_enabled,
    advance_booking_days, cancellation_cutoff_hours,
    whatsapp_enabled, whatsapp_phone_number_id,
    whatsapp_business_account_id, whatsapp_verify_token
) ON public.whatsapp_ai_configs TO authenticated;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'users' AND policyname = 'users_self_update_safe') THEN
        CREATE POLICY users_self_update_safe ON public.users
            FOR UPDATE TO authenticated
            USING (auth_user_id = auth.uid() AND is_deleted = false)
            WITH CHECK (auth_user_id = auth.uid() AND clinic_id = public.get_my_clinic_id());
    END IF;
END $$;
