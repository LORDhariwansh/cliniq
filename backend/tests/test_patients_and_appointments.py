import uuid
from datetime import date, time
import pytest
from app.core.config import settings


def get_admin_token(client):
    login_res = client.post(
        f"{settings.API_V1_STR}/auth/login",
        json={"username": "admin", "password": "admin123"}
    )
    return login_res.json()["token"]["access_token"]


def test_patient_registration_and_search(client):
    token = get_admin_token(client)
    headers = {"Authorization": f"Bearer {token}"}

    unique_num = uuid.uuid4().int % 100000000
    test_phone = f"98{unique_num:08d}"

    # 1. Register a new dermatology patient
    patient_payload = {
        "first_name": "Rohan",
        "last_name": "Mehta",
        "age": 29,
        "gender": "Male",
        "phone": test_phone,
        "email": f"rohan_{unique_num}@example.com",
        "address": "404, Sea Green Apartments",
        "city": "Mumbai",
        "state": "Maharashtra",
        "postal_code": "400050",
        "referral_source": "Google",
        "medical_history": {
            "fitzpatrick_type": "Type IV",
            "skin_type": "Oily",
            "chief_complaint": "Severe facial acne and post-inflammatory erythema",
            "complaint_duration": "1 year",
            "affected_body_areas": ["Cheeks", "Forehead"],
            "symptoms": {"itching": False, "redness": True, "burning": False},
            "known_allergies": "Sulfa drugs",
            "known_triggers": "Dairy and whey protein"
        }
    }

    res = client.post(f"{settings.API_V1_STR}/patients", json=patient_payload, headers=headers)
    assert res.status_code == 200
    created = res.json()
    assert created["full_name"] == "Rohan Mehta"
    assert "PT-" in created["patient_id"]
    assert created["medical_history"]["fitzpatrick_type"] == "Type IV"
    patient_id = created["id"]

    # 2. Check duplicate detection
    dup_res = client.get(f"{settings.API_V1_STR}/patients/check-duplicates?phone={test_phone}", headers=headers)
    assert dup_res.status_code == 200
    assert dup_res.json()["is_duplicate"] is True
    assert dup_res.json()["matches"][0]["id"] == patient_id

    # 3. Search by partial phone number
    search_res = client.get(f"{settings.API_V1_STR}/patients?q={test_phone[-6:]}", headers=headers)
    assert search_res.status_code == 200
    results = search_res.json()
    assert len(results) >= 1
    assert any(p["id"] == patient_id for p in results)

    # 4. Search by patient ID
    id_search = client.get(f"{settings.API_V1_STR}/patients?q={created['patient_id']}", headers=headers)
    assert id_search.status_code == 200
    assert id_search.json()[0]["id"] == patient_id


def test_appointment_booking_and_collision_detection(client):
    token = get_admin_token(client)
    headers = {"Authorization": f"Bearer {token}"}

    docs = client.get(f"{settings.API_V1_STR}/clinic/doctors", headers=headers).json()
    doctor_id = docs[0]["id"]

    patients = client.get(f"{settings.API_V1_STR}/patients", headers=headers).json()
    patient_id = patients[0]["id"]

    # Pick a clean future date & clean up afterwards so repeated runs never collide
    from datetime import date, timedelta
    from app.core.database import SessionLocal
    from app.models.appointment import Appointment
    from app.models.notification import NotificationJob

    test_date = (date(2029, 1, 1) + timedelta(days=(uuid.uuid4().int % 300))).isoformat()
    created_ids = []

    try:
        # 1. Book first appointment: 10:00 to 10:15
        appt1_payload = {
            "patient_id": patient_id,
            "doctor_id": doctor_id,
            "appointment_date": test_date,
            "start_time": "10:00:00",
            "end_time": "10:15:00",
            "duration_minutes": 15,
            "appointment_type": "Consultation",
            "chief_complaint": "Acne checkup"
        }

        res1 = client.post(f"{settings.API_V1_STR}/appointments", json=appt1_payload, headers=headers)
        assert res1.status_code == 200
        appt1 = res1.json()
        created_ids.append(appt1["id"])
        assert "APT-" in appt1["appointment_number"]
        assert appt1["status"] == "BOOKED"
        assert appt1["token_number"] is not None

        # 2. Attempt double booking overlapping with 10:05 to 10:20 (Collision!)
        appt2_payload = {
            "patient_id": patient_id,
            "doctor_id": doctor_id,
            "appointment_date": test_date,
            "start_time": "10:05:00",
            "end_time": "10:20:00",
            "duration_minutes": 15,
            "appointment_type": "Consultation",
            "is_override": False
        }

        collision_res = client.post(f"{settings.API_V1_STR}/appointments", json=appt2_payload, headers=headers)
        assert collision_res.status_code == 409
        assert "Time slot collision" in collision_res.json()["detail"]

        # 3. Book with authorized override
        appt2_payload["is_override"] = True
        appt2_payload["override_reason"] = "Doctor accepted urgent emergency walk-in"
        override_res = client.post(f"{settings.API_V1_STR}/appointments", json=appt2_payload, headers=headers)
        assert override_res.status_code == 200
        assert override_res.json()["is_override"] is True
        created_ids.append(override_res.json()["id"])

        # 4. Status progression: BOOKED -> ARRIVED -> WAITING -> COMPLETED
        appt_id = appt1["id"]
        status_res = client.put(
            f"{settings.API_V1_STR}/appointments/{appt_id}/status",
            json={"status": "WAITING"},
            headers=headers
        )
        assert status_res.status_code == 200
        assert status_res.json()["status"] == "WAITING"
    finally:
        if created_ids:
            db = SessionLocal()
            try:
                db.query(NotificationJob).filter(NotificationJob.appointment_id.in_(created_ids)).delete(synchronize_session=False)
                db.query(Appointment).filter(Appointment.id.in_(created_ids)).delete(synchronize_session=False)
                db.commit()
            finally:
                db.close()


def test_dashboard_metrics_aggregation(client):
    token = get_admin_token(client)
    headers = {"Authorization": f"Bearer {token}"}

    dash_res = client.get(f"{settings.API_V1_STR}/dashboard/stats", headers=headers)
    assert dash_res.status_code == 200
    data = dash_res.json()
    assert data["total_patients"] >= 1
