import uuid
from datetime import date, datetime, timedelta

from app.core.config import settings
from app.core.database import SessionLocal
from app.models.appointment import Appointment
from app.models.billing import Invoice, InvoiceItem, PatientLedger, Payment
from app.models.clinic import Clinic, Doctor
from app.models.consultation import BodyMapAnnotation, Diagnosis, Encounter, ExaminationFinding
from app.models.patient import Patient, PatientMedicalHistory
from app.models.prescription import Prescription, PrescriptionItem


def _admin_headers(client):
    res = client.post(
        f"{settings.API_V1_STR}/auth/login",
        json={"username": "admin", "password": "admin123"},
    )
    assert res.status_code == 200
    return {"Authorization": f"Bearer {res.json()['token']['access_token']}"}


def _reception_headers(client):
    res = client.post(
        f"{settings.API_V1_STR}/auth/reception/login",
        json={"username": "reception", "password": "reception123"},
    )
    assert res.status_code == 200
    return {"Authorization": f"Bearer {res.json()['token']['access_token']}"}


def test_complete_reception_doctor_billing_workflow(client):
    admin_hdr = _admin_headers(client)
    rec_hdr = _reception_headers(client)

    created_patient_id = None
    created_appt_id = None
    created_enc_id = None
    created_rx_id = None
    created_inv_id = None

    try:
        # 1. Reception registers patient & checks duplicates
        unique_phone = f"+919866{uuid.uuid4().int % 1000000:06d}"
        pt_res = client.post(
            f"{settings.API_V1_STR}/patients",
            headers=rec_hdr,
            json={
                "first_name": "Kavya",
                "last_name": "Nair",
                "phone": unique_phone,
                "gender": "Female",
                "age": 27,
                "medical_history": {"known_allergies": "Sulfonamides"},
            },
        )
        assert pt_res.status_code == 200, pt_res.text
        created_patient_id = pt_res.json()["id"]

        dup_res = client.get(
            f"{settings.API_V1_STR}/patients/check-duplicates",
            headers=rec_hdr,
            params={"phone": unique_phone},
        )
        assert dup_res.status_code == 200
        assert dup_res.json()["is_duplicate"] is True

        # 2. Fetch active doctor & book appointment for today
        docs = client.get(f"{settings.API_V1_STR}/clinic/doctors", headers=rec_hdr).json()
        doctor_id = docs[0]["id"]
        today = date.today().isoformat()

        appt_res = client.post(
            f"{settings.API_V1_STR}/appointments",
            headers=rec_hdr,
            json={
                "patient_id": created_patient_id,
                "doctor_id": doctor_id,
                "appointment_date": today,
                "start_time": "16:15:00",
                "end_time": "16:30:00",
                "duration_minutes": 15,
                "appointment_type": "NEW_CONSULTATION",
                "source": "FRONT_DESK",
                "chief_complaint": "Acne breakout on cheeks",
                "is_override": True,
                "override_reason": "E2E queue test",
            },
        )
        assert appt_res.status_code == 200, appt_res.text
        created_appt_id = appt_res.json()["id"]

        # 3. Verify GET /appointments/queue enrichment & transition BOOKED -> WAITING -> IN_CONSULTATION
        q_res = client.get(f"{settings.API_V1_STR}/appointments/queue", headers=rec_hdr)
        assert q_res.status_code == 200
        row = next((r for r in q_res.json() if r["id"] == created_appt_id), None)
        assert row is not None
        assert row["patient_age"] == 27
        assert row["patient_gender"] == "Female"
        assert row["patient_allergies"] == "Sulfonamides"

        for st in ("WAITING", "IN_CONSULTATION"):
            st_res = client.put(
                f"{settings.API_V1_STR}/appointments/{created_appt_id}/status",
                headers=rec_hdr,
                json={"status": st},
            )
            assert st_res.status_code == 200
            assert st_res.json()["status"] == st

        # 4. Doctor finishes consultation (Encounter + Prescription + COMPLETED status)
        follow_dt = (date.today() + timedelta(days=14)).isoformat()
        enc_res = client.post(
            f"{settings.API_V1_STR}/consultations",
            headers=admin_hdr,
            json={
                "patient_id": created_patient_id,
                "doctor_id": doctor_id,
                "appointment_id": created_appt_id,
                "encounter_date": today,
                "chief_complaint": "Acne breakout on cheeks",
                "assessment": "Acne Vulgaris Grade II",
                "treatment_plan": "Adapalene gel at night",
                "follow_up_date": follow_dt,
                "diagnoses": [{"diagnosis_name": "Acne Vulgaris Grade II", "category": "Acneiform", "is_primary": True}],
                "examination_findings": [{"clinician_observations": "Closed comedones"}],
                "body_map_annotations": [{"body_region": "Face", "coordinates_json": [{"x": 40, "y": 40}], "notes": "Cheek"}],
            },
        )
        assert enc_res.status_code == 201, enc_res.text
        created_enc_id = enc_res.json()["id"]

        rx_res = client.post(
            f"{settings.API_V1_STR}/prescriptions",
            headers=admin_hdr,
            json={
                "patient_id": created_patient_id,
                "doctor_id": doctor_id,
                "encounter_id": created_enc_id,
                "prescription_date": today,
                "diagnosis_summary": "Acne Vulgaris Grade II",
                "general_advice": "Use gentle cleanser",
                "follow_up_days": 14,
                "items": [
                    {
                        "medicine_name": "Adapalene 0.1% Gel",
                        "dosage_form": "Gel",
                        "strength": "0.1%",
                        "frequency": "Once daily at night",
                        "duration": "30 Days",
                    }
                ],
            },
        )
        assert rx_res.status_code == 201, rx_res.text
        created_rx_id = rx_res.json()["id"]
        assert rx_res.json()["patient_age"] == 27

        rx_pdf = client.get(f"{settings.API_V1_STR}/prescriptions/{created_rx_id}/pdf", headers=admin_hdr)
        assert rx_pdf.status_code == 200
        assert rx_pdf.content.startswith(b"%PDF")

        # Mark COMPLETED explicitly via PUT too
        done_res = client.put(
            f"{settings.API_V1_STR}/appointments/{created_appt_id}/status",
            headers=admin_hdr,
            json={"status": "COMPLETED"},
        )
        assert done_res.status_code == 200
        assert done_res.json()["status"] == "COMPLETED"

        # 5. Follow-up tracker returns newly recorded follow-up & Patient consultations/prescriptions query routes work
        fu_res = client.get(f"{settings.API_V1_STR}/consultations/follow-ups", headers=rec_hdr)
        assert fu_res.status_code == 200
        assert any(f["patient_id"] == created_patient_id for f in fu_res.json())

        c_list = client.get(f"{settings.API_V1_STR}/consultations?patient_id={created_patient_id}", headers=admin_hdr)
        assert c_list.status_code == 200 and len(c_list.json()) == 1

        p_list = client.get(f"{settings.API_V1_STR}/prescriptions?patient_id={created_patient_id}", headers=admin_hdr)
        assert p_list.status_code == 200 and len(p_list.json()) == 1

        # 6. Reception Billing alias routes + payment + receipt PDF + real dashboard today_collection
        inv_res = client.post(
            f"{settings.API_V1_STR}/billing/invoices",
            headers=rec_hdr,
            json={
                "patient_id": created_patient_id,
                "doctor_id": doctor_id,
                "encounter_id": created_enc_id,
                "invoice_date": today,
                "tax_rate": 0.0,
                "items": [
                    {
                        "item_type": "CONSULTATION",
                        "item_name": "Dermatology Consultation",
                        "unit_price": 600.0,
                        "quantity": 1,
                        "discount_amount": 0.0,
                        "tax_amount": 0.0,
                        "total_price": 600.0,
                    }
                ],
            },
        )
        assert inv_res.status_code == 201, inv_res.text
        created_inv_id = inv_res.json()["id"]

        pay_res = client.post(
            f"{settings.API_V1_STR}/billing/invoices/{created_inv_id}/payments",
            headers=rec_hdr,
            json={"amount": 600.0, "payment_method": "UPI"},
        )
        assert pay_res.status_code == 201, pay_res.text

        inv_pdf = client.get(f"{settings.API_V1_STR}/billing/invoices/{created_inv_id}/pdf", headers=rec_hdr)
        assert inv_pdf.status_code == 200
        assert inv_pdf.content.startswith(b"%PDF")

        ledger_res = client.get(f"{settings.API_V1_STR}/billing/ledger/{created_patient_id}", headers=rec_hdr)
        assert ledger_res.status_code == 200 and len(ledger_res.json()) == 2

        stats_res = client.get(f"{settings.API_V1_STR}/dashboard/stats", headers=admin_hdr)
        assert stats_res.status_code == 200
        assert stats_res.json()["today_collection"] >= 600.0
    finally:
        db = SessionLocal()
        try:
            if created_inv_id:
                db.query(Payment).filter(Payment.invoice_id == created_inv_id).delete(synchronize_session=False)
                db.query(InvoiceItem).filter(InvoiceItem.invoice_id == created_inv_id).delete(synchronize_session=False)
                db.query(Invoice).filter(Invoice.id == created_inv_id).delete(synchronize_session=False)
            if created_patient_id:
                db.query(PatientLedger).filter(PatientLedger.patient_id == created_patient_id).delete(synchronize_session=False)
            if created_rx_id:
                db.query(PrescriptionItem).filter(PrescriptionItem.prescription_id == created_rx_id).delete(synchronize_session=False)
                db.query(Prescription).filter(Prescription.id == created_rx_id).delete(synchronize_session=False)
            if created_enc_id:
                db.query(ExaminationFinding).filter(ExaminationFinding.encounter_id == created_enc_id).delete(synchronize_session=False)
                db.query(Diagnosis).filter(Diagnosis.encounter_id == created_enc_id).delete(synchronize_session=False)
                db.query(BodyMapAnnotation).filter(BodyMapAnnotation.encounter_id == created_enc_id).delete(synchronize_session=False)
                db.query(Encounter).filter(Encounter.id == created_enc_id).delete(synchronize_session=False)
            if created_appt_id:
                db.query(Appointment).filter(Appointment.id == created_appt_id).delete(synchronize_session=False)
            if created_patient_id:
                db.query(PatientMedicalHistory).filter(PatientMedicalHistory.patient_id == created_patient_id).delete(synchronize_session=False)
                db.query(Patient).filter(Patient.id == created_patient_id).delete(synchronize_session=False)
            db.commit()
        finally:
            db.close()
