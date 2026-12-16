import os
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from typing import List, Optional
from uuid import UUID
from datetime import date

from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.dependencies import require_permission
from app.core.tenant import verify_clinic_encounter, ensure_safe_upload_path
from app.models.user import User
from app.models.prescription import Prescription, PrescriptionItem
from app.models.patient import Patient
from app.models.clinic import Doctor, Clinic, ClinicSettings
from app.schemas.prescription import (
    PrescriptionCreate,
    PrescriptionResponse,
    PrescriptionItemResponse,
    MedicineQuickItem
)
from app.services.pdf_generator import generate_prescription_pdf

router = APIRouter()

# Popular Dermatology Formulations Master
DERMATOLOGY_MEDICINES = [
    MedicineQuickItem(name="Clindamycin 1% + Adapalene 0.1% Gel", brand="Deriva-CMS", form="Gel", strength="15g", frequency="Once daily at night", instructions="Apply pea-sized amount to affected areas after washing."),
    MedicineQuickItem(name="Benzoyl Peroxide 2.5% Gel", brand="Benzac AC", form="Gel", strength="30g", frequency="Once daily in morning", instructions="Apply thin layer. Avoid contact with hair or colored fabrics."),
    MedicineQuickItem(name="Azelaic Acid 20% Cream", brand="Aziderm 20%", form="Cream", strength="15g", frequency="Twice daily", instructions="Gently massage into hyperpigmented spots."),
    MedicineQuickItem(name="Tretinoin 0.025% Cream", brand="Retino-A", form="Cream", strength="20g", frequency="Alternate nights", instructions="Apply tiny amount at night. Mandatory sunscreen next morning."),
    MedicineQuickItem(name="Kligman's Formula (HQ 2% + Tretinoin 0.025% + Fluocinolone 0.01%)", brand="SkinLite", form="Cream", strength="15g", frequency="Once daily at night", instructions="Strict night application for max 6-8 weeks."),
    MedicineQuickItem(name="Mineral Sunscreen SPF 50+ PA++++", brand="La Shield / UV Doux", form="Gel", strength="50g", frequency="Every 3 hours", instructions="Apply 2 fingers length 20 mins before sun exposure."),
    MedicineQuickItem(name="Ceramide & Hyaluronic Acid Barrier Cream", brand="Cetaphil / CeraVe", form="Cream", strength="100g", frequency="Twice daily", instructions="Apply to damp skin after bath."),
    MedicineQuickItem(name="Luliconazole 1% Cream", brand="Lulifin", form="Cream", strength="30g", frequency="Once daily", instructions="Apply 2cm beyond red margins for 3 weeks."),
    MedicineQuickItem(name="Itraconazole 100mg Capsules", brand="Canditral / Itaspor", form="Capsule", strength="100mg", frequency="Twice daily after meals", instructions="Take immediately after fatty meal with full glass of water."),
    MedicineQuickItem(name="Levocetirizine 5mg Tablets", brand="Levocet", form="Tablet", strength="5mg", frequency="Once daily at bedtime", instructions="Take at night for itching relief."),
    MedicineQuickItem(name="Doxycycline 100mg Tablets", brand="Doryx", form="Tablet", strength="100mg", frequency="Once daily after lunch", instructions="Take with full glass of water, do not lie down for 30 minutes."),
    MedicineQuickItem(name="Isotretinoin 20mg Capsules", brand="Isotroin 20", form="Capsule", strength="20mg", frequency="Once daily after dinner", instructions="Strict contraception required. Do not donate blood."),
    MedicineQuickItem(name="Minoxidil 5% Topical Solution", brand="Mintop / Morr 5%", form="Solution", strength="60ml", frequency="1ml twice daily", instructions="Apply with dropper to dry scalp and massage gently."),
    MedicineQuickItem(name="Ketoconazole 2% + Zinc Pyrithione 1% Shampoo", brand="Scalpe Pro", form="Shampoo", strength="100ml", frequency="Twice weekly", instructions="Leave on wet scalp for 5 minutes before rinsing."),
    MedicineQuickItem(name="Calcipotriol 0.005% + Betamethasone 0.05% Ointment", brand="Daivobet", form="Ointment", strength="30g", frequency="Once daily", instructions="Apply to psoriatic plaques only."),
    MedicineQuickItem(name="Mupirocin 2% Ointment", brand="Bactroban / T-Bact", form="Ointment", strength="15g", frequency="Thrice daily", instructions="Apply to infected or crusted lesions."),
]


