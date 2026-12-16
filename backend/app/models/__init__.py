from app.core.database import Base
from app.models.clinic import Clinic, ClinicSettings, Doctor, Room
from app.models.user import User, Role, Permission, user_roles, role_permissions, LoginSession, RevokedToken
from app.models.audit import AuditLog, BackupRecord
from app.models.patient import Patient, PatientMedicalHistory, PatientAttachment
from app.models.appointment import Appointment, DoctorSchedule, ClinicHoliday
from app.models.consultation import Encounter, ExaminationFinding, Diagnosis, BodyMapAnnotation, ClinicalPhoto
from app.models.prescription import Prescription, PrescriptionItem
from app.models.billing import Invoice, InvoiceItem, Payment, PatientLedger
from app.models.procedure import ProcedureCatalogue, TreatmentPackage, PatientPackage, ProcedureSession
from app.models.inventory import Supplier, Medicine, InventoryBatch, PharmacySale, PharmacySaleItem
from app.models.notification import NotificationJob, WhatsAppTemplate, PatientCommunicationConsent
from app.models.vendor import VendorUser, ClinicInstallation, SupportTicket, RemoteSupportSession
from app.models.whatsapp_ai import (
    WhatsAppContact,
    WhatsAppConversation,
    WhatsAppMessage,
    WhatsAppFAQ,
    WhatsAppMessageTemplate,
    WhatsAppWebhookEvent,
    WhatsAppAIConfig,
    PatientOTP,
)

__all__ = [
    "Base",
    "Clinic",
    "ClinicSettings",
    "Doctor",
    "Room",
    "User",
    "Role",
    "Permission",
    "user_roles",
    "role_permissions",
    "LoginSession",
    "AuditLog",
    "BackupRecord",
    "Patient",
    "PatientMedicalHistory",
    "PatientAttachment",
    "Appointment",
    "DoctorSchedule",
    "ClinicHoliday",
    "Encounter",
    "ExaminationFinding",
    "Diagnosis",
    "BodyMapAnnotation",
    "ClinicalPhoto",
    "Prescription",
    "PrescriptionItem",
    "Invoice",
    "InvoiceItem",
    "Payment",
    "PatientLedger",
    "ProcedureCatalogue",
    "TreatmentPackage",
    "PatientPackage",
    "ProcedureSession",
    "Supplier",
    "Medicine",
    "InventoryBatch",
    "PharmacySale",
    "PharmacySaleItem",
    "NotificationJob",
    "WhatsAppTemplate",
    "PatientCommunicationConsent",
    "VendorUser",
    "ClinicInstallation",
    "SupportTicket",
    "RemoteSupportSession",
    "WhatsAppContact",
    "WhatsAppConversation",
    "WhatsAppMessage",
    "WhatsAppFAQ",
    "WhatsAppMessageTemplate",
    "WhatsAppWebhookEvent",
    "WhatsAppAIConfig",
    "PatientOTP",
]
