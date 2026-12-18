import React, { createContext, useContext, useState, useEffect } from 'react';
import { UserProfile, VendorUser } from '../types';
import {
  getSupabaseClient,
  isSupabaseReady,
  hydrateRuntimeSupabaseConfig,
} from '../lib/supabase';
import { setStoredToken, clearStoredToken } from '../lib/api';

type AnyUser = (UserProfile & { user_type?: 'CLINIC' }) | VendorUser;

interface AuthContextType {
  user: AnyUser | null;
  token: string | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  userType: 'CLINIC' | 'VENDOR' | null;
  portal: 'RECEPTION' | 'DOCTOR' | 'PHARMACIST' | 'VENDOR' | null;
  login: (username: string, password: string) => Promise<UserProfile>;
  receptionLogin: (username: string, password: string) => Promise<UserProfile>;
  doctorLogin: (username: string, password: string) => Promise<UserProfile>;
  pharmacistLogin: (username: string, password: string) => Promise<UserProfile>;
  vendorLogin: (username: string, password: string) => Promise<VendorUser>;
  quickPinLogin: (userId: string, pin: string) => Promise<UserProfile>;
  resetPassword: (email: string) => Promise<void>;
  logout: () => Promise<void>;
  hasPermission: (permissionCode: string) => boolean;
  hasRole: (roleName: string) => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function toLoginEmail(identifier: string): string {
  const cleaned = identifier.trim().toLowerCase();
  if (!cleaned) return '';
  return cleaned.includes('@') ? cleaned : `${cleaned}@cliniq.local`;
}

function normalizeUserProfile(raw: any): UserProfile {
  return {
    id: String(raw.id),
    clinic_id: String(raw.clinic_id),
    clinic_name: String(raw.clinic_name || 'CLINIQ Clinic'),
    username: String(raw.username || raw.email || ''),
    email: raw.email || undefined,
    full_name: String(raw.full_name || 'Clinic User'),
    phone: raw.phone || undefined,
    roles: Array.isArray(raw.roles) ? raw.roles.map((r: any) => String(r).toUpperCase()) : [],
    permissions: Array.isArray(raw.permissions) ? raw.permissions.map((p: any) => String(p)) : [],
    is_active: Boolean(raw.is_active),
    is_superuser: Boolean(raw.is_superuser),
  };
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AnyUser | null>(() => {
    const saved = localStorage.getItem('ponytail_user');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch {
        return null;
      }
    }
    return null;
  });

  const [userType, setUserType] = useState<'CLINIC' | 'VENDOR' | null>(() => {
    return (localStorage.getItem('ponytail_user_type') as 'CLINIC' | 'VENDOR') || null;
  });

  const [portal, setPortal] = useState<'RECEPTION' | 'DOCTOR' | 'PHARMACIST' | 'VENDOR' | null>(() => {
    return (localStorage.getItem('ponytail_portal') as 'RECEPTION' | 'DOCTOR' | 'PHARMACIST' | 'VENDOR') || null;
  });

