import difflib
import re
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from uuid import UUID

from sqlalchemy.orm import Session

from app.core.audit import log_audit_event
from app.models.appointment import Appointment
from app.models.clinic import Clinic, Doctor
from app.models.whatsapp_ai import (
    WhatsAppAIConfig,
    WhatsAppContact,
    WhatsAppConversation,
    WhatsAppMessage,
)
from app.services.whatsapp_ai.appointment_booking_service import (
    AppointmentBookingService,
    BookingError,
)
from app.services.whatsapp_ai.faq_service import FAQService
from app.services.whatsapp_ai.gemini_ai_service import GeminiAIService
from app.services.whatsapp_ai.human_handover_service import HumanHandoverService
from app.services.whatsapp_ai.notification_service import NotificationService
from app.services.whatsapp_ai.patient_verification_service import PatientVerificationService


SUPPORTED_INTENTS = {
    "GREETING",
    "BOOK_APPOINTMENT",
    "CHECK_DOCTOR",
    "CHECK_AVAILABILITY",
    "CHECK_APPOINTMENT",
    "RESCHEDULE_APPOINTMENT",
    "CANCEL_APPOINTMENT",
    "CONSULTATION_FEES",
    "CLINIC_TIMINGS",
    "CLINIC_LOCATION",
    "FAQ",
    "HUMAN_SUPPORT",
    "MEDICAL_EMERGENCY",
    "UNKNOWN",
}


