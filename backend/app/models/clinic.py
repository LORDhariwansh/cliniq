import uuid
from sqlalchemy import Column, String, Integer, Float, Boolean, ForeignKey, Text, JSON
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship
from app.core.database import BaseModel


class Clinic(BaseModel):
    __tablename__ = "clinics"

    name = Column(String(255), nullable=False)
    code = Column(String(50), unique=True, nullable=False, index=True)
    phone = Column(String(50), nullable=True)
    email = Column(String(255), nullable=True)
    address = Column(Text, nullable=True)
    city = Column(String(100), nullable=True)
    state = Column(String(100), nullable=True)
    postal_code = Column(String(20), nullable=True)
    tax_id = Column(String(50), nullable=True)  # GST / Registration
    logo_url = Column(String(500), nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)

    # Relationships
    settings = relationship("ClinicSettings", back_populates="clinic", uselist=False, cascade="all, delete-orphan")
    users = relationship("User", back_populates="clinic")
    doctors = relationship("Doctor", back_populates="clinic")
    rooms = relationship("Room", back_populates="clinic")


class ClinicSettings(BaseModel):
    __tablename__ = "clinic_settings"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, unique=True, index=True)
    currency = Column(String(10), default="INR", nullable=False)
    currency_symbol = Column(String(5), default="₹", nullable=False)
    timezone = Column(String(50), default="Asia/Kolkata", nullable=False)
    default_consultation_fee = Column(Float, default=500.0, nullable=False)
    default_follow_up_fee = Column(Float, default=300.0, nullable=False)
    default_appointment_duration = Column(Integer, default=15, nullable=False)  # in minutes
    working_hours = Column(JSON, default=dict)  # {"monday": {"start": "09:00", "end": "20:00"}}
    weekly_holidays = Column(JSON, default=list)  # ["Sunday"]
    invoice_prefix = Column(String(20), default="INV-", nullable=False)
    patient_id_prefix = Column(String(20), default="PT-", nullable=False)
    prescription_prefix = Column(String(20), default="RX-", nullable=False)
    receipt_prefix = Column(String(20), default="REC-", nullable=False)
    default_tax_rate = Column(Float, default=0.0, nullable=False)  # Health services often 0% GST
    prescription_footer = Column(Text, default="Thank you for visiting. Please follow dosage instructions carefully.", nullable=True)
    invoice_footer = Column(Text, default="Wishing you good health.", nullable=True)
    payment_methods = Column(JSON, default=lambda: ["Cash", "UPI", "Card", "Bank Transfer"])
    print_format = Column(String(20), default="A4", nullable=False)  # A4, Thermal-80mm
    # Clinic Operations & Automated FAQ Profile Fields
    google_maps_url = Column(String(500), nullable=True)
    emergency_contact = Column(String(50), nullable=True)
    emergency_instructions = Column(
        Text,
        default="If you are experiencing a severe allergic reaction, difficulty breathing, or life-threatening emergency, please call 108/112 or visit the nearest hospital emergency department immediately.",
        nullable=True,
    )
    parking_info = Column(String(255), nullable=True)
    home_consultation_available = Column(Boolean, default=False, nullable=False, server_default="false")
    lab_test_info = Column(Text, nullable=True)
    departments = Column(JSON, default=lambda: ["Dermatology", "Trichology", "Cosmetology & Lasers"])

    clinic = relationship("Clinic", back_populates="settings")


class Doctor(BaseModel):
    __tablename__ = "doctors"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, unique=True)
    full_name = Column(String(255), nullable=False)
    qualification = Column(String(255), default="MBBS, MD (Dermatology)", nullable=False)
    specialization = Column(String(255), default="Dermatologist & Cosmetologist", nullable=False)
    department = Column(String(100), default="Dermatology", nullable=False, server_default="Dermatology")
    registration_number = Column(String(100), nullable=False)  # Medical Council Registration
    phone = Column(String(50), nullable=True)
    email = Column(String(255), nullable=True)
    consultation_fee = Column(Float, default=500.0, nullable=False)
    appointment_duration = Column(Integer, default=15, nullable=False)
    signature_image_url = Column(String(500), nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)

    clinic = relationship("Clinic", back_populates="doctors")
    user = relationship("User", back_populates="doctor_profile")


class Room(BaseModel):
    __tablename__ = "rooms"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(100), nullable=False)  # e.g., "Consultation Room 1", "Laser Suite"
    room_type = Column(String(50), default="Consultation", nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)

    clinic = relationship("Clinic", back_populates="rooms")
