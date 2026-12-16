from typing import Dict, Any
from app.services.whatsapp_ai.whatsapp_cloud_api_service import WhatsAppCloudAPIService


def send_whatsapp_message(
    recipient_phone: str,
    message_text: str,
) -> Dict[str, Any]:
    """
    Backward-compatible helper delegating to WhatsAppCloudAPIService.
    """
    svc = WhatsAppCloudAPIService()
    return svc.send_text_message(recipient_phone, message_text)
