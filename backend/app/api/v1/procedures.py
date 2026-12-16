from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from typing import List, Optional
from uuid import UUID
from datetime import date, timedelta

from app.core.database import get_db
from app.core.dependencies import require_permission, require_any_permission
from app.core.tenant import verify_clinic_doctor
from app.models.user import User
from app.models.procedure import ProcedureCatalogue, TreatmentPackage, PatientPackage, ProcedureSession
from app.models.patient import Patient
from app.models.clinic import Doctor
from app.schemas.procedure import (
    ProcedureCatalogueCreate,
    ProcedureCatalogueResponse,
    TreatmentPackageCreate,
    TreatmentPackageResponse,
    PatientPackageAssign,
    PatientPackageResponse,
    ProcedureSessionCreate,
    ProcedureSessionResponse
)

router = APIRouter()

# Default Seed Procedures Master
DEFAULT_PROCEDURES = [
    {"code": "PROC-PEEL-GLY", "name": "Glycolic Acid Peel (35% - 50%)", "category": "Chemical Peel", "default_price": 2000.0, "duration_minutes": 30, "body_area": "Face", "aftercare_instructions": "Apply cold compress. Strictly avoid sun exposure for 48 hours. Moisturize liberally."},
    {"code": "PROC-PEEL-SAL", "name": "Salicylic Acid Peel (20% - 30%)", "category": "Chemical Peel", "default_price": 2200.0, "duration_minutes": 30, "body_area": "Face", "aftercare_instructions": "Expect mild flaking for 3-5 days. Do not scrub or peel flakes."},
    {"code": "PROC-LHR-FACE", "name": "Diode Laser Hair Reduction - Full Face", "category": "Laser", "default_price": 3500.0, "duration_minutes": 45, "body_area": "Face", "aftercare_instructions": "Apply soothing aloe vera / calamine lotion. Avoid hot showers and saunas for 24h."},
    {"code": "PROC-LHR-UNDERARM", "name": "Diode Laser Hair Reduction - Underarms", "category": "Laser", "default_price": 2500.0, "duration_minutes": 30, "body_area": "Underarms", "aftercare_instructions": "Do not apply antiperspirant or deodorant for 24 hours."},
    {"code": "PROC-QSW-NDYAG", "name": "Q-Switched Nd:YAG Laser Toning (Carbon Laser)", "category": "Laser", "default_price": 4500.0, "duration_minutes": 45, "body_area": "Face", "aftercare_instructions": "Use broad spectrum mineral sunscreen SPF 50+. No harsh actives for 3 days."},
    {"code": "PROC-HYDRA", "name": "Medical HydraFacial MD & Infusion", "category": "Facial", "default_price": 4000.0, "duration_minutes": 60, "body_area": "Face", "aftercare_instructions": "Leave infused serums overnight. Avoid makeup until next morning."},
    {"code": "PROC-PRP-HAIR", "name": "Platelet-Rich Plasma (PRP) Therapy - Scalp", "category": "Regenerative", "default_price": 5000.0, "duration_minutes": 60, "body_area": "Scalp", "aftercare_instructions": "Do not wash hair for 24 hours. Avoid heavy exercise / sweating for 48 hours."},
    {"code": "PROC-MN-RF", "name": "Fractional Microneedling RF (MNRF)", "category": "Laser", "default_price": 6000.0, "duration_minutes": 60, "body_area": "Face", "aftercare_instructions": "Pinpoint bleeding and redness normal for 24-48h. Use barrier repair balm only."},
    {"code": "PROC-CAUTERY", "name": "Radiofrequency / Electrocautery for Skin Tags / DPN", "category": "Dermatosurgery", "default_price": 2500.0, "duration_minutes": 30, "body_area": "Neck", "aftercare_instructions": "Keep area dry for 24h. Apply prescribed antibiotic ointment twice daily until crusts shed."},
    {"code": "PROC-COMEDONE", "name": "Comedone & Milia Extraction", "category": "Minor Procedure", "default_price": 1000.0, "duration_minutes": 20, "body_area": "Face", "aftercare_instructions": "Wash face with clean water. Apply clindamycin gel."},
]

