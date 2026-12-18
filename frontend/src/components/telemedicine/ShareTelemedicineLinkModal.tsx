import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  ClipboardCopy,
  ExternalLink,
  MessageCircle,
  Send,
  Share2,
} from 'lucide-react';
import {
  buildTelemedicineShareMessage,
  buildWhatsAppShareUrl,
  canUseNativeShare,
  copyTextReliably,
  shareViaNativeSheet,
} from '../../lib/shareUtils';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { useToast } from '../ui/ToastNotification';

export interface TelemedicineShareState {
  appointmentId: string;
  roomCode: string;
  patientName: string;
  patientPhone?: string | null;
  doctorName?: string | null;
  appointmentDate?: string | null;
  startTime?: string | null;
  joinUrl: string;
  copiedAutomatically?: boolean;
  whatsappDelivery?: {
    status: string;
    reason?: string | null;
  } | null;
}

interface ShareTelemedicineLinkModalProps {
  shareState: TelemedicineShareState | null;
  onClose: () => void;
  onRetryAutoWhatsApp?: (appointmentId: string) => Promise<void>;
  retryingAutoWhatsApp?: boolean;
}

export const ShareTelemedicineLinkModal: React.FC<ShareTelemedicineLinkModalProps> = ({
  shareState,
  onClose,
  onRetryAutoWhatsApp,
  retryingAutoWhatsApp = false,
}) => {
  const { notify } = useToast();
  const [copiedNow, setCopiedNow] = useState(false);

  useEffect(() => {
    setCopiedNow(Boolean(shareState?.copiedAutomatically));
  }, [shareState]);

  if (!shareState) return null;

  const shareText = buildTelemedicineShareMessage({
    patientName: shareState.patientName,
    doctorName: shareState.doctorName,
    roomCode: shareState.roomCode,
    appointmentDate: shareState.appointmentDate,
    startTime: shareState.startTime,
    joinUrl: shareState.joinUrl,
  });

  const waAppUrl = buildWhatsAppShareUrl(shareState.patientPhone, shareText);
  const waStatus = String(shareState.whatsappDelivery?.status || 'MANUAL_ONLY').toUpperCase();
  const waReason = shareState.whatsappDelivery?.reason || '';

  const handleManualCopy = async () => {
    const ok = await copyTextReliably(shareState.joinUrl);
    if (ok) {
      setCopiedNow(true);
      notify(`Patient join link copied for ${shareState.roomCode}.`, 'success');
    } else {
      notify('Select and copy the link from the box below.', 'warning');
    }
  };

  const handleNativeShare = async () => {
    const outcome = await shareViaNativeSheet({
      title: `Teleconsultation (${shareState.roomCode})`,
      text: shareText,
      url: shareState.joinUrl,
    });
    if (outcome === 'shared') {
      notify('Video consultation link shared.', 'success');
    } else if (outcome === 'unsupported') {
      await handleManualCopy();
    }
  };

  return (
    <Modal
      isOpen={Boolean(shareState)}
      onClose={onClose}
      title={`Share Patient Video Link — ${shareState.roomCode}`}
      subtitle={`${shareState.patientName}${shareState.doctorName ? ` • ${shareState.doctorName}` : ''}`}
      size="md"
      footer={
        <div className="flex justify-end w-full">
          <Button variant="outline" onClick={onClose}>
            Done
          </Button>
        </div>
      }
    >
      <div className="space-y-4 text-xs">
        {waStatus === 'SENT' ? (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Sent automatically via Clinic WhatsApp</p>
              <p className="text-[11px] text-emerald-800 mt-0.5">
                Delivered to {shareState.patientPhone || 'patient WhatsApp'}. You can also share or copy the link below.
              </p>
            </div>
          </div>
        ) : waStatus === 'SKIPPED' || waStatus === 'FAILED' || waStatus === 'NO_PHONE' ? (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold">
                {waStatus === 'NO_PHONE'
                  ? 'Automatic WhatsApp skipped (no patient phone on file)'
                  : waStatus === 'SKIPPED'
                    ? 'Automatic WhatsApp skipped by Meta / consent policy'
                    : 'Automatic WhatsApp delivery failed'}
              </p>
              {waReason && <p className="text-[11px] text-amber-800">{waReason}</p>}
              <p className="text-[11px] text-amber-800">
                Use <strong>Share</strong>, <strong>Open in WhatsApp</strong>, or <strong>Copy Link</strong> below to send directly.
              </p>
            </div>
          </div>
        ) : waStatus === 'QUEUED' || waStatus === 'PENDING' || waStatus === 'PROCESSING' ? (
          <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 flex items-start gap-2.5">
            <Send className="w-4 h-4 text-blue-600 flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">WhatsApp invite queued for delivery</p>
              <p className="text-[11px] text-blue-800 mt-0.5">
                {waReason || 'The background worker is dispatching the invite. You can also share directly below.'}
              </p>
            </div>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <label className="block font-bold text-slate-700">Patient Video Join Link</label>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={shareState.joinUrl}
              onFocus={(e) => e.currentTarget.select()}
              className="flex-1 px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 font-mono text-[11px] text-slate-800 select-all"
            />
            <Button
              type="button"
              size="sm"
              variant={copiedNow ? 'success' : 'outline'}
              leftIcon={copiedNow ? <ClipboardCheck className="w-3.5 h-3.5" /> : <ClipboardCopy className="w-3.5 h-3.5" />}
              onClick={handleManualCopy}
            >
              {copiedNow ? 'Copied' : 'Copy'}
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          {canUseNativeShare() && (
            <Button
              type="button"
              leftIcon={<Share2 className="w-4 h-4" />}
              onClick={handleNativeShare}
            >
              Share via Apps...
            </Button>
          )}
          <a
            href={waAppUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs transition-colors"
          >
            <MessageCircle className="w-4 h-4" />
            <span>Open in WhatsApp</span>
            <ExternalLink className="w-3 h-3 opacity-80" />
          </a>
          {onRetryAutoWhatsApp && (
            <Button
              type="button"
              variant="outline"
              loading={retryingAutoWhatsApp}
              leftIcon={<Send className="w-3.5 h-3.5" />}
              onClick={() => onRetryAutoWhatsApp(shareState.appointmentId)}
            >
              {waStatus === 'SENT' ? 'Resend Auto-WhatsApp' : 'Retry Auto-WhatsApp'}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
};
