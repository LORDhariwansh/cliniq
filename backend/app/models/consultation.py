import uuid
from sqlalchemy import Column, String, Integer, Date, Boolean, ForeignKey, Text, JSON, BigInteger
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship
from app.core.database import BaseModel


class Encounter(BaseModel):
    __tablename__ = "encounters"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    patient_id = Column(UUID(as_uuid=True), ForeignKey("patients.id", ondelete="CASCADE"), nullable=False, index=True)
    doctor_id = Column(UUID(as_uuid=True), ForeignKey("doctors.id", ondelete="CASCADE"), nullable=False, index=True)
    appointment_id = Column(UUID(as_uuid=True), ForeignKey("appointments.id", ondelete="SET NULL"), nullable=True, index=True)
    encounter_date = Column(Date, nullable=False, index=True)
    encounter_type = Column(String(50), default="Consultation", nullable=False)  # Consultation, Follow-up, Procedure
    chief_complaint = Column(Text, nullable=True)
    hpi = Column(Text, nullable=True)  # History of Present Illness
    duration = Column(String(100), nullable=True)
    symptoms = Column(JSON, default=dict)  # {"itching": false, "burning": true, "pain": false, "redness": true}
    past_treatments = Column(Text, nullable=True)
    current_medications = Column(Text, nullable=True)
    relevant_medical_history = Column(Text, nullable=True)
    allergies = Column(Text, nullable=True)
    assessment = Column(Text, nullable=True)
    treatment_plan = Column(Text, nullable=True)
    follow_up_instructions = Column(Text, nullable=True)
    follow_up_date = Column(Date, nullable=True)
    doctor_notes = Column(Text, nullable=True)

    # Relationships
    patient = relationship("Patient")
    doctor = relationship("Doctor")
    appointment = relationship("Appointment")
    examination_findings = relationship("ExaminationFinding", back_populates="encounter", cascade="all, delete-orphan")
    diagnoses = relationship("Diagnosis", back_populates="encounter", cascade="all, delete-orphan")
    body_map_annotations = relationship("BodyMapAnnotation", back_populates="encounter", cascade="all, delete-orphan")
    clinical_photos = relationship("ClinicalPhoto", back_populates="encounter", cascade="all, delete-orphan")
    prescription = relationship("Prescription", back_populates="encounter", uselist=False)


class ExaminationFinding(BaseModel):
    __tablename__ = "examination_findings"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    encounter_id = Column(UUID(as_uuid=True), ForeignKey("encounters.id", ondelete="CASCADE"), nullable=False, index=True)
    primary_lesion_morphology = Column(String(100), nullable=True)  # Papule, Plaque, Macule, Nodule, Pustule...
    secondary_lesion_morphology = Column(String(100), nullable=True)  # Scale, Crust, Erosion, Lichenification...
    distribution = Column(String(100), nullable=True)  # Symmetrical, Flexural, Extensor, Sun-exposed...
    body_location = Column(String(100), nullable=True)
    laterality = Column(String(50), default="Bilateral", nullable=True)
    lesion_size = Column(String(50), nullable=True)
    color = Column(String(50), nullable=True)  # Erythematous, Hyperpigmented, Violaceous...
    border_characteristics = Column(String(100), nullable=True)  # Well-defined, Ill-defined...
    surface_appearance = Column(String(100), nullable=True)  # Smooth, Verrucous, Scaling...
    scaling = Column(String(50), nullable=True)  # None, Fine, Micaceous...
    erythema = Column(String(50), nullable=True)  # None, Mild, Moderate, Severe
    dermoscopy_findings = Column(Text, nullable=True)
    clinician_observations = Column(Text, nullable=True)

    encounter = relationship("Encounter", back_populates="examination_findings")


class Diagnosis(BaseModel):
    __tablename__ = "diagnoses"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    encounter_id = Column(UUID(as_uuid=True), ForeignKey("encounters.id", ondelete="CASCADE"), nullable=False, index=True)
    diagnosis_name = Column(String(255), nullable=False, index=True)  # e.g., Acne Vulgaris Grade III, Melasma
    category = Column(String(100), default="General Dermatology", nullable=False)
    is_primary = Column(Boolean, default=True, nullable=False)
    notes = Column(Text, nullable=True)

    encounter = relationship("Encounter", back_populates="diagnoses")


class BodyMapAnnotation(BaseModel):
    __tablename__ = "body_map_annotations"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    encounter_id = Column(UUID(as_uuid=True), ForeignKey("encounters.id", ondelete="CASCADE"), nullable=False, index=True)
    body_region = Column(String(50), nullable=False)  # Face, Scalp, Anterior_Trunk, Posterior_Trunk, Upper_Limbs, Lower_Limbs
    coordinates_json = Column(JSON, default=list)  # [{x: 45, y: 70, label: "Papulopustule", severity: "moderate"}]
    notes = Column(Text, nullable=True)

    encounter = relationship("Encounter", back_populates="body_map_annotations")


class ClinicalPhoto(BaseModel):
    __tablename__ = "clinical_photos"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    patient_id = Column(UUID(as_uuid=True), ForeignKey("patients.id", ondelete="CASCADE"), nullable=False, index=True)
    encounter_id = Column(UUID(as_uuid=True), ForeignKey("encounters.id", ondelete="SET NULL"), nullable=True, index=True)
    file_path = Column(String(500), nullable=False)
    thumbnail_path = Column(String(500), nullable=True)
    file_size_bytes = Column(BigInteger, default=0, nullable=False)
    body_area = Column(String(100), default="Face", nullable=False)  # Right Cheek, Scalp, Trunk...
    photo_type = Column(String(50), default="BEFORE", nullable=False)  # BEFORE, AFTER, PROGRESS, DERMOSCOPY
    clinical_notes = Column(Text, nullable=True)
    has_clinical_consent = Column(Boolean, default=True, nullable=False)
    has_promotional_consent = Column(Boolean, default=False, nullable=False)

    encounter = relationship("Encounter", back_populates="clinical_photos")
    patient = relationship("Patient")
