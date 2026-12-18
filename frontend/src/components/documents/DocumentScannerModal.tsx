import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Contrast,
  Crop,
  FileScan,
  RotateCcw,
  RotateCw,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  DEFAULT_SCAN_TRANSFORM,
  renderTransformedScan,
  runClientSideOcr,
  ScanTransformOptions,
} from '../../lib/documentScanner';
import { apiRequest } from '../../lib/api';
import { FormField, INPUT_CONTROL_CLASS } from '../forms/FormField';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { useToast } from '../ui/ToastNotification';

interface DocumentScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  patientId: string;
  initialMode?: 'UPLOAD' | 'CAMERA';
  onSaved: () => Promise<void> | void;
}

export const DocumentScannerModal: React.FC<DocumentScannerModalProps> = ({
  isOpen,
  onClose,
  patientId,
  initialMode = 'UPLOAD',
  onSaved,
}) => {
  const { notify } = useToast();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [sourceMode, setSourceMode] = useState<'UPLOAD' | 'CAMERA'>(initialMode);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const [rawFile, setRawFile] = useState<File | null>(null);
  const [isPdf, setIsPdf] = useState(false);
  const [transform, setTransform] = useState<ScanTransformOptions>(DEFAULT_SCAN_TRANSFORM);
  const [editedBlob, setEditedBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const [category, setCategory] = useState('Lab_Report');
  const [notes, setNotes] = useState('');
  const [isConsentSigned, setIsConsentSigned] = useState(false);
  const [extractedText, setExtractedText] = useState('');
  const [ocrConfidence, setOcrConfidence] = useState<number | null>(null);
  const [ocrEngine, setOcrEngine] = useState<string | null>(null);
  const [ocrProgress, setOcrProgress] = useState<number | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
      setRawFile(null);
      setEditedBlob(null);
      setIsPdf(false);
      setTransform(DEFAULT_SCAN_TRANSFORM);
      setExtractedText('');
      setOcrConfidence(null);
      setOcrEngine(null);
      setOcrProgress(null);
      setNotes('');
      setIsConsentSigned(false);
      setCameraError(null);
      return;
    }
    setSourceMode(initialMode);
  }, [isOpen, initialMode]);

  useEffect(() => {
    if (!rawFile || isPdf) return;
    let revoked: string | null = null;
    let mounted = true;
    renderTransformedScan(rawFile, transform)
      .then((res) => {
        if (!mounted) {
          URL.revokeObjectURL(res.previewUrl);
          return;
        }
        revoked = res.previewUrl;
        setEditedBlob(res.blob);
        setPreviewUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return res.previewUrl;
        });
      })
      .catch(() => {});
    return () => {
      mounted = false;
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [rawFile, isPdf, transform]);

  const startCamera = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('Live webcam API is unavailable in this browser. Use "Mobile Camera / Upload" below.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      });
    } catch (err: any) {
      setCameraError(err?.message || 'Camera permission denied or no camera device detected.');
    }
  };

  const captureFromCamera = async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    if (!blob) return;
    const captured = new File([blob], `scan_${Date.now()}.jpg`, { type: 'image/jpeg' });
    stopCamera();
    setIsPdf(false);
    setTransform(DEFAULT_SCAN_TRANSFORM);
    setRawFile(captured);
    setExtractedText('');
    setOcrConfidence(null);
  };

  const handleFilePicked = (file: File | null) => {
    if (!file) return;
    stopCamera();
    setRawFile(file);
    setIsPdf(file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'));
    setTransform(DEFAULT_SCAN_TRANSFORM);
    setExtractedText('');
    setOcrConfidence(null);
    setOcrEngine(null);
  };

  const handleRunOcr = async () => {
    const targetBlob = editedBlob || rawFile;
    if (!targetBlob || isPdf) {
      notify('Select or capture a document image (JPG/PNG/WebP) to run on-device OCR.', 'warning');
      return;
    }
    setOcrProgress(0);
    try {
      const res = await runClientSideOcr(targetBlob, (pct) => setOcrProgress(pct));
      setExtractedText(res.text);
      setOcrConfidence(res.confidence);
      setOcrEngine(res.engine);
      notify(
        res.text ? `Extracted ${res.text.length} characters locally (${res.confidence}% confidence)` : 'OCR finished with empty text — try B&W contrast or crop.',
        res.text ? 'success' : 'info',
      );
    } catch (err: any) {
      notify(err?.message || 'Client-side OCR engine failed to initialize.', 'error');
    } finally {
      setOcrProgress(null);
    }
  };

  const rotateBy = (delta: 90 | -90) => {
    setTransform((p) => ({
      ...p,
      rotationDegrees: (((p.rotationDegrees + delta) % 360 + 360) % 360) as 0 | 90 | 180 | 270,
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!patientId || !rawFile) {
      notify('Select a patient and document image or PDF before saving.', 'warning');
      return;
    }
    setIsSaving(true);
    try {
      const fileToUpload =
        !isPdf && editedBlob
          ? new File([editedBlob], rawFile.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' })
          : rawFile;

      const fd = new FormData();
      fd.append('file', fileToUpload);
      fd.append('category', category);
      fd.append('notes', notes.trim());
      fd.append('is_consent_signed', isConsentSigned ? 'true' : 'false');
      if (extractedText.trim()) fd.append('extracted_text', extractedText.trim());
      if (ocrConfidence !== null) fd.append('ocr_confidence', String(ocrConfidence));
      if (ocrEngine) fd.append('ocr_engine', ocrEngine);
      fd.append('scan_source', sourceMode === 'CAMERA' ? 'CAMERA_SCAN' : 'FILE_UPLOAD');
      fd.append('rotation_degrees', String(transform.rotationDegrees));
      fd.append(
        'cropped_applied',
        transform.cropTopPct + transform.cropRightPct + transform.cropBottomPct + transform.cropLeftPct > 0
          ? 'true'
          : 'false',
      );

      await apiRequest(`/patients/${patientId}/attachments`, {
        method: 'POST',
        body: fd,
      });
      notify('Document & OCR metadata saved to private patient storage', 'success');
      onClose();
      await onSaved();
    } catch (err: any) {
      notify(err?.message || 'Document upload failed', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Scan & Upload Patient Document"
      subtitle="Camera capture, crop & rotation editor, and 100% on-device Tesseract OCR."
      size="xl"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="doc-scan-form" loading={isSaving} disabled={!rawFile}>
            Save Encrypted Document
          </Button>
        </>
      }
    >
      <form id="doc-scan-form" onSubmit={handleSave} className="space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant={sourceMode === 'UPLOAD' ? 'primary' : 'outline'}
            leftIcon={<Upload className="w-3.5 h-3.5" />}
            onClick={() => {
              stopCamera();
              setSourceMode('UPLOAD');
            }}
          >
            File / Mobile Camera
          </Button>
          <Button
            type="button"
            size="sm"
            variant={sourceMode === 'CAMERA' ? 'primary' : 'outline'}
            leftIcon={<Camera className="w-3.5 h-3.5" />}
            onClick={() => {
              setSourceMode('CAMERA');
              void startCamera();
            }}
          >
            Live Desktop Webcam
          </Button>
        </div>

        {sourceMode === 'CAMERA' && cameraActive && (
          <div className="p-3 rounded-2xl bg-slate-900 space-y-3">
            <video ref={videoRef} autoPlay playsInline muted className="w-full max-h-72 object-contain rounded-xl mx-auto" />
            <div className="flex justify-center gap-3">
              <Button type="button" onClick={captureFromCamera} leftIcon={<Camera className="w-4 h-4" />}>
                Capture Document Frame
              </Button>
              <Button type="button" variant="outline" onClick={stopCamera} leftIcon={<X className="w-4 h-4" />}>
                Close Camera
              </Button>
            </div>
          </div>
        )}

        {cameraError && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
            {cameraError}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FormField label="Pick PDF or Document Photo" required={!rawFile}>
            <input
              type="file"
              accept=".pdf,image/*"
              onChange={(e) => handleFilePicked(e.target.files?.[0] || null)}
              className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-blue-50 file:text-blue-700"
            />
          </FormField>
          <FormField label="Or Capture Directly (Mobile Camera)">
            <input
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => handleFilePicked(e.target.files?.[0] || null)}
              className="block w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-teal-50 file:text-teal-700"
            />
          </FormField>
        </div>

        {rawFile && !isPdf && previewUrl && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 p-4 rounded-2xl bg-slate-50 border border-slate-200">
            <div className="lg:col-span-6 space-y-2">
              <div className="bg-slate-900/90 rounded-xl p-2 flex items-center justify-center h-64 overflow-hidden">
                <img src={previewUrl} alt="Document preview" className="max-h-full max-w-full object-contain rounded" />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" variant="outline" leftIcon={<RotateCcw className="w-3.5 h-3.5" />} onClick={() => rotateBy(-90)}>
                  Rotate Left
                </Button>
                <Button type="button" size="sm" variant="outline" leftIcon={<RotateCw className="w-3.5 h-3.5" />} onClick={() => rotateBy(90)}>
                  Rotate Right
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={transform.highContrast ? 'primary' : 'outline'}
                  leftIcon={<Contrast className="w-3.5 h-3.5" />}
                  onClick={() => setTransform((p) => ({ ...p, highContrast: !p.highContrast }))}
                >
                  Scan Enhance
                </Button>
              </div>
            </div>

            <div className="lg:col-span-6 space-y-3 text-xs">
              <div className="flex items-center justify-between font-bold text-slate-800">
                <span className="flex items-center gap-1.5"><Crop className="w-3.5 h-3.5 text-blue-600" /> Crop Edges (%)</span>
                <button
                  type="button"
                  onClick={() => setTransform((p) => ({ ...p, cropTopPct: 0, cropRightPct: 0, cropBottomPct: 0, cropLeftPct: 0 }))}
                  className="text-blue-600 hover:underline"
                >
                  Reset Crop
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                {(
                  [
                    ['cropTopPct', 'Top'],
                    ['cropBottomPct', 'Bottom'],
                    ['cropLeftPct', 'Left'],
                    ['cropRightPct', 'Right'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="space-y-1">
                    <span className="flex justify-between text-[11px] font-semibold text-slate-600">
                      <span>{label}</span>
                      <span>{transform[key]}%</span>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={40}
                      value={transform[key]}
                      onChange={(e) => setTransform((p) => ({ ...p, [key]: Number(e.target.value) }))}
                      className="w-full"
                    />
                  </label>
                ))}
              </div>

              <div className="pt-2 border-t border-slate-200 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-800 flex items-center gap-1.5">
                    <FileScan className="w-3.5 h-3.5 text-teal-600" /> On-Device Text OCR
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    loading={ocrProgress !== null}
                    leftIcon={<Sparkles className="w-3.5 h-3.5 text-teal-600" />}
                    onClick={handleRunOcr}
                  >
                    {ocrProgress !== null ? `Scanning ${ocrProgress}%` : 'Extract OCR Text'}
                  </Button>
                </div>
                <textarea
                  rows={4}
                  value={extractedText}
                  onChange={(e) => setExtractedText(e.target.value)}
                  placeholder="Optional searchable text extracted locally via Tesseract.js..."
                  className={`${INPUT_CONTROL_CLASS} font-mono text-[11px]`}
                />
                {ocrConfidence !== null && (
                  <p className="text-[11px] text-emerald-700 font-semibold">
                    Local OCR confidence: {ocrConfidence}% • Zero PHI left your device
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Document Category">
            <select value={category} onChange={(e) => setCategory(e.target.value)} className={INPUT_CONTROL_CLASS}>
              <option value="Lab_Report">Lab Report</option>
              <option value="Signed_Consent">Signed Consent</option>
              <option value="Referral">Referral Letter</option>
              <option value="Prescription_External">External Prescription</option>
              <option value="ID_Proof">ID / Insurance Card</option>
              <option value="OTHER">Other</option>
            </select>
          </FormField>
          <FormField label="Staff Notes">
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional description..."
              className={INPUT_CONTROL_CLASS}
            />
          </FormField>
        </div>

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
  );
};
