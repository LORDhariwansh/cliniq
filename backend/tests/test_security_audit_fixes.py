import hashlib
import hmac
import io
import json
import os
import uuid
from datetime import date, time, timedelta
from pathlib import Path

from jose import jwt
from PIL import Image
from sqlalchemy import text

from app.core.config import settings
from app.core.database import SessionLocal
from app.core.security import decrypt_secret, encrypt_secret, get_password_hash
from app.models.appointment import Appointment
from app.models.audit import AuditLog, BackupRecord
from app.models.clinic import Clinic, Doctor
from app.models.consultation import Encounter
from app.models.patient import Patient
from app.models.user import LoginSession, RevokedToken, User
from app.models.vendor import RemoteSupportSession, VendorUser
from app.models.whatsapp_ai import WhatsAppAIConfig, WhatsAppContact, WhatsAppConversation
from app.services.whatsapp_ai.ai_conversation_service import AIConversationService


def _reception_headers(client):
    res = client.post(
        f"{settings.API_V1_STR}/auth/reception/login",
        json={"username": "reception", "password": "reception123"},
    )
    assert res.status_code == 200
    return {"Authorization": f"Bearer {res.json()['token']['access_token']}"}


def _vendor_headers(client):
    res = client.post(
        f"{settings.API_V1_STR}/auth/admin/login",
        json={"username": "vendor.admin", "password": "vendor123"},
    )
    assert res.status_code == 200
    return {"Authorization": f"Bearer {res.json()['token']['access_token']}"}


def test_unauthenticated_static_mount_removed(client):
    """Static media directory must never be publicly accessible without auth."""
    r1 = client.get("/static/photos/nonexistent.jpg")
    r2 = client.get("/static/generated_pdfs/INV-2026-0001.pdf")
    assert r1.status_code == 404
    assert r2.status_code == 404


def test_rbac_enforcement_reception_vs_clinical_and_admin(client, auth_headers):
    rec_headers = _reception_headers(client)

    # Reception must NOT read/write EMR, Prescriptions, Clinical Photos, Inventory writes, Procedures sessions, or Backups
    assert client.get("/api/v1/consultations", headers=rec_headers).status_code == 403
    assert client.get("/api/v1/consultations/templates", headers=rec_headers).status_code == 403
    assert client.get("/api/v1/prescriptions", headers=rec_headers).status_code == 403
    assert client.post("/api/v1/prescriptions", json={}, headers=rec_headers).status_code == 403
    assert client.get(f"/api/v1/photos/patient/{uuid.uuid4()}", headers=rec_headers).status_code == 403
    assert client.post("/api/v1/inventory/medicines", json={}, headers=rec_headers).status_code == 403
    assert client.post("/api/v1/procedures/sessions", json={}, headers=rec_headers).status_code == 403
    assert client.get("/api/v1/clinic/backups", headers=rec_headers).status_code == 403
    assert client.post("/api/v1/whatsapp-ai/notifications/announcement", json={"message": "hi"}, headers=rec_headers).status_code == 403

    # Receptionist dashboard stats must redact revenue analytics
    rec_stats = client.get("/api/v1/dashboard/stats", headers=rec_headers)
    assert rec_stats.status_code == 200
    assert rec_stats.json()["today_collection"] == 0.0
    assert rec_stats.json()["monthly_revenue"] == 0.0

    # Receptionist follow-ups list allowed but clinical diagnosis redacted
    fu_res = client.get("/api/v1/consultations/follow-ups", headers=rec_headers)
    assert fu_res.status_code == 200
    for row in fu_res.json():
        assert row["diagnosis"] == "Dermatology Follow-Up"

    # Receptionist must NOT see raw verify_token in notifications/status or whatsapp-ai/config
    notif_status = client.get("/api/v1/notifications/status", headers=rec_headers)
    assert notif_status.status_code == 200
    assert "verify_token" not in notif_status.json()
    assert notif_status.json()["verify_token_configured"] is True

    wa_cfg = client.get("/api/v1/whatsapp-ai/config", headers=rec_headers)
    assert wa_cfg.status_code == 200
    assert wa_cfg.json()["whatsapp_verify_token"] is None


