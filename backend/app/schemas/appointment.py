from typing import Optional, List
from datetime import date, time, datetime
from uuid import UUID
from pydantic import BaseModel, ConfigDict, Field


class AppointmentBase(BaseModel):
    patient_id: UUID
    doctor_id: UUID
    room_id: Optional[UUID] = None
    appointment_date: date
    start_time: time
    end_time: time
    duration_minutes: int = 15
    appointment_type: str = "Consultation"
    source: str = "FRONT_DESK"
    chief_complaint: Optional[str] = None
    notes: Optional[str] = None
    is_override: bool = False
    override_reason: Optional[str] = None


class AppointmentCreate(AppointmentBase):
    pass


class AppointmentUpdate(BaseModel):
    doctor_id: Optional[UUID] = None
    room_id: Optional[UUID] = None
    appointment_date: Optional[date] = None
    start_time: Optional[time] = None
    end_time: Optional[time] = None
    duration_minutes: Optional[int] = None
    appointment_type: Optional[str] = None
    chief_complaint: Optional[str] = None
    notes: Optional[str] = None
    is_override: Optional[bool] = None
    override_reason: Optional[str] = None


class AppointmentStatusUpdate(BaseModel):
    status: str = Field(..., description="BOOKED, CONFIRMED, ARRIVED, WAITING, IN_CONSULTATION, COMPLETED, CANCELLED, NO_SHOW, RESCHEDULED")
    cancellation_reason: Optional[str] = None


class AppointmentResponse(AppointmentBase):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    appointment_number: str
    status: str
    token_number: Optional[int] = None
    cancellation_reason: Optional[str] = None
    created_at: datetime
    # Enriched fields for fast display
    patient_name: Optional[str] = None
    patient_phone: Optional[str] = None
    patient_code: Optional[str] = None
    patient_age: Optional[int] = None
    patient_gender: Optional[str] = None
    patient_allergies: Optional[str] = None
    doctor_name: Optional[str] = None
    room_name: Optional[str] = None


class DoctorScheduleSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    doctor_id: UUID
    day_of_week: str
    start_time: time
    end_time: time
    slot_duration: int
    max_patients: int
    is_active: bool


class ClinicHolidaySchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    holiday_date: date
    name: str
    description: Optional[str] = None


class AvailableSlotItem(BaseModel):
    start_time: str
    end_time: str
    display_time: str
    duration_minutes: int


class DoctorAvailabilityResponse(BaseModel):
    available: bool
    doctor_id: str
    doctor_name: str
    specialization: Optional[str] = None
    consultation_fee: Optional[float] = None
    date: str
    reason: Optional[str] = None
    slots: List[AvailableSlotItem] = []


class AppointmentRescheduleRequest(BaseModel):
    appointment_date: date
    start_time: time
    reason: Optional[str] = None


class DoctorScheduleCreate(BaseModel):
    doctor_id: UUID
    day_of_week: str
    start_time: time
    end_time: time
    slot_duration: int = 15
    max_patients: int = 30
    is_active: bool = True


class ClinicHolidayCreate(BaseModel):
    holiday_date: date
    name: str
    description: Optional[str] = None
