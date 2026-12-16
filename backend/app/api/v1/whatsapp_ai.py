from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import desc
from sqlalchemy.orm import Session

from app.core.audit import log_audit_event
from app.core.config import settings
from app.core.database import get_db
from app.core.dependencies import require_role, require_any_permission
from app.core.security import encrypt_secret
from app.models.appointment import Appointment
from app.models.patient import Patient
from app.models.user import User
from app.models.whatsapp_ai import (
    WhatsAppAIConfig,
    WhatsAppContact,
    WhatsAppConversation,
    WhatsAppMessage,
    WhatsAppMessageTemplate,
)
from app.schemas.whatsapp_ai import (
    ClinicAnnouncementRequest,
    SimulateInboundRequest,
    StaffReplyRequest,
    WhatsAppAIConfigResponse,
    WhatsAppAIConfigUpdate,
    WhatsAppConversationResponse,
    WhatsAppFAQCreate,
    WhatsAppFAQResponse,
    WhatsAppFAQUpdate,
    WhatsAppMessageResponse,
    WhatsAppMessageTemplateResponse,
    WhatsAppMessageTemplateUpdate,
    WhatsAppOverviewResponse,
)
from app.services.whatsapp_ai.faq_service import FAQService
from app.services.whatsapp_ai.gemini_ai_service import GeminiAIService
from app.services.whatsapp_ai.human_handover_service import HumanHandoverService
from app.services.whatsapp_ai.notification_service import NotificationService
from app.services.whatsapp_ai.whatsapp_cloud_api_service import WhatsAppCloudAPIService
from app.services.whatsapp_ai.whatsapp_message_service import WhatsAppMessageService

router = APIRouter()


def _get_or_create_ai_config(db: Session, clinic_id: UUID) -> WhatsAppAIConfig:
    cfg = (
        db.query(WhatsAppAIConfig)
        .filter(WhatsAppAIConfig.clinic_id == clinic_id, WhatsAppAIConfig.is_deleted == False)
        .first()
    )
    if not cfg:
        cfg = WhatsAppAIConfig(
            clinic_id=clinic_id,
            ai_enabled=settings.AI_RECEPTIONIST_ENABLED,
            gemini_model=GeminiAIService.sanitize_model_name(settings.GEMINI_MODEL),
            whatsapp_enabled=settings.WHATSAPP_ENABLED,
            whatsapp_phone_number_id=settings.WHATSAPP_PHONE_NUMBER_ID or None,
            whatsapp_business_account_id=settings.WHATSAPP_BUSINESS_ACCOUNT_ID or None,
            whatsapp_verify_token=settings.WHATSAPP_VERIFY_TOKEN or None,
        )
        db.add(cfg)
        db.commit()
        db.refresh(cfg)
    return cfg


def _serialize_conversation(db: Session, conv: WhatsAppConversation) -> WhatsAppConversationResponse:
    contact = conv.contact
    patient_name = None
    if contact and contact.patient_id:
        p = db.query(Patient).filter(Patient.id == contact.patient_id).first()
        if p:
            patient_name = p.full_name
    last_msg = (
        db.query(WhatsAppMessage)
        .filter(WhatsAppMessage.conversation_id == conv.id, WhatsAppMessage.is_deleted == False)
        .order_by(WhatsAppMessage.created_at.desc())
        .first()
    )
    return WhatsAppConversationResponse(
        id=conv.id,
        clinic_id=conv.clinic_id,
        contact_id=conv.contact_id,
        phone_number=contact.phone_number if contact else "",
        whatsapp_name=contact.whatsapp_name if contact else None,
        patient_id=contact.patient_id if contact else None,
        patient_name=patient_name,
        consent_status=contact.consent_status if contact else "UNKNOWN",
        preferred_language=contact.preferred_language if contact else "en",
        status=conv.status,
        assigned_to=conv.assigned_to,
        assigned_to_name=conv.assigned_user.full_name if conv.assigned_user else None,
        ai_enabled=conv.ai_enabled,
        handover_reason=conv.handover_reason,
        current_intent=conv.current_intent,
        unread_count=conv.unread_count,
        last_message_at=conv.last_message_at,
        last_message_preview=last_msg.message_content[:120] if last_msg else None,
        created_at=conv.created_at,
    )


