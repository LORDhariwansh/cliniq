import React, { useState, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Camera,
  Upload,
  Image as ImageIcon,
  CheckCircle2,
  AlertCircle,
  Columns,
  Trash2,
  Eye,
  User,
  Calendar,
  Lock,
  Sparkles,
  Layers,
  ZoomIn,
  Search,
  XCircle,
} from 'lucide-react';
import { apiRequest, getStoredToken } from '../lib/api';

const AuthPhotoImg: React.FC<{ photoId: string; alt: string; className?: string; style?: React.CSSProperties }> = ({
  photoId,
  alt,
  className,
  style,
}) => {
  const [src, setSrc] = useState<string>('');
  useEffect(() => {
    let cancelled = false;
    let objUrl: string | null = null;
    const token = getStoredToken();
    fetch(`/api/v1/photos/${photoId}/file`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then((r) => (r.ok ? r.blob() : null))
      .then((blob) => {
        if (!cancelled && blob) {
          objUrl = URL.createObjectURL(blob);
          setSrc(objUrl);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [photoId]);
  if (!src) return <div className={`bg-slate-200 animate-pulse ${className || ''}`} style={style} />;
  return <img src={src} alt={alt} className={className} style={style} />;
};

interface PatientOption {
  id: string;
  patient_id: string;
  first_name: string;
  last_name: string;
  phone: string;
}

interface ClinicalPhoto {
  id: string;
  patient_id: string;
  encounter_id?: string;
  file_path: string;
  thumbnail_path?: string;
  file_size_bytes: number;
  body_area: string;
  photo_type: 'BEFORE' | 'AFTER' | 'PROGRESS' | 'DERMOSCOPY';
  clinical_notes?: string;
  has_clinical_consent: boolean;
  has_promotional_consent: boolean;
  created_at: string;
}

export const PhotographyPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const urlPatientId = searchParams.get('patientId') || searchParams.get('patient_id');

  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState<string>(urlPatientId || '');
  const [selectedPatient, setSelectedPatient] = useState<PatientOption | null>(null);

  const [photos, setPhotos] = useState<ClinicalPhoto[]>([]);
  const [isLoadingPhotos, setIsLoadingPhotos] = useState(false);

  // Upload Form
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [bodyArea, setBodyArea] = useState('Face (Full)');
  const [photoType, setPhotoType] = useState<'BEFORE' | 'AFTER' | 'PROGRESS' | 'DERMOSCOPY'>('BEFORE');
  const [clinicalNotes, setClinicalNotes] = useState('');
  const [clinicalConsent, setClinicalConsent] = useState(true);
  const [promotionalConsent, setPromotionalConsent] = useState(false);

  const [isUploading, setIsUploading] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Gallery Filter
  const [filterType, setFilterType] = useState<string>('ALL');

  // Before & After Interactive Slider State
  const [beforePhoto, setBeforePhoto] = useState<ClinicalPhoto | null>(null);
  const [afterPhoto, setAfterPhoto] = useState<ClinicalPhoto | null>(null);
  const [sliderPosition, setSliderPosition] = useState<number>(50);
  const [isDraggingSlider, setIsDraggingSlider] = useState(false);
  const sliderContainerRef = useRef<HTMLDivElement>(null);

  // Lightbox Modal
  const [lightboxPhoto, setLightboxPhoto] = useState<ClinicalPhoto | null>(null);

  useEffect(() => {
    fetchPatients();
  }, []);

  useEffect(() => {
    if (selectedPatientId) {
      const p = patients.find((pt) => pt.id === selectedPatientId);
      if (p) setSelectedPatient(p);
      fetchPhotos(selectedPatientId);
    } else {
      setPhotos([]);
      setSelectedPatient(null);
    }
  }, [selectedPatientId, patients]);

  const fetchPatients = async () => {
    try {
      const ptsData = await apiRequest<any[]>('/patients');
      const mapped = ptsData.map((p) => ({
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
    } catch {
      // Ignore
    }
  };

  const fetchPhotos = async (pId: string) => {
    setIsLoadingPhotos(true);
    try {
      const data = await apiRequest<ClinicalPhoto[]>(`/photos/patient/${pId}`);
      setPhotos(data);

      // Auto-populate Before & After if available
      const befores = data.filter((p) => p.photo_type === 'BEFORE');
      const afters = data.filter((p) => p.photo_type === 'AFTER' || p.photo_type === 'PROGRESS');
      if (befores.length > 0 && afters.length > 0) {
        setBeforePhoto(befores[0]);
        setAfterPhoto(afters[0]);
      }
    } catch (err) {
      console.error('Failed to load photos:', err);
    } finally {
      setIsLoadingPhotos(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      setSelectedFile(file);
      setPreviewUrl(URL.createObjectURL(file));
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPatientId) {
      setErrorMessage('Please select a patient first');
      return;
    }
    if (!selectedFile) {
      setErrorMessage('Please choose a photograph to upload');
      return;
    }

    setIsUploading(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    const formData = new FormData();
    formData.append('patient_id', selectedPatientId);
    formData.append('body_area', bodyArea);
    formData.append('photo_type', photoType);
    if (clinicalNotes) formData.append('clinical_notes', clinicalNotes);
    formData.append('has_clinical_consent', String(clinicalConsent));
    formData.append('has_promotional_consent', String(promotionalConsent));
    formData.append('file', selectedFile);

    try {
      await apiRequest('/photos/upload', {
        method: 'POST',
        body: formData,
      });

      setSuccessMessage('Clinical photograph securely encrypted and saved!');
      setSelectedFile(null);
      setPreviewUrl(null);
      setClinicalNotes('');
      fetchPhotos(selectedPatientId);
    } catch (err: any) {
      setErrorMessage(err.message || 'Error uploading photograph');
    } finally {
      setIsUploading(false);
    }
  };

  const handleSliderMove = (clientX: number) => {
    if (!sliderContainerRef.current) return;
    const rect = sliderContainerRef.current.getBoundingClientRect();
    const x = clientX - rect.left;
    const pos = Math.max(0, Math.min(100, (x / rect.width) * 100));
    setSliderPosition(pos);
  };

  const filteredPhotos = photos.filter((p) => {
    if (filterType === 'ALL') return true;
    return p.photo_type === filterType;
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
          <div className="flex items-center gap-2 text-purple-600 text-xs font-bold uppercase tracking-wider mb-1">
            <Sparkles className="w-4 h-4" />
            <span>Clinical Photography & Trichoscopy</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#20243A] tracking-tight">
            Clinical Photography & Comparison
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Standardized lesion monitoring, before/after interactive split slider, and encrypted local storage.
          </p>
        </div>

        {/* Selected Patient Banner */}
        {selectedPatient && (
          <div className="flex items-center gap-3 p-3 bg-purple-50/70 border border-purple-200 rounded-xl">
            <div className="w-10 h-10 rounded-xl bg-purple-600 text-white flex items-center justify-center font-bold text-sm shadow-xs">
              {selectedPatient.first_name.charAt(0)}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-[#20243A] text-sm leading-tight">
                  {selectedPatient.first_name} {selectedPatient.last_name}
                </h3>
                <span className="font-mono text-[10px] text-purple-700 bg-white px-1.5 py-0.2 rounded border border-purple-200">
                  {selectedPatient.patient_id}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5 font-mono">{selectedPatient.phone}</p>
            </div>
          </div>
        )}
      </div>

      {/* Main 2-Column: Upload Card + Interactive Slider */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Upload Form & Patient Selection (5 cols) */}
        <div className="lg:col-span-5 space-y-6">
          {/* Patient Selector */}
          <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-5 space-y-3">
            <h3 className="font-bold text-[#20243A] text-xs uppercase tracking-wider flex items-center gap-2">
              <User className="w-4 h-4 text-purple-600" />
              Select Patient
            </h3>
            <div className="space-y-1.5 max-h-40 overflow-y-auto custom-scrollbar">
              {patients.map((p) => {
                const isSelected = p.id === selectedPatientId;
                return (
                  <div
                    key={p.id}
                    onClick={() => setSelectedPatientId(p.id)}
                    className={`p-2.5 rounded-xl cursor-pointer transition-all text-xs flex items-center justify-between ${
                      isSelected
                        ? 'bg-purple-600 text-white shadow-xs'
                        : 'bg-[#F7F8FC] hover:bg-slate-100 text-[#20243A]'
                    }`}
                  >
                    <div>
                      <p className="font-bold">{p.first_name} {p.last_name}</p>
                      <p className={`text-[10px] font-mono ${isSelected ? 'text-purple-200' : 'text-slate-400'}`}>
                        {p.patient_id} &bull; {p.phone}
                      </p>
                    </div>
                    {isSelected && <CheckCircle2 className="w-4 h-4 text-white" />}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Secure Photo Upload Form */}
          <form onSubmit={handleUpload} className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-5 space-y-4 text-xs">
            <h3 className="font-bold text-[#20243A] text-sm flex items-center gap-2 pb-2 border-b border-[#E8ECF4]">
              <Upload className="w-4 h-4 text-purple-600" />
              Upload Clinical Photo
            </h3>

            {/* Dropzone */}
            <div className="border-2 border-dashed border-[#E8ECF4] hover:border-purple-400 rounded-xl p-4 text-center cursor-pointer transition-colors relative bg-[#F7F8FC]">
              <input
                type="file"
                accept="image/*"
                onChange={handleFileChange}
                className="absolute inset-0 opacity-0 cursor-pointer"
              />
              {previewUrl ? (
                <div className="flex flex-col items-center gap-2">
                  <img src={previewUrl} alt="Preview" className="h-28 object-contain rounded-lg border border-[#E8ECF4]" />
                  <span className="text-[11px] font-bold text-purple-600">Click to change photograph</span>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-1.5 py-2">
                  <Camera className="w-8 h-8 text-purple-400" />
                  <p className="font-bold text-[#20243A]">Drag & drop photo or browse</p>
                  <p className="text-[10px] text-slate-400">Supports JPEG, PNG, HEIC up to 25MB</p>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Photo Classification</label>
                <select
                  value={photoType}
                  onChange={(e) => setPhotoType(e.target.value as any)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 font-semibold text-[#20243A]"
                >
                  <option value="BEFORE">Before Treatment</option>
                  <option value="AFTER">After Treatment</option>
                  <option value="PROGRESS">Progress / Interim</option>
                  <option value="DERMOSCOPY">Dermoscopy</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Anatomical Region</label>
                <select
                  value={bodyArea}
                  onChange={(e) => setBodyArea(e.target.value)}
                  className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 font-semibold text-[#20243A]"
                >
                  <option value="Face (Full)">Face (Full)</option>
                  <option value="Cheek Left">Cheek Left</option>
                  <option value="Cheek Right">Cheek Right</option>
                  <option value="Forehead">Forehead</option>
                  <option value="Scalp">Scalp / Vertex</option>
                  <option value="Neck">Neck</option>
                  <option value="Back">Back</option>
                  <option value="Arms / Hands">Arms / Hands</option>
                  <option value="Legs / Feet">Legs / Feet</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">Clinical Notes & Findings</label>
              <input
                type="text"
                value={clinicalNotes}
                onChange={(e) => setClinicalNotes(e.target.value)}
                placeholder="e.g. Session 3 of Q-Switched Nd:YAG Laser, significant clearance"
                className="w-full bg-[#F7F8FC] border border-[#E8ECF4] rounded-xl p-2 text-[#20243A]"
              />
            </div>

            {/* Consent Controls */}
            <div className="space-y-1.5 p-3 rounded-xl bg-purple-50/60 border border-purple-200/60 text-[11px]">
              <label className="flex items-center gap-2 cursor-pointer font-bold text-purple-900">
                <input
                  type="checkbox"
                  checked={clinicalConsent}
                  onChange={(e) => setClinicalConsent(e.target.checked)}
                  className="rounded text-purple-600 focus:ring-purple-500"
                />
                <span>Patient signed medical record consent</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer font-semibold text-purple-800">
                <input
                  type="checkbox"
                  checked={promotionalConsent}
                  onChange={(e) => setPromotionalConsent(e.target.checked)}
                  className="rounded text-purple-600 focus:ring-purple-500"
                />
                <span>Promotional & Case Study consent granted</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={isUploading}
              className="w-full py-2.5 bg-purple-600 hover:bg-purple-700 active:bg-purple-800 text-white rounded-xl font-bold shadow-xs transition-colors disabled:opacity-50"
            >
              {isUploading ? 'Encrypting & Saving...' : 'Save Photograph to EMR'}
            </button>
          </form>
        </div>

        {/* Right Column: Interactive Before & After Comparison Slider (7 cols) */}
        <div className="lg:col-span-7 space-y-6">
          <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8ECF4]">
              <h3 className="text-sm font-bold text-[#20243A] flex items-center gap-2">
                <Columns className="w-4 h-4 text-purple-600" />
                Before & After Comparison Slider
              </h3>
              <span className="text-[11px] text-slate-400">Drag vertical divider to compare</span>
            </div>

            {beforePhoto && afterPhoto ? (
              <div
                ref={sliderContainerRef}
                onMouseDown={() => setIsDraggingSlider(true)}
                onMouseUp={() => setIsDraggingSlider(false)}
                onMouseLeave={() => setIsDraggingSlider(false)}
                onMouseMove={(e) => isDraggingSlider && handleSliderMove(e.clientX)}
                className="relative w-full aspect-[4/3] rounded-xl overflow-hidden select-none cursor-ew-resize border border-[#E8ECF4] shadow-sm bg-slate-900"
              >
                {/* AFTER Photo (Background) */}
                <AuthPhotoImg
                  photoId={afterPhoto.id}
                  alt="After"
                  className="absolute inset-0 w-full h-full object-cover pointer-events-none"
                />
                <span className="absolute top-3 right-3 px-2.5 py-1 rounded-full text-xs font-bold bg-green-600 text-white shadow-sm z-10">
                  AFTER ({afterPhoto.photo_type})
                </span>

                {/* BEFORE Photo (Clipped Overlay) */}
                <div
                  className="absolute inset-0 overflow-hidden pointer-events-none"
                  style={{ width: `${sliderPosition}%` }}
                >
                  <AuthPhotoImg
                    photoId={beforePhoto.id}
                    alt="Before"
                    className="absolute inset-0 w-full h-full object-cover max-w-none"
                    style={{ width: sliderContainerRef.current ? `${sliderContainerRef.current.clientWidth}px` : '100%' }}
                  />
                  <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full text-xs font-bold bg-blue-600 text-white shadow-sm z-10">
                    BEFORE ({beforePhoto.photo_type})
                  </span>
                </div>

                {/* Vertical Divider Handle */}
                <div
                  className="absolute top-0 bottom-0 w-1 bg-white shadow-lg pointer-events-none flex items-center justify-center"
                  style={{ left: `${sliderPosition}%` }}
                >
                  <div className="w-7 h-7 rounded-full bg-white text-purple-700 shadow-md flex items-center justify-center font-bold text-xs">
                    ⇄
                  </div>
                </div>
              </div>
            ) : (
              <div className="aspect-[4/3] rounded-xl border border-dashed border-[#E8ECF4] bg-[#F7F8FC] flex flex-col items-center justify-center p-6 text-center text-slate-400">
                <Columns className="w-12 h-12 text-slate-300 mb-2" />
                <h4 className="font-bold text-slate-700 text-sm">Comparison requires Before & After photos</h4>
                <p className="text-xs text-slate-400 max-w-sm mt-1">
                  Upload or select a "Before" photo and an "After" photo from the gallery below to enable the split slider.
                </p>
              </div>
            )}
          </div>

          {/* Photo Gallery Grid */}
          <div className="bg-white rounded-2xl border border-[#E8ECF4] shadow-card p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[#E8ECF4]">
              <h3 className="text-sm font-bold text-[#20243A] flex items-center gap-2">
                <ImageIcon className="w-4 h-4 text-purple-600" />
                Patient Photo Gallery ({filteredPhotos.length})
              </h3>

              {/* Gallery Filter Pills */}
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                {['ALL', 'BEFORE', 'AFTER', 'PROGRESS', 'DERMOSCOPY'].map((t) => (
                  <button
                    key={t}
                    onClick={() => setFilterType(t)}
                    className={`px-2.5 py-1 rounded-lg transition-colors ${
                      filterType === t
                        ? 'bg-purple-600 text-white font-bold'
                        : 'bg-[#F7F8FC] text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>

            {filteredPhotos.length > 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {filteredPhotos.map((photo) => (
                  <div
                    key={photo.id}
                    className="group relative rounded-xl border border-[#E8ECF4] overflow-hidden aspect-square bg-slate-100 shadow-xs"
                  >
                    <AuthPhotoImg
                      photoId={photo.id}
                      alt={photo.body_area}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-slate-900/80 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity p-2.5 flex flex-col justify-end text-white text-[11px]">
                      <p className="font-bold">{photo.body_area}</p>
                      <p className="text-[10px] opacity-80">{photo.created_at.slice(0, 10)}</p>
                      <div className="flex gap-1.5 mt-2">
                        <button
                          onClick={() => setBeforePhoto(photo)}
                          className="px-2 py-0.5 rounded bg-blue-600 hover:bg-blue-700 font-bold text-[10px]"
                        >
                          Set Before
                        </button>
                        <button
                          onClick={() => setAfterPhoto(photo)}
                          className="px-2 py-0.5 rounded bg-green-600 hover:bg-green-700 font-bold text-[10px]"
                        >
                          Set After
                        </button>
                      </div>
                    </div>
                    <span
                      className={`absolute top-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        photo.photo_type === 'BEFORE'
                          ? 'bg-blue-600 text-white'
                          : photo.photo_type === 'AFTER'
                          ? 'bg-green-600 text-white'
                          : photo.photo_type === 'DERMOSCOPY'
                          ? 'bg-purple-600 text-white'
                          : 'bg-orange-500 text-white'
                      }`}
                    >
                      {photo.photo_type}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-8 text-center text-slate-400 text-xs">
                No photographs recorded for this filter category.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
