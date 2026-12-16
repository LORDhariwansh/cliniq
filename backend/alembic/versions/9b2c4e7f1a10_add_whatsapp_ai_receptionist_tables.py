"""add whatsapp ai receptionist tables and clinic faq fields

Revision ID: 9b2c4e7f1a10
Revises: 00764367eddc
Create Date: 2026-12-05 11:46:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect


# revision identifiers, used by Alembic.
revision: str = '9b2c4e7f1a10'
down_revision: Union[str, None] = '00764367eddc'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _table_exists(table_name: str) -> bool:
    bind = op.get_bind()
    return table_name in inspect(bind).get_table_names()


def _column_exists(table_name: str, column_name: str) -> bool:
    bind = op.get_bind()
    cols = [c["name"] for c in inspect(bind).get_columns(table_name)]
    return column_name in cols


def upgrade() -> None:
    # 1. Extend clinic_settings with FAQ / operations fields
    if not _column_exists("clinic_settings", "google_maps_url"):
        op.add_column("clinic_settings", sa.Column("google_maps_url", sa.String(length=500), nullable=True))
    if not _column_exists("clinic_settings", "emergency_contact"):
        op.add_column("clinic_settings", sa.Column("emergency_contact", sa.String(length=50), nullable=True))
    if not _column_exists("clinic_settings", "emergency_instructions"):
        op.add_column("clinic_settings", sa.Column("emergency_instructions", sa.Text(), nullable=True))
    if not _column_exists("clinic_settings", "parking_info"):
        op.add_column("clinic_settings", sa.Column("parking_info", sa.String(length=255), nullable=True))
    if not _column_exists("clinic_settings", "home_consultation_available"):
        op.add_column(
            "clinic_settings",
            sa.Column("home_consultation_available", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        )
    if not _column_exists("clinic_settings", "lab_test_info"):
        op.add_column("clinic_settings", sa.Column("lab_test_info", sa.Text(), nullable=True))
    if not _column_exists("clinic_settings", "departments"):
        op.add_column("clinic_settings", sa.Column("departments", sa.JSON(), nullable=True))

    # 2. Extend doctors with department
    if not _column_exists("doctors", "department"):
        op.add_column(
            "doctors",
            sa.Column("department", sa.String(length=100), server_default="Dermatology", nullable=False),
        )

    # 3. Extend notification_jobs for appointment-linked scheduled/deduplicated reminders
    op.alter_column("notification_jobs", "patient_id", existing_type=sa.UUID(), nullable=True)
    if not _column_exists("notification_jobs", "appointment_id"):
        op.add_column("notification_jobs", sa.Column("appointment_id", sa.UUID(), nullable=True))
        op.create_foreign_key(
            "fk_notification_jobs_appointment_id",
            "notification_jobs",
            "appointments",
            ["appointment_id"],
            ["id"],
            ondelete="SET NULL",
        )
        op.create_index("ix_notification_jobs_appointment_id", "notification_jobs", ["appointment_id"], unique=False)
    if not _column_exists("notification_jobs", "scheduled_for"):
        op.add_column("notification_jobs", sa.Column("scheduled_for", sa.DateTime(timezone=True), nullable=True))
        op.create_index("ix_notification_jobs_scheduled_for", "notification_jobs", ["scheduled_for"], unique=False)
    if not _column_exists("notification_jobs", "dedup_key"):
        op.add_column("notification_jobs", sa.Column("dedup_key", sa.String(length=150), nullable=True))
        op.create_index("ix_notification_jobs_dedup_key", "notification_jobs", ["dedup_key"], unique=True)

    # 4. Create whatsapp_contacts
    if not _table_exists("whatsapp_contacts"):
        op.create_table(
            "whatsapp_contacts",
            sa.Column("clinic_id", sa.UUID(), nullable=False),
            sa.Column("patient_id", sa.UUID(), nullable=True),
            sa.Column("phone_number", sa.String(length=50), nullable=False),
            sa.Column("whatsapp_name", sa.String(length=255), nullable=True),
            sa.Column("consent_status", sa.String(length=30), nullable=False),
            sa.Column("preferred_language", sa.String(length=20), nullable=False),
            sa.Column("last_inbound_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("id", sa.UUID(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
            sa.Column("is_deleted", sa.Boolean(), nullable=False),
            sa.ForeignKeyConstraint(["clinic_id"], ["clinics.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["patient_id"], ["patients.id"], ondelete="SET NULL"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("clinic_id", "phone_number", name="uq_wa_contact_clinic_phone"),
        )
        op.create_index("ix_whatsapp_contacts_clinic_id", "whatsapp_contacts", ["clinic_id"], unique=False)
        op.create_index("ix_whatsapp_contacts_patient_id", "whatsapp_contacts", ["patient_id"], unique=False)
        op.create_index("ix_whatsapp_contacts_phone_number", "whatsapp_contacts", ["phone_number"], unique=False)
        op.create_index("ix_whatsapp_contacts_id", "whatsapp_contacts", ["id"], unique=False)
        op.create_index("ix_whatsapp_contacts_is_deleted", "whatsapp_contacts", ["is_deleted"], unique=False)

    # 5. Create whatsapp_conversations
    if not _table_exists("whatsapp_conversations"):
        op.create_table(
            "whatsapp_conversations",
            sa.Column("clinic_id", sa.UUID(), nullable=False),
            sa.Column("contact_id", sa.UUID(), nullable=False),
            sa.Column("status", sa.String(length=30), nullable=False),
            sa.Column("assigned_to", sa.UUID(), nullable=True),
            sa.Column("ai_enabled", sa.Boolean(), nullable=False),
            sa.Column("handover_reason", sa.String(length=255), nullable=True),
            sa.Column("current_intent", sa.String(length=50), nullable=True),
            sa.Column("conversation_state", sa.JSON(), nullable=False),
            sa.Column("last_interaction_id", sa.String(length=255), nullable=True),
            sa.Column("unread_count", sa.Integer(), nullable=False),
            sa.Column("last_message_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("id", sa.UUID(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
            sa.Column("is_deleted", sa.Boolean(), nullable=False),
            sa.ForeignKeyConstraint(["assigned_to"], ["users.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["clinic_id"], ["clinics.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["contact_id"], ["whatsapp_contacts.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
        )
        op.create_index("ix_whatsapp_conversations_clinic_id", "whatsapp_conversations", ["clinic_id"], unique=False)
        op.create_index("ix_whatsapp_conversations_contact_id", "whatsapp_conversations", ["contact_id"], unique=False)
        op.create_index("ix_whatsapp_conversations_status", "whatsapp_conversations", ["status"], unique=False)
        op.create_index("ix_whatsapp_conversations_assigned_to", "whatsapp_conversations", ["assigned_to"], unique=False)
        op.create_index("ix_whatsapp_conversations_last_message_at", "whatsapp_conversations", ["last_message_at"], unique=False)
        op.create_index("ix_whatsapp_conversations_id", "whatsapp_conversations", ["id"], unique=False)
        op.create_index("ix_whatsapp_conversations_is_deleted", "whatsapp_conversations", ["is_deleted"], unique=False)

    # 6. Create whatsapp_messages
    if not _table_exists("whatsapp_messages"):
        op.create_table(
            "whatsapp_messages",
            sa.Column("clinic_id", sa.UUID(), nullable=False),
            sa.Column("conversation_id", sa.UUID(), nullable=False),
            sa.Column("whatsapp_message_id", sa.String(length=150), nullable=True),
            sa.Column("direction", sa.String(length=20), nullable=False),
            sa.Column("sender_type", sa.String(length=20), nullable=False),
            sa.Column("message_type", sa.String(length=30), nullable=False),
            sa.Column("message_content", sa.Text(), nullable=False),
            sa.Column("structured_payload", sa.JSON(), nullable=False),
            sa.Column("media_url", sa.String(length=500), nullable=True),
            sa.Column("delivery_status", sa.String(length=30), nullable=False),
            sa.Column("error_message", sa.Text(), nullable=True),
            sa.Column("id", sa.UUID(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
            sa.Column("is_deleted", sa.Boolean(), nullable=False),
            sa.ForeignKeyConstraint(["clinic_id"], ["clinics.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["conversation_id"], ["whatsapp_conversations.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
        )
        op.create_index("ix_whatsapp_messages_clinic_id", "whatsapp_messages", ["clinic_id"], unique=False)
        op.create_index("ix_whatsapp_messages_conversation_id", "whatsapp_messages", ["conversation_id"], unique=False)
        op.create_index("ix_whatsapp_messages_whatsapp_message_id", "whatsapp_messages", ["whatsapp_message_id"], unique=True)
        op.create_index("ix_whatsapp_messages_delivery_status", "whatsapp_messages", ["delivery_status"], unique=False)
        op.create_index("ix_whatsapp_messages_id", "whatsapp_messages", ["id"], unique=False)
        op.create_index("ix_whatsapp_messages_is_deleted", "whatsapp_messages", ["is_deleted"], unique=False)

    # 7. Create whatsapp_faqs
    if not _table_exists("whatsapp_faqs"):
        op.create_table(
            "whatsapp_faqs",
            sa.Column("clinic_id", sa.UUID(), nullable=False),
            sa.Column("question", sa.Text(), nullable=False),
            sa.Column("answer", sa.Text(), nullable=False),
            sa.Column("category", sa.String(length=50), nullable=False),
            sa.Column("keywords", sa.JSON(), nullable=False),
            sa.Column("language", sa.String(length=20), nullable=False),
            sa.Column("is_active", sa.Boolean(), nullable=False),
            sa.Column("id", sa.UUID(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
            sa.Column("is_deleted", sa.Boolean(), nullable=False),
            sa.ForeignKeyConstraint(["clinic_id"], ["clinics.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
        )
        op.create_index("ix_whatsapp_faqs_clinic_id", "whatsapp_faqs", ["clinic_id"], unique=False)
        op.create_index("ix_whatsapp_faqs_category", "whatsapp_faqs", ["category"], unique=False)
        op.create_index("ix_whatsapp_faqs_is_active", "whatsapp_faqs", ["is_active"], unique=False)
        op.create_index("ix_whatsapp_faqs_id", "whatsapp_faqs", ["id"], unique=False)
        op.create_index("ix_whatsapp_faqs_is_deleted", "whatsapp_faqs", ["is_deleted"], unique=False)

    # 8. Create whatsapp_message_templates
    if not _table_exists("whatsapp_message_templates"):
        op.create_table(
            "whatsapp_message_templates",
            sa.Column("clinic_id", sa.UUID(), nullable=False),
            sa.Column("template_name", sa.String(length=100), nullable=False),
            sa.Column("template_type", sa.String(length=50), nullable=False),
            sa.Column("language", sa.String(length=20), nullable=False),
            sa.Column("template_content", sa.Text(), nullable=False),
            sa.Column("variables", sa.JSON(), nullable=False),
            sa.Column("is_active", sa.Boolean(), nullable=False),
            sa.Column("id", sa.UUID(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
            sa.Column("is_deleted", sa.Boolean(), nullable=False),
            sa.ForeignKeyConstraint(["clinic_id"], ["clinics.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
            sa.UniqueConstraint("clinic_id", "template_name", name="uq_wa_msg_tmpl_clinic_name"),
        )
        op.create_index("ix_whatsapp_message_templates_clinic_id", "whatsapp_message_templates", ["clinic_id"], unique=False)
        op.create_index("ix_whatsapp_message_templates_template_name", "whatsapp_message_templates", ["template_name"], unique=False)
        op.create_index("ix_whatsapp_message_templates_template_type", "whatsapp_message_templates", ["template_type"], unique=False)
        op.create_index("ix_whatsapp_message_templates_id", "whatsapp_message_templates", ["id"], unique=False)
        op.create_index("ix_whatsapp_message_templates_is_deleted", "whatsapp_message_templates", ["is_deleted"], unique=False)

    # 9. Create whatsapp_webhook_events
    if not _table_exists("whatsapp_webhook_events"):
        op.create_table(
            "whatsapp_webhook_events",
            sa.Column("clinic_id", sa.UUID(), nullable=True),
            sa.Column("event_id", sa.String(length=200), nullable=False),
            sa.Column("event_type", sa.String(length=50), nullable=False),
            sa.Column("processing_status", sa.String(length=30), nullable=False),
            sa.Column("payload", sa.JSON(), nullable=False),
            sa.Column("error_message", sa.Text(), nullable=True),
            sa.Column("id", sa.UUID(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
            sa.Column("is_deleted", sa.Boolean(), nullable=False),
            sa.ForeignKeyConstraint(["clinic_id"], ["clinics.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
        )
        op.create_index("ix_whatsapp_webhook_events_clinic_id", "whatsapp_webhook_events", ["clinic_id"], unique=False)
        op.create_index("ix_whatsapp_webhook_events_event_id", "whatsapp_webhook_events", ["event_id"], unique=True)
        op.create_index("ix_whatsapp_webhook_events_id", "whatsapp_webhook_events", ["id"], unique=False)
        op.create_index("ix_whatsapp_webhook_events_is_deleted", "whatsapp_webhook_events", ["is_deleted"], unique=False)

    # 10. Create whatsapp_ai_configs
    if not _table_exists("whatsapp_ai_configs"):
        op.create_table(
            "whatsapp_ai_configs",
            sa.Column("clinic_id", sa.UUID(), nullable=False),
            sa.Column("ai_enabled", sa.Boolean(), nullable=False),
            sa.Column("gemini_model", sa.String(length=100), nullable=False),
            sa.Column("gemini_api_key_override", sa.Text(), nullable=True),
            sa.Column("system_instructions", sa.Text(), nullable=True),
            sa.Column("supported_languages", sa.JSON(), nullable=False),
            sa.Column("temperature", sa.Float(), nullable=False),
            sa.Column("max_history_turns", sa.Integer(), nullable=False),
            sa.Column("auto_handover_on_unknown", sa.Boolean(), nullable=False),
            sa.Column("unknown_threshold", sa.Integer(), nullable=False),
            sa.Column("require_otp_for_cancel_reschedule", sa.Boolean(), nullable=False),
            sa.Column("reminder_24h_enabled", sa.Boolean(), nullable=False),
            sa.Column("reminder_2h_enabled", sa.Boolean(), nullable=False),
            sa.Column("followup_reminder_enabled", sa.Boolean(), nullable=False),
            sa.Column("advance_booking_days", sa.Integer(), nullable=False),
            sa.Column("cancellation_cutoff_hours", sa.Integer(), nullable=False),
            sa.Column("whatsapp_enabled", sa.Boolean(), nullable=False),
            sa.Column("whatsapp_phone_number_id", sa.String(length=100), nullable=True),
            sa.Column("whatsapp_business_account_id", sa.String(length=100), nullable=True),
            sa.Column("whatsapp_verify_token", sa.String(length=150), nullable=True),
            sa.Column("whatsapp_access_token_override", sa.Text(), nullable=True),
            sa.Column("whatsapp_app_secret_override", sa.Text(), nullable=True),
            sa.Column("id", sa.UUID(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
            sa.Column("is_deleted", sa.Boolean(), nullable=False),
            sa.ForeignKeyConstraint(["clinic_id"], ["clinics.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
        )
        op.create_index("ix_whatsapp_ai_configs_clinic_id", "whatsapp_ai_configs", ["clinic_id"], unique=True)
        op.create_index("ix_whatsapp_ai_configs_id", "whatsapp_ai_configs", ["id"], unique=False)
        op.create_index("ix_whatsapp_ai_configs_is_deleted", "whatsapp_ai_configs", ["is_deleted"], unique=False)

    # 11. Create patient_otps
    if not _table_exists("patient_otps"):
        op.create_table(
            "patient_otps",
            sa.Column("clinic_id", sa.UUID(), nullable=False),
            sa.Column("phone_number", sa.String(length=50), nullable=False),
            sa.Column("otp_hash", sa.String(length=255), nullable=False),
            sa.Column("purpose", sa.String(length=50), nullable=False),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("attempts", sa.Integer(), nullable=False),
            sa.Column("is_used", sa.Boolean(), nullable=False),
            sa.Column("verified_at", sa.DateTime(timezone=True), nullable=True),
            sa.Column("id", sa.UUID(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
            sa.Column("is_deleted", sa.Boolean(), nullable=False),
            sa.ForeignKeyConstraint(["clinic_id"], ["clinics.id"], ondelete="CASCADE"),
            sa.PrimaryKeyConstraint("id"),
        )
        op.create_index("ix_patient_otps_clinic_id", "patient_otps", ["clinic_id"], unique=False)
        op.create_index("ix_patient_otps_phone_number", "patient_otps", ["phone_number"], unique=False)
        op.create_index("ix_patient_otps_id", "patient_otps", ["id"], unique=False)
        op.create_index("ix_patient_otps_is_deleted", "patient_otps", ["is_deleted"], unique=False)


def downgrade() -> None:
    op.drop_table("patient_otps")
    op.drop_table("whatsapp_ai_configs")
    op.drop_table("whatsapp_webhook_events")
    op.drop_table("whatsapp_message_templates")
    op.drop_table("whatsapp_faqs")
    op.drop_table("whatsapp_messages")
    op.drop_table("whatsapp_conversations")
    op.drop_table("whatsapp_contacts")

    op.drop_index("ix_notification_jobs_dedup_key", table_name="notification_jobs")
    op.drop_column("notification_jobs", "dedup_key")
    op.drop_index("ix_notification_jobs_scheduled_for", table_name="notification_jobs")
    op.drop_column("notification_jobs", "scheduled_for")
    op.drop_index("ix_notification_jobs_appointment_id", table_name="notification_jobs")
    op.drop_constraint("fk_notification_jobs_appointment_id", "notification_jobs", type_="foreignkey")
    op.drop_column("notification_jobs", "appointment_id")

    op.drop_column("doctors", "department")
    op.drop_column("clinic_settings", "departments")
    op.drop_column("clinic_settings", "lab_test_info")
    op.drop_column("clinic_settings", "home_consultation_available")
    op.drop_column("clinic_settings", "parking_info")
    op.drop_column("clinic_settings", "emergency_instructions")
    op.drop_column("clinic_settings", "emergency_contact")
    op.drop_column("clinic_settings", "google_maps_url")
