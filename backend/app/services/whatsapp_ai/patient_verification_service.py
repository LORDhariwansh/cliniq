import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Dict
from uuid import UUID

from sqlalchemy.orm import Session

from app.core.audit import log_audit_event
from app.core.config import settings
from app.models.whatsapp_ai import PatientOTP
from app.services.whatsapp_ai.appointment_booking_service import AppointmentBookingService
from app.services.whatsapp_ai.whatsapp_cloud_api_service import WhatsAppCloudAPIService


class PatientVerificationService:
    """OTP-based identity verification before viewing/rescheduling/cancelling appointments via WhatsApp."""

    MAX_ATTEMPTS = 5

    @staticmethod
    def _hash_otp(phone_number: str, otp_code: str) -> str:
        raw = f"{phone_number}:{otp_code}:{settings.SECRET_KEY}"
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()

    @classmethod
    def request_otp(
        cls,
        db: Session,
        clinic_id: UUID,
        phone_number: str,
        purpose: str = "APPOINTMENT_VERIFICATION",
        send_via_whatsapp: bool = True,
    ) -> Dict[str, Any]:
        norm_phone = AppointmentBookingService.normalize_whatsapp_phone(phone_number)
        if not norm_phone or len(norm_phone) < 10:
            return {"success": False, "error": "Invalid mobile number provided."}

        # Invalidate previous unused OTPs for this phone & purpose
        db.query(PatientOTP).filter(
            PatientOTP.clinic_id == clinic_id,
            PatientOTP.phone_number == norm_phone,
            PatientOTP.purpose == purpose,
            PatientOTP.is_used == False,
        ).update({"is_used": True})

        otp_code = f"{secrets.randbelow(900000) + 100000}"
        expires_at = datetime.now(timezone.utc) + timedelta(minutes=settings.OTP_EXPIRY_MINUTES)

        otp_record = PatientOTP(
            clinic_id=clinic_id,
            phone_number=norm_phone,
            otp_hash=cls._hash_otp(norm_phone, otp_code),
            purpose=purpose,
            expires_at=expires_at,
            attempts=0,
            is_used=False,
        )
        db.add(otp_record)
        db.commit()

        dispatched = False
        if send_via_whatsapp:
            api = WhatsAppCloudAPIService.for_clinic(db, clinic_id)
            msg = (
                f"Your Ponytail Clinic verification code is *{otp_code}*. "
                f"It is valid for {settings.OTP_EXPIRY_MINUTES} minutes. Do not share this code."
            )
            res = api.send_text_message(norm_phone, msg)
            dispatched = bool(res.get("success"))

        log_audit_event(
            db=db,
            clinic_id=clinic_id,
            action="OTP_REQUESTED",
            entity_type="PatientOTP",
            entity_id=str(otp_record.id),
            details=f"Issued verification OTP for {norm_phone} ({purpose}), whatsapp_sent={dispatched}",
        )

        result: Dict[str, Any] = {
            "success": True,
            "phone_number": norm_phone,
            "expires_in_minutes": settings.OTP_EXPIRY_MINUTES,
            "dispatched": dispatched,
        }
        # Only expose debug OTP in development/testing environments when API transport is offline/mock
        if settings.ENVIRONMENT in ("development", "test"):
            result["dev_otp"] = otp_code
        return result

    @classmethod
    def verify_otp(
        cls,
        db: Session,
        clinic_id: UUID,
        phone_number: str,
        otp_code: str,
        purpose: str = "APPOINTMENT_VERIFICATION",
    ) -> Dict[str, Any]:
        norm_phone = AppointmentBookingService.normalize_whatsapp_phone(phone_number)
        clean_code = "".join(filter(str.isdigit, otp_code or ""))
        if not clean_code or len(clean_code) != 6:
            return {"verified": False, "error": "Please enter the 6-digit verification code."}

        otp_record = (
            db.query(PatientOTP)
            .filter(
                PatientOTP.clinic_id == clinic_id,
                PatientOTP.phone_number == norm_phone,
                PatientOTP.purpose == purpose,
                PatientOTP.is_used == False,
                PatientOTP.is_deleted == False,
            )
            .order_by(PatientOTP.created_at.desc())
            .first()
        )
        if not otp_record:
            return {"verified": False, "error": "No active OTP found. Please request a new code."}

        now = datetime.now(timezone.utc)
        exp = otp_record.expires_at
        if exp.tzinfo is None:
            exp = exp.replace(tzinfo=timezone.utc)
        if now > exp:
            otp_record.is_used = True
            db.commit()
            return {"verified": False, "error": "OTP expired. Please request a new verification code."}

        if otp_record.attempts >= cls.MAX_ATTEMPTS:
            otp_record.is_used = True
            db.commit()
            return {"verified": False, "error": "Too many failed attempts. Please request a new OTP."}

        expected_hash = cls._hash_otp(norm_phone, clean_code)
        if not secrets.compare_digest(expected_hash, otp_record.otp_hash):
            otp_record.attempts += 1
            db.commit()
            remaining = cls.MAX_ATTEMPTS - otp_record.attempts
            return {"verified": False, "error": f"Incorrect OTP. {remaining} attempts remaining."}

        otp_record.is_used = True
        otp_record.verified_at = now
        db.commit()

        log_audit_event(
            db=db,
            clinic_id=clinic_id,
            action="OTP_VERIFIED",
            entity_type="PatientOTP",
            entity_id=str(otp_record.id),
            details=f"Verified patient identity for {norm_phone}",
        )
        return {"verified": True, "phone_number": norm_phone}
