export type WhatsAppTabId =
  | 'inbox'
  | 'assistant'
  | 'appointments'
  | 'templates'
  | 'integration'
  | 'analytics';

export interface BookingBehaviorConfig {
  confirm_before_booking?: boolean;
  offer_slot_buttons?: boolean;
  allow_walkin_fallback?: boolean;
  collect_age?: boolean;
  collect_visit_reason?: boolean;
  max_slots_per_message?: number;
}

export interface AIConfigData {
  clinic_id: string;
  ai_enabled: boolean;
  gemini_model: string;
  system_instructions: string | null;
  greeting_message?: string | null;
  booking_behavior?: BookingBehaviorConfig | null;
  supported_languages: string[];
  temperature: number;
  max_history_turns: number;
  auto_handover_on_unknown: boolean;
  unknown_threshold: number;
  require_otp_for_cancel_reschedule: boolean;
  reminder_24h_enabled: boolean;
  reminder_2h_enabled: boolean;
  followup_reminder_enabled: boolean;
  advance_booking_days: number;
  cancellation_cutoff_hours: number;
  whatsapp_enabled: boolean;
  whatsapp_phone_number_id: string | null;
  whatsapp_business_account_id: string | null;
  whatsapp_verify_token: string | null;
  whatsapp_access_token_configured: boolean;
  whatsapp_app_secret_configured: boolean;
  gemini_api_key_configured: boolean;
  has_gemini_key: boolean;
  has_whatsapp_token: boolean;
  has_app_secret: boolean;
}

export interface OverviewData {
  total_conversations: number;
  unread_conversations: number;
  new_enquiries: number;
  appointments_booked_via_whatsapp: number;
  pending_appointment_requests?: number;
  appointments_cancelled_via_whatsapp: number;
  ai_resolved_conversations: number;
  human_assistance_required: number;
  ai_responses?: number;
  failed_messages?: number;
}

export interface DoctorSummaryItem {
  id: string;
  full_name: string;
  qualification: string;
  specialization: string;
  department: string;
  consultation_fee: number;
  appointment_duration: number;
  is_active: boolean;
}

export interface ConversationItem {
  id: string;
  contact_id: string;
  phone_number?: string;
  contact_phone?: string;
  whatsapp_name?: string | null;
  contact_name?: string | null;
  patient_id: string | null;
  patient_name?: string | null;
  preferred_language: string;
  consent_status?: string;
  ai_enabled: boolean;
  status: string;
  current_intent: string | null;
  conversation_state?: {
    state?: string;
    selected_doctor_id?: string;
    selected_doctor_name?: string;
    selected_date?: string;
    selected_slot?: string;
    patient_name?: string;
    reason?: string;
    otp_verified?: boolean;
    [key: string]: unknown;
  } | null;
  handover_reason: string | null;
  assigned_to?: string | null;
  assigned_staff_name?: string | null;
  unread_count: number;
  last_message_preview: string | null;
  last_message_at: string;
}

export interface MessageItem {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  sender_type: 'PATIENT' | 'AI_BOT' | 'CLINIC_STAFF' | 'SYSTEM';
  message_type: string;
  message_content: string;
  structured_payload?: {
    buttons?: Array<{ id: string; title: string }>;
    [key: string]: unknown;
  } | null;
  delivery_status: string;
  error_message?: string | null;
  ack_latency_ms?: number | null;
  ai_latency_ms?: number | null;
  total_latency_ms?: number | null;
  created_at: string;
}

export interface FAQItem {
  id: string;
  question: string;
  answer: string;
  category: string;
  keywords: string[];
  language: string;
  is_active: boolean;
}

export interface TemplateItem {
  id: string;
  template_name: string;
  template_type: string;
  template_content: string;
  language: string;
  variables: string[];
  is_active: boolean;
}

export interface ClinicSettingsData {
  clinic_id: string;
  clinic_name: string;
  phone: string | null;
  address: string | null;
  working_hours?: Record<string, { start?: string; end?: string } | string> | string | null;
  google_maps_url?: string | null;
  parking_info?: string | null;
  lab_test_info?: string | null;
  home_consultation_available?: boolean;
  walkin_accepted?: boolean;
  what_to_bring?: string | null;
  cancellation_policy_text?: string | null;
  emergency_contact?: string | null;
  emergency_instructions?: string | null;
  payment_methods_text?: string | null;
}

export interface NotificationJobItem {
  id: string;
  recipient_phone: string;
  channel: string;
  event_type?: string;
  template_name?: string;
  rendered_message?: string | null;
  last_error?: string | null;
  error_message?: string | null;
  status: string;
  retry_count?: number;
  max_retries?: number;
  payload_json?: Record<string, unknown> | null;
  created_at: string;
}

export interface WhatsAppAnalyticsData {
  incoming_messages: number;
  outgoing_messages: number;
  ai_responses: number;
  human_handoffs: number;
  failed_messages: number;
  avg_response_latency_ms: number;
  p50_response_latency_ms: number;
  p95_response_latency_ms: number;
  p95_ack_latency_ms: number;
  jobs_pending: number;
  jobs_completed: number;
  recent_failed: Array<{
    id: string;
    content: string;
    error_message: string | null;
    delivery_status: string;
    created_at: string;
  }>;
}

export interface WhatsAppAppointmentsData {
  appointments: Array<{
    id: string;
    appointment_date: string;
    start_time: string;
    end_time?: string;
    status: string;
    reason?: string | null;
    source: string;
    patient_name: string;
    patient_code: string;
    patient_phone: string;
    doctor_name: string;
    created_at: string;
  }>;
  requests: ConversationItem[];
}

export interface MetaConnectionCheck {
  ok: boolean;
  http_status?: number;
  [key: string]: unknown;
}

export interface MetaDiagnosticResponse {
  whatsapp?: {
    status: string;
    message?: string;
    diagnosis_code?: string;
    diagnosis?: string;
    remediation?: string;
    app_secret_configured?: boolean;
    error?: {
      http_status?: number;
      code?: number | null;
      error_subcode?: number | null;
      error_user_title?: string | null;
      error_user_msg?: string | null;
      error_data_details?: string | null;
      fbtrace_id?: string | null;
      message?: string;
    } | null;
    checks?: {
      token_debug?: MetaConnectionCheck;
      granted_permissions?: MetaConnectionCheck;
      phone_lookup?: MetaConnectionCheck;
      waba_phone_numbers?: MetaConnectionCheck;
      waba_subscribed_apps?: MetaConnectionCheck;
      messaging_authorization?: MetaConnectionCheck;
    };
  };
  gemini?: {
    model?: string;
    api_key_configured?: boolean;
  };
}
