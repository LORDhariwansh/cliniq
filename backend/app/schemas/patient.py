from typing import Optional, List, Dict, Any, Literal
from datetime import date, datetime
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field


class PatientMedicalHistorySchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    fitzpatrick_type: str = "Type IV"
    skin_type: str = "Combination"
    chief_complaint: Optional[str] = None
    complaint_duration: Optional[str] = None
    affected_body_areas: List[str] = []
    symptoms: Dict[str, Any] = {}
    hair_complaint: Optional[str] = None
    nail_complaint: Optional[str] = None
    past_dermatology_treatments: Optional[str] = None
    current_medications: Optional[str] = None
    known_allergies: Optional[str] = None
    personal_family_history: Optional[str] = None
    known_triggers: Optional[str] = None


class PatientAttachmentSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    file_name: str
    file_path: str
    file_size_bytes: int
    mime_type: str
    category: str
    notes: Optional[str] = None
    is_consent_signed: bool = False
    created_at: datetime


class PatientBase(BaseModel):
    first_name: str = Field(..., min_length=1, max_length=100)
    last_name: str = Field(..., min_length=1, max_length=100)
    date_of_birth: Optional[date] = None
    age: Optional[int] = Field(None, ge=0, le=120)
    gender: str = Field(..., min_length=1, max_length=20)
    phone: str = Field(..., min_length=5, max_length=50)
    alternate_phone: Optional[str] = None
    email: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    postal_code: Optional[str] = None
    emergency_contact_name: Optional[str] = None
    emergency_contact_phone: Optional[str] = None
    blood_group: Optional[str] = None
    referral_source: str = "Walk-in"
    patient_category: str = "General"
    assigned_doctor_id: Optional[UUID] = None
    general_notes: Optional[str] = None


class PatientCreate(PatientBase):
    medical_history: Optional[PatientMedicalHistorySchema] = None


class PatientUpdate(BaseModel):
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    date_of_birth: Optional[date] = None
    age: Optional[int] = None
    gender: Optional[str] = None
    phone: Optional[str] = None
    alternate_phone: Optional[str] = None
    email: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    postal_code: Optional[str] = None
    emergency_contact_name: Optional[str] = None
    emergency_contact_phone: Optional[str] = None
    blood_group: Optional[str] = None
    referral_source: Optional[str] = None
    patient_category: Optional[str] = None
    assigned_doctor_id: Optional[UUID] = None
    general_notes: Optional[str] = None
    status: Optional[Literal["ACTIVE", "INACTIVE"]] = None


class PatientResponse(PatientBase):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    patient_id: str
    full_name: str
    status: str
    created_at: datetime
    medical_history: Optional[PatientMedicalHistorySchema] = None
    attachments: List[PatientAttachmentSchema] = []


class PatientMergeRequest(BaseModel):
    source_patient_id: UUID
    target_patient_id: UUID
    reason: str


class DuplicateCheckResponse(BaseModel):
    is_duplicate: bool
    matches: List[PatientResponse] = []
