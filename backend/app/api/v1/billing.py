from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, status, Query
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from sqlalchemy import func
from typing import List, Optional
from uuid import UUID
from datetime import date, datetime

from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.dependencies import require_permission, require_any_permission
from app.core.tenant import (
    verify_clinic_doctor,
    verify_clinic_encounter,
    ensure_safe_upload_path,
)
from app.models.user import User
from app.models.billing import Invoice, InvoiceItem, Payment, PatientLedger
from app.models.patient import Patient
from app.models.clinic import Doctor, Clinic, ClinicSettings
from app.schemas.billing import (
    InvoiceCreate,
    InvoiceResponse,
    InvoiceItemResponse,
    PaymentCreate,
    PaymentResponse,
    PatientLedgerResponse
)

router = APIRouter()


@router.post("", response_model=InvoiceResponse, status_code=status.HTTP_201_CREATED)
@router.post("/", response_model=InvoiceResponse, status_code=status.HTTP_201_CREATED, include_in_schema=False)
@router.post("/invoices", response_model=InvoiceResponse, status_code=status.HTTP_201_CREATED, include_in_schema=False)
def create_invoice(
    invoice_in: InvoiceCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("billing:write"))
):
    """Generate sequential tax invoice with line items and ledger entry"""
    if not invoice_in.items:
        raise HTTPException(status_code=400, detail="Invoice must contain at least one item")

    patient = db.query(Patient).filter(
        Patient.id == invoice_in.patient_id,
        Patient.clinic_id == current_user.clinic_id,
        Patient.is_deleted == False
    ).first()
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found")
    if invoice_in.doctor_id is not None:
        verify_clinic_doctor(db, current_user.clinic_id, invoice_in.doctor_id)
    if invoice_in.encounter_id is not None:
        verify_clinic_encounter(
            db,
            current_user.clinic_id,
            invoice_in.encounter_id,
            patient_id=invoice_in.patient_id,
        )

    # Generate sequential invoice number INV-YYYY-XXXX
    current_year = date.today().year
    count = db.query(Invoice).filter(Invoice.clinic_id == current_user.clinic_id).count()
    inv_number = f"INV-{current_year}-{(count + 1):04d}"

    # Server-side authoritative total calculation (prevents negative/client-tampered totals)
    computed_items = []
    subtotal = 0.0
    discount = 0.0
    for item in invoice_in.items:
        gross = round(item.unit_price * item.quantity, 2)
        if item.discount_amount > gross:
            raise HTTPException(status_code=400, detail=f"Discount cannot exceed item gross price for '{item.item_name}'")
        line_total = round(gross - item.discount_amount, 2)
        subtotal += line_total
        discount += item.discount_amount
        computed_items.append((item, line_total))

    tax_amount = round((subtotal * invoice_in.tax_rate) / 100.0, 2)
    total_amount = round(subtotal + tax_amount, 2)

    invoice = Invoice(
        clinic_id=current_user.clinic_id,
        patient_id=invoice_in.patient_id,
        doctor_id=invoice_in.doctor_id,
        encounter_id=invoice_in.encounter_id,
        invoice_number=inv_number,
        invoice_date=invoice_in.invoice_date,
        subtotal=subtotal,
        discount_amount=discount,
        tax_rate=invoice_in.tax_rate,
        tax_amount=tax_amount,
        total_amount=total_amount,
        amount_paid=0.0,
        balance_amount=total_amount,
        status="UNPAID",
        notes=invoice_in.notes
    )
    db.add(invoice)
    db.flush()

    # Add items
    for item, line_total in computed_items:
        db_item = InvoiceItem(
            clinic_id=current_user.clinic_id,
            invoice_id=invoice.id,
            item_type=item.item_type,
            reference_id=item.reference_id,
            item_name=item.item_name,
            unit_price=item.unit_price,
            quantity=item.quantity,
            discount_amount=item.discount_amount,
            tax_amount=item.tax_amount,
            total_price=line_total
        )
        db.add(db_item)

    # Update patient financial ledger (Debit)
    last_ledger = db.query(PatientLedger).filter(
        PatientLedger.patient_id == patient.id,
        PatientLedger.clinic_id == current_user.clinic_id
    ).order_by(PatientLedger.created_at.desc()).first()
    prev_balance = last_ledger.running_balance if last_ledger else 0.0

    ledger_entry = PatientLedger(
        clinic_id=current_user.clinic_id,
        patient_id=patient.id,
        entry_date=invoice.invoice_date,
        entry_type="INVOICE",
        reference_number=inv_number,
        description=f"Invoice #{inv_number} ({len(invoice_in.items)} items)",
        debit=total_amount,
        credit=0.0,
        running_balance=prev_balance + total_amount
    )
    db.add(ledger_entry)

    db.commit()
    db.refresh(invoice)
    log_audit_event(
        db=db,
        clinic_id=current_user.clinic_id,
        user_id=current_user.id,
        action="CREATE_INVOICE",
        entity_type="Invoice",
        entity_id=str(invoice.id),
        details=f"Created invoice {inv_number} totaling {total_amount}",
    )

    return _build_invoice_response(invoice, db)


