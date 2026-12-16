from datetime import datetime
from typing import Any, Dict, List, Optional
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field


class WhatsAppOverviewResponse(BaseModel):
    total_conversations: int
    new_enquiries: int
    appointments_booked_via_whatsapp: int
    appointments_cancelled_via_whatsapp: int
    ai_resolved_conversations: int
    human_assistance_required: int
    unread_conversations: int


class WhatsAppMessageResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    conversation_id: UUID
    whatsapp_message_id: Optional[str] = None
    direction: str
    sender_type: str
    message_type: str
    message_content: str
    structured_payload: Dict[str, Any] = {}
    media_url: Optional[str] = None
    delivery_status: str
    error_message: Optional[str] = None
    created_at: datetime


class WhatsAppConversationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    contact_id: UUID
    phone_number: str
    whatsapp_name: Optional[str] = None
    patient_id: Optional[UUID] = None
    patient_name: Optional[str] = None
    consent_status: str
    preferred_language: str
    status: str
    assigned_to: Optional[UUID] = None
    assigned_to_name: Optional[str] = None
    ai_enabled: bool
    handover_reason: Optional[str] = None
    current_intent: Optional[str] = None
    unread_count: int
    last_message_at: Optional[datetime] = None
    last_message_preview: Optional[str] = None
    created_at: datetime


class StaffReplyRequest(BaseModel):
    message_text: str = Field(..., min_length=1, max_length=4096)


class SimulateInboundRequest(BaseModel):
    phone_number: str = Field(..., min_length=8, max_length=30)
    message_text: str = Field(..., min_length=1, max_length=4096)
    whatsapp_name: Optional[str] = None
    interactive_id: Optional[str] = None


class WhatsAppFAQCreate(BaseModel):
    question: str = Field(..., min_length=3)
    answer: str = Field(..., min_length=2)
    category: str = "GENERAL"
    keywords: List[str] = []
    language: str = "en"
    is_active: bool = True


class WhatsAppFAQUpdate(BaseModel):
    question: Optional[str] = None
    answer: Optional[str] = None
    category: Optional[str] = None
    keywords: Optional[List[str]] = None
    language: Optional[str] = None
    is_active: Optional[bool] = None


class WhatsAppFAQResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    question: str
    answer: str
    category: str
    keywords: List[str] = []
    language: str
    is_active: bool
    created_at: datetime


class WhatsAppMessageTemplateResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    template_name: str
    template_type: str
    language: str
    template_content: str
    variables: List[str] = []
    is_active: bool


class WhatsAppMessageTemplateUpdate(BaseModel):
    template_content: Optional[str] = None
    is_active: Optional[bool] = None


class WhatsAppAIConfigResponse(BaseModel):
    ai_enabled: bool
    gemini_model: str
    gemini_api_key_configured: bool
    system_instructions: Optional[str] = None
    supported_languages: List[str]
    temperature: float
    max_history_turns: int
    auto_handover_on_unknown: bool
    unknown_threshold: int
    require_otp_for_cancel_reschedule: bool
    reminder_24h_enabled: bool
    reminder_2h_enabled: bool
    followup_reminder_enabled: bool
    advance_booking_days: int
    cancellation_cutoff_hours: int
    whatsapp_enabled: bool
    whatsapp_phone_number_id: Optional[str] = None
    whatsapp_business_account_id: Optional[str] = None
    whatsapp_verify_token: Optional[str] = None
    whatsapp_access_token_configured: bool
    whatsapp_app_secret_configured: bool


class WhatsAppAIConfigUpdate(BaseModel):
    ai_enabled: Optional[bool] = None
    gemini_model: Optional[str] = None
    gemini_api_key: Optional[str] = None  # Write-only; stored server-side, never echoed back
    system_instructions: Optional[str] = None
    supported_languages: Optional[List[str]] = None
    temperature: Optional[float] = None
    max_history_turns: Optional[int] = None
    auto_handover_on_unknown: Optional[bool] = None
    unknown_threshold: Optional[int] = None
    require_otp_for_cancel_reschedule: Optional[bool] = None
    reminder_24h_enabled: Optional[bool] = None
    reminder_2h_enabled: Optional[bool] = None
    followup_reminder_enabled: Optional[bool] = None
    advance_booking_days: Optional[int] = None
    cancellation_cutoff_hours: Optional[int] = None
    whatsapp_enabled: Optional[bool] = None
    whatsapp_phone_number_id: Optional[str] = None
    whatsapp_business_account_id: Optional[str] = None
    whatsapp_verify_token: Optional[str] = None
    whatsapp_access_token: Optional[str] = None  # Write-only
    whatsapp_app_secret: Optional[str] = None  # Write-only


class ClinicAnnouncementRequest(BaseModel):
    message: str = Field(..., min_length=3, max_length=2000)