  const [token, setToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const clearSessionState = () => {
    clearStoredToken();
    localStorage.removeItem('ponytail_user');
    localStorage.removeItem('ponytail_user_type');
    localStorage.removeItem('ponytail_portal');
    setUser(null);
    setUserType(null);
    setPortal(null);
    setToken(null);
  };

  const loadSupabaseProfile = async (
    accessToken: string,
    targetPortal?: 'RECEPTION' | 'DOCTOR' | 'PHARMACIST' | 'VENDOR' | null
  ): Promise<{ profile: AnyUser; resolvedType: 'CLINIC' | 'VENDOR'; resolvedPortal: 'RECEPTION' | 'DOCTOR' | 'PHARMACIST' | 'VENDOR' }> => {
    const client = getSupabaseClient();
    if (!client) {
      throw new Error(
        'Supabase configuration missing (VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY / VITE_SUPABASE_PUBLISHABLE_KEY).'
      );
    }

    if (targetPortal === 'VENDOR') {
      const { data: vData, error: vErr } = await client.rpc('get_vendor_profile');
      if (vErr || !vData) {
        await client.auth.signOut();
        throw new Error('Access denied: Account is not registered as authorized Vendor Support personnel.');
      }
      if (!vData.is_active) {
        await client.auth.signOut();
        throw new Error('Your vendor account has been deactivated.');
      }
      const vendorProfile: VendorUser = { ...vData, user_type: 'VENDOR' };
      return { profile: vendorProfile, resolvedType: 'VENDOR', resolvedPortal: 'VENDOR' };
    }

    const { data: rawProfile, error: pErr } = await client.rpc('get_my_profile');
    if (pErr) {
      await client.auth.signOut();
      throw new Error(pErr.message || 'Unable to verify staff profile.');
    }

    if (!rawProfile) {
      // Check if user is a Vendor Support account signing in on restore
      const { data: vData } = await client.rpc('get_vendor_profile');
      if (vData && !targetPortal) {
        const vendorProfile: VendorUser = { ...vData, user_type: 'VENDOR' };
        return { profile: vendorProfile, resolvedType: 'VENDOR', resolvedPortal: 'VENDOR' };
      }
      await client.auth.signOut();
      throw new Error('No active clinic staff profile is linked to this login. Contact your Clinic Administrator.');
    }

    const profile = normalizeUserProfile(rawProfile);
    if (!profile.is_active) {
      await client.auth.signOut();
      throw new Error('This staff account is deactivated. Please contact the Clinic Administrator.');
    }

    const rolesUpper = profile.roles.map((r) => r.toUpperCase());
    if (targetPortal === 'RECEPTION') {
      const allowed = profile.is_superuser || rolesUpper.includes('RECEPTIONIST') || rolesUpper.includes('ADMIN');
      if (!allowed) {
        await client.auth.signOut();
        throw new Error('Portal access denied: Doctor-only accounts must sign in through the Doctor Portal (/doctor/login).');
      }
    } else if (targetPortal === 'DOCTOR') {
      const allowed = profile.is_superuser || rolesUpper.includes('DOCTOR') || rolesUpper.includes('ADMIN');
      if (!allowed) {
        await client.auth.signOut();
        throw new Error('Portal access denied: Account does not have Doctor or Admin privileges.');
      }
    } else if (targetPortal === 'PHARMACIST') {
      const allowed = profile.is_superuser || rolesUpper.includes('PHARMACIST') || rolesUpper.includes('ADMIN');
      if (!allowed) {
        await client.auth.signOut();
        throw new Error('Portal access denied: Pharmacy Desk requires Pharmacist or Admin role.');
      }
    }

    const inferredPortal: 'RECEPTION' | 'DOCTOR' | 'PHARMACIST' =
      targetPortal === 'DOCTOR' || targetPortal === 'RECEPTION' || targetPortal === 'PHARMACIST'
        ? targetPortal
        : rolesUpper.includes('DOCTOR')
          ? 'DOCTOR'
          : rolesUpper.includes('PHARMACIST') && !rolesUpper.includes('RECEPTIONIST')
            ? 'PHARMACIST'
            : 'RECEPTION';

    // Update last_login_at audit timestamp cleanly (best-effort)
    void client
      .from('users')
      .update({ last_login_at: new Date().toISOString() })
      .eq('id', profile.id);

    setStoredToken(accessToken);
    return { profile, resolvedType: 'CLINIC', resolvedPortal: inferredPortal };
  };

  useEffect(() => {
    let mounted = true;
    let authSubscription: { unsubscribe: () => void } | null = null;

    const setupAuth = async () => {
      if (!isSupabaseReady()) {
        await hydrateRuntimeSupabaseConfig();
      }
      const client = getSupabaseClient();
      if (!mounted) return;

      if (!isSupabaseReady() || !client) {
        clearSessionState();
        setIsLoading(false);
        return;
      }

      try {
        const { data } = await client.auth.getSession();
        const session = data?.session;
        if (!session?.access_token) {
          if (mounted) clearSessionState();
        } else {
          const savedPortal = localStorage.getItem('ponytail_portal') as 'RECEPTION' | 'DOCTOR' | 'PHARMACIST' | 'VENDOR' | null;
          const { profile, resolvedType, resolvedPortal } = await loadSupabaseProfile(
            session.access_token,
            savedPortal || undefined
          );
          if (!mounted) return;
          setToken(session.access_token);
          setStoredToken(session.access_token);
          setUser(profile);
          setUserType(resolvedType);
          setPortal(resolvedPortal);
          localStorage.setItem('ponytail_user', JSON.stringify(profile));
          localStorage.setItem('ponytail_user_type', resolvedType);
          localStorage.setItem('ponytail_portal', resolvedPortal);
        }
      } catch (err) {
        console.warn('CLINIQ session verification failed:', err);
        if (mounted) clearSessionState();
      } finally {
        if (mounted) setIsLoading(false);
      }

      authSubscription?.unsubscribe();
      const { data: authSub } = client.auth.onAuthStateChange((event, session) => {
        if (event === 'PASSWORD_RECOVERY') {
          if (window.location.pathname !== '/reset-password') {
            window.history.replaceState({}, '', `/reset-password${window.location.hash}`);
          }
          return;
        }
        if (event === 'SIGNED_OUT' || !session) {
          clearSessionState();
          return;
        }
        if (session.access_token) {
          setToken(session.access_token);
          setStoredToken(session.access_token);
        }
      });
      authSubscription = authSub?.subscription || null;
    };

    void setupAuth();

    const handleUnauthorized = () => {
      clearSessionState();
    };
    const handleConfigured = () => {
      void setupAuth();
    };
    window.addEventListener('auth:unauthorized', handleUnauthorized);
    window.addEventListener('cliniq:supabase-configured', handleConfigured);

    return () => {
      mounted = false;
      authSubscription?.unsubscribe();
      window.removeEventListener('auth:unauthorized', handleUnauthorized);
      window.removeEventListener('cliniq:supabase-configured', handleConfigured);
    };
  }, []);

  const performSupabaseLogin = async (
    identifier: string,
    password: string,
    targetPortal: 'RECEPTION' | 'DOCTOR' | 'PHARMACIST' | 'VENDOR' | null
  ) => {
    if (!isSupabaseReady()) {
      await hydrateRuntimeSupabaseConfig();
    }
    const client = getSupabaseClient();
    if (!isSupabaseReady() || !client) {
      throw new Error(
        'Supabase configuration is missing. Check VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (or VITE_SUPABASE_PUBLISHABLE_KEY), or connect at /onboarding.'
      );
    }

    const email = toLoginEmail(identifier);
    if (!email || !password) {
      throw new Error('Staff email / username and password are required.');
    }

    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error || !data.session?.access_token) {
      throw new Error(error?.message || 'Invalid credentials. Please verify your email and password.');
    }

    const { profile, resolvedType, resolvedPortal } = await loadSupabaseProfile(
      data.session.access_token,
      targetPortal
    );

    setToken(data.session.access_token);
    setStoredToken(data.session.access_token);
    setUser(profile);
    setUserType(resolvedType);
    setPortal(resolvedPortal);
    localStorage.setItem('ponytail_user', JSON.stringify(profile));
    localStorage.setItem('ponytail_user_type', resolvedType);
    localStorage.setItem('ponytail_portal', resolvedPortal);

    // Log audit event + login session on sign-in
    if (resolvedType === 'CLINIC' && 'clinic_id' in profile) {
      void client.from('audit_logs').insert({
        clinic_id: profile.clinic_id,
        user_id: profile.id,
        action: 'LOGIN',
        entity_type: 'AuthSession',
        entity_id: profile.id,
        details: `Signed into ${resolvedPortal} portal (${profile.email || profile.username})`,
      });
      void client.from('login_sessions').insert({
        user_id: profile.id,
        token_jti: data.session.access_token.slice(-24),
        user_agent: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 250) : 'Desktop/Web',
        expires_at: new Date(Date.now() + 86400000).toISOString(),
      });
    }

