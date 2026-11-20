# Ponytail Dermatology Clinic Management System
## System Architecture & Technical Specification

---

### 1. High-Level Architecture

The system is designed as an **Offline-First Windows Desktop Application** utilizing a **Modular Monolith** architecture. It consists of three primary tiers:

```mermaid
graph TD
    subgraph Presentation_Tier ["Windows Desktop Presentation Tier"]
        Tauri["Tauri 2 Native Windows Shell (Rust / WebView2)"]
        ReactApp["React 19 + TypeScript + Vite"]
        Router["React Router v7"]
        Query["TanStack Query (Cache & State)"]
        UI["Tailwind CSS + Lucide Icons"]
    end

    subgraph Service_Tier ["Local FastAPI Application Server"]
        API["FastAPI REST API Layer (/api/v1)"]
        AuthModule["Auth & RBAC Engine (Bcrypt / JWT)"]
        ClinicModule["Clinic & Doctor Management"]
        PatientModule["Patient & Dermatology EMR"]
        ClinicalMedia["Clinical Photography & Local Filesystem"]
        BillingModule["Billing, Payments & Patient Ledger"]
        PharmacyModule["Pharmacy & Batch-Wise Inventory"]
        NotificationQueue["Durable Database-Backed Notification Queue"]
        Worker["Notification & Sync Background Worker"]
    end

    subgraph Persistence_Tier ["Persistence & Storage Tier"]
        PG[(PostgreSQL 18 Database Engine on Port 5433)]
        FileStore[("Protected Windows File Storage\n(Encrypted Attachments & Photos)")]
    end

    subgraph External_Integrations ["External Cloud Gateways (When Online)"]
        WhatsAppAPI["Meta WhatsApp Cloud API"]
        SMSAPI["SMS Gateway / DLT Provider (Exotel/Twilio)"]
    end

    ReactApp -->|HTTP/REST / localhost| API
    Tauri -->|Hosts| ReactApp
    API --> AuthModule & ClinicModule & PatientModule & BillingModule & PharmacyModule
    PatientModule --> ClinicalMedia
    API --> NotificationQueue
    NotificationQueue --> Worker
    Worker -.->|If Online| WhatsAppAPI & SMSAPI
    API -->|SQLAlchemy 2 / ACID Transactions| PG
    ClinicalMedia -->|Sanitized Relative Paths| FileStore
```

---

### 2. Two Deployment Modes

#### Mode A: Standalone (Single PC)
- FastAPI backend, React/Tauri desktop frontend, and PostgreSQL 18 run on the single clinic PC.
- Communication uses `localhost` (`127.0.0.1:8000` and `127.0.0.1:5433`).
- Zero internet dependency for patient consultations, billing, appointments, or prescriptions.

#### Mode B: Clinic Local Area Network (LAN)
- Designated Windows PC acts as the clinic host server running PostgreSQL and FastAPI.
- Doctor consultation room PCs, receptionist front-desk PCs, and pharmacy terminals connect via LAN (`http://<SERVER_LAN_IP>:8000`).
- Database never resides on a network share; all access is handled through authenticated REST API transactions.

---

### 3. Database Entity Relationship (ER) Model

```mermaid
erDiagram
    CLINIC ||--o{ USER : employs
    CLINIC ||--o{ DOCTOR : has
    CLINIC ||--o{ PATIENT : registers
    CLINIC ||--o{ CLINIC_SETTINGS : configures
    USER ||--o{ USER_ROLE : assigned
    ROLE ||--o{ USER_ROLE : contains
    ROLE ||--o{ ROLE_PERMISSION : grants
    PERMISSION ||--o{ ROLE_PERMISSION : defined_in

    PATIENT ||--o{ PATIENT_MEDICAL_HISTORY : has
    PATIENT ||--o{ PATIENT_ALLERGY : records
    PATIENT ||--o{ PATIENT_ATTACHMENT : stores
    PATIENT ||--o{ APPOINTMENT : schedules
    PATIENT ||--o{ ENCOUNTER : attends
    PATIENT ||--o{ INVOICE : billed
    PATIENT ||--o{ PATIENT_PACKAGE : purchases

    DOCTOR ||--o{ DOCTOR_SCHEDULE : sets
    DOCTOR ||--o{ APPOINTMENT : takes
    DOCTOR ||--o{ ENCOUNTER : conducts

    APPOINTMENT ||--o| ENCOUNTER : initiates
    APPOINTMENT ||--o| WAITING_QUEUE : enters

    ENCOUNTER ||--o{ CLINICAL_NOTE : contains
    ENCOUNTER ||--o{ DIAGNOSIS : establishes
    ENCOUNTER ||--o{ BODY_MAP_ANNOTATION : maps
    ENCOUNTER ||--o{ CLINICAL_PHOTO : documents
    ENCOUNTER ||--o| PRESCRIPTION : issues
    ENCOUNTER ||--o{ PROCEDURE_SESSION : performs

    PRESCRIPTION ||--o{ PRESCRIPTION_ITEM : prescribes
    MEDICINE ||--o{ PRESCRIPTION_ITEM : references

    PROCEDURE ||--o{ PROCEDURE_SESSION : instantiates
    PROCEDURE_PACKAGE ||--o{ PATIENT_PACKAGE : contracts
    PATIENT_PACKAGE ||--o{ PROCEDURE_SESSION : consumes

    INVOICE ||--o{ INVOICE_ITEM : aggregates
    INVOICE ||--o{ PAYMENT : settles
    PAYMENT ||--o{ PATIENT_LEDGER : records

    SUPPLIER ||--o{ PURCHASE_INVOICE : supplies
    PURCHASE_INVOICE ||--o{ PURCHASE_ITEM : includes
    MEDICINE ||--o{ INVENTORY_BATCH : stocks
    INVENTORY_BATCH ||--o{ INVENTORY_MOVEMENT : tracks

    NOTIFICATION_EVENT ||--o{ NOTIFICATION_JOB : queues
    NOTIFICATION_JOB ||--o{ MESSAGE_LOG : logs
```
