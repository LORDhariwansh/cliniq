import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Coins,
  Crown,
  Edit3,
  Gift,
  History,
  RefreshCw,
  TicketPercent,
  UserPlus,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiRequest, getLocalTodayIso } from '../../lib/api';
import { computeMembershipExpiryStatus } from '../../lib/phase5Helpers';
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

const EMPTY_PLAN_FORM = {
  id: '',
  code: '',
  name: '',
  description: '',
  tier: 'GOLD',
  price: '2999',
  duration_days: '365',
  consultation_discount_pct: '10',
  procedure_discount_pct: '15',
  pharmacy_discount_pct: '5',
  points_multiplier: '1.5',
  welcome_bonus_points: '250',
  free_followups_included: '2',
  is_active: true,
};

export const LoyaltyMembershipPage: React.FC = () => {
  const { hasRole } = useAuth();
  const { notify } = useToast();
  const isAdmin = hasRole('ADMIN');

  const [tab, setTab] = useState<'memberships' | 'plans' | 'transactions'>('memberships');
  const [search, setSearch] = useState('');
  const [plans, setPlans] = useState<any[]>([]);
  const [memberships, setMemberships] = useState<any[]>([]);
  const [transactions, setTransactions] = useState<any[]>([]);
  const [filterPatientId, setFilterPatientId] = useState('');
  const [loading, setLoading] = useState(true);

  const [enrollOpen, setEnrollOpen] = useState(false);
  const [patientQuery, setPatientQuery] = useState('');
  const [patientMatches, setPatientMatches] = useState<any[]>([]);
  const [selectedPatient, setSelectedPatient] = useState<any | null>(null);
  const [enrollForm, setEnrollForm] = useState({
    plan_id: '',
    start_date: getLocalTodayIso(),
    amount_paid: '',
    referred_by_code: '',
    auto_renew: false,
    notes: '',
  });
  const [enrolling, setEnrolling] = useState(false);

  const [pointsModalMem, setPointsModalMem] = useState<any | null>(null);
  const [pointsForm, setPointsForm] = useState({
    transaction_type: 'EARN',
    points: '100',
    description: '',
  });
  const [savingPoints, setSavingPoints] = useState(false);

  const [planOpen, setPlanOpen] = useState(false);
  const [planForm, setPlanForm] = useState(EMPTY_PLAN_FORM);
  const [savingPlan, setSavingPlan] = useState(false);

  const loadAll = async (pid = filterPatientId) => {
    setLoading(true);
    try {
      const txUrl = pid ? `/loyalty/transactions?patient_id=${pid}` : '/loyalty/transactions';
      const [planRows, memRows, txRows] = await Promise.all([
        apiRequest<any[]>('/loyalty/plans').catch(() => []),
        apiRequest<any[]>('/loyalty/memberships').catch(() => []),
        apiRequest<any[]>(txUrl).catch(() => []),
      ]);
      const pList = Array.isArray(planRows) ? planRows : [];
      setPlans(pList);
      setMemberships(Array.isArray(memRows) ? memRows : []);
      setTransactions(Array.isArray(txRows) ? txRows : []);
      if (pList.length > 0 && !enrollForm.plan_id) {
        const firstActive = pList.find((p) => p.is_active !== false) || pList[0];
        setEnrollForm((prev) => ({
          ...prev,
          plan_id: firstActive.id,
          amount_paid: String(firstActive.price ?? 0),
        }));
      }
    } catch (err: any) {
      notify(err?.message || 'Unable to load loyalty and membership data', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const searchPatients = async (q: string) => {
    setPatientQuery(q);
    if (q.trim().length < 2) {
      setPatientMatches([]);
      return;
    }
    try {
      const rows = await apiRequest<any[]>(`/patients?q=${encodeURIComponent(q.trim())}`);
      setPatientMatches((Array.isArray(rows) ? rows : []).slice(0, 6));
    } catch {
      setPatientMatches([]);
    }
  };

  const handleEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatient || !enrollForm.plan_id) {
      notify('Select both a patient and a membership plan.', 'warning');
      return;
    }
    setEnrolling(true);
    try {
      await apiRequest('/loyalty/enroll', {
        method: 'POST',
        body: JSON.stringify({
          patient_id: selectedPatient.id,
          plan_id: enrollForm.plan_id,
          start_date: enrollForm.start_date,
          amount_paid: Number(enrollForm.amount_paid || 0),
          referred_by_code: enrollForm.referred_by_code.trim().toUpperCase() || null,
          auto_renew: enrollForm.auto_renew,
          notes: enrollForm.notes.trim() || null,
        }),
      });
      notify(`Enrolled ${selectedPatient.full_name} in membership plan.`, 'success');
      setEnrollOpen(false);
      setSelectedPatient(null);
      setPatientQuery('');
      setEnrollForm((p) => ({ ...p, referred_by_code: '', notes: '' }));
      await loadAll();
    } catch (err: any) {
      notify(err?.message || 'Unable to enroll patient', 'error');
    } finally {
      setEnrolling(false);
    }
  };

  const handleSavePoints = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pointsModalMem) return;
    const pts = Number(pointsForm.points || 0);
    if (!Number.isFinite(pts) || pts <= 0) {
      notify('Points must be greater than zero.', 'warning');
      return;
    }
    setSavingPoints(true);
    try {
      await apiRequest('/loyalty/points', {
        method: 'POST',
        body: JSON.stringify({
          membership_id: pointsModalMem.id,
          transaction_type: pointsForm.transaction_type,
          points: Math.round(pts),
          rupee_value: Math.round(pts),
          reference_type: 'ManualAdjustment',
          description: pointsForm.description.trim() || `${pointsForm.transaction_type} by clinic team`,
        }),
      });
      notify(`Loyalty points updated (${pointsForm.transaction_type}: ${pts} pts).`, 'success');
      setPointsModalMem(null);
      setPointsForm({ transaction_type: 'EARN', points: '100', description: '' });
      await loadAll();
    } catch (err: any) {
      notify(err?.message || 'Unable to update loyalty points', 'error');
    } finally {
      setSavingPoints(false);
    }
  };

  const openCreatePlan = () => {
    setPlanForm({ ...EMPTY_PLAN_FORM });
    setPlanOpen(true);
  };

  const openEditPlan = (plan: any) => {
    setPlanForm({
      id: plan.id,
      code: plan.code || '',
      name: plan.name || '',
      description: plan.description || '',
      tier: plan.tier || 'GOLD',
      price: String(plan.price ?? 0),
      duration_days: String(plan.duration_days ?? 365),
      consultation_discount_pct: String(plan.consultation_discount_pct ?? 0),
      procedure_discount_pct: String(plan.procedure_discount_pct ?? 0),
      pharmacy_discount_pct: String(plan.pharmacy_discount_pct ?? 0),
      points_multiplier: String(plan.points_multiplier ?? 1),
      welcome_bonus_points: String(plan.welcome_bonus_points ?? 0),
      free_followups_included: String(plan.free_followups_included ?? 0),
      is_active: plan.is_active !== false,
    });
    setPlanOpen(true);
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planForm.code.trim() || !planForm.name.trim()) {
      notify('Plan code and name are required.', 'warning');
      return;
    }
    setSavingPlan(true);
    try {
      const payload = {
        ...planForm,
        code: planForm.code.trim().toUpperCase(),
        price: Number(planForm.price || 0),
        duration_days: Number(planForm.duration_days || 365),
        consultation_discount_pct: Number(planForm.consultation_discount_pct || 0),
        procedure_discount_pct: Number(planForm.procedure_discount_pct || 0),
        pharmacy_discount_pct: Number(planForm.pharmacy_discount_pct || 0),
        points_multiplier: Number(planForm.points_multiplier || 1),
        welcome_bonus_points: Number(planForm.welcome_bonus_points || 0),
        free_followups_included: Number(planForm.free_followups_included || 0),
      };
      if (planForm.id) {
        await apiRequest(`/loyalty/plans/${planForm.id}`, { method: 'PUT', body: JSON.stringify(payload) });
        notify('Membership plan updated.', 'success');
      } else {
        await apiRequest('/loyalty/plans', { method: 'POST', body: JSON.stringify(payload) });
        notify('Membership plan created.', 'success');
      }
      setPlanOpen(false);
      await loadAll();
    } catch (err: any) {
      notify(err?.message || 'Unable to save membership plan', 'error');
    } finally {
      setSavingPlan(false);
    }
  };

  const filteredMemberships = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return memberships;
    return memberships.filter(
      (m) =>
        String(m.patient_name || '').toLowerCase().includes(q) ||
        String(m.membership_number || '').toLowerCase().includes(q) ||
        String(m.referral_code || '').toLowerCase().includes(q) ||
        String(m.patient_phone || '').toLowerCase().includes(q),
    );
  }, [memberships, search]);

  const expiringSoonCount = useMemo(
    () =>
      memberships.filter((m) => {
        const exp = computeMembershipExpiryStatus(m.expiry_date || '');
        return exp.status === 'EXPIRING_SOON' || exp.status === 'EXPIRED';
      }).length,
    [memberships],
  );

  const totalPointsPool = useMemo(
    () => memberships.reduce((s, m) => s + Number(m.points_balance || 0), 0),
    [memberships],
  );

  const memCols: DataColumn<any>[] = [
    {
      key: 'patient',
      header: 'Patient & Member #',
      render: (m) => (
        <div>
          <p className="font-bold text-slate-900">{m.patient_name}</p>
          <p className="text-[11px] font-mono text-slate-500">
            {m.membership_number} • Ref: {m.referral_code}
          </p>
        </div>
      ),
    },
    {
      key: 'plan',
      header: 'Plan & Discounts',
      render: (m) => (
        <div>
          <div className="flex items-center gap-1.5">
            <span className="font-semibold text-blue-700 text-xs">{m.plan_name}</span>
            <span className="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">{m.plan_tier}</span>
          </div>
          <p className="text-[11px] text-slate-500">
            Consult {m.consultation_discount_pct}% • Proc {m.procedure_discount_pct}% • Rx {m.pharmacy_discount_pct}%
          </p>
        </div>
      ),
    },
    {
      key: 'expiry',
      header: 'Validity & Expiry',
      render: (m) => {
        const exp = computeMembershipExpiryStatus(m.expiry_date || '');
        return (
          <div>
            <p className="font-mono text-xs text-slate-800">{m.expiry_date}</p>
            {exp.status === 'EXPIRING_SOON' && (
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700">
                <AlertTriangle className="w-3 h-3" /> Expires in {exp.daysRemaining}d
              </span>
            )}
            {exp.status === 'EXPIRED' && <span className="text-[10px] font-bold text-rose-600">Expired</span>}
            {exp.status === 'ACTIVE' && <span className="text-[10px] font-semibold text-emerald-700">{exp.daysRemaining}d left</span>}
          </div>
        );
      },
    },
    {
      key: 'points',
      header: 'Points Balance',
      align: 'right',
      render: (m) => (
        <div className="text-right">
          <p className="font-extrabold text-indigo-700">{Number(m.points_balance || 0).toLocaleString('en-IN')} pts</p>
          <p className="text-[11px] text-slate-500">Worth ₹{Number(m.points_balance || 0).toLocaleString('en-IN')}</p>
        </div>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (m) => (
        <div className="flex items-center justify-end gap-1.5">
          <Button
            size="sm"
            variant="outline"
            leftIcon={<Coins className="w-3.5 h-3.5 text-amber-600" />}
            onClick={() => setPointsModalMem(m)}
          >
            Points
          </Button>
          <Button
            size="sm"
            variant="ghost"
            leftIcon={<History className="w-3.5 h-3.5" />}
            onClick={() => {
              setFilterPatientId(m.patient_id);
              setTab('transactions');
              void loadAll(m.patient_id);
            }}
          >
            Ledger
          </Button>
        </div>
      ),
    },
  ];

  const txCols: DataColumn<any>[] = [
    {
      key: 'date',
      header: 'Timestamp',
      render: (t) => <span className="font-mono text-xs text-slate-600">{String(t.created_at || '').slice(0, 16).replace('T', ' ')}</span>,
    },
    {
      key: 'patient',
      header: 'Patient',
      render: (t) => (
        <div>
          <p className="font-bold text-slate-900">{t.patient_name}</p>
          <p className="text-[11px] font-mono text-slate-500">{t.membership_number}</p>
        </div>
      ),
    },
    {
      key: 'type',
      header: 'Type',
      render: (t) => <StatusBadge status={t.transaction_type} domain="general" />,
    },
    {
      key: 'delta',
      header: 'Points Delta',
      align: 'right',
      render: (t) => (
        <span className={`font-extrabold ${Number(t.points_delta) >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
          {Number(t.points_delta) >= 0 ? `+${t.points_delta}` : t.points_delta}
        </span>
      ),
    },
    {
      key: 'balance',
      header: 'Balance After',
      align: 'right',
      render: (t) => <span className="font-mono text-xs font-bold">{t.balance_after} pts</span>,
    },
    {
      key: 'desc',
      header: 'Description',
      render: (t) => <span className="text-xs text-slate-600">{t.description || '—'}</span>,
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Operations', to: '/reception/dashboard' }, { label: 'Loyalty & Memberships' }]}
        title="Patient Loyalty & Membership Plans"
        description="Manage annual care memberships, discount entitlements, referral bonus rewards, and loyalty points redemption."
        secondaryActions={
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={() => loadAll()}>
              Refresh
            </Button>
            {isAdmin && (
              <Button variant="outline" size="sm" leftIcon={<Crown className="w-3.5 h-3.5" />} onClick={openCreatePlan}>
                New Plan
              </Button>
            )}
          </div>
        }
        primaryAction={
          <Button leftIcon={<UserPlus className="w-4 h-4" />} onClick={() => setEnrollOpen(true)}>
            Enroll Patient
          </Button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Active Memberships"
          value={memberships.filter((m) => m.status === 'ACTIVE').length}
          subtitle={`${plans.filter((p) => p.is_active !== false).length} plans available`}
          tone="blue"
          icon={<Crown className="w-5 h-5" />}
        />
        <StatCard
          label="Redeemable Points Pool"
          value={`${totalPointsPool.toLocaleString('en-IN')} pts`}
          subtitle={`₹${totalPointsPool.toLocaleString('en-IN')} redeemable value (1 pt = ₹1)`}
          tone="green"
          icon={<Coins className="w-5 h-5" />}
        />
        <StatCard
          label="Expiring <=30d / Expired"
          value={expiringSoonCount}
          subtitle="Send renewal reminders proactively"
          tone="amber"
          icon={<AlertTriangle className="w-5 h-5" />}
        />
        <StatCard
          label="Referral Rewards"
          value={transactions.filter((t) => t.transaction_type === 'REFERRAL_REWARD').length}
          subtitle="250 bonus pts per verified referral"
          tone="teal"
          icon={<Gift className="w-5 h-5" />}
        />
      </div>

      <div className="bg-white p-4 rounded-2xl border border-slate-200/80 shadow-xs space-y-3">
        <Tabs
          activeId={tab}
          onChange={setTab}
          items={[
            { id: 'memberships', label: 'Patient Memberships', count: memberships.length },
            { id: 'plans', label: 'Membership Plans', count: plans.length },
            { id: 'transactions', label: 'Points & Referral Ledger', count: transactions.length },
          ]}
        />
        {tab === 'memberships' && (
          <SearchBar
            value={search}
            onChange={setSearch}
            placeholder="Search by patient name, membership #, phone, or referral code..."
          />
        )}
        {tab === 'transactions' && filterPatientId && (
          <div className="flex items-center justify-between bg-blue-50 border border-blue-200 rounded-xl px-3 py-2 text-xs">
            <span className="font-semibold text-blue-800">Showing loyalty ledger filtered for selected patient</span>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setFilterPatientId('');
                void loadAll('');
              }}
            >
              Show All Patients
            </Button>
          </div>
        )}
      </div>

      {tab === 'memberships' && (
        <DataTable
          columns={memCols}
          rows={filteredMemberships}
          rowKey={(r) => r.id}
          loading={loading}
          emptyTitle="No enrolled patient memberships yet"
          emptyDescription="Click 'Enroll Patient' to subscribe a patient to a care membership or package plan."
        />
      )}

      {tab === 'plans' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {plans.map((p) => (
            <div key={p.id} className="bg-white rounded-2xl border border-slate-200/80 p-5 flex flex-col justify-between gap-4">
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-indigo-100 text-indigo-800">{p.tier}</span>
                      <span className="font-mono text-xs text-slate-500">{p.code}</span>
                    </div>
                    <h3 className="text-base font-bold text-slate-900 mt-1">{p.name}</h3>
                  </div>
                  {isAdmin && (
                    <Button size="sm" variant="outline" leftIcon={<Edit3 className="w-3.5 h-3.5" />} onClick={() => openEditPlan(p)}>
                      Edit
                    </Button>
                  )}
                </div>
                <p className="text-xs text-slate-600">{p.description || 'Annual clinic care privileges & loyalty points.'}</p>
                <div className="flex items-baseline gap-1.5 pt-1">
                  <span className="text-2xl font-extrabold text-slate-900">₹{Number(p.price || 0).toLocaleString('en-IN')}</span>
                  <span className="text-xs text-slate-500">/ {p.duration_days} days</span>
                </div>
              </div>
              <div className="pt-3 border-t border-slate-100 grid grid-cols-2 gap-2 text-xs text-slate-700">
                <span className="inline-flex items-center gap-1">
                  <TicketPercent className="w-3.5 h-3.5 text-blue-600" /> Consult: {p.consultation_discount_pct}% off
                </span>
                <span className="inline-flex items-center gap-1">
                  <TicketPercent className="w-3.5 h-3.5 text-teal-600" /> Proc: {p.procedure_discount_pct}% off
                </span>
                <span className="inline-flex items-center gap-1">
                  <Coins className="w-3.5 h-3.5 text-amber-600" /> {p.points_multiplier}x earn rate
                </span>
                <span className="inline-flex items-center gap-1">
                  <Award className="w-3.5 h-3.5 text-emerald-600" /> +{p.welcome_bonus_points} welcome pts
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'transactions' && (
        <DataTable columns={txCols} rows={transactions} rowKey={(r) => r.id} loading={loading} emptyTitle="No loyalty transactions recorded yet" />
      )}

      <Modal
        isOpen={enrollOpen}
        onClose={() => setEnrollOpen(false)}
        title="Enroll Patient in Membership Plan"
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setEnrollOpen(false)}>Cancel</Button>
            <Button type="submit" form="enroll-mem-form" loading={enrolling}>Enroll Patient</Button>
          </div>
        }
      >
        <form id="enroll-mem-form" onSubmit={handleEnroll} className="space-y-4">
          <FormField label="Patient" required>
            {selectedPatient ? (
              <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-between text-xs">
                <div>
                  <p className="font-bold text-slate-900">{selectedPatient.full_name}</p>
                  <p className="font-mono text-slate-600">{selectedPatient.patient_id} • {selectedPatient.phone}</p>
                </div>
                <Button size="sm" variant="ghost" onClick={() => setSelectedPatient(null)}>Change</Button>
              </div>
            ) : (
              <div className="space-y-1.5">
                <input
                  placeholder="Type patient name or mobile number..."
                  value={patientQuery}
                  onChange={(e) => searchPatients(e.target.value)}
                  className={INPUT_CONTROL_CLASS}
                />
                {patientMatches.length > 0 && (
                  <div className="rounded-xl border border-slate-200 divide-y max-h-36 overflow-y-auto">
                    {patientMatches.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setSelectedPatient(p);
                          setPatientMatches([]);
                        }}
                        className="w-full text-left px-3 py-2 text-xs hover:bg-blue-50 flex justify-between"
                      >
                        <span className="font-bold text-slate-900">{p.full_name}</span>
                        <span className="font-mono text-slate-500">{p.phone}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </FormField>

          <FormField label="Membership Plan" required>
            <select
              value={enrollForm.plan_id}
              onChange={(e) => {
                const p = plans.find((x) => x.id === e.target.value);
                setEnrollForm((prev) => ({
                  ...prev,
                  plan_id: e.target.value,
                  amount_paid: p ? String(p.price ?? 0) : prev.amount_paid,
                }));
              }}
              className={INPUT_CONTROL_CLASS}
            >
              <option value="">Select membership plan...</option>
              {plans.filter((p) => p.is_active !== false).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (₹{p.price} • {p.duration_days}d)
                </option>
              ))}
            </select>
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Start Date">
              <input
                type="date"
                value={enrollForm.start_date}
                onChange={(e) => setEnrollForm((p) => ({ ...p, start_date: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Membership Fee Collected (INR)">
              <input
                type="number"
                min="0"
                value={enrollForm.amount_paid}
                onChange={(e) => setEnrollForm((p) => ({ ...p, amount_paid: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>

          <FormField label="Referred By Referral Code (Optional)">
            <input
              placeholder="e.g. REF-AB12CD (+250 bonus pts to referrer)"
              value={enrollForm.referred_by_code}
              onChange={(e) => setEnrollForm((p) => ({ ...p, referred_by_code: e.target.value.toUpperCase() }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>

          <FormField label="Enrollment Notes">
            <input
              value={enrollForm.notes}
              onChange={(e) => setEnrollForm((p) => ({ ...p, notes: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(pointsModalMem)}
        onClose={() => setPointsModalMem(null)}
        title={`Adjust Loyalty Points — ${pointsModalMem?.patient_name || ''}`}
        size="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setPointsModalMem(null)}>Cancel</Button>
            <Button type="submit" form="points-tx-form" loading={savingPoints}>Post Points Transaction</Button>
          </div>
        }
      >
        <form id="points-tx-form" onSubmit={handleSavePoints} className="space-y-4">
          <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 text-xs">
            <p className="font-bold text-indigo-950">Current Balance: {pointsModalMem?.points_balance ?? 0} pts (₹{pointsModalMem?.points_balance ?? 0})</p>
            <p className="text-indigo-700 font-mono">{pointsModalMem?.membership_number}</p>
          </div>
          <FormField label="Transaction Type">
            <select
              value={pointsForm.transaction_type}
              onChange={(e) => setPointsForm((p) => ({ ...p, transaction_type: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            >
              <option value="EARN">Earn Points (+)</option>
              <option value="BONUS">Promotional / Birthday Bonus (+)</option>
              <option value="REDEEM">Redeem Points (-)</option>
              <option value="REVERSAL">Manual Reversal (-)</option>
            </select>
          </FormField>
          <FormField label="Points" required>
            <input
              type="number"
              min="1"
              value={pointsForm.points}
              onChange={(e) => setPointsForm((p) => ({ ...p, points: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
              required
            />
          </FormField>
          <FormField label="Reason / Reference">
            <input
              placeholder="e.g. Discount redeemed at reception or festive bonus"
              value={pointsForm.description}
              onChange={(e) => setPointsForm((p) => ({ ...p, description: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
        </form>
      </Modal>

      <Modal
        isOpen={planOpen}
        onClose={() => setPlanOpen(false)}
        title={planForm.id ? 'Edit Membership Plan' : 'Create Membership Plan'}
        size="lg"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setPlanOpen(false)}>Cancel</Button>
            <Button type="submit" form="plan-crud-form" loading={savingPlan}>Save Plan</Button>
          </div>
        }
      >
        <form id="plan-crud-form" onSubmit={handleSavePlan} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Plan Code" required>
            <input
              placeholder="e.g. DERM-GOLD"
              value={planForm.code}
              onChange={(e) => setPlanForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
              className={INPUT_CONTROL_CLASS}
              required
            />
          </FormField>
          <FormField label="Plan Name" required>
            <input
              placeholder="e.g. CLINIQ Gold Care"
              value={planForm.name}
              onChange={(e) => setPlanForm((p) => ({ ...p, name: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
              required
            />
          </FormField>
          <FormField label="Tier">
            <select
              value={planForm.tier}
              onChange={(e) => setPlanForm((p) => ({ ...p, tier: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            >
              <option value="SILVER">SILVER</option>
              <option value="GOLD">GOLD</option>
              <option value="PLATINUM">PLATINUM</option>
              <option value="VIP">VIP</option>
            </select>
          </FormField>
          <FormField label="Enrollment Price (INR)">
            <input
              type="number"
              min="0"
              value={planForm.price}
              onChange={(e) => setPlanForm((p) => ({ ...p, price: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Duration (Days)">
            <input
              type="number"
              min="1"
              value={planForm.duration_days}
              onChange={(e) => setPlanForm((p) => ({ ...p, duration_days: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Welcome Bonus Points">
            <input
              type="number"
              min="0"
              value={planForm.welcome_bonus_points}
              onChange={(e) => setPlanForm((p) => ({ ...p, welcome_bonus_points: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Consultation Discount %">
            <input
              type="number"
              min="0"
              max="100"
              value={planForm.consultation_discount_pct}
              onChange={(e) => setPlanForm((p) => ({ ...p, consultation_discount_pct: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Procedure Discount %">
            <input
              type="number"
              min="0"
              max="100"
              value={planForm.procedure_discount_pct}
              onChange={(e) => setPlanForm((p) => ({ ...p, procedure_discount_pct: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Pharmacy Discount %">
            <input
              type="number"
              min="0"
              max="100"
              value={planForm.pharmacy_discount_pct}
              onChange={(e) => setPlanForm((p) => ({ ...p, pharmacy_discount_pct: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <FormField label="Points Earn Multiplier">
            <input
              type="number"
              step="0.5"
              min="1"
              value={planForm.points_multiplier}
              onChange={(e) => setPlanForm((p) => ({ ...p, points_multiplier: e.target.value }))}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <div className="sm:col-span-2">
            <FormField label="Plan Benefits Description">
              <input
                value={planForm.description}
                onChange={(e) => setPlanForm((p) => ({ ...p, description: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>
        </form>
      </Modal>
    </div>
  );
};
