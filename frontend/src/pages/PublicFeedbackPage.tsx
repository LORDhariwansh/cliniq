import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, MessageSquare, Star } from 'lucide-react';
import { getFunctionUrl } from '../lib/supabase';
import { CliniqLogo } from '../components/common/CliniqLogo';
import { Button } from '../components/ui/Button';

interface FeedbackContext {
  valid: boolean;
  error?: string;
  clinic_name?: string;
  patient_first_name?: string;
  doctor_name?: string;
  visit_date?: string;
  rating?: number | null;
  submitted?: boolean;
}

export const PublicFeedbackPage: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  const [ctx, setCtx] = useState<FeedbackContext | null>(null);
  const [rating, setRating] = useState<number>(5);
  const [comment, setComment] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [submittedDone, setSubmittedDone] = useState(false);

  useEffect(() => {
    const load = async () => {
      if (!token) {
        setCtx({ valid: false, error: 'Missing feedback link token.' });
        setLoading(false);
        return;
      }
      try {
        const resp = await fetch(getFunctionUrl('public-portal'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'get_feedback', token }),
        });
        const data = await resp.json().catch(() => ({ valid: false, error: 'Link not found' }));
        setCtx(data);
        if (data?.submitted) setSubmittedDone(true);
        if (data?.rating) setRating(Number(data.rating));
      } catch {
        setCtx({ valid: false, error: 'Unable to load clinic feedback form.' });
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token || submitting) return;
    setSubmitting(true);
    try {
      const resp = await fetch(getFunctionUrl('public-portal'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'submit_feedback', token, rating, comment }),
      });
      const data = await resp.json().catch(() => ({ success: false }));
      if (data?.success) {
        setSubmittedDone(true);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F8FC] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-lg p-6 sm:p-8 space-y-6">
        <div className="flex items-center justify-between">
          <CliniqLogo size="sm" />
          <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
            Patient Experience
          </span>
        </div>

        {loading ? (
          <div className="py-10 text-center text-sm text-slate-600">Loading feedback form...</div>
        ) : !ctx?.valid ? (
          <div className="py-8 text-center space-y-2">
            <p className="font-bold text-slate-900">Feedback Link Unavailable</p>
            <p className="text-sm text-slate-600">{ctx?.error || 'This link may have expired.'}</p>
          </div>
        ) : submittedDone ? (
          <div className="py-6 text-center space-y-3">
            <div className="w-14 h-14 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-7 h-7" />
            </div>
            <h1 className="text-2xl font-extrabold text-[#20243A]">Thank You, {ctx.patient_first_name}!</h1>
            <p className="text-sm text-slate-600">
              Your feedback ({rating}/5) for {ctx.clinic_name} has been received privately by our care quality team.
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-teal-700">{ctx.clinic_name}</p>
              <h1 className="text-2xl font-extrabold text-[#20243A] mt-1">
                How was your visit with {ctx.doctor_name}?
              </h1>
              <p className="text-xs text-slate-500 mt-1">Visit Date: {ctx.visit_date} • Private clinic quality review</p>
            </div>

            <div className="space-y-2">
              <label className="block text-sm font-bold text-slate-700">Your Rating</label>
              <div className="flex items-center gap-2">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setRating(star)}
                    className={`p-2.5 rounded-2xl border transition-all ${
                      rating >= star
                        ? 'bg-amber-50 border-amber-300 text-amber-500 scale-105'
                        : 'bg-slate-50 border-slate-200 text-slate-300'
                    }`}
                    aria-label={`Rate ${star} out of 5`}
                  >
                    <Star className={`w-7 h-7 ${rating >= star ? 'fill-amber-400' : ''}`} />
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="flex items-center gap-1.5 text-sm font-bold text-slate-700">
                <MessageSquare className="w-4 h-4 text-blue-600" />
                <span>Comments or Suggestions (Optional)</span>
              </label>
              <textarea
                rows={4}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Tell us what went well or how we can improve your clinic experience..."
                className="w-full px-3.5 py-2.5 rounded-2xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>

            <Button type="submit" className="w-full py-3.5 text-base" loading={submitting}>
              Submit Feedback
            </Button>
          </form>
        )}
      </div>
    </div>
  );
};
