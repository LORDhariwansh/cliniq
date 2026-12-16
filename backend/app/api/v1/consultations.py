from fastapi import APIRouter, Depends, HTTPException, status, Query
from sqlalchemy.orm import Session
from typing import List, Optional
from uuid import UUID
from datetime import date

from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.dependencies import require_permission, require_any_permission, get_user_permissions
from app.core.tenant import verify_clinic_appointment
from app.models.user import User
from app.models.consultation import Encounter, ExaminationFinding, Diagnosis, BodyMapAnnotation, ClinicalPhoto
from app.models.patient import Patient
from app.models.clinic import Doctor
from app.models.appointment import Appointment
from app.schemas.consultation import (
    EncounterCreate,
    EncounterUpdate,
    EncounterResponse,
    ExaminationFindingSchema,
    DiagnosisSchema,
    BodyMapAnnotationSchema,
    ClinicalTemplate
)

router = APIRouter()

# Dermatology clinical templates master
DERMATOLOGY_TEMPLATES = [
    ClinicalTemplate(
        id="acne-vulgaris",
        name="Acne Vulgaris (Grade II - Moderate)",
        category="Acneiform Eruptions",
        chief_complaint="Recurrent pimples, whiteheads, blackheads and oily skin on face for 6 months.",
        primary_lesion="Papule",
        secondary_lesion="Crust",
        distribution="Facial, T-zone and cheeks",
        suggested_diagnoses=["Acne Vulgaris (Grade II)", "Post-Inflammatory Hyperpigmentation (PIH)"],
        treatment_plan="1. Gentle non-comedogenic foaming cleanser twice daily.\n2. Clindamycin 1% + Adapalene 0.1% gel at night (thin layer).\n3. Broad spectrum SPF 50 sunscreen in morning.\n4. Avoid picking/squeezing lesions.",
        investigations="Hormonal profile (Serum Testosterone, DHEAS, Ultrasound Pelvis) if suspected PCOS."
    ),
    ClinicalTemplate(
        id="melasma",
        name="Melasma (Epidermal Type)",
        category="Pigmentary Disorders",
        chief_complaint="Brownish-grey pigmentation patches over cheekbones and forehead.",
        primary_lesion="Macule",
        secondary_lesion=None,
        distribution="Malar and centrofacial, symmetrical",
        suggested_diagnoses=["Melasma (Centrofacial pattern)", "Solar Lentigines"],
        treatment_plan="1. Strict photoprotection: Broad-spectrum tinted mineral sunscreen SPF 50+ reapplied every 3 hours.\n2. Azelaic Acid 20% cream in morning.\n3. Triple combination cream (Kligman's formula) at night for 6-8 weeks cycle.\n4. Consider Glycolic/Lactic peel after 4 weeks.",
        investigations="Wood's lamp examination, Dermoscopy."
    ),
    ClinicalTemplate(
        id="atopic-dermatitis",
        name="Atopic Dermatitis / Eczema",
        category="Dermatitis / Eczema",
        chief_complaint="Severe itching, redness, dryness and flaking skin over flexural areas.",
        primary_lesion="Plaque",
        secondary_lesion="Lichenification",
        distribution="Flexural (antecubital and popliteal fossae), neck and face",
        suggested_diagnoses=["Atopic Dermatitis", "Xerosis Cutis"],
        treatment_plan="1. Liberal ceramide-rich barrier repair moisturizer within 3 minutes of bathing.\n2. Mild topical corticosteroid (Fluticasone 0.05% or Mometasone 0.1%) cream for 7 days.\n3. Oral Antihistamine (Levocetirizine 5mg) at night for pruritus control.\n4. Luke-warm short showers; avoid harsh soaps.",
        investigations="Total Serum IgE, Absolute Eosinophil Count."
    ),
    ClinicalTemplate(
        id="plaque-psoriasis",
        name="Plaque Psoriasis",
        category="Papulosquamous Disorders",
        chief_complaint="Red, raised scaly patches on elbows, knees, and scalp with mild itching.",
        primary_lesion="Plaque",
        secondary_lesion="Scale",
        distribution="Extensor surfaces (elbows, knees, sacrum) and scalp",
        suggested_diagnoses=["Plaque Psoriasis (Chronic Plaque)", "Guttate Psoriasis"],
        treatment_plan="1. Topical Calcipotriol 0.005% + Betamethasone Dipropionate ointment once daily.\n2. Coal tar based shampoo for scalp plaques.\n3. Salicylic acid 3-6% ointment for thick hyperkeratotic plaques.\n4. Avoid Koebner phenomenon (trauma/scratches).",
        investigations="PASI Score calculation, Joint screening for Psoriatic Arthritis, Lipid Profile."
    ),
    ClinicalTemplate(
        id="androgenetic-alopecia",
        name="Androgenetic Alopecia (Male / Female)",
        category="Trichology / Hair Disorders",
        chief_complaint="Progressive hair thinning and receding hairline over crown and frontoparietal area for 1 year.",
        primary_lesion="Macule",
        secondary_lesion=None,
        distribution="Vertex and frontal scalp (Norwood Grade III / Ludwig Grade I)",
        suggested_diagnoses=["Androgenetic Alopecia", "Telogen Effluvium"],
        treatment_plan="1. Topical Minoxidil 5% solution 1ml twice daily to dry scalp.\n2. Peptide & Redensyl serum alternate nights.\n3. Nutritional supplementation (Biotin, Zinc, Iron, Vitamin D3).\n4. Suggested autologous PRP (Platelet-Rich Plasma) therapy (3 sessions, 4 weeks apart).",
        investigations="Trichoscopy (Hair diameter diversity >20%), Serum Ferritin, Vitamin B12, TSH."
    ),
    ClinicalTemplate(
        id="tinea-corporis",
        name="Tinea Corporis / Cruris (Fungal Infection)",
        category="Infectious Dermatology",
        chief_complaint="Circular, ring-shaped red lesions with active raised borders and intense itching.",
        primary_lesion="Plaque",
        secondary_lesion="Scale",
        distribution="Groin, trunk, axillae (centrifugal spread with central clearing)",
        suggested_diagnoses=["Tinea Corporis", "Tinea Cruris"],
        treatment_plan="1. Topical Luliconazole 1% or Amorolfine 0.25% cream twice daily for 3-4 weeks (extend 2cm beyond margin).\n2. Oral Itraconazole 100mg capsule twice daily after meals for 14 days.\n3. Avoid steroid-combination creams completely.\n4. Wear loose cotton clothes; keep skin folds dry.",
        investigations="KOH 10% Mount skin scraping for fungal hyphae."
    ),
]


