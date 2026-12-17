import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download, FileCheck, Printer, Upload } from 'lucide-react';
import { apiRequest, openAuthenticatedFile } from '../../../lib/api';
import { FormField, INPUT_CONTROL_CLASS } from '../../../components/forms/FormField';
import { FilterPanel } from '../../../components/shared/FilterPanel';
import { PageHeader } from '../../../components/shared/PageHeader';
import { SearchBar } from '../../../components/shared/SearchBar';
import { DataColumn, DataTable } from '../../../components/tables/DataTable';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import { useToast } from '../../../components/ui/ToastNotification';

interface PatientOption {
  id: string;
  patient_id: string;
  first_name: string;
  last_name: string;
  phone: string;
}

interface AttachmentRow {
  id: string;
  file_name: string;
  file_size_bytes: number;
  category: string;
  notes?: string;
  is_consent_signed: boolean;
  created_at: string;
}

export const DocumentsWorkspacePage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const urlPatientId = searchParams.get('patientId') || searchParams.get('patient_id') || '';
  const { notify } = useToast();

  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState(urlPatientId);
  const [attachments, setAttachments] = useState<AttachmentRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadCategory, setUploadCategory] = useState('Lab_Report');
  const [uploadNotes, setUploadNotes] = useState('');
  const [isConsentSigned, setIsConsentSigned] = useState(false);
  const [isUploading, setIsUploading] = useState(false);

  const loadPatients = async () => {
    try {
      const rows = await apiRequest<any[]>('/patients');
      const mapped = (Array.isArray(rows) ? rows : []).map((p) => ({
        id: p.id,
        patient_id: p.patient_id,
        first_name: p.first_name,
        last_name: p.last_name,
        phone: p.phone,
      }));
      setPatients(mapped);
      if (!selectedPatientId && mapped.length > 0) {
        setSelectedPatientId(mapped[0].id);
      }
    } catch (err: any) {
      setError(err?.message || 'Unable to load patients');
    }
  };

  const loadAttachments = async (pid: string) => {
    if (!pid) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiRequest<AttachmentRow[]>(`/patients/${pid}/attachments`);
      setAttachments(Array.isArray(data) ? data : []);
    } catch (err: any) {
      setError(err?.message || 'Unable to load patient documents');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadPatients();
  }, []);

  useEffect(() => {
    if (selectedPatientId) void loadAttachments(selectedPatientId);
  }, [selectedPatientId]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatientId || !selectedFile) {
      notify('Select a patient and document file before uploading.', 'warning');
      return;
    }
    setIsUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', selectedFile);
      fd.append('category', uploadCategory);
      fd.append('notes', uploadNotes);
      fd.append('is_consent_signed', isConsentSigned ? 'true' : 'false');
      await apiRequest(`/patients/${selectedPatientId}/attachments`, {
        method: 'POST',
        body: fd,
      });
      notify('Document encrypted and stored in private clinic bucket', 'success');
      setIsUploadOpen(false);
      setSelectedFile(null);
      setUploadNotes('');
      setIsConsentSigned(false);
      await loadAttachments(selectedPatientId);
    } catch (err: any) {
      notify(err?.message || 'Document upload failed', 'error');
    } finally {
      setIsUploading(false);
    }
  };

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return attachments.filter((doc) => {
      if (categoryFilter !== 'ALL' && doc.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        doc.file_name.toLowerCase().includes(q) ||
        doc.category.toLowerCase().includes(q) ||
        (doc.notes || '').toLowerCase().includes(q)
      );
    });
  }, [attachments, categoryFilter, searchQuery]);

  const columns: DataColumn<AttachmentRow>[] = [
    {
      key: 'name',
      header: 'Document Name',
      render: (doc) => (
        <div>
          <p className="font-bold text-slate-900">{doc.file_name}</p>
          {doc.notes && <p className="text-[11px] text-slate-500 mt-0.5">{doc.notes}</p>}
        </div>
      ),
    },
    {
      key: 'category',
      header: 'Category',
      render: (doc) => <StatusBadge status={doc.category} domain="general" />,
    },
    {
      key: 'consent',
      header: 'Consent',
      render: (doc) =>
        doc.is_consent_signed ? (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
            <FileCheck className="w-3.5 h-3.5" /> Signed
          </span>
        ) : (
          <span className="text-xs text-slate-400">—</span>
        ),
    },
    {
      key: 'uploaded',
      header: 'Uploaded',
      render: (doc) => <span className="font-mono text-xs text-slate-600">{String(doc.created_at || '').slice(0, 10)}</span>,
    },
    {
      key: 'actions',
      header: 'Download & Print',
      align: 'right',
      render: (doc) => (
        <div className="inline-flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            leftIcon={<Download className="w-3.5 h-3.5" />}
            onClick={() => openAuthenticatedFile(`/patients/attachments/${doc.id}/download`, doc.file_name)}
          >
            Download
          </Button>
          <Button
            variant="outline"
            size="sm"
            leftIcon={<Printer className="w-3.5 h-3.5" />}
            onClick={() => openAuthenticatedFile(`/patients/attachments/${doc.id}/download`)}
          >
            Print
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-10">
      <PageHeader
        breadcrumbs={[{ label: 'Documents' }]}
        title="Patient Documents"
        description="Search, upload, download, and print signed consent forms, intake records, and external reports."
        primaryAction={
          <Button leftIcon={<Upload className="w-4 h-4" />} onClick={() => setIsUploadOpen(true)}>
            Upload Document
          </Button>
        }
      />

      <FilterPanel
        rightSlot={
          <SearchBar
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search documents..."
            className="w-64"
          />
        }
      >
        <select
          value={selectedPatientId}
          onChange={(e) => setSelectedPatientId(e.target.value)}
          className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800 max-w-xs"
        >
          {patients.map((p) => (
            <option key={p.id} value={p.id}>
              {p.first_name} {p.last_name} ({p.patient_id})
            </option>
          ))}
        </select>

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-800"
        >
          <option value="ALL">All Categories</option>
          <option value="Lab_Report">Lab Report</option>
          <option value="Signed_Consent">Signed Consent</option>
          <option value="Referral">Referral Letter</option>
          <option value="ID_Proof">ID Proof</option>
          <option value="OTHER">Other</option>
        </select>
      </FilterPanel>

      <DataTable
        columns={columns}
        rows={filtered}
        rowKey={(d) => d.id}
        loading={loading}
        error={error}
        onRetry={() => loadAttachments(selectedPatientId)}
        emptyTitle="No documents found for this patient"
        emptyDescription="Upload PDFs or scanned intake forms cleanly into private clinic storage."
        emptyAction={<Button onClick={() => setIsUploadOpen(true)}>Upload First Document</Button>}
      />

      <Modal
        isOpen={isUploadOpen}
        onClose={() => setIsUploadOpen(false)}
        title="Upload Patient Document"
        subtitle="Stored securely inside clinic-scoped private Storage."
        footer={
          <>
            <Button variant="outline" onClick={() => setIsUploadOpen(false)}>Cancel</Button>
            <Button type="submit" form="doc-upload-form" loading={isUploading}>
              Upload File
            </Button>
          </>
        }
      >
        <form id="doc-upload-form" onSubmit={handleUpload} className="space-y-4">
          <FormField label="Select File (PDF, JPG, PNG)" required>
            <input
              type="file"
              required
              accept=".pdf,image/*"
              onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
              className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-blue-50 file:text-blue-700"
            />
          </FormField>
          <FormField label="Category">
            <select
              value={uploadCategory}
              onChange={(e) => setUploadCategory(e.target.value)}
              className={INPUT_CONTROL_CLASS}
            >
              <option value="Lab_Report">Lab Report</option>
              <option value="Signed_Consent">Signed Consent</option>
              <option value="Referral">Referral Letter</option>
              <option value="ID_Proof">ID Proof</option>
              <option value="OTHER">Other</option>
            </select>
          </FormField>
          <FormField label="Notes">
            <input
              type="text"
              value={uploadNotes}
              onChange={(e) => setUploadNotes(e.target.value)}
              placeholder="Optional front-desk note..."
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
          <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={isConsentSigned}
              onChange={(e) => setIsConsentSigned(e.target.checked)}
            />
            <span>Patient consent signature verified on document</span>
          </label>
        </form>
      </Modal>
    </div>
  );
};
