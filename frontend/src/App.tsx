import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { StatusProvider } from './context/StatusContext';
import { AppShell } from './components/layout/AppShell';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { ModulePlaceholder } from './pages/ModulePlaceholder';

const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-slate-900 text-slate-300">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-sky-500 border-t-transparent rounded-full animate-spin" />
          <p className="text-xs font-mono">Initializing Ponytail Clinic EMR...</p>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  return <>{children}</>;
};

export const App: React.FC = () => {
  return (
    <BrowserRouter>
      <StatusProvider>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<Login />} />

            <Route
              path="/"
              element={
                <ProtectedRoute>
                  <AppShell />
                </ProtectedRoute>
              }
            >
              <Route index element={<Navigate to="/dashboard" replace />} />
              <Route path="dashboard" element={<Dashboard />} />

              <Route
                path="patients"
                element={
                  <ModulePlaceholder
                    title="Patient Registration & Timeline Management"
                    moduleNumber={4}
                    description="Comprehensive patient profiles, automated PT-ID numbering, dermatology skin histories, allergy logging, and audit history."
                    features={[
                      'Unique Automated Patient ID Generation',
                      'Multi-field Fast Search (Name, Phone, ID, Alternate Phone)',
                      'Dermatology Complaint & Fitzpatrick Phototype Capture',
                      'Duplicate Patient Detection & Audited Merge Tool',
                      'Unified Patient Timeline (Past encounters, prescriptions, invoices)',
                      'Configurable Allergy & Medical History Registry',
                    ]}
                  />
                }
              />

              <Route
                path="appointments"
                element={
                  <ModulePlaceholder
                    title="Appointment Scheduling & Doctor Availability"
                    moduleNumber={5}
                    description="Day, week, and month calendars, doctor availability rules, break times, and double-booking prevention."
                    features={[
                      'Interactive Day, Week, and Month View Scheduling',
                      'Doctor-wise and Room-wise Slot Management',
                      'Accidental Double-Booking Prevention with Audit Overrides',
                      'Configurable Appointment Types (Consultation, Procedure, Follow-up)',
                      'Automated WhatsApp/SMS Confirmation Event Triggers',
                      'Holiday and Emergency Blocking Calendar',
                    ]}
                  />
                }
              />

              <Route
                path="queue"
                element={
                  <ModulePlaceholder
                    title="Clinic Waiting Queue & Fast Check-In"
                    moduleNumber={5}
                    description="Low-click front-desk reception queue, token numbering, waiting duration tracking, and status transitions."
                    features={[
                      'Real-Time Reception Token Allocation',
                      'Status Progression (Booked -> Arrived -> Waiting -> In Consultation -> Completed)',
                      'Patient Wait Time Monitoring with Alerts',
                      'One-Click Walk-In Patient Registration',
                      'Instant Consultation Call-In Trigger',
                      'Queue Statistics for Front Desk Efficiency',
                    ]}
                  />
                }
              />

              <Route
                path="consultations"
                element={
                  <ModulePlaceholder
                    title="Dermatology Consultation & Clinical EMR"
                    moduleNumber={6}
                    description="Structured dermatological examination, visual interactive body maps, diagnosis library, and clinical templates."
                    features={[
                      'Structured 16-Point Dermatology Clinical Encounter Sheet',
                      'Visual Body Maps (Face, Scalp, Front/Back Trunk, Limbs)',
                      'Primary and Secondary Lesion Morphology Categorization',
                      'Searchable Diagnosis Catalogue (ICD-10 / Dermatology Standards)',
                      'Clinical Templates (Acne, Eczema, Psoriasis, Alopecia, Melasma)',
                      'Historical Visit Retrieval with One Click',
                    ]}
                  />
                }
              />

              <Route
                path="prescriptions"
                element={
                  <ModulePlaceholder
                    title="Digital Prescription Builder & Multilingual Print"
                    moduleNumber={8}
                    description="Keyboard-friendly dosage input, medicine catalogue, food instructions, and professional clinic-branded PDF printing."
                    features={[
                      'High-Speed Keyboard-Friendly Dosage Form & Frequency Entry',
                      'Dermatological Topicals & Systemics Master Catalogue',
                      'Reusable Prescription Templates for Frequent Regimens',
                      'Clinic-Branded A4 & Thermal PDF Generation (ReportLab)',
                      'Multilingual Instructions (English, Hindi, Marathi)',
                      'Direct Link to Clinic Pharmacy for Dispensing',
                    ]}
                  />
                }
              />

              <Route
                path="procedures"
                element={
                  <ModulePlaceholder
                    title="Cosmetic Procedures & Session Records"
                    moduleNumber={10}
                    description="Dedicated catalogue for dermatological & laser procedures, session tracking, informed consents, and aftercare."
                    features={[
                      'Configurable Cosmetic Procedure Catalogue with Default Pricing',
                      'Session Execution Logs with Doctor & Machine Details',
                      'Procedure-Specific Informed Consent Documentation',
                      'Pre-Procedure & Post-Procedure Aftercare Instructions',
                      'Seamless Integration with Clinic Invoicing',
                      'Session-wise Clinical Photography Association',
                    ]}
                  />
                }
              />

              <Route
                path="packages"
                element={
                  <ModulePlaceholder
                    title="Treatment Packages & Multi-Session Tracking"
                    moduleNumber={10}
                    description="Package sales, validity management, session deduction protection, and remaining balance tracking."
                    features={[
                      'Multi-Session Treatment Package Definitions (e.g. Laser Hair Reduction 6 Sessions)',
                      'Contract Assignment to Patient Accounts',
                      'Transaction-Safe Session Deductions (Duplicate Prevention)',
                      'Package Expiry Date Enforcement & Extensions',
                      'Remaining Session Balance Ledger',
                      'Audit Trail of Package Consumptions and Cancellations',
                    ]}
                  />
                }
              />

              <Route
                path="billing"
                element={
                  <ModulePlaceholder
                    title="Billing, Multi-Mode Payments & Receipts"
                    moduleNumber={9}
                    description="Sequential invoice generation, Cash/UPI/Card split payments, patient ledger, thermal receipt printing, and GST reports."
                    features={[
                      'Sequential Clinic Invoice Numbering (INV-YYYY-XXXX)',
                      'Itemized Aggregation (Consultation + Procedures + Pharmacy)',
                      'Split & Advance Payments (Cash, UPI, Credit Card, Bank Transfer)',
                      'Patient Financial Ledger & Outstanding Balance Tracking',
                      'Thermal 80mm & A4 Formal Tax Invoice Print Formats',
                      'Audited Adjustment & Reversal Workflow (No Silent Deletions)',
                    ]}
                  />
                }
              />

              <Route
                path="pharmacy"
                element={
                  <ModulePlaceholder
                    title="Pharmacy & Batch-Wise Inventory Management"
                    moduleNumber={11}
                    description="Medicine master, supplier purchase orders, batch-level stock, expiry monitoring, and transaction-safe sales deduction."
                    features={[
                      'Batch-Wise Stock Tracking with Manufacturing & Expiry Dates',
                      'Automated Near-Expiry & Low-Stock Alerts',
                      'Supplier Purchase Invoices & Stock Inward Entry',
                      'Transaction-Safe Pharmacy Dispensing (No Double-Deduction)',
                      'Stock Movement Ledger (Purchases, Sales, Returns, Adjustments)',
                      'HSN & GST Wise Pharmacy Tax Breakdown',
                    ]}
                  />
                }
              />

              <Route
                path="messages"
                element={
                  <ModulePlaceholder
                    title="WhatsApp Cloud API & SMS Automation Engine"
                    moduleNumber={12}
                    description="Official Meta WhatsApp Cloud API integration, SMS gateway, offline durable job queue, and consent management."
                    features={[
                      'Official Meta WhatsApp Cloud API (WABA) Integration',
                      'Central Notification Event Dispatcher (Appointments, Receipts, Reminders)',
                      'Offline-First Durable Job Queue (Automatic retry on network restore)',
                      'Strict Patient Communication Consent & Opt-Out Handling',
                      'Delivery Status Webhook Tracking (Queued, Sent, Delivered, Read)',
                      'Zero Sensitive Medical Data in Outbound Notifications',
                    ]}
                  />
                }
              />

              <Route
                path="reports"
                element={
                  <ModulePlaceholder
                    title="Financial, Clinical & Pharmacy Analytics"
                    moduleNumber={16}
                    description="Revenue breakdowns, daily collections, doctor-wise revenue, stock valuation, and Excel/PDF report exports."
                    features={[
                      'Daily, Weekly, and Monthly Financial Collection Ledgers',
                      'Consultation vs Procedure vs Pharmacy Revenue Breakdown',
                      'Payment Method Distribution (UPI vs Cash vs Card)',
                      'Doctor-wise Workload & Revenue Performance',
                      'Pharmacy Stock Valuation & Expiry Forecasts',
                      'Excel (XLSX) and PDF Export for Clinic Accountants',
                    ]}
                  />
                }
              />

              <Route
                path="documents"
                element={
                  <ModulePlaceholder
                    title="Protected File & Clinical Document Management"
                    moduleNumber={17}
                    description="Local Windows filesystem storage for clinical photographs, scanned lab reports, and signed consent attachments."
                    features={[
                      'Protected Local Windows Storage (Outside Relational DB)',
                      'Category-Based Indexing (Lab Reports, Scans, Consents, Case Sheets)',
                      'Authenticated Backend Previews (No Arbitrary File Disclosure)',
                      'File Extension & MIME-Type Security Enforcement',
                      'Association with Encounters and Patient Timelines',
                      'Included in Automated Local Backup Bundles',
                    ]}
                  />
                }
              />

              <Route
                path="settings"
                element={
                  <ModulePlaceholder
                    title="Clinic Settings & User Administration"
                    moduleNumber={2}
                    description="Clinic branding, consultation fees, invoice prefixes, working hours, doctor management, and user permissions."
                    features={[
                      'Clinic Profile, Logo, Address, and Registration/Tax ID',
                      'Default Consultation & Follow-up Fees Configuration',
                      'Sequential Document Number Prefixes (PT, INV, RX, REC)',
                      'Clinic Working Hours & Weekly Holidays Calendar',
                      'Consultant Doctors & Clinical Rooms Configuration',
                      'User Role-Based Access Control (RBAC) & PIN Security',
                    ]}
                  />
                }
              />
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AuthProvider>
      </StatusProvider>
    </BrowserRouter>
  );
};
