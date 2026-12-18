/**
 * Pure, dependency-free Phase 6 helpers for CLINIQ:
 * - Client-side PHI redaction prior to AI clinical scribing (#19)
 * - Non-discriminatory behavioral No-Show Risk Scoring & Accuracy Metrics (#20)
 * - Telemedicine timer formatting & join URL helpers (#21)
 */

export function redactPhiForClinicalAi(input: string, patientName?: string | null): string {
  let clean = String(input ?? '')
    .replace(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, '[AADHAAR_ID]')
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/gi, '[PAN_ID]')
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[EMAIL]')
    .replace(/(?:\+?\d[\d\s\-()]{7,}\d)/g, '[PHONE]')
    .replace(/\b\d{6}\b/g, '[PIN]');

  if (patientName && patientName.trim().length >= 3) {
    for (const part of patientName.trim().split(/\s+/)) {
      if (part.length >= 3) {
        const escaped = part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        clean = clean.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), '[PATIENT]');
      }
    }
  }
  return clean.trim();
}

export interface NoShowFeatureInput {
  priorTotalVisits: number;
  priorNoShows: number;
  priorCancellations: number;
  leadDays: number;
  status: string;
  reminder24hSent?: boolean;
  isWalkIn?: boolean;
  checkinMethod?: string | null;
}

export interface NoShowRiskAssessment {
  risk_score: number;
  risk_level: 'LOW' | 'MEDIUM' | 'HIGH';
  risk_factors: string[];
  recommended_actions: string[];
}

/**
 * Deterministic behavioral risk scoring using strictly non-discriminatory operational history.
 * Never consumes age, gender, ethnicity, religion, caste, or income attributes.
 */
export function computeLocalNoShowRisk(input: NoShowFeatureInput): NoShowRiskAssessment {
  const st = String(input.status || '').toUpperCase();
  if (input.isWalkIn || String(input.checkinMethod || '').toUpperCase() === 'DIGITAL_SELF_CHECKIN') {
    return {
      risk_score: 5,
      risk_level: 'LOW',
      risk_factors: ['Patient already checked in / walk-in present'],
      recommended_actions: ['Standard reminder workflow sufficient'],
    };
  }

  let score = 12;
  const factors: string[] = [];

  if (input.priorNoShows > 0) {
    score += Math.min(45, input.priorNoShows * 22);
    factors.push(`${input.priorNoShows} prior missed appointment(s) in clinic history`);
  }
  if (input.priorCancellations >= 2) {
    score += 12;
    factors.push(`${input.priorCancellations} prior appointment cancellations`);
  }
  if (input.priorTotalVisits === 0) {
    score += 14;
    factors.push('First clinic visit (no prior attendance baseline)');
  } else if (input.priorNoShows === 0 && input.priorTotalVisits >= 2) {
    score = Math.max(5, score - 8);
    factors.push(`Consistent attendance history (${input.priorTotalVisits} prior visits, 0 no-shows)`);
  }
  if (input.leadDays >= 7) {
    score += 15;
    factors.push(`Booked ${input.leadDays} days in advance`);
  }
  if ((st === 'BOOKED' || st === 'SCHEDULED') && !input.reminder24hSent) {
    score += 10;
    factors.push('Awaiting patient confirmation / 24h reminder pending');
  } else if (st === 'CONFIRMED') {
    score = Math.max(5, score - 12);
    factors.push('Patient confirmed attendance');
  }

  score = Math.min(98, Math.max(2, Math.round(score)));
  const risk_level: 'LOW' | 'MEDIUM' | 'HIGH' =
    score >= 60 ? 'HIGH' : score >= 35 ? 'MEDIUM' : 'LOW';

  const recommended_actions =
    risk_level === 'HIGH'
      ? ['Queue extra WhatsApp confirmation reminder', 'Call front desk if unconfirmed 3h before slot']
      : risk_level === 'MEDIUM'
        ? ['Ensure automated 24h/2h WhatsApp reminders are enabled']
        : ['Standard reminder workflow sufficient'];

  return {
    risk_score: score,
    risk_level,
    risk_factors: factors,
    recommended_actions,
  };
}

export function computeNoShowAccuracy(
  predictions: Array<{ actual_outcome?: string | null; prediction_correct?: boolean | null; risk_level?: string | null }>,
) {
  const evaluated = predictions.filter(
    (p) => (p.actual_outcome === 'SHOW' || p.actual_outcome === 'NO_SHOW') && typeof p.prediction_correct === 'boolean',
  );
  const correct = evaluated.filter((p) => p.prediction_correct === true).length;
  const pendingHighRisk = predictions.filter(
    (p) => p.actual_outcome === 'PENDING' && String(p.risk_level || '').toUpperCase() === 'HIGH',
  ).length;
  const accuracyPct = evaluated.length > 0 ? Math.round((correct / evaluated.length) * 1000) / 10 : null;
  return {
    evaluatedCount: evaluated.length,
    correctCount: correct,
    accuracyPct,
    pendingHighRisk,
  };
}

export function formatCallDuration(seconds: number): string {
  const clean = Math.max(0, Math.floor(Number(seconds || 0)));
  const mins = Math.floor(clean / 60);
  const secs = clean % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function buildTelemedicineJoinUrl(rawToken: string, origin?: string): string {
  const cleanToken = encodeURIComponent(String(rawToken || '').trim());
  const base = origin ? origin.replace(/\/+$/, '') : '';
  return `${base}/telemedicine/join/${cleanToken}`;
}
