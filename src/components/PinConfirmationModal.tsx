import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Delete,
  Loader2,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import {
  type ActiveUserAccount,
  verifyActiveAccountPin,
} from '../utils/accountAuth';

const PIN_LENGTH = 4;

export interface PinConfirmationRequest {
  title: string;
  description: string;
  helperNote?: string;
  confirmButtonLabel?: string;
  onConfirm: () => void | Promise<void>;
}

interface PinConfirmationModalProps {
  request: PinConfirmationRequest | null;
  activeAccount: ActiveUserAccount | null;
  onCancel: () => void;
}

export const PinConfirmationModal: React.FC<PinConfirmationModalProps> = ({
  request,
  activeAccount,
  onCancel,
}) => {
  const [digits, setDigits] = useState<string[]>(['', '', '', '']);
  const [error, setError] = useState<string | null>(null);
  const [isExecuting, setIsExecuting] = useState(false);
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    if (request) {
      setDigits(['', '', '', '']);
      setError(null);
      setIsExecuting(false);
      const timer = window.setTimeout(() => {
        inputRefs.current[0]?.focus();
      }, 40);
      return () => window.clearTimeout(timer);
    }
  }, [request]);

  if (!request) return null;

  const focusSlot = (index: number) => {
    const clamped = Math.max(0, Math.min(PIN_LENGTH - 1, index));
    inputRefs.current[clamped]?.focus();
    inputRefs.current[clamped]?.select();
  };

  const executeIfValid = async (candidateDigits: string[]) => {
    if (isExecuting) return;
    const code = candidateDigits.join('');
    if (code.length < PIN_LENGTH) {
      setError('Please enter all 4 digits of your account security PIN.');
      return;
    }

    setError(null);
    setIsExecuting(true);
    try {
      const verification = await verifyActiveAccountPin(code);
      if (!verification.ok) {
        setError(
          verification.error || 'Invalid PIN code. Deletion was blocked.'
        );
        setDigits(['', '', '', '']);
        setIsExecuting(false);
        window.setTimeout(() => focusSlot(0), 30);
        return;
      }

      await request.onConfirm();
      setIsExecuting(false);
      onCancel();
    } catch {
      setIsExecuting(false);
      setError('Could not complete deletion. Please try again.');
    }
  };

  const handleDigitChange = (index: number, rawValue: string) => {
    if (isExecuting) return;
    const numeric = rawValue.replace(/\D/g, '');
    if (!numeric) {
      const next = [...digits];
      next[index] = '';
      setDigits(next);
      setError(null);
      return;
    }

    if (numeric.length > 1) {
      const next = [...digits];
      for (let i = 0; i < numeric.length && index + i < PIN_LENGTH; i++) {
        next[index + i] = numeric[i];
      }
      setDigits(next);
      setError(null);
      const nextFocusIndex = Math.min(
        PIN_LENGTH - 1,
        index + numeric.length - 1
      );
      focusSlot(nextFocusIndex);
      if (next.every((d) => d.length === 1)) {
        void executeIfValid(next);
      }
      return;
    }

    const next = [...digits];
    next[index] = numeric[0];
    setDigits(next);
    setError(null);

    if (index < PIN_LENGTH - 1) {
      focusSlot(index + 1);
    }

    if (next.every((d) => d.length === 1)) {
      void executeIfValid(next);
    }
  };

  const handleKeyDown = (
    index: number,
    e: React.KeyboardEvent<HTMLInputElement>
  ) => {
    if (isExecuting) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
      return;
    }
    if (e.key === 'Backspace') {
      e.preventDefault();
      const next = [...digits];
      if (next[index]) {
        next[index] = '';
        setDigits(next);
        setError(null);
      } else if (index > 0) {
        next[index - 1] = '';
        setDigits(next);
        setError(null);
        focusSlot(index - 1);
      }
      return;
    }
    if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      focusSlot(index - 1);
      return;
    }
    if (e.key === 'ArrowRight' && index < PIN_LENGTH - 1) {
      e.preventDefault();
      focusSlot(index + 1);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      void executeIfValid(digits);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    if (isExecuting) return;
    e.preventDefault();
    const pastedNumeric = e.clipboardData
      .getData('text')
      .replace(/\D/g, '')
      .slice(0, PIN_LENGTH);
    if (!pastedNumeric) return;
    const next = ['', '', '', ''];
    for (let i = 0; i < pastedNumeric.length; i++) {
      next[i] = pastedNumeric[i];
    }
    setDigits(next);
    setError(null);
    focusSlot(Math.min(PIN_LENGTH - 1, pastedNumeric.length - 1));
    if (next.every((d) => d.length === 1)) {
      void executeIfValid(next);
    }
  };

  const handleKeypadDigit = (digit: string) => {
    if (isExecuting) return;
    const emptyIdx = digits.findIndex((d) => d === '');
    const targetIdx = emptyIdx === -1 ? PIN_LENGTH - 1 : emptyIdx;
    const next = [...digits];
    next[targetIdx] = digit;
    setDigits(next);
    setError(null);
    if (targetIdx < PIN_LENGTH - 1) {
      focusSlot(targetIdx + 1);
    } else {
      focusSlot(targetIdx);
    }
    if (next.every((d) => d.length === 1)) {
      void executeIfValid(next);
    }
  };

  const handleKeypadBackspace = () => {
    if (isExecuting) return;
    let lastFilled = -1;
    for (let i = PIN_LENGTH - 1; i >= 0; i--) {
      if (digits[i] !== '') {
        lastFilled = i;
        break;
      }
    }
    if (lastFilled === -1) return;
    const next = [...digits];
    next[lastFilled] = '';
    setDigits(next);
    setError(null);
    focusSlot(lastFilled);
  };

  const accountLabel = activeAccount?.username || 'Account';

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/65 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pin-confirm-modal-title"
    >
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
        {/* Top Bar */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-red-700 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-4 h-4 text-white" />
            </div>
            <div>
              <h2
                id="pin-confirm-modal-title"
                className="text-sm font-bold text-white"
              >
                {request.title}
              </h2>
              <p className="text-[11px] text-slate-300 font-mono">
                {accountLabel} PIN Required · JN - _ _ _ _
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isExecuting}
            onClick={onCancel}
            className="p-1 text-slate-400 hover:text-white rounded"
            aria-label="Cancel deletion"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void executeIfValid(digits);
          }}
          className="p-5 space-y-4"
        >
          <p className="text-xs text-slate-700 leading-relaxed">
            {request.description}
          </p>

          {request.helperNote && (
            <div className="px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-md text-xs text-emerald-900">
              {request.helperNote}
            </div>
          )}

          {/* PIN Input Row: JN - _ _ _ _ */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 text-center mb-2">
              Enter {accountLabel} 4-Digit Security PIN to Authorize Deletion
            </label>
            <div className="flex items-center justify-center gap-2">
              <div className="inline-flex items-center h-11 px-2.5 bg-slate-100 border border-slate-300 rounded-lg font-mono text-base font-bold text-slate-900 select-none">
                JN
              </div>
              <span className="font-mono text-base font-bold text-slate-400 select-none">
                -
              </span>
              <div className="flex items-center gap-1.5">
                {digits.map((digit, idx) => (
                  <input
                    key={idx}
                    ref={(el) => {
                      inputRefs.current[idx] = el;
                    }}
                    type="password"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={1}
                    disabled={isExecuting}
                    value={digit}
                    aria-label={`Security PIN digit ${idx + 1}`}
                    placeholder="_"
                    onChange={(e) => handleDigitChange(idx, e.target.value)}
                    onKeyDown={(e) => handleKeyDown(idx, e)}
                    onPaste={handlePaste}
                    className={`w-11 h-11 text-center font-mono text-lg font-bold tabular-nums rounded-lg border transition-colors focus:outline-none focus:ring-2 ${
                      error
                        ? 'border-red-400 bg-red-50 text-red-900 focus:border-red-600 focus:ring-red-600/20'
                        : digit
                          ? 'border-slate-900 bg-slate-50 text-slate-900 focus:border-red-700 focus:ring-red-700/20'
                          : 'border-slate-300 bg-white text-slate-900 placeholder:text-slate-300 focus:border-red-700 focus:ring-red-700/20'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-800"
            >
              <AlertTriangle className="w-3.5 h-3.5 text-red-700 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Quick Numeric Keypad */}
          <div className="grid grid-cols-3 gap-1.5 pt-1">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((num) => (
              <button
                key={num}
                type="button"
                disabled={isExecuting}
                onClick={() => handleKeypadDigit(num)}
                className="h-9 rounded-md bg-slate-50 hover:bg-slate-100 active:bg-slate-200 border border-slate-200 font-mono text-xs font-semibold text-slate-800 transition-colors"
              >
                {num}
              </button>
            ))}
            <button
              type="button"
              disabled={isExecuting}
              onClick={() => {
                setDigits(['', '', '', '']);
                setError(null);
                focusSlot(0);
              }}
              className="h-9 rounded-md bg-slate-50 hover:bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-600 transition-colors"
            >
              Clear
            </button>
            <button
              type="button"
              disabled={isExecuting}
              onClick={() => handleKeypadDigit('0')}
              className="h-9 rounded-md bg-slate-50 hover:bg-slate-100 active:bg-slate-200 border border-slate-200 font-mono text-xs font-semibold text-slate-800 transition-colors"
            >
              0
            </button>
            <button
              type="button"
              disabled={isExecuting}
              onClick={handleKeypadBackspace}
              aria-label="Backspace digit"
              className="h-9 rounded-md bg-slate-50 hover:bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-600 transition-colors"
            >
              <Delete className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={isExecuting}
              onClick={onCancel}
              className="px-3.5 h-9 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isExecuting}
              className="inline-flex items-center gap-1.5 px-4 h-9 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded-lg transition-colors"
            >
              {isExecuting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" />
              )}
              {isExecuting
                ? 'Verifying…'
                : request.confirmButtonLabel || 'Confirm Delete'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
