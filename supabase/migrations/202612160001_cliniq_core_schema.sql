-- ============================================================================
-- CLINIQ Migration 0001: Core Multi-Tenant Clinic & Clinical EMR Schema
-- Preserves all 54 SQLAlchemy tables with Supabase Auth mapping, storage paths,
-- strict UUID defaults, concurrency-safe indexes, and immutable audit triggers.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE IF NOT EXISTS clinics (
	name VARCHAR(255) NOT NULL, 
	code VARCHAR(50) NOT NULL, 
	phone VARCHAR(50), 
	email VARCHAR(255), 
	address TEXT, 
	city VARCHAR(100), 
	state VARCHAR(100), 
	postal_code VARCHAR(20), 
	tax_id VARCHAR(50), 
	logo_url VARCHAR(500), 
	is_active BOOLEAN DEFAULT true NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS permissions (
	code VARCHAR(100) NOT NULL, 
	name VARCHAR(100) NOT NULL, 
	category VARCHAR(50) NOT NULL, 
	description VARCHAR(255), 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS revoked_tokens (
	token_jti VARCHAR(255) NOT NULL, 
	user_type VARCHAR(30) NOT NULL, 
	expires_at TIMESTAMP WITH TIME ZONE, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS vendor_users (
	username VARCHAR(100) NOT NULL, 
	email VARCHAR(255) NOT NULL, 
	full_name VARCHAR(255) NOT NULL, 
	phone VARCHAR(50), 
	role VARCHAR(50) NOT NULL, 
	auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
	hashed_password VARCHAR(255), 
	is_active BOOLEAN DEFAULT true NOT NULL, 
	last_login_at TIMESTAMP WITH TIME ZONE, 
	failed_login_attempts INTEGER DEFAULT 0 NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS backup_records (
	clinic_id UUID NOT NULL, 
	backup_file VARCHAR(500) NOT NULL, 
	file_size_bytes BIGINT NOT NULL, 
	checksum VARCHAR(128), 
	status VARCHAR(50) NOT NULL, 
	details TEXT, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS clinic_holidays (
	clinic_id UUID NOT NULL, 
	holiday_date DATE NOT NULL, 
	name VARCHAR(100) NOT NULL, 
	description TEXT, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS clinic_installations (
	clinic_id UUID NOT NULL, 
	installation_id VARCHAR(100) NOT NULL, 
	machine_name VARCHAR(100), 
	app_version VARCHAR(50) NOT NULL, 
	os_version VARCHAR(100) NOT NULL, 
	database_engine VARCHAR(50) NOT NULL, 
	status VARCHAR(50) NOT NULL, 
	last_heartbeat_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	database_status VARCHAR(50) NOT NULL, 
	backup_status VARCHAR(50) NOT NULL, 
	last_backup_at TIMESTAMP WITH TIME ZONE, 
	integration_status VARCHAR(50) NOT NULL, 
	license_type VARCHAR(50) NOT NULL, 
	license_key VARCHAR(100), 
	license_expires_at TIMESTAMP WITH TIME ZONE, 
	is_active BOOLEAN DEFAULT true NOT NULL, 
	notes TEXT, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS clinic_settings (
	clinic_id UUID NOT NULL, 
	currency VARCHAR(10) NOT NULL, 
	currency_symbol VARCHAR(5) NOT NULL, 
	timezone VARCHAR(50) NOT NULL, 
	default_consultation_fee FLOAT NOT NULL, 
	default_follow_up_fee FLOAT NOT NULL, 
	default_appointment_duration INTEGER NOT NULL, 
	working_hours JSON, 
	weekly_holidays JSON, 
	invoice_prefix VARCHAR(20) NOT NULL, 
	patient_id_prefix VARCHAR(20) NOT NULL, 
	prescription_prefix VARCHAR(20) NOT NULL, 
	receipt_prefix VARCHAR(20) NOT NULL, 
	default_tax_rate FLOAT NOT NULL, 
	prescription_footer TEXT, 
	invoice_footer TEXT, 
	payment_methods JSON, 
	print_format VARCHAR(20) NOT NULL, 
	google_maps_url VARCHAR(500), 
	emergency_contact VARCHAR(50), 
	emergency_instructions TEXT, 
	parking_info VARCHAR(255), 
	home_consultation_available BOOLEAN DEFAULT 'false' NOT NULL, 
	lab_test_info TEXT, 
	departments JSON, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS medicines (
	clinic_id UUID NOT NULL, 
	name VARCHAR(255) NOT NULL, 
	brand_name VARCHAR(255), 
	generic_name VARCHAR(255) NOT NULL, 
	category VARCHAR(100) NOT NULL, 
	dosage_form VARCHAR(50) NOT NULL, 
	strength VARCHAR(50), 
	hsn_code VARCHAR(50) NOT NULL, 
	gst_rate FLOAT NOT NULL, 
	reorder_level INTEGER NOT NULL, 
	is_active BOOLEAN DEFAULT true NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS patient_otps (
	clinic_id UUID NOT NULL, 
	phone_number VARCHAR(50) NOT NULL, 
	otp_hash VARCHAR(255) NOT NULL, 
	purpose VARCHAR(50) NOT NULL, 
	expires_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	attempts INTEGER NOT NULL, 
	is_used BOOLEAN DEFAULT false NOT NULL, 
	verified_at TIMESTAMP WITH TIME ZONE, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS procedure_catalogues (
	clinic_id UUID NOT NULL, 
	code VARCHAR(50) NOT NULL, 
	name VARCHAR(255) NOT NULL, 
	category VARCHAR(100) NOT NULL, 
	default_price FLOAT NOT NULL, 
	duration_minutes INTEGER NOT NULL, 
	body_area VARCHAR(100), 
	aftercare_instructions TEXT, 
	is_active BOOLEAN DEFAULT true NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS roles (
	clinic_id UUID NOT NULL, 
	name VARCHAR(50) NOT NULL, 
	description VARCHAR(255), 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS rooms (
	clinic_id UUID NOT NULL, 
	name VARCHAR(100) NOT NULL, 
	room_type VARCHAR(50) NOT NULL, 
	is_active BOOLEAN DEFAULT true NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS suppliers (
	clinic_id UUID NOT NULL, 
	name VARCHAR(255) NOT NULL, 
	contact_person VARCHAR(100), 
	phone VARCHAR(50) NOT NULL, 
	email VARCHAR(255), 
	gstin VARCHAR(50), 
	address TEXT, 
	city VARCHAR(100), 
	state VARCHAR(100), 
	is_active BOOLEAN DEFAULT true NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS support_tickets (
	ticket_number VARCHAR(50) NOT NULL, 
	clinic_id UUID NOT NULL, 
	title VARCHAR(255) NOT NULL, 
	issue_category VARCHAR(100) NOT NULL, 
	priority VARCHAR(50) NOT NULL, 
	status VARCHAR(50) NOT NULL, 
	description TEXT NOT NULL, 
	reported_by VARCHAR(100), 
	assigned_to_id UUID, 
	assigned_to_name VARCHAR(100), 
	resolution_notes TEXT, 
	resolved_at TIMESTAMP WITH TIME ZONE, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(assigned_to_id) REFERENCES vendor_users (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS treatment_packages (
	clinic_id UUID NOT NULL, 
	code VARCHAR(50) NOT NULL, 
	name VARCHAR(255) NOT NULL, 
	category VARCHAR(100) NOT NULL, 
	total_sessions INTEGER NOT NULL, 
	package_price FLOAT NOT NULL, 
	validity_months INTEGER NOT NULL, 
	description TEXT, 
	is_active BOOLEAN DEFAULT true NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS users (
	clinic_id UUID NOT NULL, 
	username VARCHAR(100) NOT NULL, 
	email VARCHAR(255), 
	full_name VARCHAR(255) NOT NULL, 
	phone VARCHAR(50), 
	auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
	hashed_password VARCHAR(255), 
	quick_pin_hash VARCHAR(255), 
	is_active BOOLEAN DEFAULT true NOT NULL, 
	is_superuser BOOLEAN DEFAULT false NOT NULL, 
	last_login_at TIMESTAMP WITH TIME ZONE, 
	failed_login_attempts INTEGER DEFAULT 0 NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS whatsapp_ai_configs (
	clinic_id UUID NOT NULL, 
	ai_enabled BOOLEAN DEFAULT true NOT NULL, 
	gemini_model VARCHAR(100) NOT NULL, 
	gemini_api_key_override TEXT, 
	system_instructions TEXT, 
	supported_languages JSON NOT NULL, 
	temperature FLOAT NOT NULL, 
	max_history_turns INTEGER NOT NULL, 
	auto_handover_on_unknown BOOLEAN DEFAULT true NOT NULL, 
	unknown_threshold INTEGER DEFAULT 2 NOT NULL, 
	require_otp_for_cancel_reschedule BOOLEAN DEFAULT true NOT NULL, 
	reminder_24h_enabled BOOLEAN DEFAULT true NOT NULL, 
	reminder_2h_enabled BOOLEAN DEFAULT true NOT NULL, 
	followup_reminder_enabled BOOLEAN DEFAULT true NOT NULL, 
	advance_booking_days INTEGER DEFAULT 30 NOT NULL, 
	cancellation_cutoff_hours INTEGER DEFAULT 2 NOT NULL, 
	whatsapp_enabled BOOLEAN DEFAULT false NOT NULL, 
	whatsapp_phone_number_id VARCHAR(100), 
	whatsapp_business_account_id VARCHAR(100), 
	whatsapp_verify_token VARCHAR(150), 
	whatsapp_access_token_override TEXT, 
	whatsapp_app_secret_override TEXT, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS whatsapp_faqs (
	clinic_id UUID NOT NULL, 
	question TEXT NOT NULL, 
	answer TEXT NOT NULL, 
	category VARCHAR(50) NOT NULL, 
	keywords JSON NOT NULL, 
	language VARCHAR(20) NOT NULL, 
	is_active BOOLEAN DEFAULT true NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS whatsapp_message_templates (
	clinic_id UUID NOT NULL, 
	template_name VARCHAR(100) NOT NULL, 
	template_type VARCHAR(50) NOT NULL, 
	language VARCHAR(20) NOT NULL, 
	template_content TEXT NOT NULL, 
	variables JSON NOT NULL, 
	is_active BOOLEAN DEFAULT true NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT uq_wa_msg_tmpl_clinic_name UNIQUE (clinic_id, template_name), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS whatsapp_templates (
	clinic_id UUID NOT NULL, 
	template_name VARCHAR(100) NOT NULL, 
	category VARCHAR(50) NOT NULL, 
	language VARCHAR(20) NOT NULL, 
	body_text TEXT NOT NULL, 
	header_type VARCHAR(20), 
	status VARCHAR(20) NOT NULL, 
	is_active BOOLEAN DEFAULT true NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS whatsapp_webhook_events (
	clinic_id UUID, 
	event_id VARCHAR(200) NOT NULL, 
	event_type VARCHAR(50) NOT NULL, 
	processing_status VARCHAR(30) NOT NULL, 
	payload JSON NOT NULL, 
	error_message TEXT, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS audit_logs (
	clinic_id UUID NOT NULL, 
	user_id UUID, 
	action VARCHAR(50) NOT NULL, 
	entity_type VARCHAR(50) NOT NULL, 
	entity_id VARCHAR(100), 
	details TEXT, 
	old_values JSON, 
	new_values JSON, 
	ip_address VARCHAR(50), 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS doctors (
	clinic_id UUID NOT NULL, 
	user_id UUID, 
	full_name VARCHAR(255) NOT NULL, 
	qualification VARCHAR(255) NOT NULL, 
	specialization VARCHAR(255) NOT NULL, 
	department VARCHAR(100) DEFAULT 'Dermatology' NOT NULL, 
	registration_number VARCHAR(100) NOT NULL, 
	phone VARCHAR(50), 
	email VARCHAR(255), 
	consultation_fee FLOAT NOT NULL, 
	appointment_duration INTEGER NOT NULL, 
	signature_image_url VARCHAR(500), 
	is_active BOOLEAN DEFAULT true NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	UNIQUE (user_id), 
	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS inventory_batches (
	clinic_id UUID NOT NULL, 
	medicine_id UUID NOT NULL, 
	supplier_id UUID, 
	batch_number VARCHAR(100) NOT NULL, 
	manufacturing_date DATE, 
	expiry_date DATE NOT NULL, 
	mrp FLOAT NOT NULL, 
	purchase_rate FLOAT NOT NULL, 
	current_stock INTEGER NOT NULL, 
	unit_measure VARCHAR(50) NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(medicine_id) REFERENCES medicines (id) ON DELETE CASCADE, 
	FOREIGN KEY(supplier_id) REFERENCES suppliers (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS login_sessions (
	user_id UUID NOT NULL, 
	token_jti VARCHAR(255) NOT NULL, 
	ip_address VARCHAR(50), 
	user_agent VARCHAR(255), 
	expires_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	is_revoked BOOLEAN DEFAULT false NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS remote_support_sessions (
	session_code VARCHAR(50) NOT NULL, 
	clinic_id UUID NOT NULL, 
	ticket_id UUID, 
	vendor_user_id UUID NOT NULL, 
	reason VARCHAR(255) NOT NULL, 
	authorized_by_clinic_user VARCHAR(100) NOT NULL, 
	access_type VARCHAR(50) NOT NULL, 
	is_active BOOLEAN DEFAULT true NOT NULL, 
	expires_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	closed_at TIMESTAMP WITH TIME ZONE, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(ticket_id) REFERENCES support_tickets (id) ON DELETE SET NULL, 
	FOREIGN KEY(vendor_user_id) REFERENCES vendor_users (id)
);

CREATE TABLE IF NOT EXISTS role_permissions (
	role_id UUID NOT NULL, 
	permission_id UUID NOT NULL, 
	PRIMARY KEY (role_id, permission_id), 
	FOREIGN KEY(role_id) REFERENCES roles (id) ON DELETE CASCADE, 
	FOREIGN KEY(permission_id) REFERENCES permissions (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_roles (
	user_id UUID NOT NULL, 
	role_id UUID NOT NULL, 
	PRIMARY KEY (user_id, role_id), 
	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE, 
	FOREIGN KEY(role_id) REFERENCES roles (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS doctor_schedules (
	clinic_id UUID NOT NULL, 
	doctor_id UUID NOT NULL, 
	day_of_week VARCHAR(20) NOT NULL, 
	start_time TIME WITHOUT TIME ZONE NOT NULL, 
	end_time TIME WITHOUT TIME ZONE NOT NULL, 
	slot_duration INTEGER NOT NULL, 
	max_patients INTEGER NOT NULL, 
	is_active BOOLEAN DEFAULT true NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(doctor_id) REFERENCES doctors (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS patients (
	clinic_id UUID NOT NULL, 
	patient_id VARCHAR(50) NOT NULL, 
	first_name VARCHAR(100) NOT NULL, 
	last_name VARCHAR(100) NOT NULL, 
	full_name VARCHAR(255) NOT NULL, 
	date_of_birth DATE, 
	age INTEGER, 
	gender VARCHAR(20) NOT NULL, 
	phone VARCHAR(50) NOT NULL, 
	alternate_phone VARCHAR(50), 
	email VARCHAR(255), 
	address TEXT, 
	city VARCHAR(100), 
	state VARCHAR(100), 
	postal_code VARCHAR(20), 
	emergency_contact_name VARCHAR(100), 
	emergency_contact_phone VARCHAR(50), 
	blood_group VARCHAR(10), 
	referral_source VARCHAR(100) NOT NULL, 
	patient_category VARCHAR(50) NOT NULL, 
	assigned_doctor_id UUID, 
	general_notes TEXT, 
	status VARCHAR(20) NOT NULL, 
	merged_into_patient_id UUID, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(assigned_doctor_id) REFERENCES doctors (id) ON DELETE SET NULL, 
	FOREIGN KEY(merged_into_patient_id) REFERENCES patients (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS appointments (
	clinic_id UUID NOT NULL, 
	patient_id UUID NOT NULL, 
	doctor_id UUID NOT NULL, 
	room_id UUID, 
	appointment_number VARCHAR(50) NOT NULL, 
	appointment_date DATE NOT NULL, 
	start_time TIME WITHOUT TIME ZONE NOT NULL, 
	end_time TIME WITHOUT TIME ZONE NOT NULL, 
	duration_minutes INTEGER NOT NULL, 
	appointment_type VARCHAR(50) NOT NULL, 
	status VARCHAR(50) NOT NULL, 
	token_number INTEGER, 
	source VARCHAR(50) NOT NULL, 
	chief_complaint TEXT, 
	notes TEXT, 
	cancellation_reason TEXT, 
	is_override BOOLEAN DEFAULT false NOT NULL, 
	override_reason TEXT, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(patient_id) REFERENCES patients (id) ON DELETE CASCADE, 
	FOREIGN KEY(doctor_id) REFERENCES doctors (id) ON DELETE CASCADE, 
	FOREIGN KEY(room_id) REFERENCES rooms (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS patient_attachments (
	clinic_id UUID NOT NULL, 
	patient_id UUID NOT NULL, 
	encounter_id UUID, 
	file_name VARCHAR(255) NOT NULL, 
	file_path VARCHAR(500) DEFAULT '' NOT NULL,
	storage_bucket VARCHAR(100) DEFAULT 'cliniq-documents' NOT NULL,
	storage_path VARCHAR(600), 
	file_size_bytes BIGINT NOT NULL, 
	mime_type VARCHAR(100) NOT NULL, 
	category VARCHAR(50) NOT NULL, 
	notes TEXT, 
	is_consent_signed BOOLEAN DEFAULT false NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(patient_id) REFERENCES patients (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS patient_communication_consents (
	clinic_id UUID NOT NULL, 
	patient_id UUID NOT NULL, 
	whatsapp_opt_in BOOLEAN DEFAULT true NOT NULL, 
	sms_opt_in BOOLEAN DEFAULT true NOT NULL, 
	promotional_opt_in BOOLEAN DEFAULT false NOT NULL, 
	opt_in_timestamp TIMESTAMP WITHOUT TIME ZONE NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(patient_id) REFERENCES patients (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS patient_ledger (
	clinic_id UUID NOT NULL, 
	patient_id UUID NOT NULL, 
	entry_date DATE NOT NULL, 
	entry_type VARCHAR(50) NOT NULL, 
	reference_number VARCHAR(50) NOT NULL, 
	description VARCHAR(255), 
	debit FLOAT NOT NULL, 
	credit FLOAT NOT NULL, 
	running_balance FLOAT NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(patient_id) REFERENCES patients (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS patient_medical_histories (
	clinic_id UUID NOT NULL, 
	patient_id UUID NOT NULL, 
	fitzpatrick_type VARCHAR(10) NOT NULL, 
	skin_type VARCHAR(50) NOT NULL, 
	chief_complaint TEXT, 
	complaint_duration VARCHAR(100), 
	affected_body_areas JSON, 
	symptoms JSON, 
	hair_complaint TEXT, 
	nail_complaint TEXT, 
	past_dermatology_treatments TEXT, 
	current_medications TEXT, 
	known_allergies TEXT, 
	personal_family_history TEXT, 
	known_triggers TEXT, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(patient_id) REFERENCES patients (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS patient_packages (
	clinic_id UUID NOT NULL, 
	patient_id UUID NOT NULL, 
	package_id UUID NOT NULL, 
	package_number VARCHAR(50) NOT NULL, 
	purchase_date DATE NOT NULL, 
	expiry_date DATE NOT NULL, 
	total_sessions INTEGER NOT NULL, 
	completed_sessions INTEGER NOT NULL, 
	remaining_sessions INTEGER NOT NULL, 
	status VARCHAR(20) NOT NULL, 
	notes TEXT, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(patient_id) REFERENCES patients (id) ON DELETE CASCADE, 
	FOREIGN KEY(package_id) REFERENCES treatment_packages (id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS whatsapp_contacts (
	clinic_id UUID NOT NULL, 
	patient_id UUID, 
	phone_number VARCHAR(50) NOT NULL, 
	whatsapp_name VARCHAR(255), 
	consent_status VARCHAR(30) NOT NULL, 
	preferred_language VARCHAR(20) NOT NULL, 
	last_inbound_at TIMESTAMP WITH TIME ZONE, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	CONSTRAINT uq_wa_contact_clinic_phone UNIQUE (clinic_id, phone_number), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(patient_id) REFERENCES patients (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS encounters (
	clinic_id UUID NOT NULL, 
	patient_id UUID NOT NULL, 
	doctor_id UUID NOT NULL, 
	appointment_id UUID, 
	encounter_date DATE NOT NULL, 
	encounter_type VARCHAR(50) NOT NULL, 
	chief_complaint TEXT, 
	hpi TEXT, 
	duration VARCHAR(100), 
	symptoms JSON, 
	past_treatments TEXT, 
	current_medications TEXT, 
	relevant_medical_history TEXT, 
	allergies TEXT, 
	assessment TEXT, 
	treatment_plan TEXT, 
	follow_up_instructions TEXT, 
	follow_up_date DATE, 
	doctor_notes TEXT, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(patient_id) REFERENCES patients (id) ON DELETE CASCADE, 
	FOREIGN KEY(doctor_id) REFERENCES doctors (id) ON DELETE CASCADE, 
	FOREIGN KEY(appointment_id) REFERENCES appointments (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS notification_jobs (
	clinic_id UUID NOT NULL, 
	patient_id UUID, 
	appointment_id UUID, 
	channel VARCHAR(20) NOT NULL, 
	event_type VARCHAR(50) NOT NULL, 
	recipient_phone VARCHAR(50) NOT NULL, 
	template_name VARCHAR(100) NOT NULL, 
	template_params JSON, 
	rendered_message TEXT, 
	status VARCHAR(20) NOT NULL, 
	retry_count INTEGER DEFAULT 0 NOT NULL, 
	max_retries INTEGER DEFAULT 3 NOT NULL, 
	last_error TEXT, 
	provider_message_id VARCHAR(100), 
	scheduled_for TIMESTAMP WITH TIME ZONE, 
	dedup_key VARCHAR(150), 
	sent_at TIMESTAMP WITHOUT TIME ZONE, 
	delivered_at TIMESTAMP WITHOUT TIME ZONE, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(patient_id) REFERENCES patients (id) ON DELETE CASCADE, 
	FOREIGN KEY(appointment_id) REFERENCES appointments (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS procedure_sessions (
	clinic_id UUID NOT NULL, 
	patient_id UUID NOT NULL, 
	doctor_id UUID, 
	procedure_id UUID NOT NULL, 
	patient_package_id UUID, 
	session_number INTEGER NOT NULL, 
	session_date DATE NOT NULL, 
	machine_used VARCHAR(100), 
	energy_parameters JSON, 
	body_area VARCHAR(100) NOT NULL, 
	clinician_notes TEXT, 
	post_procedure_reaction VARCHAR(100), 
	status VARCHAR(20) NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(patient_id) REFERENCES patients (id) ON DELETE CASCADE, 
	FOREIGN KEY(doctor_id) REFERENCES doctors (id) ON DELETE SET NULL, 
	FOREIGN KEY(procedure_id) REFERENCES procedure_catalogues (id) ON DELETE RESTRICT, 
	FOREIGN KEY(patient_package_id) REFERENCES patient_packages (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS whatsapp_conversations (
	clinic_id UUID NOT NULL, 
	contact_id UUID NOT NULL, 
	status VARCHAR(30) NOT NULL, 
	assigned_to UUID, 
	ai_enabled BOOLEAN DEFAULT true NOT NULL, 
	handover_reason VARCHAR(255), 
	current_intent VARCHAR(50), 
	conversation_state JSON NOT NULL, 
	last_interaction_id VARCHAR(255), 
	unread_count INTEGER DEFAULT 0 NOT NULL, 
	last_message_at TIMESTAMP WITH TIME ZONE, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(contact_id) REFERENCES whatsapp_contacts (id) ON DELETE CASCADE, 
	FOREIGN KEY(assigned_to) REFERENCES users (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS body_map_annotations (
	clinic_id UUID NOT NULL, 
	encounter_id UUID NOT NULL, 
	body_region VARCHAR(50) NOT NULL, 
	coordinates_json JSON, 
	notes TEXT, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(encounter_id) REFERENCES encounters (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS clinical_photos (
	clinic_id UUID NOT NULL, 
	patient_id UUID NOT NULL, 
	encounter_id UUID, 
	file_path VARCHAR(500) DEFAULT '' NOT NULL,
	storage_bucket VARCHAR(100) DEFAULT 'cliniq-documents' NOT NULL,
	storage_path VARCHAR(600), 
	thumbnail_path VARCHAR(500), 
	file_size_bytes BIGINT NOT NULL, 
	body_area VARCHAR(100) NOT NULL, 
	photo_type VARCHAR(50) NOT NULL, 
	clinical_notes TEXT, 
	has_clinical_consent BOOLEAN DEFAULT true NOT NULL, 
	has_promotional_consent BOOLEAN DEFAULT false NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(patient_id) REFERENCES patients (id) ON DELETE CASCADE, 
	FOREIGN KEY(encounter_id) REFERENCES encounters (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS diagnoses (
	clinic_id UUID NOT NULL, 
	encounter_id UUID NOT NULL, 
	diagnosis_name VARCHAR(255) NOT NULL, 
	category VARCHAR(100) NOT NULL, 
	is_primary BOOLEAN DEFAULT false NOT NULL, 
	notes TEXT, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(encounter_id) REFERENCES encounters (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS examination_findings (
	clinic_id UUID NOT NULL, 
	encounter_id UUID NOT NULL, 
	primary_lesion_morphology VARCHAR(100), 
	secondary_lesion_morphology VARCHAR(100), 
	distribution VARCHAR(100), 
	body_location VARCHAR(100), 
	laterality VARCHAR(50), 
	lesion_size VARCHAR(50), 
	color VARCHAR(50), 
	border_characteristics VARCHAR(100), 
	surface_appearance VARCHAR(100), 
	scaling VARCHAR(50), 
	erythema VARCHAR(50), 
	dermoscopy_findings TEXT, 
	clinician_observations TEXT, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(encounter_id) REFERENCES encounters (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS invoices (
	clinic_id UUID NOT NULL, 
	patient_id UUID NOT NULL, 
	doctor_id UUID, 
	encounter_id UUID, 
	invoice_number VARCHAR(50) NOT NULL, 
	invoice_date DATE NOT NULL, 
	subtotal FLOAT NOT NULL, 
	discount_amount FLOAT NOT NULL, 
	tax_rate FLOAT NOT NULL, 
	tax_amount FLOAT NOT NULL, 
	total_amount FLOAT NOT NULL, 
	amount_paid FLOAT NOT NULL, 
	balance_amount FLOAT NOT NULL, 
	status VARCHAR(20) NOT NULL, 
	notes TEXT, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(patient_id) REFERENCES patients (id) ON DELETE CASCADE, 
	FOREIGN KEY(doctor_id) REFERENCES doctors (id) ON DELETE SET NULL, 
	FOREIGN KEY(encounter_id) REFERENCES encounters (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS prescriptions (
	clinic_id UUID NOT NULL, 
	patient_id UUID NOT NULL, 
	doctor_id UUID NOT NULL, 
	encounter_id UUID, 
	prescription_number VARCHAR(50) NOT NULL, 
	prescription_date DATE NOT NULL, 
	diagnosis_summary TEXT, 
	general_advice TEXT, 
	investigations_advised TEXT, 
	follow_up_days INTEGER NOT NULL, 
	pdf_path VARCHAR(500),
	storage_bucket VARCHAR(100) DEFAULT 'cliniq-documents',
	storage_path VARCHAR(600), 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(patient_id) REFERENCES patients (id) ON DELETE CASCADE, 
	FOREIGN KEY(doctor_id) REFERENCES doctors (id) ON DELETE CASCADE, 
	FOREIGN KEY(encounter_id) REFERENCES encounters (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS whatsapp_messages (
	clinic_id UUID NOT NULL, 
	conversation_id UUID NOT NULL, 
	whatsapp_message_id VARCHAR(150), 
	direction VARCHAR(20) NOT NULL, 
	sender_type VARCHAR(20) NOT NULL, 
	message_type VARCHAR(30) NOT NULL, 
	message_content TEXT NOT NULL, 
	structured_payload JSON NOT NULL, 
	media_url VARCHAR(500), 
	delivery_status VARCHAR(30) NOT NULL, 
	error_message TEXT, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(conversation_id) REFERENCES whatsapp_conversations (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS invoice_items (
	clinic_id UUID NOT NULL, 
	invoice_id UUID NOT NULL, 
	item_type VARCHAR(50) NOT NULL, 
	reference_id UUID, 
	item_name VARCHAR(255) NOT NULL, 
	unit_price FLOAT NOT NULL, 
	quantity INTEGER NOT NULL, 
	discount_amount FLOAT NOT NULL, 
	tax_amount FLOAT NOT NULL, 
	total_price FLOAT NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(invoice_id) REFERENCES invoices (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS payments (
	clinic_id UUID NOT NULL, 
	invoice_id UUID NOT NULL, 
	patient_id UUID NOT NULL, 
	payment_number VARCHAR(50) NOT NULL, 
	payment_date DATE NOT NULL, 
	amount FLOAT NOT NULL, 
	payment_method VARCHAR(50) NOT NULL, 
	transaction_reference VARCHAR(100), 
	received_by_user_id UUID, 
	notes TEXT, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(invoice_id) REFERENCES invoices (id) ON DELETE CASCADE, 
	FOREIGN KEY(patient_id) REFERENCES patients (id) ON DELETE CASCADE, 
	FOREIGN KEY(received_by_user_id) REFERENCES users (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS pharmacy_sales (
	clinic_id UUID NOT NULL, 
	patient_id UUID, 
	prescription_id UUID, 
	invoice_id UUID, 
	sale_number VARCHAR(50) NOT NULL, 
	sale_date DATE NOT NULL, 
	subtotal FLOAT NOT NULL, 
	tax_amount FLOAT NOT NULL, 
	discount_amount FLOAT NOT NULL, 
	total_amount FLOAT NOT NULL, 
	payment_method VARCHAR(50) NOT NULL, 
	status VARCHAR(20) NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(patient_id) REFERENCES patients (id) ON DELETE SET NULL, 
	FOREIGN KEY(prescription_id) REFERENCES prescriptions (id) ON DELETE SET NULL, 
	FOREIGN KEY(invoice_id) REFERENCES invoices (id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS prescription_items (
	clinic_id UUID NOT NULL, 
	prescription_id UUID NOT NULL, 
	medicine_name VARCHAR(255) NOT NULL, 
	brand_name VARCHAR(255), 
	dosage_form VARCHAR(50) NOT NULL, 
	strength VARCHAR(50), 
	frequency VARCHAR(100) NOT NULL, 
	timing VARCHAR(100), 
	duration VARCHAR(100) NOT NULL, 
	quantity VARCHAR(50), 
	instructions TEXT, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(prescription_id) REFERENCES prescriptions (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS pharmacy_sale_items (
	clinic_id UUID NOT NULL, 
	sale_id UUID NOT NULL, 
	batch_id UUID NOT NULL, 
	medicine_name VARCHAR(255) NOT NULL, 
	batch_number VARCHAR(100) NOT NULL, 
	expiry_date DATE NOT NULL, 
	quantity INTEGER NOT NULL, 
	unit_price FLOAT NOT NULL, 
	total_price FLOAT NOT NULL, 
	id UUID DEFAULT gen_random_uuid() NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL, 
	is_deleted BOOLEAN DEFAULT false NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(clinic_id) REFERENCES clinics (id) ON DELETE CASCADE, 
	FOREIGN KEY(sale_id) REFERENCES pharmacy_sales (id) ON DELETE CASCADE, 
	FOREIGN KEY(batch_id) REFERENCES inventory_batches (id) ON DELETE RESTRICT
);

-- ============================================================================
-- Unique Constraints, Clinic Sequence Counters & Performance Indexes
-- ============================================================================
CREATE UNIQUE INDEX IF NOT EXISTS uq_clinics_code ON public.clinics (code) WHERE is_deleted = false;
CREATE UNIQUE INDEX IF NOT EXISTS uq_permissions_code ON public.permissions (code) WHERE is_deleted = false;
CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_clinic_name ON public.roles (clinic_id, name) WHERE is_deleted = false;
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_username ON public.users (username) WHERE is_deleted = false;
CREATE UNIQUE INDEX IF NOT EXISTS uq_patients_clinic_patient_id ON public.patients (clinic_id, patient_id) WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_patients_clinic_phone ON public.patients (clinic_id, phone) WHERE is_deleted = false;
CREATE UNIQUE INDEX IF NOT EXISTS uq_appointments_clinic_number ON public.appointments (clinic_id, appointment_number) WHERE is_deleted = false;
CREATE INDEX IF NOT EXISTS idx_appointments_clinic_date ON public.appointments (clinic_id, appointment_date, doctor_id) WHERE is_deleted = false;
CREATE UNIQUE INDEX IF NOT EXISTS uq_appointments_active_slot
    ON public.appointments (clinic_id, doctor_id, appointment_date, start_time)
    WHERE is_deleted = false AND is_override = false AND status NOT IN ('CANCELLED', 'NO_SHOW');
CREATE UNIQUE INDEX IF NOT EXISTS uq_prescriptions_clinic_number ON public.prescriptions (clinic_id, prescription_number) WHERE is_deleted = false;
CREATE UNIQUE INDEX IF NOT EXISTS uq_invoices_clinic_number ON public.invoices (clinic_id, invoice_number) WHERE is_deleted = false;
CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_clinic_number ON public.payments (clinic_id, payment_number) WHERE is_deleted = false;
CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_webhook_event_id ON public.whatsapp_webhook_events (event_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_notification_dedup_key ON public.notification_jobs (clinic_id, dedup_key) WHERE dedup_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_audit_logs_clinic_created ON public.audit_logs (clinic_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.clinic_counters (
    clinic_id UUID NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
    counter_key VARCHAR(40) NOT NULL,
    last_value BIGINT DEFAULT 0 NOT NULL,
    PRIMARY KEY (clinic_id, counter_key)
);

-- ============================================================================
-- Append-Only Immutable Audit Logs Trigger & Timestamp Helper
-- ============================================================================
CREATE OR REPLACE FUNCTION public.prevent_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    RAISE EXCEPTION 'audit_logs is append-only; UPDATE and DELETE are forbidden';
END;
$$;

CREATE OR REPLACE TRIGGER trg_audit_logs_immutable
    BEFORE UPDATE OR DELETE ON public.audit_logs
    FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_log_mutation();

CREATE OR REPLACE FUNCTION public.touch_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;
