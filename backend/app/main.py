import os
import asyncio
import time as py_time
from collections import deque
from threading import Lock
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from app.core.config import settings
from app.core.database import SessionLocal, Base, engine
from app.api.api_v1 import api_router
from app.models.clinic import Clinic, ClinicSettings, Doctor, Room
from app.models.user import User, Role, Permission
from app.models.vendor import VendorUser, ClinicInstallation, SupportTicket
from app.core.security import get_password_hash


def seed_initial_data():
    """Seeds default clinic, administrator, roles, and permissions on first run."""
    db = SessionLocal()
    try:
        clinic = db.query(Clinic).filter(Clinic.code == "PONYTAIL-MAIN").first()
        if not clinic:
            # 1. Create Default Clinic
            clinic = Clinic(
                name="Ponytail Dermatology & Hair Clinic",
                code="PONYTAIL-MAIN",
                phone="+91 98765 43210",
                email="contact@ponytailclinic.com",
                address="Suite 101, Medical Enclave, Health City",
                city="Mumbai",
                state="Maharashtra",
                postal_code="400001",
                tax_id="27AAAAA0000A1Z5",
            )
            db.add(clinic)
            db.flush()

            # 2. Create Default Clinic Settings
            settings_obj = ClinicSettings(
                clinic_id=clinic.id,
                currency="INR",
                currency_symbol="₹",
                timezone="Asia/Kolkata",
                default_consultation_fee=600.0,
                default_follow_up_fee=400.0,
                default_appointment_duration=15,
                working_hours={
                    "monday": {"start": "09:00", "end": "20:00"},
                    "tuesday": {"start": "09:00", "end": "20:00"},
                    "wednesday": {"start": "09:00", "end": "20:00"},
                    "thursday": {"start": "09:00", "end": "20:00"},
                    "friday": {"start": "09:00", "end": "20:00"},
                    "saturday": {"start": "09:00", "end": "18:00"},
                },
                weekly_holidays=["Sunday"],
                invoice_prefix="INV-",
                patient_id_prefix="PT-",
                prescription_prefix="RX-",
                receipt_prefix="REC-",
                default_tax_rate=0.0,
                prescription_footer="Ponytail Dermatology Clinic — Personalized skin & hair care excellence.",
                invoice_footer="Thank you for trusting Ponytail Dermatology.",
                payment_methods=["Cash", "UPI", "Debit/Credit Card", "Net Banking"],
                print_format="A4",
            )
            db.add(settings_obj)

            # 3. Create Standard Permissions
            permissions_list = [
                ("patients:read", "View Patients", "Patients"),
                ("patients:write", "Register & Edit Patients", "Patients"),
                ("appointments:read", "View Appointments", "Appointments"),
                ("appointments:write", "Schedule & Manage Appointments", "Appointments"),
                ("emr:read", "View Consultations & EMR", "Clinical"),
                ("emr:write", "Record Consultations & Clinical Notes", "Clinical"),
                ("prescriptions:read", "View Prescriptions", "Prescriptions"),
                ("prescriptions:write", "Create & Sign Prescriptions", "Prescriptions"),
                ("procedures:read", "View Procedures & Packages", "Procedures"),
                ("procedures:write", "Perform Procedures & Deduct Sessions", "Procedures"),
                ("billing:read", "View Invoices & Payments", "Billing"),
                ("billing:write", "Generate Invoices & Record Payments", "Billing"),
                ("pharmacy:read", "View Inventory", "Pharmacy"),
                ("pharmacy:write", "Manage Stock, Purchases & Dispensing", "Pharmacy"),
                ("reports:read", "View Operational & Financial Reports", "Reports"),
                ("admin:all", "Full Clinic Administration & Settings", "Admin"),
            ]
            perm_objects = {}
            for code, name, cat in permissions_list:
                p = Permission(code=code, name=name, category=cat)
                db.add(p)
                perm_objects[code] = p
            db.flush()

            # 4. Create Standard Roles
            admin_role = Role(
                clinic_id=clinic.id,
                name="ADMIN",
                description="Clinic Administrator with full operational and system access"
            )
            admin_role.permissions = list(perm_objects.values())

            doctor_role = Role(
                clinic_id=clinic.id,
                name="DOCTOR",
                description="Consulting Dermatologist with complete clinical record and prescription access"
            )
            doctor_role.permissions = [
                perm_objects["patients:read"], perm_objects["patients:write"],
                perm_objects["appointments:read"], perm_objects["appointments:write"],
                perm_objects["emr:read"], perm_objects["emr:write"],
                perm_objects["prescriptions:read"], perm_objects["prescriptions:write"],
                perm_objects["procedures:read"], perm_objects["procedures:write"],
                perm_objects["billing:read"], perm_objects["reports:read"],
            ]

            receptionist_role = Role(
                clinic_id=clinic.id,
                name="RECEPTIONIST",
                description="Front-desk operations, appointments, registration, queue, billing"
            )
            receptionist_role.permissions = [
                perm_objects["patients:read"], perm_objects["patients:write"],
                perm_objects["appointments:read"], perm_objects["appointments:write"],
                perm_objects["billing:read"], perm_objects["billing:write"],
            ]

            pharmacist_role = Role(
                clinic_id=clinic.id,
                name="PHARMACIST",
                description="Inventory control, medicine dispensing, batch tracking"
            )
            pharmacist_role.permissions = [
                perm_objects["prescriptions:read"],
                perm_objects["pharmacy:read"], perm_objects["pharmacy:write"],
                perm_objects["billing:read"], perm_objects["billing:write"],
            ]

            db.add_all([admin_role, doctor_role, receptionist_role, pharmacist_role])
            db.flush()

            # 5. Create Default Superuser Admin User
            admin_user = User(
                clinic_id=clinic.id,
                username="admin",
                email="admin@ponytailclinic.com",
                full_name="Dr. Sarah Jenkins (Administrator)",
                phone="+91 98765 43211",
                hashed_password=get_password_hash("admin123"),
                quick_pin_hash=get_password_hash("1234"),
                is_active=True,
                is_superuser=True,
                roles=[admin_role, doctor_role]
            )
            db.add(admin_user)
            db.flush()

            # 6. Create Default Doctor Profile for Dr. Sarah
            doctor_profile = Doctor(
                clinic_id=clinic.id,
                user_id=admin_user.id,
                full_name="Dr. Sarah Jenkins",
                qualification="MBBS, MD (Dermatology, Venereology & Leprosy)",
                specialization="Senior Consultant Dermatologist & Hair Specialist",
                registration_number="MMC-2016-04-1234",
                phone="+91 98765 43211",
                email="dr.sarah@ponytailclinic.com",
                consultation_fee=600.0,
                appointment_duration=15,
                is_active=True
            )
            db.add(doctor_profile)

            # 7. Create Default Clinic Rooms
            rooms = [
                Room(clinic_id=clinic.id, name="Consultation Suite 1", room_type="Consultation"),
                Room(clinic_id=clinic.id, name="Laser & Cosmetology Room", room_type="Procedure"),
                Room(clinic_id=clinic.id, name="Minor OT / Biopsy Room", room_type="Procedure"),
            ]
            db.add_all(rooms)

            # 8. Create Receptionist User
            receptionist_user = User(
                clinic_id=clinic.id,
                username="reception",
                email="reception@ponytailclinic.com",
                full_name="Priya Sharma",
                phone="+91 98765 43212",
                hashed_password=get_password_hash("reception123"),
                quick_pin_hash=get_password_hash("0000"),
                is_active=True,
                is_superuser=False,
                roles=[receptionist_role]
            )
            db.add(receptionist_user)

            db.commit()
            print("[INFO] Successfully seeded Ponytail clinic, users, roles, and permissions.")
    except Exception as e:
        db.rollback()
        print(f"[ERROR] Database seeding error: {e}")
    finally:
        db.close()


