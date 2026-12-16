from pydantic import BaseModel, Field, ConfigDict
from typing import Optional, List
from datetime import date, datetime
from uuid import UUID


class InvoiceItemCreate(BaseModel):
    item_type: str = "CONSULTATION"  # CONSULTATION, PROCEDURE, PHARMACY, PACKAGE
    reference_id: Optional[UUID] = None
    item_name: str = Field(..., min_length=1, max_length=255)
    unit_price: float = Field(..., ge=0.0, le=10000000.0)
    quantity: int = Field(1, ge=1, le=10000)
    discount_amount: float = Field(0.0, ge=0.0, le=10000000.0)
    tax_amount: float = Field(0.0, ge=0.0, le=10000000.0)
    total_price: float = Field(..., ge=0.0, le=10000000.0)


class InvoiceItemResponse(InvoiceItemCreate):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    invoice_id: UUID


class PaymentCreate(BaseModel):
    invoice_id: Optional[UUID] = None
    amount: float = Field(..., gt=0.0, le=10000000.0)
    payment_method: str = "Cash"  # Cash, UPI, Credit Card, Debit Card, Net Banking
    transaction_reference: Optional[str] = None
    reference_number: Optional[str] = None
    notes: Optional[str] = None


class PaymentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    invoice_id: UUID
    patient_id: UUID
    payment_number: str
    payment_date: date
    amount: float
    payment_method: str
    transaction_reference: Optional[str] = None
    notes: Optional[str] = None
    created_at: datetime


class InvoiceCreate(BaseModel):
    patient_id: UUID
    doctor_id: Optional[UUID] = None
    encounter_id: Optional[UUID] = None
    invoice_date: date = Field(default_factory=date.today)
    items: List[InvoiceItemCreate] = Field(default_factory=list)
    tax_rate: float = Field(0.0, ge=0.0, le=100.0)  # GST %
    notes: Optional[str] = None


class InvoiceResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    patient_id: UUID
    doctor_id: Optional[UUID] = None
    encounter_id: Optional[UUID] = None
    invoice_number: str
    invoice_date: date
    subtotal: float
    discount_amount: float
    tax_rate: float
    tax_amount: float
    total_amount: float
    amount_paid: float
    balance_amount: float
    status: str
    notes: Optional[str] = None
    created_at: datetime

    patient_name: Optional[str] = None
    patient_number: Optional[str] = None
    doctor_name: Optional[str] = None

    items: List[InvoiceItemResponse] = Field(default_factory=list)
    payments: List[PaymentResponse] = Field(default_factory=list)


class PatientLedgerResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    patient_id: UUID
    entry_date: date
    entry_type: str
    reference_number: str
    description: Optional[str] = None
    debit: float
    credit: float
    running_balance: float
    created_at: datetime
