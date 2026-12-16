import re
import os
import uuid
from pathlib import Path
from typing import List, Optional
from datetime import datetime, timezone
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, status, Query, UploadFile, File, Form
from fastapi.responses import FileResponse
from sqlalchemy import or_, func
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.core.dependencies import get_current_user, require_permission
from app.core.audit import log_audit_event
from app.core.tenant import verify_clinic_doctor, verify_clinic_patient, ensure_safe_upload_path
from app.models.clinic import ClinicSettings
from app.models.patient import Patient, PatientMedicalHistory, PatientAttachment
from app.models.user import User
from app.schemas.patient import (
    PatientCreate, PatientUpdate, PatientResponse,
    PatientMedicalHistorySchema, DuplicateCheckResponse, PatientMergeRequest
)

router = APIRouter()


def extract_digits(phone_str: str) -> str:
    """Extracts numeric digits from phone string, taking the last 10 digits for robust matching."""
    digits = re.sub(r"\D", "", phone_str)
    return digits[-10:] if len(digits) >= 10 else digits


def generate_patient_id(db: Session, clinic_id: UUID) -> str:
    """Generates sequential patient ID: e.g. PT-2026-0001"""
    settings = db.query(ClinicSettings).filter(ClinicSettings.clinic_id == clinic_id).first()
    prefix = settings.patient_id_prefix if settings else "PT-"
    year = datetime.now().year
    
    count = db.query(func.count(Patient.id)).filter(Patient.clinic_id == clinic_id).scalar() or 0
    candidate = f"{prefix}{year}-{count + 1:04d}"
    
    while db.query(Patient).filter(Patient.clinic_id == clinic_id, Patient.patient_id == candidate).first():
        count += 1
        candidate = f"{prefix}{year}-{count + 1:04d}"
    
    return candidate


@router.get("", response_model=List[PatientResponse], summary="Search & List Patients")
def list_patients(
    q: Optional[str] = Query(None, description="Search by name, phone, alternate phone, or patient ID"),
    gender: Optional[str] = None,
    skip: int = 0,
    limit: int = 50,
    current_user: User = Depends(require_permission("patients:read")),
    db: Session = Depends(get_db)
):
    query = db.query(Patient).filter(
        Patient.clinic_id == current_user.clinic_id,
        Patient.is_deleted == False,
        Patient.status != "MERGED"
    )

    if q:
        search_pattern = f"%{q.strip()}%"
        digits = extract_digits(q)
        filters = [
            Patient.full_name.ilike(search_pattern),
            Patient.phone.ilike(search_pattern),
            Patient.alternate_phone.ilike(search_pattern),
            Patient.patient_id.ilike(search_pattern),
            Patient.email.ilike(search_pattern)
        ]
        if digits:
            filters.append(Patient.phone.ilike(f"%{digits}%"))
        query = query.filter(or_(*filters))

    if gender:
        query = query.filter(Patient.gender.ilike(gender))

    patients = query.order_by(Patient.created_at.desc()).offset(skip).limit(limit).all()
    return patients


@router.get("/check-duplicates", response_model=DuplicateCheckResponse, summary="Check Duplicate Patient Profiles")
def check_duplicates(
    phone: str = Query(..., min_length=5),
    full_name: Optional[str] = None,
    current_user: User = Depends(require_permission("patients:read")),
    db: Session = Depends(get_db)
):
    digits = extract_digits(phone)
    query = db.query(Patient).filter(
        Patient.clinic_id == current_user.clinic_id,
        Patient.is_deleted == False
    )

    if digits:
        query = query.filter(or_(
            Patient.phone.ilike(f"%{digits}%"),
            Patient.alternate_phone.ilike(f"%{digits}%")
        ))
    else:
        query = query.filter(Patient.phone == phone.strip())

    matches = query.all()
    if not matches and full_name:
        matches = db.query(Patient).filter(
            Patient.clinic_id == current_user.clinic_id,
            Patient.is_deleted == False,
            Patient.full_name.ilike(full_name.strip())
        ).all()

    return DuplicateCheckResponse(
        is_duplicate=len(matches) > 0,
        matches=matches
    )


