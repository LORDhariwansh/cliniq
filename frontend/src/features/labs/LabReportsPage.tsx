import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  ClipboardCheck,
  Download,
  FilePlus2,
  FlaskConical,
  Plus,
  Printer,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiRequest, openAuthenticatedFile } from '../../lib/api';
import { FormField, INPUT_CONTROL_CLASS } from '../../components/forms/FormField';
import { FilterPanel } from '../../components/shared/FilterPanel';
import { PageHeader } from '../../components/shared/PageHeader';
import { SearchBar } from '../../components/shared/SearchBar';
import { StatCard } from '../../components/shared/StatCard';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { LoadingSkeleton } from '../../components/ui/LoadingSkeleton';
import { Modal } from '../../components/ui/Modal';
import { StatusBadge } from '../../components/ui/StatusBadge';
import { Tabs } from '../../components/ui/Tabs';
import { useToast } from '../../components/ui/ToastNotification';

interface LabParamRow {
  parameter: string;
  value: string;
  unit: string;
  reference_range: string;
  min_value?: number | null;
  max_value?: number | null;
  flag: string;
}

function computeFlag(valRaw: string, minVal?: number | null, maxVal?: number | null): string {
  const num = Number(valRaw);
  if (valRaw.trim() === '' || Number.isNaN(num)) return 'NORMAL';
  if (minVal !== null && minVal !== undefined && num < Number(minVal)) return 'LOW';
  if (maxVal !== null && maxVal !== undefined && num > Number(maxVal)) return 'HIGH';
  return 'NORMAL';
}