@router.get("", response_model=List[InvoiceResponse])
@router.get("/", response_model=List[InvoiceResponse], include_in_schema=False)
@router.get("/invoices", response_model=List[InvoiceResponse], include_in_schema=False)
def list_invoices(
    patient_id: Optional[UUID] = None,
    status: Optional[str] = None,
    limit: int = 100,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("billing:read"))
):
    """List clinic invoices with optional patient and status filters"""
    query = db.query(Invoice).filter(
        Invoice.clinic_id == current_user.clinic_id,
        Invoice.is_deleted == False
    )
    if patient_id:
        query = query.filter(Invoice.patient_id == patient_id)
    if status:
        query = query.filter(Invoice.status == status)

    invoices = query.order_by(Invoice.invoice_date.desc(), Invoice.created_at.desc()).limit(limit).all()
    return [_build_invoice_response(inv, db) for inv in invoices]


@router.get("/invoices/{invoice_id}", response_model=InvoiceResponse, include_in_schema=False)
@router.get("/{invoice_id}", response_model=InvoiceResponse)
def get_invoice(
    invoice_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("billing:read"))
):
    """Retrieve full invoice record with items and payments"""
    invoice = db.query(Invoice).filter(
        Invoice.id == invoice_id,
        Invoice.clinic_id == current_user.clinic_id,
        Invoice.is_deleted == False
    ).first()
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")

    return _build_invoice_response(invoice, db)


@router.post("/invoices/{invoice_id}/payments", response_model=PaymentResponse, status_code=status.HTTP_201_CREATED, include_in_schema=False)
@router.post("/{invoice_id}/payments", response_model=PaymentResponse, status_code=status.HTTP_201_CREATED)
def record_payment(
    invoice_id: UUID,
    payment_in: PaymentCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("billing:write"))
):
    """Collect payment against invoice (Cash, UPI, Card) and update ledger"""
    invoice = db.query(Invoice).filter(
        Invoice.id == invoice_id,
        Invoice.clinic_id == current_user.clinic_id,
        Invoice.is_deleted == False
    ).first()
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")

    if invoice.status == "PAID":
        raise HTTPException(status_code=400, detail="Invoice is already fully settled")

    if payment_in.amount <= 0:
        raise HTTPException(status_code=400, detail="Payment amount must be greater than zero")

    if payment_in.amount > invoice.balance_amount + 0.01:
        raise HTTPException(status_code=400, detail=f"Payment amount ({payment_in.amount}) exceeds remaining balance ({invoice.balance_amount})")

    # Generate sequential receipt number REC-YYYY-XXXX
    current_year = date.today().year
    count = db.query(Payment).filter(Payment.clinic_id == current_user.clinic_id).count()
    rec_number = f"REC-{current_year}-{(count + 1):04d}"

    payment = Payment(
        clinic_id=current_user.clinic_id,
        invoice_id=invoice.id,
        patient_id=invoice.patient_id,
        payment_number=rec_number,
        payment_date=date.today(),
        amount=payment_in.amount,
        payment_method=payment_in.payment_method,
        transaction_reference=payment_in.transaction_reference or payment_in.reference_number,
        received_by_user_id=current_user.id,
        notes=payment_in.notes
    )
    db.add(payment)

    # Update invoice balances
    invoice.amount_paid += payment_in.amount
    invoice.balance_amount = max(0.0, invoice.total_amount - invoice.amount_paid)
    if invoice.balance_amount <= 0:
        invoice.status = "PAID"
    else:
        invoice.status = "PARTIAL"

    # Update patient financial ledger (Credit)
    last_ledger = db.query(PatientLedger).filter(
        PatientLedger.patient_id == invoice.patient_id,
        PatientLedger.clinic_id == current_user.clinic_id
    ).order_by(PatientLedger.created_at.desc()).first()
    prev_balance = last_ledger.running_balance if last_ledger else 0.0

    ledger_entry = PatientLedger(
        clinic_id=current_user.clinic_id,
        patient_id=invoice.patient_id,
        entry_date=date.today(),
        entry_type="PAYMENT",
        reference_number=rec_number,
        description=f"Payment for {invoice.invoice_number} via {payment_in.payment_method}",
        debit=0.0,
        credit=payment_in.amount,
        running_balance=prev_balance - payment_in.amount
    )
    db.add(ledger_entry)

    db.commit()
    db.refresh(payment)
    log_audit_event(
        db=db,
        clinic_id=current_user.clinic_id,
        user_id=current_user.id,
        action="RECORD_PAYMENT",
        entity_type="Payment",
        entity_id=str(payment.id),
        details=f"Recorded payment {rec_number} of {payment_in.amount} via {payment_in.payment_method} for {invoice.invoice_number}",
    )

    return PaymentResponse.model_validate(payment)


