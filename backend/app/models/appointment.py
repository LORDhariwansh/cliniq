import uuid
from sqlalchemy import Column, String, Integer, Date, Time, Boolean, ForeignKey, Text, JSON
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship
from app.core.database import BaseModel


class Appointment(BaseModel):
    __tablename__ = "appointments"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    patient_id = Column(UUID(as_uuid=True), ForeignKey("patients.id", ondelete="CASCADE"), nullable=False, index=True)
    doctor_id = Column(UUID(as_uuid=True), ForeignKey("doctors.id", ondelete="CASCADE"), nullable=False, index=True)
    room_id = Column(UUID(as_uuid=True), ForeignKey("rooms.id", ondelete="SET NULL"), nullable=True)
    appointment_number = Column(String(50), unique=True, nullable=False, index=True)  # APT-2026-0001
    appointment_date = Column(Date, nullable=False, index=True)
    start_time = Column(Time, nullable=False)
    end_time = Column(Time, nullable=False)
    duration_minutes = Column(Integer, default=15, nullable=False)
    appointment_type = Column(String(50), default="Consultation", nullable=False)  # Consultation, Follow-up, Procedure, Laser
    status = Column(String(50), default="BOOKED", nullable=False, index=True)
    # Statuses: BOOKED, CONFIRMED, ARRIVED, WAITING, IN_CONSULTATION, COMPLETED, CANCELLED, NO_SHOW, RESCHEDULED
    token_number = Column(Integer, nullable=True)  # Daily queue token
    source = Column(String(50), default="FRONT_DESK", nullable=False)  # FRONT_DESK, PHONE, WHATSAPP, WEBSITE
    chief_complaint = Column(Text, nullable=True)
    notes = Column(Text, nullable=True)
    cancellation_reason = Column(Text, nullable=True)
    is_override = Column(Boolean, default=False, nullable=False)
    override_reason = Column(Text, nullable=True)

    # Relationships
    patient = relationship("Patient", back_populates="appointments")
    doctor = relationship("Doctor")
    room = relationship("Room")


class DoctorSchedule(BaseModel):
    __tablename__ = "doctor_schedules"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    doctor_id = Column(UUID(as_uuid=True), ForeignKey("doctors.id", ondelete="CASCADE"), nullable=False, index=True)
    day_of_week = Column(String(20), nullable=False)  # Monday, Tuesday...
    start_time = Column(Time, nullable=False)
    end_time = Column(Time, nullable=False)
    slot_duration = Column(Integer, default=15, nullable=False)
    max_patients = Column(Integer, default=30, nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)


class ClinicHoliday(BaseModel):
    __tablename__ = "clinic_holidays"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    holiday_date = Column(Date, nullable=False, index=True)
    name = Column(String(100), nullable=False)
    description = Column(Text, nullable=True)