@router.get("/templates", response_model=List[ClinicalTemplate])
def get_clinical_templates(current_user: User = Depends(require_permission("emr:read"))):
    """Retrieve pre-built dermatology clinical consultation templates"""
    return DERMATOLOGY_TEMPLATES


@router.get("/diagnoses-catalogue")
def get_diagnoses_catalogue(current_user: User = Depends(require_permission("emr:read"))):
    """Retrieve categorized dermatology diagnoses catalogue"""
    return [
        {"name": "Acne Vulgaris Grade I (Comedonal)", "category": "Acneiform"},
        {"name": "Acne Vulgaris Grade II (Papulopustular)", "category": "Acneiform"},
        {"name": "Acne Vulgaris Grade III (Nodular)", "category": "Acneiform"},
        {"name": "Acne Vulgaris Grade IV (Cystic / Conglobata)", "category": "Acneiform"},
        {"name": "Post-Inflammatory Hyperpigmentation (PIH)", "category": "Pigmentary"},
        {"name": "Melasma (Epidermal / Dermal / Mixed)", "category": "Pigmentary"},
        {"name": "Vitiligo (Focal / Vulgaris / Acrofacial)", "category": "Pigmentary"},
        {"name": "Atopic Dermatitis", "category": "Dermatitis"},
        {"name": "Seborrheic Dermatitis", "category": "Dermatitis"},
        {"name": "Contact Dermatitis (Allergic / Irritant)", "category": "Dermatitis"},
        {"name": "Plaque Psoriasis", "category": "Papulosquamous"},
        {"name": "Lichen Planus", "category": "Papulosquamous"},
        {"name": "Pityriasis Rosea", "category": "Papulosquamous"},
        {"name": "Androgenetic Alopecia", "category": "Trichology"},
        {"name": "Alopecia Areata", "category": "Trichology"},
        {"name": "Telogen Effluvium", "category": "Trichology"},
        {"name": "Tinea Corporis / Cruris", "category": "Infectious - Fungal"},
        {"name": "Onychomycosis", "category": "Infectious - Fungal"},
        {"name": "Bacterial Folliculitis / Furunculosis", "category": "Infectious - Bacterial"},
        {"name": "Herpes Zoster / Simplex", "category": "Infectious - Viral"},
        {"name": "Warts (Verruca Vulgaris / Plana)", "category": "Infectious - Viral"},
        {"name": "Urticaria (Acute / Chronic Spontaneous)", "category": "Allergic / Immunological"},
        {"name": "Rosacea (Erythematotelangiectatic / Papulopustular)", "category": "Vascular / Facial"},
        {"name": "Keloid / Hypertrophic Scar", "category": "Connective Tissue"},
    ]


