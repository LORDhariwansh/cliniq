import json
from fastapi import APIRouter, Depends, HTTPException, status, Query, Request, Response
from sqlalchemy.orm import Session
from typing import List, Optional
from uuid import UUID
from datetime import datetime

from app.core.database import get_db
from app.core.config import settings
from app.core.dependencies import require_any_permission, require_role
from app.core.tenant import verify_clinic_patient
from app.models.user import User
from app.models.notification import NotificationJob, WhatsAppTemplate, PatientCommunicationConsent
from app.models.patient import Patient
from app.schemas.notification import (
    NotificationJobCreate,
    NotificationJobResponse,
    WhatsAppSendDirectRequest,
    WhatsAppTemplateResponse,
)
from app.services.whatsapp import send_whatsapp_message
from app.services.whatsapp_ai.notification_service import NotificationService
from app.services.whatsapp_ai.whatsapp_cloud_api_service import WhatsAppCloudAPIService
from app.services.whatsapp_ai.whatsapp_message_service import WhatsAppMessageService

router = APIRouter()

DEFAULT_TEMPLATES = [
    {
        "name": "appointment_confirmation",
        "category": "UTILITY",
        "language": "en",
        "body_text": "Hello {{patient_name}}, your appointment with {{doctor_name}} at {{clinic_name}} is confirmed for {{date_time}}. Token: #{{token_number}}.",
    },
    {
        "name": "appointment_reminder",
        "category": "UTILITY",
        "language": "en",
        "body_text": "Reminder: You have an upcoming consultation with {{doctor_name}} tomorrow at {{appointment_time}} at {{clinic_name}}.",
    },
    {
        "name": "prescription_ready",
        "category": "UTILITY",
        "language": "en",
        "body_text": "Dear {{patient_name}}, your digital prescription #{{rx_number}} has been issued by {{doctor_name}}. Please follow instructions carefully.",
    },
    {
        "name": "invoice_receipt",
        "category": "UTILITY",
        "language": "en",
        "body_text": "Thank you {{patient_name}}! Payment receipt #{{receipt_number}} of ₹{{amount}} for Invoice #{{invoice_number}} has been generated.",
    },
]


@router.get("/status")
def get_whatsapp_status(current_user: User = Depends(require_any_permission(["appointments:read", "admin:all"]))):
    """Check Meta WhatsApp Cloud API status without exposing webhook verify token secrets"""
    return {
        "enabled": settings.WHATSAPP_ENABLED,
        "phone_number_id": settings.WHATSAPP_PHONE_NUMBER_ID,
        "business_account_id": settings.WHATSAPP_BUSINESS_ACCOUNT_ID,
        "token_configured": bool(settings.WHATSAPP_ACCESS_TOKEN and len(settings.WHATSAPP_ACCESS_TOKEN) > 20),
        "verify_token_configured": bool(settings.WHATSAPP_VERIFY_TOKEN),
    }


@router.get("/templates", response_model=List[WhatsAppTemplateResponse])
def get_whatsapp_templates(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_permission(["appointments:read", "admin:all"])),
):
    """Retrieve WhatsApp utility templates; auto-seeds clinic defaults if empty"""
    templates = (
        db.query(WhatsAppTemplate)
        .filter(
            WhatsAppTemplate.clinic_id == current_user.clinic_id,
            WhatsAppTemplate.is_deleted == False,
        )
        .all()
    )

    if not templates:
        for t in DEFAULT_TEMPLATES:
            db.add(
                WhatsAppTemplate(
                    clinic_id=current_user.clinic_id,
                    template_name=t["name"],
                    category=t["category"],
                    language=t["language"],
                    body_text=t["body_text"],
                    status="APPROVED",
                )
            )
        db.commit()
        templates = (
            db.query(WhatsAppTemplate)
            .filter(
                WhatsAppTemplate.clinic_id == current_user.clinic_id,
                WhatsAppTemplate.is_deleted == False,
            )
            .all()
        )

    return [WhatsAppTemplateResponse.model_validate(t) for t in templates]


@router.post("/jobs", response_model=NotificationJobResponse, status_code=status.HTTP_201_CREATED)
def create_notification_job(
    job_in: NotificationJobCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_permission(["appointments:write", "emr:write", "admin:all"])),
):
    """Enqueue an offline-first durable notification job in PostgreSQL"""
    if job_in.patient_id is not None:
        verify_clinic_patient(db, current_user.clinic_id, job_in.patient_id)
    job = NotificationJob(
        clinic_id=current_user.clinic_id,
        patient_id=job_in.patient_id,
        channel=job_in.channel,
        event_type=job_in.event_type,
        recipient_phone=job_in.recipient_phone,
        template_name=job_in.template_name,
        template_params=job_in.template_params,
        rendered_message=job_in.rendered_message,
        status="PENDING",
        retry_count=0,
    )
    db.add(job)
    db.commit()
    db.refresh(job)

    _dispatch_single_job(job, db)
    db.refresh(job)

    return _build_job_response(job, db)