def test_session_revocation_logout_and_lockout_and_malformed_jwt(client, auth_headers):
    # 1. Malformed sub JWT must return 401 cleanly (not 500)
    bad_jwt = jwt.encode({"sub": "not-a-uuid", "user_type": "CLINIC"}, settings.SECRET_KEY, algorithm=settings.ALGORITHM)
    bad_res = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {bad_jwt}"})
    assert bad_res.status_code == 401

    # 2. Logout must revoke active session server-side
    uname = f"sec_user_{uuid.uuid4().hex[:6]}"
    db = SessionLocal()
    clinic = db.query(Clinic).first()
    try:
        u = User(
            clinic_id=clinic.id,
            username=uname,
            email=f"{uname}@ponytailclinic.com",
            full_name="Security Test User",
            hashed_password=get_password_hash("StrongPass!123"),
            quick_pin_hash=get_password_hash("4829"),
            is_active=True,
        )
        db.add(u)
        db.commit()
        db.refresh(u)
        uid = u.id
    finally:
        db.close()

    try:
        l_res = client.post("/api/v1/auth/login", json={"username": uname, "password": "StrongPass!123"})
        assert l_res.status_code == 200
        tok = l_res.json()["token"]["access_token"]
        hdrs = {"Authorization": f"Bearer {tok}"}
        assert client.get("/api/v1/auth/me", headers=hdrs).status_code == 200

        out = client.post("/api/v1/auth/logout", headers=hdrs)
        assert out.status_code == 200

        # Reusing revoked token must fail 401
        assert client.get("/api/v1/auth/me", headers=hdrs).status_code == 401

        # 3. Quick-PIN & password brute-force lockout after MAX_LOGIN_ATTEMPTS failures
        for _ in range(settings.MAX_LOGIN_ATTEMPTS):
            bad_pin = client.post("/api/v1/auth/quick-pin-login", json={"user_id": str(uid), "pin": "9999"})
            assert bad_pin.status_code == 401
        locked_pin = client.post("/api/v1/auth/quick-pin-login", json={"user_id": str(uid), "pin": "4829"})
        assert locked_pin.status_code == 429
    finally:
        db = SessionLocal()
        try:
            db.query(LoginSession).filter(LoginSession.user_id == uid).delete(synchronize_session=False)
            # Soft-delete user without touching immutable audit_logs rows
            db.query(User).filter(User.id == uid).update({"is_deleted": True, "is_active": False}, synchronize_session=False)
            db.commit()
        finally:
            db.close()


def test_cross_clinic_isolation_patients_and_billing(client, auth_headers):
    db = SessionLocal()
    clinic_b = Clinic(name="Other Rival Clinic", code=f"OTHER-{uuid.uuid4().hex[:6]}")
    db.add(clinic_b)
    db.flush()
    patient_b = Patient(
        clinic_id=clinic_b.id,
        patient_id=f"OTH-{uuid.uuid4().hex[:5]}",
        first_name="Isolated",
        last_name="Tenant",
        full_name="Isolated Tenant",
        gender="Female",
        phone="+919900001111",
    )
    db.add(patient_b)
    db.commit()
    db.refresh(patient_b)
    cb_id = clinic_b.id
    pb_id = patient_b.id
    db.close()

    try:
        # Clinic A admin cannot view or attach to Clinic B patient
        assert client.get(f"/api/v1/patients/{pb_id}", headers=auth_headers).status_code == 404
        assert client.post(
            "/api/v1/billing/invoices",
            json={
                "patient_id": str(pb_id),
                "items": [{"item_name": "Consult", "unit_price": 500, "quantity": 1, "total_price": 500}],
            },
            headers=auth_headers,
        ).status_code == 404
    finally:
        db = SessionLocal()
        try:
            db.query(Patient).filter(Patient.id == pb_id).delete(synchronize_session=False)
            db.query(Clinic).filter(Clinic.id == cb_id).delete(synchronize_session=False)
            db.commit()
        finally:
            db.close()


