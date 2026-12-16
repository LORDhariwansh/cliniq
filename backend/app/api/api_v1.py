from fastapi import APIRouter
from app.api.v1 import (
    auth, health, clinic, users, patients, appointments,
    dashboard, consultations, photos, prescriptions,
    billing, procedures, inventory, notifications, admin, whatsapp_ai, backup
)

api_router = APIRouter()

api_router.include_router(health.router, prefix="/health", tags=["Health"])
api_router.include_router(auth.router, prefix="/auth", tags=["Authentication"])
api_router.include_router(clinic.router, prefix="/clinic", tags=["Clinic Settings"])
api_router.include_router(backup.router, prefix="/clinic/backups", tags=["Encrypted Backups"])
api_router.include_router(users.router, prefix="/users", tags=["Users & Access"])
api_router.include_router(patients.router, prefix="/patients", tags=["Patients"])
api_router.include_router(appointments.router, prefix="/appointments", tags=["Appointments & Scheduling"])
api_router.include_router(dashboard.router, prefix="/dashboard", tags=["Dashboard Analytics"])
api_router.include_router(consultations.router, prefix="/consultations", tags=["Dermatology EMR & Consultations"])
api_router.include_router(photos.router, prefix="/photos", tags=["Clinical Photography"])
api_router.include_router(prescriptions.router, prefix="/prescriptions", tags=["Prescription Management"])
api_router.include_router(billing.router, prefix="/billing", tags=["Billing & Invoices"])
api_router.include_router(procedures.router, prefix="/procedures", tags=["Cosmetic Procedures & Packages"])
api_router.include_router(inventory.router, prefix="/inventory", tags=["Pharmacy & Inventory"])
api_router.include_router(notifications.router, prefix="/notifications", tags=["WhatsApp & Notifications"])
api_router.include_router(whatsapp_ai.router, prefix="/whatsapp-ai", tags=["WhatsApp AI Receptionist"])
api_router.include_router(admin.router, prefix="/admin", tags=["Vendor Super Admin & Support"])



