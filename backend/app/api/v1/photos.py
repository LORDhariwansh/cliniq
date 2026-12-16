import io
import os
import uuid
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, status, UploadFile, File, Form
from fastapi.responses import FileResponse
from sqlalchemy.orm import Session
from typing import List, Optional
from uuid import UUID
from PIL import Image, ImageOps

from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.dependencies import require_permission
from app.core.tenant import verify_clinic_encounter, ensure_safe_upload_path
from app.models.user import User
from app.models.consultation import ClinicalPhoto
from app.models.patient import Patient
from app.schemas.consultation import ClinicalPhotoResponse

router = APIRouter()

UPLOAD_DIR = Path("uploads/photos")
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
MAX_PHOTO_BYTES = 15 * 1024 * 1024  # 15 MB


@router.post("/upload", response_model=ClinicalPhotoResponse, status_code=status.HTTP_201_CREATED)
async def upload_clinical_photo(
    patient_id: UUID = Form(...),
    encounter_id: Optional[UUID] = Form(None),
    body_area: str = Form("Face"),
    photo_type: str = Form("BEFORE"),  # BEFORE, AFTER, PROGRESS, DERMOSCOPY
    clinical_notes: Optional[str] = Form(None),
    has_clinical_consent: bool = Form(True),
    has_promotional_consent: bool = Form(False),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("emr:write"))
):
    """Upload a clinical photograph with magic-byte verification, EXIF/GPS stripping, and consent metadata"""
    patient = db.query(Patient).filter(
        Patient.id == patient_id,
        Patient.clinic_id == current_user.clinic_id,
        Patient.is_deleted == False
    ).first()
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found")
    if encounter_id is not None:
        verify_clinic_encounter(db, current_user.clinic_id, encounter_id, patient_id=patient_id)

    allowed_extensions = {".jpg", ".jpeg", ".png", ".webp"}
    ext = Path(file.filename or "photo.jpg").suffix.lower()
    if ext not in allowed_extensions:
        raise HTTPException(status_code=400, detail="Only JPG, PNG and WebP images are allowed")

    content = await file.read(MAX_PHOTO_BYTES + 1)
    if len(content) > MAX_PHOTO_BYTES:
        raise HTTPException(status_code=413, detail="Clinical photo exceeds 15 MB limit")

    # Verify authentic image bytes before writing to disk
    try:
        with Image.open(io.BytesIO(content)) as verify_img:
            verify_img.verify()
    except Exception:
        raise HTTPException(status_code=400, detail="Uploaded file is not a valid image")

    patient_dir = UPLOAD_DIR / str(patient_id)
    patient_dir.mkdir(parents=True, exist_ok=True)

    photo_uuid = uuid.uuid4()
    save_fmt = "PNG" if ext == ".png" else ("WEBP" if ext == ".webp" else "JPEG")
    clean_ext = ".png" if ext == ".png" else (".webp" if ext == ".webp" else ".jpg")
    filename = f"{photo_uuid}{clean_ext}"
    file_path = patient_dir / filename

    # Re-encode clean pixels to strip EXIF/GPS metadata safely
    with Image.open(io.BytesIO(content)) as src_img:
        transposed = ImageOps.exif_transpose(src_img)
        clean_img = transposed.convert("RGBA" if save_fmt in ("PNG", "WEBP") and transposed.mode in ("RGBA", "LA", "P") else "RGB")
        clean_img.save(file_path, format=save_fmt, quality=92)
        thumb_img = clean_img.convert("RGB")
        thumb_img.thumbnail((300, 300))
        thumb_filename = f"{photo_uuid}_thumb.jpg"
        thumb_path = patient_dir / thumb_filename
        thumb_img.save(thumb_path, "JPEG", quality=85)

    file_size = os.path.getsize(file_path)

    photo = ClinicalPhoto(
        clinic_id=current_user.clinic_id,
        patient_id=patient_id,
        encounter_id=encounter_id,
        file_path=str(file_path).replace("\\", "/"),
        thumbnail_path=str(thumb_path).replace("\\", "/"),
        file_size_bytes=file_size,
        body_area=body_area,
        photo_type=photo_type,
        clinical_notes=clinical_notes,
        has_clinical_consent=has_clinical_consent,
        has_promotional_consent=has_promotional_consent
    )
    db.add(photo)
    db.commit()
    db.refresh(photo)

    log_audit_event(
        db=db,
        clinic_id=current_user.clinic_id,
        user_id=current_user.id,
        action="UPLOAD_PHOTO",
        entity_type="ClinicalPhoto",
        entity_id=str(photo.id),
        details=f"Uploaded sanitized {photo_type} clinical photo for patient {patient.patient_id}",
    )
    return photo