@router.post("", response_model=PatientResponse, summary="Register New Patient")
def register_patient(
    patient_data: PatientCreate,
    current_user: User = Depends(require_permission("patients:write")),
    db: Session = Depends(get_db)
):
    if patient_data.assigned_doctor_id is not None:
        verify_clinic_doctor(db, current_user.clinic_id, patient_data.assigned_doctor_id)
    auto_id = generate_patient_id(db, current_user.clinic_id)
    full_name = f"{patient_data.first_name.strip()} {patient_data.last_name.strip()}"

    patient = Patient(
        clinic_id=current_user.clinic_id,
        patient_id=auto_id,
        first_name=patient_data.first_name.strip(),
        last_name=patient_data.last_name.strip(),
        full_name=full_name,
        date_of_birth=patient_data.date_of_birth,
        age=patient_data.age,
        gender=patient_data.gender,
        phone=patient_data.phone.strip(),
        alternate_phone=patient_data.alternate_phone.strip() if patient_data.alternate_phone else None,
        email=patient_data.email.strip() if patient_data.email else None,
        address=patient_data.address,
        city=patient_data.city,
        state=patient_data.state,
        postal_code=patient_data.postal_code,
        emergency_contact_name=patient_data.emergency_contact_name,
        emergency_contact_phone=patient_data.emergency_contact_phone,
        blood_group=patient_data.blood_group,
        referral_source=patient_data.referral_source,
        patient_category=patient_data.patient_category,
        assigned_doctor_id=patient_data.assigned_doctor_id,
        general_notes=patient_data.general_notes,
    )
    db.add(patient)
    db.flush()

    # Create associated dermatology medical history
    history_data = patient_data.medical_history.model_dump() if patient_data.medical_history else {}
    history = PatientMedicalHistory(
        clinic_id=current_user.clinic_id,
        patient_id=patient.id,
        **history_data
    )
    db.add(history)
    db.commit()
    db.refresh(patient)

    log_audit_event(
        db=db,
        clinic_id=current_user.clinic_id,
        user_id=current_user.id,
        action="CREATE",
        entity_type="Patient",
        entity_id=str(patient.id),
        details=f"Registered patient {patient.full_name} ({patient.patient_id})",
        new_values={"patient_id": patient.patient_id, "phone": patient.phone}
    )

    return patient


@router.get("/{patient_id}", response_model=PatientResponse, summary="Get Patient Profile")
def get_patient(
    patient_id: UUID,
    current_user: User = Depends(require_permission("patients:read")),
    db: Session = Depends(get_db)
):
    patient = db.query(Patient).filter(
        Patient.id == patient_id,
        Patient.clinic_id == current_user.clinic_id,
        Patient.is_deleted == False
    ).first()

    if not patient:
        raise HTTPException(status_code=404, detail="Patient profile not found")

    return patient


@router.put("/{patient_id}", response_model=PatientResponse, summary="Update Patient Profile")
def update_patient(
    patient_id: UUID,
    update_data: PatientUpdate,
    current_user: User = Depends(require_permission("patients:write")),
    db: Session = Depends(get_db)
):
    patient = db.query(Patient).filter(
        Patient.id == patient_id,
        Patient.clinic_id == current_user.clinic_id,
        Patient.is_deleted == False
    ).first()

    if not patient:
        raise HTTPException(status_code=404, detail="Patient profile not found")

    if update_data.assigned_doctor_id is not None:
        verify_clinic_doctor(db, current_user.clinic_id, update_data.assigned_doctor_id)

    update_dict = update_data.model_dump(exclude_unset=True)
    if "status" in update_dict and update_dict["status"] not in ("ACTIVE", "INACTIVE"):
        raise HTTPException(
            status_code=400,
            detail="Patient status cannot be overwritten with MERGED via profile update; use /merge workflow.",
        )
    if "first_name" in update_dict or "last_name" in update_dict:
        fn = update_dict.get("first_name", patient.first_name)
        ln = update_dict.get("last_name", patient.last_name)
        update_dict["full_name"] = f"{fn} {ln}"

    for field, val in update_dict.items():
        setattr(patient, field, val)

    db.commit()
    db.refresh(patient)

    log_audit_event(
        db=db,
        clinic_id=current_user.clinic_id,
        user_id=current_user.id,
        action="UPDATE",
        entity_type="Patient",
        entity_id=str(patient.id),
        details=f"Updated profile of {patient.full_name}"
    )

    return patient


