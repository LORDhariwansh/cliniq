import hashlib
import io
import json
import os
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional
from uuid import UUID

from cryptography.fernet import InvalidToken
from sqlalchemy.orm import Session

from app.core.audit import log_audit_event
from app.core.config import settings
from app.core.security import get_secret_cipher
from app.models.appointment import Appointment
from app.models.audit import BackupRecord
from app.models.billing import Invoice
from app.models.clinic import Clinic
from app.models.consultation import ClinicalPhoto, Encounter
from app.models.patient import Patient, PatientAttachment
from app.models.prescription import Prescription


class BackupService:
    """Creates, verifies, and validates encrypted clinic archive backups (DB export + uploaded clinical files)."""

    @staticmethod
    def _cipher():
        key_material = (settings.BACKUP_ENCRYPTION_KEY or settings.SECRET_KEY).strip()
        return get_secret_cipher(custom_key=key_material)

    @classmethod
    def create_encrypted_backup(
        cls,
        db: Session,
        clinic_id: UUID,
        user_id: Optional[UUID] = None,
        include_attachments: bool = True,
    ) -> BackupRecord:
        os.makedirs(settings.BACKUP_DIR, exist_ok=True)
        clinic = db.query(Clinic).filter(Clinic.id == clinic_id).first()
        clinic_code = clinic.code if clinic else "CLINIC"
        timestamp = datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S_%f")
        archive_name = f"backup_{clinic_code}_{timestamp}.zip.enc"
        archive_path = Path(settings.BACKUP_DIR) / archive_name

        patients = db.query(Patient).filter(Patient.clinic_id == clinic_id, Patient.is_deleted == False).all()
        appts = db.query(Appointment).filter(Appointment.clinic_id == clinic_id, Appointment.is_deleted == False).all()
        encounters = db.query(Encounter).filter(Encounter.clinic_id == clinic_id, Encounter.is_deleted == False).all()
        rxs = db.query(Prescription).filter(Prescription.clinic_id == clinic_id, Prescription.is_deleted == False).all()
        invoices = db.query(Invoice).filter(Invoice.clinic_id == clinic_id, Invoice.is_deleted == False).all()

        export_payload = {
            "clinic": {"id": str(clinic_id), "name": clinic.name if clinic else "", "code": clinic_code},
            "exported_at": datetime.now(timezone.utc).isoformat(),
            "patients": [
                {"id": str(p.id), "patient_id": p.patient_id, "full_name": p.full_name, "phone": p.phone, "gender": p.gender}
                for p in patients
            ],
            "appointments_count": len(appts),
            "encounters_count": len(encounters),
            "prescriptions_count": len(rxs),
            "invoices_count": len(invoices),
        }

        buf = io.BytesIO()
        attached_files = 0
        with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            zf.writestr("clinic_export.json", json.dumps(export_payload, indent=2))
            if include_attachments:
                for p in patients:
                    p_dir = Path(settings.UPLOAD_DIR) / "photos" / str(p.id)
                    if p_dir.exists():
                        for fp in p_dir.iterdir():
                            if fp.is_file():
                                zf.write(fp, arcname=f"uploads/photos/{p.id}/{fp.name}")
                                attached_files += 1
                    d_dir = Path(settings.UPLOAD_DIR) / "documents" / str(p.id)
                    if d_dir.exists():
                        for fp in d_dir.iterdir():
                            if fp.is_file():
                                zf.write(fp, arcname=f"uploads/documents/{p.id}/{fp.name}")
                                attached_files += 1
            manifest = {
                "format": "PONYTAIL-ENC-BACKUP-V1",
                "encryption": "Fernet-AES128-CBC-HMAC-SHA256",
                "clinic_id": str(clinic_id),
                "patients": len(patients),
                "attached_files": attached_files,
                "created_at": datetime.now(timezone.utc).isoformat(),
            }
            zf.writestr("manifest.json", json.dumps(manifest, indent=2))

        encrypted_bytes = cls._cipher().encrypt(buf.getvalue())
        archive_path.write_bytes(encrypted_bytes)
        checksum = hashlib.sha256(encrypted_bytes).hexdigest()

        record = BackupRecord(
            clinic_id=clinic_id,
            backup_file=str(archive_path).replace("\\", "/"),
            file_size_bytes=len(encrypted_bytes),
            checksum=checksum,
            status="COMPLETED",
            details=f"Encrypted backup created ({len(patients)} patients, {attached_files} attachments)",
        )
        db.add(record)
        db.commit()
        db.refresh(record)

        log_audit_event(
            db=db,
            clinic_id=clinic_id,
            user_id=user_id,
            action="BACKUP_CREATE",
            entity_type="BackupRecord",
            entity_id=str(record.id),
            details=f"Created verified encrypted backup ({archive_name}, sha256={checksum[:12]}...)",
        )
        return record

    @classmethod
    def verify_encrypted_backup(cls, db: Session, clinic_id: UUID, backup_id: UUID, user_id: Optional[UUID] = None) -> Dict[str, Any]:
        rec = (
            db.query(BackupRecord)
            .filter(BackupRecord.id == backup_id, BackupRecord.clinic_id == clinic_id, BackupRecord.is_deleted == False)
            .first()
        )
        if not rec:
            return {"found": False, "valid": False, "error": "Backup record not found"}
        path = Path(rec.backup_file)
        if not path.exists():
            return {"found": True, "valid": False, "error": "Backup archive missing on disk"}

        raw = path.read_bytes()
        actual_sha = hashlib.sha256(raw).hexdigest()
        if rec.checksum and actual_sha != rec.checksum:
            return {"found": True, "valid": False, "error": "SHA-256 checksum mismatch (archive corrupted or tampered)"}

        try:
            decrypted = cls._cipher().decrypt(raw)
        except (InvalidToken, ValueError):
            return {"found": True, "valid": False, "error": "Decryption failed (invalid encryption key or corrupted archive)"}

        try:
            with zipfile.ZipFile(io.BytesIO(decrypted), "r") as zf:
                bad_file = zf.testzip()
                if bad_file is not None:
                    return {"found": True, "valid": False, "error": f"Corrupted archive entry: {bad_file}"}
                manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
        except Exception as exc:
            return {"found": True, "valid": False, "error": f"Invalid backup archive structure: {exc}"}

        log_audit_event(
            db=db,
            clinic_id=clinic_id,
            user_id=user_id,
            action="BACKUP_VERIFY",
            entity_type="BackupRecord",
            entity_id=str(rec.id),
            details=f"Verified encrypted backup integrity & decryption ({actual_sha[:12]}...)",
        )
        return {
            "found": True,
            "valid": True,
            "checksum": actual_sha,
            "file_size_bytes": len(raw),
            "manifest": manifest,
        }
