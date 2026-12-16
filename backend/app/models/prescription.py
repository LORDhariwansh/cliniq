import uuid
from sqlalchemy import Column, String, Integer, Date, Boolean, ForeignKey, Text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship
from app.core.database import BaseModel


class Prescription(BaseModel):
    __tablename__ = "prescriptions"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    patient_id = Column(UUID(as_uuid=True), ForeignKey("patients.id", ondelete="CASCADE"), nullable=False, index=True)
    doctor_id = Column(UUID(as_uuid=True), ForeignKey("doctors.id", ondelete="CASCADE"), nullable=False, index=True)
    encounter_id = Column(UUID(as_uuid=True), ForeignKey("encounters.id", ondelete="SET NULL"), nullable=True, unique=True, index=True)
    prescription_number = Column(String(50), unique=True, nullable=False, index=True)  # RX-2026-0001
    prescription_date = Column(Date, nullable=False, index=True)
    diagnosis_summary = Column(Text, nullable=True)
    general_advice = Column(Text, nullable=True)
    investigations_advised = Column(Text, nullable=True)
    follow_up_days = Column(Integer, default=14, nullable=False)
    pdf_path = Column(String(500), nullable=True)

    # Relationships
    patient = relationship("Patient")
    doctor = relationship("Doctor")
    encounter = relationship("Encounter", back_populates="prescription")
    items = relationship("PrescriptionItem", back_populates="prescription", cascade="all, delete-orphan")


class PrescriptionItem(BaseModel):
    __tablename__ = "prescription_items"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    prescription_id = Column(UUID(as_uuid=True), ForeignKey("prescriptions.id", ondelete="CASCADE"), nullable=False, index=True)
    medicine_name = Column(String(255), nullable=False)
    brand_name = Column(String(255), nullable=True)
    dosage_form = Column(String(50), default="Gel", nullable=False)  # Gel, Cream, Tablet, Lotion, Shampoo...
    strength = Column(String(50), nullable=True)  # 0.1%, 20mg, 500mg...
    frequency = Column(String(100), default="Once daily at night", nullable=False)  # OD, BD, TDS, Night
    timing = Column(String(100), default="At bedtime", nullable=True)
    duration = Column(String(100), default="30 days", nullable=False)
    quantity = Column(String(50), default="1 Tube", nullable=True)
    instructions = Column(Text, nullable=True)  # "Apply thin layer to affected spots"

    prescription = relationship("Prescription", back_populates="items")