def seed_vendor_data():
    """Seeds default vendor administrators, installation records, and baseline tickets."""
    from datetime import timedelta, timezone, datetime
    db = SessionLocal()
    try:
        v_admin = db.query(VendorUser).filter(VendorUser.username == "vendor.admin").first()
        if not v_admin:
            v_admin = VendorUser(
                username="vendor.admin",
                email="admin@ponytailtechnologies.com",
                full_name="Alex Mercer (Enterprise Lead)",
                phone="+91 99999 00001",
                role="SUPER_ADMIN",
                hashed_password=get_password_hash("vendor123"),
                is_active=True
            )
            v_support = VendorUser(
                username="vendor.support",
                email="support@ponytailtechnologies.com",
                full_name="Kavita Rao (Tier 2 Operations)",
                phone="+91 99999 00002",
                role="SUPPORT",
                hashed_password=get_password_hash("support123"),
                is_active=True
            )
            db.add_all([v_admin, v_support])
            db.flush()

        clinic = db.query(Clinic).first()
        if clinic:
            inst = db.query(ClinicInstallation).filter(ClinicInstallation.clinic_id == clinic.id).first()
            if not inst:
                inst = ClinicInstallation(
                    clinic_id=clinic.id,
                    installation_id="INST-MUM-001",
                    machine_name="DESKTOP-DERM-MUMBAI",
                    app_version="1.0.0",
                    os_version="Windows 11 Pro 64-bit",
                    database_engine="PostgreSQL 18.4",
                    status="ONLINE",
                    last_heartbeat_at=datetime.now(timezone.utc),
                    database_status="HEALTHY",
                    backup_status="UP_TO_DATE",
                    last_backup_at=datetime.now(timezone.utc) - timedelta(hours=6),
                    integration_status="OPERATIONAL",
                    license_type="ENTERPRISE_PILOT",
                    license_key="LIC-PONY-2026-PILOT-8891",
                    license_expires_at=datetime.now(timezone.utc) + timedelta(days=90),
                    is_active=True,
                    notes="Primary production installation at Suite 101, Medical Enclave."
                )
                db.add(inst)
                db.flush()

            existing_ticket = db.query(SupportTicket).first()
            if not existing_ticket:
                t1 = SupportTicket(
                    ticket_number="TCK-2026-0001",
                    clinic_id=clinic.id,
                    title="Verify WhatsApp Cloud API template delivery latency",
                    issue_category="WHATSAPP",
                    priority="MEDIUM",
                    status="RESOLVED",
                    description="Confirming Meta Cloud API graph webhook response times under 200ms for automated appointment reminders.",
                    reported_by="Priya Sharma (Reception)",
                    assigned_to_id=v_admin.id if v_admin else None,
                    assigned_to_name="Alex Mercer (Enterprise Lead)",
                    resolution_notes="Validated webhook signature and token. Latency is within normal SLA (~180ms).",
                    resolved_at=datetime.now(timezone.utc) - timedelta(days=1),
                )
                t2 = SupportTicket(
                    ticket_number="TCK-2026-0002",
                    clinic_id=clinic.id,
                    title="Scheduled automated local database backup verification",
                    issue_category="BACKUP",
                    priority="LOW",
                    status="OPEN",
                    description="Audit daily cron job backup routine on Windows host for local clinical database redundancy.",
                    reported_by="System Watchdog",
                    assigned_to_id=v_admin.id if v_admin else None,
                    assigned_to_name="Alex Mercer (Enterprise Lead)",
                )
                db.add_all([t1, t2])

        db.commit()
        print("[INFO] Successfully verified vendor administration tables and baseline records.")
    except Exception as e:
        db.rollback()
        print(f"[ERROR] Vendor data seeding error: {e}")
    finally:
        db.close()