# ==========================================
# 1. META WHATSAPP WEBHOOK CONTROLLER
# ==========================================


@router.get("/webhook", summary="Meta WhatsApp Webhook Verification")
def verify_webhook(
    hub_mode: Optional[str] = Query(None, alias="hub.mode"),
    hub_verify_token: Optional[str] = Query(None, alias="hub.verify_token"),
    hub_challenge: Optional[str] = Query(None, alias="hub.challenge"),
    db: Session = Depends(get_db),
):
    clinic = WhatsAppMessageService.resolve_clinic(db)
    cfg = _get_or_create_ai_config(db, clinic.id) if clinic else None
    expected_token = (cfg.whatsapp_verify_token if (cfg and cfg.whatsapp_verify_token) else None) or settings.WHATSAPP_VERIFY_TOKEN

    if hub_mode == "subscribe" and expected_token and hub_verify_token == expected_token:
        return Response(content=hub_challenge or "", media_type="text/plain")
    raise HTTPException(status_code=403, detail="Webhook verification token mismatch")


@router.post("/webhook", summary="Meta WhatsApp Incoming Messages & Status Receipts Webhook")
async def receive_webhook(
    request: Request,
    db: Session = Depends(get_db),
):
    raw_body = await request.body()
    sig_header = request.headers.get("X-Hub-Signature-256")
    data, clinic = WhatsAppMessageService.resolve_clinic_from_webhook_payload(db, raw_body)
    api_svc = WhatsAppCloudAPIService.for_clinic(db, clinic.id)

    if not WhatsAppCloudAPIService.verify_webhook_signature(raw_body, sig_header, api_svc.app_secret):
        raise HTTPException(status_code=403, detail="Invalid X-Hub-Signature-256 webhook signature")

    return WhatsAppMessageService.process_meta_webhook_payload(db, data, verified_clinic_id=clinic.id)


# ==========================================
# 2. DASHBOARD OVERVIEW & METRICS
# ==========================================


@router.get("/overview", response_model=WhatsAppOverviewResponse, summary="WhatsApp AI Receptionist KPI Overview")
def get_overview(
    current_user: User = Depends(require_any_permission(["appointments:read", "emr:read", "admin:all"])),
    db: Session = Depends(get_db),
):
    cid = current_user.clinic_id
    convs = (
        db.query(WhatsAppConversation)
        .filter(WhatsAppConversation.clinic_id == cid, WhatsAppConversation.is_deleted == False)
        .all()
    )
    total_convs = len(convs)
    unread_convs = sum(1 for c in convs if (c.unread_count or 0) > 0)
    human_req = sum(1 for c in convs if c.status == "HUMAN_REQUIRED")
    ai_resolved = sum(1 for c in convs if c.ai_enabled and c.status in ("OPEN", "RESOLVED"))
    new_enquiries = (
        db.query(WhatsAppContact)
        .filter(WhatsAppContact.clinic_id == cid, WhatsAppContact.patient_id.is_(None), WhatsAppContact.is_deleted == False)
        .count()
    )
    wa_booked = (
        db.query(Appointment)
        .filter(Appointment.clinic_id == cid, Appointment.source == "WHATSAPP", Appointment.status != "CANCELLED", Appointment.is_deleted == False)
        .count()
    )
    wa_cancelled = (
        db.query(Appointment)
        .filter(Appointment.clinic_id == cid, Appointment.source == "WHATSAPP", Appointment.status == "CANCELLED", Appointment.is_deleted == False)
        .count()
    )
    return WhatsAppOverviewResponse(
        total_conversations=total_convs,
        new_enquiries=new_enquiries,
        appointments_booked_via_whatsapp=wa_booked,
        appointments_cancelled_via_whatsapp=wa_cancelled,
        ai_resolved_conversations=ai_resolved,
        human_assistance_required=human_req,
        unread_conversations=unread_convs,
    )


# ==========================================
# 3. CONVERSATION MANAGEMENT & HANDOVER
# ==========================================


