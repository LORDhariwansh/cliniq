import uuid
from sqlalchemy import Column, String, Integer, Date, Boolean, ForeignKey, Text, JSON, BigInteger
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship
from app.core.database import BaseModel


class Patient(BaseModel):
    __tablename__ = "patients"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    patient_id = Column(String(50), unique=True, nullable=False, index=True)  # e.g., PT-2026-0001
    first_name = Column(String(100), nullable=False)
    last_name = Column(String(100), nullable=False)
    full_name = Column(String(255), nullable=False, index=True)
    date_of_birth = Column(Date, nullable=True)
    age = Column(Integer, nullable=True)
    gender = Column(String(20), nullable=False)  # Male, Female, Other
    phone = Column(String(50), nullable=False, index=True)
    alternate_phone = Column(String(50), nullable=True, index=True)
    email = Column(String(255), nullable=True)
    address = Column(Text, nullable=True)
    city = Column(String(100), nullable=True)
    state = Column(String(100), nullable=True)
    postal_code = Column(String(20), nullable=True)
    emergency_contact_name = Column(String(100), nullable=True)
    emergency_contact_phone = Column(String(50), nullable=True)
    blood_group = Column(String(10), nullable=True)
    referral_source = Column(String(100), default="Walk-in", nullable=False)
    patient_category = Column(String(50), default="General", nullable=False)
    assigned_doctor_id = Column(UUID(as_uuid=True), ForeignKey("doctors.id", ondelete="SET NULL"), nullable=True)
    general_notes = Column(Text, nullable=True)
    status = Column(String(20), default="ACTIVE", nullable=False)  # ACTIVE, MERGED, INACTIVE
    merged_into_patient_id = Column(UUID(as_uuid=True), ForeignKey("patients.id", ondelete="SET NULL"), nullable=True)

    # Relationships
    medical_history = relationship("PatientMedicalHistory", back_populates="patient", uselist=False, cascade="all, delete-orphan")
    attachments = relationship("PatientAttachment", back_populates="patient", cascade="all, delete-orphan")
    appointments = relationship("Appointment", back_populates="patient", cascade="all, delete-orphan")


class PatientMedicalHistory(BaseModel):
    __tablename__ = "patient_medical_histories"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    patient_id = Column(UUID(as_uuid=True), ForeignKey("patients.id", ondelete="CASCADE"), nullable=False, unique=True, index=True)
    fitzpatrick_type = Column(String(10), default="Type IV", nullable=False)  # Type I through Type VI
    skin_type = Column(String(50), default="Combination", nullable=False)  # Oily, Dry, Combination, Sensitive, Normal
    chief_complaint = Column(Text, nullable=True)
    complaint_duration = Column(String(100), nullable=True)
    affected_body_areas = Column(JSON, default=list)  # ["Face", "Cheeks", "Scalp", "Back"]
    symptoms = Column(JSON, default=dict)  # {"itching": false, "pain": false, "burning": false, "redness": true}
    hair_complaint = Column(Text, nullable=True)
    nail_complaint = Column(Text, nullable=True)
    past_dermatology_treatments = Column(Text, nullable=True)
    current_medications = Column(Text, nullable=True)
    known_allergies = Column(Text, nullable=True)
    personal_family_history = Column(Text, nullable=True)
    known_triggers = Column(Text, nullable=True)

    patient = relationship("Patient", back_populates="medical_history")


class PatientAttachment(BaseModel):
    __tablename__ = "patient_attachments"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    patient_id = Column(UUID(as_uuid=True), ForeignKey("patients.id", ondelete="CASCADE"), nullable=False, index=True)
    encounter_id = Column(UUID(as_uuid=True), nullable=True, index=True)
    file_name = Column(String(255), nullable=False)
    file_path = Column(String(500), nullable=False)
    file_size_bytes = Column(BigInteger, default=0, nullable=False)
    mime_type = Column(String(100), default="application/octet-stream", nullable=False)
    category = Column(String(50), default="Other", nullable=False)  # Photo, Lab_Report, Consent, Scan, Other
    notes = Column(Text, nullable=True)
    is_consent_signed = Column(Boolean, default=False, nullable=False)

    patient = relationship("Patient", back_populates="attachments")
