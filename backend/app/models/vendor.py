import uuid
from datetime import datetime, timezone
from sqlalchemy import Column, String, Boolean, ForeignKey, Integer, DateTime, Text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import relationship
from app.core.database import BaseModel, Base


class VendorUser(BaseModel):
    __tablename__ = "vendor_users"

    username = Column(String(100), unique=True, nullable=False, index=True)
    email = Column(String(255), unique=True, nullable=False, index=True)
    full_name = Column(String(255), nullable=False)
    phone = Column(String(50), nullable=True)
    role = Column(String(50), default="SUPER_ADMIN", nullable=False)  # SUPER_ADMIN, SUPPORT
    hashed_password = Column(String(255), nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)
    last_login_at = Column(DateTime(timezone=True), nullable=True)
    failed_login_attempts = Column(Integer, default=0, nullable=False)

    # Relationships
    assigned_tickets = relationship("SupportTicket", back_populates="assigned_to")


class ClinicInstallation(BaseModel):
    __tablename__ = "clinic_installations"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    installation_id = Column(String(100), unique=True, nullable=False, index=True)  # e.g., INST-MUM-001
    machine_name = Column(String(100), default="DESKTOP-DERM-01", nullable=True)
    app_version = Column(String(50), default="1.0.0", nullable=False)
    os_version = Column(String(100), default="Windows 11 Pro 64-bit", nullable=False)
    database_engine = Column(String(50), default="PostgreSQL 18.4", nullable=False)
    status = Column(String(50), default="ONLINE", nullable=False)  # ONLINE, OFFLINE, DEGRADED, MAINTENANCE
    last_heartbeat_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
    database_status = Column(String(50), default="HEALTHY", nullable=False)
    backup_status = Column(String(50), default="UP_TO_DATE", nullable=False)
    last_backup_at = Column(DateTime(timezone=True), nullable=True)
    integration_status = Column(String(50), default="OPERATIONAL", nullable=False)
    license_type = Column(String(50), default="ENTERPRISE_PILOT", nullable=False)
    license_key = Column(String(100), nullable=True)
    license_expires_at = Column(DateTime(timezone=True), nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)
    notes = Column(Text, nullable=True)

    clinic = relationship("Clinic")


class SupportTicket(BaseModel):
    __tablename__ = "support_tickets"

    ticket_number = Column(String(50), unique=True, nullable=False, index=True)  # TCK-2026-001
    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(255), nullable=False)
    issue_category = Column(String(100), default="GENERAL", nullable=False)  # BACKUP, SYNC, WHATSAPP, PRINTER, PERFORMANCE, BILLING, GENERAL
    priority = Column(String(50), default="MEDIUM", nullable=False)  # LOW, MEDIUM, HIGH, CRITICAL
    status = Column(String(50), default="OPEN", nullable=False)  # OPEN, IN_PROGRESS, WAITING_ON_CLINIC, RESOLVED, CLOSED
    description = Column(Text, nullable=False)
    reported_by = Column(String(100), nullable=True)
    assigned_to_id = Column(UUID(as_uuid=True), ForeignKey("vendor_users.id", ondelete="SET NULL"), nullable=True)
    assigned_to_name = Column(String(100), nullable=True)
    resolution_notes = Column(Text, nullable=True)
    resolved_at = Column(DateTime(timezone=True), nullable=True)

    clinic = relationship("Clinic")
    assigned_to = relationship("VendorUser", back_populates="assigned_tickets")


class RemoteSupportSession(BaseModel):
    __tablename__ = "remote_support_sessions"

    session_code = Column(String(50), unique=True, nullable=False, index=True)
    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False)
    ticket_id = Column(UUID(as_uuid=True), ForeignKey("support_tickets.id", ondelete="SET NULL"), nullable=True)
    vendor_user_id = Column(UUID(as_uuid=True), ForeignKey("vendor_users.id"), nullable=False)
    reason = Column(String(255), nullable=False)
    authorized_by_clinic_user = Column(String(100), nullable=False)
    access_type = Column(String(50), default="DIAGNOSTICS_ONLY", nullable=False)  # DIAGNOSTICS_ONLY, SYSTEM_REPAIR
    is_active = Column(Boolean, default=True, nullable=False)
    expires_at = Column(DateTime(timezone=True), nullable=False)
    closed_at = Column(DateTime(timezone=True), nullable=True)

    clinic = relationship("Clinic")
    vendor_user = relationship("VendorUser")
