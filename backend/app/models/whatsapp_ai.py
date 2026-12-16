from sqlalchemy import (
    Column,
    String,
    Integer,
    Float,
    Boolean,
    DateTime,
    ForeignKey,
    Text,
    JSON,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship
from app.core.database import BaseModel


class WhatsAppContact(BaseModel):
    __tablename__ = "whatsapp_contacts"
    __table_args__ = (
        UniqueConstraint("clinic_id", "phone_number", name="uq_wa_contact_clinic_phone"),
    )

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    patient_id = Column(UUID(as_uuid=True), ForeignKey("patients.id", ondelete="SET NULL"), nullable=True, index=True)
    phone_number = Column(String(50), nullable=False, index=True)  # Normalized digits e.g. 919876543210
    whatsapp_name = Column(String(255), nullable=True)
    consent_status = Column(String(30), default="OPTED_IN", nullable=False)  # OPTED_IN, OPTED_OUT, UNKNOWN
    preferred_language = Column(String(20), default="en", nullable=False)  # en, hi, hinglish
    last_inbound_at = Column(DateTime(timezone=True), nullable=True)

    patient = relationship("Patient")
    conversations = relationship("WhatsAppConversation", back_populates="contact", cascade="all, delete-orphan")


class WhatsAppConversation(BaseModel):
    __tablename__ = "whatsapp_conversations"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    contact_id = Column(UUID(as_uuid=True), ForeignKey("whatsapp_contacts.id", ondelete="CASCADE"), nullable=False, index=True)
    status = Column(String(30), default="OPEN", nullable=False, index=True)  # OPEN, HUMAN_REQUIRED, HUMAN_ACTIVE, RESOLVED
    assigned_to = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    ai_enabled = Column(Boolean, default=True, nullable=False)
    handover_reason = Column(String(255), nullable=True)
    current_intent = Column(String(50), default="GREETING", nullable=True)
    conversation_state = Column(JSON, default=dict, nullable=False)
    last_interaction_id = Column(String(255), nullable=True)
    unread_count = Column(Integer, default=0, nullable=False)
    last_message_at = Column(DateTime(timezone=True), nullable=True, index=True)

    contact = relationship("WhatsAppContact", back_populates="conversations")
    assigned_user = relationship("User")
    messages = relationship("WhatsAppMessage", back_populates="conversation", cascade="all, delete-orphan")


class WhatsAppMessage(BaseModel):
    __tablename__ = "whatsapp_messages"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    conversation_id = Column(UUID(as_uuid=True), ForeignKey("whatsapp_conversations.id", ondelete="CASCADE"), nullable=False, index=True)
    whatsapp_message_id = Column(String(150), unique=True, nullable=True, index=True)
    direction = Column(String(20), nullable=False)  # INBOUND, OUTBOUND
    sender_type = Column(String(20), default="PATIENT", nullable=False)  # PATIENT, AI_BOT, STAFF, SYSTEM
    message_type = Column(String(30), default="text", nullable=False)  # text, interactive, button, list, template, image, document, audio
    message_content = Column(Text, nullable=False)
    structured_payload = Column(JSON, default=dict, nullable=False)
    media_url = Column(String(500), nullable=True)
    delivery_status = Column(String(30), default="SENT", nullable=False, index=True)  # RECEIVED, PENDING, SENT, DELIVERED, READ, FAILED
    error_message = Column(Text, nullable=True)

    conversation = relationship("WhatsAppConversation", back_populates="messages")


class WhatsAppFAQ(BaseModel):
    __tablename__ = "whatsapp_faqs"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    question = Column(Text, nullable=False)
    answer = Column(Text, nullable=False)
    category = Column(String(50), default="GENERAL", nullable=False, index=True)
    keywords = Column(JSON, default=list, nullable=False)
    language = Column(String(20), default="en", nullable=False)
    is_active = Column(Boolean, default=True, nullable=False, index=True)


class WhatsAppMessageTemplate(BaseModel):
    __tablename__ = "whatsapp_message_templates"
    __table_args__ = (
        UniqueConstraint("clinic_id", "template_name", name="uq_wa_msg_tmpl_clinic_name"),
    )

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    template_name = Column(String(100), nullable=False, index=True)
    template_type = Column(String(50), nullable=False, index=True)  # BOOKING_CONFIRMATION, REMINDER_24H, REMINDER_2H, RESCHEDULED, CANCELLED, FOLLOW_UP, ANNOUNCEMENT
    language = Column(String(20), default="en", nullable=False)
    template_content = Column(Text, nullable=False)
    variables = Column(JSON, default=list, nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)


class WhatsAppWebhookEvent(BaseModel):
    __tablename__ = "whatsapp_webhook_events"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=True, index=True)
    event_id = Column(String(200), unique=True, nullable=False, index=True)
    event_type = Column(String(50), nullable=False)  # MESSAGE, STATUS, SYSTEM
    processing_status = Column(String(30), default="PROCESSING", nullable=False)  # PROCESSING, PROCESSED, DUPLICATE, FAILED
    payload = Column(JSON, default=dict, nullable=False)
    error_message = Column(Text, nullable=True)


class WhatsAppAIConfig(BaseModel):
    __tablename__ = "whatsapp_ai_configs"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, unique=True, index=True)
    ai_enabled = Column(Boolean, default=True, nullable=False)
    gemini_model = Column(String(100), default="gemini-4-hydrogen", nullable=False)
    gemini_api_key_override = Column(Text, nullable=True)  # Never exposed back to frontend
    system_instructions = Column(Text, nullable=True)
    supported_languages = Column(JSON, default=lambda: ["English", "Hindi", "Hinglish"], nullable=False)
    temperature = Column(Float, default=0.3, nullable=False)
    max_history_turns = Column(Integer, default=12, nullable=False)
    auto_handover_on_unknown = Column(Boolean, default=True, nullable=False)
    unknown_threshold = Column(Integer, default=2, nullable=False)
    require_otp_for_cancel_reschedule = Column(Boolean, default=True, nullable=False)
    reminder_24h_enabled = Column(Boolean, default=True, nullable=False)
    reminder_2h_enabled = Column(Boolean, default=True, nullable=False)
    followup_reminder_enabled = Column(Boolean, default=True, nullable=False)
    advance_booking_days = Column(Integer, default=30, nullable=False)
    cancellation_cutoff_hours = Column(Integer, default=2, nullable=False)
    whatsapp_enabled = Column(Boolean, default=True, nullable=False)
    whatsapp_phone_number_id = Column(String(100), nullable=True)
    whatsapp_business_account_id = Column(String(100), nullable=True)
    whatsapp_verify_token = Column(String(150), nullable=True)
    whatsapp_access_token_override = Column(Text, nullable=True)  # Never exposed back to frontend
    whatsapp_app_secret_override = Column(Text, nullable=True)  # Never exposed back to frontend


class PatientOTP(BaseModel):
    __tablename__ = "patient_otps"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    phone_number = Column(String(50), nullable=False, index=True)
    otp_hash = Column(String(255), nullable=False)
    purpose = Column(String(50), default="APPOINTMENT_VERIFICATION", nullable=False)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    attempts = Column(Integer, default=0, nullable=False)
    is_used = Column(Boolean, default=False, nullable=False)
    verified_at = Column(DateTime(timezone=True), nullable=True)