async def _reminder_scheduler_loop():
    """Background worker dispatching 24h/2h appointment & follow-up reminders."""
    from app.services.whatsapp_ai.notification_service import NotificationService

    while True:
        try:
            await asyncio.sleep(60)
            db = SessionLocal()
            try:
                NotificationService.process_due_notifications(db)
            finally:
                db.close()
        except asyncio.CancelledError:
            break
        except Exception as exc:
            print(f"[WARN] Reminder scheduler tick failed: {exc}")


def _ensure_audit_immutability_trigger() -> None:
    if engine.dialect.name != "postgresql":
        return
    with engine.begin() as conn:
        exists = conn.execute(
            text("SELECT 1 FROM pg_trigger WHERE tgname = 'trg_audit_logs_immutable'")
        ).first()
        if exists:
            return
        conn.execute(text("""
            CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
            RETURNS trigger AS $$
            BEGIN
                RAISE EXCEPTION 'audit_logs is append-only; UPDATE and DELETE are forbidden';
            END;
            $$ LANGUAGE plpgsql;
        """))
        conn.execute(text("""
            CREATE TRIGGER trg_audit_logs_immutable
            BEFORE UPDATE OR DELETE ON audit_logs
            FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();
        """))


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Ensure tables exist
    Base.metadata.create_all(bind=engine)
    _ensure_audit_immutability_trigger()
    # Seed default clinic & administrator
    seed_initial_data()
    # Seed vendor team & installation
    seed_vendor_data()
    # Ensure upload & backup directories exist
    os.makedirs(os.path.join(settings.UPLOAD_DIR, "photos"), exist_ok=True)
    os.makedirs(os.path.join(settings.UPLOAD_DIR, "documents"), exist_ok=True)
    os.makedirs(os.path.join(settings.UPLOAD_DIR, "prescriptions"), exist_ok=True)
    os.makedirs(settings.BACKUP_DIR, exist_ok=True)

    scheduler_task = None
    if settings.REMINDER_SCHEDULER_ENABLED:
        scheduler_task = asyncio.create_task(_reminder_scheduler_loop())
    try:
        yield
    finally:
        if scheduler_task:
            scheduler_task.cancel()
            try:
                await scheduler_task
            except asyncio.CancelledError:
                pass


