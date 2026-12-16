import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { StatusProvider } from './context/StatusContext';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { CliniqLogo } from './components/common/CliniqLogo';
import { RealtimeSyncManager } from './components/common/RealtimeSyncManager';

// Existing App Shell & Pages (Preserved for compatibility)
import { AppShell } from './components/layout/AppShell';
import { Login } from './pages/Login';
import { ResetPasswordPage } from './pages/ResetPassword';
import { OnboardingWizard } from './pages/OnboardingWizard';
import { Dashboard } from './pages/Dashboard';
import { ReceptionPage } from './pages/Reception';
import { SettingsPage } from './pages/Settings';
import { PatientsPage } from './pages/Patients';
import { AppointmentsPage } from './pages/Appointments';
import { ConsultationsPage } from './pages/Consultations';
import { PhotographyPage } from './pages/Photography';
import { PrescriptionsPage } from './pages/Prescriptions';
import { BillingPage } from './pages/Billing';
import { ProceduresPage } from './pages/Procedures';
import { InventoryPage } from './pages/Inventory';
import { MessagesPage } from './pages/Messages';
import { ReportsPage } from './pages/Reports';
import { DocumentsPage } from './pages/Documents';
import { WhatsAppAIAssistantPage } from './pages/WhatsAppAIAssistant';

// Three Role-Specific Logins
import { ReceptionLogin } from './pages/reception/ReceptionLogin';
import { DoctorLogin } from './pages/doctor/DoctorLogin';
import { AdminLogin } from './pages/admin/AdminLogin';

// Three Role-Specific Shells
import { ReceptionShell } from './components/layout/ReceptionShell';
import { DoctorShell } from './components/layout/DoctorShell';
import { AdminShell } from './components/layout/AdminShell';

// Receptionist Specific Pages
import { ReceptionDashboard } from './pages/reception/ReceptionDashboard';
import { ReceptionBilling } from './pages/reception/ReceptionBilling';
import { ReceptionFollowups } from './pages/reception/ReceptionFollowups';
import { ReceptionWhatsApp } from './pages/reception/ReceptionWhatsApp';

// Doctor Specific Pages
import { DoctorHome } from './pages/doctor/DoctorHome';
import { DoctorConsultation } from './pages/doctor/DoctorConsultation';

// Vendor Super Admin Pages
import { AdminOverviewPage } from './pages/admin/AdminOverview';
import { AdminClinicsPage } from './pages/admin/AdminClinics';
import { AdminMonitoringPage } from './pages/admin/AdminMonitoring';
import { AdminTicketsPage } from './pages/admin/AdminTickets';
import { AdminSupportPage } from './pages/admin/AdminSupport';
import { AdminUsersPage } from './pages/admin/AdminUsers';

// Role Protected Route Guards
const ReceptionGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, isLoading, userType, hasRole } = useAuth();
  if (isLoading) return <LoadingScreen message="Accessing Reception Desk..." />;
  if (!isAuthenticated || userType !== 'CLINIC') return <Navigate to="/reception/login" replace />;
  if (!hasRole('RECEPTIONIST') && !hasRole('ADMIN')) return <Navigate to="/doctor/dashboard" replace />;
  return <>{children}</>;
};

const DoctorGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, isLoading, userType, hasRole } = useAuth();
  if (isLoading) return <LoadingScreen message="Opening Doctor Consultation Suite..." />;
  if (!isAuthenticated || userType !== 'CLINIC') return <Navigate to="/doctor/login" replace />;
  if (!hasRole('DOCTOR') && !hasRole('ADMIN')) return <Navigate to="/reception/dashboard" replace />;
  return <>{children}</>;
};

const VendorGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, isLoading, userType } = useAuth();
  if (isLoading) return <LoadingScreen message="Connecting to Vendor HQ Network..." />;
  if (!isAuthenticated || userType !== 'VENDOR') return <Navigate to="/admin/login" replace />;
  return <>{children}</>;
};

const LoadingScreen: React.FC<{ message: string }> = ({ message }) => (
  <div className="h-screen w-screen flex items-center justify-center bg-[#F7F8FC] text-slate-700">
    <div className="flex flex-col items-center gap-3">
      <CliniqLogo size="lg" />
      <div className="w-7 h-7 border-2 border-[#0F9D91] border-t-transparent rounded-full animate-spin mt-1" />
      <p className="text-xs font-semibold text-slate-600">{message}</p>
    </div>
  </div>
);

// Intelligent Root Dispatcher
const RootDispatcher: React.FC = () => {
  const { isAuthenticated, isLoading, userType, portal, hasRole } = useAuth();
  if (isLoading) return <LoadingScreen message="Loading CLINIQ – Clinic Management System..." />;
  if (!isAuthenticated) return <Navigate to="/reception/login" replace />;

  if (userType === 'VENDOR') return <Navigate to="/admin/overview" replace />;
  if (portal === 'DOCTOR' || hasRole('DOCTOR')) return <Navigate to="/doctor/dashboard" replace />;
  return <Navigate to="/reception/dashboard" replace />;
};

