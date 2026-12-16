from typing import Optional, Dict, Any, List
from uuid import UUID
from pydantic import BaseModel, ConfigDict, field_validator


class ClinicBase(BaseModel):
    name: str
    code: str
    phone: Optional[str] = None
    email: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    postal_code: Optional[str] = None
    tax_id: Optional[str] = None
    logo_url: Optional[str] = None
    is_active: bool = True


class ClinicCreate(ClinicBase):
    pass


class ClinicUpdate(BaseModel):
    name: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    postal_code: Optional[str] = None
    tax_id: Optional[str] = None
    logo_url: Optional[str] = None
    is_active: Optional[bool] = None


class ClinicSettingsSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    currency: str = "INR"
    currency_symbol: str = "₹"
    timezone: str = "Asia/Kolkata"
    default_consultation_fee: float = 500.0
    default_follow_up_fee: float = 300.0
    default_appointment_duration: int = 15
    working_hours: Dict[str, Any] = {}
    weekly_holidays: List[str] = ["Sunday"]
    invoice_prefix: str = "INV-"
    patient_id_prefix: str = "PT-"
    prescription_prefix: str = "RX-"
    receipt_prefix: str = "REC-"
    default_tax_rate: float = 0.0
    prescription_footer: Optional[str] = None
    invoice_footer: Optional[str] = None
    payment_methods: List[str] = ["Cash", "UPI", "Card", "Bank Transfer"]
    print_format: str = "A4"
    google_maps_url: Optional[str] = None
    emergency_contact: Optional[str] = None
    emergency_instructions: Optional[str] = None
    parking_info: Optional[str] = None
    home_consultation_available: bool = False
    lab_test_info: Optional[str] = None
    departments: List[str] = ["Dermatology", "Trichology", "Cosmetology & Lasers"]

    @field_validator("departments", mode="before")
    @classmethod
    def default_departments_if_none(cls, v: Any) -> List[str]:
        if v is None:
            return ["Dermatology", "Trichology", "Cosmetology & Lasers"]
        return v


class ClinicResponse(ClinicBase):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    settings: Optional[ClinicSettingsSchema] = None


class DoctorBase(BaseModel):
    full_name: str
    qualification: str = "MBBS, MD (Dermatology)"
    specialization: str = "Dermatologist & Cosmetologist"
    department: str = "Dermatology"
    registration_number: str
    phone: Optional[str] = None
    email: Optional[str] = None
    consultation_fee: float = 500.0
    appointment_duration: int = 15
    signature_image_url: Optional[str] = None
    is_active: bool = True


class DoctorCreate(DoctorBase):
    user_id: Optional[UUID] = None


class DoctorResponse(DoctorBase):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    user_id: Optional[UUID] = None


class RoomBase(BaseModel):
    name: str
    room_type: str = "Consultation"
    is_active: bool = True


class RoomCreate(RoomBase):
    pass


class RoomResponse(RoomBase):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