@router.get("/quick-medicines", response_model=List[MedicineQuickItem])
def get_quick_medicines(current_user: User = Depends(require_permission("prescriptions:read"))):
    """Retrieve pre-populated dermatology topicals and systemics master catalogue"""
    return DERMATOLOGY_MEDICINES


@router.get("", response_model=List[PrescriptionResponse])
@router.get("/", response_model=List[PrescriptionResponse], include_in_schema=False)
def list_prescriptions(
    patient_id: Optional[UUID] = None,
    rx_date: Optional[date] = None,
    limit: int = 100,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("prescriptions:read")),
):
    """List prescriptions filtered optionally by patient_id or date."""
    query = db.query(Prescription).filter(
        Prescription.clinic_id == current_user.clinic_id,
        Prescription.is_deleted == False,
    )
    if patient_id:
        query = query.filter(Prescription.patient_id == patient_id)
    if rx_date:
        query = query.filter(Prescription.prescription_date == rx_date)
    rx_list = query.order_by(Prescription.prescription_date.desc(), Prescription.created_at.desc()).limit(limit).all()
    return [_build_prescription_response(r, db) for r in rx_list]


@router.post("", response_model=PrescriptionResponse, status_code=status.HTTP_201_CREATED)
@router.post("/", response_model=PrescriptionResponse, status_code=status.HTTP_201_CREATED, include_in_schema=False)
def create_prescription(
    prescription_in: PrescriptionCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("prescriptions:write"))
):
    """Create a digital prescription with medicine items and generate PDF"""
    # Verify patient
    patient = db.query(Patient).filter(
        Patient.id == prescription_in.patient_id,
        Patient.clinic_id == current_user.clinic_id,
        Patient.is_deleted == False
    ).first()
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found")

    # Verify doctor
    doctor = db.query(Doctor).filter(
        Doctor.id == prescription_in.doctor_id,
        Doctor.clinic_id == current_user.clinic_id,
        Doctor.is_active == True
    ).first()
    if not doctor:
        raise HTTPException(status_code=404, detail="Doctor not found")
    if prescription_in.encounter_id is not None:
        verify_clinic_encounter(
            db,
            current_user.clinic_id,
            prescription_in.encounter_id,
            patient_id=prescription_in.patient_id,
        )

    # Generate sequential prescription number RX-YYYY-XXXX
    current_year = date.today().year
    count = db.query(Prescription).filter(
        Prescription.clinic_id == current_user.clinic_id
    ).count()
    rx_number = f"RX-{current_year}-{(count + 1):04d}"

    prescription = Prescription(
        clinic_id=current_user.clinic_id,
        patient_id=prescription_in.patient_id,
        doctor_id=prescription_in.doctor_id,
        encounter_id=prescription_in.encounter_id,
        prescription_number=rx_number,
        prescription_date=prescription_in.prescription_date,
        diagnosis_summary=prescription_in.diagnosis_summary,
        general_advice=prescription_in.general_advice,
        investigations_advised=prescription_in.investigations_advised,
        follow_up_days=prescription_in.follow_up_days
    )
    db.add(prescription)
    db.flush()

    # Add items
    for item in prescription_in.items:
        db_item = PrescriptionItem(
            clinic_id=current_user.clinic_id,
            prescription_id=prescription.id,
            medicine_name=item.medicine_name,
            brand_name=item.brand_name,
            dosage_form=item.dosage_form,
            strength=item.strength,
            frequency=item.frequency,
            timing=item.timing,
            duration=item.duration,
            quantity=item.quantity,
            instructions=item.instructions
        )
        db.add(db_item)

    # Generate PDF
    clinic = db.query(Clinic).filter(Clinic.id == current_user.clinic_id).first()
    clinic_settings = db.query(ClinicSettings).filter(ClinicSettings.clinic_id == current_user.clinic_id).first()

    patient_age = ""
    if patient.date_of_birth:
        today = date.today()
        patient_age = str(today.year - patient.date_of_birth.year - ((today.month, today.day) < (patient.date_of_birth.month, patient.date_of_birth.day)))

    rx_dict = {
        "clinic_name": clinic.name if clinic else "Ponytail Dermatology Clinic",
        "clinic_address": clinic.address if (clinic and clinic.address) else "104 Healthcare Boulevard",
        "clinic_phone": clinic.phone if (clinic and clinic.phone) else "+91 98765 43210",
        "clinic_email": clinic.email if (clinic and clinic.email) else "care@ponytailclinic.com",
        "prescription_number": rx_number,
        "prescription_date": prescription.prescription_date.strftime("%d %b %Y"),
        "doctor_name": f"Dr. {doctor.user.full_name}" if doctor and doctor.user else "Doctor",
        "doctor_registration": doctor.registration_number or "MCI-184920",
        "doctor_qualifications": doctor.qualification or "MBBS, MD (Dermatology)",
        "patient_name": f"{patient.first_name} {patient.last_name}",
        "patient_number": patient.patient_id,
        "patient_age": patient_age or "30",
        "patient_gender": patient.gender or "Unknown",
        "diagnosis_summary": prescription.diagnosis_summary,
        "general_advice": prescription.general_advice,
        "investigations_advised": prescription.investigations_advised,
        "follow_up_days": prescription.follow_up_days,
        "items": [
            {
                "medicine_name": i.medicine_name,
                "brand_name": i.brand_name,
                "dosage_form": i.dosage_form,
                "strength": i.strength,
                "frequency": i.frequency,
                "timing": i.timing,
                "duration": i.duration,
                "quantity": i.quantity,
                "instructions": i.instructions,
            }
            for i in prescription_in.items
        ]
    }

    try:
        pdf_path = generate_prescription_pdf(rx_dict, f"{rx_number}.pdf")
        prescription.pdf_path = pdf_path
    except Exception as e:
        print(f"Error generating prescription PDF: {e}")

    db.commit()
    db.refresh(prescription)

    log_audit_event(
        db=db,
        clinic_id=current_user.clinic_id,
        user_id=current_user.id,
        action="CREATE_PRESCRIPTION",
        entity_type="Prescription",
        entity_id=str(prescription.id),
        details=f"Signed prescription {rx_number} for patient {patient.patient_id}",
    )
    return _build_prescription_response(prescription, db)