@router.get("/patient/{patient_id}", response_model=List[ClinicalPhotoResponse])
def get_patient_photos(
    patient_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("emr:read"))
):
    """Retrieve all clinical photos for a patient ordered by date"""
    photos = db.query(ClinicalPhoto).filter(
        ClinicalPhoto.patient_id == patient_id,
        ClinicalPhoto.clinic_id == current_user.clinic_id,
        ClinicalPhoto.is_deleted == False
    ).order_by(ClinicalPhoto.created_at.desc()).all()
    return photos


@router.get("/{photo_id}/file")
def get_photo_file(
    photo_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("emr:read"))
):
    """Serve the original clinical photo file"""
    photo = db.query(ClinicalPhoto).filter(
        ClinicalPhoto.id == photo_id,
        ClinicalPhoto.clinic_id == current_user.clinic_id,
        ClinicalPhoto.is_deleted == False
    ).first()
    if not photo or not photo.file_path:
        raise HTTPException(status_code=404, detail="Photo file not found")
    safe_path = ensure_safe_upload_path(photo.file_path)
    if not safe_path.exists():
        raise HTTPException(status_code=404, detail="Photo file not found")

    log_audit_event(
        db=db,
        clinic_id=current_user.clinic_id,
        user_id=current_user.id,
        action="VIEW_PHOTO",
        entity_type="ClinicalPhoto",
        entity_id=str(photo.id),
        details="Accessed full clinical photograph",
    )
    return FileResponse(str(safe_path), headers={"X-Content-Type-Options": "nosniff"})


@router.get("/{photo_id}/thumbnail")
def get_photo_thumbnail(
    photo_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("emr:read"))
):
    """Serve the thumbnail of the clinical photo"""
    photo = db.query(ClinicalPhoto).filter(
        ClinicalPhoto.id == photo_id,
        ClinicalPhoto.clinic_id == current_user.clinic_id,
        ClinicalPhoto.is_deleted == False
    ).first()
    if not photo:
        raise HTTPException(status_code=404, detail="Photo not found")

    target = photo.thumbnail_path if (photo.thumbnail_path and os.path.exists(photo.thumbnail_path)) else photo.file_path
    if not target:
        raise HTTPException(status_code=404, detail="Thumbnail not found")
    safe_target = ensure_safe_upload_path(target)
    if not safe_target.exists():
        raise HTTPException(status_code=404, detail="Thumbnail not found")

    return FileResponse(str(safe_target), headers={"X-Content-Type-Options": "nosniff"})


@router.delete("/{photo_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_photo(
    photo_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("emr:write"))
):
    """Soft delete clinical photo record"""
    photo = db.query(ClinicalPhoto).filter(
        ClinicalPhoto.id == photo_id,
        ClinicalPhoto.clinic_id == current_user.clinic_id
    ).first()
    if not photo:
        raise HTTPException(status_code=404, detail="Photo not found")

    photo.is_deleted = True
    db.commit()
    log_audit_event(
        db=db,
        clinic_id=current_user.clinic_id,
        user_id=current_user.id,
        action="DELETE_PHOTO",
        entity_type="ClinicalPhoto",
        entity_id=str(photo.id),
        details="Soft-deleted clinical photograph",
    )
    return None