export const App: React.FC = () => {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <StatusProvider>
          <AuthProvider>
            <RealtimeSyncManager />
            <Routes>
            {/* Root Intelligent Redirection */}
            <Route path="/" element={<RootDispatcher />} />

            {/* 1. SEPARATE ROLE LOGINS & ACCOUNT RECOVERY */}
            <Route path="/reception/login" element={<ReceptionLogin />} />
            <Route path="/doctor/login" element={<DoctorLogin />} />
            <Route path="/admin/login" element={<AdminLogin />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/onboarding" element={<OnboardingWizard />} />
            <Route path="/login" element={<Navigate to="/reception/login" replace />} />

            {/* 2. RECEPTIONIST DASHBOARD ROUTE TREE (/reception/*) */}
            <Route
              path="/reception"
              element={
                <ReceptionGuard>
                  <ReceptionShell />
                </ReceptionGuard>
              }
            >
              <Route index element={<Navigate to="/reception/dashboard" replace />} />
              <Route path="dashboard" element={<ReceptionDashboard />} />
              <Route path="queue" element={<ReceptionDashboard />} />
              <Route path="register" element={<ReceptionDashboard />} />
              <Route path="appointments" element={<AppointmentsPage />} />
              <Route path="patients" element={<PatientsPage />} />
              <Route path="billing" element={<ReceptionBilling />} />
              <Route path="documents" element={<DocumentsPage />} />
              <Route path="prescriptions" element={<PrescriptionsPage />} />
              <Route path="followups" element={<ReceptionFollowups />} />
              <Route path="whatsapp" element={<ReceptionWhatsApp />} />
              <Route path="whatsapp-ai" element={<WhatsAppAIAssistantPage />} />
            </Route>

            {/* 3. DOCTOR DASHBOARD ROUTE TREE (/doctor/*) */}
            <Route
              path="/doctor"
              element={
                <DoctorGuard>
                  <DoctorShell />
                </DoctorGuard>
              }
            >
              <Route index element={<Navigate to="/doctor/dashboard" replace />} />
              <Route path="dashboard" element={<DoctorHome />} />
              <Route path="queue" element={<DoctorHome />} />
              <Route path="consultation" element={<DoctorConsultation />} />
              <Route path="prescriptions" element={<PrescriptionsPage />} />
              <Route path="photography" element={<PhotographyPage />} />
              <Route path="procedures" element={<ProceduresPage />} />
              <Route path="patients" element={<PatientsPage />} />
              <Route path="documents" element={<DocumentsPage />} />
              <Route path="reports" element={<ReportsPage />} />
              <Route path="whatsapp-ai" element={<WhatsAppAIAssistantPage />} />
              <Route path="settings" element={<SettingsPage />} />
            </Route>

            {/* 4. VENDOR SUPER ADMIN ROUTE TREE (/admin/*) */}
            <Route
              path="/admin"
              element={
                <VendorGuard>
                  <AdminShell />
                </VendorGuard>
              }
            >
              <Route index element={<Navigate to="/admin/overview" replace />} />
              <Route path="overview" element={<AdminOverviewPage />} />
              <Route path="clinics" element={<AdminClinicsPage />} />
              <Route path="monitoring" element={<AdminMonitoringPage />} />
              <Route path="tickets" element={<AdminTicketsPage />} />
              <Route path="support" element={<AdminSupportPage />} />
              <Route path="users" element={<AdminUsersPage />} />
            </Route>

            {/* 5. LEGACY BACKWARD COMPATIBLE CLINIC ROUTES */}
            <Route
              path="/legacy"
              element={
                <ReceptionGuard>
                  <AppShell />
                </ReceptionGuard>
              }
            >
              <Route path="dashboard" element={<Dashboard />} />
              <Route path="reception" element={<ReceptionPage />} />
              <Route path="patients" element={<PatientsPage />} />
              <Route path="appointments" element={<AppointmentsPage />} />
              <Route path="consultations" element={<DoctorGuard><ConsultationsPage /></DoctorGuard>} />
              <Route path="photography" element={<DoctorGuard><PhotographyPage /></DoctorGuard>} />
              <Route path="prescriptions" element={<DoctorGuard><PrescriptionsPage /></DoctorGuard>} />
              <Route path="procedures" element={<DoctorGuard><ProceduresPage /></DoctorGuard>} />
              <Route path="billing" element={<BillingPage />} />
              <Route path="pharmacy" element={<InventoryPage />} />
              <Route path="messages" element={<MessagesPage />} />
              <Route path="whatsapp-ai" element={<WhatsAppAIAssistantPage />} />
              <Route path="reports" element={<DoctorGuard><ReportsPage /></DoctorGuard>} />
              <Route path="documents" element={<DocumentsPage />} />
              <Route path="settings" element={<DoctorGuard><SettingsPage /></DoctorGuard>} />
            </Route>

            {/* Catch-All */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AuthProvider>
      </StatusProvider>
    </BrowserRouter>
  </ErrorBoundary>
  );
};
