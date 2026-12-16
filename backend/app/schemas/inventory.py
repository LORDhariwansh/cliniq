from pydantic import BaseModel, Field, ConfigDict
from typing import Optional, List
from datetime import date, datetime
from uuid import UUID


class SupplierCreate(BaseModel):
    name: str
    contact_person: Optional[str] = None
    phone: str
    email: Optional[str] = None
    gstin: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    is_active: bool = True


class SupplierResponse(SupplierCreate):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    created_at: datetime


class MedicineCreate(BaseModel):
    name: str
    brand_name: Optional[str] = None
    generic_name: str
    category: str = "Topical"
    dosage_form: str = "Gel"
    strength: Optional[str] = None
    hsn_code: str = "3004"
    gst_rate: float = Field(12.0, ge=0.0, le=100.0)
    reorder_level: int = Field(5, ge=0)
    is_active: bool = True


class InventoryBatchCreate(BaseModel):
    medicine_id: UUID
    supplier_id: Optional[UUID] = None
    batch_number: str
    manufacturing_date: Optional[date] = None
    expiry_date: date
    mrp: float = Field(..., ge=0.0)
    purchase_rate: float = Field(..., ge=0.0)
    current_stock: int = Field(..., ge=0)
    unit_measure: str = "Pack"


class InventoryBatchResponse(InventoryBatchCreate):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    created_at: datetime
    medicine_name: Optional[str] = None
    brand_name: Optional[str] = None


class MedicineResponse(MedicineCreate):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    created_at: datetime
    total_stock: int = 0
    batches: List[InventoryBatchResponse] = Field(default_factory=list)


class PharmacySaleItemCreate(BaseModel):
    batch_id: UUID
    quantity: int = Field(1, ge=1)
    unit_price: float = Field(..., ge=0.0)
    total_price: float = Field(..., ge=0.0)


class PharmacySaleCreate(BaseModel):
    patient_id: Optional[UUID] = None
    prescription_id: Optional[UUID] = None
    items: List[PharmacySaleItemCreate]
    payment_method: str = "Cash"


class PharmacySaleResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    patient_id: Optional[UUID] = None
    prescription_id: Optional[UUID] = None
    sale_number: str
    sale_date: date
    subtotal: float
    tax_amount: float
    discount_amount: float
    total_amount: float
    payment_method: str
    status: str
    created_at: datetime
    patient_name: Optional[str] = None