DEFAULT_PACKAGES = [
    {"code": "PKG-LHR-FULL", "name": "Laser Hair Reduction - Full Face (6 Sessions)", "category": "Laser Hair Reduction", "total_sessions": 6, "package_price": 16000.0, "validity_months": 12, "description": "Complete 6-session full face diode laser package spaced 4-6 weeks apart."},
    {"code": "PKG-PRP-HAIR3", "name": "PRP Hair Restoration (3 Sessions)", "category": "Regenerative", "total_sessions": 3, "package_price": 12500.0, "validity_months": 6, "description": "3 monthly autologous platelet-rich plasma treatments for androgenetic alopecia."},
    {"code": "PKG-ACNE-PEEL4", "name": "Acne Clearing Chemical Peel Package (4 Sessions)", "category": "Chemical Peel", "total_sessions": 4, "package_price": 7000.0, "validity_months": 6, "description": "4 customized salicylic / mandelic peels spaced 2-3 weeks apart."},
    {"code": "PKG-GLOW-HYDRA4", "name": "Skin Brightening HydraFacial Package (4 Sessions)", "category": "Facial", "total_sessions": 4, "package_price": 13500.0, "validity_months": 8, "description": "4 seasonal HydraFacial sessions with antioxidant booster infusion."},
]


@router.get("/catalogue", response_model=List[ProcedureCatalogueResponse])
def get_procedures_catalogue(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_permission(["procedures:read", "billing:read"]))
):
    """Retrieve procedure catalogue; auto-seeds default dermatology procedures if empty"""
    procs = db.query(ProcedureCatalogue).filter(
        ProcedureCatalogue.clinic_id == current_user.clinic_id,
        ProcedureCatalogue.is_deleted == False
    ).order_by(ProcedureCatalogue.category.asc(), ProcedureCatalogue.name.asc()).all()

    if not procs:
        for p in DEFAULT_PROCEDURES:
            db.add(ProcedureCatalogue(
                clinic_id=current_user.clinic_id,
                code=p["code"],
                name=p["name"],
                category=p["category"],
                default_price=p["default_price"],
                duration_minutes=p["duration_minutes"],
                body_area=p["body_area"],
                aftercare_instructions=p["aftercare_instructions"]
            ))
        db.commit()
        procs = db.query(ProcedureCatalogue).filter(
            ProcedureCatalogue.clinic_id == current_user.clinic_id,
            ProcedureCatalogue.is_deleted == False
        ).order_by(ProcedureCatalogue.category.asc(), ProcedureCatalogue.name.asc()).all()

    return [ProcedureCatalogueResponse.model_validate(p) for p in procs]


@router.post("/catalogue", response_model=ProcedureCatalogueResponse, status_code=status.HTTP_201_CREATED)
def create_procedure_item(
    proc_in: ProcedureCatalogueCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("procedures:write"))
):
    """Add a new procedure to the clinic catalogue"""
    item = ProcedureCatalogue(
        clinic_id=current_user.clinic_id,
        code=proc_in.code,
        name=proc_in.name,
        category=proc_in.category,
        default_price=proc_in.default_price,
        duration_minutes=proc_in.duration_minutes,
        body_area=proc_in.body_area,
        aftercare_instructions=proc_in.aftercare_instructions,
        is_active=proc_in.is_active
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return ProcedureCatalogueResponse.model_validate(item)


@router.get("/packages", response_model=List[TreatmentPackageResponse])
def get_treatment_packages(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_permission(["procedures:read", "billing:read"]))
):
    """Retrieve multi-session packages; auto-seeds defaults if empty"""
    pkgs = db.query(TreatmentPackage).filter(
        TreatmentPackage.clinic_id == current_user.clinic_id,
        TreatmentPackage.is_deleted == False
    ).order_by(TreatmentPackage.category.asc(), TreatmentPackage.name.asc()).all()

    if not pkgs:
        for p in DEFAULT_PACKAGES:
            db.add(TreatmentPackage(
                clinic_id=current_user.clinic_id,
                code=p["code"],
                name=p["name"],
                category=p["category"],
                total_sessions=p["total_sessions"],
                package_price=p["package_price"],
                validity_months=p["validity_months"],
                description=p["description"]
            ))
        db.commit()
        pkgs = db.query(TreatmentPackage).filter(
            TreatmentPackage.clinic_id == current_user.clinic_id,
            TreatmentPackage.is_deleted == False
        ).order_by(TreatmentPackage.category.asc(), TreatmentPackage.name.asc()).all()

    return [TreatmentPackageResponse.model_validate(p) for p in pkgs]