from app.services.pdf_generator import generate_invoice_pdf

@router.get("/invoices/{invoice_id}/pdf", include_in_schema=False)
@router.get("/{invoice_id}/pdf")
def get_invoice_pdf(
    invoice_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("billing:read")),
):
    """Download A4 invoice & payment receipt PDF."""
    invoice = db.query(Invoice).filter(
        Invoice.id == invoice_id,
        Invoice.clinic_id == current_user.clinic_id,
        Invoice.is_deleted == False,
    ).first()
    if not invoice:
        raise HTTPException(status_code=404, detail="Invoice not found")

    clinic = db.query(Clinic).filter(Clinic.id == current_user.clinic_id).first()
    patient = db.query(Patient).filter(Patient.id == invoice.patient_id, Patient.clinic_id == current_user.clinic_id).first()
    doctor = (
        db.query(Doctor).filter(Doctor.id == invoice.doctor_id, Doctor.clinic_id == current_user.clinic_id).first()
        if invoice.doctor_id
        else None
    )

    inv_dict = {
        "clinic_name": clinic.name if clinic else "Ponytail Dermatology Clinic",
        "clinic_address": clinic.address if (clinic and clinic.address) else "",
        "clinic_phone": clinic.phone if (clinic and clinic.phone) else "",
        "invoice_number": invoice.invoice_number,
        "invoice_date": invoice.invoice_date.strftime("%d %b %Y"),
        "status": invoice.status,
        "patient_name": patient.full_name if patient else "Patient",
        "patient_number": patient.patient_id if patient else "",
        "patient_phone": patient.phone if patient else "",
        "doctor_name": doctor.full_name if doctor else "Clinic Consultation",
        "subtotal": invoice.subtotal,
        "discount_amount": invoice.discount_amount,
        "tax_rate": invoice.tax_rate,
        "tax_amount": invoice.tax_amount,
        "total_amount": invoice.total_amount,
        "amount_paid": invoice.amount_paid,
        "balance_amount": invoice.balance_amount,
        "items": [
            {
                "item_name": i.item_name,
                "item_type": i.item_type,
                "quantity": i.quantity,
                "unit_price": i.unit_price,
                "total_price": i.total_price,
            }
            for i in invoice.items if not i.is_deleted
        ],
    }
    pdf_path = generate_invoice_pdf(inv_dict, f"{invoice.invoice_number}.pdf")
    safe_pdf_path = ensure_safe_upload_path(pdf_path)
    return FileResponse(str(safe_pdf_path), media_type="application/pdf", filename=f"{invoice.invoice_number}.pdf")


