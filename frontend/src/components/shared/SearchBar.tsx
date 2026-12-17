import React, { useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';

export interface SearchBarProps {
  value?: string;
  onChange?: (val: string) => void;
  onDebouncedChange?: (val: string) => void;
  onSubmit?: (val: string) => void;
  debounceMs?: number;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  ariaLabel?: string;
}

export const SearchBar: React.FC<SearchBarProps> = ({
  value: controlledValue,
  onChange,
  onDebouncedChange,
  onSubmit,
  debounceMs = 280,
  placeholder = 'Search...',
  className = '',
  inputClassName = '',
  ariaLabel,
}) => {
  const [internal, setInternal] = useState(controlledValue ?? '');
  const current = controlledValue !== undefined ? controlledValue : internal;

  useEffect(() => {
    if (!onDebouncedChange) return;
    const id = window.setTimeout(() => onDebouncedChange(current), debounceMs);
    return () => window.clearTimeout(id);
  }, [current, debounceMs, onDebouncedChange]);

  const handleUpdate = (next: string) => {
    if (controlledValue === undefined) setInternal(next);
    onChange?.(next);
  };

  return (
    <div className={`relative w-full ${className}`}>
      <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        type="text"
        value={current}
        aria-label={ariaLabel || placeholder}
        placeholder={placeholder}
        onChange={(e) => handleUpdate(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && onSubmit) {
            onSubmit(current);
          }
        }}
        className={`w-full pl-10 pr-8 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 transition-colors ${inputClassName}`}
      />
      {current && (
        <button
          type="button"
          onClick={() => {
            handleUpdate('');
            onDebouncedChange?.('');
          }}
          aria-label="Clear search"
          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-700"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
};
