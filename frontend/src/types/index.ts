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
