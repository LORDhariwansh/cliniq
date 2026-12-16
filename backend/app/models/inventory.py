import uuid
from sqlalchemy import Column, String, Integer, Float, Date, Boolean, ForeignKey, Text, JSON
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship
from app.core.database import BaseModel


class Supplier(BaseModel):
    __tablename__ = "suppliers"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(255), nullable=False, index=True)
    contact_person = Column(String(100), nullable=True)
    phone = Column(String(50), nullable=False)
    email = Column(String(255), nullable=True)
    gstin = Column(String(50), nullable=True)
    address = Column(Text, nullable=True)
    city = Column(String(100), nullable=True)
    state = Column(String(100), nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)


class Medicine(BaseModel):
    __tablename__ = "medicines"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    name = Column(String(255), nullable=False, index=True)
    brand_name = Column(String(255), nullable=True, index=True)
    generic_name = Column(String(255), nullable=False, index=True)
    category = Column(String(100), default="Topical", nullable=False)  # Topical, Oral Tablet, Oral Capsule, Cleanser, Sunscreen, Consumable
    dosage_form = Column(String(50), default="Gel", nullable=False)  # Gel, Cream, Ointment, Lotion, Shampoo, Tablet, Capsule
    strength = Column(String(50), nullable=True)  # 0.1%, 15g, 20mg
    hsn_code = Column(String(50), default="3004", nullable=False)
    gst_rate = Column(Float, default=12.0, nullable=False)  # 5%, 12%, 18%
    reorder_level = Column(Integer, default=5, nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)

    batches = relationship("InventoryBatch", back_populates="medicine", cascade="all, delete-orphan")


class InventoryBatch(BaseModel):
    __tablename__ = "inventory_batches"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    medicine_id = Column(UUID(as_uuid=True), ForeignKey("medicines.id", ondelete="CASCADE"), nullable=False, index=True)
    supplier_id = Column(UUID(as_uuid=True), ForeignKey("suppliers.id", ondelete="SET NULL"), nullable=True)
    batch_number = Column(String(100), nullable=False, index=True)
    manufacturing_date = Column(Date, nullable=True)
    expiry_date = Column(Date, nullable=False, index=True)
    mrp = Column(Float, nullable=False)
    purchase_rate = Column(Float, nullable=False)
    current_stock = Column(Integer, default=0, nullable=False)
    unit_measure = Column(String(50), default="Pack", nullable=False)  # Pack, Tube, Bottle, Strip

    medicine = relationship("Medicine", back_populates="batches")
    supplier = relationship("Supplier")


class PharmacySale(BaseModel):
    __tablename__ = "pharmacy_sales"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    patient_id = Column(UUID(as_uuid=True), ForeignKey("patients.id", ondelete="SET NULL"), nullable=True, index=True)
    prescription_id = Column(UUID(as_uuid=True), ForeignKey("prescriptions.id", ondelete="SET NULL"), nullable=True, index=True)
    invoice_id = Column(UUID(as_uuid=True), ForeignKey("invoices.id", ondelete="SET NULL"), nullable=True, index=True)
    sale_number = Column(String(50), unique=True, nullable=False, index=True)  # PH-2026-0001
    sale_date = Column(Date, nullable=False, index=True)
    subtotal = Column(Float, default=0.0, nullable=False)
    tax_amount = Column(Float, default=0.0, nullable=False)
    discount_amount = Column(Float, default=0.0, nullable=False)
    total_amount = Column(Float, default=0.0, nullable=False)
    payment_method = Column(String(50), default="Cash", nullable=False)
    status = Column(String(20), default="COMPLETED", nullable=False)

    patient = relationship("Patient")
    prescription = relationship("Prescription")
    items = relationship("PharmacySaleItem", back_populates="sale", cascade="all, delete-orphan")


class PharmacySaleItem(BaseModel):
    __tablename__ = "pharmacy_sale_items"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    sale_id = Column(UUID(as_uuid=True), ForeignKey("pharmacy_sales.id", ondelete="CASCADE"), nullable=False, index=True)
    batch_id = Column(UUID(as_uuid=True), ForeignKey("inventory_batches.id", ondelete="RESTRICT"), nullable=False, index=True)
    medicine_name = Column(String(255), nullable=False)
    batch_number = Column(String(100), nullable=False)
    expiry_date = Column(Date, nullable=False)
    quantity = Column(Integer, default=1, nullable=False)
    unit_price = Column(Float, nullable=False)
    total_price = Column(Float, nullable=False)

    sale = relationship("PharmacySale", back_populates="items")
    batch = relationship("InventoryBatch")
