from pydantic import BaseModel, Field, ConfigDict
from typing import Optional, List, Dict, Any
from datetime import date, datetime
from uuid import UUID


class BodyMapAnnotationSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: Optional[UUID] = None
    body_region: str = Field(..., description="Face, Scalp, Anterior_Trunk, Posterior_Trunk, Upper_Limbs, Lower_Limbs")
    coordinates_json: List[Dict[str, Any]] = Field(default_factory=list)
    notes: Optional[str] = None


class ExaminationFindingSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: Optional[UUID] = None
    primary_lesion_morphology: Optional[str] = None  # Papule, Plaque, Macule, Nodule, Pustule, Vesicle, Wheal, Cyst
    secondary_lesion_morphology: Optional[str] = None  # Scale, Crust, Erosion, Lichenification, Ulcer, Atrophy
    distribution: Optional[str] = None  # Symmetrical, Flexural, Extensor, Sun-exposed, Dermatomal, Generalized
    body_location: Optional[str] = None
    laterality: Optional[str] = "Bilateral"
    lesion_size: Optional[str] = None
    color: Optional[str] = None  # Erythematous, Hyperpigmented, Violaceous, Hypopigmented, Salmon-pink
    border_characteristics: Optional[str] = None  # Well-defined, Ill-defined, Serpiginous
    surface_appearance: Optional[str] = None  # Smooth, Verrucous, Scaling, Crusted
    scaling: Optional[str] = None  # None, Fine, Micaceous, Greasy, Collarette
    erythema: Optional[str] = None  # None, Mild, Moderate, Severe
    dermoscopy_findings: Optional[str] = None
    clinician_observations: Optional[str] = None


class DiagnosisSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: Optional[UUID] = None
    diagnosis_name: str
    category: str = "General Dermatology"
    is_primary: bool = True
    notes: Optional[str] = None


class ClinicalPhotoResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    patient_id: UUID
    encounter_id: Optional[UUID] = None
    file_path: str
    thumbnail_path: Optional[str] = None
    file_size_bytes: int
    body_area: str
    photo_type: str
    clinical_notes: Optional[str] = None
    has_clinical_consent: bool
    has_promotional_consent: bool
    created_at: datetime



class EncounterCreate(BaseModel):
    patient_id: UUID
    doctor_id: UUID
    appointment_id: Optional[UUID] = None
    encounter_date: date = Field(default_factory=date.today)
    encounter_type: str = "Consultation"
    chief_complaint: Optional[str] = None
    hpi: Optional[str] = None
    duration: Optional[str] = None
    symptoms: Dict[str, Any] = Field(default_factory=dict)
    past_treatments: Optional[str] = None
    current_medications: Optional[str] = None
    relevant_medical_history: Optional[str] = None
    allergies: Optional[str] = None
    assessment: Optional[str] = None
    treatment_plan: Optional[str] = None
    follow_up_instructions: Optional[str] = None
    follow_up_date: Optional[date] = None
    doctor_notes: Optional[str] = None

    # Nested objects
    examination_findings: Optional[List[ExaminationFindingSchema]] = None
    diagnoses: Optional[List[DiagnosisSchema]] = None
    body_map_annotations: Optional[List[BodyMapAnnotationSchema]] = None


class EncounterUpdate(BaseModel):
    chief_complaint: Optional[str] = None
    hpi: Optional[str] = None
    duration: Optional[str] = None
    symptoms: Optional[Dict[str, Any]] = None
    past_treatments: Optional[str] = None
    current_medications: Optional[str] = None
    relevant_medical_history: Optional[str] = None
    allergies: Optional[str] = None
    assessment: Optional[str] = None
    treatment_plan: Optional[str] = None
    follow_up_instructions: Optional[str] = None
    follow_up_date: Optional[date] = None
    doctor_notes: Optional[str] = None

    examination_findings: Optional[List[ExaminationFindingSchema]] = None
    diagnoses: Optional[List[DiagnosisSchema]] = None
    body_map_annotations: Optional[List[BodyMapAnnotationSchema]] = None


class EncounterResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    patient_id: UUID
    doctor_id: UUID
    appointment_id: Optional[UUID] = None
    encounter_date: date
    encounter_type: str
    chief_complaint: Optional[str] = None
    hpi: Optional[str] = None
    duration: Optional[str] = None
    symptoms: Dict[str, Any] = Field(default_factory=dict)
    past_treatments: Optional[str] = None
    current_medications: Optional[str] = None
    relevant_medical_history: Optional[str] = None
    allergies: Optional[str] = None
    assessment: Optional[str] = None
    treatment_plan: Optional[str] = None
    follow_up_instructions: Optional[str] = None
    follow_up_date: Optional[date] = None
    doctor_notes: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    doctor_name: Optional[str] = None
    patient_name: Optional[str] = None
    patient_number: Optional[str] = None

    examination_findings: List[ExaminationFindingSchema] = Field(default_factory=list)
    diagnoses: List[DiagnosisSchema] = Field(default_factory=list)
    body_map_annotations: List[BodyMapAnnotationSchema] = Field(default_factory=list)
    clinical_photos: List[ClinicalPhotoResponse] = Field(default_factory=list)


class ClinicalTemplate(BaseModel):
    id: str
    name: str
    category: str
    chief_complaint: str
    primary_lesion: str
    secondary_lesion: Optional[str] = None
    distribution: str
    suggested_diagnoses: List[str]
    treatment_plan: str
    investigations: Optional[str] = None
