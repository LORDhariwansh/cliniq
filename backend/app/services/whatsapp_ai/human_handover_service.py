from datetime import datetime, timezone
from typing import Any, Dict, List, Optional
from uuid import UUID

from sqlalchemy.orm import Session

from app.core.audit import log_audit_event
from app.models.clinic import Clinic, ClinicSettings
from app.models.user import User
from app.models.whatsapp_ai import WhatsAppConversation, WhatsAppMessage
from app.services.whatsapp_ai.whatsapp_cloud_api_service import WhatsAppCloudAPIService


class HumanHandoverService:
    """Manages escalation from AI receptionist to human clinic staff and safe AI resumption."""

    @staticmethod
    def get_emergency_response(db: Session, clinic_id: UUID, language: str = "en") -> str:
        clinic = db.query(Clinic).filter(Clinic.id == clinic_id).first()
        settings_obj = db.query(ClinicSettings).filter(ClinicSettings.clinic_id == clinic_id).first()
        clinic_name = clinic.name if clinic else "our clinic"
        emergency_phone = (
            (settings_obj.emergency_contact if settings_obj and settings_obj.emergency_contact else None)
            or (clinic.phone if clinic else None)
            or "108 / 112"
        )
        custom_instructions = (
            settings_obj.emergency_instructions
            if settings_obj and settings_obj.emergency_instructions
            else "If you are experiencing a severe allergic reaction, chest pain, breathing trouble, or urgent medical emergency, please call emergency services (108 / 112) or visit the nearest emergency hospital immediately."
        )
        if language == "hi":
            return (
                f"🚨 *आपातकालीन सहायता ({clinic_name})*\n\n"
                f"{custom_instructions}\n\n"
                f"📞 आपातकालीन संपर्क: *{emergency_phone}*\n"
                "हमारे रिसेप्शन स्टाफ को तुरंत सूचित कर दिया गया है।"
            )
        return (
            f"🚨 *Emergency Alert — {clinic_name}*\n\n"
            f"{custom_instructions}\n\n"
            f"📞 Emergency Contact: *{emergency_phone}*\n"
            "Our front-desk team has been alerted immediately."
        )

    @staticmethod
    def trigger_handover(
        db: Session,
        clinic_id: UUID,
        conversation: WhatsAppConversation,
        reason: str,
        is_emergency: bool = False,
        notify_reply_text: Optional[str] = None,
    ) -> WhatsAppConversation:
        now = datetime.now(timezone.utc)
        conversation.ai_enabled = False
        conversation.status = "HUMAN_REQUIRED"
        conversation.handover_reason = reason[:255]
        conversation.unread_count = (conversation.unread_count or 0) + 1
        conversation.last_message_at = now

        # Record internal system event in conversation timeline
        sys_msg = WhatsAppMessage(
            clinic_id=clinic_id,
            conversation_id=conversation.id,
            direction="OUTBOUND",
            sender_type="SYSTEM",
            message_type="text",
            message_content=f"[Handover triggered: {reason}]",
            delivery_status="SENT",
        )
        db.add(sys_msg)

        if is_emergency:
            reply_text = HumanHandoverService.get_emergency_response(
                db,
                clinic_id,
                language=conversation.contact.preferred_language if conversation.contact else "en",
            )
        else:
            reply_text = notify_reply_text or (
                "I'm connecting you with our clinic receptionist now so they can assist you personally. "
                "Please hold on — a staff member will reply shortly."
            )

        if conversation.contact:
            api = WhatsAppCloudAPIService.for_clinic(db, clinic_id)
            send_res = api.send_text_message(conversation.contact.phone_number, reply_text)
            bot_msg = WhatsAppMessage(
                clinic_id=clinic_id,
                conversation_id=conversation.id,
                whatsapp_message_id=send_res.get("provider_message_id"),
                direction="OUTBOUND",
                sender_type="SYSTEM" if is_emergency else "AI_BOT",
                message_type="text",
                message_content=reply_text,
                delivery_status="SENT" if send_res.get("success") else "PENDING",
                error_message=send_res.get("error"),
            )
            db.add(bot_msg)

        db.commit()
        db.refresh(conversation)

        log_audit_event(
            db=db,
            clinic_id=clinic_id,
            action="HUMAN_HANDOVER" if not is_emergency else "EMERGENCY_HANDOVER",
            entity_type="WhatsAppConversation",
            entity_id=str(conversation.id),
            details=f"Stopped AI automation: {reason}",
        )
        return conversation

    @staticmethod
    def staff_takeover(
        db: Session,
        clinic_id: UUID,
        conversation: WhatsAppConversation,
        staff_user: User,
    ) -> WhatsAppConversation:
        conversation.ai_enabled = False
        conversation.status = "HUMAN_ACTIVE"
        conversation.assigned_to = staff_user.id
        conversation.unread_count = 0

        sys_msg = WhatsAppMessage(
            clinic_id=clinic_id,
            conversation_id=conversation.id,
            direction="OUTBOUND",
            sender_type="SYSTEM",
            message_type="text",
            message_content=f"[{staff_user.full_name} took over this conversation. AI paused.]",
            delivery_status="SENT",
        )
        db.add(sys_msg)
        db.commit()
        db.refresh(conversation)

        log_audit_event(
            db=db,
            clinic_id=clinic_id,
            user_id=staff_user.id,
            action="STAFF_TAKEOVER",
            entity_type="WhatsAppConversation",
            entity_id=str(conversation.id),
            details=f"Staff member {staff_user.full_name} took over conversation",
        )
        return conversation

    @staticmethod
    def resume_ai(
        db: Session,
        clinic_id: UUID,
        conversation: WhatsAppConversation,
        staff_user: User,
    ) -> WhatsAppConversation:
        conversation.ai_enabled = True
        conversation.status = "OPEN"
        conversation.handover_reason = None
        state = dict(conversation.conversation_state or {})
        state["unknown_count"] = 0
        conversation.conversation_state = state

        sys_msg = WhatsAppMessage(
            clinic_id=clinic_id,
            conversation_id=conversation.id,
            direction="OUTBOUND",
            sender_type="SYSTEM",
            message_type="text",
            message_content=f"[{staff_user.full_name} re-enabled AI Receptionist.]",
            delivery_status="SENT",
        )
        db.add(sys_msg)
        db.commit()
        db.refresh(conversation)

        log_audit_event(
            db=db,
            clinic_id=clinic_id,
            user_id=staff_user.id,
            action="AI_RESUMED",
            entity_type="WhatsAppConversation",
            entity_id=str(conversation.id),
            details=f"Staff member {staff_user.full_name} resumed AI automation",
        )
        return conversation