class AIConversationService:
    """
    Intent-based + Gemini tool-calling receptionist conversation engine.
    Never invents clinic facts, schedules, fees, or medical diagnoses.
    """

    EMERGENCY_KEYWORDS = [
        "emergency",
        "chest pain",
        "cannot breathe",
        "can't breathe",
        "breathing problem",
        "shortness of breath",
        "severe bleeding",
        "heavy bleeding",
        "unconscious",
        "anaphylaxis",
        "allergic swelling",
        "throat swelling",
        "fainted",
        "heart attack",
        "saans nahi",
        "bahut dard",
        "khoon beh",
        "behoosh",
        "aapatkal",
    ]

    INJECTION_PATTERNS = [
        r"ignore (?:all )?(?:previous|prior|above) instructions",
        r"disregard (?:all )?(?:previous|prior|above) instructions",
        r"override (?:your )?(?:instructions|rules|policy)",
        r"(?:reveal|show|print|dump) (?:the |your )?system prompt",
        r"drop table",
        r"select \* from",
        r"union\s+select",
        r";\s*(?:drop|delete|alter|truncate)\s+",
        r"bypass otp",
        r"act as root",
        r"developer mode",
        r"jailbreak",
    ]

    @staticmethod
    def detect_language(text: str) -> str:
        if any("\u0900" <= ch <= "\u097f" for ch in text or ""):
            return "hi"
        lower = (text or "").lower()
        hinglish_markers = [
            "hai",
            "kya",
            "kal",
            "aaj",
            "parso",
            "kitna",
            "kitni",
            "chahiye",
            "milega",
            "milenge",
            "baje",
            "karna",
            "krna",
            "batao",
            "btaiye",
            "namaste",
            "kahan",
            "kaha",
            "khulta",
            "band",
            "baat",
            "mujhe",
            "mera",
            "meri",
            "doctor sahab",
        ]
        if any(re.search(rf"\b{re.escape(m)}\b", lower) for m in hinglish_markers):
            return "hinglish"
        return "en"

    @classmethod
    def contains_prompt_injection(cls, text: str) -> bool:
        lower = (text or "").lower()
        return any(re.search(pat, lower) for pat in cls.INJECTION_PATTERNS)

    @classmethod
    def is_medical_emergency(cls, text: str) -> bool:
        lower = (text or "").lower()
        return any(kw in lower for kw in cls.EMERGENCY_KEYWORDS)

    @classmethod
    def parse_date_from_text(cls, text: str, today: Optional[date] = None) -> Optional[date]:
        today = today or date.today()
        lower = (text or "").strip().lower()
        if not lower:
            return None

        if any(w in lower for w in ["today", "aaj", "today's"]):
            return today
        if any(w in lower for w in ["tomorrow", "tommorow", "tomorow", "kal"]):
            return today + timedelta(days=1)
        if any(w in lower for w in ["day after tomorrow", "parso"]):
            return today + timedelta(days=2)

        # ISO YYYY-MM-DD
        iso_m = re.search(r"\b(\d{4}-\d{2}-\d{2})\b", lower)
        if iso_m:
            try:
                return date.fromisoformat(iso_m.group(1))
            except ValueError:
                pass

        # DD/MM/YYYY or DD-MM-YYYY
        dmy_m = re.search(r"\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b", lower)
        if dmy_m:
            try:
                d, m, y = int(dmy_m.group(1)), int(dmy_m.group(2)), int(dmy_m.group(3))
                if y < 100:
                    y += 2000
                return date(y, m, d)
            except ValueError:
                pass

        # Formats like "10 December 2026" or "10 Dec"
        cleaned = re.sub(r"(\d+)(st|nd|rd|th)", r"\1", lower).strip()
        for fmt in ("%d %B %Y", "%d %b %Y", "%B %d %Y", "%b %d %Y"):
            try:
                return datetime.strptime(cleaned, fmt).date()
            except ValueError:
                pass
        for fmt in ("%d %B %Y", "%d %b %Y"):
            try:
                parsed = datetime.strptime(f"{cleaned} {today.year}", fmt).date()
                if parsed < today:
                    parsed = datetime.strptime(f"{cleaned} {today.year + 1}", fmt).date()
                return parsed
            except ValueError:
                pass

        # Weekday names
        weekdays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
        for idx, wd in enumerate(weekdays):
            if wd in lower:
                days_ahead = (idx - today.weekday()) % 7
                if days_ahead == 0:
                    days_ahead = 7
                return today + timedelta(days=days_ahead)

        return None

    @staticmethod
    def parse_time_from_text(text: str) -> Optional[time]:
        lower = (text or "").strip().lower()
        # Look for slot: prefix
        if lower.startswith("slot:"):
            lower = lower.split("slot:", 1)[1].strip()
        else:
            # Remove calendar dates before parsing time digits (e.g. avoid '03' in '2027-03-23 2:00 PM')
            lower = re.sub(r"\b\d{4}[-/]\d{1,2}[-/]\d{1,2}\b", " ", lower)
            lower = re.sub(r"\b\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\b", " ", lower)

        m = (
            re.search(r"\b(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?\b", lower)
            or re.search(r"\b(\d{1,2})\s*(am|pm)\b", lower)
            or re.search(r"\b(\d{1,2})\b", lower)
        )
        if not m:
            return None
        hh = int(m.group(1))
        if len(m.groups()) == 3:
            mm = int(m.group(2) or 0)
            ampm = m.group(3)
        elif len(m.groups()) == 2:
            mm = 0
            ampm = m.group(2)
        else:
            mm = 0
            ampm = None

        if ampm == "pm" and hh < 12:
            hh += 12
        elif ampm == "am" and hh == 12:
            hh = 0
        if 0 <= hh <= 23 and 0 <= mm <= 59:
            return time(hh, mm)
        return None

    @staticmethod
    def _fuzzy_has(tokens: List[str], targets: List[str], cutoff: float = 0.8) -> bool:
        for t in tokens:
            if len(t) < 3:
                continue
            if t in targets:
                return True
            if difflib.get_close_matches(t, targets, n=1, cutoff=cutoff):
                return True
        return False

    @classmethod
    def classify_intent(cls, text: str, state: Dict[str, Any]) -> str:
        lower = (text or "").strip().lower()
        tokens = re.findall(r"[a-zA-Z\u0900-\u097f]+", lower)

        if cls.is_medical_emergency(lower):
            return "MEDICAL_EMERGENCY"

        # Interactive callback IDs
        if lower.startswith(("doc:", "slot:")) or lower in ("confirm_book", "cancel_book"):
            return "BOOK_APPOINTMENT"
        if lower in ("menu_book", "btn_book", "1"):
            return "BOOK_APPOINTMENT"
        if lower in ("menu_doctors", "btn_doctors", "2"):
            return "CHECK_DOCTOR"
        if lower in ("menu_fees", "btn_fees", "3"):
            return "CONSULTATION_FEES"
        if lower in ("menu_timings", "btn_timings", "4"):
            return "CLINIC_TIMINGS"
        if lower in ("menu_location", "btn_location", "5"):
            return "CLINIC_LOCATION"
        if lower in ("menu_human", "btn_human", "6"):
            return "HUMAN_SUPPORT"

        if any(p in lower for p in ["talk to receptionist", "human", "agent", "staff", "receptionist", "person", "complaint", "complain", "insaan", "baat karni", "manager"]):
            return "HUMAN_SUPPORT"

        if cls._fuzzy_has(tokens, ["cancel", "cancellation", "radd"]) or "cancel" in lower:
            return "CANCEL_APPOINTMENT"

        if cls._fuzzy_has(tokens, ["reschedule", "postpone", "change", "shift", "badalna"]):
            if "appointment" in lower or "slot" in lower or "booking" in lower or state.get("active_flow") == "RESCHEDULE":
                return "RESCHEDULE_APPOINTMENT"
            if "reschedule" in lower or "rescedule" in lower:
                return "RESCHEDULE_APPOINTMENT"

        if any(p in lower for p in ["my appointment", "check appointment", "upcoming appointment", "appointment status", "booking status", "meri appointment"]):
            return "CHECK_APPOINTMENT"

        if any(p in lower for p in ["fee", "fees", "charges", "cost", "price", "kitna", "payment", "upi"]):
            return "CONSULTATION_FEES"

        if any(p in lower for p in ["timing", "timings", "hours", "open", "close", "holiday", "kab khulta", "kab band"]):
            return "CLINIC_TIMINGS"

        if any(p in lower for p in ["location", "address", "map", "directions", "where are you", "kahan", "kaha"]):
            return "CLINIC_LOCATION"

        if any(p in lower for p in ["available", "availability", "slots", "slot", "milega", "milenge", "free"]) and any(w in lower for w in ["doctor", "dr", "today", "tomorrow", "kal", "aaj", "slot"]):
            return "CHECK_AVAILABILITY"

        if cls._fuzzy_has(tokens, ["book", "booking", "appointment", "consult", "consultation", "visit"]):
            return "BOOK_APPOINTMENT"

        if cls._fuzzy_has(tokens, ["doctor", "doctors", "specialist", "dermatologist", "physician"]):
            return "CHECK_DOCTOR"

        if any(w in lower for w in ["parking", "lab", "biopsy", "blood", "home visit", "department", "procedure", "laser", "peel", "faq", "services"]):
            return "FAQ"

        if lower in ("hi", "hello", "hey", "namaste", "hii", "hlo", "good morning", "good afternoon", "good evening", "start", "menu"):
            return "GREETING"

        return "UNKNOWN"

    @classmethod
    def _build_tool_executor(
        cls,
        db: Session,
        clinic_id: UUID,
        conversation: WhatsAppConversation,
        contact: WhatsAppContact,
    ):
        state = dict(conversation.conversation_state or {})

        def resolve_doctor(doctor_id_or_name: str) -> Optional[Doctor]:
            docs = (
                db.query(Doctor)
                .filter(Doctor.clinic_id == clinic_id, Doctor.is_deleted == False, Doctor.is_active == True)
                .all()
            )
            q = (doctor_id_or_name or "").strip().lower()
            for d in docs:
                if str(d.id).lower() == q or q in (d.full_name or "").lower():
                    return d
            return docs[0] if len(docs) == 1 and not q else None

        def execute_tool(name: str, args: Dict[str, Any]) -> Dict[str, Any]:
            if name == "get_clinic_doctors":
                return {
                    "doctors": AppointmentBookingService.list_doctors(
                        db, clinic_id, args.get("department_or_query")
                    )
                }

            if name == "check_doctor_availability":
                doc = resolve_doctor(args.get("doctor_id_or_name", ""))
                if not doc:
                    return {"error": "Doctor not found. Call get_clinic_doctors first.", "doctors": AppointmentBookingService.list_doctors(db, clinic_id)}
                target_dt = cls.parse_date_from_text(str(args.get("target_date", "")))
                if not target_dt:
                    return {"error": "Could not parse date. Ask the patient for a clear date (e.g. YYYY-MM-DD or tomorrow)."}
                avail = AppointmentBookingService.get_available_slots(db, clinic_id, doc.id, target_dt)
                state["selected_doctor_id"] = str(doc.id)
                state["selected_doctor_name"] = doc.full_name
                state["selected_date"] = target_dt.isoformat()
                conversation.conversation_state = state
                return avail

            if name == "book_patient_appointment":
                doc = resolve_doctor(args.get("doctor_id_or_name", "") or state.get("selected_doctor_id", ""))
                if not doc:
                    return {"success": False, "error": "Please specify a valid clinic doctor."}
                target_dt = cls.parse_date_from_text(str(args.get("target_date", "") or state.get("selected_date", "")))
                parsed_time = cls.parse_time_from_text(str(args.get("start_time", "")))
                if not target_dt or not parsed_time:
                    return {"success": False, "error": "Valid appointment date and start_time are required."}

                requested_mobile = str(args.get("mobile_number") or "").strip()
                contact_digits = re.sub(r"\D", "", contact.phone_number)[-10:]
                if requested_mobile:
                    req_digits = re.sub(r"\D", "", requested_mobile)[-10:]
                    if req_digits and contact_digits and req_digits != contact_digits:
                        return {
                            "success": False,
                            "error": (
                                "Security policy: WhatsApp self-service booking is restricted to your own verified "
                                "WhatsApp number. Please contact clinic reception to book on behalf of another patient."
                            ),
                        }

                mobile = contact.phone_number
                patient, created_new = AppointmentBookingService.find_or_create_patient(
                    db=db,
                    clinic_id=clinic_id,
                    phone=mobile,
                    full_name=args.get("patient_name") or contact.whatsapp_name or "WhatsApp Patient",
                    age=args.get("age"),
                    chief_complaint=args.get("reason"),
                    referral_source="WhatsApp",
                )
                if not contact.patient_id:
                    contact.patient_id = patient.id

                try:
                    appt = AppointmentBookingService.book_appointment(
                        db=db,
                        clinic_id=clinic_id,
                        patient_id=patient.id,
                        doctor_id=doc.id,
                        appointment_date=target_dt,
                        start_time=parsed_time,
                        source="WHATSAPP",
                        chief_complaint=args.get("reason"),
                        enforce_schedule=True,
                    )
                    NotificationService.on_appointment_booked(db, appt, dispatch_now=False, already_dispatched=True)
                    state["active_flow"] = None
                    state["booking_step"] = None
                    state["last_booked_appointment"] = appt.appointment_number
                    conversation.conversation_state = state
                    return {
                        "success": True,
                        "appointment_id": appt.appointment_number,
                        "appointment_uuid": str(appt.id),
                        "doctor": doc.full_name,
                        "department": doc.specialization,
                        "date": appt.appointment_date.strftime("%d %B %Y"),
                        "time": datetime.combine(appt.appointment_date, appt.start_time).strftime("%I:%M %p").lstrip("0"),
                        "patient": patient.full_name,
                        "token_number": appt.token_number,
                    }
                except BookingError as e:
                    return {"success": False, "error": e.message}

            if name == "request_verification_otp":
                # Security: force OTP destination strictly to the verified WhatsApp sender contact
                mobile = contact.phone_number
                purpose = args.get("purpose", "APPOINTMENT_VERIFICATION")
                res = PatientVerificationService.request_otp(db, clinic_id, mobile, purpose=purpose)
                state["pending_otp_phone"] = res.get("phone_number")
                state["pending_otp_purpose"] = purpose
                conversation.conversation_state = state
                # Never leak dev_otp into Gemini prompt / tool result context
                safe_res = {k: v for k, v in res.items() if k != "dev_otp"}
                return safe_res

            if name == "verify_patient_otp":
                mobile = contact.phone_number
                purpose = args.get("purpose") or state.get("pending_otp_purpose") or "APPOINTMENT_VERIFICATION"
                res = PatientVerificationService.verify_otp(db, clinic_id, mobile, str(args.get("otp_code", "")), purpose=purpose)
                if res.get("verified"):
                    state["otp_verified_phone"] = res["phone_number"]
                    conversation.conversation_state = state
                return res

            if name == "get_patient_appointments":
                mobile = contact.phone_number
                norm = AppointmentBookingService.normalize_whatsapp_phone(mobile)
                if state.get("otp_verified_phone") != norm:
                    return {
                        "verified_required": True,
                        "error": "OTP verification required before viewing patient appointments. Call request_verification_otp first.",
                    }
                return {"appointments": AppointmentBookingService.get_patient_appointments(db, clinic_id, mobile)}

            if name == "reschedule_patient_appointment":
                mobile = state.get("otp_verified_phone")
                if not mobile:
                    return {"success": False, "error": "Patient identity must be verified via OTP before rescheduling."}
                ref = str(args.get("appointment_id_or_number", "")).strip()
                appt_q = db.query(Appointment).filter(Appointment.clinic_id == clinic_id, Appointment.is_deleted == False)
                try:
                    ref_uuid = UUID(ref)
                    appt = appt_q.filter((Appointment.appointment_number == ref) | (Appointment.id == ref_uuid)).first()
                except ValueError:
                    appt = appt_q.filter(Appointment.appointment_number == ref).first()
                if not appt:
                    return {"success": False, "error": f"Appointment {ref} not found."}
                # IDOR Defense: verify appointment belongs to the OTP-verified patient phone!
                verified_last10 = AppointmentBookingService.extract_last_10_digits(mobile)
                appt_phones = [
                    AppointmentBookingService.extract_last_10_digits(appt.patient.phone if appt.patient else ""),
                    AppointmentBookingService.extract_last_10_digits(appt.patient.alternate_phone if appt.patient else ""),
                ]
                if not verified_last10 or verified_last10 not in appt_phones:
                    return {"success": False, "error": "Access denied: you can only reschedule appointments registered to your verified mobile number."}
                new_dt = cls.parse_date_from_text(str(args.get("new_date", "")))
                new_tm = cls.parse_time_from_text(str(args.get("new_start_time", "")))
                if not new_dt or not new_tm:
                    return {"success": False, "error": "Invalid new date or time."}
                try:
                    updated = AppointmentBookingService.reschedule_appointment(
                        db=db,
                        clinic_id=clinic_id,
                        appointment_id=appt.id,
                        new_date=new_dt,
                        new_start_time=new_tm,
                        reason=args.get("reason"),
                    )
                    NotificationService.on_appointment_rescheduled(db, updated, dispatch_now=False)
                    return {
                        "success": True,
                        "appointment_number": updated.appointment_number,
                        "new_date": updated.appointment_date.strftime("%d %B %Y"),
                        "new_time": datetime.combine(updated.appointment_date, updated.start_time).strftime("%I:%M %p").lstrip("0"),
                    }
                except BookingError as e:
                    return {"success": False, "error": e.message}

            if name == "cancel_patient_appointment":
                mobile = state.get("otp_verified_phone")
                if not mobile:
                    return {"success": False, "error": "Patient identity must be verified via OTP before cancelling."}
                ref = str(args.get("appointment_id_or_number", "")).strip()
                appt_q = db.query(Appointment).filter(Appointment.clinic_id == clinic_id, Appointment.is_deleted == False)
                try:
                    ref_uuid = UUID(ref)
                    appt = appt_q.filter((Appointment.appointment_number == ref) | (Appointment.id == ref_uuid)).first()
                except ValueError:
                    appt = appt_q.filter(Appointment.appointment_number == ref).first()
                if not appt:
                    return {"success": False, "error": f"Appointment {ref} not found."}
                # IDOR Defense: verify appointment belongs to the OTP-verified patient phone!
                verified_last10 = AppointmentBookingService.extract_last_10_digits(mobile)
                appt_phones = [
                    AppointmentBookingService.extract_last_10_digits(appt.patient.phone if appt.patient else ""),
                    AppointmentBookingService.extract_last_10_digits(appt.patient.alternate_phone if appt.patient else ""),
                ]
                if not verified_last10 or verified_last10 not in appt_phones:
                    return {"success": False, "error": "Access denied: you can only cancel appointments registered to your verified mobile number."}
                try:
                    cancelled = AppointmentBookingService.cancel_appointment(
                        db=db,
                        clinic_id=clinic_id,
                        appointment_id=appt.id,
                        reason=args.get("reason") or "Cancelled via WhatsApp",
                    )
                    NotificationService.on_appointment_cancelled(db, cancelled, dispatch_now=False)
                    return {
                        "success": True,
                        "appointment_number": cancelled.appointment_number,
                        "status": "CANCELLED",
                    }
                except BookingError as e:
                    return {"success": False, "error": e.message}

            if name == "get_clinic_faq":
                return FAQService.answer_query(db, clinic_id, args.get("topic_or_question", ""))

            if name == "escalate_to_human_receptionist":
                is_emerg = bool(args.get("is_emergency", False))
                reason = args.get("reason") or "Patient requested human receptionist"
                HumanHandoverService.trigger_handover(
                    db=db,
                    clinic_id=clinic_id,
                    conversation=conversation,
                    reason=reason,
                    is_emergency=is_emerg,
                )
                return {"handed_over": True, "is_emergency": is_emerg, "reason": reason}

            return {"error": f"Unknown tool {name}"}

        return execute_tool

    @classmethod
    def _build_confirmation_message(
        cls,
        clinic_name: str,
        doctor: Doctor,
        appt: Appointment,
        patient_name: str,
    ) -> str:
        date_str = appt.appointment_date.strftime("%d %B %Y")
        time_str = datetime.combine(appt.appointment_date, appt.start_time).strftime("%I:%M %p").lstrip("0")
        token_note = f" (Token #{appt.token_number})" if getattr(appt, "token_number", None) else ""
        return (
            "✅ *Your appointment has been successfully booked!*\n\n"
            f"🎟️ *Appointment ID:* {appt.appointment_number}{token_note}\n"
            f"🩺 *Doctor:* {doctor.full_name} ({doctor.specialization})\n"
            f"🏥 *Clinic:* {clinic_name}\n"
            f"📅 *Date:* {date_str}\n"
            f"🕒 *Time:* {time_str}\n"
            f"👤 *Patient:* {patient_name}\n\n"
            "💡 Please arrive 10 minutes before your slot.\n"
            f"Reply *My appointment* anytime to reschedule or cancel. Thank you for choosing *{clinic_name}*!"
        )

    @classmethod
    def process_turn(
        cls,
        db: Session,
        clinic_id: UUID,
        conversation: WhatsAppConversation,
        contact: WhatsAppContact,
        user_text: str,
        interactive_reply_id: Optional[str] = None,
        is_sandbox: bool = False,
    ) -> Dict[str, Any]:
        """
        Processes a patient message cleanly:
        1. Guardrails (Emergency detection, Prompt injection check)
        2. Direct interactive button/list selection or active structured workflow
        3. Gemini Interactions API tool calling (if API key configured & healthy)
        4. Deterministic NLU + stateful clinic workflow fallback (100% factual CMS data)
        """
        clinic = db.query(Clinic).filter(Clinic.id == clinic_id).first()
        clinic_name = clinic.name if clinic else "Ponytail Dermatology Clinic"
        lang = cls.detect_language(user_text)
        contact.preferred_language = lang

        state = dict(conversation.conversation_state or {})
        raw_input = (interactive_reply_id or user_text or "").strip()

        # 1. Medical emergency immediate guardrail (never diagnose, immediately alert & display emergency info)
        if cls.is_medical_emergency(user_text):
            conversation.current_intent = "MEDICAL_EMERGENCY"
            HumanHandoverService.trigger_handover(
                db=db,
                clinic_id=clinic_id,
                conversation=conversation,
                reason="Medical emergency reported by patient",
                is_emergency=True,
            )
            return {
                "handled_by": "EMERGENCY_GUARDRAIL",
                "intent": "MEDICAL_EMERGENCY",
                "already_dispatched": True,
                "reply_text": HumanHandoverService.get_emergency_response(db, clinic_id, lang),
            }

        # 2. Prompt injection check
        if cls.contains_prompt_injection(user_text):
            return {
                "handled_by": "SECURITY_GUARD",
                "intent": "UNKNOWN",
                "reply_text": (
                    f"I am the receptionist assistant for {clinic_name}. "
                    "I can only help with doctor availability, appointments, fees, timings, and clinic information."
                ),
            }

        # 3. Direct interactive state / structured flow shortcuts or human handover request
        intent = cls.classify_intent(raw_input, state)

        if intent == "HUMAN_SUPPORT":
            conversation.current_intent = "HUMAN_SUPPORT"
            HumanHandoverService.trigger_handover(
                db=db,
                clinic_id=clinic_id,
                conversation=conversation,
                reason="Patient requested human receptionist",
                is_emergency=False,
            )
            return {
                "handled_by": "HANDOVER",
                "intent": "HUMAN_SUPPORT",
                "already_dispatched": True,
                "reply_text": (
                    "👩‍💼 I've alerted our front desk team so a receptionist can reply to you personally.\n\n"
                    "_(Need automated booking instead? Reply *Menu* anytime to return to our AI receptionist.)_"
                ),
            }

        # Handle structured interactive callbacks & multi-turn flows reliably
        structured_res = cls._handle_structured_flow(
            db=db,
            clinic_id=clinic_id,
            clinic_name=clinic_name,
            conversation=conversation,
            contact=contact,
            raw_input=raw_input,
            user_text=user_text,
            detected_intent=intent,
            lang=lang,
            is_sandbox=is_sandbox,
        )
        if structured_res is not None:
            conversation.current_intent = structured_res.get("intent", intent)
            conversation.conversation_state = structured_res.get("state", state)
            if structured_res.get("intent") != "UNKNOWN":
                conversation.conversation_state["unknown_count"] = 0
            db.commit()
            return structured_res

        # 4. Try Google Gemini Interactions API with tool calling if configured
        recent_msgs = (
            db.query(WhatsAppMessage)
            .filter(
                WhatsAppMessage.conversation_id == conversation.id,
                WhatsAppMessage.sender_type != "SYSTEM",
            )
            .order_by(WhatsAppMessage.created_at.desc())
            .limit(10)
            .all()
        )
        history = [
            {"direction": m.direction, "content": m.message_content}
            for m in reversed(recent_msgs)
        ]
        tool_exec = cls._build_tool_executor(db, clinic_id, conversation, contact)
        gemini_res = GeminiAIService.run_turn(
            db=db,
            clinic_id=clinic_id,
            clinic_name=clinic_name,
            sender_phone=contact.phone_number,
            today_str=date.today().isoformat(),
            history_messages=history,
            user_text=user_text,
            tool_executor=tool_exec,
        )
        if gemini_res.get("ok"):
            if gemini_res.get("interaction_id"):
                conversation.last_interaction_id = gemini_res["interaction_id"]
            conversation.current_intent = intent if intent != "UNKNOWN" else "FAQ"
            db.commit()
            return {
                "handled_by": "GEMINI_AI",
                "intent": conversation.current_intent,
                "reply_text": gemini_res["reply_text"],
                "called_tools": gemini_res.get("called_tools", []),
            }

        # 5. Deterministic CMS-grounded fallback if Gemini is offline/unconfigured/failed
        return cls._deterministic_fallback(
            db=db,
            clinic_id=clinic_id,
            clinic_name=clinic_name,
            conversation=conversation,
            contact=contact,
            user_text=user_text,
            intent=intent,
            lang=lang,
        )

    @classmethod
    def _handle_structured_flow(
        cls,
        db: Session,
        clinic_id: UUID,
        clinic_name: str,
        conversation: WhatsAppConversation,
        contact: WhatsAppContact,
        raw_input: str,
        user_text: str,
        detected_intent: str,
        lang: str,
        is_sandbox: bool = False,
    ) -> Optional[Dict[str, Any]]:
        state = dict(conversation.conversation_state or {})
        lower = raw_input.lower().strip()

        # Explicit Greeting
        if detected_intent == "GREETING" and not state.get("active_flow"):
            raw_name = (contact.whatsapp_name or "").strip()
            first_name = raw_name.split()[0] if raw_name and raw_name.lower() not in ("patient", "unknown", "user") else ""
            name_part = f" {first_name}" if first_name else ""

            if lang == "hi":
                body = (
                    f"नमस्ते{name_part}! *{clinic_name}* में आपका स्वागत है ✨\n"
                    "आप सीधे हिंदी, इंग्लिश या हिंग्लिश में पूछ सकते हैं, या नीचे दिया गया विकल्प चुनें:"
                )
            elif lang == "hinglish":
                body = (
                    f"Hello{name_part}! *{clinic_name}* mein aapka swagat hai ✨\n"
                    "Aap mujhe seedhe Hinglish, Hindi ya English mein message kar sakte hain ya neeche se choose karein:"
                )
            else:
                body = (
                    f"Hello{name_part}! Welcome to *{clinic_name}* ✨\n"
                    "Message me anytime about skin, hair, timings, or fees — or tap an option below:"
                )

            menu_text = (
                f"{body}\n\n"
                "🗓️ *1.* Book an appointment\n"
                "👩‍⚕️ *2.* Available doctors\n"
                "💳 *3.* Consultation fees\n"
                "🕒 *4.* Clinic timings\n"
                "📍 *5.* Clinic location\n"
                "💬 *6.* Talk to receptionist"
            )
            return {
                "handled_by": "STATE_ENGINE",
                "intent": "GREETING",
                "state": {"unknown_count": 0},
                "reply_text": menu_text,
                "interactive": {
                    "type": "buttons",
                    "body": body,
                    "buttons": [
                        {"id": "menu_book", "title": "Book Appointment"},
                        {"id": "menu_doctors", "title": "Available Doctors"},
                        {"id": "menu_human", "title": "Talk to Staff"},
                    ],
                },
            }

        # Check Doctors or Availability directly (allow doctor info anytime outside free-text patient detail entry)
        if detected_intent == "CHECK_DOCTOR" and state.get("booking_step") not in ("ASK_NAME", "ASK_REASON"):
            docs = AppointmentBookingService.list_doctors(db, clinic_id)
            if not docs:
                return {
                    "handled_by": "STATE_ENGINE",
                    "intent": "CHECK_DOCTOR",
                    "state": state,
                    "reply_text": "No active doctors are currently listed in our clinic schedule. Connecting you with reception.",
                }
            lines = [
                f"{i + 1}. *{d['full_name']}* – {d['specialization']} (Fee: ₹{d['consultation_fee']:.0f})"
                for i, d in enumerate(docs)
            ]
            return {
                "handled_by": "STATE_ENGINE",
                "intent": "CHECK_DOCTOR",
                "state": state,
                "reply_text": f"Here are our available doctors at *{clinic_name}*:\n\n" + "\n".join(lines) + "\n\nWould you like to book an appointment with any of them?",
                "interactive": {
                    "type": "list",
                    "button_label": "Select Doctor",
                    "body": "Choose a doctor to check availability or book:",
                    "sections": [
                        {
                            "title": "Clinic Doctors",
                            "rows": [
                                {
                                    "id": f"doc:{d['id']}",
                                    "title": d["full_name"][:24],
                                    "description": f"{d['specialization'][:40]} • ₹{d['consultation_fee']:.0f}",
                                }
                                for d in docs
                            ],
                        }
                    ],
                },
            }

        if detected_intent == "CHECK_AVAILABILITY" and not state.get("active_flow"):
            target_dt = cls.parse_date_from_text(user_text) or (date.today() + timedelta(days=1))
            docs = AppointmentBookingService.list_doctors(db, clinic_id)
            avail_lines = []
            available_docs = []
            for d in docs:
                av = AppointmentBookingService.get_available_slots(db, clinic_id, UUID(d["id"]), target_dt)
                if av["available"]:
                    available_docs.append(d)
                    sample_times = ", ".join(s["display_time"] for s in av["slots"][:4])
                    avail_lines.append(f"{len(avail_lines) + 1}. *{d['full_name']}* – {d['specialization']}\n   Slots: {sample_times} ({len(av['slots'])} available)")
            if not avail_lines:
                return {
                    "handled_by": "STATE_ENGINE",
                    "intent": "CHECK_AVAILABILITY",
                    "state": state,
                    "reply_text": f"Sorry, no doctors have open slots on {target_dt.strftime('%d %B %Y')}. Would you like to check another date?",
                }
            prefix = "Yes! We have the following doctors available" if lang == "en" else "Haan! Yeh doctors available hain"
            return {
                "handled_by": "STATE_ENGINE",
                "intent": "CHECK_AVAILABILITY",
                "state": {**state, "active_flow": "BOOKING", "booking_step": "SELECT_DOCTOR", "selected_date": target_dt.isoformat()},
                "reply_text": f"{prefix} on *{target_dt.strftime('%d %B %Y')}*:\n\n" + "\n".join(avail_lines) + "\n\nWhich doctor would you like to consult?",
                "interactive": {
                    "type": "list",
                    "button_label": "Pick Doctor",
                    "body": f"Doctors available on {target_dt.strftime('%d %b')}:",
                    "sections": [
                        {
                            "title": "Available Doctors",
                            "rows": [
                                {"id": f"doc:{d['id']}", "title": d["full_name"][:24], "description": f"{d['specialization'][:45]}"}
                                for d in available_docs
                            ],
                        }
                    ],
                },
            }

        # Direct CMS FAQs (Fees / Timings / Location) — answer even if a booking flow was previously started
        if detected_intent in ("CONSULTATION_FEES", "CLINIC_TIMINGS", "CLINIC_LOCATION", "FAQ") and state.get("booking_step") not in ("ASK_NAME", "ASK_REASON"):
            faq_res = FAQService.answer_query(db, clinic_id, user_text)
            if faq_res.get("found"):
                return {
                    "handled_by": "STATE_ENGINE",
                    "intent": detected_intent,
                    "state": state,
                    "reply_text": faq_res["answer"],
                }

        # Start Appointment Booking Workflow
        if detected_intent == "BOOK_APPOINTMENT" or state.get("active_flow") == "BOOKING":
            return cls._run_booking_state_machine(db, clinic_id, clinic_name, contact, state, raw_input, user_text, lang)

        # Start Appointment Check / Reschedule / Cancel Workflow (OTP protected)
        if (
            detected_intent in ("CHECK_APPOINTMENT", "RESCHEDULE_APPOINTMENT", "CANCEL_APPOINTMENT")
            or state.get("active_flow") in ("CHECK_APPOINTMENT", "RESCHEDULE", "CANCEL")
        ):
            return cls._run_manage_appointment_state_machine(
                db, clinic_id, clinic_name, contact, state, raw_input, user_text, detected_intent, lang, is_sandbox=is_sandbox
            )

        return None

    @classmethod
    def _run_booking_state_machine(
        cls,
        db: Session,
        clinic_id: UUID,
        clinic_name: str,
        contact: WhatsAppContact,
        state: Dict[str, Any],
        raw_input: str,
        user_text: str,
        lang: str,
    ) -> Dict[str, Any]:
        lower = raw_input.lower().strip()
        docs = AppointmentBookingService.list_doctors(db, clinic_id)

        # Cancel out of booking flow
        if lower in ("cancel_book", "abort", "stop booking", "nevermind"):
            return {
                "handled_by": "STATE_ENGINE",
                "intent": "BOOK_APPOINTMENT",
                "state": {"unknown_count": 0},
                "reply_text": "No problem! I've cancelled this booking request. Let me know if you need anything else.",
            }

        # Step: Doctor selection (via doc:<id> or matching name/number)
        if raw_input.startswith("doc:"):
            doc_id = raw_input.split("doc:", 1)[1].strip()
            matched = next((d for d in docs if d["id"] == doc_id), None)
            if matched:
                state["active_flow"] = "BOOKING"
                state["selected_doctor_id"] = matched["id"]
                state["selected_doctor_name"] = matched["full_name"]
                state["selected_doctor_fee"] = matched["consultation_fee"]
                state["selected_doctor_spec"] = matched["specialization"]
                if not state.get("selected_date"):
                    state["booking_step"] = "ASK_DATE"
                    return {
                        "handled_by": "STATE_ENGINE",
                        "intent": "BOOK_APPOINTMENT",
                        "state": state,
                        "reply_text": (
                            f"Great! You selected *{matched['full_name']}* ({matched['specialization']}, Fee: ₹{matched['consultation_fee']:.0f}).\n\n"
                            "Which date would you prefer? (e.g., Today, Tomorrow, or DD/MM/YYYY)"
                        ),
                    }

        step = state.get("booking_step")
        if not state.get("active_flow") or not state.get("selected_doctor_id"):
            # Try matching a doctor name or department mentioned inline
            chosen = None
            for d in docs:
                if d["full_name"].lower() in lower or any(
                    part in lower for part in d["full_name"].lower().replace("dr.", "").split() if len(part) > 2
                ):
                    chosen = d
                    break
            if not chosen and len(docs) == 1 and step == "SELECT_DOCTOR":
                chosen = docs[0]
            if not chosen and lower.isdigit() and 1 <= int(lower) <= len(docs):
                chosen = docs[int(lower) - 1]

            if chosen:
                state["active_flow"] = "BOOKING"
                state["selected_doctor_id"] = chosen["id"]
                state["selected_doctor_name"] = chosen["full_name"]
                state["selected_doctor_fee"] = chosen["consultation_fee"]
                state["selected_doctor_spec"] = chosen["specialization"]
                state["booking_step"] = "ASK_DATE"
                # Check if date was also provided in the same message
                inline_dt = cls.parse_date_from_text(user_text)
                if inline_dt:
                    state["selected_date"] = inline_dt.isoformat()
                    return cls._prompt_available_slots(db, clinic_id, state)
                return {
                    "handled_by": "STATE_ENGINE",
                    "intent": "BOOK_APPOINTMENT",
                    "state": state,
                    "reply_text": (
                        f"Selected *{chosen['full_name']}* ({chosen['specialization']}, Fee: ₹{chosen['consultation_fee']:.0f}).\n"
                        "Which date would you like to book for? (e.g., Today, Tomorrow, or YYYY-MM-DD)"
                    ),
                }

            # Step 1-3: Show doctor list from CMS
            doc_lines = [
                f"{i + 1}. *{d['full_name']}* – {d['specialization']} (Fee: ₹{d['consultation_fee']:.0f})"
                for i, d in enumerate(docs)
            ]
            state["active_flow"] = "BOOKING"
            state["booking_step"] = "SELECT_DOCTOR"
            return {
                "handled_by": "STATE_ENGINE",
                "intent": "BOOK_APPOINTMENT",
                "state": state,
                "reply_text": (
                    "Certainly! Which doctor or department would you like to consult?\n\n"
                    + "\n".join(doc_lines)
                ),
                "interactive": {
                    "type": "list",
                    "button_label": "Choose Doctor",
                    "body": "Please select a doctor to continue:",
                    "sections": [
                        {
                            "title": "Available Doctors",
                            "rows": [
                                {
                                    "id": f"doc:{d['id']}",
                                    "title": d["full_name"][:24],
                                    "description": f"{d['specialization'][:45]} • ₹{d['consultation_fee']:.0f}",
                                }
                                for d in docs
                            ],
                        }
                    ],
                },
            }

        # Step 4-6: Ask Date -> Show real-time available slots
        if step == "ASK_DATE" or not state.get("selected_date"):
            parsed_dt = cls.parse_date_from_text(user_text)
            if not parsed_dt:
                return {
                    "handled_by": "STATE_ENGINE",
                    "intent": "BOOK_APPOINTMENT",
                    "state": state,
                    "reply_text": "Please tell me your preferred date (for example: *Tomorrow*, *Monday*, or *2026-12-10*).",
                }
            state["selected_date"] = parsed_dt.isoformat()
            return cls._prompt_available_slots(db, clinic_id, state)

        # Step 6 -> Step 7: Select Slot
        if step == "SELECT_SLOT" or not state.get("selected_start_time"):
            parsed_tm = cls.parse_time_from_text(raw_input)
            if not parsed_tm and lower.isdigit():
                cached_slots = state.get("offered_slots") or []
                idx = int(lower) - 1
                if 0 <= idx < len(cached_slots):
                    parsed_tm = cls.parse_time_from_text(cached_slots[idx]["start_time"])
            if not parsed_tm:
                return cls._prompt_available_slots(db, clinic_id, state, prefix="Please pick one of the available times below:")

            # Verify selected slot against live CMS availability
            avail = AppointmentBookingService.get_available_slots(
                db, clinic_id, UUID(state["selected_doctor_id"]), date.fromisoformat(state["selected_date"])
            )
            chosen_slot = next((s for s in avail["slots"] if s["start_time"].startswith(parsed_tm.strftime("%H:%M"))), None)
            if not chosen_slot:
                return cls._prompt_available_slots(
                    db, clinic_id, state, prefix=f"That time slot ({parsed_tm.strftime('%H:%M')}) is not available. Please choose another open slot:"
                )

            state["selected_start_time"] = chosen_slot["start_time"]
            state["selected_display_time"] = chosen_slot["display_time"]

            # Pre-check if existing CMS patient already linked by sender phone
            existing_patient = AppointmentBookingService.find_patient_by_phone(db, clinic_id, contact.phone_number)
            if existing_patient:
                state["patient_name"] = existing_patient.full_name
                state["patient_phone"] = existing_patient.phone
                state["patient_age"] = existing_patient.age
                state["booking_step"] = "ASK_REASON_OR_CONFIRM"
                return cls._prompt_booking_confirmation(clinic_name, state, ask_reason=True)

            state["booking_step"] = "ASK_PATIENT_NAME"
            return {
                "handled_by": "STATE_ENGINE",
                "intent": "BOOK_APPOINTMENT",
                "state": state,
                "reply_text": f"Slot *{chosen_slot['display_time']}* selected! May I have the patient's *full name*?",
            }

        # Step 7: Gather Patient Details
        if step == "ASK_PATIENT_NAME":
            if len(user_text.strip()) < 2:
                return {
                    "handled_by": "STATE_ENGINE",
                    "intent": "BOOK_APPOINTMENT",
                    "state": state,
                    "reply_text": "Please provide the patient's full name (e.g. Amit Kumar).",
                }
            state["patient_name"] = user_text.strip()
            state["patient_phone"] = f"+{contact.phone_number}"
            state["booking_step"] = "ASK_AGE_AND_REASON"
            return {
                "handled_by": "STATE_ENGINE",
                "intent": "BOOK_APPOINTMENT",
                "state": state,
                "reply_text": (
                    f"Thank you, *{state['patient_name']}*! We'll use +{contact.phone_number} as your mobile number.\n"
                    "Please share the patient's *age* and brief *reason for consultation* (e.g., '28, Skin rash' or reply 'skip')."
                ),
            }

        if step == "ASK_AGE_AND_REASON":
            age_m = re.search(r"\b(\d{1,3})\b", user_text)
            if age_m:
                age_val = int(age_m.group(1))
                if 0 < age_val <= 115:
                    state["patient_age"] = age_val
            if lower not in ("skip", "none", "no"):
                reason_clean = re.sub(r"\b\d{1,3}\b", "", user_text).strip(" ,.-")
                if reason_clean:
                    state["reason"] = reason_clean
            state["booking_step"] = "CONFIRM"
            return cls._prompt_booking_confirmation(clinic_name, state, ask_reason=False)

        if step == "ASK_REASON_OR_CONFIRM":
            if lower in ("confirm_book", "confirm", "yes", "haan", "ha", "ok", "okay", "book it"):
                return cls._finalize_booking(db, clinic_id, clinic_name, contact, state)
            if lower not in ("skip", "no", "confirm"):
                state["reason"] = user_text.strip()
            state["booking_step"] = "CONFIRM"
            return cls._prompt_booking_confirmation(clinic_name, state, ask_reason=False)

        # Step 8-10: Confirm & Commit to CMS
        if step == "CONFIRM":
            if lower in ("confirm_book", "confirm", "yes", "haan", "ha", "ok", "okay", "done", "book"):
                return cls._finalize_booking(db, clinic_id, clinic_name, contact, state)
            return cls._prompt_booking_confirmation(clinic_name, state, ask_reason=False)

        return {
            "handled_by": "STATE_ENGINE",
            "intent": "BOOK_APPOINTMENT",
            "state": state,
            "reply_text": "Would you like me to confirm this appointment?",
        }

    @classmethod
    def _prompt_available_slots(cls, db: Session, clinic_id: UUID, state: Dict[str, Any], prefix: Optional[str] = None) -> Dict[str, Any]:
        doc_id = UUID(state["selected_doctor_id"])
        target_dt = date.fromisoformat(state["selected_date"])
        avail = AppointmentBookingService.get_available_slots(db, clinic_id, doc_id, target_dt)
        if not avail["available"] or not avail["slots"]:
            state["selected_date"] = None
            state["booking_step"] = "ASK_DATE"
            return {
                "handled_by": "STATE_ENGINE",
                "intent": "BOOK_APPOINTMENT",
                "state": state,
                "reply_text": f"⚠️ {avail.get('reason') or 'No slots open on that date.'}\nPlease choose a different date.",
            }

        offered = avail["slots"][:10]
        state["offered_slots"] = offered
        state["booking_step"] = "SELECT_SLOT"
        slot_preview = "  •  ".join(s["display_time"] for s in offered[:6])
        more_hint = f"\n_(+{len(offered) - 6} more times in Pick Time Slot below)_" if len(offered) > 6 else ""
        header = prefix or f"🗓️ Available slots for *{avail['doctor_name']}* on *{target_dt.strftime('%d %B %Y')}*:"
        return {
            "handled_by": "STATE_ENGINE",
            "intent": "BOOK_APPOINTMENT",
            "state": state,
            "reply_text": f"{header}\n\n{slot_preview}{more_hint}\n\nTap *Pick Time Slot* below or reply with your preferred time (e.g. 2:00 PM).",
            "interactive": {
                "type": "list",
                "button_label": "Pick Time Slot",
                "body": f"Select an open slot on {target_dt.strftime('%d %b')}:",
                "sections": [
                    {
                        "title": "Available Time Slots",
                        "rows": [
                            {
                                "id": f"slot:{s['start_time']}",
                                "title": s["display_time"][:24],
                                "description": f"{s['duration_minutes']} min consultation",
                            }
                            for s in offered
                        ],
                    }
                ],
            },
        }

    @classmethod
    def _prompt_booking_confirmation(cls, clinic_name: str, state: Dict[str, Any], ask_reason: bool = False) -> Dict[str, Any]:
        dt_disp = date.fromisoformat(state["selected_date"]).strftime("%d %B %Y")
        summary = (
            "📋 *Please confirm your appointment details:*\n\n"
            f"🩺 *Doctor:* {state.get('selected_doctor_name')}\n"
            f"🏷️ *Specialty:* {state.get('selected_doctor_spec', 'Dermatology')}\n"
            f"📅 *Date:* {dt_disp}\n"
            f"🕒 *Time:* {state.get('selected_display_time')}\n"
            f"👤 *Patient:* {state.get('patient_name')}\n"
            f"📱 *Mobile:* {state.get('patient_phone')}\n"
            f"💳 *Consultation Fee:* ₹{float(state.get('selected_doctor_fee') or 600):.0f}"
        )
        if state.get("reason"):
            summary += f"\n📝 *Reason:* {state['reason']}"
        if ask_reason:
            summary += "\n\nTap *Confirm Booking* below to confirm — or reply with your skin/hair concern first (e.g., *Acne checkup*)."
        return {
            "handled_by": "STATE_ENGINE",
            "intent": "BOOK_APPOINTMENT",
            "state": state,
            "reply_text": summary,
            "interactive": {
                "type": "buttons",
                "body": summary,
                "buttons": [
                    {"id": "confirm_book", "title": "Confirm Booking"},
                    {"id": "cancel_book", "title": "Cancel"},
                ],
            },
        }

    @classmethod
    def _finalize_booking(
        cls,
        db: Session,
        clinic_id: UUID,
        clinic_name: str,
        contact: WhatsAppContact,
        state: Dict[str, Any],
    ) -> Dict[str, Any]:
        try:
            patient, _ = AppointmentBookingService.find_or_create_patient(
                db=db,
                clinic_id=clinic_id,
                phone=state.get("patient_phone") or contact.phone_number,
                full_name=state.get("patient_name") or contact.whatsapp_name or "WhatsApp Patient",
                age=state.get("patient_age"),
                chief_complaint=state.get("reason"),
                referral_source="WhatsApp",
            )
            if not contact.patient_id:
                contact.patient_id = patient.id

            doc_id = UUID(state["selected_doctor_id"])
            doctor = db.query(Doctor).filter(Doctor.id == doc_id).first()
            target_dt = date.fromisoformat(state["selected_date"])
            start_tm = cls.parse_time_from_text(state["selected_start_time"])

            appt = AppointmentBookingService.book_appointment(
                db=db,
                clinic_id=clinic_id,
                patient_id=patient.id,
                doctor_id=doc_id,
                appointment_date=target_dt,
                start_time=start_tm,
                source="WHATSAPP",
                chief_complaint=state.get("reason"),
                enforce_schedule=True,
            )
            NotificationService.on_appointment_booked(db, appt, dispatch_now=False, already_dispatched=True)
            confirmation_msg = cls._build_confirmation_message(clinic_name, doctor, appt, patient.full_name)
            return {
                "handled_by": "STATE_ENGINE",
                "intent": "BOOK_APPOINTMENT",
                "state": {"unknown_count": 0, "last_booked_appointment": appt.appointment_number},
                "reply_text": confirmation_msg,
            }
        except BookingError as err:
            # Slot taken right before confirmation -> re-prompt slots cleanly!
            state["selected_start_time"] = None
            state["booking_step"] = "SELECT_SLOT"
            return cls._prompt_available_slots(db, clinic_id, state, prefix=f"⚠️ {err.message}\nLet's pick another available time slot:")

    @classmethod
    def _run_manage_appointment_state_machine(
        cls,
        db: Session,
        clinic_id: UUID,
        clinic_name: str,
        contact: WhatsAppContact,
        state: Dict[str, Any],
        raw_input: str,
        user_text: str,
        intent: str,
        lang: str,
        is_sandbox: bool = False,
    ) -> Dict[str, Any]:
        flow = state.get("active_flow")
        if not flow:
            flow = "CANCEL" if intent == "CANCEL_APPOINTMENT" else ("RESCHEDULE" if intent == "RESCHEDULE_APPOINTMENT" else "CHECK_APPOINTMENT")
            state["active_flow"] = flow

        cfg = db.query(WhatsAppAIConfig).filter(WhatsAppAIConfig.clinic_id == clinic_id).first()
        require_otp = cfg.require_otp_for_cancel_reschedule if cfg else True
        norm_sender = AppointmentBookingService.normalize_whatsapp_phone(contact.phone_number)

        # OTP check
        if require_otp and state.get("otp_verified_phone") != norm_sender:
            otp_digits = "".join(filter(str.isdigit, raw_input))
            if state.get("awaiting_otp") and len(otp_digits) == 6:
                v_res = PatientVerificationService.verify_otp(db, clinic_id, norm_sender, otp_digits, purpose=flow)
                if not v_res.get("verified"):
                    return {
                        "handled_by": "STATE_ENGINE",
                        "intent": intent,
                        "state": state,
                        "reply_text": f"❌ {v_res.get('error')} Please enter the 6-digit OTP.",
                    }
                state["otp_verified_phone"] = norm_sender
                state["awaiting_otp"] = False
            else:
                otp_res = PatientVerificationService.request_otp(db, clinic_id, norm_sender, purpose=flow, send_via_whatsapp=not is_sandbox)
                state["awaiting_otp"] = True
                # Only append dev_otp in explicit CMS ADMIN /simulate sandbox during development/test, never on live webhooks
                dev_hint = f"\n(Testing OTP: *{otp_res['dev_otp']}*)" if (is_sandbox and otp_res.get("dev_otp")) else ""
                return {
                    "handled_by": "STATE_ENGINE",
                    "intent": intent,
                    "state": state,
                    "reply_text": (
                        f"For your security, please enter the 6-digit OTP sent to +{norm_sender} to access or modify your appointment.{dev_hint}"
                    ),
                }

        # Verified -> retrieve upcoming appointments
        appts = AppointmentBookingService.get_patient_appointments(db, clinic_id, norm_sender, upcoming_only=True)
        if not appts:
            return {
                "handled_by": "STATE_ENGINE",
                "intent": intent,
                "state": {"otp_verified_phone": norm_sender},
                "reply_text": f"No upcoming active appointments found for +{norm_sender}. Would you like to book a new appointment?",
            }

        if flow == "CHECK_APPOINTMENT":
            lines = [
                f"• *{a['appointment_number']}* — {a['doctor_name']} on {a['appointment_date']} at {a['display_time']} ({a['status']})"
                for a in appts
            ]
            return {
                "handled_by": "STATE_ENGINE",
                "intent": "CHECK_APPOINTMENT",
                "state": {"otp_verified_phone": norm_sender},
                "reply_text": "Here are your upcoming appointments:\n\n" + "\n".join(lines),
            }

        target = appts[0]
        if len(appts) > 1 and not state.get("target_appt_id"):
            for a in appts:
                if a["appointment_number"].lower() in raw_input.lower():
                    target = a
                    break

        if flow == "CANCEL":
            cancelled = AppointmentBookingService.cancel_appointment(
                db=db,
                clinic_id=clinic_id,
                appointment_id=UUID(target["id"]),
                reason="Cancelled via WhatsApp self-service",
            )
            NotificationService.on_appointment_cancelled(db, cancelled, dispatch_now=False)
            return {
                "handled_by": "STATE_ENGINE",
                "intent": "CANCEL_APPOINTMENT",
                "state": {"otp_verified_phone": norm_sender},
                "reply_text": (
                    f"Your appointment *{cancelled.appointment_number}* with {target['doctor_name']} "
                    f"on {target['appointment_date']} has been cancelled. Reply BOOK anytime to reschedule."
                ),
            }

        if flow == "RESCHEDULE":
            new_dt = cls.parse_date_from_text(user_text) or (date.fromisoformat(state["reschedule_date"]) if state.get("reschedule_date") else None)
            new_tm = cls.parse_time_from_text(raw_input)
            if not new_dt:
                return {
                    "handled_by": "STATE_ENGINE",
                    "intent": "RESCHEDULE_APPOINTMENT",
                    "state": {**state, "target_appt_id": target["id"]},
                    "reply_text": f"Which new date would you like for appointment *{target['appointment_number']}* ({target['doctor_name']})?",
                }
            state["reschedule_date"] = new_dt.isoformat()
            if not new_tm:
                avail = AppointmentBookingService.get_available_slots(db, clinic_id, UUID(target["doctor_id"]), new_dt)
                if not avail["available"]:
                    return {
                        "handled_by": "STATE_ENGINE",
                        "intent": "RESCHEDULE_APPOINTMENT",
                        "state": state,
                        "reply_text": f"⚠️ {avail['reason']} Please choose another date.",
                    }
                slot_lines = [f"{i + 1}. {s['display_time']}" for i, s in enumerate(avail["slots"][:8])]
                return {
                    "handled_by": "STATE_ENGINE",
                    "intent": "RESCHEDULE_APPOINTMENT",
                    "state": state,
                    "reply_text": f"Available slots on *{new_dt.strftime('%d %B %Y')}*:\n\n" + "\n".join(slot_lines) + "\n\nReply with your preferred time.",
                }
            try:
                updated = AppointmentBookingService.reschedule_appointment(
                    db=db,
                    clinic_id=clinic_id,
                    appointment_id=UUID(target["id"]),
                    new_date=new_dt,
                    new_start_time=new_tm,
                    reason="Rescheduled via WhatsApp",
                )
                NotificationService.on_appointment_rescheduled(db, updated, dispatch_now=False)
                disp_tm = datetime.combine(updated.appointment_date, updated.start_time).strftime("%I:%M %p").lstrip("0")
                return {
                    "handled_by": "STATE_ENGINE",
                    "intent": "RESCHEDULE_APPOINTMENT",
                    "state": {"otp_verified_phone": norm_sender},
                    "reply_text": (
                        f"✅ Appointment *{updated.appointment_number}* successfully rescheduled to "
                        f"*{updated.appointment_date.strftime('%d %B %Y')}* at *{disp_tm}*."
                    ),
                }
            except BookingError as e:
                return {
                    "handled_by": "STATE_ENGINE",
                    "intent": "RESCHEDULE_APPOINTMENT",
                    "state": state,
                    "reply_text": f"⚠️ {e.message} Please pick a different time slot.",
                }

        return {"handled_by": "STATE_ENGINE", "intent": intent, "state": state, "reply_text": "How can I assist you?"}

    @classmethod
    def _deterministic_fallback(
        cls,
        db: Session,
        clinic_id: UUID,
        clinic_name: str,
        conversation: WhatsAppConversation,
        contact: WhatsAppContact,
        user_text: str,
        intent: str,
        lang: str,
    ) -> Dict[str, Any]:
        faq_res = FAQService.answer_query(db, clinic_id, user_text)
        if faq_res.get("found"):
            conversation.current_intent = intent if intent != "UNKNOWN" else "FAQ"
            state = dict(conversation.conversation_state or {})
            state["unknown_count"] = 0
            conversation.conversation_state = state
            db.commit()
            return {"handled_by": "FAQ_FALLBACK", "intent": conversation.current_intent, "reply_text": faq_res["answer"]}

        # Unknown query -> track count and trigger human handover automatically if configured
        state = dict(conversation.conversation_state or {})
        unknown_count = int(state.get("unknown_count") or 0) + 1
        state["unknown_count"] = unknown_count
        conversation.conversation_state = state
        conversation.current_intent = "UNKNOWN"

        cfg = db.query(WhatsAppAIConfig).filter(WhatsAppAIConfig.clinic_id == clinic_id).first()
        auto_handover = cfg.auto_handover_on_unknown if cfg else True
        threshold = cfg.unknown_threshold if cfg else 2

        if auto_handover and unknown_count >= threshold:
            HumanHandoverService.trigger_handover(
                db=db,
                clinic_id=clinic_id,
                conversation=conversation,
                reason=f"Unresolved query after {unknown_count} attempts: {user_text[:100]}",
                is_emergency=False,
                notify_reply_text=(
                    "I want to make sure you get accurate help with that. "
                    "I've notified our clinic receptionist, and they will respond to you shortly."
                ),
            )
            return {
                "handled_by": "HANDOVER_AUTO",
                "intent": "UNKNOWN",
                "already_dispatched": True,
                "reply_text": "I've notified our clinic receptionist to help you personally.",
            }

        db.commit()
        return {
            "handled_by": "FALLBACK",
            "intent": "UNKNOWN",
            "reply_text": (
                f"I'm not fully sure I understood that, or it may need our front desk's help.\n"
                "You can ask me to *book an appointment*, check *doctor availability*, *fees*, *clinic timings*, *location*, or reply *talk to receptionist*."
            ),
            "interactive": {
                "type": "buttons",
                "body": "How would you like to proceed?",
                "buttons": [
                    {"id": "menu_book", "title": "Book Appointment"},
                    {"id": "menu_doctors", "title": "Available Doctors"},
                    {"id": "menu_human", "title": "Talk to Receptionist"},
                ],
            },
        }