@router.get("/conversations", response_model=List[WhatsAppConversationResponse], summary="List WhatsApp Conversations")
def list_conversations(
    status_filter: Optional[str] = Query(None, alias="status"),
    current_user: User = Depends(require_any_permission(["appointments:read", "emr:read", "admin:all"])),
    db: Session = Depends(get_db),
):
    query = db.query(WhatsAppConversation).filter(
        WhatsAppConversation.clinic_id == current_user.clinic_id,
        WhatsAppConversation.is_deleted == False,
    )
    if status_filter and status_filter.upper() != "ALL":
        query = query.filter(WhatsAppConversation.status == status_filter.upper())

    convs = query.order_by(desc(WhatsAppConversation.last_message_at), desc(WhatsAppConversation.created_at)).limit(100).all()
    return [_serialize_conversation(db, c) for c in convs]


@router.get("/conversations/{conversation_id}/messages", response_model=List[WhatsAppMessageResponse], summary="Get Conversation Messages")
def get_conversation_messages(
    conversation_id: UUID,
    current_user: User = Depends(require_any_permission(["appointments:read", "emr:read", "admin:all"])),
    db: Session = Depends(get_db),
):
    conv = (
        db.query(WhatsAppConversation)
        .filter(
            WhatsAppConversation.id == conversation_id,
            WhatsAppConversation.clinic_id == current_user.clinic_id,
            WhatsAppConversation.is_deleted == False,
        )
        .first()
    )
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")

    if conv.unread_count and conv.unread_count > 0:
        conv.unread_count = 0
        db.commit()

    msgs = (
        db.query(WhatsAppMessage)
        .filter(WhatsAppMessage.conversation_id == conv.id, WhatsAppMessage.is_deleted == False)
        .order_by(WhatsAppMessage.created_at.asc())
        .all()
    )
    return [WhatsAppMessageResponse.model_validate(m) for m in msgs]


@router.post("/conversations/{conversation_id}/reply", response_model=WhatsAppMessageResponse, summary="Send Staff Reply to Patient")
def send_staff_reply(
    conversation_id: UUID,
    req: StaffReplyRequest,
    current_user: User = Depends(require_any_permission(["appointments:write", "emr:write", "admin:all"])),
    db: Session = Depends(get_db),
):
    conv = (
        db.query(WhatsAppConversation)
        .filter(
            WhatsAppConversation.id == conversation_id,
            WhatsAppConversation.clinic_id == current_user.clinic_id,
            WhatsAppConversation.is_deleted == False,
        )
        .first()
    )
    if not conv or not conv.contact:
        raise HTTPException(status_code=404, detail="Conversation not found")

    if conv.ai_enabled:
        HumanHandoverService.staff_takeover(db, current_user.clinic_id, conv, current_user)

    api = WhatsAppCloudAPIService.for_clinic(db, current_user.clinic_id)
    send_res = api.send_text_message(conv.contact.phone_number, req.message_text)

    msg = WhatsAppMessage(
        clinic_id=current_user.clinic_id,
        conversation_id=conv.id,
        whatsapp_message_id=send_res.get("provider_message_id"),
        direction="OUTBOUND",
        sender_type="STAFF",
        message_type="text",
        message_content=req.message_text,
        delivery_status="SENT" if send_res.get("success") else "PENDING",
        error_message=send_res.get("error"),
    )
    db.add(msg)
    conv.last_message_at = datetime.now(timezone.utc)
    conv.unread_count = 0
    db.commit()
    db.refresh(msg)
    return WhatsAppMessageResponse.model_validate(msg)


@router.post("/conversations/{conversation_id}/takeover", response_model=WhatsAppConversationResponse, summary="Staff Takeover from AI")
def takeover_conversation(
    conversation_id: UUID,
    current_user: User = Depends(require_any_permission(["appointments:write", "emr:write", "admin:all"])),
    db: Session = Depends(get_db),
):
    conv = (
        db.query(WhatsAppConversation)
        .filter(WhatsAppConversation.id == conversation_id, WhatsAppConversation.clinic_id == current_user.clinic_id)
        .first()
    )
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")
    updated = HumanHandoverService.staff_takeover(db, current_user.clinic_id, conv, current_user)
    return _serialize_conversation(db, updated)


