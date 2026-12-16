import React, { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Folder,
  FileText,
  Upload,
  Download,
  Search,
  CheckCircle2,
  AlertCircle,
  Lock,
  User,
  Calendar,
  Eye,
  X,
  XCircle,
  FileCheck,
  FileSpreadsheet,
  Sparkles,
} from 'lucide-react';
import { apiRequest, openAuthenticatedFile } from '../lib/api';

interface PatientOption {
  id: string;
  patient_id: string;
  first_name: string;
  last_name: string;
  phone: string;
}

interface AttachmentRecord {
  id: string;
  file_name: string;
  file_size_bytes: number;
  category: string;
  notes?: string;
  is_consent_signed: boolean;
  created_at: string;
}

export const DocumentsPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const urlPatientId = searchParams.get('patientId') || searchParams.get('patient_id');

  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState<string>(urlPatientId || '');
  const [attachments, setAttachments] = useState<AttachmentRecord[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Upload Modal State
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploadCategory, setUploadCategory] = useState('Lab_Report');
  const [uploadNotes, setUploadNotes] = useState('');
  const [isConsentSigned, setIsConsentSigned] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    fetchPatients();
  }, []);

  useEffect(() => {
    if (selectedPatientId) {
      fetchAttachments(selectedPatientId);
    }
  }, [selectedPatientId]);

  const fetchPatients = async () => {
    try {
      const data = await apiRequest<any[]>('/patients');
      const mapped = data.map((p) => ({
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
    } catch (err) {
      console.error('Failed to load patients:', err);
    }
  };

  const fetchAttachments = async (pId: string) => {
    setIsLoading(true);
    try {
      const data = await apiRequest<AttachmentRecord[]>(`/patients/${pId}/attachments`);
      setAttachments(data);
    } catch (err) {
      console.error('Failed to load attachments:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleUploadAttachment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatientId || !selectedFile) {
      setErrorMessage('Please select a patient and file');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    const formData = new FormData();
    formData.append('file', selectedFile);
    formData.append('category', uploadCategory);
    if (uploadNotes) formData.append('notes', uploadNotes);
    formData.append('is_consent_signed', String(isConsentSigned));

    try {
      await apiRequest(`/patients/${selectedPatientId}/attachments`, {
        method: 'POST',
        body: formData,
      });

      setSuccessMessage('Patient attachment / consent form uploaded successfully!');
      setIsUploadModalOpen(false);
      setSelectedFile(null);
      setUploadNotes('');
      fetchAttachments(selectedPatientId);
    } catch (err: any) {
      setErrorMessage(err.message || 'Error uploading document');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDownload = (attId: string) => {
    openAuthenticatedFile(`/patients/attachments/${attId}/file`, `attachment-${attId}.pdf`).catch((err: any) =>
      setErrorMessage(err?.message || 'Unable to download attachment')
    );
  };

  const filteredAttachments = attachments.filter((att) => {
    if (categoryFilter !== 'ALL' && att.category !== categoryFilter) return false;
    if (searchQuery.trim() && !att.file_name.toLowerCase().includes(searchQuery.toLowerCase())) return false;
    return true;
  });

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-12">
      {/* Notifications */}
      {successMessage && (
        <div className="p-4 bg-green-50 border border-green-200 text-green-800 rounded-2xl flex items-center gap-2 text-xs font-semibold shadow-xs animate-fadeIn">
          <CheckCircle2 className="w-4 h-4 text-green-600" />
          <span>{successMessage}</span>
        </div>
      )}
      {errorMessage && (
        <div className="p-4 bg-coral-50 border border-coral-200 text-coral-800 rounded-2xl flex items-center gap-2 text-xs font-semibold shadow-xs animate-fadeIn">
          <AlertCircle className="w-4 h-4 text-coral-600" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Header Card */}
      <div className="bg-white p-6 rounded-2xl border border-[#E8ECF4] shadow-card flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-blue-600 text-xs font-bold uppercase tracking-wider mb-1">
            <Sparkles className="w-4 h-4" />
            <span>Document & Consent Repository</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#20243A] tracking-tight">
            Patient Documents & Consents
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Signed procedure consent forms, lab test reports, biopsy results, and clinical referral letters.
          </p>
        </div>

        <button
          onClick={() => setIsUploadModalOpen(true)}
          className="flex items-center gap-2 px-5 py-3 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white rounded-xl text-sm font-bold shadow-md shadow-blue-500/25 transition-all"
        >
          <Upload className="w-4 h-4" />
          <span>+ Upload Document</span>
        </button>
      </div>

      {/* 2-Column: Patient Selector & Document List */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Patient Selector (4 cols) */}
        <div className="lg:col-span-4 space-y-6">
          <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-5 space-y-3">
            <h3 className="font-bold text-[#20243A] text-xs uppercase tracking-wider flex items-center gap-2">
              <User className="w-4 h-4 text-blue-600" />
              Select Patient
            </h3>
            <div className="space-y-1.5 max-h-96 overflow-y-auto custom-scrollbar">
              {patients.map((p) => {
                const isSelected = p.id === selectedPatientId;
                return (
                  <div
                    key={p.id}
                    onClick={() => setSelectedPatientId(p.id)}
                    className={`p-3 rounded-xl cursor-pointer transition-all text-xs flex items-center justify-between ${
                      isSelected
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'bg-[#F7F8FC] hover:bg-slate-100 text-[#20243A]'
                    }`}
                  >
                    <div>
                      <p className="font-bold">{p.first_name} {p.last_name}</p>
                      <p className={`text-[10px] font-mono ${isSelected ? 'text-blue-100' : 'text-slate-400'}`}>
                        {p.patient_id} &bull; {p.phone}
                      </p>
                    </div>
                    {isSelected && <CheckCircle2 className="w-4 h-4 text-white" />}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Column: Documents Grid (8 cols) */}
        <div className="lg:col-span-8 space-y-4">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-[#E8ECF4] shadow-card">
            <div className="flex items-center gap-1.5 overflow-x-auto custom-scrollbar">
              {['ALL', 'Consent_Form', 'Lab_Report', 'Referral', 'Other'].map((cat) => (
                <button
                  key={cat}
                  onClick={() => setCategoryFilter(cat)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                    categoryFilter === cat
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-[#F7F8FC] text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {cat.replace('_', ' ')}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-60">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search file name..."
                className="w-full bg-[#F7F8FC] pl-9 pr-3 py-1.5 rounded-xl text-xs border border-[#E8ECF4] focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-6">
            {isLoading ? (
              <div className="p-12 text-center text-slate-400">
                <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
                <p className="text-xs font-mono">Loading patient attachments...</p>
              </div>
            ) : filteredAttachments.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {filteredAttachments.map((att) => (
                  <div
                    key={att.id}
                    className="p-4 rounded-xl border border-[#E8ECF4] bg-[#F7F8FC] hover:bg-slate-50 transition-colors flex items-start justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <FileText className="w-4 h-4 text-blue-600 flex-shrink-0" />
                        <span className="font-bold text-xs text-[#20243A] truncate max-w-[180px]">
                          {att.file_name}
                        </span>
                      </div>
                      <span className="inline-block text-[10px] font-bold px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                        {att.category.replace('_', ' ')}
                      </span>
                      {att.notes && <p className="text-[11px] text-slate-500 mt-1">{att.notes}</p>}
                    </div>

                    <button
                      onClick={() => handleDownload(att.id)}
                      className="p-2 bg-white border border-[#E8ECF4] hover:bg-blue-50 hover:text-blue-600 text-slate-600 rounded-xl transition-colors shadow-xs"
                      title="Download Document"
                    >
                      <Download className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-12 text-center text-slate-400 text-xs">
                No attachments or consent records found for this patient.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Upload Document Modal */}
      {isUploadModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4 overflow-y-auto animate-fadeIn">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-modal border border-[#E8ECF4] p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8ECF4]">
              <h3 className="text-base font-bold text-[#20243A]">Upload Patient Document</h3>
              <button onClick={() => setIsUploadModalOpen(false)} className="text-slate-400 hover:text-slate-600">
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleUploadAttachment} className="space-y-4">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Choose File (PDF, Image, Doc) *</label>
                <input
                  type="file"
                  required
                  onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A]"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Document Category</label>
                <select
                  value={uploadCategory}
                  onChange={(e) => setUploadCategory(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A] font-semibold"
                >
                  <option value="Consent_Form">Signed Procedure Consent Form</option>
                  <option value="Lab_Report">Pathology / Blood Report</option>
                  <option value="Referral">Physician Referral Letter</option>
                  <option value="Biopsy">Biopsy / Histopathology</option>
                  <option value="Other">Other Clinical Document</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Notes</label>
                <input
                  type="text"
                  placeholder="e.g. Chemical peel informed consent signed before treatment"
                  value={uploadNotes}
                  onChange={(e) => setUploadNotes(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2.5 text-[#20243A]"
                />
              </div>

              <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-700 pt-1">
                <input
                  type="checkbox"
                  checked={isConsentSigned}
                  onChange={(e) => setIsConsentSigned(e.target.checked)}
                  className="rounded text-blue-600 focus:ring-blue-500"
                />
                <span>Document contains patient physical / digital signature</span>
              </label>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E8ECF4]">
                <button
                  type="button"
                  onClick={() => setIsUploadModalOpen(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl shadow-xs"
                >
                  {isSubmitting ? 'Uploading...' : 'Save Document'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