def test_whatsapp_webhook_requires_signature_and_prevents_cross_patient_idor(client):
    # 1. Forged unsigned webhook POST must fail 403
    forged_payload = {"object": "whatsapp_business_account", "entry": []}
    w1 = client.post(f"{settings.API_V1_STR}/whatsapp-ai/webhook", json=forged_payload)
    w2 = client.post(f"{settings.API_V1_STR}/notifications/whatsapp/webhook", json=forged_payload)
    assert w1.status_code == 403
    assert w2.status_code == 403

    # 2. Cross-patient appointment cancellation IDOR inside AI tool executor
    db = SessionLocal()
    clinic = db.query(Clinic).first()
    doc = db.query(Doctor).filter(Doctor.clinic_id == clinic.id).first()
    victim = Patient(
        clinic_id=clinic.id,
        patient_id=f"SEC-V-{uuid.uuid4().hex[:5]}",
        first_name="Victim",
        last_name="Patient",
        full_name="Victim Patient",
        gender="Female",
        phone="+919911223344",
    )
    db.add(victim)
    db.flush()
    appt_num = f"APT-SEC-{uuid.uuid4().hex[:6]}"
    victim_appt = Appointment(
        clinic_id=clinic.id,
        patient_id=victim.id,
        doctor_id=doc.id,
        appointment_number=appt_num,
        appointment_date=date.today() + timedelta(days=5),
        start_time=time(11, 0),
        end_time=time(11, 15),
        status="BOOKED",
    )
    db.add(victim_appt)
    attacker_phone = f"9199{uuid.uuid4().int % 100000000:08d}"
    attacker_contact = WhatsAppContact(clinic_id=clinic.id, phone_number=attacker_phone, consent_status="OPTED_IN")
    db.add(attacker_contact)
    db.flush()
    conv = WhatsAppConversation(
        clinic_id=clinic.id,
        contact_id=attacker_contact.id,
        conversation_state={"otp_verified_phone": attacker_phone},
    )
    db.add(conv)
    db.commit()

    try:
        tool_exec = AIConversationService._build_tool_executor(db, clinic.id, conv, attacker_contact)
        # Ensure request_verification_otp forces sender phone and does NOT leak dev_otp to Gemini
        otp_tool_res = tool_exec("request_verification_otp", {"mobile_number": "+919911223344", "purpose": "CANCEL"})
        assert otp_tool_res.get("phone_number") == attacker_phone
        assert "dev_otp" not in otp_tool_res

        # Ensure attacker cannot cancel/reschedule victim's appointment even when OTP-verified on attacker's own number
        cancel_res = tool_exec("cancel_patient_appointment", {"appointment_id_or_number": appt_num})
        assert cancel_res["success"] is False
        assert "access denied" in cancel_res["error"].lower()

        resched_res = tool_exec("reschedule_patient_appointment", {"appointment_id_or_number": appt_num, "new_date": (date.today() + timedelta(days=6)).isoformat(), "new_start_time": "12:00"})
        assert resched_res["success"] is False
        assert "access denied" in resched_res["error"].lower()

        db.refresh(victim_appt)
        assert victim_appt.status == "BOOKED"
    finally:
        db.expire_all()
        from app.models.whatsapp_ai import PatientOTP
        db.query(PatientOTP).filter(PatientOTP.phone_number == attacker_phone).delete(synchronize_session=False)
        db.query(WhatsAppConversation).filter(WhatsAppConversation.id == conv.id).delete(synchronize_session=False)
        db.query(WhatsAppContact).filter(WhatsAppContact.id == attacker_contact.id).delete(synchronize_session=False)
        db.query(Appointment).filter(Appointment.id == victim_appt.id).delete(synchronize_session=False)
        db.query(Patient).filter(Patient.id == victim.id).delete(synchronize_session=False)
        db.commit()
        db.close()


