export type ConversationStateName =
  | "NEW"
  | "GREETING"
  | "COLLECTING_PATIENT_DETAILS"
  | "SELECTING_DOCTOR"
  | "FETCHING_AVAILABILITY"
  | "SELECTING_SLOT"
  | "AWAITING_CONFIRMATION"
  | "BOOKING"
  | "BOOKED"
  | "CANCELLATION"
  | "RESCHEDULING"
  | "HUMAN_HANDOFF"
  | "CLOSED";

export type PatientIntent =
  | "GREETING"
  | "BOOK_APPOINTMENT"
  | "CHECK_AVAILABILITY"
  | "CONSULTATION_FEES"
  | "CLINIC_TIMINGS"
  | "CLINIC_LOCATION"
  | "FAQ_GENERAL"
  | "RESCHEDULE_APPOINTMENT"
  | "CANCEL_APPOINTMENT"
  | "CHECK_APPOINTMENT"
  | "OTP_VERIFICATION"
  | "CONFIRM_YES"
  | "CONFIRM_NO"
  | "HUMAN_HANDOVER"
  | "MEDICAL_EMERGENCY"
  | "OPT_OUT"
  | "OPT_IN"
  | "UNKNOWN";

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
  state: ConversationStateName;
  language?: "English" | "Hindi" | "Hinglish";
  selected_doctor_id?: string;
  selected_doctor_name?: string;
  selected_date?: string;
  selected_slot?: string;
  selected_slot_label?: string;
  offered_slots?: OfferedSlot[];
  patient_name?: string;
  reason?: string;
  pending_action?: "CANCEL" | "RESCHEDULE";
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
  googleMapsUrl: string;
  emergencyContact: string;
  emergencyInstructions: string;
  parkingInfo: string;
  labTestInfo: string;
  homeConsultationAvailable: boolean;
  paymentMethods: string[];
  workingHoursText: string;
  doctors: Array<{
    id: string;
    full_name: string;
    specialization: string;
    department: string;
    consultation_fee: number;
    appointment_duration: number;
  }>;
  faqs: Array<{
    question: string;
    answer: string;
    category: string;
    keywords: string[];
  }>;
}

export interface EngineOutcome {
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