@router.post("/patient-packages", response_model=PatientPackageResponse, status_code=status.HTTP_201_CREATED)
def assign_package_to_patient(
    assign_in: PatientPackageAssign,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("procedures:write"))
):
    """Enroll a patient in a multi-session treatment package"""
    patient = db.query(Patient).filter(
        Patient.id == assign_in.patient_id,
        Patient.clinic_id == current_user.clinic_id,
        Patient.is_deleted == False
    ).first()
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found")

    package = db.query(TreatmentPackage).filter(
        TreatmentPackage.id == assign_in.package_id,
        TreatmentPackage.clinic_id == current_user.clinic_id,
        TreatmentPackage.is_active == True
    ).first()
    if not package:
        raise HTTPException(status_code=404, detail="Treatment package not found")

    current_year = date.today().year
    count = db.query(PatientPackage).filter(PatientPackage.clinic_id == current_user.clinic_id).count()
    pkg_number = f"PKG-{current_year}-{(count + 1):04d}"

    purchase_date = date.today()
    expiry_date = purchase_date + timedelta(days=package.validity_months * 30)

    pat_pkg = PatientPackage(
        clinic_id=current_user.clinic_id,
        patient_id=patient.id,
        package_id=package.id,
        package_number=pkg_number,
        purchase_date=purchase_date,
        expiry_date=expiry_date,
        total_sessions=package.total_sessions,
        completed_sessions=0,
        remaining_sessions=package.total_sessions,
        status="ACTIVE",
        notes=assign_in.notes
    )
    db.add(pat_pkg)
    db.commit()
    db.refresh(pat_pkg)

    return _build_patient_package_response(pat_pkg, db)


@router.get("/patient-packages/patient/{patient_id}", response_model=List[PatientPackageResponse])
def get_patient_packages(
    patient_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("procedures:read"))
):
    """Retrieve all packages assigned to a patient with remaining session balance"""
    pkgs = db.query(PatientPackage).filter(
        PatientPackage.patient_id == patient_id,
        PatientPackage.clinic_id == current_user.clinic_id,
        PatientPackage.is_deleted == False
    ).order_by(PatientPackage.purchase_date.desc()).all()

    return [_build_patient_package_response(p, db) for p in pkgs]


@router.post("/sessions", response_model=ProcedureSessionResponse, status_code=status.HTTP_201_CREATED)
def record_procedure_session(
    session_in: ProcedureSessionCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("procedures:write"))
):
    """Record execution of a procedure session with parameters and package session decrement"""
    patient = db.query(Patient).filter(
        Patient.id == session_in.patient_id,
        Patient.clinic_id == current_user.clinic_id,
        Patient.is_deleted == False
    ).first()
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found")

    proc = db.query(ProcedureCatalogue).filter(
        ProcedureCatalogue.id == session_in.procedure_id,
        ProcedureCatalogue.clinic_id == current_user.clinic_id
    ).first()
    if not proc:
        raise HTTPException(status_code=404, detail="Procedure not found")
    if session_in.doctor_id is not None:
        verify_clinic_doctor(db, current_user.clinic_id, session_in.doctor_id)

    session_num = 1
    # If part of a package, validate and decrement
    if session_in.patient_package_id:
        pat_pkg = db.query(PatientPackage).filter(
            PatientPackage.id == session_in.patient_package_id,
            PatientPackage.clinic_id == current_user.clinic_id,
            PatientPackage.patient_id == session_in.patient_id,
            PatientPackage.status == "ACTIVE"
        ).first()
        if not pat_pkg:
            raise HTTPException(status_code=400, detail="Package is not active or not found")
        if pat_pkg.remaining_sessions <= 0:
            raise HTTPException(status_code=400, detail="All sessions for this package have already been consumed")

        pat_pkg.completed_sessions += 1
        pat_pkg.remaining_sessions -= 1
        session_num = pat_pkg.completed_sessions
        if pat_pkg.remaining_sessions == 0:
            pat_pkg.status = "COMPLETED"

    session = ProcedureSession(
        clinic_id=current_user.clinic_id,
        patient_id=session_in.patient_id,
        doctor_id=session_in.doctor_id,
        procedure_id=session_in.procedure_id,
        patient_package_id=session_in.patient_package_id,
        session_number=session_num,
        session_date=session_in.session_date,
        machine_used=session_in.machine_used,
        energy_parameters=session_in.energy_parameters,
        body_area=session_in.body_area,
        clinician_notes=session_in.clinician_notes,
        post_procedure_reaction=session_in.post_procedure_reaction,
        status="COMPLETED"
    )
    db.add(session)
    db.commit()
    db.refresh(session)

    return _build_procedure_session_response(session, db)


