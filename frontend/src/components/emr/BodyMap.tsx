import React, { useState } from 'react';
import { MapPin, X, Plus, AlertCircle } from 'lucide-react';

export interface BodyPin {
  x: number;
  y: number;
  label: string;
  severity: 'Mild' | 'Moderate' | 'Severe';
  notes?: string;
}

interface BodyMapProps {
  pins: BodyPin[];
  onAddPin?: (pin: BodyPin) => void;
  onRemovePin?: (index: number) => void;
  readOnly?: boolean;
}

export const BodyMap: React.FC<BodyMapProps> = ({
  pins,
  onAddPin,
  onRemovePin,
  readOnly = false,
}) => {
  const [selectedView, setSelectedView] = useState<'Face' | 'Anterior' | 'Posterior' | 'Scalp'>('Face');
  const [activePinDraft, setActivePinDraft] = useState<{ x: number; y: number } | null>(null);
  const [draftLabel, setDraftLabel] = useState('Papule');
  const [draftSeverity, setDraftSeverity] = useState<'Mild' | 'Moderate' | 'Severe'>('Moderate');
  const [draftNotes, setDraftNotes] = useState('');

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (readOnly || !onAddPin) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.round(((e.clientX - rect.left) / rect.width) * 100);
    const y = Math.round(((e.clientY - rect.top) / rect.height) * 100);
    setActivePinDraft({ x, y });
  };

  const handleSavePin = () => {
    if (!activePinDraft || !onAddPin) return;
    onAddPin({
      x: activePinDraft.x,
      y: activePinDraft.y,
      label: `${selectedView}: ${draftLabel}`,
      severity: draftSeverity,
      notes: draftNotes,
    });
    setActivePinDraft(null);
    setDraftNotes('');
  };

  return (
    <div className="bg-white border border-[#E8ECF4] rounded-2xl p-4 flex flex-col gap-3 shadow-card">
      {/* View Switcher Tabs */}
      <div className="flex items-center justify-between border-b border-[#E8ECF4] pb-3">
        <span className="text-xs font-bold text-[#20243A] uppercase tracking-wider flex items-center gap-1.5">
          <MapPin className="w-3.5 h-3.5 text-teal-600" />
          Interactive Dermatological Body Map
        </span>
        <div className="flex gap-1 bg-[#F7F8FC] p-1 rounded-xl text-xs border border-[#E8ECF4]">
          {(['Face', 'Scalp', 'Anterior', 'Posterior'] as const).map((view) => (
            <button
              key={view}
              type="button"
              onClick={() => setSelectedView(view)}
              className={`px-3 py-1 rounded-lg font-bold transition ${
                selectedView === view
                  ? 'bg-teal-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-[#20243A]'
              }`}
            >
              {view}
            </button>
          ))}
        </div>
      </div>

      {/* SVG Canvas Area */}
      <div className="relative w-full aspect-[4/3] bg-[#F7F8FC] rounded-xl flex items-center justify-center overflow-hidden border border-[#E8ECF4]">
        <svg
          viewBox="0 0 100 100"
          className={`w-full h-full select-none ${!readOnly ? 'cursor-crosshair' : ''}`}
          onClick={handleSvgClick}
        >
          {/* Subtle Grid Lines */}
          <line x1="0" y1="50" x2="100" y2="50" stroke="#E2E8F0" strokeWidth="0.5" strokeDasharray="2,2" />
          <line x1="50" y1="0" x2="50" y2="100" stroke="#E2E8F0" strokeWidth="0.5" strokeDasharray="2,2" />

          {/* VIEW: FACE */}
          {selectedView === 'Face' && (
            <g className="transition-all duration-300">
              <ellipse cx="50" cy="50" rx="28" ry="36" fill="#F0FDFB" stroke="#0F9D91" strokeWidth="1.2" />
              <path d="M 32 30 Q 50 25 68 30" fill="none" stroke="#CBD5E1" strokeWidth="0.8" />
              <path d="M 34 38 Q 42 35 46 38" fill="none" stroke="#64748B" strokeWidth="1.2" />
              <path d="M 54 38 Q 58 35 66 38" fill="none" stroke="#64748B" strokeWidth="1.2" />
              <ellipse cx="40" cy="42" rx="4" ry="2" fill="#E2E8F0" stroke="#64748B" strokeWidth="0.8" />
              <ellipse cx="60" cy="42" rx="4" ry="2" fill="#E2E8F0" stroke="#64748B" strokeWidth="0.8" />
              <path d="M 50 40 L 48 55 L 52 55" fill="none" stroke="#94A3B8" strokeWidth="1" />
              <path d="M 42 66 Q 50 72 58 66" fill="none" stroke="#FF7777" strokeWidth="1.2" />
              <circle cx="34" cy="54" r="5" fill="#FEF3C7" opacity="0.6" />
              <circle cx="66" cy="54" r="5" fill="#FEF3C7" opacity="0.6" />
            </g>
          )}

          {/* VIEW: SCALP */}
          {selectedView === 'Scalp' && (
            <g className="transition-all duration-300">
              <circle cx="50" cy="50" rx="34" ry="34" fill="#F0FDFB" stroke="#0F9D91" strokeWidth="1.2" />
              <circle cx="50" cy="48" r="4" fill="none" stroke="#8B5CF6" strokeWidth="0.8" strokeDasharray="1,1" />
              <path d="M 30 50 Q 50 35 70 50" fill="none" stroke="#CBD5E1" strokeWidth="0.6" />
              <path d="M 25 40 Q 50 20 75 40" fill="none" stroke="#CBD5E1" strokeWidth="0.6" />
            </g>
          )}

          {/* VIEW: ANTERIOR */}
          {selectedView === 'Anterior' && (
            <g className="transition-all duration-300">
              <circle cx="50" cy="16" r="8" fill="#F0FDFB" stroke="#0F9D91" strokeWidth="1.2" />
              <path d="M 46 24 L 46 28 L 54 28 L 54 24" fill="#F0FDFB" stroke="#0F9D91" strokeWidth="1.2" />
              <path d="M 34 28 L 66 28 L 62 60 L 38 60 Z" fill="#F0FDFB" stroke="#0F9D91" strokeWidth="1.2" />
              <path d="M 34 28 L 22 55 L 26 56 L 36 34" fill="#F0FDFB" stroke="#0F9D91" strokeWidth="1.2" />
              <path d="M 66 28 L 78 55 L 74 56 L 64 34" fill="#F0FDFB" stroke="#0F9D91" strokeWidth="1.2" />
              <path d="M 40 60 L 38 90 L 46 90 L 48 60" fill="#F0FDFB" stroke="#0F9D91" strokeWidth="1.2" />
              <path d="M 60 60 L 62 90 L 54 90 L 52 60" fill="#F0FDFB" stroke="#0F9D91" strokeWidth="1.2" />
            </g>
          )}

          {/* VIEW: POSTERIOR */}
          {selectedView === 'Posterior' && (
            <g className="transition-all duration-300">
              <circle cx="50" cy="16" r="8" fill="#F0FDFB" stroke="#4776E6" strokeWidth="1.2" />
              <path d="M 34 28 L 66 28 L 62 60 L 38 60 Z" fill="#F0FDFB" stroke="#4776E6" strokeWidth="1.2" />
              <line x1="50" y1="28" x2="50" y2="60" stroke="#CBD5E1" strokeWidth="0.8" strokeDasharray="2,2" />
              <path d="M 34 28 L 22 55 L 26 56 L 36 34" fill="#F0FDFB" stroke="#4776E6" strokeWidth="1.2" />
              <path d="M 66 28 L 78 55 L 74 56 L 64 34" fill="#F0FDFB" stroke="#4776E6" strokeWidth="1.2" />
              <path d="M 40 60 L 38 90 L 46 90 L 48 60" fill="#F0FDFB" stroke="#4776E6" strokeWidth="1.2" />
              <path d="M 60 60 L 62 90 L 54 90 L 52 60" fill="#F0FDFB" stroke="#4776E6" strokeWidth="1.2" />
            </g>
          )}

          {/* Render Active Body Pins */}
          {pins.map((pin, idx) => {
            let fillColor = '#F5A623'; // Moderate: Orange
            if (pin.severity === 'Mild') fillColor = '#20B26B'; // Mild: Green
            if (pin.severity === 'Severe') fillColor = '#FF7777'; // Severe: Coral

            return (
              <g key={idx} className="cursor-pointer group">
                <circle
                  cx={pin.x}
                  cy={pin.y}
                  r="2.5"
                  fill={fillColor}
                  stroke="#FFFFFF"
                  strokeWidth="0.8"
                  className="animate-pulse"
                />
                <circle cx={pin.x} cy={pin.y} r="5" fill={fillColor} opacity="0.3" />
                <text
                  x={pin.x + 3}
                  y={pin.y - 3}
                  fill="#20243A"
                  fontSize="3"
                  fontWeight="bold"
                  className="pointer-events-none drop-shadow-sm font-sans"
                >
                  {pin.label.split(':')[1]?.trim() || pin.label}
                </text>
              </g>
            );
          })}

          {/* Pending Draft Pin Indicator */}
          {activePinDraft && (
            <circle
              cx={activePinDraft.x}
              cy={activePinDraft.y}
              r="3.5"
              fill="#8B5CF6"
              stroke="#FFFFFF"
              strokeWidth="1"
              strokeDasharray="1,1"
            />
          )}
        </svg>

        {!readOnly && (
          <span className="absolute bottom-2 left-2 text-[10px] text-slate-500 bg-white/90 px-2 py-0.5 rounded-lg border border-[#E8ECF4]">
            Click anywhere on anatomical figure to drop pin
          </span>
        )}
      </div>

      {/* Draft Pin Editor Panel */}
      {activePinDraft && (
        <div className="bg-[#F7F8FC] border border-purple-200 rounded-xl p-3 text-xs space-y-2 animate-fadeIn">
          <div className="flex items-center justify-between font-bold text-purple-900">
            <span>Add Lesion Pin ({selectedView} view)</span>
            <button
              onClick={() => setActivePinDraft(null)}
              className="text-slate-400 hover:text-slate-600"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                Lesion Type
              </label>
              <select
                value={draftLabel}
                onChange={(e) => setDraftLabel(e.target.value)}
                className="w-full bg-white border border-[#E8ECF4] rounded-lg p-1.5 text-xs text-[#20243A] font-semibold"
              >
                <option value="Papule">Papule</option>
                <option value="Pustule">Pustule</option>
                <option value="Macule">Macule</option>
                <option value="Nodule">Nodule</option>
                <option value="Plaque">Plaque</option>
                <option value="Vesicle">Vesicle</option>
                <option value="Comedone">Comedone</option>
                <option value="Scar / Keloid">Scar / Keloid</option>
                <option value="Hyperpigmentation">Hyperpigmentation</option>
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
                Severity
              </label>
              <select
                value={draftSeverity}
                onChange={(e) => setDraftSeverity(e.target.value as any)}
                className="w-full bg-white border border-[#E8ECF4] rounded-lg p-1.5 text-xs text-[#20243A] font-semibold"
              >
                <option value="Mild">Mild (Green)</option>
                <option value="Moderate">Moderate (Orange)</option>
                <option value="Severe">Severe (Coral/Red)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[10px] font-bold text-slate-600 uppercase mb-1">
              Clinical Note
            </label>
            <input
              type="text"
              value={draftNotes}
              onChange={(e) => setDraftNotes(e.target.value)}
              placeholder="e.g. Inflamed, tender on palpation"
              className="w-full bg-white border border-[#E8ECF4] rounded-lg p-1.5 text-xs text-[#20243A]"
            />
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setActivePinDraft(null)}
              className="px-2.5 py-1 text-slate-600 bg-white border border-[#E8ECF4] rounded-lg font-bold"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSavePin}
              className="px-3 py-1 bg-purple-600 hover:bg-purple-700 text-white rounded-lg font-bold shadow-xs"
            >
              Save Pin
            </button>
          </div>
        </div>
      )}

      {/* Pins List */}
      {pins.length > 0 && (
        <div className="space-y-1.5 max-h-36 overflow-y-auto custom-scrollbar">
          <span className="text-[10px] font-bold text-slate-400 uppercase">
            Documented Anatomical Pins ({pins.length})
          </span>
          {pins.map((pin, i) => (
            <div
              key={i}
              className="flex items-center justify-between text-xs bg-[#F7F8FC] border border-[#E8ECF4] p-2 rounded-xl"
            >
              <div className="flex items-center gap-2">
                <span
                  className={`w-2.5 h-2.5 rounded-full ${
                    pin.severity === 'Mild'
                      ? 'bg-green-500'
                      : pin.severity === 'Moderate'
                      ? 'bg-orange-500'
                      : 'bg-coral-500'
                  }`}
                />
                <span className="font-bold text-[#20243A]">{pin.label}</span>
                {pin.notes && <span className="text-slate-500 text-[11px]">&bull; {pin.notes}</span>}
              </div>
              {!readOnly && onRemovePin && (
                <button
                  type="button"
                  onClick={() => onRemovePin(i)}
                  className="text-slate-400 hover:text-coral-600 p-0.5"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