@router.post("/conversations/{conversation_id}/resume-ai", response_model=WhatsAppConversationResponse, summary="Explicitly Resume AI Automation")
def resume_ai_conversation(
    conversation_id: UUID,
    current_user: User = Depends(require_any_permission(["appointments:write", "emr:write", "admin:all"])),
    db: Session = Depends(get_db),
):
    conv = (
        db.query(WhatsAppConversation)
        .filter(WhatsAppConversation.id == conversation_id, WhatsAppConversation.clinic_id == current_user.clinic_id)
        .first()
    )
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")
    updated = HumanHandoverService.resume_ai(db, current_user.clinic_id, conv, current_user)
    return _serialize_conversation(db, updated)


@router.post("/conversations/{conversation_id}/resolve", response_model=WhatsAppConversationResponse, summary="Mark Conversation Resolved")
def resolve_conversation(
    conversation_id: UUID,
    current_user: User = Depends(require_any_permission(["appointments:write", "emr:write", "admin:all"])),
    db: Session = Depends(get_db),
):
    conv = (
        db.query(WhatsAppConversation)
        .filter(WhatsAppConversation.id == conversation_id, WhatsAppConversation.clinic_id == current_user.clinic_id)
        .first()
    )
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found")
    conv.status = "RESOLVED"
    conv.unread_count = 0
    db.commit()
    db.refresh(conv)
    return _serialize_conversation(db, conv)


@router.post("/simulate", summary="Simulate Patient WhatsApp Message Inside CMS Sandbox")
def simulate_patient_message(
    req: SimulateInboundRequest,
    current_user: User = Depends(require_role("ADMIN")),
    db: Session = Depends(get_db),
):
    clinic = WhatsAppMessageService.resolve_clinic(db)
    if not clinic or clinic.id != current_user.clinic_id:
        from app.models.clinic import Clinic

        clinic = db.query(Clinic).filter(Clinic.id == current_user.clinic_id).first()
    return WhatsAppMessageService.process_inbound_message(
        db=db,
        clinic=clinic,
        sender_phone=req.phone_number,
        text_body=req.message_text,
        whatsapp_name=req.whatsapp_name or "WhatsApp Patient",
        interactive_id=req.interactive_id,
        is_sandbox=True,
    )


# ==========================================
# 4. WHATSAPP & AI CONFIGURATION (SECRETS MASKED)
# ==========================================


@router.get("/config", response_model=WhatsAppAIConfigResponse, summary="Get Masked WhatsApp & Gemini AI Configuration")
def get_whatsapp_ai_config(
    current_user: User = Depends(require_any_permission(["appointments:read", "emr:read", "admin:all"])),
    db: Session = Depends(get_db),
):
    cfg = _get_or_create_ai_config(db, current_user.clinic_id)
    has_gemini_key = bool(cfg.gemini_api_key_override or settings.GEMINI_API_KEY)
    has_wa_token = bool(cfg.whatsapp_access_token_override or settings.WHATSAPP_ACCESS_TOKEN)
    has_app_secret = bool(cfg.whatsapp_app_secret_override or settings.WHATSAPP_APP_SECRET)
    role_names = [r.name.upper() for r in current_user.roles]
    is_admin = current_user.is_superuser or "ADMIN" in role_names

    return WhatsAppAIConfigResponse(
        ai_enabled=cfg.ai_enabled,
        gemini_model=GeminiAIService.sanitize_model_name(cfg.gemini_model),
        gemini_api_key_configured=has_gemini_key,
        system_instructions=cfg.system_instructions,
        supported_languages=cfg.supported_languages or ["English", "Hindi", "Hinglish"],
        temperature=cfg.temperature,
        max_history_turns=cfg.max_history_turns,
        auto_handover_on_unknown=cfg.auto_handover_on_unknown,
        unknown_threshold=cfg.unknown_threshold,
        require_otp_for_cancel_reschedule=cfg.require_otp_for_cancel_reschedule,
        reminder_24h_enabled=cfg.reminder_24h_enabled,
        reminder_2h_enabled=cfg.reminder_2h_enabled,
        followup_reminder_enabled=cfg.followup_reminder_enabled,
        advance_booking_days=cfg.advance_booking_days,
        cancellation_cutoff_hours=cfg.cancellation_cutoff_hours,
        whatsapp_enabled=cfg.whatsapp_enabled,
        whatsapp_phone_number_id=cfg.whatsapp_phone_number_id or settings.WHATSAPP_PHONE_NUMBER_ID,
        whatsapp_business_account_id=cfg.whatsapp_business_account_id or settings.WHATSAPP_BUSINESS_ACCOUNT_ID,
        whatsapp_verify_token=(cfg.whatsapp_verify_token or settings.WHATSAPP_VERIFY_TOKEN) if is_admin else None,
        whatsapp_access_token_configured=has_wa_token,
        whatsapp_app_secret_configured=has_app_secret,
    )


