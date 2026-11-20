# Ponytail Dermatology Clinic Management System
## Testing Guide & Verification Suite

This document describes how to execute automated backend and frontend tests for the Ponytail Clinic Management System.

---

### 1. Prerequisites
Ensure the local dedicated PostgreSQL database is running on port 5433:
```powershell
.\init-db.bat
```

---

### 2. Running Backend Pytest Suite

From the project root:
```powershell
cd backend
python -m pytest tests/ -v
```

#### Test Coverage Summary:
- **`tests/test_health_and_auth.py`**:
  - `test_root_endpoint`: Verifies system metadata and desktop mode identification.
  - `test_health_check_healthy`: Verifies live PostgreSQL ping, disk space calculation, and offline status.
  - `test_admin_login_success`: Verifies Bcrypt credential verification, JWT issuance, and RBAC profile generation.
  - `test_login_invalid_password`: Verifies rejection of incorrect passwords and security error codes.
  - `test_quick_pin_login_flow`: Tests fast 4-digit PIN unlock for active clinic terminals.
  - `test_get_current_user_profile`: Tests Bearer token authentication and user claim parsing.
  - `test_clinic_settings_retrieval`: Tests retrieval of clinic operational settings (currency, fees, hours).
- **`tests/test_users_and_clinic.py`**:
  - `test_list_users_as_admin`: Tests administrative user listing and role assignment.
  - `test_create_new_pharmacist_user`: Tests creating a new user with granular roles, and verifies that the new user can successfully authenticate.
  - `test_list_doctors_and_rooms`: Verifies doctor profile registry and clinical examination room listing.

---

### 3. Running Frontend Production Build & TypeScript Verification

From the project root:
```powershell
cd frontend
npm run build
```
This runs the TypeScript compiler (`tsc`) and Vite bundler to verify all types, JSX syntax, and CSS bundles compile with zero errors.

---

### 4. Interactive End-to-End Testing

1. Run `.\start-dev.bat`
2. Open `http://localhost:5173` in your browser or WebView2.
3. Test login using:
   - **Administrator**: Username `admin` | Password `admin123`
   - **Receptionist**: Username `reception` | Password `reception123`
   - **Quick PIN**: Click "Quick 4-Digit PIN" and enter `1234`
4. Verify the top status bar displays:
   - Local FastAPI Server: Connected (Green)
   - PostgreSQL Database: Live (Port 5433)
   - Offline Queue: Ready
5. Navigate through the modules in the sidebar (Patients, Appointments, Queue, Consultations, Billing, Pharmacy, Settings) and verify seamless routing.
