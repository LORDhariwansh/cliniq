from pydantic import BaseModel, Field, ConfigDict
from typing import Optional, List, Dict, Any
from datetime import date, datetime
from uuid import UUID


class ProcedureCatalogueCreate(BaseModel):
    code: str
    name: str
    category: str = "Laser"
    default_price: float = 1500.0
    duration_minutes: int = 30
    body_area: str = "Face"
    aftercare_instructions: Optional[str] = None
    is_active: bool = True


class ProcedureCatalogueResponse(ProcedureCatalogueCreate):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    created_at: datetime


class TreatmentPackageCreate(BaseModel):
    code: str
    name: str
    category: str = "Laser Hair Reduction"
    total_sessions: int = 6
    package_price: float = 12000.0
    validity_months: int = 12
    description: Optional[str] = None
    is_active: bool = True


class TreatmentPackageResponse(TreatmentPackageCreate):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    created_at: datetime


class PatientPackageAssign(BaseModel):
    patient_id: UUID
    package_id: UUID
    notes: Optional[str] = None


class PatientPackageResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    patient_id: UUID
    package_id: UUID
    package_number: str
    purchase_date: date
    expiry_date: date
    total_sessions: int
    completed_sessions: int
    remaining_sessions: int
    status: str
    notes: Optional[str] = None
    created_at: datetime

    package_name: Optional[str] = None
    patient_name: Optional[str] = None
    patient_number: Optional[str] = None


class ProcedureSessionCreate(BaseModel):
    patient_id: UUID
    doctor_id: Optional[UUID] = None
    procedure_id: UUID
    patient_package_id: Optional[UUID] = None
    session_date: date = Field(default_factory=date.today)
    machine_used: Optional[str] = None
    energy_parameters: Dict[str, Any] = Field(default_factory=dict)
    body_area: str = "Face"
    clinician_notes: Optional[str] = None
    post_procedure_reaction: Optional[str] = "Mild erythema, resolved in 30 mins"


class ProcedureSessionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    patient_id: UUID
    doctor_id: Optional[UUID] = None
    procedure_id: UUID
    patient_package_id: Optional[UUID] = None
    session_number: int
    session_date: date
    machine_used: Optional[str] = None
    energy_parameters: Dict[str, Any]
    body_area: str
    clinician_notes: Optional[str] = None
    post_procedure_reaction: Optional[str] = None
    status: str
    created_at: datetime

    procedure_name: Optional[str] = None
    doctor_name: Optional[str] = None
    patient_name: Optional[str] = None
