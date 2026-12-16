from pathlib import Path
from typing import Optional
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.appointment import Appointment
from app.models.clinic import Doctor, Room
from app.models.consultation import Encounter
from app.models.inventory import Supplier
from app.models.patient import Patient
from app.models.prescription import Prescription


def verify_clinic_patient(db: Session, clinic_id: UUID, patient_id: UUID) -> Patient:
    """Ensures patient exists, is active (not deleted), and belongs strictly to the caller's clinic."""
    patient = (
        db.query(Patient)
        .filter(Patient.id == patient_id, Patient.clinic_id == clinic_id, Patient.is_deleted == False)
        .first()
    )
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found")
    return patient


def verify_clinic_doctor(db: Session, clinic_id: UUID, doctor_id: UUID, active_only: bool = False) -> Doctor:
    """Ensures doctor belongs strictly to the caller's clinic."""
    q = db.query(Doctor).filter(Doctor.id == doctor_id, Doctor.clinic_id == clinic_id, Doctor.is_deleted == False)
    if active_only:
        q = q.filter(Doctor.is_active == True)
    doctor = q.first()
    if not doctor:
        raise HTTPException(status_code=404, detail="Doctor not found")
    return doctor


def verify_clinic_encounter(
    db: Session,
    clinic_id: UUID,
    encounter_id: UUID,
    patient_id: Optional[UUID] = None,
) -> Encounter:
    """Ensures clinical encounter belongs to the caller's clinic and optionally matches patient_id."""
    q = db.query(Encounter).filter(
        Encounter.id == encounter_id,
        Encounter.clinic_id == clinic_id,
        Encounter.is_deleted == False,
    )
    if patient_id is not None:
        q = q.filter(Encounter.patient_id == patient_id)
    encounter = q.first()
    if not encounter:
        raise HTTPException(status_code=404, detail="Clinical encounter not found")
    return encounter


def verify_clinic_prescription(
    db: Session,
    clinic_id: UUID,
    prescription_id: UUID,
    patient_id: Optional[UUID] = None,
) -> Prescription:
    q = db.query(Prescription).filter(
        Prescription.id == prescription_id,
        Prescription.clinic_id == clinic_id,
        Prescription.is_deleted == False,
    )
    if patient_id is not None:
        q = q.filter(Prescription.patient_id == patient_id)
    rx = q.first()
    if not rx:
        raise HTTPException(status_code=404, detail="Prescription not found")
    return rx


def verify_clinic_supplier(db: Session, clinic_id: UUID, supplier_id: UUID) -> Supplier:
    supplier = (
        db.query(Supplier)
        .filter(Supplier.id == supplier_id, Supplier.clinic_id == clinic_id, Supplier.is_deleted == False)
        .first()
    )
    if not supplier:
        raise HTTPException(status_code=404, detail="Supplier not found")
    return supplier


def verify_clinic_room(db: Session, clinic_id: UUID, room_id: UUID) -> Room:
    room = db.query(Room).filter(Room.id == room_id, Room.clinic_id == clinic_id, Room.is_deleted == False).first()
    if not room:
        raise HTTPException(status_code=404, detail="Room not found")
    return room


def verify_clinic_appointment(
    db: Session,
    clinic_id: UUID,
    appointment_id: UUID,
    patient_id: Optional[UUID] = None,
) -> Appointment:
    q = db.query(Appointment).filter(
        Appointment.id == appointment_id,
        Appointment.clinic_id == clinic_id,
        Appointment.is_deleted == False,
    )
    if patient_id is not None:
        q = q.filter(Appointment.patient_id == patient_id)
    appt = q.first()
    if not appt:
        raise HTTPException(status_code=404, detail="Appointment not found")
    return appt


def ensure_safe_upload_path(stored_path: str) -> Path:
    """Prevents directory traversal or symlink escape outside settings.UPLOAD_DIR when serving files."""
    base_dir = Path(settings.UPLOAD_DIR).resolve()
    target = Path(stored_path).resolve()
    try:
        target.relative_to(base_dir)
    except ValueError:
        raise HTTPException(status_code=403, detail="Invalid file path outside authorized clinic storage")
    return target
