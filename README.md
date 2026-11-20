# Ponytail Dermatology Clinic Management System
## Offline-First Windows Desktop Healthcare Platform

Ponytail is a clinical management platform purpose-built for dermatology, trichology, and cosmetology clinics. Engineered as an **offline-first Windows desktop application**, it ensures essential healthcare operations—patient records, appointment scheduling, dermatological EMR, digital prescriptions, billing, and pharmacy inventory—continue uninterrupted without an internet connection.

---

### Core Highlights

- **Offline-First Architecture**: Operates locally on a dedicated PostgreSQL database cluster with zero reliance on cloud availability for core clinical encounters.
- **Dermatology-Focused EMR**: Structured dermatological assessments (Fitzpatrick phototypes, lesion morphology, visual body diagrams, clinical photography).
- **Transaction-Safe Billing & Pharmacy**: Sequential invoice numbering, partial/split payments (Cash, UPI, Card), batch-level medicine stock deduction, and expiry tracking.
- **Centralized Communication Queue**: Outbound WhatsApp Cloud API and SMS event dispatcher with durable database-backed offline job queuing.
- **Granular RBAC & Security**: Role-based permissions (Administrator, Doctor, Receptionist, Pharmacist) with tamper-evident audit logging for every clinical and financial change.

---

### Technology Stack

- **Desktop Shell**: Tauri 2 (Rust / Windows WebView2 runtime)
- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS, Lucide Icons, TanStack Query, React Router
- **Backend API**: Python 3.14+, FastAPI, Pydantic v2, SQLAlchemy 2, Alembic
- **Database**: PostgreSQL 18 with ACID transactions, UUID keys, and soft deletion
- **PDF Generation**: ReportLab for prescription and invoice printouts (A4 & 80mm thermal)

---

### Quick Start (Windows)

#### 1. One-Click Development Launch
Double-click `start-dev.bat` or run in PowerShell:
```powershell
.\start-dev.bat
```
This automatically:
1. Initializes and launches the dedicated PostgreSQL cluster on port 5433.
2. Applies Alembic database migrations and seeds initial clinic data.
3. Starts the FastAPI backend server on `http://127.0.0.1:8000`.
4. Starts the Vite React UI on `http://localhost:5173`.
5. Launches your default browser to the clinic login screen.

#### 2. Default Login Credentials
- **Clinic Administrator / Dermatologist**:
  - Username: `admin`
  - Password: `admin123`
  - Quick PIN: `1234`
- **Front-Desk Receptionist**:
  - Username: `reception`
  - Password: `reception123`
  - Quick PIN: `0000`

---

### Project Structure

```
cms/
├── backend/               # FastAPI Modular Monolith REST API
│   ├── alembic/           # Versioned Database Migrations
│   ├── app/
│   │   ├── api/v1/        # Health, Auth, Clinic, Users API routers
│   │   ├── core/          # Config, Database, Security, Audit Logger
│   │   ├── models/        # SQLAlchemy 2 Relational Models
│   │   └── schemas/       # Pydantic v2 Validation Schemas
│   ├── tests/             # Automated Pytest Suite
│   └── pg_data/           # Dedicated Local PostgreSQL Database Cluster
├── frontend/              # React 19 + TypeScript Desktop Frontend
│   ├── src/
│   │   ├── components/    # AppShell, Sidebar, TopNav, StatusBar
│   │   ├── context/       # AuthContext, StatusContext
│   │   ├── pages/         # Login, Dashboard, Module Placeholders
│   │   └── types/         # TypeScript Interfaces
│   └── src-tauri/         # Tauri 2 Desktop Configuration
├── start-dev.bat          # Complete Windows Development Launcher
├── start-backend.bat      # Standalone Backend Server Launcher
├── start-frontend.bat     # Standalone Desktop UI Launcher
├── init-db.bat            # Database Initialization & Migration Script
├── DATABASE_SCHEMA.md     # Relational Database Specification
├── SYSTEM_ARCHITECTURE.md # System Architecture & ER Diagrams
└── TESTING_GUIDE.md       # Automated & Manual Test Guide
```

---

### Automated Verification

Execute the test suites:
```powershell
# Backend Pytest Suite (10 passing tests)
cd backend
python -m pytest tests/ -v

# Frontend Production Build & TypeScript Verification
cd ../frontend
npm run build
```