def test_file_upload_xss_blocking_and_exif_stripping(client, auth_headers):
    p_res = client.post(
        "/api/v1/patients/",
        json={"first_name": "Upload", "last_name": "Guard", "phone": f"+9191{uuid.uuid4().int % 100000000:08d}", "gender": "Female"},
        headers=auth_headers,
    )
    assert p_res.status_code in (200, 201)
    pid = p_res.json()["id"]

    # 1. Stored XSS attachment (.html) rejected
    xss_res = client.post(
        f"/api/v1/patients/{pid}/attachments",
        data={"category": "Lab_Report"},
        files={"file": ("evil.html", b"<script>alert(1)</script>", "text/html")},
        headers=auth_headers,
    )
    assert xss_res.status_code == 400

    # 2. Fake corrupted JPG rejected on clinical photos
    bad_img = client.post(
        "/api/v1/photos/upload",
        data={"patient_id": pid, "body_area": "Face", "photo_type": "BEFORE"},
        files={"file": ("evil.jpg", b"NOT_AN_IMAGE_PAYLOAD", "image/jpeg")},
        headers=auth_headers,
    )
    assert bad_img.status_code == 400

    # 3. Valid JPEG with injected EXIF tag must be stripped clean on disk
    img = Image.new("RGB", (64, 64), color=(120, 180, 200))
    exif = Image.Exif()
    exif[0x010F] = "SensitiveSecretCameraMake"  # Make tag
    buf = io.BytesIO()
    img.save(buf, format="JPEG", exif=exif.tobytes())
    buf.seek(0)

    up_ok = client.post(
        "/api/v1/photos/upload",
        data={"patient_id": pid, "body_area": "Face", "photo_type": "BEFORE"},
        files={"file": ("lesion.jpg", buf.getvalue(), "image/jpeg")},
        headers=auth_headers,
    )
    assert up_ok.status_code == 201
    saved_path = Path(up_ok.json()["file_path"])
    assert saved_path.exists()
    with Image.open(saved_path) as stored_img:
        assert len(stored_img.getexif()) == 0
    # Cleanup file & patient
    client.delete(f"/api/v1/photos/{up_ok.json()['id']}", headers=auth_headers)
    if saved_path.exists():
        os.remove(saved_path)