@router.put("/config", response_model=WhatsAppAIConfigResponse, summary="Update WhatsApp & Gemini AI Configuration")
def update_whatsapp_ai_config(
    payload: WhatsAppAIConfigUpdate,
    current_user: User = Depends(require_role("ADMIN")),
    db: Session = Depends(get_db),
):
    cfg = _get_or_create_ai_config(db, current_user.clinic_id)
    data = payload.model_dump(exclude_unset=True)

    # Write-only encrypted secret storage (never stored or returned in plaintext)
    if "gemini_api_key" in data:
        val = (data.pop("gemini_api_key") or "").strip()
        if val:
            cfg.gemini_api_key_override = encrypt_secret(val)
    if "whatsapp_access_token" in data:
        val = (data.pop("whatsapp_access_token") or "").strip()
        if val:
            cfg.whatsapp_access_token_override = encrypt_secret(val)
    if "whatsapp_app_secret" in data:
        val = (data.pop("whatsapp_app_secret") or "").strip()
        if val:
            cfg.whatsapp_app_secret_override = encrypt_secret(val)
    if "gemini_model" in data and data["gemini_model"]:
        data["gemini_model"] = GeminiAIService.sanitize_model_name(data["gemini_model"])

    for k, v in data.items():
        if hasattr(cfg, k):
            setattr(cfg, k, v)

    db.commit()
    db.refresh(cfg)

    log_audit_event(
        db=db,
        clinic_id=current_user.clinic_id,
        user_id=current_user.id,
        action="UPDATE_WHATSAPP_AI_CONFIG",
        entity_type="WhatsAppAIConfig",
        entity_id=str(cfg.id),
        details="Updated WhatsApp / AI Assistant configuration",
    )
    return get_whatsapp_ai_config(current_user=current_user, db=db)


@router.post("/config/test-connection", summary="Test Meta WhatsApp Cloud API & Gemini Configuration")
def test_connections(
    current_user: User = Depends(require_role("ADMIN")),
    db: Session = Depends(get_db),
):
    wa_svc = WhatsAppCloudAPIService.for_clinic(db, current_user.clinic_id)
    wa_status = wa_svc.test_connection()
    gemini_cfg = GeminiAIService.get_runtime_config(db, current_user.clinic_id)
    return {
        "whatsapp": wa_status,
        "gemini": {
            "enabled": gemini_cfg["enabled"],
            "model": gemini_cfg["model"],
            "api_key_configured": bool(gemini_cfg["api_key"]),
        },
    }


# ==========================================
# 5. DYNAMIC FAQ MANAGEMENT
# ==========================================


@router.get("/faqs", response_model=List[WhatsAppFAQResponse], summary="List Clinic FAQs")
def list_faqs(
    current_user: User = Depends(require_any_permission(["appointments:read", "emr:read", "admin:all"])),
    db: Session = Depends(get_db),
):
    faqs = FAQService.list_faqs(db, current_user.clinic_id)
    return [WhatsAppFAQResponse.model_validate(f) for f in faqs]


@router.post("/faqs", response_model=WhatsAppFAQResponse, status_code=status.HTTP_201_CREATED, summary="Create Clinic FAQ")
def create_faq(
    faq_in: WhatsAppFAQCreate,
    current_user: User = Depends(require_any_permission(["appointments:write", "admin:all"])),
    db: Session = Depends(get_db),
):
    faq = FAQService.create_faq(
        db=db,
        clinic_id=current_user.clinic_id,
        question=faq_in.question,
        answer=faq_in.answer,
        category=faq_in.category,
        keywords=faq_in.keywords,
        language=faq_in.language,
        is_active=faq_in.is_active,
    )
    return WhatsAppFAQResponse.model_validate(faq)