export const LabReportsPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const urlPatientId = searchParams.get('patientId') || searchParams.get('patient_id') || '';
  const { portal, hasPermission, hasRole } = useAuth();
  const { notify } = useToast();

  const canReview = hasPermission('emr:write') || hasRole('DOCTOR') || hasRole('ADMIN');
  const homePath = portal === 'DOCTOR' ? '/doctor/dashboard' : '/reception/dashboard';
  const homeLabel = portal === 'DOCTOR' ? 'Doctor' : 'Reception';

  const [activeTab, setActiveTab] = useState<'orders' | 'catalogue'>('orders');
  const [orders, setOrders] = useState<any[]>([]);
  const [tests, setTests] = useState<any[]>([]);
  const [patients, setPatients] = useState<any[]>([]);
  const [doctors, setDoctors] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Create Order Modal
  const [isOrderOpen, setIsOrderOpen] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);
  const [orderForm, setOrderForm] = useState({
    patient_id: urlPatientId || '',
    doctor_id: '',
    priority: 'ROUTINE',
    test_ids: [] as string[],
    clinical_notes: '',
    requisition_notes: '',
  });

  // Enter Result Modal
  const [editingResult, setEditingResult] = useState<{ order: any; result: any } | null>(null);
  const [paramValues, setParamValues] = useState<LabParamRow[]>([]);
  const [resultSummary, setResultSummary] = useState('');
  const [resultAbnormalFlag, setResultAbnormalFlag] = useState('NORMAL');
  const [resultFile, setResultFile] = useState<File | null>(null);
  const [savingResult, setSavingResult] = useState(false);

  // Doctor Review Modal
  const [reviewOrder, setReviewOrder] = useState<any | null>(null);
  const [reviewNotes, setReviewNotes] = useState('');
  const [savingReview, setSavingReview] = useState(false);

  // Create Test Catalogue Modal
  const [isTestOpen, setIsTestOpen] = useState(false);
  const [savingTest, setSavingTest] = useState(false);
  const [testForm, setTestForm] = useState({
    code: '',
    name: '',
    category: 'Pathology',
    sample_type: 'Blood',
    turnaround_hours: '24',
    price: '500',
    preparation_instructions: '',
    parameters: [{ name: '', unit: '', reference_range: '', min_value: '', max_value: '' }],
  });

  const loadAll = async () => {
    setLoading(true);
    setError(null);
    try {
      const [ordList, testList, patList, docList] = await Promise.all([
        apiRequest<any[]>(urlPatientId ? `/labs/orders?patient_id=${encodeURIComponent(urlPatientId)}` : '/labs/orders'),
        apiRequest<any[]>('/labs/tests'),
        apiRequest<any[]>('/patients').catch(() => []),
        apiRequest<any[]>('/clinic/doctors').catch(() => []),
      ]);
      setOrders(Array.isArray(ordList) ? ordList : []);
      setTests(Array.isArray(testList) ? testList : []);
      setPatients(Array.isArray(patList) ? patList : []);
      setDoctors(Array.isArray(docList) ? docList : []);
      if (!orderForm.patient_id && Array.isArray(patList) && patList[0]?.id) {
        setOrderForm((p) => ({ ...p, patient_id: urlPatientId || patList[0].id }));
      }
      if (!orderForm.doctor_id && Array.isArray(docList) && docList[0]?.id) {
        setOrderForm((p) => ({ ...p, doctor_id: docList[0].id }));
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load lab orders and catalogue');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [urlPatientId]);

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      if (statusFilter !== 'ALL' && o.status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hay = `${o.order_number} ${o.patient_name} ${o.patient_code} ${o.doctor_name} ${(o.results || []).map((r: any) => r.test_name).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [orders, statusFilter, searchQuery]);

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orderForm.patient_id || orderForm.test_ids.length === 0) {
      notify('Select a patient and at least one lab test.', 'warning');
      return;
    }
    setSavingOrder(true);
    try {
      const created = await apiRequest<any>('/labs/orders', {
        method: 'POST',
        body: JSON.stringify(orderForm),
      });
      notify(`Lab order ${created.order_number} created`, 'success');
      setIsOrderOpen(false);
      setOrderForm((p) => ({ ...p, test_ids: [], clinical_notes: '', requisition_notes: '' }));
      await loadAll();
    } catch (err: any) {
      notify(err?.message || 'Unable to create lab order', 'error');
    } finally {
      setSavingOrder(false);
    }
  };

  const handleUpdateOrderStatus = async (orderId: string, status: string) => {
    try {
      await apiRequest(`/labs/orders/${orderId}/status`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      notify(`Order updated to ${status}`, 'success');
      await loadAll();
    } catch (err: any) {
      notify(err?.message || 'Unable to update order status', 'error');
    }
  };

  const openResultModal = (order: any, result: any) => {
    const existingVals = Array.isArray(result.result_values) ? result.result_values : [];
    setParamValues(
      existingVals.length > 0
        ? existingVals.map((v: any) => ({
            parameter: v.parameter || '',
            value: v.value || '',
            unit: v.unit || '',
            reference_range: v.reference_range || '',
            min_value: v.min_value ?? null,
            max_value: v.max_value ?? null,
            flag: v.flag || 'NORMAL',
          }))
        : [{ parameter: result.test_name, value: '', unit: '', reference_range: 'Normal', flag: 'NORMAL' }],
    );
    setResultSummary(result.summary_interpretation || '');
    setResultAbnormalFlag(result.abnormal_flag || 'NORMAL');
    setResultFile(null);
    setEditingResult({ order, result });
  };

  const handleSaveResult = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingResult) return;
    setSavingResult(true);
    try {
      const hasAnyAbn = paramValues.some((p) => ['LOW', 'HIGH', 'CRITICAL'].includes(String(p.flag).toUpperCase()));
      const effectiveFlag =
        resultAbnormalFlag !== 'NORMAL'
          ? resultAbnormalFlag
          : paramValues.some((p) => p.flag === 'CRITICAL')
          ? 'CRITICAL'
          : hasAnyAbn
          ? 'ABNORMAL'
          : 'NORMAL';

      if (resultFile) {
        const fd = new FormData();
        fd.append('patient_id', editingResult.order.patient_id);
        fd.append('result_values', JSON.stringify(paramValues));
        fd.append('summary_interpretation', resultSummary);
        fd.append('abnormal_flag', effectiveFlag);
        fd.append('file', resultFile);
        await apiRequest(`/labs/results/${editingResult.result.id}`, { method: 'POST', body: fd });
      } else {
        await apiRequest(`/labs/results/${editingResult.result.id}`, {
          method: 'POST',
          body: JSON.stringify({
            result_values: paramValues,
            summary_interpretation: resultSummary || null,
            abnormal_flag: effectiveFlag,
          }),
        });
      }
      notify('Structured lab result saved', 'success');
      setEditingResult(null);
      await loadAll();
    } catch (err: any) {
      notify(err?.message || 'Unable to save lab result', 'error');
    } finally {
      setSavingResult(false);
    }
  };

  const handleReviewOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewOrder) return;
    setSavingReview(true);
    try {
      await apiRequest(`/labs/orders/${reviewOrder.id}/review`, {
        method: 'POST',
        body: JSON.stringify({ review_notes: reviewNotes }),
      });
      notify(`Lab order ${reviewOrder.order_number} verified & approved`, 'success');
      setReviewOrder(null);
      setReviewNotes('');
      await loadAll();
    } catch (err: any) {
      notify(err?.message || 'Unable to approve lab report', 'error');
    } finally {
      setSavingReview(false);
    }
  };

  const handleCreateTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testForm.name.trim()) {
      notify('Test name is required', 'warning');
      return;
    }
    setSavingTest(true);
    try {
      await apiRequest('/labs/tests', {
        method: 'POST',
        body: JSON.stringify({
          code: testForm.code.trim() || undefined,
          name: testForm.name.trim(),
          category: testForm.category,
          sample_type: testForm.sample_type,
          turnaround_hours: Number(testForm.turnaround_hours || 24),
          price: Number(testForm.price || 0),
          preparation_instructions: testForm.preparation_instructions.trim() || null,
          parameters: testForm.parameters
            .filter((p) => p.name.trim())
            .map((p) => ({
              name: p.name.trim(),
              unit: p.unit.trim(),
              reference_range: p.reference_range.trim(),
              min_value: p.min_value !== '' ? Number(p.min_value) : null,
              max_value: p.max_value !== '' ? Number(p.max_value) : null,
            })),
        }),
      });
      notify('Lab test added to clinic catalogue', 'success');
      setIsTestOpen(false);
      setTestForm({
        code: '',
        name: '',
        category: 'Pathology',
        sample_type: 'Blood',
        turnaround_hours: '24',
        price: '500',
        preparation_instructions: '',
        parameters: [{ name: '', unit: '', reference_range: '', min_value: '', max_value: '' }],
      });
      await loadAll();
    } catch (err: any) {
      notify(err?.message || 'Unable to add lab test', 'error');
    } finally {
      setSavingTest(false);
    }
  };

  const handleDeleteTest = async (testId: string) => {
    try {
      await apiRequest(`/labs/tests/${testId}`, { method: 'DELETE' });
      notify('Lab test removed from catalogue', 'success');
      await loadAll();
    } catch (err: any) {
      notify(err?.message || 'Unable to delete lab test', 'error');
    }
  };

  const pendingReviewsCount = orders.filter((o) => o.status === 'COMPLETED').length;
  const openOrdersCount = orders.filter((o) => ['ORDERED', 'SAMPLE_COLLECTED', 'IN_PROGRESS'].includes(o.status)).length;
  const reviewedCount = orders.filter((o) => o.status === 'REVIEWED').length;

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: homeLabel, to: homePath }, { label: 'Lab Report Management' }]}
        title="Laboratory Orders & Structured Reports"
        description="Order pathology tests, print requisitions, record structured reference-range results or upload external PDFs, and verify clinician sign-off."
        primaryAction={
          <div className="flex items-center gap-2">
            {canReview && (
              <Button variant="outline" leftIcon={<FilePlus2 className="w-4 h-4" />} onClick={() => setIsTestOpen(true)}>
                Add Lab Test
              </Button>
            )}
            <Button leftIcon={<Plus className="w-4 h-4" />} onClick={() => setIsOrderOpen(true)}>
              New Lab Order
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <StatCard label="Total Lab Orders" value={orders.length} icon={<FlaskConical className="w-5 h-5" />} tone="blue" />
        <StatCard label="Awaiting Sample / Result" value={openOrdersCount} icon={<Upload className="w-5 h-5" />} tone="amber" />
        <StatCard label="Awaiting Doctor Review" value={pendingReviewsCount} icon={<ClipboardCheck className="w-5 h-5" />} tone="teal" />
        <StatCard label="Doctor Verified Reports" value={reviewedCount} icon={<CheckCircle2 className="w-5 h-5" />} tone="green" />
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="px-4 pt-3 bg-slate-50/70">
          <Tabs
            variant="underline"
            activeId={activeTab}
            onChange={(id) => setActiveTab(id as any)}
            items={[
              { id: 'orders', label: 'Lab Orders & Reports', count: orders.length },
              { id: 'catalogue', label: 'Test Catalogue', count: tests.length },
            ]}
          />
        </div>

        <div className="p-5 space-y-4">
          {loading ? (
            <LoadingSkeleton variant="table" rows={5} />
          ) : error ? (
            <ErrorState message={error} onRetry={loadAll} />
          ) : activeTab === 'orders' ? (
            <>
              <FilterPanel>
                <SearchBar
                  value={searchQuery}
                  onChange={setSearchQuery}
                  placeholder="Search by order #, patient name/ID, or test..."
                  className="max-w-sm"
                />
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className={`${INPUT_CONTROL_CLASS} max-w-xs`}
                >
                  <option value="ALL">All Order Statuses</option>
                  <option value="ORDERED">Ordered</option>
                  <option value="SAMPLE_COLLECTED">Sample Collected</option>
                  <option value="IN_PROGRESS">In Progress</option>
                  <option value="COMPLETED">Completed (Pending Review)</option>
                  <option value="REVIEWED">Doctor Reviewed</option>
                  <option value="CANCELLED">Cancelled</option>
                </select>
              </FilterPanel>

              {filteredOrders.length === 0 ? (
                <EmptyState
                  icon={<FlaskConical className="w-5 h-5" />}
                  title="No lab orders found"
                  description="Create a new diagnostic order or adjust your search filters."
                  action={<Button onClick={() => setIsOrderOpen(true)}>Create Lab Order</Button>}
                />
              ) : (
                <div className="space-y-4">
                  {filteredOrders.map((ord) => (
                    <div key={ord.id} className="rounded-2xl border border-slate-200/80 bg-slate-50/50 p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono font-extrabold text-sm text-blue-700">{ord.order_number}</span>
                            <span className="text-sm font-bold text-slate-900">{ord.patient_name}</span>
                            <span className="text-xs font-mono text-slate-500">({ord.patient_code})</span>
                            <StatusBadge status={ord.status} domain="general" />
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${ord.priority === 'STAT' || ord.priority === 'URGENT' ? 'bg-rose-100 text-rose-700' : 'bg-slate-200 text-slate-700'}`}>
                              {ord.priority}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Ordered: {ord.order_date} • Doctor: {ord.doctor_name}
                            {ord.reviewed_at ? ` • Verified on ${String(ord.reviewed_at).slice(0, 10)}` : ''}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {ord.status === 'ORDERED' && (
                            <Button size="sm" variant="outline" onClick={() => handleUpdateOrderStatus(ord.id, 'SAMPLE_COLLECTED')}>
                              Mark Sample Collected
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            leftIcon={<Printer className="w-3.5 h-3.5" />}
                            onClick={() => openAuthenticatedFile(`/labs/orders/${ord.id}/requisition-pdf`, `REQ_${ord.order_number}.pdf`)}
                          >
                            Requisition PDF
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            leftIcon={<Download className="w-3.5 h-3.5" />}
                            onClick={() => openAuthenticatedFile(`/labs/orders/${ord.id}/pdf`, `LAB_${ord.order_number}.pdf`)}
                          >
                            Report PDF
                          </Button>
                          {canReview && ord.status !== 'REVIEWED' && ord.status !== 'CANCELLED' && (
                            <Button
                              size="sm"
                              leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
                              onClick={() => {
                                setReviewOrder(ord);
                                setReviewNotes(ord.review_notes || '');
                              }}
                            >
                              Doctor Review &amp; Approve
                            </Button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {(ord.results || []).map((res: any) => (
                          <div key={res.id} className="p-3 rounded-xl bg-white border border-slate-200 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-bold text-slate-900 truncate">{res.test_name}</span>
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    res.abnormal_flag === 'CRITICAL'
                                      ? 'bg-rose-100 text-rose-800'
                                      : res.abnormal_flag === 'ABNORMAL'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-emerald-100 text-emerald-800'
                                  }`}
                                >
                                  {res.abnormal_flag}
                                </span>
                                <span className="text-[10px] font-semibold text-slate-500">{res.status}</span>
                              </div>
                              {Array.isArray(res.result_values) && res.result_values.some((p: any) => p.value) && (
                                <p className="text-[11px] text-slate-600 mt-1 truncate">
                                  {res.result_values
                                    .filter((p: any) => p.value)
                                    .map((p: any) => `${p.parameter}: ${p.value} ${p.unit || ''}`)
                                    .join(' | ')}
                                </p>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {res.attachment_path && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={async () => {
                                    try {
                                      const { url } = await apiRequest<{ url: string }>(`/labs/results/${res.id}/attachment-url`);
                                      window.open(url, '_blank', 'noopener,noreferrer');
                                    } catch (e: any) {
                                      notify(e?.message || 'Unable to open file', 'error');
                                    }
                                  }}
                                >
                                  File
                                </Button>
                              )}
                              <Button size="sm" variant="outline" onClick={() => openResultModal(ord, res)}>
                                {res.status === 'PENDING' ? 'Enter Results' : 'Edit Results'}
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>

                      {ord.review_notes && (
                        <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                          <strong>Doctor Review Note:</strong> {ord.review_notes}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {tests.map((t) => (
                <div key={t.id} className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-bold text-blue-700">{t.code}</span>
                      <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-bold text-slate-600">
                        {t.category}
                      </span>
                    </div>
                    <h4 className="text-sm font-bold text-slate-900 mt-1">{t.name}</h4>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Sample: {t.sample_type} • TAT: {t.turnaround_hours}h • ₹{t.price}
                    </p>
                    <p className="text-[11px] text-slate-600 mt-2">
                      Parameters: {Array.isArray(t.parameters) ? t.parameters.map((p: any) => p.name).join(', ') || 'Qualitative' : 'Qualitative'}
                    </p>
                  </div>
                  {canReview && (
                    <div className="flex justify-end pt-2 border-t border-slate-200/60">
                      <button
                        type="button"
                        onClick={() => handleDeleteTest(t.id)}
                        className="text-xs font-semibold text-slate-400 hover:text-rose-600 inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Archive Test
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Create Lab Order Modal */}
      <Modal
        isOpen={isOrderOpen}
        onClose={() => setIsOrderOpen(false)}
        size="lg"
        title="Order Diagnostic Lab Tests"
        subtitle="Creates an atomic requisition order and initializes structured parameter sheets."
        footer={
          <>
            <Button variant="outline" onClick={() => setIsOrderOpen(false)}>Cancel</Button>
            <Button type="submit" form="create-lab-order-form" loading={savingOrder}>Create Order</Button>
          </>
        }
      >
        <form id="create-lab-order-form" onSubmit={handleCreateOrder} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormField label="Patient" required>
              <select
                required
                value={orderForm.patient_id}
                onChange={(e) => setOrderForm((p) => ({ ...p, patient_id: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              >
                <option value="">Select Patient...</option>
                {patients.map((pt) => (
                  <option key={pt.id} value={pt.id}>{pt.full_name} ({pt.patient_id})</option>
                ))}
              </select>
            </FormField>
            <FormField label="Ordering Doctor">
              <select
                value={orderForm.doctor_id}
                onChange={(e) => setOrderForm((p) => ({ ...p, doctor_id: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              >
                {doctors.map((d) => (
                  <option key={d.id} value={d.id}>{d.full_name}</option>
                ))}
              </select>
            </FormField>
            <FormField label="Priority">
              <select
                value={orderForm.priority}
                onChange={(e) => setOrderForm((p) => ({ ...p, priority: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              >
                <option value="ROUTINE">Routine</option>
                <option value="URGENT">Urgent</option>
                <option value="STAT">STAT</option>
              </select>
            </FormField>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-2">
              Select Tests ({orderForm.test_ids.length} selected)
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-52 overflow-y-auto p-1">
              {tests.map((t) => {
                const checked = orderForm.test_ids.includes(t.id);
                return (
                  <label
                    key={t.id}
                    className={`p-2.5 rounded-xl border text-xs cursor-pointer flex items-start gap-2 ${
                      checked ? 'bg-blue-50 border-blue-400 text-blue-900 font-bold' : 'bg-white border-slate-200 text-slate-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setOrderForm((p) => ({
                          ...p,
                          test_ids: checked ? p.test_ids.filter((id) => id !== t.id) : [...p.test_ids, t.id],
                        }))
                      }
                      className="mt-0.5"
                    />
                    <div>
                      <p>{t.name}</p>
                      <p className="text-[10px] text-slate-500">{t.code} • {t.sample_type} • ₹{t.price}</p>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Clinical Notes">
              <input
                type="text"
                value={orderForm.clinical_notes}
                onChange={(e) => setOrderForm((p) => ({ ...p, clinical_notes: e.target.value }))}
                placeholder="e.g. Pre-isotretinoin baseline"
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Requisition / Fasting Note">
              <input
                type="text"
                value={orderForm.requisition_notes}
                onChange={(e) => setOrderForm((p) => ({ ...p, requisition_notes: e.target.value }))}
                placeholder="Morning fasting sample"
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>
        </form>
      </Modal>

      {/* Enter Structured Results Modal */}
      <Modal
        isOpen={Boolean(editingResult)}
        onClose={() => setEditingResult(null)}
        size="lg"
        title={`Lab Results — ${editingResult?.result?.test_name || ''}`}
        subtitle={`Order ${editingResult?.order?.order_number || ''} • Patient: ${editingResult?.order?.patient_name || ''}`}
        footer={
          <>
            <Button variant="outline" onClick={() => setEditingResult(null)}>Cancel</Button>
            <Button type="submit" form="save-lab-result-form" loading={savingResult}>Save Results</Button>
          </>
        }
      >
        <form id="save-lab-result-form" onSubmit={handleSaveResult} className="space-y-4">
          <div className="space-y-2.5 max-h-60 overflow-y-auto">
            {paramValues.map((pv, idx) => (
              <div key={idx} className="p-3 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                <div className="sm:col-span-4">
                  <p className="text-xs font-bold text-slate-900">{pv.parameter}</p>
                  <p className="text-[10px] text-slate-500">Ref: {pv.reference_range || '—'} {pv.unit}</p>
                </div>
                <input
                  type="text"
                  placeholder="Observed Value"
                  value={pv.value}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    const nextFlag = computeFlag(nextVal, pv.min_value, pv.max_value);
                    setParamValues((arr) =>
                      arr.map((row, i) => (i === idx ? { ...row, value: nextVal, flag: nextFlag } : row)),
                    );
                  }}
                  className={`${INPUT_CONTROL_CLASS} sm:col-span-4`}
                />
                <select
                  value={pv.flag}
                  onChange={(e) =>
                    setParamValues((arr) =>
                      arr.map((row, i) => (i === idx ? { ...row, flag: e.target.value } : row)),
                    )
                  }
                  className={`${INPUT_CONTROL_CLASS} sm:col-span-4`}
                >
                  <option value="NORMAL">NORMAL</option>
                  <option value="LOW">LOW</option>
                  <option value="HIGH">HIGH</option>
                  <option value="CRITICAL">CRITICAL</option>
                </select>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Overall Assessment Flag">
              <select
                value={resultAbnormalFlag}
                onChange={(e) => setResultAbnormalFlag(e.target.value)}
                className={INPUT_CONTROL_CLASS}
              >
                <option value="NORMAL">NORMAL</option>
                <option value="ABNORMAL">ABNORMAL</option>
                <option value="CRITICAL">CRITICAL</option>
              </select>
            </FormField>
            <FormField label="Attach Scanned PDF / Image Report">
              <input
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp"
                onChange={(e) => setResultFile(e.target.files?.[0] || null)}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>

          <FormField label="Interpretation / Lab Remarks">
            <textarea
              rows={2}
              value={resultSummary}
              onChange={(e) => setResultSummary(e.target.value)}
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
        </form>
      </Modal>

      {/* Doctor Review & Sign-Off Modal */}
      <Modal
        isOpen={Boolean(reviewOrder)}
        onClose={() => setReviewOrder(null)}
        title={`Doctor Verification — ${reviewOrder?.order_number || ''}`}
        subtitle={`Patient: ${reviewOrder?.patient_name || ''}`}
        footer={
          <>
            <Button variant="outline" onClick={() => setReviewOrder(null)}>Cancel</Button>
            <Button type="submit" form="review-lab-order-form" loading={savingReview}>
              Approve &amp; Sign Lab Report
            </Button>
          </>
        }
      >
        <form id="review-lab-order-form" onSubmit={handleReviewOrder} className="space-y-4">
          <FormField label="Doctor Clinical Review Notes">
            <textarea
              rows={3}
              value={reviewNotes}
              onChange={(e) => setReviewNotes(e.target.value)}
              placeholder="e.g. Mildly low ferritin noted; continue oral iron & recheck in 8 weeks."
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
        </form>
      </Modal>

      {/* Add Lab Test Catalogue Modal */}
      <Modal
        isOpen={isTestOpen}
        onClose={() => setIsTestOpen(false)}
        size="lg"
        title="Add Lab Test to Catalogue"
        subtitle="Define diagnostic test metadata and reference range parameters."
        footer={
          <>
            <Button variant="outline" onClick={() => setIsTestOpen(false)}>Cancel</Button>
            <Button type="submit" form="add-lab-test-form" loading={savingTest}>Save Lab Test</Button>
          </>
        }
      >
        <form id="add-lab-test-form" onSubmit={handleCreateTest} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <FormField label="Test Name" required className="sm:col-span-2">
              <input
                type="text"
                required
                value={testForm.name}
                onChange={(e) => setTestForm((p) => ({ ...p, name: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Test Code">
              <input
                type="text"
                value={testForm.code}
                onChange={(e) => setTestForm((p) => ({ ...p, code: e.target.value }))}
                placeholder="LAB-IGE"
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <FormField label="Category">
              <input
                type="text"
                value={testForm.category}
                onChange={(e) => setTestForm((p) => ({ ...p, category: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Sample Type">
              <input
                type="text"
                value={testForm.sample_type}
                onChange={(e) => setTestForm((p) => ({ ...p, sample_type: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="TAT (Hours)">
              <input
                type="number"
                min={1}
                value={testForm.turnaround_hours}
                onChange={(e) => setTestForm((p) => ({ ...p, turnaround_hours: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
            <FormField label="Fee (INR)">
              <input
                type="number"
                min={0}
                value={testForm.price}
                onChange={(e) => setTestForm((p) => ({ ...p, price: e.target.value }))}
                className={INPUT_CONTROL_CLASS}
              />
            </FormField>
          </div>
          <div className="space-y-2 pt-2 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700">Structured Parameters</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setTestForm((p) => ({
                    ...p,
                    parameters: [...p.parameters, { name: '', unit: '', reference_range: '', min_value: '', max_value: '' }],
                  }))
                }
              >
                + Add Parameter
              </Button>
            </div>
            {testForm.parameters.map((param, idx) => (
              <div key={idx} className="grid grid-cols-1 sm:grid-cols-5 gap-2">
                <input
                  type="text"
                  placeholder="Parameter"
                  value={param.name}
                  onChange={(e) =>
                    setTestForm((p) => ({
                      ...p,
                      parameters: p.parameters.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r)),
                    }))
                  }
                  className={INPUT_CONTROL_CLASS}
                />
                <input
                  type="text"
                  placeholder="Unit"
                  value={param.unit}
                  onChange={(e) =>
                    setTestForm((p) => ({
                      ...p,
                      parameters: p.parameters.map((r, i) => (i === idx ? { ...r, unit: e.target.value } : r)),
                    }))
                  }
                  className={INPUT_CONTROL_CLASS}
                />
                <input
                  type="text"
                  placeholder="Ref Range"
                  value={param.reference_range}
                  onChange={(e) =>
                    setTestForm((p) => ({
                      ...p,
                      parameters: p.parameters.map((r, i) => (i === idx ? { ...r, reference_range: e.target.value } : r)),
                    }))
                  }
                  className={INPUT_CONTROL_CLASS}
                />
                <input
                  type="number"
                  step="any"
                  placeholder="Min"
                  value={param.min_value}
                  onChange={(e) =>
                    setTestForm((p) => ({
                      ...p,
                      parameters: p.parameters.map((r, i) => (i === idx ? { ...r, min_value: e.target.value } : r)),
                    }))
                  }
                  className={INPUT_CONTROL_CLASS}
                />
                <input
                  type="number"
                  step="any"
                  placeholder="Max"
                  value={param.max_value}
                  onChange={(e) =>
                    setTestForm((p) => ({
                      ...p,
                      parameters: p.parameters.map((r, i) => (i === idx ? { ...r, max_value: e.target.value } : r)),
                    }))
                  }
                  className={INPUT_CONTROL_CLASS}
                />
              </div>
            ))}
          </div>
        </form>
      </Modal>
    </div>
  );
};
