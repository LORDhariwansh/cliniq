from typing import List
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.core.dependencies import get_current_user, require_role, require_permission
from app.core.audit import log_audit_event
from app.models.clinic import Clinic, ClinicSettings, Doctor, Room
from app.models.user import User
from app.schemas.clinic import (
    ClinicResponse, ClinicUpdate, ClinicSettingsSchema,
    DoctorResponse, DoctorCreate, RoomResponse, RoomCreate
)

router = APIRouter()


@router.get("", response_model=ClinicResponse, summary="Get Current Clinic Information & Settings")
def get_clinic(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    clinic = db.query(Clinic).filter(Clinic.id == current_user.clinic_id, Clinic.is_deleted == False).first()
    if not clinic:
        raise HTTPException(status_code=404, detail="Clinic not found")
    return clinic


@router.put("", response_model=ClinicResponse, summary="Update Clinic Profile")
def update_clinic(
    update_data: ClinicUpdate,
    current_user: User = Depends(require_role("ADMIN")),
    db: Session = Depends(get_db)
):
    clinic = db.query(Clinic).filter(Clinic.id == current_user.clinic_id).first()
    if not clinic:
        raise HTTPException(status_code=404, detail="Clinic not found")
    
    update_dict = update_data.model_dump(exclude_unset=True)
    for field, val in update_dict.items():
        setattr(clinic, field, val)
    
    db.commit()
    db.refresh(clinic)
    log_audit_event(
        db=db,
        clinic_id=clinic.id,
        user_id=current_user.id,
        action="UPDATE",
        entity_type="Clinic",
        entity_id=str(clinic.id),
        details="Updated clinic details"
    )
    return clinic


@router.put("/settings", response_model=ClinicSettingsSchema, summary="Update Clinic Operating Settings")
def update_clinic_settings(
    settings_data: ClinicSettingsSchema,
    current_user: User = Depends(require_role("ADMIN")),
    db: Session = Depends(get_db)
):
    clinic_settings = db.query(ClinicSettings).filter(ClinicSettings.clinic_id == current_user.clinic_id).first()
    if not clinic_settings:
        clinic_settings = ClinicSettings(clinic_id=current_user.clinic_id)
        db.add(clinic_settings)
    
    data_dict = settings_data.model_dump()
    for key, value in data_dict.items():
        setattr(clinic_settings, key, value)
    
    db.commit()
    db.refresh(clinic_settings)
    log_audit_event(
        db=db,
        clinic_id=current_user.clinic_id,
        user_id=current_user.id,
        action="UPDATE",
        entity_type="ClinicSettings",
        entity_id=str(clinic_settings.id),
        details="Updated clinic operational settings"
    )
    return clinic_settings


@router.get("/doctors", response_model=List[DoctorResponse], summary="List Doctors")
def list_doctors(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    doctors = db.query(Doctor).filter(
        Doctor.clinic_id == current_user.clinic_id,
        Doctor.is_deleted == False
    ).all()
    is_admin = current_user.is_superuser or any(r.name.upper() == "ADMIN" for r in current_user.roles)
    if is_admin:
        return doctors
    masked = []
    for d in doctors:
        item = DoctorResponse.model_validate(d)
        item.user_id = None
        masked.append(item)
    return masked


@router.post("/doctors", response_model=DoctorResponse, summary="Add Doctor")
def create_doctor(
    doctor_data: DoctorCreate,
    current_user: User = Depends(require_role("ADMIN")),
    db: Session = Depends(get_db)
):
    if doctor_data.user_id is not None:
        from app.models.user import User as ClinicUser
        linked_user = db.query(ClinicUser).filter(
            ClinicUser.id == doctor_data.user_id,
            ClinicUser.clinic_id == current_user.clinic_id,
            ClinicUser.is_deleted == False,
        ).first()
        if not linked_user:
            raise HTTPException(status_code=404, detail="Linked clinic user not found")
    doctor = Doctor(
        clinic_id=current_user.clinic_id,
        **doctor_data.model_dump()
    )
    db.add(doctor)
    db.commit()
    db.refresh(doctor)
    log_audit_event(
        db=db,
        clinic_id=current_user.clinic_id,
        user_id=current_user.id,
        action="CREATE",
        entity_type="Doctor",
        entity_id=str(doctor.id),
        details=f"Created doctor profile for Dr. {doctor.full_name}"
    )
    return doctor


@router.get("/rooms", response_model=List[RoomResponse], summary="List Clinic Rooms")
def list_rooms(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    rooms = db.query(Room).filter(
        Room.clinic_id == current_user.clinic_id,
        Room.is_deleted == False
    ).all()
    return rooms


@router.post("/rooms", response_model=RoomResponse, summary="Create Room")
def create_room(
    room_data: RoomCreate,
    current_user: User = Depends(require_role("ADMIN")),
    db: Session = Depends(get_db)
):
    room = Room(clinic_id=current_user.clinic_id, **room_data.model_dump())
    db.add(room)
    db.commit()
    db.refresh(room)
    return room


@router.post("/remote-support/{session_code}/approve", summary="Clinic Admin Approves Vendor Remote Support Session")
def approve_remote_support_session(
    session_code: str,
    current_user: User = Depends(require_role("ADMIN")),
    db: Session = Depends(get_db),
):
    from datetime import datetime, timezone
    from app.models.vendor import RemoteSupportSession

    session_obj = (
        db.query(RemoteSupportSession)
        .filter(
            RemoteSupportSession.session_code == session_code,
            RemoteSupportSession.clinic_id == current_user.clinic_id,
            RemoteSupportSession.is_deleted == False,
        )
        .first()
    )
    if not session_obj:
        raise HTTPException(status_code=404, detail="Remote support request not found for your clinic")

    exp = session_obj.expires_at
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    if datetime.now(timezone.utc) > exp:
        raise HTTPException(status_code=400, detail="Remote support request has expired")

    session_obj.is_active = True
    session_obj.authorized_by_clinic_user = f"{current_user.full_name} ({current_user.username})"
    db.commit()
    log_audit_event(
        db=db,
        clinic_id=current_user.clinic_id,
        user_id=current_user.id,
        action="APPROVE_REMOTE_SUPPORT",
        entity_type="RemoteSupportSession",
        entity_id=str(session_obj.id),
        details=f"Clinic administrator approved remote support session {session_code}",
    )
    return {"success": True, "session_code": session_code, "is_active": True}