@router.get("/follow-ups")
def list_due_followups(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_permission(["emr:read", "appointments:read"])),
):
    """Retrieve patients with recorded follow-up dates from completed consultations (diagnosis redacted without emr:read)."""
    today = date.today()
    perms = set(get_user_permissions(current_user))
    can_view_emr = "*" in perms or "emr:read" in perms

    encounters = (
        db.query(Encounter)
        .filter(
            Encounter.clinic_id == current_user.clinic_id,
            Encounter.follow_up_date.isnot(None),
            Encounter.is_deleted == False,
        )
        .order_by(Encounter.follow_up_date.asc())
        .limit(100)
        .all()
    )
    results = []
    for enc in encounters:
        patient = db.query(Patient).filter(Patient.id == enc.patient_id).first()
        if not patient or patient.is_deleted:
            continue
        primary_diag = next((d.diagnosis_name for d in enc.diagnoses if not d.is_deleted), None) if can_view_emr else None
        # Check if patient already booked an upcoming appointment after encounter_date
        booked_after = (
            db.query(Appointment)
            .filter(
                Appointment.clinic_id == current_user.clinic_id,
                Appointment.patient_id == patient.id,
                Appointment.appointment_date >= enc.follow_up_date,
                Appointment.status.notin_(["CANCELLED", "NO_SHOW"]),
                Appointment.is_deleted == False,
            )
            .first()
        )
        days_overdue = (today - enc.follow_up_date).days if enc.follow_up_date < today else 0
        results.append(
            {
                "id": str(enc.id),
                "patient_id": str(patient.id),
                "patient_code": patient.patient_id,
                "patient_name": patient.full_name,
                "phone": patient.phone,
                "diagnosis": (primary_diag or enc.assessment or enc.chief_complaint or "Dermatology Follow-Up") if can_view_emr else "Dermatology Follow-Up",
                "original_visit_date": enc.encounter_date.isoformat(),
                "due_date": enc.follow_up_date.isoformat(),
                "days_overdue": days_overdue,
                "status": "BOOKED" if booked_after else "DUE",
            }
        )
    return results


@router.get("", response_model=List[EncounterResponse])
@router.get("/", response_model=List[EncounterResponse], include_in_schema=False)
def list_encounters(
    patient_id: Optional[UUID] = None,
    encounter_date: Optional[date] = None,
    limit: int = 100,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("emr:read")),
):
    """List clinical encounters filtered optionally by patient_id or date."""
    query = db.query(Encounter).filter(
        Encounter.clinic_id == current_user.clinic_id,
        Encounter.is_deleted == False,
    )
    if patient_id:
        query = query.filter(Encounter.patient_id == patient_id)
    if encounter_date:
        query = query.filter(Encounter.encounter_date == encounter_date)
    encounters = query.order_by(Encounter.encounter_date.desc(), Encounter.created_at.desc()).limit(limit).all()
    return [_build_encounter_response(e, db) for e in encounters]


