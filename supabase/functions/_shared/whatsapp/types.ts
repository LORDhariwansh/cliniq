export type SupabaseClientLike = {
  from: (table: string) => any;
  rpc: (fn: string, args?: Record<string, unknown>) => any;
};

export type ConversationStateName =
  | "IDLE"
  | "GREETING"
  | "APPOINTMENT_INTENT"
  | "SELECTING_DOCTOR"
  | "SELECTING_DATE"
  | "SELECTING_SLOT"
  | "COLLECTING_PATIENT_DETAILS"
  | "AWAITING_CONFIRMATION"
  | "BOOKING_IN_PROGRESS"
  | "BOOKED"
  | "CANCELLATION"
  | "RESCHEDULING"
  | "HUMAN_HANDOFF"
  | "CLOSED";

export type PatientIntent =
  | "GREETING"
  | "BOOK_APPOINTMENT"
  | "SELECT_DOCTOR"
  | "SELECT_DATE"
  | "SELECT_TIME"
  | "CHANGE_TIME_PREFERENCE"
  | "PROVIDE_NAME"
  | "CHECK_AVAILABILITY"
  | "CONSULTATION_FEES"
  | "CLINIC_TIMINGS"
  | "CLINIC_LOCATION"
  | "DERMATOLOGY_SERVICES"
  | "FAQ_GENERAL"
  | "RESCHEDULE_APPOINTMENT"
  | "CANCEL_APPOINTMENT"
  | "CHECK_APPOINTMENT"
  | "OTP_VERIFICATION"
  | "CONFIRM_YES"
  | "CONFIRM_NO"
  | "HUMAN_HANDOVER"
  | "MEDICAL_EMERGENCY"
  | "MEDICAL_ADVICE_OR_DIAGNOSIS"
  | "OPT_OUT"
  | "OPT_IN"
  | "UNKNOWN";

export type LastQuestionKey =
  | "DOCTOR"
  | "DATE"
  | "SLOT"
  | "NAME"
  | "AGE"
  | "PATIENT_TYPE"
  | "REASON"
  | "CONFIRMATION"
  | "OTP"
  | "RESCHEDULE_DATE_OR_SLOT"
  | null;

export interface OfferedSlot {
  start_time: string;
  end_time: string;
  display_time: string;
}

export interface InteractiveButton {
  id: string;
  title: string;
}

export interface ConversationStateContext {
  whatsapp_contact_id?: string;
  patient_id?: string | null;
  state: ConversationStateName;
  current_intent?: PatientIntent;
  language?: "English" | "Hindi" | "Hinglish";
  selected_doctor_id?: string;
  selected_doctor_name?: string;
  selected_date?: string;
  selected_slot?: string;
  selected_slot_label?: string;
  offered_slots?: OfferedSlot[];
  all_day_slots?: OfferedSlot[];
  patient_name?: string;
  age?: number | null;
  patient_type?: "NEW" | "EXISTING";
  reason?: string;
  booking_status?: "NONE" | "IN_PROGRESS" | "CONFIRMED" | "FAILED";
  last_question?: LastQuestionKey;
  pending_action?: "BOOK" | "CANCEL" | "RESCHEDULE" | null;
  last_processed_message_id?: string | null;
  last_reply_preview?: string;
  target_appointment_id?: string;
  target_appointment_label?: string;
  otp_hash?: string;
  otp_expires_at?: string;
  otp_attempts?: number;
  otp_verified?: boolean;
  unknown_streak?: number;
  last_booked_appointment_number?: string;
}

export interface ClinicPublicContext {
  clinicName: string;
  clinicPhone: string;
  clinicAddress: string;
  currencySymbol: string;
  defaultConsultationFee: number;
  defaultFollowUpFee: number;
  googleMapsUrl: string;
  emergencyContact: string;
  emergencyInstructions: string;
  parkingInfo: string;
  labTestInfo: string;
  homeConsultationAvailable: boolean;
  walkinAccepted: boolean;
  whatToBring: string;
  cancellationPolicyText: string;
  departments: string[];
  paymentMethods: string[];
  workingHoursText: string;
  doctors: Array<{
    id: string;
    full_name: string;
    qualification: string;
    specialization: string;
    department: string;
    consultation_fee: number;
    appointment_duration: number;
  }>;
  procedures: Array<{
    name: string;
    category: string;
    default_price: number;
  }>;
  faqs: Array<{
    question: string;
    answer: string;
    category: string;
    keywords: string[];
  }>;
}

export interface EngineOutcome {
  duplicate?: boolean;
  reply: string;
  buttons?: InteractiveButton[];
  intent: PatientIntent;
  stateBefore: ConversationStateName;
  stateAfter: ConversationStateName;
  handover: boolean;
  aiUsed: boolean;
  aiLatencyMs: number;
  nextStateContext: ConversationStateContext;
}
