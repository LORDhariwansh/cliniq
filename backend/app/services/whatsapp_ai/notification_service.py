import os
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Dict, List, Optional
from uuid import UUID

from sqlalchemy.orm import Session

from app.core.audit import log_audit_event
from app.models.appointment import Appointment
from app.models.clinic import Clinic, Doctor
from app.models.consultation import Encounter
from app.models.notification import NotificationJob, PatientCommunicationConsent
from app.models.patient import Patient
from app.models.prescription import Prescription
from app.models.whatsapp_ai import (
    WhatsAppAIConfig,
    WhatsAppContact,
    WhatsAppConversation,
    WhatsAppMessage,
    WhatsAppMessageTemplate,
)
from app.services.pdf_generator import generate_prescription_pdf
from app.services.whatsapp_ai.appointment_booking_service import AppointmentBookingService
from app.services.whatsapp_ai.whatsapp_cloud_api_service import WhatsAppCloudAPIService


class NotificationService:
    """Handles event-driven notifications, 24h/2h appointment reminders, follow-ups, opt-outs & 24h WhatsApp window."""

    DEFAULT_MESSAGE_TEMPLATES = [
        {
            "template_name": "appointment_confirmation_v1",
            "template_type": "BOOKING_CONFIRMATION",
            "language": "en",
            "variables": ["patient_name", "doctor_name", "specialization", "appointment_date", "appointment_time", "appointment_number", "clinic_name"],
            "template_content": (
                "Your appointment has been successfully booked!\n\n"
                "Doctor: {{doctor_name}}\n"
                "Department: {{specialization}}\n"
                "Date: {{appointment_date}}\n"
                "Time: {{appointment_time}}\n"
                "Patient: {{patient_name}}\n\n"
                "Appointment ID: {{appointment_number}}\n\n"
                "Thank you for choosing {{clinic_name}}."
            ),
        },
        {
            "template_name": "appointment_reminder_24h",
            "template_type": "REMINDER_24H",
            "language": "en",
            "variables": ["patient_name", "doctor_name", "appointment_date", "appointment_time", "clinic_name"],
            "template_content": (
                "Hello {{patient_name}}, this is a 24-hour reminder for your appointment with {{doctor_name}} "
                "on {{appointment_date}} at {{appointment_time}} at {{clinic_name}}. Reply RESCHEDULE or CANCEL if needed."
            ),
        },
        {
            "template_name": "appointment_reminder_2h",
            "template_type": "REMINDER_2H",
            "language": "en",
            "variables": ["patient_name", "doctor_name", "appointment_time", "clinic_name"],
            "template_content": (
                "Reminder: Your consultation with {{doctor_name}} at {{clinic_name}} is in 2 hours at {{appointment_time}}. "
                "Please arrive 10 minutes early."
            ),
        },
        {
            "template_name": "appointment_rescheduled_v1",
            "template_type": "RESCHEDULED",
            "language": "en",
            "variables": ["patient_name", "doctor_name", "appointment_date", "appointment_time", "appointment_number", "clinic_name"],
            "template_content": (
                "Hello {{patient_name}}, your appointment ({{appointment_number}}) with {{doctor_name}} "
                "has been rescheduled to {{appointment_date}} at {{appointment_time}} at {{clinic_name}}."
            ),
        },
        {
            "template_name": "appointment_cancelled_v1",
            "template_type": "CANCELLED",
            "language": "en",
            "variables": ["patient_name", "doctor_name", "appointment_date", "appointment_number", "clinic_name"],
            "template_content": (
                "Hello {{patient_name}}, your appointment ({{appointment_number}}) with {{doctor_name}} "
                "on {{appointment_date}} at {{clinic_name}} has been cancelled. Reply BOOK anytime to schedule a new slot."
            ),
        },
        {
            "template_name": "followup_reminder_v1",
            "template_type": "FOLLOW_UP",
            "language": "en",
            "variables": ["patient_name", "doctor_name", "followup_date", "clinic_name"],
            "template_content": (
                "Hello {{patient_name}}, your dermatology follow-up with {{doctor_name}} at {{clinic_name}} "
                "is due on {{followup_date}}. Reply BOOK to pick a convenient slot."
            ),
        },
        {
            "template_name": "clinic_announcement_v1",
            "template_type": "ANNOUNCEMENT",
            "language": "en",
            "variables": ["clinic_name", "message"],
            "template_content": "📢 {{clinic_name}} Update:\n\n{{message}}\n\nReply STOP to opt out of announcements.",
        },
    ]

    @classmethod
    def ensure_default_templates(cls, db: Session, clinic_id: UUID) -> None:
        existing = (
            db.query(WhatsAppMessageTemplate)
            .filter(WhatsAppMessageTemplate.clinic_id == clinic_id, WhatsAppMessageTemplate.is_deleted == False)
            .count()
        )
        if existing > 0:
            return
        for item in cls.DEFAULT_MESSAGE_TEMPLATES:
            db.add(
                WhatsAppMessageTemplate(
                    clinic_id=clinic_id,
                    template_name=item["template_name"],
                    template_type=item["template_type"],
                    language=item["language"],
                    template_content=item["template_content"],
                    variables=item["variables"],
                    is_active=True,
                )
            )
        db.commit()

    @classmethod
    def render_template(cls, db: Session, clinic_id: UUID, template_type: str, context: Dict[str, Any]) -> Dict[str, str]:
        cls.ensure_default_templates(db, clinic_id)
        tmpl = (
            db.query(WhatsAppMessageTemplate)
            .filter(
                WhatsAppMessageTemplate.clinic_id == clinic_id,
                WhatsAppMessageTemplate.template_type == template_type,
                WhatsAppMessageTemplate.is_active == True,
                WhatsAppMessageTemplate.is_deleted == False,
            )
            .first()
        )
        raw = tmpl.template_content if tmpl else ""
        name = tmpl.template_name if tmpl else template_type.lower()
        rendered = raw
        for k, v in context.items():
            rendered = rendered.replace(f"{{{{{k}}}}}", str(v or ""))
        return {"template_name": name, "rendered_message": rendered}

    @classmethod
    def is_patient_opted_in(
        cls, db: Session, clinic_id: UUID, phone: str, patient_id: Optional[UUID] = None, is_essential: bool = True
    ) -> bool:
        """Checks PatientCommunicationConsent and WhatsAppContact opt-out state."""
        norm_phone = AppointmentBookingService.normalize_whatsapp_phone(phone)
        contact = (
            db.query(WhatsAppContact)
            .filter(
                WhatsAppContact.clinic_id == clinic_id,
                WhatsAppContact.phone_number == norm_phone,
                WhatsAppContact.is_deleted == False,
            )
            .first()
        )
        if contact and contact.consent_status == "OPTED_OUT":
            return False

        if patient_id:
            consent = (
                db.query(PatientCommunicationConsent)
                .filter(
                    PatientCommunicationConsent.clinic_id == clinic_id,
                    PatientCommunicationConsent.patient_id == patient_id,
                )
                .first()
            )
            if consent:
                if not consent.whatsapp_opt_in:
                    return False
                if not is_essential and not consent.promotional_opt_in:
                    return False
        return True

    @classmethod
    def is_within_24h_service_window(cls, db: Session, clinic_id: UUID, phone: str) -> bool:
        norm_phone = AppointmentBookingService.normalize_whatsapp_phone(phone)
        contact = (
            db.query(WhatsAppContact)
            .filter(
                WhatsAppContact.clinic_id == clinic_id,
                WhatsAppContact.phone_number == norm_phone,
                WhatsAppContact.is_deleted == False,
            )
            .first()
        )
        if not contact or not contact.last_inbound_at:
            return False
        last_in = contact.last_inbound_at
        if last_in.tzinfo is None:
            last_in = last_in.replace(tzinfo=timezone.utc)
        return (datetime.now(timezone.utc) - last_in) <= timedelta(hours=24)

    @classmethod
    def _record_outbound_conversation_message(
        cls,
        db: Session,
        clinic_id: UUID,
        phone: str,
        patient_id: Optional[UUID],
        text_body: str,
        provider_message_id: Optional[str],
        delivery_status: str,
        message_type: str = "template",
    ) -> None:
        norm_phone = AppointmentBookingService.normalize_whatsapp_phone(phone)
        contact = (
            db.query(WhatsAppContact)
            .filter(WhatsAppContact.clinic_id == clinic_id, WhatsAppContact.phone_number == norm_phone)
            .first()
        )
        if not contact:
            contact = WhatsAppContact(
                clinic_id=clinic_id,
                patient_id=patient_id,
                phone_number=norm_phone,
                consent_status="OPTED_IN",
            )
            db.add(contact)
            db.flush()

        conv = (
            db.query(WhatsAppConversation)
            .filter(WhatsAppConversation.clinic_id == clinic_id, WhatsAppConversation.contact_id == contact.id)
            .order_by(WhatsAppConversation.created_at.desc())
            .first()
        )
        if not conv:
            conv = WhatsAppConversation(
                clinic_id=clinic_id,
                contact_id=contact.id,
                status="OPEN",
                ai_enabled=True,
                last_message_at=datetime.now(timezone.utc),
            )
            db.add(conv)
            db.flush()

        db.add(
            WhatsAppMessage(
                clinic_id=clinic_id,
                conversation_id=conv.id,
                whatsapp_message_id=provider_message_id,
                direction="OUTBOUND",
                sender_type="SYSTEM",
                message_type=message_type,
                message_content=text_body,
                delivery_status=delivery_status,
            )
        )
        conv.last_message_at = datetime.now(timezone.utc)

    @classmethod
    def dispatch_notification_job(cls, db: Session, job: NotificationJob) -> bool:
        """Executes a single NotificationJob respecting opt-out and 24h WhatsApp customer service window."""
        is_essential = job.event_type in (
            "APPOINTMENT_BOOKED",
            "APPOINTMENT_RESCHEDULED",
            "APPOINTMENT_CANCELLED",
            "PRESCRIPTION_READY",
        )
        if not cls.is_patient_opted_in(db, job.clinic_id, job.recipient_phone, job.patient_id, is_essential=is_essential):
            job.status = "SKIPPED_OPT_OUT"
            job.last_error = "Patient opted out of non-essential notifications"
            db.commit()
            return False

        api = WhatsAppCloudAPIService.for_clinic(db, job.clinic_id)
        in_window = cls.is_within_24h_service_window(db, job.clinic_id, job.recipient_phone)
        body_text = job.rendered_message or f"Notification from Ponytail Clinic: {job.event_type}"

        if in_window or job.template_name == "ad_hoc_text":
            res = api.send_text_message(job.recipient_phone, body_text)
        else:
            # Outside 24h window: try official Meta template first, fall back to text if sandbox/local
            params = list((job.template_params or {}).values()) if isinstance(job.template_params, dict) else []
            res = api.send_template_message(
                job.recipient_phone,
                template_name=job.template_name,
                language_code="en",
                body_params=[str(p) for p in params] if params else None,
            )
            if not res.get("success") and res.get("http_code") in (400, 404):
                # Template might not be registered in Meta sandbox yet; attempt fallback text/audit cleanly
                res = api.send_text_message(job.recipient_phone, body_text)

        if res.get("success"):
            job.status = "SENT"
            job.sent_at = datetime.now(timezone.utc)
            job.provider_message_id = res.get("provider_message_id")
            job.last_error = None
            cls._record_outbound_conversation_message(
                db,
                job.clinic_id,
                job.recipient_phone,
                job.patient_id,
                body_text,
                job.provider_message_id,
                "SENT",
                message_type="text" if in_window else "template",
            )
            db.commit()
            return True

        job.retry_count += 1
        job.last_error = res.get("error")
        job.status = "FAILED" if job.retry_count >= job.max_retries else "PENDING"
        db.commit()
        return False

    @classmethod
    def _build_appt_context(cls, db: Session, appt: Appointment) -> Dict[str, Any]:
        clinic = db.query(Clinic).filter(Clinic.id == appt.clinic_id).first()
        patient = db.query(Patient).filter(Patient.id == appt.patient_id).first()
        doctor = db.query(Doctor).filter(Doctor.id == appt.doctor_id).first()
        return {
            "clinic_name": clinic.name if clinic else "Ponytail Dermatology Clinic",
            "patient_name": patient.full_name if patient else "Patient",
            "patient_phone": patient.phone if patient else "",
            "doctor_name": doctor.full_name if doctor else "Doctor",
            "specialization": doctor.specialization if doctor else "Dermatology",
            "appointment_date": appt.appointment_date.strftime("%d %B %Y"),
            "appointment_time": datetime.combine(appt.appointment_date, appt.start_time).strftime("%I:%M %p").lstrip("0"),
            "appointment_number": appt.appointment_number,
        }

    @classmethod
    def on_appointment_booked(
        cls,
        db: Session,
        appt: Appointment,
        dispatch_now: bool = True,
        already_dispatched: bool = False,
    ) -> Optional[NotificationJob]:
        ctx = cls._build_appt_context(db, appt)
        if not ctx["patient_phone"]:
            return None

        rendered = cls.render_template(db, appt.clinic_id, "BOOKING_CONFIRMATION", ctx)
        job = NotificationJob(
            clinic_id=appt.clinic_id,
            patient_id=appt.patient_id,
            appointment_id=appt.id,
            channel="WHATSAPP",
            event_type="APPOINTMENT_BOOKED",
            recipient_phone=ctx["patient_phone"],
            template_name=rendered["template_name"],
            template_params=ctx,
            rendered_message=rendered["rendered_message"],
            status="SENT" if already_dispatched else "PENDING",
            sent_at=datetime.now(timezone.utc) if already_dispatched else None,
            dedup_key=f"booked_{appt.id}",
        )
        existing = db.query(NotificationJob).filter(NotificationJob.dedup_key == job.dedup_key).first()
        if not existing:
            db.add(job)
            db.commit()
            db.refresh(job)
            if dispatch_now and not already_dispatched:
                cls.dispatch_notification_job(db, job)
        else:
            job = existing

        # Schedule 24h and 2h reminders
        cls.schedule_appointment_reminders(db, appt, ctx)
        return job

    @classmethod
    def schedule_appointment_reminders(cls, db: Session, appt: Appointment, ctx: Optional[Dict[str, Any]] = None) -> None:
        cfg = db.query(WhatsAppAIConfig).filter(WhatsAppAIConfig.clinic_id == appt.clinic_id).first()
        rem_24_enabled = cfg.reminder_24h_enabled if cfg else True
        rem_2_enabled = cfg.reminder_2h_enabled if cfg else True

        ctx = ctx or cls._build_appt_context(db, appt)
        if not ctx["patient_phone"]:
            return

        appt_dt = datetime.combine(appt.appointment_date, appt.start_time).replace(tzinfo=timezone.utc)
        now = datetime.now(timezone.utc)

        if rem_24_enabled:
            run_at_24 = appt_dt - timedelta(hours=24)
            if run_at_24 > now:
                dedup_24 = f"rem_24h_{appt.id}_{appt.appointment_date}_{appt.start_time}"
                if not db.query(NotificationJob).filter(NotificationJob.dedup_key == dedup_24).first():
                    tpl_24 = cls.render_template(db, appt.clinic_id, "REMINDER_24H", ctx)
                    db.add(
                        NotificationJob(
                            clinic_id=appt.clinic_id,
                            patient_id=appt.patient_id,
                            appointment_id=appt.id,
                            channel="WHATSAPP",
                            event_type="APPOINTMENT_REMINDER_24H",
                            recipient_phone=ctx["patient_phone"],
                            template_name=tpl_24["template_name"],
                            template_params=ctx,
                            rendered_message=tpl_24["rendered_message"],
                            status="PENDING",
                            scheduled_for=run_at_24,
                            dedup_key=dedup_24,
                        )
                    )

        if rem_2_enabled:
            run_at_2 = appt_dt - timedelta(hours=2)
            if run_at_2 > now:
                dedup_2 = f"rem_2h_{appt.id}_{appt.appointment_date}_{appt.start_time}"
                if not db.query(NotificationJob).filter(NotificationJob.dedup_key == dedup_2).first():
                    tpl_2 = cls.render_template(db, appt.clinic_id, "REMINDER_2H", ctx)
                    db.add(
                        NotificationJob(
                            clinic_id=appt.clinic_id,
                            patient_id=appt.patient_id,
                            appointment_id=appt.id,
                            channel="WHATSAPP",
                            event_type="APPOINTMENT_REMINDER_2H",
                            recipient_phone=ctx["patient_phone"],
                            template_name=tpl_2["template_name"],
                            template_params=ctx,
                            rendered_message=tpl_2["rendered_message"],
                            status="PENDING",
                            scheduled_for=run_at_2,
                            dedup_key=dedup_2,
                        )
                    )
        db.commit()

    @classmethod
    def on_appointment_rescheduled(cls, db: Session, appt: Appointment, dispatch_now: bool = True) -> Optional[NotificationJob]:
        # Cancel stale pending reminders for old slot
        db.query(NotificationJob).filter(
            NotificationJob.appointment_id == appt.id,
            NotificationJob.event_type.in_(["APPOINTMENT_REMINDER_24H", "APPOINTMENT_REMINDER_2H"]),
            NotificationJob.status == "PENDING",
        ).update({"status": "CANCELLED"})

        ctx = cls._build_appt_context(db, appt)
        if not ctx["patient_phone"]:
            return None
        rendered = cls.render_template(db, appt.clinic_id, "RESCHEDULED", ctx)
        job = NotificationJob(
            clinic_id=appt.clinic_id,
            patient_id=appt.patient_id,
            appointment_id=appt.id,
            channel="WHATSAPP",
            event_type="APPOINTMENT_RESCHEDULED",
            recipient_phone=ctx["patient_phone"],
            template_name=rendered["template_name"],
            template_params=ctx,
            rendered_message=rendered["rendered_message"],
            status="PENDING",
        )
        db.add(job)
        db.commit()
        db.refresh(job)
        if dispatch_now:
            cls.dispatch_notification_job(db, job)
        cls.schedule_appointment_reminders(db, appt, ctx)
        return job

    @classmethod
    def on_appointment_cancelled(cls, db: Session, appt: Appointment, dispatch_now: bool = True) -> Optional[NotificationJob]:
        ctx = cls._build_appt_context(db, appt)
        if not ctx["patient_phone"]:
            return None
        rendered = cls.render_template(db, appt.clinic_id, "CANCELLED", ctx)
        job = NotificationJob(
            clinic_id=appt.clinic_id,
            patient_id=appt.patient_id,
            appointment_id=appt.id,
            channel="WHATSAPP",
            event_type="APPOINTMENT_CANCELLED",
            recipient_phone=ctx["patient_phone"],
            template_name=rendered["template_name"],
            template_params=ctx,
            rendered_message=rendered["rendered_message"],
            status="PENDING",
        )
        db.add(job)
        db.commit()
        db.refresh(job)
        if dispatch_now:
            cls.dispatch_notification_job(db, job)
        return job

    @classmethod
    def process_due_notifications(cls, db: Session, clinic_id: Optional[UUID] = None) -> Dict[str, int]:
        """Background worker pass: queues due follow-up reminders and dispatches due PENDING notification jobs."""
        now = datetime.now(timezone.utc)
        today = date.today()

        # 1. Enqueue follow-up reminders due today or tomorrow
        enc_query = db.query(Encounter).filter(
            Encounter.follow_up_date.isnot(None),
            Encounter.follow_up_date >= today,
            Encounter.follow_up_date <= today + timedelta(days=1),
            Encounter.is_deleted == False,
        )
        if clinic_id:
            enc_query = enc_query.filter(Encounter.clinic_id == clinic_id)

        for enc in enc_query.limit(50).all():
            dedup = f"followup_{enc.id}_{enc.follow_up_date}"
            if db.query(NotificationJob).filter(NotificationJob.dedup_key == dedup).first():
                continue
            patient = db.query(Patient).filter(Patient.id == enc.patient_id).first()
            doctor = db.query(Doctor).filter(Doctor.id == enc.doctor_id).first()
            clinic = db.query(Clinic).filter(Clinic.id == enc.clinic_id).first()
            if not patient or not patient.phone:
                continue
            ctx = {
                "patient_name": patient.full_name,
                "doctor_name": doctor.full_name if doctor else "Doctor",
                "followup_date": enc.follow_up_date.strftime("%d %B %Y"),
                "clinic_name": clinic.name if clinic else "Clinic",
            }
            tpl = cls.render_template(db, enc.clinic_id, "FOLLOW_UP", ctx)
            db.add(
                NotificationJob(
                    clinic_id=enc.clinic_id,
                    patient_id=patient.id,
                    channel="WHATSAPP",
                    event_type="FOLLOW_UP_REMINDER",
                    recipient_phone=patient.phone,
                    template_name=tpl["template_name"],
                    template_params=ctx,
                    rendered_message=tpl["rendered_message"],
                    status="PENDING",
                    scheduled_for=now,
                    dedup_key=dedup,
                )
            )
        db.commit()

        # 2. Dispatch due pending jobs
        job_query = db.query(NotificationJob).filter(
            NotificationJob.status == "PENDING",
            NotificationJob.retry_count < NotificationJob.max_retries,
            NotificationJob.is_deleted == False,
            (NotificationJob.scheduled_for.is_(None) | (NotificationJob.scheduled_for <= now)),
        )
        if clinic_id:
            job_query = job_query.filter(NotificationJob.clinic_id == clinic_id)

        due_jobs = job_query.order_by(NotificationJob.created_at.asc()).limit(50).all()
        sent = 0
        failed = 0
        for j in due_jobs:
            if cls.dispatch_notification_job(db, j):
                sent += 1
            else:
                failed += 1
        return {"processed": len(due_jobs), "sent": sent, "failed_or_skipped": failed}

    @classmethod
    def send_clinic_announcement(
        cls, db: Session, clinic_id: UUID, message_text: str, user_id: Optional[UUID] = None
    ) -> Dict[str, Any]:
        clinic = db.query(Clinic).filter(Clinic.id == clinic_id).first()
        clinic_name = clinic.name if clinic else "Clinic"
        contacts = (
            db.query(WhatsAppContact)
            .filter(
                WhatsAppContact.clinic_id == clinic_id,
                WhatsAppContact.consent_status == "OPTED_IN",
                WhatsAppContact.is_deleted == False,
            )
            .all()
        )
        rendered = cls.render_template(db, clinic_id, "ANNOUNCEMENT", {"clinic_name": clinic_name, "message": message_text})
        queued = 0
        for c in contacts:
            if not cls.is_patient_opted_in(db, clinic_id, c.phone_number, c.patient_id, is_essential=False):
                continue
            job = NotificationJob(
                clinic_id=clinic_id,
                patient_id=c.patient_id,
                channel="WHATSAPP",
                event_type="CLINIC_ANNOUNCEMENT",
                recipient_phone=c.phone_number,
                template_name=rendered["template_name"],
                template_params={"clinic_name": clinic_name, "message": message_text},
                rendered_message=rendered["rendered_message"],
                status="PENDING",
            )
            db.add(job)
            db.flush()
            cls.dispatch_notification_job(db, job)
            queued += 1

        log_audit_event(
            db=db,
            clinic_id=clinic_id,
            user_id=user_id,
            action="ANNOUNCEMENT_SENT",
            entity_type="NotificationJob",
            details=f"Dispatched clinic announcement to {queued} opted-in contacts",
        )
        return {"recipients_targeted": queued, "message": rendered["rendered_message"]}

    @classmethod
    def send_prescription_pdf(
        cls,
        db: Session,
        clinic_id: UUID,
        prescription_id: UUID,
        user_id: Optional[UUID] = None,
    ) -> Dict[str, Any]:
        """Generates (if needed), uploads, and dispatches a prescription PDF via WhatsApp Cloud API."""
        rx = (
            db.query(Prescription)
            .filter(
                Prescription.id == prescription_id,
                Prescription.clinic_id == clinic_id,
                Prescription.is_deleted == False,
            )
            .first()
        )
        if not rx:
            return {"found": False, "success": False, "error": "Prescription not found"}

        patient = db.query(Patient).filter(Patient.id == rx.patient_id).first()
        doctor = db.query(Doctor).filter(Doctor.id == rx.doctor_id).first()
        clinic = db.query(Clinic).filter(Clinic.id == clinic_id).first()

        if not patient or not patient.phone:
            return {"found": True, "success": False, "error": "Patient has no WhatsApp phone number"}

        if not cls.is_patient_opted_in(db, clinic_id, patient.phone, patient.id, is_essential=True):
            return {"found": True, "success": False, "error": "Patient opted out of WhatsApp messages"}

        pdf_path = rx.pdf_path
        if not pdf_path or not os.path.exists(pdf_path):
            rx_dict = {
                "clinic_name": clinic.name if clinic else "Ponytail Dermatology Clinic",
                "clinic_address": clinic.address if clinic else "",
                "clinic_phone": clinic.phone if clinic else "",
                "clinic_email": clinic.email if clinic else "",
                "prescription_number": rx.prescription_number,
                "prescription_date": rx.prescription_date.strftime("%d %B %Y") if rx.prescription_date else "",
                "doctor_name": doctor.full_name if doctor else "Doctor",
                "doctor_registration": getattr(doctor, "registration_number", "") or "",
                "doctor_qualifications": getattr(doctor, "qualification", "") or getattr(doctor, "specialization", ""),
                "patient_name": patient.full_name,
                "patient_number": patient.patient_id,
                "patient_age": str(patient.age or ""),
                "patient_gender": patient.gender or "",
                "diagnosis_summary": rx.diagnosis_summary or "",
                "general_advice": rx.general_advice or "",
                "investigations_advised": rx.investigations_advised or "",
                "follow_up_days": rx.follow_up_days,
                "items": [
                    {
                        "medicine_name": item.medicine_name,
                        "brand_name": item.brand_name,
                        "dosage_form": item.dosage_form,
                        "strength": item.strength,
                        "frequency": item.frequency,
                        "timing": item.timing,
                        "duration": item.duration,
                        "quantity": item.quantity,
                        "instructions": item.instructions,
                    }
                    for item in (rx.items or [])
                ],
            }
            pdf_path = generate_prescription_pdf(rx_dict, f"{rx.prescription_number}.pdf")
            rx.pdf_path = pdf_path
            db.commit()

        clinic_name = clinic.name if clinic else "Ponytail Dermatology Clinic"
        doctor_name = doctor.full_name if doctor else "Doctor"
        caption = (
            f"Dear {patient.full_name}, here is your digital prescription ({rx.prescription_number}) "
            f"from {doctor_name} at {clinic_name}."
        )

        job = NotificationJob(
            clinic_id=clinic_id,
            patient_id=patient.id,
            channel="WHATSAPP",
            event_type="PRESCRIPTION_READY",
            recipient_phone=patient.phone,
            template_name="prescription_ready_v1",
            template_params={"prescription_number": rx.prescription_number, "pdf_path": pdf_path},
            rendered_message=caption,
            status="PENDING",
        )
        db.add(job)
        db.flush()

        api = WhatsAppCloudAPIService.for_clinic(db, clinic_id)
        upload_res = api.upload_media(pdf_path, mime_type="application/pdf")
        if upload_res.get("success") and upload_res.get("media_id"):
            send_res = api.send_document_message(
                to_phone=patient.phone,
                document_ref=upload_res["media_id"],
                filename=f"{rx.prescription_number}.pdf",
                caption=caption,
                is_media_id=True,
            )
            if send_res.get("success"):
                job.status = "SENT"
                job.sent_at = datetime.now(timezone.utc)
                job.provider_message_id = send_res.get("provider_message_id")
                cls._record_outbound_conversation_message(
                    db=db,
                    clinic_id=clinic_id,
                    phone=patient.phone,
                    patient_id=patient.id,
                    text_body=f"[PDF Document: {rx.prescription_number}.pdf] {caption}",
                    provider_message_id=job.provider_message_id,
                    delivery_status="SENT",
                    message_type="document",
                )
                log_audit_event(
                    db=db,
                    clinic_id=clinic_id,
                    user_id=user_id,
                    action="WHATSAPP_PRESCRIPTION_SENT",
                    entity_type="Prescription",
                    entity_id=rx.id,
                    details=f"Delivered {rx.prescription_number}.pdf to {patient.phone}",
                )
                db.commit()
                return {
                    "found": True,
                    "success": True,
                    "job_id": str(job.id),
                    "pdf_path": pdf_path,
                    "media_id": upload_res["media_id"],
                    "provider_message_id": job.provider_message_id,
                }
            error_msg = send_res.get("error") or "Document send failed"
        else:
            error_msg = upload_res.get("error") or "Media upload failed"

        job.retry_count += 1
        job.last_error = error_msg
        job.status = "PENDING" if "not configured" in error_msg.lower() else "FAILED"
        db.commit()
        return {
            "found": True,
            "success": False,
            "queued": job.status == "PENDING",
            "job_id": str(job.id),
            "pdf_path": pdf_path,
            "error": error_msg,
        }