@router.get("/jobs", response_model=List[NotificationJobResponse])
def list_notification_jobs(
    status: Optional[str] = None,
    channel: Optional[str] = None,
    limit: int = 50,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_permission(["appointments:read", "admin:all"])),
):
    """List queued and sent notification jobs from durable database queue"""
    query = db.query(NotificationJob).filter(
        NotificationJob.clinic_id == current_user.clinic_id,
        NotificationJob.is_deleted == False,
    )
    if status:
        query = query.filter(NotificationJob.status == status)
    if channel:
        query = query.filter(NotificationJob.channel == channel)

    jobs = query.order_by(NotificationJob.created_at.desc()).limit(limit).all()
    return [_build_job_response(j, db) for j in jobs]


@router.post("/jobs/process")
@router.post("/worker/trigger")
def process_pending_jobs(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_permission(["appointments:write", "admin:all"])),
):
    """Trigger processing of all pending or failed notification jobs in durable queue"""
    pending = (
        db.query(NotificationJob)
        .filter(
            NotificationJob.clinic_id == current_user.clinic_id,
            NotificationJob.status.in_(["PENDING", "FAILED"]),
            NotificationJob.retry_count < NotificationJob.max_retries,
            NotificationJob.is_deleted == False,
        )
        .limit(50)
        .all()
    )

    processed_count = 0
    success_count = 0

    for job in pending:
        success = _dispatch_single_job(job, db)
        processed_count += 1
        if success:
            success_count += 1

    return {
        "processed": processed_count,
        "successful": success_count,
        "remaining_pending": len(pending) - success_count,
    }


@router.post("/whatsapp/direct")
@router.post("/direct")
def send_direct_whatsapp(
    req: WhatsAppSendDirectRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_permission(["appointments:write", "admin:all"])),
):
    """Directly dispatch an ad-hoc WhatsApp message to a patient phone number"""
    if req.patient_id is not None:
        verify_clinic_patient(db, current_user.clinic_id, req.patient_id)
    api_svc = WhatsAppCloudAPIService.for_clinic(db, current_user.clinic_id)
    result = api_svc.send_text_message(req.recipient_phone, req.message_text)

    job = NotificationJob(
        clinic_id=current_user.clinic_id,
        patient_id=req.patient_id,
        channel="WHATSAPP",
        event_type="DIRECT_MESSAGE",
        recipient_phone=req.recipient_phone,
        template_name="ad_hoc_text",
        rendered_message=req.message_text,
        status="SENT" if result.get("success") else "FAILED",
        provider_message_id=result.get("provider_message_id"),
        last_error=result.get("error"),
        sent_at=datetime.utcnow() if result.get("success") else None,
    )
    db.add(job)
    db.commit()

    return result


# Webhooks for Meta WhatsApp Cloud API
@router.get("/whatsapp/webhook")
def verify_whatsapp_webhook(
    hub_mode: Optional[str] = Query(None, alias="hub.mode"),
    hub_verify_token: Optional[str] = Query(None, alias="hub.verify_token"),
    hub_challenge: Optional[str] = Query(None, alias="hub.challenge"),
):
    """Meta webhook verification endpoint"""
    if hub_mode == "subscribe" and hub_verify_token == settings.WHATSAPP_VERIFY_TOKEN:
        return Response(content=hub_challenge or "", media_type="text/plain")
    raise HTTPException(status_code=403, detail="Verification token mismatch")


@router.post("/whatsapp/webhook")
async def receive_whatsapp_webhook(
    request: Request,
    db: Session = Depends(get_db),
):
    """Handle incoming messages and delivery receipts from Meta WhatsApp Cloud API"""
    raw_body = await request.body()
    sig_header = request.headers.get("X-Hub-Signature-256")
    data, clinic = WhatsAppMessageService.resolve_clinic_from_webhook_payload(db, raw_body)
    api_svc = WhatsAppCloudAPIService.for_clinic(db, clinic.id)
    if not WhatsAppCloudAPIService.verify_webhook_signature(raw_body, sig_header, api_svc.app_secret):
        raise HTTPException(status_code=403, detail="Invalid webhook signature")

    return WhatsAppMessageService.process_meta_webhook_payload(db, data, verified_clinic_id=clinic.id)


def _dispatch_single_job(job: NotificationJob, db: Session) -> bool:
    return NotificationService.dispatch_notification_job(db, job)


def _build_job_response(job: NotificationJob, db: Session) -> NotificationJobResponse:
    patient = (
        db.query(Patient).filter(Patient.id == job.patient_id, Patient.clinic_id == job.clinic_id).first()
        if job.patient_id
        else None
    )
    patient_name = f"{patient.first_name} {patient.last_name}" if patient else None

    resp = NotificationJobResponse.model_validate(job)
    resp.patient_name = patient_name
    return resp