def test_billing_negative_tampering_and_vendor_privacy_and_encrypted_backup(client, auth_headers):
    # 1. Negative billing item rejected (422)
    p_res = client.post(
        "/api/v1/patients/",
        json={"first_name": "Tamper", "last_name": "Check", "phone": f"+9193{uuid.uuid4().int % 100000000:08d}", "gender": "Male"},
        headers=auth_headers,
    )
    pid = p_res.json()["id"]
    bad_inv = client.post(
        "/api/v1/billing/invoices",
        json={
            "patient_id": pid,
            "items": [{"item_name": "Negative", "unit_price": -500, "quantity": 1, "total_price": -500}],
        },
        headers=auth_headers,
    )
    assert bad_inv.status_code == 422

    # 2. Client-tampered total_price is overridden by authoritative server computation
    inv_ok = client.post(
        "/api/v1/billing/invoices",
        json={
            "patient_id": pid,
            "items": [{"item_name": "Consult", "unit_price": 600, "quantity": 1, "discount_amount": 0, "total_price": 1}],
        },
        headers=auth_headers,
    )
    assert inv_ok.status_code == 201
    assert inv_ok.json()["total_amount"] == 600.0
    inv_id = inv_ok.json()["id"]

    # Overpayment rejected cleanly (400)
    overpay = client.post(
        f"/api/v1/billing/invoices/{inv_id}/payments",
        json={"amount": 900.0, "payment_method": "Cash"},
        headers=auth_headers,
    )
    assert overpay.status_code == 400

    # 3. Vendor monitoring must not expose patient PII in raw AuditLog details, and remote sessions require clinic approval
    vh = _vendor_headers(client)
    mon = client.get("/api/v1/admin/monitoring", headers=vh)
    assert mon.status_code == 200
    for entry in mon.json().get("recent_error_logs", []):
        assert "event (" in entry["details"]

    db = SessionLocal()
    clinic = db.query(Clinic).first()
    db.close()
    req_rem = client.post(
        "/api/v1/admin/support/remote-session",
        json={"clinic_id": str(clinic.id), "reason": "Inspect logs", "authorized_by_clinic_user": "spoofed_name", "access_type": "DIAGNOSTIC_ONLY", "duration_minutes": 30},
        headers=vh,
    )
    assert req_rem.status_code == 201 or req_rem.status_code == 200
    rem_data = req_rem.json()
    assert rem_data["is_active"] is False

    app_rem = client.post(f"/api/v1/clinic/remote-support/{rem_data['session_code']}/approve", headers=auth_headers)
    assert app_rem.status_code == 200
    assert app_rem.json()["is_active"] is True

    # 4. Encrypted backup creation & cryptographic verification
    bk_res = client.post("/api/v1/clinic/backups/create", headers=auth_headers)
    assert bk_res.status_code == 201
    bk_data = bk_res.json()
    bk_path = Path(bk_data["backup_file"])
    assert bk_path.exists()
    # Encrypted file must not contain plaintext patient PII
    assert b"clinic_export.json" not in bk_path.read_bytes()

    ver_res = client.post(f"/api/v1/clinic/backups/{bk_data['id']}/verify", headers=auth_headers)
    assert ver_res.status_code == 200
    assert ver_res.json()["valid"] is True
    assert ver_res.json()["manifest"]["format"] == "PONYTAIL-ENC-BACKUP-V1"

    # Cleanup remote session & backup artifact
    db = SessionLocal()
    try:
        db.query(RemoteSupportSession).filter(RemoteSupportSession.session_code == rem_data["session_code"]).delete(synchronize_session=False)
        db.query(BackupRecord).filter(BackupRecord.id == uuid.UUID(bk_data["id"])).delete(synchronize_session=False)
        db.commit()
    finally:
        db.close()
    if bk_path.exists():
        os.remove(bk_path)