@router.post("", response_model=EncounterResponse, status_code=status.HTTP_201_CREATED)
@router.post("/", response_model=EncounterResponse, status_code=status.HTTP_201_CREATED, include_in_schema=False)
def create_encounter(
    encounter_in: EncounterCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("emr:write"))
):
    """Record a comprehensive dermatological consultation encounter"""
    # Verify patient
    patient = db.query(Patient).filter(
        Patient.id == encounter_in.patient_id,
        Patient.clinic_id == current_user.clinic_id,
        Patient.is_deleted == False
    ).first()
    if not patient:
        raise HTTPException(status_code=404, detail="Patient not found")

    # Verify doctor
    doctor = db.query(Doctor).filter(
        Doctor.id == encounter_in.doctor_id,
        Doctor.clinic_id == current_user.clinic_id,
        Doctor.is_active == True
    ).first()
    if not doctor:
        raise HTTPException(status_code=404, detail="Doctor not found")
    if encounter_in.appointment_id is not None:
        verify_clinic_appointment(
            db,
            current_user.clinic_id,
            encounter_in.appointment_id,
            patient_id=encounter_in.patient_id,
        )

    encounter = Encounter(
        clinic_id=current_user.clinic_id,
        patient_id=encounter_in.patient_id,
        doctor_id=encounter_in.doctor_id,
        appointment_id=encounter_in.appointment_id,
        encounter_date=encounter_in.encounter_date,
        encounter_type=encounter_in.encounter_type,
        chief_complaint=encounter_in.chief_complaint,
        hpi=encounter_in.hpi,
        duration=encounter_in.duration,
        symptoms=encounter_in.symptoms,
        past_treatments=encounter_in.past_treatments,
        current_medications=encounter_in.current_medications,
        relevant_medical_history=encounter_in.relevant_medical_history,
        allergies=encounter_in.allergies,
        assessment=encounter_in.assessment,
        treatment_plan=encounter_in.treatment_plan,
        follow_up_instructions=encounter_in.follow_up_instructions,
        follow_up_date=encounter_in.follow_up_date,
        doctor_notes=encounter_in.doctor_notes
    )
    db.add(encounter)
    db.flush()

    # Add Examination Findings
    if encounter_in.examination_findings:
        for finding in encounter_in.examination_findings:
            db_finding = ExaminationFinding(
                clinic_id=current_user.clinic_id,
                encounter_id=encounter.id,
                primary_lesion_morphology=finding.primary_lesion_morphology,
                secondary_lesion_morphology=finding.secondary_lesion_morphology,
                distribution=finding.distribution,
                body_location=finding.body_location,
                laterality=finding.laterality,
                lesion_size=finding.lesion_size,
                color=finding.color,
                border_characteristics=finding.border_characteristics,
                surface_appearance=finding.surface_appearance,
                scaling=finding.scaling,
                erythema=finding.erythema,
                dermoscopy_findings=finding.dermoscopy_findings,
                clinician_observations=finding.clinician_observations
            )
            db.add(db_finding)

    # Add Diagnoses
    if encounter_in.diagnoses:
        for diag in encounter_in.diagnoses:
            db_diag = Diagnosis(
                clinic_id=current_user.clinic_id,
                encounter_id=encounter.id,
                diagnosis_name=diag.diagnosis_name,
                category=diag.category,
                is_primary=diag.is_primary,
                notes=diag.notes
            )
            db.add(db_diag)

    # Add Body Map Annotations
    if encounter_in.body_map_annotations:
        for bma in encounter_in.body_map_annotations:
            db_bma = BodyMapAnnotation(
                clinic_id=current_user.clinic_id,
                encounter_id=encounter.id,
                body_region=bma.body_region,
                coordinates_json=bma.coordinates_json,
                notes=bma.notes
            )
            db.add(db_bma)

    # If linked to appointment, advance status to COMPLETED
    if encounter_in.appointment_id:
        appointment = db.query(Appointment).filter(
            Appointment.id == encounter_in.appointment_id,
            Appointment.clinic_id == current_user.clinic_id
        ).first()
        if appointment:
            appointment.status = "COMPLETED"

    db.commit()
    db.refresh(encounter)

    # Format response
    return _build_encounter_response(encounter, db)


@router.get("/patient/{patient_id}", response_model=List[EncounterResponse])
def get_patient_encounters(
    patient_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("emr:read"))
):
    """Retrieve full chronological consultation history for a patient"""
    encounters = db.query(Encounter).filter(
        Encounter.patient_id == patient_id,
        Encounter.clinic_id == current_user.clinic_id,
        Encounter.is_deleted == False
    ).order_by(Encounter.encounter_date.desc(), Encounter.created_at.desc()).all()

    return [_build_encounter_response(e, db) for e in encounters]


@router.get("/{encounter_id}", response_model=EncounterResponse)
def get_encounter(
    encounter_id: UUID,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("emr:read"))
):
    """Retrieve single encounter with examination, body maps, diagnoses and clinical photos"""
    encounter = db.query(Encounter).filter(
        Encounter.id == encounter_id,
        Encounter.clinic_id == current_user.clinic_id,
        Encounter.is_deleted == False
    ).first()
    if not encounter:
        raise HTTPException(status_code=404, detail="Encounter not found")

    return _build_encounter_response(encounter, db)


