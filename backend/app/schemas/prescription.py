from pydantic import BaseModel, Field, ConfigDict
from typing import Optional, List
from datetime import date, datetime
from uuid import UUID


class PrescriptionItemCreate(BaseModel):
    medicine_name: str
    brand_name: Optional[str] = None
    dosage_form: str = "Gel"  # Gel, Cream, Ointment, Lotion, Shampoo, Tablet, Capsule, Serum, Solution
    strength: Optional[str] = None  # 0.1%, 20mg, 500mg, 1% w/w
    frequency: str = "Once daily at night"  # OD, BD, TDS, QDS, Night, Alternate days
    timing: Optional[str] = "At bedtime"  # Before food, After food, After wash, With sunscreen
    duration: str = "30 days"
    quantity: Optional[str] = "1 Tube"
    instructions: Optional[str] = None  # e.g. "Apply thin layer to affected spots only"


class PrescriptionItemResponse(PrescriptionItemCreate):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    prescription_id: UUID


class PrescriptionCreate(BaseModel):
    patient_id: UUID
    doctor_id: UUID
    encounter_id: Optional[UUID] = None
    prescription_date: date = Field(default_factory=date.today)
    diagnosis_summary: Optional[str] = None
    general_advice: Optional[str] = None
    investigations_advised: Optional[str] = None
    follow_up_days: int = 14
    items: List[PrescriptionItemCreate] = Field(default_factory=list)


class PrescriptionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    patient_id: UUID
    doctor_id: UUID
    encounter_id: Optional[UUID] = None
    prescription_number: str
    prescription_date: date
    diagnosis_summary: Optional[str] = None
    general_advice: Optional[str] = None
    investigations_advised: Optional[str] = None
    follow_up_days: int
    pdf_path: Optional[str] = None
    created_at: datetime

    doctor_name: Optional[str] = None
    doctor_registration: Optional[str] = None
    patient_name: Optional[str] = None
    patient_number: Optional[str] = None
    patient_age: Optional[int] = None
    patient_gender: Optional[str] = None

    items: List[PrescriptionItemResponse] = Field(default_factory=list)



class MedicineQuickItem(BaseModel):
    name: str
    brand: str
    form: str
    strength: str
    frequency: str
    instructions: str