expose_docs = bool(settings.DEBUG and settings.ENVIRONMENT.lower() != "production")
app = FastAPI(
    title=settings.PROJECT_NAME,
    version=settings.VERSION,
    description="Offline-First Windows Desktop Dermatology Clinic Management System",
    docs_url="/docs" if expose_docs else None,
    redoc_url="/redoc" if expose_docs else None,
    openapi_url="/openapi.json" if expose_docs else None,
    lifespan=lifespan,
)

# Restrictive CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Requested-With"],
)


_RATE_LIMIT_BUCKETS: dict[tuple[str, str], deque[float]] = {}
_RATE_LIMIT_LOCK = Lock()


@app.middleware("http")
async def api_rate_limit_middleware(request: Request, call_next):
    path = request.url.path
    if path.startswith(settings.API_V1_STR) and not path.endswith("/health"):
        client_ip = request.client.host if request.client else "unknown"
        is_auth_route = path.startswith(f"{settings.API_V1_STR}/auth/") and request.method == "POST"
        window_seconds = 5.0
        max_requests = 20 if is_auth_route else 60
        key = (client_ip, path if not is_auth_route else f"auth:{path}")
        now = py_time.monotonic()
        with _RATE_LIMIT_LOCK:
            bucket = _RATE_LIMIT_BUCKETS.get(key)
            if bucket is None:
                bucket = deque()
                _RATE_LIMIT_BUCKETS[key] = bucket
            cutoff = now - window_seconds
            while bucket and bucket[0] < cutoff:
                bucket.popleft()
            if len(bucket) >= max_requests:
                return JSONResponse(
                    status_code=429,
                    content={"detail": "Rate limit exceeded. Please slow down and retry shortly."},
                    headers={"Retry-After": str(int(window_seconds))},
                )
            bucket.append(now)
    return await call_next(request)


@app.middleware("http")
async def security_headers_middleware(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(self), microphone=(), geolocation=()")
    if request.url.path.startswith(settings.API_V1_STR):
        response.headers.setdefault("Cache-Control", "no-store")
    return response


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error. Reference diagnostics via authorized support logs."},
    )


# Ensure local upload/backup storage directories exist cleanly (never exposed via unauthenticated /static)
os.makedirs(settings.UPLOAD_DIR, exist_ok=True)
os.makedirs(settings.BACKUP_DIR, exist_ok=True)

# Mount API Routers
app.include_router(api_router, prefix=settings.API_V1_STR)


@app.get("/")
def root():
    return {
        "app": settings.PROJECT_NAME,
        "version": settings.VERSION,
        "mode": "Offline-First Windows Desktop",
        "docs_url": "/docs" if expose_docs else None,
        "api_v1": settings.API_V1_STR,
    }
