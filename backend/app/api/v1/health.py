import os
import shutil
from datetime import datetime, timezone
from fastapi import APIRouter, Depends
from sqlalchemy import text
from sqlalchemy.orm import Session
from app.core.config import settings
from app.core.database import get_db
from app.models.clinic import Clinic

router = APIRouter()


@router.get("", summary="System Health & Readiness Check")
def health_check(db: Session = Depends(get_db)):
    db_status = "connected"
    try:
        db.execute(text("SELECT 1"))
    except Exception as e:
        db_status = f"unhealthy: {str(e)}"
    
    # Check disk space on application drive
    try:
        total, used, free = shutil.disk_usage(os.path.abspath(settings.UPLOAD_DIR))
        free_gb = round(free / (2**30), 2)
    except Exception:
        free_gb = -1.0

    clinic_name = "Ponytail Dermatology Clinic"
    try:
        clinic = db.query(Clinic).filter(Clinic.is_deleted == False).first()
        if clinic:
            clinic_name = clinic.name
    except Exception:
        pass

    return {
        "status": "healthy" if db_status == "connected" else "degraded",
        "service": settings.PROJECT_NAME,
        "version": settings.VERSION,
        "environment": settings.ENVIRONMENT,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "database": db_status,
        "free_disk_space_gb": free_gb,
        "offline_ready": True,
        "clinic_name": clinic_name,
        "integrations": {
            "whatsapp_configured": bool(settings.WHATSAPP_ACCESS_TOKEN and settings.WHATSAPP_PHONE_NUMBER_ID),
            "sms_configured": settings.SMS_ENABLED,
        }
    }