    return profile;
  };

  const login = async (username: string, password: string): Promise<UserProfile> => {
    return (await performSupabaseLogin(username, password, null)) as UserProfile;
  };

  const receptionLogin = async (username: string, password: string): Promise<UserProfile> => {
    return (await performSupabaseLogin(username, password, 'RECEPTION')) as UserProfile;
  };

  const doctorLogin = async (username: string, password: string): Promise<UserProfile> => {
    return (await performSupabaseLogin(username, password, 'DOCTOR')) as UserProfile;
  };

  const pharmacistLogin = async (username: string, password: string): Promise<UserProfile> => {
    return (await performSupabaseLogin(username, password, 'PHARMACIST')) as UserProfile;
  };

  const vendorLogin = async (username: string, password: string): Promise<VendorUser> => {
    return (await performSupabaseLogin(username, password, 'VENDOR')) as VendorUser;
  };

  const quickPinLogin = async (): Promise<UserProfile> => {
    throw new Error('Quick PIN login is disabled in CLINIQ Cloud mode. Sign in with your staff email and password.');
  };

  const resetPassword = async (identifier: string): Promise<void> => {
    if (!isSupabaseReady()) {
      await hydrateRuntimeSupabaseConfig();
    }
    const client = getSupabaseClient();
    if (!client) throw new Error('Supabase client unavailable');
    const email = toLoginEmail(identifier);
    if (!email || !email.includes('@')) {
      throw new Error('Enter your staff email address first to send a password reset link.');
    }
    const { error } = await client.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    if (error) throw new Error(error.message);
  };

  const logout = async () => {
    try {
      const client = getSupabaseClient();
      if (client && user && userType === 'CLINIC' && 'clinic_id' in user) {
        await client.from('audit_logs').insert({
          clinic_id: user.clinic_id,
          user_id: user.id,
          action: 'LOGOUT',
          entity_type: 'AuthSession',
          entity_id: user.id,
          details: `Signed out from ${portal || 'CLINIC'} portal`,
        });
      }
      if (client) {
        await client.auth.signOut();
      }
    } catch {
      // Clear local session regardless of network failure
    } finally {
      clearSessionState();
    }
  };

  const hasPermission = (permissionCode: string): boolean => {
    if (!user) return false;
    if ('is_superuser' in user && (user.is_superuser || user.permissions.includes('*'))) return true;
    if ('permissions' in user) return user.permissions.includes(permissionCode);
    return false;
  };

  const hasRole = (roleName: string): boolean => {
    if (!user) return false;
    if ('is_superuser' in user && user.is_superuser) return true;
    if ('roles' in user) {
      return user.roles.map((r) => r.toUpperCase()).includes(roleName.toUpperCase());
    }
    if ('role' in user) {
      return user.role.toUpperCase() === roleName.toUpperCase();
    }
    return false;
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isAuthenticated: !!user && !!token,
        isLoading,
        userType,
        portal,
        login,
        receptionLogin,
        doctorLogin,
        pharmacistLogin,
        vendorLogin,
        quickPinLogin,
        resetPassword,
        logout,
        hasPermission,
        hasRole,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