@router.get("/ledger/{patient_id}", response_model=List[PatientLedgerResponse], include_in_schema=False)
@router.get("/patient/{patient_id}/ledger", response_model=List[PatientLedgerResponse])
def get_patient_ledger(
    patient_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("billing:read"))
):
    """Retrieve full audit-proof financial ledger for a patient"""
    entries = db.query(PatientLedger).filter(
        PatientLedger.patient_id == patient_id,
        PatientLedger.clinic_id == current_user.clinic_id,
        PatientLedger.is_deleted == False
    ).order_by(PatientLedger.entry_date.asc(), PatientLedger.created_at.asc()).all()

    return [PatientLedgerResponse.model_validate(e) for e in entries]


@router.get("/summary/daily")
def get_daily_collection_summary(
    summary_date: Optional[date] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_permission(["billing:read", "reports:read"]))
):
    """Get aggregated daily financial revenue and payment method breakdown"""
    target_date = summary_date or date.today()

    payments = db.query(Payment).filter(
        Payment.clinic_id == current_user.clinic_id,
        Payment.payment_date == target_date,
        Payment.is_deleted == False
    ).all()

    total_collected = sum(p.amount for p in payments)
    cash_total = sum(p.amount for p in payments if p.payment_method.lower() == "cash")
    upi_total = sum(p.amount for p in payments if "upi" in p.payment_method.lower())
    card_total = sum(p.amount for p in payments if "card" in p.payment_method.lower())
    other_total = total_collected - (cash_total + upi_total + card_total)

    invoices_today = db.query(Invoice).filter(
        Invoice.clinic_id == current_user.clinic_id,
        Invoice.invoice_date == target_date,
        Invoice.is_deleted == False
    ).all()

    total_billed = sum(i.total_amount for i in invoices_today)
    total_balance_pending = sum(i.balance_amount for i in invoices_today)

    return {
        "date": target_date,
        "total_billed": round(total_billed, 2),
        "total_collected": round(total_collected, 2),
        "balance_pending": round(total_balance_pending, 2),
        "by_payment_method": {
            "cash": round(cash_total, 2),
            "upi": round(upi_total, 2),
            "card": round(card_total, 2),
            "other": round(other_total, 2),
        },
        "invoices_count": len(invoices_today),
        "payments_count": len(payments)
    }


def _build_invoice_response(invoice: Invoice, db: Session) -> InvoiceResponse:
    patient = db.query(Patient).filter(Patient.id == invoice.patient_id, Patient.clinic_id == invoice.clinic_id).first()
    patient_name = f"{patient.first_name} {patient.last_name}" if patient else "Patient"
    patient_number = patient.patient_id if patient else ""

    doctor_name = None
    if invoice.doctor_id:
        doctor = db.query(Doctor).filter(Doctor.id == invoice.doctor_id, Doctor.clinic_id == invoice.clinic_id).first()
        if doctor and doctor.user:
            doctor_name = f"Dr. {doctor.user.full_name}"

    items = [InvoiceItemResponse.model_validate(it) for it in invoice.items if not it.is_deleted]
    payments = [PaymentResponse.model_validate(p) for p in invoice.payments if not p.is_deleted]

    return InvoiceResponse(
        id=invoice.id,
        clinic_id=invoice.clinic_id,
        patient_id=invoice.patient_id,
        doctor_id=invoice.doctor_id,
        encounter_id=invoice.encounter_id,
        invoice_number=invoice.invoice_number,
        invoice_date=invoice.invoice_date,
        subtotal=invoice.subtotal,
        discount_amount=invoice.discount_amount,
        tax_rate=invoice.tax_rate,
        tax_amount=invoice.tax_amount,
        total_amount=invoice.total_amount,
        amount_paid=invoice.amount_paid,
        balance_amount=invoice.balance_amount,
        status=invoice.status,
        notes=invoice.notes,
        created_at=invoice.created_at,
        patient_name=patient_name,
        patient_number=patient_number,
        doctor_name=doctor_name,
        items=items,
        payments=payments
    )