@router.put("/{encounter_id}", response_model=EncounterResponse)
def update_encounter(
    encounter_id: UUID,
    encounter_in: EncounterUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("emr:write"))
):
    """Update consultation notes and findings"""
    encounter = db.query(Encounter).filter(
        Encounter.id == encounter_id,
        Encounter.clinic_id == current_user.clinic_id,
        Encounter.is_deleted == False
    ).first()
    if not encounter:
        raise HTTPException(status_code=404, detail="Encounter not found")

    update_fields = [
        "chief_complaint", "hpi", "duration", "symptoms", "past_treatments",
        "current_medications", "relevant_medical_history", "allergies",
        "assessment", "treatment_plan", "follow_up_instructions",
        "follow_up_date", "doctor_notes"
    ]
    for field in update_fields:
        val = getattr(encounter_in, field)
        if val is not None:
            setattr(encounter, field, val)

    if encounter_in.diagnoses is not None:
        db.query(Diagnosis).filter(Diagnosis.encounter_id == encounter.id).delete()
        for diag in encounter_in.diagnoses:
            db.add(Diagnosis(
                clinic_id=current_user.clinic_id,
                encounter_id=encounter.id,
                diagnosis_name=diag.diagnosis_name,
                category=diag.category,
                is_primary=diag.is_primary,
                notes=diag.notes
            ))

    if encounter_in.body_map_annotations is not None:
        db.query(BodyMapAnnotation).filter(BodyMapAnnotation.encounter_id == encounter.id).delete()
        for bma in encounter_in.body_map_annotations:
            db.add(BodyMapAnnotation(
                clinic_id=current_user.clinic_id,
                encounter_id=encounter.id,
                body_region=bma.body_region,
                coordinates_json=bma.coordinates_json,
                notes=bma.notes
            ))

    db.commit()
    db.refresh(encounter)
    return _build_encounter_response(encounter, db)


def _build_encounter_response(encounter: Encounter, db: Session) -> EncounterResponse:
    # Get doctor name
    doctor = db.query(Doctor).filter(Doctor.id == encounter.doctor_id, Doctor.clinic_id == encounter.clinic_id).first()
    doctor_name = f"Dr. {doctor.user.full_name}" if doctor and doctor.user else "Doctor"

    # Get patient info
    patient = db.query(Patient).filter(Patient.id == encounter.patient_id, Patient.clinic_id == encounter.clinic_id).first()
    patient_name = f"{patient.first_name} {patient.last_name}" if patient else "Patient"
    patient_number = patient.patient_id if patient else ""

    findings = [
        ExaminationFindingSchema.model_validate(f) for f in encounter.examination_findings if not f.is_deleted
    ]
    diagnoses = [
        DiagnosisSchema.model_validate(d) for d in encounter.diagnoses if not d.is_deleted
    ]
    annotations = [
        BodyMapAnnotationSchema.model_validate(b) for b in encounter.body_map_annotations if not b.is_deleted
    ]
    photos = [
        ClinicalPhotoResponse.model_validate(p) for p in encounter.clinical_photos if not p.is_deleted
    ]

    resp = EncounterResponse(
        id=encounter.id,
        clinic_id=encounter.clinic_id,
        patient_id=encounter.patient_id,
        doctor_id=encounter.doctor_id,
        appointment_id=encounter.appointment_id,
        encounter_date=encounter.encounter_date,
        encounter_type=encounter.encounter_type,
        chief_complaint=encounter.chief_complaint,
        hpi=encounter.hpi,
        duration=encounter.duration,
        symptoms=encounter.symptoms or {},
        past_treatments=encounter.past_treatments,
        current_medications=encounter.current_medications,
        relevant_medical_history=encounter.relevant_medical_history,
        allergies=encounter.allergies,
        assessment=encounter.assessment,
        treatment_plan=encounter.treatment_plan,
        follow_up_instructions=encounter.follow_up_instructions,
        follow_up_date=encounter.follow_up_date,
        doctor_notes=encounter.doctor_notes,
        created_at=encounter.created_at,
        updated_at=encounter.updated_at,
        doctor_name=doctor_name,
        patient_name=patient_name,
        patient_number=patient_number,
        examination_findings=findings,
        diagnoses=diagnoses,
        body_map_annotations=annotations,
        clinical_photos=photos
    )
    return resp
