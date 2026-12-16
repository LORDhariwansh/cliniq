import hashlib
import json
import time
from collections import defaultdict, deque
from datetime import datetime, timezone
from typing import Any, Deque, Dict, List, Optional
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.audit import log_audit_event
from app.core.config import settings
from app.models.clinic import Clinic
from app.models.notification import NotificationJob, PatientCommunicationConsent
from app.models.whatsapp_ai import (
    WhatsAppContact,
    WhatsAppConversation,
    WhatsAppMessage,
    WhatsAppWebhookEvent,
)
from app.services.whatsapp_ai.ai_conversation_service import AIConversationService
from app.services.whatsapp_ai.appointment_booking_service import AppointmentBookingService
from app.services.whatsapp_ai.whatsapp_cloud_api_service import WhatsAppCloudAPIService


class WhatsAppMessageService:
    """Handles inbound WhatsApp messages, webhook deduplication, rate limiting & delivery status updates."""

    # Simple per-sender sliding window rate limiter (max 25 msgs / 60s)
    _rate_buckets: Dict[str, Deque[float]] = defaultdict(deque)
    RATE_LIMIT_MAX = 25
    RATE_LIMIT_WINDOW_SECS = 60.0

    @classmethod
    def check_rate_limit(cls, sender_phone: str) -> bool:
        now = time.time()
        bucket = cls._rate_buckets[sender_phone]
        while bucket and now - bucket[0] > cls.RATE_LIMIT_WINDOW_SECS:
            bucket.popleft()
        if len(bucket) >= cls.RATE_LIMIT_MAX:
            return False
        bucket.append(now)
        return True

    @staticmethod
    def resolve_clinic(
        db: Session,
        phone_number_id: Optional[str] = None,
        strict_phone_match: bool = False,
    ) -> Optional[Clinic]:
        # Match clinic strictly by configured phone_number_id when provided
        if phone_number_id:
            from app.models.whatsapp_ai import WhatsAppAIConfig

            cfg = (
                db.query(WhatsAppAIConfig)
                .filter(WhatsAppAIConfig.whatsapp_phone_number_id == phone_number_id, WhatsAppAIConfig.is_deleted == False)
                .first()
            )
            if cfg:
                c = db.query(Clinic).filter(Clinic.id == cfg.clinic_id, Clinic.is_deleted == False).first()
                if c:
                    return c
            if strict_phone_match and (not settings.WHATSAPP_PHONE_NUMBER_ID or phone_number_id != settings.WHATSAPP_PHONE_NUMBER_ID):
                return None
        return db.query(Clinic).filter(Clinic.is_deleted == False).order_by(Clinic.created_at.asc()).first()

    @classmethod
    def resolve_clinic_from_webhook_payload(cls, db: Session, raw_body: bytes) -> tuple[Dict[str, Any], Clinic]:
        """
        Parses webhook payload strictly BEFORE HMAC signature verification so the signature
        is validated against the exact clinic identified by metadata.phone_number_id.
        Prevents cross-clinic webhook tenant spoofing.
        """
        try:
            data = json.loads(raw_body.decode("utf-8"))
        except Exception:
            raise HTTPException(status_code=400, detail="Malformed webhook JSON payload")

        phone_ids: List[str] = []
        for entry in data.get("entry") or []:
            for change in entry.get("changes") or []:
                pn_id = ((change.get("value") or {}).get("metadata") or {}).get("phone_number_id")
                if pn_id and str(pn_id) not in phone_ids:
                    phone_ids.append(str(pn_id))

        if len(phone_ids) > 1:
            raise HTTPException(status_code=403, detail="Cross-tenant webhook batching is forbidden")

        if len(phone_ids) == 1:
            clinic = cls.resolve_clinic(db, phone_ids[0], strict_phone_match=True)
            if not clinic:
                raise HTTPException(status_code=403, detail="Unrecognized WhatsApp Business phone_number_id")
            return data, clinic

        clinic = cls.resolve_clinic(db, None, strict_phone_match=False)
        if not clinic:
            raise HTTPException(status_code=403, detail="No clinic available for webhook delivery")
        return data, clinic

    @staticmethod
    def _record_webhook_event(
        db: Session,
        clinic_id: Optional[UUID],
        event_id: str,
        event_type: str,
        payload: Dict[str, Any],
    ) -> Optional[WhatsAppWebhookEvent]:
        """Inserts event_id uniquely; returns None if duplicate webhook event detected."""
        existing = db.query(WhatsAppWebhookEvent).filter(WhatsAppWebhookEvent.event_id == event_id).first()
        if existing:
            return None
        ev = WhatsAppWebhookEvent(
            clinic_id=clinic_id,
            event_id=event_id,
            event_type=event_type,
            processing_status="PROCESSING",
            payload=payload,
        )
        db.add(ev)
        try:
            db.flush()
            return ev
        except IntegrityError:
            db.rollback()
            return None

    @staticmethod
    def get_or_create_contact_and_conversation(
        db: Session,
        clinic_id: UUID,
        sender_phone: str,
        whatsapp_name: Optional[str] = None,
    ) -> tuple[WhatsAppContact, WhatsAppConversation]:
        norm_phone = AppointmentBookingService.normalize_whatsapp_phone(sender_phone)
        contact = (
            db.query(WhatsAppContact)
            .filter(
                WhatsAppContact.clinic_id == clinic_id,
                WhatsAppContact.phone_number == norm_phone,
                WhatsAppContact.is_deleted == False,
            )
            .first()
        )
        now = datetime.now(timezone.utc)
        if not contact:
            patient = AppointmentBookingService.find_patient_by_phone(db, clinic_id, norm_phone)
            contact = WhatsAppContact(
                clinic_id=clinic_id,
                patient_id=patient.id if patient else None,
                phone_number=norm_phone,
                whatsapp_name=whatsapp_name,
                consent_status="OPTED_IN",
                last_inbound_at=now,
            )
            db.add(contact)
            db.flush()
        else:
            if whatsapp_name and not contact.whatsapp_name:
                contact.whatsapp_name = whatsapp_name
            if not contact.patient_id:
                patient = AppointmentBookingService.find_patient_by_phone(db, clinic_id, norm_phone)
                if patient:
                    contact.patient_id = patient.id
            contact.last_inbound_at = now

        conv = (
            db.query(WhatsAppConversation)
            .filter(
                WhatsAppConversation.clinic_id == clinic_id,
                WhatsAppConversation.contact_id == contact.id,
                WhatsAppConversation.status != "RESOLVED",
                WhatsAppConversation.is_deleted == False,
            )
            .order_by(WhatsAppConversation.created_at.desc())
            .first()
        )
        if not conv:
            conv = WhatsAppConversation(
                clinic_id=clinic_id,
                contact_id=contact.id,
                status="OPEN",
                ai_enabled=True,
                unread_count=0,
                last_message_at=now,
                conversation_state={},
            )
            db.add(conv)
            db.flush()
        return contact, conv

    @staticmethod
    def _extract_inbound_content(msg_obj: Dict[str, Any]) -> tuple[str, str, Optional[str], Dict[str, Any]]:
        msg_type = msg_obj.get("type", "text")
        interactive_id: Optional[str] = None
        structured: Dict[str, Any] = {}
        text_body = ""

        if msg_type == "text":
            text_body = (msg_obj.get("text") or {}).get("body", "")
        elif msg_type == "interactive":
            inter = msg_obj.get("interactive") or {}
            itype = inter.get("type")
            if itype == "button_reply":
                br = inter.get("button_reply") or {}
                interactive_id = br.get("id")
                text_body = br.get("title") or interactive_id or ""
                structured = {"interactive_type": "button_reply", "reply": br}
            elif itype == "list_reply":
                lr = inter.get("list_reply") or {}
                interactive_id = lr.get("id")
                text_body = lr.get("title") or interactive_id or ""
                structured = {"interactive_type": "list_reply", "reply": lr}
        elif msg_type == "button":
            btn = msg_obj.get("button") or {}
            interactive_id = btn.get("payload")
            text_body = btn.get("text") or interactive_id or ""
        elif msg_type in ("image", "document", "audio"):
            media_obj = msg_obj.get(msg_type) or {}
            caption = media_obj.get("caption") or f"[{msg_type.upper()} attachment received]"
            text_body = caption
            structured = {"media_id": media_obj.get("id"), "mime_type": media_obj.get("mime_type"), "filename": media_obj.get("filename")}
        else:
            text_body = f"[Unsupported message type: {msg_type}]"

        return msg_type, text_body, interactive_id, structured

    @classmethod
    def process_inbound_message(
        cls,
        db: Session,
        clinic: Clinic,
        sender_phone: str,
        text_body: str,
        whatsapp_message_id: Optional[str] = None,
        whatsapp_name: Optional[str] = None,
        msg_type: str = "text",
        interactive_id: Optional[str] = None,
        structured_payload: Optional[Dict[str, Any]] = None,
        is_sandbox: bool = False,
    ) -> Dict[str, Any]:
        norm_phone = AppointmentBookingService.normalize_whatsapp_phone(sender_phone)
        if not cls.check_rate_limit(norm_phone):
            return {"status": "rate_limited", "reply_text": None}

        contact, conv = cls.get_or_create_contact_and_conversation(db, clinic.id, norm_phone, whatsapp_name)
        now = datetime.now(timezone.utc)

        # Save inbound message
        inbound_msg = WhatsAppMessage(
            clinic_id=clinic.id,
            conversation_id=conv.id,
            whatsapp_message_id=whatsapp_message_id,
            direction="INBOUND",
            sender_type="PATIENT",
            message_type=msg_type,
            message_content=text_body,
            structured_payload=structured_payload or {},
            delivery_status="RECEIVED",
        )
        db.add(inbound_msg)
        conv.last_message_at = now
        conv.unread_count = (conv.unread_count or 0) + 1
        db.commit()

        # Opt-out / Opt-in compliance keywords
        clean_kw = (text_body or "").strip().upper()
        if clean_kw in ("STOP", "UNSUBSCRIBE", "OPTOUT", "OPT OUT"):
            contact.consent_status = "OPTED_OUT"
            if contact.patient_id:
                consent = (
                    db.query(PatientCommunicationConsent)
                    .filter(PatientCommunicationConsent.patient_id == contact.patient_id)
                    .first()
                )
                if consent:
                    consent.whatsapp_opt_in = False
                    consent.promotional_opt_in = False
            reply = "You have been opted out of clinic announcements and promotional messages on WhatsApp. Reply START anytime to re-subscribe."
            return cls._send_and_record_reply(db, clinic.id, conv, contact, reply)

        if clean_kw in ("START", "SUBSCRIBE", "OPTIN", "OPT IN"):
            contact.consent_status = "OPTED_IN"
            if contact.patient_id:
                consent = (
                    db.query(PatientCommunicationConsent)
                    .filter(PatientCommunicationConsent.patient_id == contact.patient_id)
                    .first()
                )
                if consent:
                    consent.whatsapp_opt_in = True
            reply = f"Welcome back! WhatsApp updates from {clinic.name} have been re-enabled."
            return cls._send_and_record_reply(db, clinic.id, conv, contact, reply)

        # Allow patients stuck in human-wait mode to return to automated AI via explicit menu/restart commands
        if not conv.ai_enabled or conv.status in ("HUMAN_REQUIRED", "HUMAN_ACTIVE"):
            wake_kw = (text_body or "").strip().lower()
            if wake_kw in ("menu", "bot", "ai", "restart", "book", "book appointment", "menu_book", "start"):
                conv.ai_enabled = True
                conv.status = "OPEN"
                conv.conversation_state = {"unknown_count": 0}
                db.commit()
            else:
                db.commit()
                return {
                    "status": "queued_for_human",
                    "conversation_id": str(conv.id),
                    "ai_enabled": False,
                    "reply_text": None,
                }

        # Run AI / Conversation engine
        ai_res = AIConversationService.process_turn(
            db=db,
            clinic_id=clinic.id,
            conversation=conv,
            contact=contact,
            user_text=text_body,
            interactive_reply_id=interactive_id,
            is_sandbox=is_sandbox,
        )

        # Emergency / handover service already dispatched and stored reply if already_dispatched=True
        if ai_res.get("already_dispatched"):
            return {
                "status": "processed",
                "conversation_id": str(conv.id),
                "intent": ai_res.get("intent"),
                "handled_by": ai_res.get("handled_by"),
                "reply_text": ai_res.get("reply_text"),
            }

        reply_text = ai_res.get("reply_text") or ""
        interactive = ai_res.get("interactive")
        return cls._send_and_record_reply(
            db, clinic.id, conv, contact, reply_text, interactive=interactive, extra=ai_res
        )

    @classmethod
    def _send_and_record_reply(
        cls,
        db: Session,
        clinic_id: UUID,
        conv: WhatsAppConversation,
        contact: WhatsAppContact,
        reply_text: str,
        interactive: Optional[Dict[str, Any]] = None,
        extra: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        api = WhatsAppCloudAPIService.for_clinic(db, clinic_id)
        send_res: Dict[str, Any]
        msg_type = "text"

        if interactive and interactive.get("type") == "buttons":
            msg_type = "interactive"
            send_res = api.send_interactive_buttons(
                to_phone=contact.phone_number,
                body_text=interactive.get("body") or reply_text,
                buttons=interactive.get("buttons") or [],
            )
        elif interactive and interactive.get("type") == "list":
            msg_type = "interactive"
            send_res = api.send_interactive_list(
                to_phone=contact.phone_number,
                body_text=interactive.get("body") or reply_text,
                button_label=interactive.get("button_label") or "Select Option",
                sections=interactive.get("sections") or [],
            )
        else:
            send_res = api.send_text_message(contact.phone_number, reply_text)

        delivery_status = "SENT" if send_res.get("success") else ("FAILED" if send_res.get("http_code") in (400, 401, 403) else "PENDING")
        out_msg = WhatsAppMessage(
            clinic_id=clinic_id,
            conversation_id=conv.id,
            whatsapp_message_id=send_res.get("provider_message_id"),
            direction="OUTBOUND",
            sender_type="AI_BOT",
            message_type=msg_type,
            message_content=reply_text,
            structured_payload=interactive or {},
            delivery_status=delivery_status,
            error_message=send_res.get("error"),
        )
        db.add(out_msg)
        conv.last_message_at = datetime.now(timezone.utc)
        db.commit()

        return {
            "status": "processed",
            "conversation_id": str(conv.id),
            "intent": (extra or {}).get("intent"),
            "handled_by": (extra or {}).get("handled_by"),
            "reply_text": reply_text,
            "interactive": interactive,
            "delivery_status": out_msg.delivery_status,
        }

    @classmethod
    def process_meta_webhook_payload(
        cls,
        db: Session,
        data: Dict[str, Any],
        verified_clinic_id: Optional[UUID] = None,
    ) -> Dict[str, Any]:
        """Processes incoming Meta WhatsApp Cloud API messages and status receipts idempotently."""
        processed_messages: List[Dict[str, Any]] = []
        duplicate_count = 0
        updated_statuses = 0

        entries = data.get("entry") or []
        for entry in entries:
            for change in entry.get("changes") or []:
                value = change.get("value") or {}
                metadata = value.get("metadata") or {}
                phone_number_id = metadata.get("phone_number_id")
                clinic = cls.resolve_clinic(db, phone_number_id, strict_phone_match=bool(phone_number_id))
                if not clinic:
                    continue
                if verified_clinic_id is not None and clinic.id != verified_clinic_id:
                    raise HTTPException(status_code=403, detail="Webhook payload clinic mismatch")

                # Build contact name lookup map
                wa_names: Dict[str, str] = {}
                for c_info in value.get("contacts") or []:
                    wa_id = c_info.get("wa_id")
                    pname = (c_info.get("profile") or {}).get("name")
                    if wa_id and pname:
                        wa_names[wa_id] = pname

                # 1. Handle delivery / read statuses
                for st in value.get("statuses") or []:
                    msg_id = st.get("id")
                    status_str = st.get("status")
                    if not msg_id or not status_str:
                        continue
                    ev_id = f"status:{msg_id}:{status_str}"
                    ev = cls._record_webhook_event(db, clinic.id, ev_id, "STATUS", st)
                    if ev is None:
                        duplicate_count += 1
                        continue

                    status_upper = status_str.upper()
                    err_text = json.dumps(st.get("errors", [])) if status_str == "failed" else None

                    job = db.query(NotificationJob).filter(NotificationJob.provider_message_id == msg_id).first()
                    if job:
                        job.status = status_upper
                        if status_str == "delivered":
                            job.delivered_at = datetime.now(timezone.utc)
                        if err_text:
                            job.last_error = err_text

                    wa_msg = db.query(WhatsAppMessage).filter(WhatsAppMessage.whatsapp_message_id == msg_id).first()
                    if wa_msg:
                        wa_msg.delivery_status = status_upper
                        if err_text:
                            wa_msg.error_message = err_text

                    ev.processing_status = "PROCESSED"
                    db.commit()
                    updated_statuses += 1

                # 2. Handle incoming patient messages
                for msg_obj in value.get("messages") or []:
                    wa_msg_id = msg_obj.get("id")
                    from_phone = msg_obj.get("from", "")
                    ev_id = f"msg:{wa_msg_id}" if wa_msg_id else f"msg_hash:{hashlib.sha256(json.dumps(msg_obj, sort_keys=True).encode()).hexdigest()}"
                    ev = cls._record_webhook_event(db, clinic.id, ev_id, "MESSAGE", msg_obj)
                    if ev is None:
                        duplicate_count += 1
                        continue

                    try:
                        m_type, body, inter_id, struct = cls._extract_inbound_content(msg_obj)
                        res = cls.process_inbound_message(
                            db=db,
                            clinic=clinic,
                            sender_phone=from_phone,
                            text_body=body,
                            whatsapp_message_id=wa_msg_id,
                            whatsapp_name=wa_names.get(from_phone),
                            msg_type=m_type,
                            interactive_id=inter_id,
                            structured_payload=struct,
                        )
                        ev.processing_status = "PROCESSED"
                        db.commit()
                        processed_messages.append(res)
                    except Exception as exc:
                        ev.processing_status = "FAILED"
                        ev.error_message = str(exc)
                        db.commit()

        return {
            "status": "success",
            "processed_messages": len(processed_messages),
            "duplicates_ignored": duplicate_count,
            "statuses_updated": updated_statuses,
            "results": processed_messages,
        }