@router.get("/patient/{patient_id}", response_model=List[PrescriptionResponse])
def get_patient_prescriptions(
    patient_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("prescriptions:read"))
):
    """List all prescriptions issued to a patient"""
    rx_list = db.query(Prescription).filter(
        Prescription.patient_id == patient_id,
        Prescription.clinic_id == current_user.clinic_id,
        Prescription.is_deleted == False
    ).order_by(Prescription.prescription_date.desc(), Prescription.created_at.desc()).all()

    return [_build_prescription_response(r, db) for r in rx_list]


@router.get("/{prescription_id}", response_model=PrescriptionResponse)
def get_prescription(
    prescription_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("prescriptions:read"))
):
    """Retrieve full prescription details and item list"""
    prescription = db.query(Prescription).filter(
        Prescription.id == prescription_id,
        Prescription.clinic_id == current_user.clinic_id,
        Prescription.is_deleted == False
    ).first()
    if not prescription:
        raise HTTPException(status_code=404, detail="Prescription not found")

    return _build_prescription_response(prescription, db)


@router.get("/{prescription_id}/pdf")
def get_prescription_pdf(
    prescription_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("prescriptions:read"))
):
    """Download the official clinic-branded A4 PDF prescription"""
    prescription = db.query(Prescription).filter(
        Prescription.id == prescription_id,
        Prescription.clinic_id == current_user.clinic_id,
        Prescription.is_deleted == False
    ).first()
    if not prescription:
        raise HTTPException(status_code=404, detail="Prescription not found")

    if not prescription.pdf_path or not os.path.exists(prescription.pdf_path):
        # Regenerate on the fly if missing
        doctor = db.query(Doctor).filter(Doctor.id == prescription.doctor_id, Doctor.clinic_id == current_user.clinic_id).first()
        patient = db.query(Patient).filter(Patient.id == prescription.patient_id, Patient.clinic_id == current_user.clinic_id).first()
        clinic = db.query(Clinic).filter(Clinic.id == current_user.clinic_id).first()
        clinic_settings = db.query(ClinicSettings).filter(ClinicSettings.clinic_id == current_user.clinic_id).first()

        patient_age = ""
        if patient.date_of_birth:
            today = date.today()
            patient_age = str(today.year - patient.date_of_birth.year - ((today.month, today.day) < (patient.date_of_birth.month, patient.date_of_birth.day)))

        rx_dict = {
            "clinic_name": clinic.name if clinic else "Ponytail Dermatology Clinic",
            "clinic_address": clinic.address if (clinic and clinic.address) else "104 Healthcare Boulevard",
            "clinic_phone": clinic.phone if (clinic and clinic.phone) else "+91 98765 43210",
            "clinic_email": clinic.email if (clinic and clinic.email) else "care@ponytailclinic.com",
            "prescription_number": prescription.prescription_number,
            "prescription_date": prescription.prescription_date.strftime("%d %b %Y"),
            "doctor_name": f"Dr. {doctor.user.full_name}" if doctor and doctor.user else "Doctor",
            "doctor_registration": doctor.registration_number or "MCI-184920",
            "doctor_qualifications": doctor.qualification or "MBBS, MD (Dermatology)",
            "patient_name": f"{patient.first_name} {patient.last_name}",
            "patient_number": patient.patient_id,
            "patient_age": patient_age or "30",
            "patient_gender": patient.gender or "Unknown",
            "diagnosis_summary": prescription.diagnosis_summary,
            "general_advice": prescription.general_advice,
            "investigations_advised": prescription.investigations_advised,
            "follow_up_days": prescription.follow_up_days,
            "items": [
                {
                    "medicine_name": i.medicine_name,
                    "brand_name": i.brand_name,
                    "dosage_form": i.dosage_form,
                    "strength": i.strength,
                    "frequency": i.frequency,
                    "timing": i.timing,
                    "duration": i.duration,
                    "quantity": i.quantity,
                    "instructions": i.instructions,
                }
                for i in prescription.items
            ]
        }
        prescription.pdf_path = generate_prescription_pdf(rx_dict, f"{prescription.prescription_number}.pdf")
        db.commit()

    log_audit_event(
        db=db,
        clinic_id=current_user.clinic_id,
        user_id=current_user.id,
        action="DOWNLOAD_PRESCRIPTION_PDF",
        entity_type="Prescription",
        entity_id=str(prescription.id),
        details=f"Downloaded PDF for prescription {prescription.prescription_number}",
    )
    safe_pdf_path = ensure_safe_upload_path(prescription.pdf_path)
    return FileResponse(
        str(safe_pdf_path),
        media_type="application/pdf",
        filename=f"{prescription.prescription_number}.pdf"
    )


