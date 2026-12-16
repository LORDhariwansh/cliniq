import hashlib
import hmac
import json
import mimetypes
import os
import re
import time
from typing import Any, Dict, List, Optional
from uuid import UUID

import httpx
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import decrypt_secret
from app.models.whatsapp_ai import WhatsAppAIConfig


class WhatsAppCloudAPIService:
    """Official Meta WhatsApp Business Cloud API transport client with retry & interactive support."""

    def __init__(
        self,
        phone_number_id: Optional[str] = None,
        business_account_id: Optional[str] = None,
        access_token: Optional[str] = None,
        verify_token: Optional[str] = None,
        app_secret: Optional[str] = None,
        enabled: Optional[bool] = None,
        api_version: Optional[str] = None,
        max_retries: int = 3,
    ):
        self.phone_number_id = phone_number_id if phone_number_id is not None else settings.WHATSAPP_PHONE_NUMBER_ID
        self.business_account_id = (
            business_account_id if business_account_id is not None else settings.WHATSAPP_BUSINESS_ACCOUNT_ID
        )
        self.access_token = access_token if access_token is not None else settings.WHATSAPP_ACCESS_TOKEN
        self.verify_token = verify_token if verify_token is not None else settings.WHATSAPP_VERIFY_TOKEN
        self.app_secret = app_secret if app_secret is not None else settings.WHATSAPP_APP_SECRET
        self.enabled = enabled if enabled is not None else settings.WHATSAPP_ENABLED
        self.api_version = api_version or settings.WHATSAPP_API_VERSION or "v21.0"
        self.max_retries = max_retries

    @classmethod
    def for_clinic(cls, db: Session, clinic_id: Optional[UUID] = None) -> "WhatsAppCloudAPIService":
        cfg = None
        if clinic_id:
            cfg = (
                db.query(WhatsAppAIConfig)
                .filter(WhatsAppAIConfig.clinic_id == clinic_id, WhatsAppAIConfig.is_deleted == False)
                .first()
            )
        if not cfg:
            return cls()
        raw_token = decrypt_secret(cfg.whatsapp_access_token_override)
        raw_secret = decrypt_secret(cfg.whatsapp_app_secret_override)
        return cls(
            phone_number_id=cfg.whatsapp_phone_number_id or settings.WHATSAPP_PHONE_NUMBER_ID,
            business_account_id=cfg.whatsapp_business_account_id or settings.WHATSAPP_BUSINESS_ACCOUNT_ID,
            access_token=raw_token or settings.WHATSAPP_ACCESS_TOKEN,
            verify_token=cfg.whatsapp_verify_token or settings.WHATSAPP_VERIFY_TOKEN,
            app_secret=raw_secret or settings.WHATSAPP_APP_SECRET,
            enabled=cfg.whatsapp_enabled and (settings.WHATSAPP_ENABLED or bool(raw_token)),
        )

    @staticmethod
    def normalize_phone(recipient_phone: str) -> str:
        digits = re.sub(r"\D", "", recipient_phone or "")
        if len(digits) == 10:
            digits = "91" + digits
        return digits

    @staticmethod
    def verify_webhook_signature(raw_body: bytes, signature_header: Optional[str], app_secret: str) -> bool:
        """Validates Meta X-Hub-Signature-256 HMAC SHA-256 webhook signature (fails closed when signature required)."""
        if not app_secret:
            # Fail closed unless explicitly disabled ONLY in automated test mode
            return (not settings.WHATSAPP_WEBHOOK_REQUIRE_SIGNATURE) and settings.ENVIRONMENT.lower() in ("test", "testing")
        if not signature_header or not signature_header.startswith("sha256="):
            return False
        expected = hmac.new(app_secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
        received = signature_header.split("sha256=", 1)[1].strip()
        return hmac.compare_digest(expected, received)

    def _is_configured(self) -> bool:
        return bool(self.enabled and self.phone_number_id and self.access_token)

    def _post_with_retry(self, url: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        if not self._is_configured():
            return {
                "success": False,
                "error": "WhatsApp Cloud API is disabled or missing credentials.",
                "mock": True,
                "payload": payload,
            }

        headers = {
            "Authorization": f"Bearer {self.access_token}",
            "Content-Type": "application/json",
        }
        last_err = None
        for attempt in range(self.max_retries):
            try:
                with httpx.Client(timeout=12.0) as client:
                    resp = client.post(url, json=payload, headers=headers)
                    if resp.status_code in (200, 201):
                        res_data = resp.json()
                        msg_id = (res_data.get("messages") or [{}])[0].get("id")
                        return {
                            "success": True,
                            "provider_message_id": msg_id,
                            "response": res_data,
                        }
                    last_err = f"HTTP {resp.status_code}: {resp.text}"
                    # Do not retry client 4xx validation errors unless rate limited (429)
                    if 400 <= resp.status_code < 500 and resp.status_code != 429:
                        return {
                            "success": False,
                            "error": last_err,
                            "http_code": resp.status_code,
                        }
            except Exception as exc:
                last_err = str(exc)

            if attempt < self.max_retries - 1:
                time.sleep(min(0.5 * (2**attempt), 4.0))

        return {
            "success": False,
            "error": last_err or "WhatsApp API request failed after retries",
            "offline": True,
        }

    def _messages_url(self) -> str:
        return f"https://graph.facebook.com/{self.api_version}/{self.phone_number_id}/messages"

    def send_text_message(self, to_phone: str, body: str, preview_url: bool = False) -> Dict[str, Any]:
        payload = {
            "messaging_product": "whatsapp",
            "recipient_type": "individual",
            "to": self.normalize_phone(to_phone),
            "type": "text",
            "text": {
                "preview_url": preview_url,
                "body": body[:4096],
            },
        }
        return self._post_with_retry(self._messages_url(), payload)

    def send_interactive_buttons(
        self,
        to_phone: str,
        body_text: str,
        buttons: List[Dict[str, str]],
        header_text: Optional[str] = None,
        footer_text: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Sends WhatsApp reply buttons (max 3 per Meta specification)."""
        formatted_buttons = [
            {
                "type": "reply",
                "reply": {
                    "id": str(btn["id"])[:256],
                    "title": str(btn["title"])[:20],
                },
            }
            for btn in buttons[:3]
        ]
        interactive: Dict[str, Any] = {
            "type": "button",
            "body": {"text": body_text[:1024]},
            "action": {"buttons": formatted_buttons},
        }
        if header_text:
            interactive["header"] = {"type": "text", "text": header_text[:60]}
        if footer_text:
            interactive["footer"] = {"text": footer_text[:60]}

        payload = {
            "messaging_product": "whatsapp",
            "recipient_type": "individual",
            "to": self.normalize_phone(to_phone),
            "type": "interactive",
            "interactive": interactive,
        }
        return self._post_with_retry(self._messages_url(), payload)

    def send_interactive_list(
        self,
        to_phone: str,
        body_text: str,
        button_label: str,
        sections: List[Dict[str, Any]],
        header_text: Optional[str] = None,
        footer_text: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Sends WhatsApp interactive list message (e.g., doctor or slot picker)."""
        clean_sections = []
        total_rows = 0
        for sec in sections[:10]:
            rows = []
            for row in sec.get("rows", []):
                if total_rows >= 10:
                    break
                row_obj: Dict[str, Any] = {
                    "id": str(row["id"])[:200],
                    "title": str(row["title"])[:24],
                }
                if row.get("description"):
                    row_obj["description"] = str(row["description"])[:72]
                rows.append(row_obj)
                total_rows += 1
            if rows:
                clean_sections.append({"title": str(sec.get("title", "Options"))[:24], "rows": rows})

        interactive: Dict[str, Any] = {
            "type": "list",
            "body": {"text": body_text[:1024]},
            "action": {
                "button": button_label[:20],
                "sections": clean_sections,
            },
        }
        if header_text:
            interactive["header"] = {"type": "text", "text": header_text[:60]}
        if footer_text:
            interactive["footer"] = {"text": footer_text[:60]}

        payload = {
            "messaging_product": "whatsapp",
            "recipient_type": "individual",
            "to": self.normalize_phone(to_phone),
            "type": "interactive",
            "interactive": interactive,
        }
        return self._post_with_retry(self._messages_url(), payload)

    def send_template_message(
        self,
        to_phone: str,
        template_name: str,
        language_code: str = "en",
        body_params: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        components = []
        if body_params:
            components.append(
                {
                    "type": "body",
                    "parameters": [{"type": "text", "text": str(p)} for p in body_params],
                }
            )
        template_obj: Dict[str, Any] = {
            "name": template_name,
            "language": {"code": language_code},
        }
        if components:
            template_obj["components"] = components

        payload = {
            "messaging_product": "whatsapp",
            "recipient_type": "individual",
            "to": self.normalize_phone(to_phone),
            "type": "template",
            "template": template_obj,
        }
        return self._post_with_retry(self._messages_url(), payload)

    def send_document_message(
        self,
        to_phone: str,
        document_ref: str,
        filename: str,
        caption: Optional[str] = None,
        is_media_id: bool = False,
    ) -> Dict[str, Any]:
        doc_obj: Dict[str, Any] = {"filename": filename}
        if is_media_id:
            doc_obj["id"] = document_ref
        else:
            doc_obj["link"] = document_ref
        if caption:
            doc_obj["caption"] = caption[:1024]

        payload = {
            "messaging_product": "whatsapp",
            "recipient_type": "individual",
            "to": self.normalize_phone(to_phone),
            "type": "document",
            "document": doc_obj,
        }
        return self._post_with_retry(self._messages_url(), payload)

    def upload_media(self, file_path: str, mime_type: Optional[str] = None) -> Dict[str, Any]:
        if not self._is_configured():
            return {"success": False, "error": "WhatsApp API not configured"}
        if not os.path.exists(file_path):
            return {"success": False, "error": "Media file does not exist"}

        detected_mime = mime_type or mimetypes.guess_type(file_path)[0] or "application/pdf"
        url = f"https://graph.facebook.com/{self.api_version}/{self.phone_number_id}/media"
        headers = {"Authorization": f"Bearer {self.access_token}"}
        try:
            with open(file_path, "rb") as f:
                files = {"file": (os.path.basename(file_path), f, detected_mime)}
                data = {"messaging_product": "whatsapp", "type": detected_mime}
                with httpx.Client(timeout=20.0) as client:
                    resp = client.post(url, headers=headers, data=data, files=files)
                    if resp.status_code in (200, 201):
                        res_data = resp.json()
                        return {"success": True, "media_id": res_data.get("id"), "response": res_data}
                    return {"success": False, "error": f"HTTP {resp.status_code}: {resp.text}"}
        except Exception as exc:
            return {"success": False, "error": str(exc)}

    def test_connection(self) -> Dict[str, Any]:
        if not self.phone_number_id or not self.access_token:
            return {
                "connected": False,
                "status": "NOT_CONFIGURED",
                "message": "Phone Number ID or Access Token missing.",
            }
        url = f"https://graph.facebook.com/{self.api_version}/{self.phone_number_id}"
        headers = {"Authorization": f"Bearer {self.access_token}"}
        try:
            with httpx.Client(timeout=8.0) as client:
                resp = client.get(url, headers=headers, params={"fields": "id,display_phone_number,verified_name"})
                if resp.status_code == 200:
                    data = resp.json()
                    return {
                        "connected": True,
                        "status": "CONNECTED",
                        "display_phone_number": data.get("display_phone_number"),
                        "verified_name": data.get("verified_name"),
                        "message": "Connected cleanly to Meta WhatsApp Cloud API.",
                    }
                err_msg = f"Meta API returned HTTP {resp.status_code}"
                try:
                    meta_err = (resp.json().get("error") or {}).get("message")
                    if meta_err:
                        err_msg = f"HTTP {resp.status_code}: {meta_err}"
                except Exception:
                    pass
                return {
                    "connected": False,
                    "status": "ERROR",
                    "http_code": resp.status_code,
                    "message": err_msg,
                }
        except Exception as exc:
            return {
                "connected": False,
                "status": "OFFLINE",
                "message": f"Network unreachable ({str(exc)}) — operating in offline queue mode.",
            }
