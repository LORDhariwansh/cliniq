import uuid
from sqlalchemy import Column, String, Integer, Float, Date, Boolean, ForeignKey, Text, JSON, Numeric
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship
from app.core.database import BaseModel


class Invoice(BaseModel):
    __tablename__ = "invoices"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    patient_id = Column(UUID(as_uuid=True), ForeignKey("patients.id", ondelete="CASCADE"), nullable=False, index=True)
    doctor_id = Column(UUID(as_uuid=True), ForeignKey("doctors.id", ondelete="SET NULL"), nullable=True, index=True)
    encounter_id = Column(UUID(as_uuid=True), ForeignKey("encounters.id", ondelete="SET NULL"), nullable=True, index=True)
    invoice_number = Column(String(50), unique=True, nullable=False, index=True)  # INV-2026-0001
    invoice_date = Column(Date, nullable=False, index=True)
    subtotal = Column(Float, default=0.0, nullable=False)
    discount_amount = Column(Float, default=0.0, nullable=False)
    tax_rate = Column(Float, default=0.0, nullable=False)  # GST percentage
    tax_amount = Column(Float, default=0.0, nullable=False)
    total_amount = Column(Float, default=0.0, nullable=False)
    amount_paid = Column(Float, default=0.0, nullable=False)
    balance_amount = Column(Float, default=0.0, nullable=False)
    status = Column(String(20), default="UNPAID", nullable=False)  # UNPAID, PARTIAL, PAID, CANCELLED
    notes = Column(Text, nullable=True)

    # Relationships
    patient = relationship("Patient")
    doctor = relationship("Doctor")
    encounter = relationship("Encounter")
    items = relationship("InvoiceItem", back_populates="invoice", cascade="all, delete-orphan")
    payments = relationship("Payment", back_populates="invoice", cascade="all, delete-orphan")


class InvoiceItem(BaseModel):
    __tablename__ = "invoice_items"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    invoice_id = Column(UUID(as_uuid=True), ForeignKey("invoices.id", ondelete="CASCADE"), nullable=False, index=True)
    item_type = Column(String(50), default="CONSULTATION", nullable=False)  # CONSULTATION, PROCEDURE, PHARMACY, PACKAGE
    reference_id = Column(UUID(as_uuid=True), nullable=True)  # procedure_id or package_id
    item_name = Column(String(255), nullable=False)
    unit_price = Column(Float, nullable=False)
    quantity = Column(Integer, default=1, nullable=False)
    discount_amount = Column(Float, default=0.0, nullable=False)
    tax_amount = Column(Float, default=0.0, nullable=False)
    total_price = Column(Float, nullable=False)

    invoice = relationship("Invoice", back_populates="items")


class Payment(BaseModel):
    __tablename__ = "payments"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    invoice_id = Column(UUID(as_uuid=True), ForeignKey("invoices.id", ondelete="CASCADE"), nullable=False, index=True)
    patient_id = Column(UUID(as_uuid=True), ForeignKey("patients.id", ondelete="CASCADE"), nullable=False, index=True)
    payment_number = Column(String(50), unique=True, nullable=False, index=True)  # REC-2026-0001
    payment_date = Column(Date, nullable=False, index=True)
    amount = Column(Float, nullable=False)
    payment_method = Column(String(50), default="Cash", nullable=False)  # Cash, UPI, Credit Card, Debit Card, Net Banking
    transaction_reference = Column(String(100), nullable=True)  # UPI Ref / Card Last 4
    received_by_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    notes = Column(Text, nullable=True)

    invoice = relationship("Invoice", back_populates="payments")
    patient = relationship("Patient")
    received_by = relationship("User")


class PatientLedger(BaseModel):
    __tablename__ = "patient_ledger"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    patient_id = Column(UUID(as_uuid=True), ForeignKey("patients.id", ondelete="CASCADE"), nullable=False, index=True)
    entry_date = Column(Date, nullable=False, index=True)
    entry_type = Column(String(50), nullable=False)  # INVOICE, PAYMENT, REFUND, ADJUSTMENT
    reference_number = Column(String(50), nullable=False)  # INV-2026-0001 or REC-2026-0001
    description = Column(String(255), nullable=True)
    debit = Column(Float, default=0.0, nullable=False)   # Increases debt
    credit = Column(Float, default=0.0, nullable=False)  # Decreases debt
    running_balance = Column(Float, default=0.0, nullable=False)

    patient = relationship("Patient")