@router.get("/sessions/patient/{patient_id}", response_model=List[ProcedureSessionResponse])
def get_patient_sessions(
    patient_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("procedures:read"))
):
    """Retrieve full cosmetic procedure log for a patient"""
    sessions = db.query(ProcedureSession).filter(
        ProcedureSession.patient_id == patient_id,
        ProcedureSession.clinic_id == current_user.clinic_id,
        ProcedureSession.is_deleted == False
    ).order_by(ProcedureSession.session_date.desc(), ProcedureSession.created_at.desc()).all()

    return [_build_procedure_session_response(s, db) for s in sessions]


def _build_patient_package_response(p: PatientPackage, db: Session) -> PatientPackageResponse:
    patient = db.query(Patient).filter(Patient.id == p.patient_id, Patient.clinic_id == p.clinic_id).first()
    patient_name = f"{patient.first_name} {patient.last_name}" if patient else "Patient"
    patient_number = patient.patient_id if patient else ""
    package_name = p.package.name if p.package else "Package"

    return PatientPackageResponse(
        id=p.id,
        clinic_id=p.clinic_id,
        patient_id=p.patient_id,
        package_id=p.package_id,
        package_number=p.package_number,
        purchase_date=p.purchase_date,
        expiry_date=p.expiry_date,
        total_sessions=p.total_sessions,
        completed_sessions=p.completed_sessions,
        remaining_sessions=p.remaining_sessions,
        status=p.status,
        notes=p.notes,
        created_at=p.created_at,
        package_name=package_name,
        patient_name=patient_name,
        patient_number=patient_number
    )


def _build_procedure_session_response(s: ProcedureSession, db: Session) -> ProcedureSessionResponse:
    patient = db.query(Patient).filter(Patient.id == s.patient_id, Patient.clinic_id == s.clinic_id).first()
    patient_name = f"{patient.first_name} {patient.last_name}" if patient else "Patient"

    doctor_name = None
    if s.doctor_id:
        doc = db.query(Doctor).filter(Doctor.id == s.doctor_id, Doctor.clinic_id == s.clinic_id).first()
        if doc and doc.user:
            doctor_name = f"Dr. {doc.user.full_name}"

    procedure_name = s.procedure.name if s.procedure else "Procedure"

    return ProcedureSessionResponse(
        id=s.id,
        clinic_id=s.clinic_id,
        patient_id=s.patient_id,
        doctor_id=s.doctor_id,
        procedure_id=s.procedure_id,
        patient_package_id=s.patient_package_id,
        session_number=s.session_number,
        session_date=s.session_date,
        machine_used=s.machine_used,
        energy_parameters=s.energy_parameters or {},
        body_area=s.body_area,
        clinician_notes=s.clinician_notes,
        post_procedure_reaction=s.post_procedure_reaction,
        status=s.status,
        created_at=s.created_at,
        procedure_name=procedure_name,
        doctor_name=doctor_name,
        patient_name=patient_name
    )
