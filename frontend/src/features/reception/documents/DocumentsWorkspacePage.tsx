import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Camera, Download, FileCheck, FileText, Printer, ScanText, Upload } from 'lucide-react';
import { apiRequest, openAuthenticatedFile } from '../../../lib/api';
import { DocumentScannerModal } from '../../../components/documents/DocumentScannerModal';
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
  extracted_text?: string;
  ocr_confidence?: number;
  scan_source?: string;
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
  const [scanInitialMode, setScanInitialMode] = useState<'UPLOAD' | 'CAMERA'>('UPLOAD');
  const [ocrPreviewDoc, setOcrPreviewDoc] = useState<AttachmentRow | null>(null);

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

  const openScanner = (mode: 'UPLOAD' | 'CAMERA') => {
    if (!selectedPatientId) {
      notify('Select a patient first before scanning a document.', 'warning');
      return;
    }
    setScanInitialMode(mode);
    setIsUploadOpen(true);
  };

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return attachments.filter((doc) => {
      if (categoryFilter !== 'ALL' && doc.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        doc.file_name.toLowerCase().includes(q) ||
        doc.category.toLowerCase().includes(q) ||
        (doc.notes || '').toLowerCase().includes(q) ||
        (doc.extracted_text || '').toLowerCase().includes(q)
      );
    });
  }, [attachments, categoryFilter, searchQuery]);

  const columns: DataColumn<AttachmentRow>[] = [
    {
      key: 'name',
      header: 'Document & OCR Index',
      render: (doc) => (
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="font-bold text-slate-900">{doc.file_name}</p>
            {doc.scan_source === 'CAMERA_SCAN' && (
              <span className="px-1.5 py-0.5 rounded bg-teal-50 text-teal-700 border border-teal-200 text-[10px] font-bold">
                Camera Scan
              </span>
            )}
            {doc.extracted_text && (
              <button
                type="button"
                onClick={() => setOcrPreviewDoc(doc)}
                className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-bold inline-flex items-center gap-1 hover:bg-blue-100"
              >
                <ScanText className="w-3 h-3" /> OCR Text
              </button>
            )}
          </div>
          {doc.notes && <p className="text-[11px] text-slate-500 mt-0.5">{doc.notes}</p>}
          {doc.extracted_text && (
            <p className="text-[11px] text-slate-500 italic mt-0.5 line-clamp-1">{doc.extracted_text}</p>
          )}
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
        title="Patient Documents & Scanned Records"
        description="Capture documents via camera, crop/rotate scans, extract text on-device via OCR, and search encrypted records."
        secondaryActions={
          <Button variant="outline" leftIcon={<Camera className="w-4 h-4 text-teal-600" />} onClick={() => openScanner('CAMERA')}>
            Scan with Camera
          </Button>
        }
        primaryAction={
          <Button leftIcon={<Upload className="w-4 h-4" />} onClick={() => openScanner('UPLOAD')}>
            Upload / OCR Scan
          </Button>
        }
      />

      <FilterPanel
        rightSlot={
          <SearchBar
            value={searchQuery}
            onChange={setSearchQuery}
            placeholder="Search filename, category, or OCR text..."
            className="w-72"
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
          <option value="Prescription_External">External Prescription</option>
          <option value="ID_Proof">ID / Insurance Card</option>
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
        emptyDescription="Upload PDFs or capture paper forms cleanly using the Camera & OCR Scanner."
        emptyAction={<Button onClick={() => openScanner('CAMERA')}>Scan First Document</Button>}
      />

      <DocumentScannerModal
        isOpen={isUploadOpen}
        onClose={() => setIsUploadOpen(false)}
        patientId={selectedPatientId}
        initialMode={scanInitialMode}
        onSaved={() => loadAttachments(selectedPatientId)}
      />

      <Modal
        isOpen={Boolean(ocrPreviewDoc)}
        onClose={() => setOcrPreviewDoc(null)}
        title={`Extracted OCR Text — ${ocrPreviewDoc?.file_name || ''}`}
        subtitle={ocrPreviewDoc?.ocr_confidence ? `On-device OCR confidence: ${ocrPreviewDoc.ocr_confidence}%` : 'Extracted searchable text'}
        size="md"
        footer={<Button onClick={() => setOcrPreviewDoc(null)}>Close</Button>}
      >
        <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 font-mono text-xs text-slate-800 whitespace-pre-wrap max-h-96 overflow-y-auto flex items-start gap-2">
          <FileText className="w-4 h-4 text-blue-600 flex-shrink-0 mt-0.5" />
          <span>{ocrPreviewDoc?.extracted_text || 'No text extracted.'}</span>
        </div>
      </Modal>
    </div>
  );
};
