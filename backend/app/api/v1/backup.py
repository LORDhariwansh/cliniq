from typing import List
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import desc
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.dependencies import require_role
from app.models.audit import BackupRecord
from app.models.user import User
from app.services.backup_service import BackupService

router = APIRouter()


@router.get("", summary="List Clinic Encrypted Backups")
def list_backups(
    current_user: User = Depends(require_role("ADMIN")),
    db: Session = Depends(get_db),
):
    rows = (
        db.query(BackupRecord)
        .filter(BackupRecord.clinic_id == current_user.clinic_id, BackupRecord.is_deleted == False)
        .order_by(desc(BackupRecord.created_at))
        .limit(30)
        .all()
    )
    return [
        {
            "id": str(r.id),
            "backup_file": r.backup_file,
            "file_size_bytes": r.file_size_bytes,
            "checksum": r.checksum,
            "status": r.status,
            "details": r.details,
            "created_at": r.created_at,
        }
        for r in rows
    ]


@router.post("/create", status_code=status.HTTP_201_CREATED, summary="Create Encrypted Clinic Backup")
def create_backup(
    current_user: User = Depends(require_role("ADMIN")),
    db: Session = Depends(get_db),
):
    rec = BackupService.create_encrypted_backup(db, current_user.clinic_id, user_id=current_user.id)
    return {
        "id": str(rec.id),
        "backup_file": rec.backup_file,
        "file_size_bytes": rec.file_size_bytes,
        "checksum": rec.checksum,
        "status": rec.status,
        "details": rec.details,
        "created_at": rec.created_at,
    }


@router.post("/{backup_id}/verify", summary="Verify Checksum and Decryption of Backup Archive")
def verify_backup(
    backup_id: UUID,
    current_user: User = Depends(require_role("ADMIN")),
    db: Session = Depends(get_db),
):
    res = BackupService.verify_encrypted_backup(db, current_user.clinic_id, backup_id, user_id=current_user.id)
    if not res.get("found"):
        raise HTTPException(status_code=404, detail=res.get("error", "Backup not found"))
    if not res.get("valid"):
        raise HTTPException(status_code=400, detail=res.get("error", "Backup verification failed"))
    return res