@router.put("/faqs/{faq_id}", response_model=WhatsAppFAQResponse, summary="Update Clinic FAQ")
def update_faq(
    faq_id: UUID,
    faq_in: WhatsAppFAQUpdate,
    current_user: User = Depends(require_any_permission(["appointments:write", "admin:all"])),
    db: Session = Depends(get_db),
):
    updated = FAQService.update_faq(db, current_user.clinic_id, faq_id, faq_in.model_dump(exclude_unset=True))
    if not updated:
        raise HTTPException(status_code=404, detail="FAQ not found")
    return WhatsAppFAQResponse.model_validate(updated)


@router.delete("/faqs/{faq_id}", summary="Delete Clinic FAQ")
def delete_faq(
    faq_id: UUID,
    current_user: User = Depends(require_any_permission(["appointments:write", "admin:all"])),
    db: Session = Depends(get_db),
):
    ok = FAQService.delete_faq(db, current_user.clinic_id, faq_id)
    if not ok:
        raise HTTPException(status_code=404, detail="FAQ not found")
    return {"success": True}


# ==========================================
# 6. TEMPLATES, REMINDERS & ANNOUNCEMENTS
# ==========================================


@router.get("/templates", response_model=List[WhatsAppMessageTemplateResponse], summary="List WhatsApp Message Templates")
def list_ai_templates(
    current_user: User = Depends(require_any_permission(["appointments:read", "admin:all"])),
    db: Session = Depends(get_db),
):
    NotificationService.ensure_default_templates(db, current_user.clinic_id)
    rows = (
        db.query(WhatsAppMessageTemplate)
        .filter(WhatsAppMessageTemplate.clinic_id == current_user.clinic_id, WhatsAppMessageTemplate.is_deleted == False)
        .order_by(WhatsAppMessageTemplate.template_type.asc())
        .all()
    )
    return [WhatsAppMessageTemplateResponse.model_validate(r) for r in rows]


@router.put("/templates/{template_id}", response_model=WhatsAppMessageTemplateResponse, summary="Edit WhatsApp Template")
def update_ai_template(
    template_id: UUID,
    tmpl_in: WhatsAppMessageTemplateUpdate,
    current_user: User = Depends(require_role("ADMIN")),
    db: Session = Depends(get_db),
):
    row = (
        db.query(WhatsAppMessageTemplate)
        .filter(WhatsAppMessageTemplate.id == template_id, WhatsAppMessageTemplate.clinic_id == current_user.clinic_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Template not found")
    if tmpl_in.template_content is not None:
        row.template_content = tmpl_in.template_content
    if tmpl_in.is_active is not None:
        row.is_active = tmpl_in.is_active
    db.commit()
    db.refresh(row)
    return WhatsAppMessageTemplateResponse.model_validate(row)


@router.post("/notifications/process-reminders", summary="Run Due Reminders & Notification Worker")
def run_due_reminders(
    current_user: User = Depends(require_any_permission(["appointments:write", "admin:all"])),
    db: Session = Depends(get_db),
):
    return NotificationService.process_due_notifications(db, clinic_id=current_user.clinic_id)


@router.post("/notifications/announcement", summary="Send Clinic Announcement to Opted-In Contacts")
def dispatch_announcement(
    req: ClinicAnnouncementRequest,
    current_user: User = Depends(require_role("ADMIN")),
    db: Session = Depends(get_db),
):
    return NotificationService.send_clinic_announcement(
        db=db, clinic_id=current_user.clinic_id, message_text=req.message, user_id=current_user.id
    )


@router.post("/notifications/send-prescription/{prescription_id}", summary="Send Digital Prescription PDF via WhatsApp")
def send_prescription_pdf_whatsapp(
    prescription_id: UUID,
    current_user: User = Depends(require_any_permission(["prescriptions:read", "appointments:write", "admin:all"])),
    db: Session = Depends(get_db),
):
    res = NotificationService.send_prescription_pdf(
        db=db, clinic_id=current_user.clinic_id, prescription_id=prescription_id, user_id=current_user.id
    )
    if not res.get("found"):
        raise HTTPException(status_code=404, detail=res.get("error", "Prescription not found"))
    if not res.get("success") and not res.get("queued") and "opted out" in (res.get("error") or "").lower():
        raise HTTPException(status_code=400, detail=res.get("error", "Unable to send prescription PDF"))
    return res
