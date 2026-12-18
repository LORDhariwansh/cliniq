import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  History,
  Mic,
  MicOff,
  ShieldCheck,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { redactPhiForClinicalAi } from '../../lib/phase6Helpers';
import { Button } from '../ui/Button';
import { useToast } from '../ui/ToastNotification';

interface AiClinicalScribePanelProps {
  patientId: string;
  patientName?: string;
  appointmentId?: string | null;
  doctorId?: string | null;
  vitalsSummary?: string;
  onApplyToSoap: (draft: {
    subjective: string;
    objective: string;
    assessment: string;
    plan: string;
    clinical_summary?: string;
  }) => void;
}

const DERM_QUICK_TERMS = [
  'Papules & pustules',
  'Comedonal acne',
  'Erythematous plaques',
  'Post-inflammatory hyperpigmentation',
  'Melasma (malar distribution)',
  'Pruritic scaly lesions',
  'Non-scarring alopecia',
  'Folliculitis',
];

export const AiClinicalScribePanel: React.FC<AiClinicalScribePanelProps> = ({
  patientId,
  patientName,
  appointmentId,
  doctorId,
  vitalsSummary,
  onApplyToSoap,
}) => {
  const { notify } = useToast();
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [dictationLang, setDictationLang] = useState<'en-IN' | 'hi-IN' | 'mr-IN'>('en-IN');
  const [isRecording, setIsRecording] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [generating, setGenerating] = useState(false);
  const [approving, setApproving] = useState(false);

  const [currentDraft, setCurrentDraft] = useState<any | null>(null);
  const [editS, setEditS] = useState('');
  const [editO, setEditO] = useState('');
  const [editA, setEditA] = useState('');
  const [editP, setEditP] = useState('');
  const [editSummary, setEditSummary] = useState('');
  const [pastDrafts, setPastDrafts] = useState<any[]>([]);
  const recognitionRef = useRef<any | null>(null);

  const loadHistory = async () => {
    if (!patientId) return;
    try {
      const rows = await apiRequest<any[]>(`/ai/documentation/patient/${patientId}`);
      setPastDrafts(Array.isArray(rows) ? rows : []);
    } catch {
      setPastDrafts([]);
    }
  };

  useEffect(() => {
    void loadHistory();
    return () => {
      try {
        recognitionRef.current?.stop?.();
      } catch {
        // ignore cleanup errors
      }
    };
  }, [patientId]);

  const sanitizedPreview = useMemo(
    () => redactPhiForClinicalAi(transcript, patientName),
    [transcript, patientName],
  );

  const speechSupported =
    typeof window !== 'undefined' &&
    Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

  const toggleVoiceDictation = () => {
    if (isRecording) {
      try {
        recognitionRef.current?.stop?.();
      } catch {
        // ignore
      }
      setIsRecording(false);
      return;
    }

    if (!consentConfirmed) {
      notify('Confirm patient consent first before recording consultation dictation.', 'warning');
      return;
    }

    const SpeechCtor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechCtor) {
      notify('Live Web Speech API is unavailable in this browser; type or paste notes directly.', 'warning');
      return;
    }

    try {
      const recog = new SpeechCtor();
      recog.lang = dictationLang;
      recog.continuous = true;
      recog.interimResults = true;
      let committedText = transcript ? `${transcript.trim()} ` : '';

      recog.onresult = (event: any) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const phrase = String(event.results[i]?.[0]?.transcript || '');
          if (event.results[i]?.isFinal) {
            committedText += `${phrase.trim()} `;
          } else {
            interim += phrase;
          }
        }
        setTranscript(`${committedText}${interim}`.trim());
      };

      recog.onerror = () => {
        setIsRecording(false);
        notify('Microphone speech capture stopped or permission denied.', 'warning');
      };
      recog.onend = () => {
        setIsRecording(false);
      };

      recognitionRef.current = recog;
      recog.start();
      setIsRecording(true);
    } catch {
      notify('Unable to start microphone recognition.', 'error');
    }
  };

  const handleGenerateDraft = async () => {
    if (!consentConfirmed) {
      notify('Patient informed consent must be checked before invoking AI assistant.', 'warning');
      return;
    }
    if (transcript.trim().length < 5) {
      notify('Record or enter consultation notes before generating a structured SOAP draft.', 'warning');
      return;
    }
    setGenerating(true);
    try {
      const res = await apiRequest<any>('/ai/documentation/generate', {
        method: 'POST',
        body: JSON.stringify({
          patient_id: patientId,
          patient_name: patientName,
          appointment_id: appointmentId || null,
          doctor_id: doctorId || null,
          patient_consent_captured: true,
          recording_mode: speechSupported ? 'DICTATION' : 'STRUCTURED_NOTES',
          transcript_text: transcript,
          vitals_summary: vitalsSummary || '',
        }),
      });
      setCurrentDraft(res);
      setEditS(res?.draft_subjective || '');
      setEditO(res?.draft_objective || '');
      setEditA(res?.draft_assessment || '');
      setEditP(res?.draft_plan || '');
      setEditSummary(res?.clinical_summary || '');
      notify('AI SOAP draft prepared for clinician review.', 'success');
      await loadHistory();
    } catch (err: any) {
      notify(err?.message || 'Unable to generate AI documentation draft', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleApproveAndApply = async () => {
    if (!currentDraft) return;
    setApproving(true);
    try {
      if (currentDraft.id && !String(currentDraft.id).startsWith('draft-')) {
        await apiRequest(`/ai/documentation/${currentDraft.id}/approve`, {
          method: 'POST',
          body: JSON.stringify({
            draft_subjective: editS,
            draft_objective: editO,
            draft_assessment: editA,
            draft_plan: editP,
            clinical_summary: editSummary,
          }),
        }).catch(() => {});
      }
      onApplyToSoap({
        subjective: editS,
        objective: editO,
        assessment: editA,
        plan: editP,
        clinical_summary: editSummary,
      });
      notify('Approved draft applied into Consultation & SOAP fields. Review and sign encounter when ready.', 'success');
      setCurrentDraft((d: any) => (d ? { ...d, status: 'APPROVED_SAVED' } : null));
      await loadHistory();
    } finally {
      setApproving(false);
    }
  };

  return (
    <div className="p-4 sm:p-5 rounded-2xl border border-indigo-200/80 bg-gradient-to-br from-indigo-50/50 via-white to-teal-50/30 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-indigo-600 text-white flex items-center justify-center">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">AI Medical Documentation Assistant</h3>
            <p className="text-[11px] text-slate-500">
              Voice-to-text scribing, automatic PHI masking &amp; structured SOAP draft generation. Clinician sign-off required.
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold">
          <ShieldCheck className="w-3.5 h-3.5" /> Non-Diagnostic &amp; PHI-Redacted
        </span>
      </div>

      <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-start gap-2 cursor-pointer font-semibold">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={consentConfirmed}
            onChange={(e) => setConsentConfirmed(e.target.checked)}
          />
          <span>
            I confirm patient consent has been obtained for AI-assisted clinical documentation. Direct patient identifiers (name, mobile, email, Aadhaar/PAN, PIN) are masked before AI formatting.
          </span>
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={dictationLang}
            onChange={(e) => setDictationLang(e.target.value as any)}
            className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
          >
            <option value="en-IN">Voice: English (India)</option>
            <option value="hi-IN">Voice: Hindi (हिन्दी)</option>
            <option value="mr-IN">Voice: Marathi (मराठी)</option>
          </select>
          <Button
            type="button"
            size="sm"
            variant={isRecording ? 'danger' : 'outline'}
            leftIcon={isRecording ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5 text-rose-600" />}
            onClick={toggleVoiceDictation}
          >
            {isRecording ? 'Stop Dictation' : speechSupported ? 'Start Voice Dictation' : 'Voice Unavailable (Type Below)'}
          </Button>
        </div>
        <Button
          type="button"
          size="sm"
          loading={generating}
          disabled={!consentConfirmed || transcript.trim().length < 5}
          leftIcon={<Wand2 className="w-3.5 h-3.5" />}
          onClick={handleGenerateDraft}
        >
          Draft SOAP Summary
        </Button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {DERM_QUICK_TERMS.map((term) => (
          <button
            key={term}
            type="button"
            onClick={() => setTranscript((prev) => `${prev ? `${prev.trim()}; ` : ''}${term}`)}
            className="px-2 py-0.5 rounded-lg bg-white border border-slate-200 hover:border-indigo-300 text-[11px] font-medium text-slate-700"
          >
            + {term}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div>
          <label className="block text-[11px] font-bold text-slate-600 mb-1">
            Doctor Dictation / Raw Consultation Transcript
          </label>
          <textarea
            rows={4}
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            placeholder="Dictate observations, symptoms, lesion site/morphology, vitals, and planned care instructions..."
            className="w-full p-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 focus:ring-2 focus:ring-indigo-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-slate-600 mb-1">
            De-identified AI Input Preview (Sent to Scribe)
          </label>
          <div className="w-full h-[98px] overflow-y-auto p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-600 font-mono whitespace-pre-wrap">
            {sanitizedPreview || 'De-identified preview appears here automatically...'}
          </div>
        </div>
      </div>

      {currentDraft && (
        <div className="p-4 rounded-2xl bg-white border border-indigo-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-indigo-900">
              <AlertCircle className="w-4 h-4 text-amber-600" />
              <span>
                Doctor Review Required ({currentDraft.ai_model_used || 'AI Scribe'}) — Edit any section before applying to EMR
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              loading={approving}
              leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
              onClick={handleApproveAndApply}
            >
              Approve &amp; Apply to SOAP Form
            </Button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-bold text-blue-800 mb-1">Draft S — Subjective</label>
              <textarea
                rows={2}
                value={editS}
                onChange={(e) => setEditS(e.target.value)}
                className="w-full p-2.5 rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block font-bold text-teal-800 mb-1">Draft O — Objective</label>
              <textarea
                rows={2}
                value={editO}
                onChange={(e) => setEditO(e.target.value)}
                className="w-full p-2.5 rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block font-bold text-indigo-800 mb-1">Draft A — Assessment (Clinician Verification Needed)</label>
              <textarea
                rows={2}
                value={editA}
                onChange={(e) => setEditA(e.target.value)}
                className="w-full p-2.5 rounded-xl border border-slate-200 font-semibold"
              />
            </div>
            <div>
              <label className="block font-bold text-emerald-800 mb-1">Draft P — Plan (Never Prescribes Autonomously)</label>
              <textarea
                rows={2}
                value={editP}
                onChange={(e) => setEditP(e.target.value)}
                className="w-full p-2.5 rounded-xl border border-slate-200"
              />
            </div>
          </div>

          <div>
            <label className="block font-bold text-slate-700 text-xs mb-1">Structured Clinical Summary</label>
            <input
              type="text"
              value={editSummary}
              onChange={(e) => setEditSummary(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs"
            />
          </div>
        </div>
      )}

      {pastDrafts.length > 0 && (
        <div className="pt-2 border-t border-slate-200/70">
          <p className="text-[11px] font-bold text-slate-500 uppercase flex items-center gap-1.5 mb-2">
            <History className="w-3.5 h-3.5" /> Recent AI Scribe Drafts ({pastDrafts.length})
          </p>
          <div className="flex flex-wrap gap-2">
            {pastDrafts.slice(0, 4).map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => {
                  setCurrentDraft(d);
                  setEditS(d.draft_subjective || '');
                  setEditO(d.draft_objective || '');
                  setEditA(d.draft_assessment || '');
                  setEditP(d.draft_plan || '');
                  setEditSummary(d.clinical_summary || '');
                }}
                className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-[11px] hover:border-indigo-300 text-left"
              >
                <span className="font-bold text-slate-800">{String(d.created_at || '').slice(0, 10)}</span>{' '}
                <span className="font-mono text-indigo-700">({d.status})</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
