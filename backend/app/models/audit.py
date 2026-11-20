from sqlalchemy import Column, String, Integer, BigInteger, ForeignKey, Text, JSON
from sqlalchemy.dialects.postgresql import UUID
from app.core.database import BaseModel


class AuditLog(BaseModel):
    __tablename__ = "audit_logs"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    action = Column(String(50), nullable=False, index=True)  # CREATE, UPDATE, DELETE, LOGIN, EXPORT, RESTORE
    entity_type = Column(String(50), nullable=False, index=True)  # Patient, Prescription, Invoice, User
    entity_id = Column(String(100), nullable=True, index=True)
    details = Column(Text, nullable=True)
    old_values = Column(JSON, nullable=True)
    new_values = Column(JSON, nullable=True)
    ip_address = Column(String(50), nullable=True)


class BackupRecord(BaseModel):
    __tablename__ = "backup_records"

    clinic_id = Column(UUID(as_uuid=True), ForeignKey("clinics.id", ondelete="CASCADE"), nullable=False, index=True)
    backup_file = Column(String(500), nullable=False)
    file_size_bytes = Column(BigInteger, default=0, nullable=False)
    checksum = Column(String(128), nullable=True)
    status = Column(String(50), default="COMPLETED", nullable=False)  # COMPLETED, FAILED, RESTORED
    details = Column(Text, nullable=True)