@router.put("/{patient_id}/medical-history", response_model=PatientMedicalHistorySchema, summary="Update Dermatology Medical History")
def update_patient_medical_history(
    patient_id: UUID,
    history_data: PatientMedicalHistorySchema,
    current_user: User = Depends(require_permission("patients:write")),
    db: Session = Depends(get_db)
):
    verify_clinic_patient(db, current_user.clinic_id, patient_id)
    history = db.query(PatientMedicalHistory).filter(
        PatientMedicalHistory.patient_id == patient_id,
        PatientMedicalHistory.clinic_id == current_user.clinic_id
    ).first()

    if not history:
        history = PatientMedicalHistory(
            clinic_id=current_user.clinic_id,
            patient_id=patient_id,
            **history_data.model_dump()
        )
        db.add(history)
    else:
        for k, v in history_data.model_dump().items():
            setattr(history, k, v)

    db.commit()
    db.refresh(history)
    return history


@router.post("/merge", summary="Merge Duplicate Patient Records")
def merge_patients(
    merge_req: PatientMergeRequest,
    current_user: User = Depends(require_permission("patients:write")),
    db: Session = Depends(get_db)
):
    source = db.query(Patient).filter(Patient.id == merge_req.source_patient_id, Patient.clinic_id == current_user.clinic_id).first()
    target = db.query(Patient).filter(Patient.id == merge_req.target_patient_id, Patient.clinic_id == current_user.clinic_id).first()

    if not source or not target:
        raise HTTPException(status_code=404, detail="Source or Target patient record not found")

    if source.id == target.id:
        raise HTTPException(status_code=400, detail="Cannot merge a patient into themselves")

    source.status = "MERGED"
    source.merged_into_patient_id = target.id
    source.is_deleted = True

    db.query(PatientAttachment).filter(PatientAttachment.patient_id == source.id).update({"patient_id": target.id})
    db.commit()

    log_audit_event(
        db=db,
        clinic_id=current_user.clinic_id,
        user_id=current_user.id,
        action="MERGE",
        entity_type="Patient",
        entity_id=str(target.id),
        details=f"Merged duplicate record {source.patient_id} into {target.patient_id}. Reason: {merge_req.reason}"
    )

    return {"success": True, "message": f"Successfully merged {source.patient_id} into {target.patient_id}"}


