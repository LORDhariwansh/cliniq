import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Download,
  Edit3,
  IndianRupee,
  MapPin,
  Plus,
  RefreshCw,
  Stethoscope,
  UserPlus,
  Users,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/api';
import { triggerCsvDownload, validateGstin } from '../../lib/gstCalculator';
import { BranchConsolidatedRow, getConsolidatedBranchesCsvTable } from '../../lib/phase5Helpers';
import { FormField, INPUT_CONTROL_CLASS } from '../../components/forms/FormField';
import { PageHeader } from '../../components/shared/PageHeader';
import { StatCard } from '../../components/shared/StatCard';
import { DataColumn, DataTable } from '../../components/tables/DataTable';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { Tabs } from '../../components/ui/Tabs';
import { useToast } from '../../components/ui/ToastNotification';

function firstDayOfMonthIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

function todayIso(): string {
  return new Date().toLocaleDateString('en-CA');
}

const EMPTY_BRANCH_FORM = {
  id: '',
  code: '',
  name: '',
  is_headquarters: false,
  phone: '',
  email: '',
  gstin: '',
  address: '',
  city: '',
  state: 'Maharashtra',
  postal_code: '',
  is_active: true,
};

export const BranchesManagementPage: React.FC = () => {
  const { hasRole } = useAuth();
  const { notify } = useToast();
  const isAdmin = hasRole('ADMIN');

  const [tab, setTab] = useState<'consolidated' | 'directory' | 'assignments'>('consolidated');
  const [startDate, setStartDate] = useState(firstDayOfMonthIso);
  const [endDate, setEndDate] = useState(todayIso);
  const [branches, setBranches] = useState<any[]>([]);
  const [staffAssignments, setStaffAssignments] = useState<any[]>([]);
  const [reportRows, setReportRows] = useState<BranchConsolidatedRow[]>([]);
  const [doctors, setDoctors] = useState<any[]>([]);
  const [staffUsers, setStaffUsers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const [branchModalOpen, setBranchModalOpen] = useState(false);
  const [branchForm, setBranchForm] = useState(EMPTY_BRANCH_FORM);
  const [savingBranch, setSavingBranch] = useState(false);

  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignForm, setAssignForm] = useState({
    branch_id: '',
    user_id: '',
    doctor_id: '',
    branch_role: 'STAFF',
    is_primary: true,
    can_view_all_branches: false,
  });
  const [savingAssign, setSavingAssign] = useState(false);

  const loadAll = async (s = startDate, e = endDate) => {
    setLoading(true);
    try {
      const [branchData, assignData, consolidatedData, doctorData, staffData] = await Promise.all([
        apiRequest<any[]>('/branches').catch(() => []),
        apiRequest<any[]>('/branches/staff').catch(() => []),
        apiRequest<any>(`/branches/consolidated-report?start_date=${s}&end_date=${e}`).catch(() => ({ branches: [] })),
        apiRequest<any[]>('/clinic/doctors').catch(() => []),
        isAdmin ? apiRequest<any[]>('/governance/staff').catch(() => []) : Promise.resolve([]),
      ]);
      const bList = Array.isArray(branchData) ? branchData : [];
      setBranches(bList);
      setStaffAssignments(Array.isArray(assignData) ? assignData : []);
      setReportRows(Array.isArray(consolidatedData?.branches) ? consolidatedData.branches : []);
      setDoctors(Array.isArray(doctorData) ? doctorData : []);
      setStaffUsers(Array.isArray(staffData) ? staffData : []);
      if (bList.length > 0 && !assignForm.branch_id) {
        setAssignForm((p) => ({ ...p, branch_id: bList[0].id }));
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to load multi-branch data', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const totals = useMemo(() => {
    return reportRows.reduce(
      (acc, r) => {
        acc.appointments += Number(r.appointments_count || 0);
        acc.clinicCollected += Number(r.collected_revenue || 0);
        acc.clinicBilled += Number(r.billed_revenue || 0);
        acc.pharmacyRevenue += Number(r.pharmacy_revenue || 0);
        acc.stockUnits += Number(r.stock_units ?? r.inventory_units ?? 0);
        return acc;
      },
      { appointments: 0, clinicCollected: 0, clinicBilled: 0, pharmacyRevenue: 0, stockUnits: 0 },
    );
  }, [reportRows]);

  const openCreateBranch = () => {
    setBranchForm({ ...EMPTY_BRANCH_FORM });
    setBranchModalOpen(true);
  };

  const openEditBranch = (b: any) => {
    setBranchForm({
      id: b.id,
      code: b.code || '',
      name: b.name || '',
      is_headquarters: Boolean(b.is_headquarters),
      phone: b.phone || '',
      email: b.email || '',
      gstin: b.gstin || '',
      address: b.address || '',
      city: b.city || '',
      state: b.state || 'Maharashtra',
      postal_code: b.postal_code || '',
      is_active: b.is_active !== false,
    });
    setBranchModalOpen(true);
  };

  const handleSaveBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchForm.code.trim() || !branchForm.name.trim()) {
      notify('Branch code and name are required.', 'error');
      return;
    }
    if (branchForm.gstin.trim() && !validateGstin(branchForm.gstin.trim())) {
      notify('Enter a valid 15-character Indian GSTIN or leave blank.', 'error');
      return;
    }
    setSavingBranch(true);
    try {
      const payload = {
        ...branchForm,
        code: branchForm.code.trim().toUpperCase(),
        gstin: branchForm.gstin.trim().toUpperCase() || null,
      };
      if (branchForm.id) {
        await apiRequest(`/branches/${branchForm.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        notify('Clinic branch updated.', 'success');
      } else {
        await apiRequest('/branches', { method: 'POST', body: JSON.stringify(payload) });
        notify('New clinic branch created.', 'success');
      }
      setBranchModalOpen(false);
      await loadAll();
    } catch (err: any) {
      notify(err?.message || 'Unable to save branch', 'error');
    } finally {
      setSavingBranch(false);
    }
  };

  const handleAssignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignForm.branch_id) {
      notify('Select a target branch.', 'error');
      return;
    }
    if (!assignForm.user_id && !assignForm.doctor_id) {
      notify('Select at least one staff member or doctor to assign.', 'error');
      return;
    }
    setSavingAssign(true);
    try {
      await apiRequest('/branches/assign', {
        method: 'POST',
        body: JSON.stringify({
          branch_id: assignForm.branch_id,
          user_id: assignForm.user_id || null,
          doctor_id: assignForm.doctor_id || null,
          branch_role: assignForm.branch_role,
          is_primary: assignForm.is_primary,
          can_view_all_branches: assignForm.can_view_all_branches,
        }),
      });
      notify('Branch assignment saved.', 'success');
      setAssignModalOpen(false);
      await loadAll();
    } catch (err: any) {
      notify(err?.message || 'Unable to assign staff/doctor to branch', 'error');
    } finally {
      setSavingAssign(false);
    }
  };

  const handleExportCsv = () => {
    const { headers, rows } = getConsolidatedBranchesCsvTable(reportRows, startDate, endDate);
    triggerCsvDownload(`CLINIQ_MultiBranch_Report_${startDate}_to_${endDate}.csv`, headers, rows);
    notify('Consolidated multi-branch CSV downloaded.', 'success');
  };

  const consolidatedCols: DataColumn<BranchConsolidatedRow>[] = [
    {
      key: 'name',
      header: 'Branch',
      render: (r) => (
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-blue-50 text-blue-700">{r.code}</span>
            <span className="font-bold text-slate-900">{r.name}</span>
            {r.is_headquarters && (
              <span className="text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700">HQ</span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {[r.city, r.state].filter(Boolean).join(', ') || 'Location not set'}
          </p>
        </div>
      ),
    },
    {
      key: 'team',
      header: 'Doctors / Staff',
      align: 'right',
      render: (r) => (
        <span className="text-xs font-semibold text-slate-700">
          {r.doctors_count} Docs • {r.staff_count} Staff
        </span>
      ),
    },
    {
      key: 'appts',
      header: 'Appointments',
      align: 'right',
      render: (r) => <span className="font-bold text-slate-900">{r.appointments_count}</span>,
    },
    {
      key: 'clinicRev',
      header: 'Clinic Billed / Collected',
      align: 'right',
      render: (r) => (
        <div className="text-right">
          <p className="font-bold text-emerald-700">₹{Number(r.collected_revenue || 0).toLocaleString('en-IN')}</p>
          <p className="text-[11px] text-slate-500">Billed ₹{Number(r.billed_revenue || 0).toLocaleString('en-IN')}</p>
        </div>
      ),
    },
    {
      key: 'pharmRev',
      header: 'Pharmacy Revenue',
      align: 'right',
      render: (r) => (
        <span className="font-semibold text-teal-700">₹{Number(r.pharmacy_revenue || 0).toLocaleString('en-IN')}</span>
      ),
    },
    {
      key: 'stock',
      header: 'Stock Units',
      align: 'right',
      render: (r) => <span className="font-mono text-xs">{r.stock_units ?? r.inventory_units ?? 0}</span>,
    },
  ];

  const assignmentCols: DataColumn<any>[] = [
    {
      key: 'branch',
      header: 'Branch',
      render: (a) => (
        <span className="font-semibold text-slate-900">
          {a.branch_name} <span className="font-mono text-xs text-slate-500">({a.branch_code})</span>
        </span>
      ),
    },
    {
      key: 'staff',
      header: 'Staff Member',
      render: (a) => (
        <div>
          <p className="font-bold text-slate-900">{a.staff_name}</p>
          <p className="text-[11px] text-slate-500">{a.staff_email}</p>
        </div>
      ),
    },
    { key: 'role', header: 'Branch Role', render: (a) => <StatusBadge status={a.branch_role || 'STAFF'} domain="general" /> },
    {
      key: 'scope',
      header: 'Scope',
      render: (a) => (
        <span className="text-xs text-slate-600">
          {a.is_primary ? 'Primary Branch' : 'Secondary'} {a.can_view_all_branches ? '• Cross-branch View' : ''}
        </span>
      ),
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Operations', to: '/reception/dashboard' }, { label: 'Multi-Branch' }]}
        title="Multi-Branch Management & Owner Dashboard"
        description="Manage clinic locations, branch-level staff & doctor rosters, GSTIN registrations, and consolidated group analytics."
        secondaryActions={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={() => loadAll()}>
              Refresh
            </Button>
            {isAdmin && (
              <Button variant="outline" size="sm" leftIcon={<UserPlus className="w-3.5 h-3.5" />} onClick={() => setAssignModalOpen(true)}>
                Assign Team
              </Button>
            )}
          </div>
        }
        primaryAction={
          isAdmin ? (
            <Button leftIcon={<Plus className="w-4 h-4" />} onClick={openCreateBranch}>
              Add Clinic Branch
            </Button>
          ) : (
            <Button variant="outline" leftIcon={<Download className="w-4 h-4" />} onClick={handleExportCsv}>
              Export CSV
            </Button>
          )
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Active Branches"
          value={branches.filter((b) => b.is_active !== false).length}
          subtitle={`${branches.length} total configured`}
          tone="blue"
          icon={<Building2 className="w-5 h-5" />}
        />
        <StatCard
          label="Group Appointments"
          value={totals.appointments}
          subtitle={`${doctors.length} clinic doctors`}
          tone="teal"
          icon={<Stethoscope className="w-5 h-5" />}
        />
        <StatCard
          label="Consolidated Collections"
          value={`₹${(totals.clinicCollected + totals.pharmacyRevenue).toLocaleString('en-IN')}`}
          subtitle={`Clinic ₹${totals.clinicCollected.toLocaleString('en-IN')} + Pharm ₹${totals.pharmacyRevenue.toLocaleString('en-IN')}`}
          tone="green"
          icon={<IndianRupee className="w-5 h-5" />}
        />
        <StatCard
          label="Group Stock Units"
          value={totals.stockUnits.toLocaleString('en-IN')}
          subtitle={`${staffAssignments.length} staff branch assignments`}
          tone="amber"
          icon={<Users className="w-5 h-5" />}
        />
      </div>

      <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs">
        <Tabs
          activeId={tab}
          onChange={setTab}
          items={[
            { id: 'consolidated', label: 'Consolidated Owner Report', count: reportRows.length },
            { id: 'directory', label: 'Branches Directory', count: branches.length },
            { id: 'assignments', label: 'Staff & Doctor Assignments', count: staffAssignments.length },
          ]}
        />
      </div>

      {tab === 'consolidated' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 flex flex-wrap items-end justify-between gap-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1 min-w-[260px]">
              <FormField label="Start Date">
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
              <FormField label="End Date">
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className={INPUT_CONTROL_CLASS}
                />
              </FormField>
            </div>
            <div className="flex items-center gap-2">
              <Button size="sm" loading={loading} onClick={() => loadAll(startDate, endDate)}>
                Apply Period
              </Button>
              <Button size="sm" variant="outline" leftIcon={<Download className="w-3.5 h-3.5" />} onClick={handleExportCsv}>
                Export CSV
              </Button>
            </div>
          </div>

          <DataTable
            columns={consolidatedCols}
            rows={reportRows}
            rowKey={(r) => r.id || r.branch_id || r.code}
            loading={loading}
            emptyTitle="No consolidated branch metrics yet"
            emptyDescription="Ensure the Phase 5 database migration (0026) is applied to see branch rollups."
          />
        </div>
      )}

      {tab === 'directory' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {branches.length === 0 ? (
            <div className="md:col-span-2 bg-white rounded-2xl border border-slate-200/80 p-8 text-center text-sm text-slate-500">
              No clinic branches found yet. Click &ldquo;Add Clinic Branch&rdquo; to create your first branch.
            </div>
          ) : (
            branches.map((b) => (
              <div key={b.id} className="bg-white rounded-2xl border border-slate-200/80 p-5 flex flex-col justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-blue-50 text-blue-700">{b.code}</span>
                        {b.is_headquarters && (
                          <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-indigo-100 text-indigo-700">HQ</span>
                        )}
                        <StatusBadge status={b.is_active === false ? 'INACTIVE' : 'ACTIVE'} domain="general" />
                      </div>
                      <h3 className="text-base font-bold text-slate-900 mt-1">{b.name}</h3>
                    </div>
                    {isAdmin && (
                      <Button size="sm" variant="outline" leftIcon={<Edit3 className="w-3.5 h-3.5" />} onClick={() => openEditBranch(b)}>
                        Edit
                      </Button>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 flex items-start gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                    <span>{[b.address, b.city, b.state, b.postal_code].filter(Boolean).join(', ') || 'No address added'}</span>
                  </p>
                </div>
                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <span>
                    GSTIN: <strong className="font-mono text-slate-800">{b.gstin || 'Clinic Default'}</strong>
                  </span>
                  <span>{b.phone || b.email || '—'}</span>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'assignments' && (
        <div className="space-y-5">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Doctors &amp; Primary Branch</h3>
              {isAdmin && (
                <Button size="sm" variant="outline" leftIcon={<UserPlus className="w-3.5 h-3.5" />} onClick={() => setAssignModalOpen(true)}>
                  Assign Doctor / Staff
                </Button>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {doctors.map((d) => {
                const docBranch = branches.find((b) => b.id === d.branch_id) || branches.find((b) => b.is_headquarters);
                return (
                  <div key={d.id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                    <p className="font-bold text-sm text-slate-900">{d.full_name}</p>
                    <p className="text-[11px] text-slate-500">{d.specialization || 'Consultant'}</p>
                    <p className="text-xs font-semibold text-blue-700 mt-1.5">
                      {docBranch ? `${docBranch.name} (${docBranch.code})` : 'Clinic HQ'}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          <DataTable
            columns={assignmentCols}
            rows={staffAssignments}
            rowKey={(r) => r.id}
            loading={loading}
            emptyTitle="No explicit staff branch assignments yet"
            emptyDescription="Staff members default to the clinic HQ until assigned to a specific branch."
          />
        </div>
      )}

      <Modal
        isOpen={branchModalOpen}
        onClose={() => setBranchModalOpen(false)}
        title={branchForm.id ? 'Edit Clinic Branch' : 'Create New Clinic Branch'}
        size="lg"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setBranchModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="branch-form" loading={savingBranch}>
              Save Branch
            </Button>
          </div>
        }
      >
        <form id="branch-form" onSubmit={handleSaveBranch} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Branch Code" required>
            <input
              placeholder="e.g. PUNE-02"
              value={branchForm.code}
              onChange={(e) => setBranchForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
              className={INPUT_CONTROL_CLASS}
              required
            />
          </FormField>
          <FormField label="Branch Name" required>
            <input
              placeholder="e.g. CLINIQ Koregaon Park"
              value={branchForm.name}
              onChange={(e) => setBranchForm((p) => ({ ...p, name: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
              required
            />
          </FormField>
          <FormField label="Branch Phone">
            <input
              value={branchForm.phone}
              onChange={(e) => setBranchForm((p) => ({ ...p, phone: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Branch Email">
            <input
              type="email"
              value={branchForm.email}
              onChange={(e) => setBranchForm((p) => ({ ...p, email: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Branch GSTIN (Optional)">
            <input
              placeholder="15-char GSTIN if state differs"
              value={branchForm.gstin}
              onChange={(e) => setBranchForm((p) => ({ ...p, gstin: e.target.value.toUpperCase() }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="City">
            <input
              value={branchForm.city}
              onChange={(e) => setBranchForm((p) => ({ ...p, city: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="State">
            <input
              value={branchForm.state}
              onChange={(e) => setBranchForm((p) => ({ ...p, state: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Postal Code">
            <input
              value={branchForm.postal_code}
              onChange={(e) => setBranchForm((p) => ({ ...p, postal_code: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <div className="sm:col-span-2">
            <FormField label="Street Address">
              <input
                value={branchForm.address}
                onChange={(e) => setBranchForm((p) => ({ ...p, address: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={branchForm.is_headquarters}
              onChange={(e) => setBranchForm((p) => ({ ...p, is_headquarters: e.target.checked }))}
            />
            Headquarters / Primary Flagship Branch
          </label>
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={branchForm.is_active}
              onChange={(e) => setBranchForm((p) => ({ ...p, is_active: e.target.checked }))}
            />
            Branch Active for Operations &amp; Booking
          </label>
        </form>
      </Modal>

      <Modal
        isOpen={assignModalOpen}
        onClose={() => setAssignModalOpen(false)}
        title="Assign Staff or Doctor to Branch"
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setAssignModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="assign-branch-form" loading={savingAssign}>
              Save Assignment
            </Button>
          </div>
        }
      >
        <form id="assign-branch-form" onSubmit={handleAssignSubmit} className="space-y-4">
          <FormField label="Target Branch" required>
            <select
              value={assignForm.branch_id}
              onChange={(e) => setAssignForm((p) => ({ ...p, branch_id: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            >
              <option value="">Select branch...</option>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} ({b.code})
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Doctor (Optional)">
            <select
              value={assignForm.doctor_id}
              onChange={(e) => setAssignForm((p) => ({ ...p, doctor_id: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            >
              <option value="">— No doctor selected —</option>
              {doctors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.full_name} ({d.specialization || 'Doctor'})
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Staff User Account (Optional)">
            <select
              value={assignForm.user_id}
              onChange={(e) => setAssignForm((p) => ({ ...p, user_id: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            >
              <option value="">— No staff account selected —</option>
              {staffUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name} ({u.email})
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Branch Role">
            <select
              value={assignForm.branch_role}
              onChange={(e) => setAssignForm((p) => ({ ...p, branch_role: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            >
              <option value="STAFF">Branch Staff / Front Desk</option>
              <option value="BRANCH_MANAGER">Branch Manager</option>
              <option value="DOCTOR">Branch Consultant Doctor</option>
              <option value="PHARMACIST">Branch Pharmacist</option>
            </select>
          </FormField>
          <div className="space-y-2 pt-1">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={assignForm.is_primary}
                onChange={(e) => setAssignForm((p) => ({ ...p, is_primary: e.target.checked }))}
              />
              Set as staff member&apos;s primary branch
            </label>
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={assignForm.can_view_all_branches}
                onChange={(e) => setAssignForm((p) => ({ ...p, can_view_all_branches: e.target.checked }))}
              />
              Allow cross-branch visibility for reporting
            </label>
          </div>
        </form>
      </Modal>
    </div>
  );
};