def _build_prescription_response(prescription: Prescription, db: Session) -> PrescriptionResponse:
    doctor = db.query(Doctor).filter(Doctor.id == prescription.doctor_id, Doctor.clinic_id == prescription.clinic_id).first()
    doctor_name = f"Dr. {doctor.user.full_name}" if doctor and doctor.user else "Doctor"
    doctor_reg = doctor.registration_number if doctor else ""

    patient = db.query(Patient).filter(Patient.id == prescription.patient_id, Patient.clinic_id == prescription.clinic_id).first()
    patient_name = f"{patient.first_name} {patient.last_name}" if patient else "Patient"
    patient_number = patient.patient_id if patient else ""
    patient_gender = patient.gender if patient else ""

    patient_age = patient.age if patient else None
    if patient_age is None and patient and patient.date_of_birth:
        today = date.today()
        patient_age = today.year - patient.date_of_birth.year - ((today.month, today.day) < (patient.date_of_birth.month, patient.date_of_birth.day))

    items = [
        PrescriptionItemResponse.model_validate(item) for item in prescription.items if not item.is_deleted
    ]

    return PrescriptionResponse(
        id=prescription.id,
        clinic_id=prescription.clinic_id,
        patient_id=prescription.patient_id,
        doctor_id=prescription.doctor_id,
        encounter_id=prescription.encounter_id,
        prescription_number=prescription.prescription_number,
        prescription_date=prescription.prescription_date,
        diagnosis_summary=prescription.diagnosis_summary,
        general_advice=prescription.general_advice,
        investigations_advised=prescription.investigations_advised,
        follow_up_days=prescription.follow_up_days,
        pdf_path=prescription.pdf_path,
        created_at=prescription.created_at,
        doctor_name=doctor_name,
        doctor_registration=doctor_reg,
        patient_name=patient_name,
        patient_number=patient_number,
        patient_age=patient_age,
        patient_gender=patient_gender,
        items=items
    )