@router.post("/{patient_id}/attachments", summary="Upload Patient Document or Lab Report")
async def upload_patient_attachment(
    patient_id: uuid.UUID,
    category: str = Form("Lab_Report"),
    notes: Optional[str] = Form(None),
    is_consent_signed: bool = Form(False),
    file: UploadFile = File(...),
    current_user: User = Depends(require_permission("patients:write")),
    db: Session = Depends(get_db)
):
    patient = db.query(Patient).filter(Patient.id == patient_id, Patient.clinic_id == current_user.clinic_id).first()
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found")

    allowed_exts = {".pdf", ".jpg", ".jpeg", ".png", ".webp"}
    raw_name = Path(file.filename or "document.pdf").name
    ext = Path(raw_name).suffix.lower()
    if ext not in allowed_exts:
        raise HTTPException(
            status_code=400,
            detail="Unsupported file type. Only PDF, JPG, PNG, and WebP attachments are permitted.",
        )

    max_bytes = 15 * 1024 * 1024
    content = await file.read(max_bytes + 1)
    if len(content) > max_bytes:
        raise HTTPException(status_code=413, detail="Attachment exceeds 15 MB maximum size")

    if ext == ".pdf":
        if not content.startswith(b"%PDF-"):
            raise HTTPException(status_code=400, detail="Invalid PDF file header")
    else:
        import io
        from PIL import Image
        try:
            with Image.open(io.BytesIO(content)) as verify_img:
                verify_img.verify()
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid image attachment content")

    docs_dir = Path("uploads/documents") / str(patient_id)
    docs_dir.mkdir(parents=True, exist_ok=True)

    att_id = uuid.uuid4()
    dest_path = docs_dir / f"{att_id}{ext}"

    file_size = len(content)
    with open(dest_path, "wb") as buffer:
        buffer.write(content)

    att = PatientAttachment(
        clinic_id=current_user.clinic_id,
        patient_id=patient_id,
        file_name=raw_name[:250],
        file_path=str(dest_path).replace("\\", "/"),
        file_size_bytes=file_size,
        mime_type="application/pdf" if ext == ".pdf" else f"image/{ext.lstrip('.')}",
        category=category,
        notes=notes,
        is_consent_signed=is_consent_signed
    )
    db.add(att)
    db.commit()
    db.refresh(att)

    log_audit_event(
        db=db,
        clinic_id=current_user.clinic_id,
        user_id=current_user.id,
        action="UPLOAD_ATTACHMENT",
        entity_type="PatientAttachment",
        entity_id=str(att.id),
        details=f"Uploaded attachment ({category}, {ext}) for patient {patient.patient_id}",
    )

    return {
        "id": str(att.id),
        "file_name": att.file_name,
        "file_size_bytes": att.file_size_bytes,
        "category": att.category,
        "notes": att.notes,
        "is_consent_signed": att.is_consent_signed,
        "created_at": att.created_at
    }


@router.get("/{patient_id}/attachments", summary="List Patient Documents")
def list_patient_attachments(
    patient_id: uuid.UUID,
    current_user: User = Depends(require_permission("patients:read")),
    db: Session = Depends(get_db)
):
    attachments = db.query(PatientAttachment).filter(
        PatientAttachment.patient_id == patient_id,
        PatientAttachment.clinic_id == current_user.clinic_id,
        PatientAttachment.is_deleted == False
    ).order_by(PatientAttachment.created_at.desc()).all()

    return [
        {
            "id": str(a.id),
            "file_name": a.file_name,
            "file_size_bytes": a.file_size_bytes,
            "category": a.category,
            "notes": a.notes,
            "is_consent_signed": a.is_consent_signed,
            "created_at": a.created_at
        }
        for a in attachments
    ]


@router.get("/attachments/{attachment_id}/file", summary="Download Document File")
def get_attachment_file(
    attachment_id: uuid.UUID,
    current_user: User = Depends(require_permission("patients:read")),
    db: Session = Depends(get_db)
):
    att = db.query(PatientAttachment).filter(
        PatientAttachment.id == attachment_id,
        PatientAttachment.clinic_id == current_user.clinic_id,
        PatientAttachment.is_deleted == False
    ).first()
    if not att or not att.file_path:
        raise HTTPException(status_code=404, detail="Attachment file not found")
    safe_path = ensure_safe_upload_path(att.file_path)
    if not safe_path.exists():
        raise HTTPException(status_code=404, detail="Attachment file not found")

    log_audit_event(
        db=db,
        clinic_id=current_user.clinic_id,
        user_id=current_user.id,
        action="DOWNLOAD_ATTACHMENT",
        entity_type="PatientAttachment",
        entity_id=str(att.id),
        details="Downloaded patient document attachment",
    )
    return FileResponse(
        str(safe_path),
        filename=att.file_name,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "sandbox",
        },
    )

