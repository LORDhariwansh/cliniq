-- ============================================================================
-- CLINIQ Migration 0019: Fix New WhatsApp Sender Contact Creation Defaults
-- Fixes SQLSTATE 23502 when `whatsapp-webhook` or `ai-assistant` creates
-- `whatsapp_contacts` rows for any new patient phone number beyond seeded contacts.
-- ============================================================================

ALTER TABLE public.whatsapp_contacts
    ALTER COLUMN consent_status SET DEFAULT 'OPTED_IN',
    ALTER COLUMN preferred_language SET DEFAULT 'en';

ALTER TABLE public.whatsapp_conversations
    ALTER COLUMN status SET DEFAULT 'OPEN',
    ALTER COLUMN conversation_state SET DEFAULT '{"state":"IDLE"}'::json;

ALTER TABLE public.whatsapp_messages
    ALTER COLUMN structured_payload SET DEFAULT '{}'::json,
    ALTER COLUMN delivery_status SET DEFAULT 'RECEIVED';

UPDATE public.saas_clinic_registry
SET database_schema_version = '0019',
    updated_at = now()
WHERE is_deleted = false;
