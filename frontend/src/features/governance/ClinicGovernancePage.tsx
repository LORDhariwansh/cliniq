import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileSearch,
  History,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
  UserX,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/api';
import { triggerCsvDownload } from '../../lib/gstCalculator';
import { getAuditLogsCsvTable } from '../../lib/phase5Helpers';
import { FormField, INPUT_CONTROL_CLASS } from '../../components/forms/FormField';
import { PageHeader } from '../../components/shared/PageHeader';
import { SearchBar } from '../../components/shared/SearchBar';
import { StatCard } from '../../components/shared/StatCard';
import { DataColumn, DataTable } from '../../components/tables/DataTable';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { Tabs } from '../../components/ui/Tabs';
import { useToast } from '../../components/ui/ToastNotification';

export const ClinicGovernancePage: React.FC = () => {
  const { hasRole } = useAuth();
  const { notify } = useToast();
  const isAdmin = hasRole('ADMIN');

  const [tab, setTab] = useState<'staff' | 'roles' | 'logins' | 'audit'>('staff');
  const [staff, setStaff] = useState<any[]>([]);
  const [rolesData, setRolesData] = useState<{ roles: any[]; permissions: any[] }>({
    roles: [],
    permissions: [],
  });
  const [loginHistory, setLoginHistory] = useState<{ sessions: any[]; auth_events: any[] }>({
    sessions: [],
    auth_events: [],
  });
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const [addStaffOpen, setAddStaffOpen] = useState(false);
  const [staffForm, setStaffForm] = useState({
    full_name: '',
    email: '',
    phone: '',
    password: '',
    role: 'RECEPTIONIST',
  });
  const [creatingStaff, setCreatingStaff] = useState(false);

  const [selectedRoleId, setSelectedRoleId] = useState<string>('');
  const [rolePermSelection, setRolePermSelection] = useState<string[]>([]);
  const [savingRolePerms, setSavingRolePerms] = useState(false);
  const [newRoleOpen, setNewRoleOpen] = useState(false);
  const [newRoleForm, setNewRoleForm] = useState({ name: '', description: '' });

  const [auditQuery, setAuditQuery] = useState('');
  const [auditAction, setAuditAction] = useState('');
  const [auditEntity, setAuditEntity] = useState('');
  const [auditActorId, setAuditActorId] = useState('');
  const [auditStart, setAuditStart] = useState('');
  const [auditEnd, setAuditEnd] = useState('');

  const loadGovernance = async () => {
    setLoading(true);
    try {
      const [staffList, rolesRes, loginsRes, auditRes] = await Promise.all([
        apiRequest<any[]>('/governance/staff').catch(() => []),
        apiRequest<any>('/governance/roles').catch(() => ({ roles: [], permissions: [] })),
        apiRequest<any>('/governance/login-history').catch(() => ({ sessions: [], auth_events: [] })),
        apiRequest<any[]>('/governance/audit-logs?limit=200').catch(() => []),
      ]);
      setStaff(Array.isArray(staffList) ? staffList : []);
      const rObj = rolesRes && Array.isArray(rolesRes.roles) ? rolesRes : { roles: [], permissions: [] };
      setRolesData(rObj);
      if (rObj.roles.length > 0 && !selectedRoleId) {
        const initial = rObj.roles[0];
        setSelectedRoleId(initial.id);
        setRolePermSelection(Array.isArray(initial.permission_codes) ? initial.permission_codes : []);
      }
      setLoginHistory(loginsRes || { sessions: [], auth_events: [] });
      setAuditLogs(Array.isArray(auditRes) ? auditRes : []);
    } catch (err: any) {
      notify(err?.message || 'Unable to load clinic governance controls', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadGovernance();
  }, []);

  const fetchFilteredAuditLogs = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ limit: '250' });
      if (auditAction) qs.set('action', auditAction);
      if (auditEntity) qs.set('entity_type', auditEntity);
      if (auditActorId) qs.set('user_id', auditActorId);
      if (auditStart) qs.set('start_date', auditStart);
      if (auditEnd) qs.set('end_date', auditEnd);
      if (auditQuery.trim()) qs.set('q', auditQuery.trim());
      const rows = await apiRequest<any[]>(`/governance/audit-logs?${qs.toString()}`);
      setAuditLogs(Array.isArray(rows) ? rows : []);
    } catch (err: any) {
      notify(err?.message || 'Unable to filter audit logs', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staffForm.full_name.trim() || !staffForm.email.trim() || staffForm.password.length < 8) {
      notify('Enter full name, valid email, and a password of at least 8 characters.', 'warning');
      return;
    }
    setCreatingStaff(true);
    try {
      await apiRequest('/governance/staff', {
        method: 'POST',
        body: JSON.stringify({
          full_name: staffForm.full_name.trim(),
          email: staffForm.email.trim().toLowerCase(),
          phone: staffForm.phone.trim() || null,
          password: staffForm.password,
          role: staffForm.role,
        }),
      });
      notify(`Created ${staffForm.role} account for ${staffForm.full_name}.`, 'success');
      setAddStaffOpen(false);
      setStaffForm({ full_name: '', email: '', phone: '', password: '', role: 'RECEPTIONIST' });
      await loadGovernance();
    } catch (err: any) {
      notify(err?.message || 'Unable to create staff account', 'error');
    } finally {
      setCreatingStaff(false);
    }
  };

  const handleUpdateStaffRole = async (userId: string, roleName: string) => {
    try {
      await apiRequest('/governance/staff', {
        method: 'PATCH',
        body: JSON.stringify({ user_id: userId, role: roleName }),
      });
      notify(`Updated staff role to ${roleName}.`, 'success');
      await loadGovernance();
    } catch (err: any) {
      notify(err?.message || 'Unable to update staff role', 'error');
    }
  };

  const handleToggleStaffActive = async (member: any) => {
    try {
      const nextState = !member.is_active;
      await apiRequest('/governance/staff', {
        method: 'PATCH',
        body: JSON.stringify({ user_id: member.id, is_active: nextState }),
      });
      notify(`${member.full_name} ${nextState ? 'activated' : 'deactivated'}.`, 'success');
      await loadGovernance();
    } catch (err: any) {
      notify(err?.message || 'Unable to change staff status', 'error');
    }
  };

  const selectedRole = useMemo(
    () => rolesData.roles.find((r) => r.id === selectedRoleId) || null,
    [rolesData.roles, selectedRoleId],
  );

  const permissionsByCategory = useMemo(() => {
    const map: Record<string, any[]> = {};
    (rolesData.permissions || []).forEach((p) => {
      const cat = p.category || 'General';
      if (!map[cat]) map[cat] = [];
      map[cat].push(p);
    });
    return map;
  }, [rolesData.permissions]);

  const handleSelectRole = (r: any) => {
    setSelectedRoleId(r.id);
    setRolePermSelection(Array.isArray(r.permission_codes) ? r.permission_codes : []);
  };

  const togglePermissionCode = (code: string) => {
    setRolePermSelection((prev) => (prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]));
  };

  const handleSaveRolePermissions = async () => {
    if (!selectedRole) return;
    setSavingRolePerms(true);
    try {
      await apiRequest('/governance/roles', {
        method: 'PUT',
        body: JSON.stringify({
          id: selectedRole.id,
          name: selectedRole.name,
          description: selectedRole.description,
          permission_codes: rolePermSelection,
        }),
      });
      notify(`Permissions saved for role ${selectedRole.name}.`, 'success');
      await loadGovernance();
    } catch (err: any) {
      notify(err?.message || 'Unable to save role permissions', 'error');
    } finally {
      setSavingRolePerms(false);
    }
  };

  const handleCreateCustomRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoleForm.name.trim()) {
      notify('Custom role name is required.', 'warning');
      return;
    }
    setSavingRolePerms(true);
    try {
      const res = await apiRequest<any>('/governance/roles', {
        method: 'POST',
        body: JSON.stringify({
          name: newRoleForm.name.trim().toUpperCase().replace(/\s+/g, '_'),
          description: newRoleForm.description.trim() || 'Custom clinic role',
          permission_codes: ['patients:read'],
        }),
      });
      notify(`Created custom role ${res?.name || newRoleForm.name}.`, 'success');
      setNewRoleOpen(false);
      setNewRoleForm({ name: '', description: '' });
      await loadGovernance();
      if (res?.role_id) {
        setSelectedRoleId(res.role_id);
        setRolePermSelection(['patients:read']);
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to create custom role', 'error');
    } finally {
      setSavingRolePerms(false);
    }
  };

  const handleExportAuditCsv = () => {
    const { headers, rows } = getAuditLogsCsvTable(auditLogs);
    triggerCsvDownload(`CLINIQ_Audit_Logs_${new Date().toLocaleDateString('en-CA')}.csv`, headers, rows);
    notify('Audit log CSV report exported.', 'success');
  };

  const roleChoices = useMemo(() => {
    const defaults = ['ADMIN', 'DOCTOR', 'RECEPTIONIST', 'PHARMACIST', 'ACCOUNTANT'];
    const dbNames = rolesData.roles.map((r) => r.name);
    const merged = Array.from(new Set([...defaults, ...dbNames]));
    return merged.map((name) => ({ value: name, label: name }));
  }, [rolesData.roles]);

  const staffColumns: DataColumn<any>[] = [
    {
      key: 'name',
      header: 'Staff Member',
      render: (m) => (
        <div>
          <p className="font-bold text-slate-900">{m.full_name}</p>
          <p className="text-[11px] text-slate-500">
            {m.email} {m.phone ? `• ${m.phone}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'role',
      header: 'Assigned Role',
      render: (m) => {
        const currentRole = m.roles?.[0] || 'RECEPTIONIST';
        return isAdmin && !m.is_superuser ? (
          <select
            value={currentRole}
            onChange={(e) => handleUpdateStaffRole(m.id, e.target.value)}
            className="text-xs font-bold rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-slate-800"
          >
            {roleChoices.map((rc) => (
              <option key={rc.value} value={rc.value}>
                {rc.label}
              </option>
            ))}
          </select>
        ) : (
          <StatusBadge status={currentRole} domain="general" />
        );
      },
    },
    {
      key: 'lastLogin',
      header: 'Last Login',
      render: (m) => (
        <span className="font-mono text-xs text-slate-600">
          {m.last_login_at ? String(m.last_login_at).slice(0, 16).replace('T', ' ') : 'Never'}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (m) => <StatusBadge status={m.is_active ? 'ACTIVE' : 'INACTIVE'} domain="general" />,
    },
    {
      key: 'action',
      header: 'Access Control',
      align: 'right',
      render: (m) =>
        isAdmin && !m.is_superuser ? (
          <Button
            size="sm"
            variant="outline"
            leftIcon={m.is_active ? <UserX className="w-3.5 h-3.5 text-rose-600" /> : <UserCheck className="w-3.5 h-3.5 text-emerald-600" />}
            onClick={() => handleToggleStaffActive(m)}
          >
            {m.is_active ? 'Deactivate' : 'Activate'}
          </Button>
        ) : (
          <span className="text-[11px] font-semibold text-slate-400">Primary Owner</span>
        ),
    },
  ];

  const auditColumns: DataColumn<any>[] = [
    {
      key: 'ts',
      header: 'Timestamp',
      render: (a) => (
        <span className="font-mono text-[11px] text-slate-600 whitespace-nowrap">
          {String(a.created_at || '').slice(0, 19).replace('T', ' ')}
        </span>
      ),
    },
    {
      key: 'actor',
      header: 'User / Staff',
      render: (a) => (
        <div>
          <p className="font-bold text-xs text-slate-900">{a.actor_name || 'System'}</p>
          <p className="text-[11px] text-slate-500">{a.actor_email || ''}</p>
        </div>
      ),
    },
    {
      key: 'action',
      header: 'Action',
      render: (a) => <StatusBadge status={a.action} domain="general" />,
    },
    {
      key: 'entity',
      header: 'Record',
      render: (a) => (
        <div>
          <p className="text-xs font-semibold text-slate-800">{a.entity_type || 'System'}</p>
          <p className="font-mono text-[10px] text-slate-400">{String(a.entity_id || '').slice(0, 18)}</p>
        </div>
      ),
    },
    {
      key: 'details',
      header: 'Details',
      render: (a) => <span className="text-xs text-slate-700">{a.details || '—'}</span>,
    },
  ];

  if (!isAdmin) {
    return (
      <div className="max-w-3xl mx-auto mt-10 bg-white rounded-2xl border border-rose-200 p-8 text-center space-y-3">
        <Lock className="w-8 h-8 text-rose-600 mx-auto" />
        <h2 className="text-lg font-bold text-slate-900">Clinic Administrator Access Required</h2>
        <p className="text-xs text-slate-600">
          Only Clinic Administrators (ADMIN) can manage staff roles, custom permissions, and clinic-wide audit trails.
        </p>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Administration', to: '/reception/dashboard' }, { label: 'Governance & Security' }]}
        title="Staff, Role Permissions & Audit Log Viewer"
        description="Provision Admin, Doctor, Receptionist, Pharmacist, Accountant & custom roles, track logins, and inspect immutable clinical/billing audit trails."
        secondaryActions={
          <Button variant="outline" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={loadGovernance}>
            Refresh
          </Button>
        }
        primaryAction={
          tab === 'audit' ? (
            <Button leftIcon={<Download className="w-4 h-4" />} onClick={handleExportAuditCsv}>
              Export Audit CSV
            </Button>
          ) : tab === 'roles' ? (
            <Button leftIcon={<Plus className="w-4 h-4" />} onClick={() => setNewRoleOpen(true)}>
              New Custom Role
            </Button>
          ) : (
            <Button leftIcon={<UserPlus className="w-4 h-4" />} onClick={() => setAddStaffOpen(true)}>
              Add Staff User
            </Button>
          )
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Active Staff Users"
          value={staff.filter((s) => s.is_active).length}
          subtitle={`${staff.length} total accounts`}
          tone="blue"
          icon={<Users className="w-5 h-5" />}
        />
        <StatCard
          label="Configured Roles"
          value={rolesData.roles.length}
          subtitle={`${rolesData.permissions.length} granular permissions`}
          tone="teal"
          icon={<KeyRound className="w-5 h-5" />}
        />
        <StatCard
          label="Login Sessions Tracked"
          value={loginHistory.auth_events.length + loginHistory.sessions.length}
          subtitle="Recent auth activity & sessions"
          tone="amber"
          icon={<History className="w-5 h-5" />}
        />
        <StatCard
          label="Append-Only Audit Events"
          value={auditLogs.length}
          subtitle="EMR access, billing & Rx trail"
          tone="green"
          icon={<ShieldCheck className="w-5 h-5" />}
        />
      </div>

      <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
        <Tabs
          activeId={tab}
          onChange={setTab}
          items={[
            { id: 'staff', label: 'Staff Directory', count: staff.length },
            { id: 'roles', label: 'Roles & Permissions', count: rolesData.roles.length },
            { id: 'logins', label: 'Login History', count: loginHistory.auth_events.length },
            { id: 'audit', label: 'Activity Audit Logs', count: auditLogs.length },
          ]}
        />
      </div>

      {tab === 'staff' && (
        <DataTable columns={staffColumns} rows={staff} rowKey={(r) => r.id} loading={loading} emptyTitle="No staff users found" />
      )}

      {tab === 'roles' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-4 bg-white rounded-2xl border border-slate-200/80 p-4 space-y-2">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-500">Clinic Roles</h3>
              <Button size="sm" variant="ghost" leftIcon={<Plus className="w-3.5 h-3.5" />} onClick={() => setNewRoleOpen(true)}>
                Custom
              </Button>
            </div>
            {rolesData.roles.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => handleSelectRole(r)}
                className={`w-full text-left p-3 rounded-xl border transition-colors ${
                  selectedRoleId === r.id ? 'bg-blue-50 border-blue-300 text-blue-950' : 'bg-slate-50/70 border-slate-200/70 hover:bg-slate-100'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm">{r.name}</span>
                  <span className="text-[11px] font-mono text-slate-500">{r.user_count} users</span>
                </div>
                <p className="text-[11px] text-slate-600 mt-0.5">{r.description || 'Clinic role'}</p>
              </button>
            ))}
          </div>

          <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
            {selectedRole ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      Permissions for <span className="text-blue-700">{selectedRole.name}</span>
                    </h3>
                    <p className="text-xs text-slate-500">{selectedRole.description}</p>
                  </div>
                  <Button loading={savingRolePerms} leftIcon={<CheckCircle2 className="w-4 h-4" />} onClick={handleSaveRolePermissions}>
                    Save Permissions
                  </Button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {Object.entries(permissionsByCategory).map(([category, perms]) => (
                    <div key={category} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2">
                      <p className="text-xs font-extrabold uppercase tracking-wider text-slate-600">{category}</p>
                      <div className="space-y-1.5">
                        {perms.map((p: any) => (
                          <label key={p.code} className="flex items-start gap-2 text-xs cursor-pointer">
                            <input
                              type="checkbox"
                              className="mt-0.5"
                              checked={rolePermSelection.includes(p.code)}
                              disabled={selectedRole.name === 'ADMIN' && p.code === 'admin:all'}
                              onChange={() => togglePermissionCode(p.code)}
                            />
                            <span>
                              <span className="font-semibold text-slate-900">{p.name}</span>{' '}
                              <span className="font-mono text-[10px] text-slate-400">({p.code})</span>
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p className="text-xs text-slate-500">Select a role on the left to inspect or customize permissions.</p>
            )}
          </div>
        </div>
      )}

      {tab === 'logins' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Recorded Login Sessions</h3>
            {loginHistory.sessions.length === 0 ? (
              <p className="text-xs text-slate-500">New staff logins will record device sessions here once Migration 0026 is applied.</p>
            ) : (
              <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                {loginHistory.sessions.map((s) => (
                  <div key={s.id} className="py-2.5 text-xs space-y-0.5">
                    <div className="flex justify-between font-bold text-slate-900">
                      <span>{s.full_name} ({s.email})</span>
                      <span className="font-mono text-[11px] text-slate-500">{String(s.created_at || '').slice(0, 16).replace('T', ' ')}</span>
                    </div>
                    <p className="text-[11px] text-slate-500 truncate">{s.user_agent || 'Desktop/Browser'} • JTI: {s.token_jti}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">Sign-In &amp; Sign-Out Audit Events</h3>
            {loginHistory.auth_events.length === 0 ? (
              <p className="text-xs text-slate-500">No LOGIN/LOGOUT events recorded yet.</p>
            ) : (
              <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                {loginHistory.auth_events.map((ev) => (
                  <div key={ev.id} className="py-2.5 text-xs flex items-start justify-between gap-2">
                    <div>
                      <p className="font-bold text-slate-900">{ev.full_name || 'Staff'}</p>
                      <p className="text-slate-600">{ev.details}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <StatusBadge status={ev.action} domain="general" />
                      <p className="font-mono text-[10px] text-slate-400 mt-1">{String(ev.created_at || '').slice(0, 16).replace('T', ' ')}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="space-y-4">
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900">
            <span className="inline-flex items-center gap-2 font-semibold">
              <ShieldCheck className="w-4 h-4 text-emerald-700" />
              Immutable Append-Only Audit History: PostgreSQL database triggers prohibit modifying or deleting recorded audit entries.
            </span>
            <Button size="sm" variant="outline" leftIcon={<Download className="w-3.5 h-3.5" />} onClick={handleExportAuditCsv}>
              Export Filtered CSV
            </Button>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3">
            <SearchBar value={auditQuery} onChange={setAuditQuery} placeholder="Search actor name, details, action, or entity..." />
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
              <FormField label="Action">
                <select value={auditAction} onChange={(e) => setAuditAction(e.target.value)} className={INPUT_CONTROL_CLASS}>
                  <option value="">All Actions</option>
                  <option value="LOGIN">LOGIN</option>
                  <option value="LOGOUT">LOGOUT</option>
                  <option value="VIEW_CHART">VIEW_CHART (Patient Access)</option>
                  <option value="CREATE_INVOICE">CREATE_INVOICE</option>
                  <option value="DISPENSE_PHARMACY">DISPENSE_PHARMACY</option>
                  <option value="CREATE_BRANCH">CREATE_BRANCH</option>
                  <option value="ENROLL_MEMBERSHIP">ENROLL_MEMBERSHIP</option>
                  <option value="UPSERT_ROLE_PERMISSIONS">UPSERT_ROLE_PERMISSIONS</option>
                </select>
              </FormField>
              <FormField label="Entity Type">
                <select value={auditEntity} onChange={(e) => setAuditEntity(e.target.value)} className={INPUT_CONTROL_CLASS}>
                  <option value="">All Entities</option>
                  <option value="PatientRecord">PatientRecord</option>
                  <option value="AuthSession">AuthSession</option>
                  <option value="Invoice">Invoice</option>
                  <option value="Prescription">Prescription</option>
                  <option value="PharmacySale">PharmacySale</option>
                  <option value="Branch">Branch</option>
                  <option value="Role">Role</option>
                </select>
              </FormField>
              <FormField label="Staff Actor">
                <select value={auditActorId} onChange={(e) => setAuditActorId(e.target.value)} className={INPUT_CONTROL_CLASS}>
                  <option value="">All Staff</option>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>{s.full_name}</option>
                  ))}
                </select>
              </FormField>
              <FormField label="From Date">
                <input type="date" value={auditStart} onChange={(e) => setAuditStart(e.target.value)} className={INPUT_CONTROL_CLASS} />
              </FormField>
              <div className="flex items-end gap-2">
                <FormField label="To Date" className="flex-1">
                  <input type="date" value={auditEnd} onChange={(e) => setAuditEnd(e.target.value)} className={INPUT_CONTROL_CLASS} />
                </FormField>
                <Button size="sm" leftIcon={<FileSearch className="w-3.5 h-3.5" />} onClick={fetchFilteredAuditLogs}>
                  Filter
                </Button>
              </div>
            </div>
          </div>

          <DataTable columns={auditColumns} rows={auditLogs} rowKey={(r) => r.id} loading={loading} emptyTitle="No matching audit events" />
        </div>
      )}

      <Modal
        isOpen={addStaffOpen}
        onClose={() => setAddStaffOpen(false)}
        title="Provision New Staff Account"
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setAddStaffOpen(false)}>Cancel</Button>
            <Button type="submit" form="add-staff-form" loading={creatingStaff}>Create Staff Account</Button>
          </div>
        }
      >
        <form id="add-staff-form" onSubmit={handleCreateStaff} className="space-y-4">
          <FormField label="Full Name" required>
            <input
              placeholder="e.g. Ananya Kulkarni"
              value={staffForm.full_name}
              onChange={(e) => setStaffForm((p) => ({ ...p, full_name: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
              required
            />
          </FormField>
          <FormField label="Work Email" required>
            <input
              type="email"
              placeholder="staff@clinic.in"
              value={staffForm.email}
              onChange={(e) => setStaffForm((p) => ({ ...p, email: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
              required
            />
          </FormField>
          <FormField label="Mobile Number">
            <input
              value={staffForm.phone}
              onChange={(e) => setStaffForm((p) => ({ ...p, phone: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Assign Role" required>
            <select
              value={staffForm.role}
              onChange={(e) => setStaffForm((p) => ({ ...p, role: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            >
              {roleChoices.map((rc) => (
                <option key={rc.value} value={rc.value}>{rc.label}</option>
              ))}
            </select>
          </FormField>
          <FormField label="Temporary Password" required>
            <input
              type="password"
              placeholder="Minimum 8 characters"
              value={staffForm.password}
              onChange={(e) => setStaffForm((p) => ({ ...p, password: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
              required
            />
          </FormField>
        </form>
      </Modal>

      <Modal
        isOpen={newRoleOpen}
        onClose={() => setNewRoleOpen(false)}
        title="Create Custom Clinic Role"
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setNewRoleOpen(false)}>Cancel</Button>
            <Button type="submit" form="new-role-form" loading={savingRolePerms}>Create Role</Button>
          </div>
        }
      >
        <form id="new-role-form" onSubmit={handleCreateCustomRole} className="space-y-4">
          <FormField label="Role Identifier" required>
            <input
              placeholder="e.g. LAB_TECHNICIAN or NURSE_COORDINATOR"
              value={newRoleForm.name}
              onChange={(e) => setNewRoleForm((p) => ({ ...p, name: e.target.value.toUpperCase() }))}
              className={INPUT_CONTROL_CLASS}
              required
            />
          </FormField>
          <FormField label="Description">
            <input
              placeholder="Scope of clinic responsibilities..."
              value={newRoleForm.description}
              onChange={(e) => setNewRoleForm((p) => ({ ...p, description: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
        </form>
      </Modal>
    </div>
  );
};
