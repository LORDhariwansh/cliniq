from datetime import datetime
from typing import Optional, List, Dict, Any
from uuid import UUID
from pydantic import BaseModel, Field, ConfigDict
from app.schemas.auth import Token


class VendorLoginRequest(BaseModel):
    username: str = Field(..., min_length=3, max_length=100)
    password: str = Field(..., min_length=4)


class VendorUserProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    username: str
    email: str
    full_name: str
    phone: Optional[str] = None
    role: str  # SUPER_ADMIN, SUPPORT
    is_active: bool
    user_type: str = "VENDOR"


class VendorAuthResponse(BaseModel):
    token: Token
    user: VendorUserProfileResponse


class ClinicInstallationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    clinic_name: Optional[str] = None
    installation_id: str
    machine_name: Optional[str] = None
    app_version: str
    os_version: str
    database_engine: str
    status: str
    last_heartbeat_at: datetime
    database_status: str
    backup_status: str
    last_backup_at: Optional[datetime] = None
    integration_status: str
    license_type: str
    license_key: Optional[str] = None
    license_expires_at: Optional[datetime] = None
    is_active: bool
    notes: Optional[str] = None


class ClinicInstallationCreate(BaseModel):
    clinic_id: UUID
    installation_id: str
    machine_name: Optional[str] = "DESKTOP-DERM-01"
    license_type: str = "ENTERPRISE_PILOT"
    license_key: Optional[str] = None
    notes: Optional[str] = None


class ClinicInstallationUpdate(BaseModel):
    status: Optional[str] = None
    is_active: Optional[bool] = None
    license_type: Optional[str] = None
    license_expires_at: Optional[datetime] = None
    notes: Optional[str] = None


class SupportTicketResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    ticket_number: str
    clinic_id: UUID
    clinic_name: Optional[str] = None
    title: str
    issue_category: str
    priority: str
    status: str
    description: str
    reported_by: Optional[str] = None
    assigned_to_id: Optional[UUID] = None
    assigned_to_name: Optional[str] = None
    resolution_notes: Optional[str] = None
    resolved_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime


class SupportTicketCreate(BaseModel):
    clinic_id: UUID
    title: str
    issue_category: str = "GENERAL"
    priority: str = "MEDIUM"
    description: str
    reported_by: Optional[str] = "Reception Desk"


class SupportTicketUpdate(BaseModel):
    status: Optional[str] = None
    priority: Optional[str] = None
    assigned_to_id: Optional[UUID] = None
    assigned_to_name: Optional[str] = None
    resolution_notes: Optional[str] = None


class RemoteSupportSessionCreate(BaseModel):
    clinic_id: UUID
    ticket_id: Optional[UUID] = None
    reason: str
    authorized_by_clinic_user: str
    access_type: str = "DIAGNOSTICS_ONLY"
    duration_minutes: int = 60


class RemoteSupportSessionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    session_code: str
    clinic_id: UUID
    ticket_id: Optional[UUID] = None
    vendor_user_id: UUID
    reason: str
    authorized_by_clinic_user: str
    access_type: str
    is_active: bool
    expires_at: datetime
    created_at: datetime


class AdminOverviewResponse(BaseModel):
    total_clinics: int
    active_installations: int
    offline_installations: int
    degraded_installations: int
    version_distribution: Dict[str, int]
    integration_health: Dict[str, Any]
    backup_health: Dict[str, Any]
    pending_tickets_count: int
    critical_tickets_count: int
    recent_errors_count: int


class AdminMonitoringResponse(BaseModel):
    system_status: str
    api_health: str
    database_status: str
    database_version: str
    free_disk_space_gb: float
    app_version: str
    active_workers: int
    whatsapp_status: str
    sms_status: str
    recent_error_logs: List[Dict[str, Any]]
    active_sessions_count: int
