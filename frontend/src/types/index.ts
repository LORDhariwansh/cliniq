export interface UserProfile {
  id: string;
  clinic_id: string;
  clinic_name: string;
  username: string;
  email?: string;
  full_name: string;
  phone?: string;
  roles: string[];
  permissions: string[];
  is_active: boolean;
  is_superuser: boolean;
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
}

export interface AuthResponse {
  token: TokenResponse;
  user: UserProfile;
}

export interface SystemHealth {
  status: 'healthy' | 'degraded' | 'offline';
  service: string;
  version: string;
  environment: string;
  timestamp: string;
  database: string;
  free_disk_space_gb: number;
  offline_ready: boolean;
  clinic_name: string;
  integrations: {
    whatsapp_configured: boolean;
    sms_configured: boolean;
  };
}

export interface ClinicSettings {
  currency: string;
  currency_symbol: string;
  timezone: string;
  default_consultation_fee: number;
  default_follow_up_fee: number;
  default_appointment_duration: number;
  working_hours: Record<string, { start: string; end: string }>;
  weekly_holidays: string[];
  invoice_prefix: string;
  patient_id_prefix: string;
  prescription_prefix: string;
  receipt_prefix: string;
  default_tax_rate: number;
  prescription_footer?: string;
  invoice_footer?: string;
  payment_methods: string[];
  print_format: string;
  google_maps_url?: string;
  emergency_contact?: string;
  emergency_instructions?: string;
  parking_info?: string;
  home_consultation_available?: boolean;
  lab_test_info?: string;
  departments?: string[];
}

export interface ClinicInfo {
  id: string;
  name: string;
  code: string;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  state?: string;
  postal_code?: string;
  tax_id?: string;
  logo_url?: string;
  is_active: boolean;
  settings?: ClinicSettings;
}


export interface VendorUser {
  id: string;
  username: string;
  email: string;
  full_name: string;
  phone?: string;
  role: 'SUPER_ADMIN' | 'SUPPORT';
  is_active: boolean;
  user_type: 'VENDOR';
}

export interface VendorAuthResponse {
  token: TokenResponse;
  user: VendorUser;
}

export interface ClinicInstallation {
  id: string;
  clinic_id: string;
  clinic_name: string;
  installation_id: string;
  machine_name?: string;
  app_version: string;
  os_version: string;
  database_engine: string;
  status: 'ONLINE' | 'OFFLINE' | 'DEGRADED' | 'MAINTENANCE';
  last_heartbeat_at: string;
  database_status: string;
  backup_status: string;
  last_backup_at?: string;
  integration_status: string;
  license_type: string;
  license_key?: string;
  license_expires_at?: string;
  is_active: boolean;
  notes?: string;
}

export interface SupportTicket {
  id: string;
  ticket_number: string;
  clinic_id: string;
  clinic_name: string;
  title: string;
  issue_category: string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  status: 'OPEN' | 'IN_PROGRESS' | 'WAITING_ON_CLINIC' | 'RESOLVED' | 'CLOSED';
  description: string;
  reported_by?: string;
  assigned_to_id?: string;
  assigned_to_name?: string;
  resolution_notes?: string;
  resolved_at?: string;
  created_at: string;
  updated_at: string;
}

export interface AdminOverview {
  total_clinics: number;
  active_installations: number;
  offline_installations: number;
  degraded_installations: number;
  version_distribution: Record<string, number>;
  integration_health: {
    whatsapp: string;
    whatsapp_phone_id?: string;
    sms: string;
    database: string;
    file_storage: string;
  };
  backup_health: {
    last_backup_time: string;
    total_backups: number;
    status: string;
    auto_backup_interval: string;
  };
  pending_tickets_count: number;
  critical_tickets_count: number;
  recent_errors_count: number;
}

export interface AdminMonitoring {
  system_status: string;
  api_health: string;
  database_status: string;
  database_version: string;
  free_disk_space_gb: number;
  app_version: string;
  active_workers: number;
  whatsapp_status: string;
  sms_status: string;
  recent_error_logs: Array<{
    id: string;
    timestamp: string;
    action: string;
    entity: string;
    details: string;
    ip_address: string;
  }>;
  active_sessions_count: number;
}
