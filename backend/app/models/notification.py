import uuid
from sqlalchemy import Column, String, Integer, Float, Date, DateTime, Boolean, ForeignKey, Text, JSON
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship
from datetime import datetime
from app.core.database import BaseModel


class NotificationJob(BaseModel):
    __tablename__ = "notification_jobs"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    patient_id = Column(UUID(as_uuid=True), ForeignKey("patients.id", ondelete="CASCADE"), nullable=True, index=True)
    appointment_id = Column(UUID(as_uuid=True), ForeignKey("appointments.id", ondelete="SET NULL"), nullable=True, index=True)
    channel = Column(String(20), default="WHATSAPP", nullable=False)  # WHATSAPP, SMS
    event_type = Column(String(50), nullable=False, index=True)  # APPOINTMENT_BOOKED, APPOINTMENT_REMINDER_24H, APPOINTMENT_REMINDER_2H, APPOINTMENT_RESCHEDULED, APPOINTMENT_CANCELLED, FOLLOW_UP_REMINDER, CLINIC_ANNOUNCEMENT
    recipient_phone = Column(String(50), nullable=False)
    template_name = Column(String(100), nullable=False)
    template_params = Column(JSON, default=dict)
    rendered_message = Column(Text, nullable=True)
    status = Column(String(20), default="PENDING", nullable=False, index=True)  # PENDING, SENT, DELIVERED, READ, FAILED, SKIPPED_OPT_OUT
    retry_count = Column(Integer, default=0, nullable=False)
    max_retries = Column(Integer, default=3, nullable=False)
    last_error = Column(Text, nullable=True)
    provider_message_id = Column(String(100), nullable=True, index=True)
    scheduled_for = Column(DateTime(timezone=True), nullable=True, index=True)
    dedup_key = Column(String(150), unique=True, nullable=True, index=True)
    sent_at = Column(DateTime, nullable=True)
    delivered_at = Column(DateTime, nullable=True)

    patient = relationship("Patient")


class WhatsAppTemplate(BaseModel):
    __tablename__ = "whatsapp_templates"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    template_name = Column(String(100), nullable=False, index=True)  # e.g., appointment_confirmation
    category = Column(String(50), default="UTILITY", nullable=False)  # UTILITY, MARKETING
    language = Column(String(20), default="en", nullable=False)
    body_text = Column(Text, nullable=False)
    header_type = Column(String(20), default="TEXT", nullable=True)  # TEXT, IMAGE, DOCUMENT
    status = Column(String(20), default="APPROVED", nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)


class PatientCommunicationConsent(BaseModel):
    __tablename__ = "patient_communication_consents"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    patient_id = Column(UUID(as_uuid=True), ForeignKey("patients.id", ondelete="CASCADE"), nullable=False, unique=True, index=True)
    whatsapp_opt_in = Column(Boolean, default=True, nullable=False)
    sms_opt_in = Column(Boolean, default=True, nullable=False)
    promotional_opt_in = Column(Boolean, default=False, nullable=False)
    opt_in_timestamp = Column(DateTime, default=datetime.utcnow, nullable=False)

    patient = relationship("Patient")
