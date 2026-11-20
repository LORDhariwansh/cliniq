# Ponytail Dermatology Clinic Management System
## Relational Database Schema Specification

This document details the relational database design implemented in PostgreSQL for Ponytail Clinic Management System.

---

### Core Data Integrity & SaaS-Readiness Principles

1. **Explicit Clinic Ownership (`clinic_id`)**: Every clinic-owned entity has a foreign key to `clinics.id`. Even in standalone single-clinic deployments, this ensures zero schema rewrites when migrating to multi-clinic or multi-branch operations.
2. **UUID Primary Keys**: Prevents key collision during offline replication, distributed synchronization, or database restoration.
3. **Audit Columns**: Every table inherits `created_at` (timestamp with timezone), `updated_at` (auto-updated on mutation), and `is_deleted` (soft-deletion flag preventing silent data loss).
4. **Transaction Safety**: Financial transactions, medicine inventory deductions, and treatment package session usage use ACID isolation levels to prevent race conditions and duplicate deductions.

---

### Entity Definitions (Milestone 1 & 2)

#### 1. `clinics`
Stores clinic master organization data.
- `id` (UUID, PK)
- `name` (VARCHAR(255), NOT NULL) - Clinic legal name
- `code` (VARCHAR(50), UNIQUE, NOT NULL) - Clinic unique code (e.g. `PONYTAIL-MAIN`)
- `phone` (VARCHAR(50))
- `email` (VARCHAR(255))
- `address` (TEXT)
- `city` (VARCHAR(100))
- `state` (VARCHAR(100))
- `postal_code` (VARCHAR(20))
- `tax_id` (VARCHAR(50)) - GSTIN / State registration
- `logo_url` (VARCHAR(500))
- `is_active` (BOOLEAN, DEFAULT True)
- `created_at`, `updated_at`, `is_deleted`

#### 2. `clinic_settings`
Operational configuration and preferences for the clinic.
- `id` (UUID, PK)
- `clinic_id` (UUID, FK -> clinics.id, UNIQUE)
- `currency` (VARCHAR(10), DEFAULT 'INR')
- `currency_symbol` (VARCHAR(5), DEFAULT '₹')
- `timezone` (VARCHAR(50), DEFAULT 'Asia/Kolkata')
- `default_consultation_fee` (FLOAT, DEFAULT 500.0)
- `default_follow_up_fee` (FLOAT, DEFAULT 300.0)
- `default_appointment_duration` (INTEGER, DEFAULT 15)
- `working_hours` (JSON) - Day-wise opening and closing times
- `weekly_holidays` (JSON) - Array of closed days
- `invoice_prefix` (VARCHAR(20), DEFAULT 'INV-')
- `patient_id_prefix` (VARCHAR(20), DEFAULT 'PT-')
- `prescription_prefix` (VARCHAR(20), DEFAULT 'RX-')
- `receipt_prefix` (VARCHAR(20), DEFAULT 'REC-')
- `default_tax_rate` (FLOAT, DEFAULT 0.0)
- `prescription_footer` (TEXT)
- `invoice_footer` (TEXT)
- `payment_methods` (JSON) - Enabled payment modes
- `print_format` (VARCHAR(20), DEFAULT 'A4')

#### 3. `doctors`
Profiles of dermatologists, trichologists, and consulting clinicians.
- `id` (UUID, PK)
- `clinic_id` (UUID, FK -> clinics.id)
- `user_id` (UUID, FK -> users.id, UNIQUE, NULLABLE)
- `full_name` (VARCHAR(255), NOT NULL)
- `qualification` (VARCHAR(255))
- `specialization` (VARCHAR(255))
- `registration_number` (VARCHAR(100), NOT NULL) - State Medical Council registration
- `phone`, `email`
- `consultation_fee` (FLOAT)
- `appointment_duration` (INTEGER)
- `signature_image_url` (VARCHAR(500))
- `is_active` (BOOLEAN)

#### 4. `rooms`
Clinic physical rooms (consultation suites, laser rooms, minor OT).
- `id` (UUID, PK)
- `clinic_id` (UUID, FK -> clinics.id)
- `name` (VARCHAR(100), NOT NULL)
- `room_type` (VARCHAR(50), DEFAULT 'Consultation')
- `is_active` (BOOLEAN)

#### 5. `users`
Authenticated clinic staff accounts.
- `id` (UUID, PK)
- `clinic_id` (UUID, FK -> clinics.id)
- `username` (VARCHAR(100), UNIQUE, NOT NULL)
- `email` (VARCHAR(255), UNIQUE)
- `full_name` (VARCHAR(255), NOT NULL)
- `phone` (VARCHAR(50))
- `hashed_password` (VARCHAR(255), NOT NULL)
- `quick_pin_hash` (VARCHAR(255)) - 4-digit PIN for rapid unlock
- `is_active` (BOOLEAN, DEFAULT True)
- `is_superuser` (BOOLEAN, DEFAULT False)
- `last_login_at` (TIMESTAMP WITH TIMEZONE)
- `failed_login_attempts` (INTEGER, DEFAULT 0)

#### 6. `roles`, `permissions`, `user_roles`, `role_permissions`
Granular Role-Based Access Control (RBAC).
- `roles`: `id`, `clinic_id`, `name` (ADMIN, DOCTOR, RECEPTIONIST, PHARMACIST), `description`
- `permissions`: `id`, `code` (`patients:read`, `patients:write`, `emr:read`, `prescriptions:write`, etc.), `name`, `category`
- `user_roles`: Many-to-many link between `users` and `roles`
- `role_permissions`: Many-to-many link between `roles` and `permissions`

#### 7. `audit_logs`
Tamper-evident audit trail for clinical and administrative actions.
- `id` (UUID, PK)
- `clinic_id` (UUID, FK -> clinics.id)
- `user_id` (UUID, FK -> users.id)
- `action` (VARCHAR(50)) - LOGIN, PIN_LOGIN, LOGOUT, CREATE, UPDATE, DELETE
- `entity_type` (VARCHAR(50)) - User, Clinic, Patient, Prescription, Invoice
- `entity_id` (VARCHAR(100))
- `details` (TEXT)
- `old_values` (JSON)
- `new_values` (JSON)
- `ip_address` (VARCHAR(50))
- `created_at` (TIMESTAMP WITH TIMEZONE)

#### 8. `backup_records`
Automated and manual backup execution records.
- `id` (UUID, PK)
- `clinic_id` (UUID, FK -> clinics.id)
- `backup_file` (VARCHAR(500))
- `file_size_bytes` (BIGINT)
- `checksum` (VARCHAR(128))
- `status` (VARCHAR(50)) - COMPLETED, FAILED, RESTORED
- `details` (TEXT)
