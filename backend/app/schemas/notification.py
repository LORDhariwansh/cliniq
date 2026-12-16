from pydantic import BaseModel, Field, ConfigDict
from typing import Optional, List, Dict, Any
from datetime import datetime
from uuid import UUID


class NotificationJobCreate(BaseModel):
    patient_id: UUID
    channel: str = "WHATSAPP"  # WHATSAPP, SMS
    event_type: str  # APPOINTMENT_BOOKED, APPOINTMENT_REMINDER, PRESCRIPTION_READY, INVOICE_GENERATED
    recipient_phone: str
    template_name: str
    template_params: Dict[str, Any] = Field(default_factory=dict)
    rendered_message: Optional[str] = None


class NotificationJobResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    patient_id: Optional[UUID] = None
    appointment_id: Optional[UUID] = None
    channel: str
    event_type: str
    recipient_phone: str
    template_name: str
    template_params: Dict[str, Any]
    rendered_message: Optional[str] = None
    status: str
    retry_count: int
    max_retries: int
    last_error: Optional[str] = None
    provider_message_id: Optional[str] = None
    sent_at: Optional[datetime] = None
    delivered_at: Optional[datetime] = None
    created_at: datetime
    patient_name: Optional[str] = None


class WhatsAppSendDirectRequest(BaseModel):
    recipient_phone: str
    message_text: str
    patient_id: Optional[UUID] = None


class WhatsAppTemplateResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    template_name: str
    category: str
    language: str
    body_text: str
    status: str
    is_active: bool
