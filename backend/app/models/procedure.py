import uuid
from sqlalchemy import Column, String, Integer, Float, Date, Boolean, ForeignKey, Text, JSON
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship
from app.core.database import BaseModel


class ProcedureCatalogue(BaseModel):
    __tablename__ = "procedure_catalogues"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    code = Column(String(50), nullable=False, index=True)  # e.g., PROC-LHR, PROC-PEEL
    name = Column(String(255), nullable=False)
    category = Column(String(100), default="Laser", nullable=False)  # Laser, Chemical Peel, Facial, Injectable, Dermatosurgery
    default_price = Column(Float, default=1500.0, nullable=False)
    duration_minutes = Column(Integer, default=30, nullable=False)
    body_area = Column(String(100), default="Face", nullable=True)
    aftercare_instructions = Column(Text, nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)


class TreatmentPackage(BaseModel):
    __tablename__ = "treatment_packages"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    code = Column(String(50), nullable=False, index=True)  # e.g., PKG-LHR-FULL
    name = Column(String(255), nullable=False)
    category = Column(String(100), default="Laser Hair Reduction", nullable=False)
    total_sessions = Column(Integer, default=6, nullable=False)
    package_price = Column(Float, default=12000.0, nullable=False)
    validity_months = Column(Integer, default=12, nullable=False)
    description = Column(Text, nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)


class PatientPackage(BaseModel):
    __tablename__ = "patient_packages"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    patient_id = Column(UUID(as_uuid=True), ForeignKey("patients.id", ondelete="CASCADE"), nullable=False, index=True)
    package_id = Column(UUID(as_uuid=True), ForeignKey("treatment_packages.id", ondelete="RESTRICT"), nullable=False, index=True)
    package_number = Column(String(50), unique=True, nullable=False, index=True)  # PKG-2026-0001
    purchase_date = Column(Date, nullable=False, index=True)
    expiry_date = Column(Date, nullable=False)
    total_sessions = Column(Integer, nullable=False)
    completed_sessions = Column(Integer, default=0, nullable=False)
    remaining_sessions = Column(Integer, nullable=False)
    status = Column(String(20), default="ACTIVE", nullable=False)  # ACTIVE, COMPLETED, EXPIRED, CANCELLED
    notes = Column(Text, nullable=True)

    patient = relationship("Patient")
    package = relationship("TreatmentPackage")
    sessions = relationship("ProcedureSession", back_populates="patient_package")


class ProcedureSession(BaseModel):
    __tablename__ = "procedure_sessions"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    patient_id = Column(UUID(as_uuid=True), ForeignKey("patients.id", ondelete="CASCADE"), nullable=False, index=True)
    doctor_id = Column(UUID(as_uuid=True), ForeignKey("doctors.id", ondelete="SET NULL"), nullable=True, index=True)
    procedure_id = Column(UUID(as_uuid=True), ForeignKey("procedure_catalogues.id", ondelete="RESTRICT"), nullable=False, index=True)
    patient_package_id = Column(UUID(as_uuid=True), ForeignKey("patient_packages.id", ondelete="SET NULL"), nullable=True, index=True)
    session_number = Column(Integer, default=1, nullable=False)
    session_date = Column(Date, nullable=False, index=True)
    machine_used = Column(String(100), nullable=True)  # e.g., Diode Laser 808nm / Q-Switched Nd:YAG
    energy_parameters = Column(JSON, default=dict)  # Fluence, pulse width, spot size, passes
    body_area = Column(String(100), default="Face", nullable=False)
    clinician_notes = Column(Text, nullable=True)
    post_procedure_reaction = Column(String(100), default="Mild erythema, resolved in 30 mins", nullable=True)
    status = Column(String(20), default="COMPLETED", nullable=False)  # SCHEDULED, COMPLETED, CANCELLED

    patient = relationship("Patient")
    doctor = relationship("Doctor")
    procedure = relationship("ProcedureCatalogue")
    patient_package = relationship("PatientPackage", back_populates="sessions")