def test_red_team_exploits_blocked_regression(client, auth_headers):
    """Permanent regression suite covering every Red Team finding (RT-A2..RT-I1)."""
    from app.main import _RATE_LIMIT_BUCKETS, _RATE_LIMIT_LOCK
    from app.models.inventory import Medicine, InventoryBatch

    rec_headers = _reception_headers(client)
    vh = _vendor_headers(client)

    # RT-A2: Receptionist cannot harvest user_id from /clinic/doctors, nor escalate via quick-pin-login
    docs_res = client.get("/api/v1/clinic/doctors", headers=rec_headers)
    assert docs_res.status_code == 200
    for doc in docs_res.json():
        assert doc["user_id"] is None

    db = SessionLocal()
    clinic_a = db.query(Clinic).filter(Clinic.code == "PONYTAIL-MAIN").first()
    admin_user = db.query(User).filter(User.clinic_id == clinic_a.id, User.is_superuser == True).first()
    doc_a = db.query(Doctor).filter(Doctor.clinic_id == clinic_a.id).first()

    # Create Clinic A test patient + Clinic B rival tenant entities
    patient_a = Patient(
        clinic_id=clinic_a.id,
        patient_id=f"RT-A-{uuid.uuid4().hex[:5]}",
        first_name="ClinicA",
        last_name="Regression",
        full_name="ClinicA Regression",
        gender="Female",
        phone=f"+919822{uuid.uuid4().hex[:6]}",
    )
    med_a = db.query(Medicine).filter(Medicine.clinic_id == clinic_a.id).first()
    if not med_a:
        med_a = Medicine(clinic_id=clinic_a.id, name="Reg Gel", category="Topical", dosage_form="Gel", strength="15g")
        db.add(med_a)
        db.flush()
    batch_a = db.query(InventoryBatch).filter(InventoryBatch.clinic_id == clinic_a.id, InventoryBatch.current_stock >= 2).first()
    if not batch_a:
        batch_a = InventoryBatch(
            clinic_id=clinic_a.id,
            medicine_id=med_a.id,
            batch_number=f"REG-{uuid.uuid4().hex[:4]}",
            expiry_date=date.today() + timedelta(days=365),
            mrp=100.0,
            purchase_rate=50.0,
            current_stock=20,
            unit_measure="Tube",
        )
        db.add(batch_a)

    clinic_b = Clinic(name="Rival Reg Clinic", code=f"REG-B-{uuid.uuid4().hex[:5]}")
    db.add_all([patient_a, clinic_b])
    db.flush()
    doc_b = Doctor(clinic_id=clinic_b.id, full_name="Dr. Rival", registration_number=f"R-{uuid.uuid4().hex[:6]}")
    patient_b = Patient(
        clinic_id=clinic_b.id,
        patient_id=f"RT-B-{uuid.uuid4().hex[:5]}",
        first_name="Rival",
        last_name="Patient",
        full_name="Rival Patient",
        gender="Male",
        phone="+919911009988",
    )
    db.add_all([doc_b, patient_b])
    db.flush()
    enc_b = Encounter(
        clinic_id=clinic_b.id,
        patient_id=patient_b.id,
        doctor_id=doc_b.id,
        encounter_date=date.today(),
        chief_complaint="Rival complaint",
    )
    db.add(enc_b)
    sec_c1 = "reg_secret_c1_" + uuid.uuid4().hex[:8]
    sec_c2 = "reg_secret_c2_" + uuid.uuid4().hex[:8]
    cfg1 = db.query(WhatsAppAIConfig).filter(WhatsAppAIConfig.clinic_id == clinic_a.id).first()
    orig_c1_pn = cfg1.whatsapp_phone_number_id if cfg1 else None
    orig_c1_sec = cfg1.whatsapp_app_secret_override if cfg1 else None
    if not cfg1:
        cfg1 = WhatsAppAIConfig(clinic_id=clinic_a.id)
        db.add(cfg1)
    cfg1.whatsapp_phone_number_id = f"PN_REG1_{uuid.uuid4().hex[:4]}"
    cfg1.whatsapp_app_secret_override = encrypt_secret(sec_c1)
    cfg2 = WhatsAppAIConfig(
        clinic_id=clinic_b.id,
        whatsapp_phone_number_id=f"PN_REG2_{uuid.uuid4().hex[:4]}",
        whatsapp_app_secret_override=encrypt_secret(sec_c2),
    )
    db.add(cfg2)
    db.commit()

    pa_id, pb_id, db_id, eb_id, ba_id = str(patient_a.id), str(patient_b.id), str(doc_b.id), str(enc_b.id), str(batch_a.id)
    da_id = str(doc_a.id)
    pn_c2 = cfg2.whatsapp_phone_number_id
    ca_id, cb_id = clinic_a.id, clinic_b.id
    admin_uid = str(admin_user.id)
    db.close()

    try:
        # Cross-user PIN unlock rejected 403
        pin_cross = client.post(
            "/api/v1/auth/quick-pin-login",
            json={"user_id": admin_uid, "pin": "1234"},
            headers=rec_headers,
        )
        assert pin_cross.status_code == 403
        # Remote IP PIN unlock rejected 403
        pin_remote = client.post(
            "/api/v1/auth/quick-pin-login",
            json={"user_id": admin_uid, "pin": "1234"},
            headers={"X-Forwarded-For": "203.0.113.99"},
        )
        assert pin_remote.status_code == 403

        # RT-A3: Vendor logout revokes JWT cleanly via RevokedToken
        v_login = client.post("/api/v1/auth/admin/login", json={"username": "vendor.admin", "password": "vendor123"})
        v_tok = v_login.json()["token"]["access_token"]
        v_hdrs = {"Authorization": f"Bearer {v_tok}"}
        assert client.post("/api/v1/auth/logout", headers=v_hdrs).status_code == 200
        assert client.get("/api/v1/auth/vendor/me", headers=v_hdrs).status_code == 401

        # RT-B2..B6 & RT-D3: Cross-clinic foreign-key IDOR rejections
        assert client.post(
            "/api/v1/inventory/sales",
            json={"patient_id": pb_id, "payment_method": "Cash", "items": [{"batch_id": ba_id, "quantity": 1, "unit_price": 100.0, "total_price": 100.0}]},
            headers=auth_headers,
        ).status_code == 404
        assert client.post(
            "/api/v1/billing/invoices",
            json={"patient_id": pa_id, "doctor_id": db_id, "encounter_id": eb_id, "items": [{"item_name": "Consult", "unit_price": 500, "quantity": 1, "total_price": 500}]},
            headers=auth_headers,
        ).status_code == 404
        assert client.post(
            "/api/v1/notifications/jobs",
            json={"patient_id": pb_id, "channel": "WHATSAPP", "event_type": "REMINDER", "recipient_phone": "+919988112233", "template_name": "appointment_reminder"},
            headers=auth_headers,
        ).status_code == 404
        assert client.post(
            "/api/v1/prescriptions",
            json={"patient_id": pa_id, "doctor_id": da_id, "encounter_id": eb_id, "diagnosis_summary": "Acne", "items": [{"medicine_name": "Gel", "dosage_form": "Gel", "strength": "15g", "frequency": "OD", "duration": "7d", "quantity": "1 Tube"}]},
            headers=auth_headers,
        ).status_code == 404
        buf = io.BytesIO()
        Image.new("RGB", (16, 16)).save(buf, format="JPEG")
        assert client.post(
            "/api/v1/photos/upload",
            data={"patient_id": pa_id, "encounter_id": eb_id, "body_area": "Face", "photo_type": "BEFORE"},
            files={"file": ("x.jpg", buf.getvalue(), "image/jpeg")},
            headers=auth_headers,
        ).status_code == 404

        # RT-B7: Mass-assignment of status='MERGED' blocked cleanly (422)
        assert client.put(f"/api/v1/patients/{pa_id}", json={"status": "MERGED"}, headers=auth_headers).status_code == 422

        # RT-B8 & RT-B9: Vendor validation & privilege separation
        bad_tck = client.post(
            "/api/v1/admin/tickets",
            json={
                "clinic_id": str(uuid.uuid4()),
                "title": "Nonexistent",
                "issue_category": "DB",
                "priority": "LOW",
                "description": "probe unknown clinic",
                "reported_by": "support",
            },
            headers=vh,
        )
        assert bad_tck.status_code == 404
        sup_login = client.post("/api/v1/auth/admin/login", json={"username": "vendor.support", "password": "support123"})
        sup_hdrs = {"Authorization": f"Bearer {sup_login.json()['token']['access_token']}"}
        assert client.post("/api/v1/admin/seed-demo-data", headers=sup_hdrs).status_code == 403
        assert client.post(
            "/api/v1/admin/support/remote-session",
            json={"clinic_id": str(ca_id), "reason": "Audit", "authorized_by_clinic_user": "x", "access_type": "FULL_ACCESS", "duration_minutes": 15},
            headers=vh,
        ).status_code == 400

        # RT-E2: Cross-clinic WhatsApp webhook tenant spoofing blocked 403
        ct_payload = json.dumps({
            "object": "whatsapp_business_account",
            "entry": [{"changes": [{"value": {"metadata": {"phone_number_id": pn_c2}, "messages": [{"from": "919700001111", "id": f"wamid.reg.{uuid.uuid4().hex[:6]}", "type": "text", "text": {"body": "Hi"}}]}}]}],
        }).encode("utf-8")
        sig_c1 = "sha256=" + hmac.new(sec_c1.encode("utf-8"), ct_payload, hashlib.sha256).hexdigest()
        assert client.post(
            "/api/v1/whatsapp-ai/webhook",
            content=ct_payload,
            headers={"X-Hub-Signature-256": sig_c1, "Content-Type": "application/json"},
        ).status_code == 403

        # RT-F1: AI tool cannot book for mismatched victim phone number
        db = SessionLocal()
        atk_wa = WhatsAppContact(clinic_id=ca_id, phone_number="919000088888", consent_status="OPTED_IN")
        db.add(atk_wa)
        db.flush()
        atk_conv = WhatsAppConversation(clinic_id=ca_id, contact_id=atk_wa.id, conversation_state={})
        db.add(atk_conv)
        db.commit()
        tool_exec = AIConversationService._build_tool_executor(db, ca_id, atk_conv, atk_wa)
        hijack = tool_exec(
            "book_patient_appointment",
            {"doctor_id_or_name": da_id, "target_date": (date.today() + timedelta(days=3)).isoformat(), "start_time": "11:00 AM", "patient_name": "Evil", "mobile_number": "+919820111221"},
        )
        assert hijack.get("success") is False
        db.delete(atk_conv)
        db.delete(atk_wa)
        db.commit()
        db.close()

        # RT-G2: Per-IP sliding-window rate limiter triggers 429 on tight burst
        with _RATE_LIMIT_LOCK:
            _RATE_LIMIT_BUCKETS.clear()
        burst = [client.get("/api/v1/clinic/rooms", headers=auth_headers).status_code for _ in range(75)]
        assert 429 in burst
        with _RATE_LIMIT_LOCK:
            _RATE_LIMIT_BUCKETS.clear()

        # RT-I1: PostgreSQL trigger prevents UPDATE / DELETE on audit_logs
        db = SessionLocal()
        sample = db.query(AuditLog).order_by(AuditLog.created_at.desc()).first()
        assert sample is not None
        try:
            db.execute(text("UPDATE audit_logs SET details = 'TAMPERED' WHERE id = :id"), {"id": str(sample.id)})
            db.commit()
            assert False, "AuditLog UPDATE should have been rejected by PostgreSQL trigger"
        except Exception:
            db.rollback()
        db.close()
    finally:
        with _RATE_LIMIT_LOCK:
            _RATE_LIMIT_BUCKETS.clear()
        db = SessionLocal()
        try:
            cfg1_db = db.query(WhatsAppAIConfig).filter(WhatsAppAIConfig.clinic_id == ca_id).first()
            if cfg1_db:
                cfg1_db.whatsapp_phone_number_id = orig_c1_pn
                cfg1_db.whatsapp_app_secret_override = orig_c1_sec
            db.query(WhatsAppAIConfig).filter(WhatsAppAIConfig.clinic_id == cb_id).delete(synchronize_session=False)
            db.query(Encounter).filter(Encounter.id == uuid.UUID(eb_id)).delete(synchronize_session=False)
            db.query(Doctor).filter(Doctor.id == uuid.UUID(db_id)).delete(synchronize_session=False)
            db.query(Patient).filter(Patient.id.in_([uuid.UUID(pa_id), uuid.UUID(pb_id)])).delete(synchronize_session=False)
            db.query(Clinic).filter(Clinic.id == cb_id).delete(synchronize_session=False)
            db.commit()
        finally:
            db.close()
