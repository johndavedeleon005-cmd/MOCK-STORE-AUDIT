import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  AlertCircle,
  Delete,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import { FORM_DOCUMENTATION_NO, FORM_REVISION_NO } from '../data/checklistData';
import {
  ACCOUNT_INSPECTOR_NAMES,
  type AccountUsername,
  type ActiveUserAccount,
  loginWithUsernameAndPin,
} from '../utils/accountAuth';
import { JiangNanLogo } from './JiangNanLogo';

const PIN_LENGTH = 4;

const ACCOUNT_PRESETS: Array<{
  username: AccountUsername;
  department: string;
  inspectorName: string;
}> = [
  {
    username: 'LND',
    department: 'Learning & Development',
    inspectorName: ACCOUNT_INSPECTOR_NAMES.LND,
  },
  {
    username: 'QA',
    department: 'Quality Assurance',
    inspectorName: ACCOUNT_INSPECTOR_NAMES.QA,
  },
];

interface PinCodeGateScreenProps {
  onUnlock: (account: ActiveUserAccount) => void;
}

export function PinCodeGateScreen({ onUnlock }: PinCodeGateScreenProps) {
  const [username, setUsername] = useState<string>('');
  const [digits, setDigits] = useState<string[]>(['', '', '', '']);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const usernameInputRef = useRef<HTMLInputElement | null>(null);
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    usernameInputRef.current?.focus();
  }, []);

  const submitCredentials = async (
    candidateUsername: string,
    candidateDigits: string[]
  ) => {
    if (isVerifying) return;
    const cleanUser = candidateUsername.trim().toUpperCase();
    const joinedPin = candidateDigits.join('');

    if (!cleanUser) {
      setErrorMessage('Please enter or select your username (e.g., LND or QA).');
      usernameInputRef.current?.focus();
      return;
    }

    if (joinedPin.length < PIN_LENGTH) {
      setErrorMessage('Please enter all 4 digits for JN - _ _ _ _.');
      const firstEmpty = candidateDigits.findIndex((d) => d === '');
      inputRefs.current[firstEmpty === -1 ? 0 : firstEmpty]?.focus();
      return;
    }

    setErrorMessage(null);
    setIsVerifying(true);
    try {
      const { account } = await loginWithUsernameAndPin(cleanUser, joinedPin);
      onUnlock(account);
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Invalid username or PIN code. Please try again.';
      setErrorMessage(message);
      setDigits(['', '', '', '']);
      window.setTimeout(() => {
        inputRefs.current[0]?.focus();
      }, 20);
    } finally {
      setIsVerifying(false);
    }
  };

  const handleSelectPresetUsername = (preset: AccountUsername) => {
    if (isVerifying) return;
    setUsername(preset);
    setErrorMessage(null);
    const firstEmpty = digits.findIndex((d) => d === '');
    window.setTimeout(() => {
      inputRefs.current[firstEmpty === -1 ? 0 : firstEmpty]?.focus();
    }, 10);
  };

  const handleDigitChange = (index: number, rawValue: string) => {
    if (isVerifying) return;
    const numeric = rawValue.replace(/\D/g, '');
    if (!numeric) {
      const next = [...digits];
      next[index] = '';
      setDigits(next);
      setErrorMessage(null);
      return;
    }

    const char = numeric.slice(-1);
    const next = [...digits];
    next[index] = char;
    setDigits(next);
    setErrorMessage(null);

    if (index < PIN_LENGTH - 1) {
      inputRefs.current[index + 1]?.focus();
    }

    if (next.every((d) => d.length === 1) && username.trim()) {
      void submitCredentials(username, next);
    }
  };

  const handleKeyDown = (index: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (isVerifying) return;
    if (e.key === 'Backspace') {
      if (digits[index]) {
        const next = [...digits];
        next[index] = '';
        setDigits(next);
        setErrorMessage(null);
      } else if (index > 0) {
        const next = [...digits];
        next[index - 1] = '';
        setDigits(next);
        setErrorMessage(null);
        inputRefs.current[index - 1]?.focus();
      }
      e.preventDefault();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      inputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < PIN_LENGTH - 1) {
      e.preventDefault();
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    if (isVerifying) return;
    e.preventDefault();
    const pasted = e.clipboardData
      .getData('text')
      .replace(/\D/g, '')
      .slice(0, PIN_LENGTH);
    if (!pasted) return;
    const next = ['', '', '', ''];
    for (let i = 0; i < pasted.length; i++) {
      next[i] = pasted[i];
    }
    setDigits(next);
    setErrorMessage(null);

    if (pasted.length === PIN_LENGTH && username.trim()) {
      void submitCredentials(username, next);
    } else {
      inputRefs.current[Math.min(PIN_LENGTH - 1, pasted.length)]?.focus();
    }
  };

  const handleKeypadPress = (digit: string) => {
    if (isVerifying) return;
    const emptyIdx = digits.findIndex((d) => d === '');
    const targetIdx = emptyIdx === -1 ? PIN_LENGTH - 1 : emptyIdx;
    const next = [...digits];
    next[targetIdx] = digit;
    setDigits(next);
    setErrorMessage(null);

    if (targetIdx < PIN_LENGTH - 1) {
      inputRefs.current[targetIdx + 1]?.focus();
    } else {
      inputRefs.current[targetIdx]?.focus();
    }

    if (next.every((d) => d.length === 1) && username.trim()) {
      void submitCredentials(username, next);
    }
  };

  const handleKeypadBackspace = () => {
    if (isVerifying) return;
    let removeIdx = -1;
    for (let i = PIN_LENGTH - 1; i >= 0; i--) {
      if (digits[i] !== '') {
        removeIdx = i;
        break;
      }
    }
    if (removeIdx === -1) return;
    const next = [...digits];
    next[removeIdx] = '';
    setDigits(next);
    setErrorMessage(null);
    inputRefs.current[removeIdx]?.focus();
  };

  const handleClearAll = () => {
    if (isVerifying) return;
    setDigits(['', '', '', '']);
    setErrorMessage(null);
    inputRefs.current[0]?.focus();
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitCredentials(username, digits);
  };

  const normalizedUsername = username.trim().toUpperCase();

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col justify-between px-4 py-8">
      <div className="flex-1 flex items-center justify-center">
        <div className="w-full max-w-[440px] bg-white border border-slate-200 rounded-xl overflow-hidden">
          {/* Top Brand Header */}
          <div className="px-6 pt-7 pb-5 border-b border-slate-200">
            <div className="flex items-center justify-between gap-3 mb-5">
              <JiangNanLogo />
              <span className="font-mono text-[11px] font-semibold text-slate-500 tabular-nums">
                {FORM_DOCUMENTATION_NO} · Rev. {FORM_REVISION_NO}
              </span>
            </div>

            <div className="text-[11px] font-semibold text-red-700">
              Jiang Nan Inspection Portal
            </div>
            <h1 className="text-xl font-bold text-slate-950 tracking-tight mt-1">
              Account Sign In
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed mt-1.5">
              Enter your account username and 4-digit security PIN (
              <span className="font-mono font-semibold text-slate-800">
                JN - _ _ _ _
              </span>
              ) to access the IQAF-005 Store Inspection Checklist.
            </p>
          </div>

          {/* Username + PIN Entry Form */}
          <form onSubmit={handleSubmit} className="p-6 space-y-5">
            {/* Username Field + Quick Account Picker */}
            <div className="space-y-2">
              <label
                htmlFor="account-username"
                className="block text-xs font-semibold text-slate-700"
              >
                Username
              </label>

              <div className="relative">
                <UserRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="account-username"
                  ref={usernameInputRef}
                  type="text"
                  autoComplete="username"
                  autoCapitalize="characters"
                  spellCheck={false}
                  maxLength={32}
                  disabled={isVerifying}
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value.toUpperCase());
                    setErrorMessage(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && username.trim()) {
                      e.preventDefault();
                      inputRefs.current[0]?.focus();
                    }
                  }}
                  placeholder="Enter username (LND or QA)"
                  className="w-full h-11 pl-9 pr-3 text-sm font-mono font-semibold uppercase tracking-wide text-slate-950 placeholder:text-slate-400 placeholder:font-sans placeholder:font-normal placeholder:normal-case placeholder:tracking-normal bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700 transition-colors"
                />
              </div>

              <div className="grid grid-cols-2 gap-2 pt-0.5">
                {ACCOUNT_PRESETS.map((preset) => {
                  const isSelected = normalizedUsername === preset.username;
                  return (
                    <button
                      key={preset.username}
                      type="button"
                      disabled={isVerifying}
                      onClick={() => handleSelectPresetUsername(preset.username)}
                      className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                        isSelected
                          ? 'border-red-700 bg-red-50/70 text-red-950'
                          : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700'
                      }`}
                    >
                      <div className="font-mono text-xs font-bold tracking-wide">
                        {preset.username}
                      </div>
                      <div className="text-[11px] font-medium text-slate-800 truncate mt-0.5">
                        {preset.inspectorName}
                      </div>
                      <div className="text-[10px] text-slate-500 truncate">
                        {preset.department}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 4-Digit Security PIN */}
            <div>
              <label
                htmlFor="pin-digit-0"
                className="block text-xs font-semibold text-slate-700 mb-2.5"
              >
                Access PIN Code
              </label>

              <div className="flex items-center justify-center gap-2 sm:gap-2.5 p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                <div className="flex items-center gap-1.5 pr-1 select-none">
                  <span className="font-mono text-lg sm:text-xl font-bold tracking-tight text-red-700">
                    JN
                  </span>
                  <span className="font-mono text-lg sm:text-xl font-bold text-slate-400">
                    -
                  </span>
                </div>

                {digits.map((digit, idx) => (
                  <input
                    key={idx}
                    id={`pin-digit-${idx}`}
                    ref={(el) => {
                      inputRefs.current[idx] = el;
                    }}
                    type="password"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={1}
                    autoComplete="one-time-code"
                    disabled={isVerifying}
                    value={digit}
                    placeholder="_"
                    aria-label={`PIN digit ${idx + 1} of 4`}
                    onChange={(e) => handleDigitChange(idx, e.target.value)}
                    onKeyDown={(e) => handleKeyDown(idx, e)}
                    onPaste={handlePaste}
                    className={`w-11 h-12 sm:w-12 sm:h-13 text-center font-mono text-lg sm:text-xl font-bold tabular-nums rounded-lg border bg-white transition-colors focus:outline-none focus:ring-2 focus:ring-red-700/20 ${
                      digit
                        ? 'border-slate-900 text-slate-950'
                        : 'border-slate-300 text-slate-400'
                    }`}
                  />
                ))}
              </div>
            </div>

            {errorMessage && (
              <div
                role="alert"
                className="border border-red-200 bg-red-50 rounded-lg p-3 text-xs text-red-900 flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                <div className="leading-relaxed">{errorMessage}</div>
              </div>
            )}

            {/* Quick Numeric Pad for Touch & Desktop */}
            <div className="grid grid-cols-3 gap-2">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((num) => (
                <button
                  key={num}
                  type="button"
                  disabled={isVerifying}
                  onClick={() => handleKeypadPress(num)}
                  className="h-10 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 active:bg-slate-100 disabled:opacity-50 font-mono text-base font-semibold text-slate-900 tabular-nums transition-colors cursor-pointer"
                >
                  {num}
                </button>
              ))}
              <button
                type="button"
                disabled={isVerifying}
                onClick={handleClearAll}
                className="h-10 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 active:bg-slate-200 disabled:opacity-50 text-xs font-semibold text-slate-600 transition-colors cursor-pointer"
              >
                Clear
              </button>
              <button
                type="button"
                disabled={isVerifying}
                onClick={() => handleKeypadPress('0')}
                className="h-10 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 active:bg-slate-100 disabled:opacity-50 font-mono text-base font-semibold text-slate-900 tabular-nums transition-colors cursor-pointer"
              >
                0
              </button>
              <button
                type="button"
                disabled={isVerifying}
                onClick={handleKeypadBackspace}
                aria-label="Delete last digit"
                className="h-10 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 active:bg-slate-200 disabled:opacity-50 inline-flex items-center justify-center text-slate-700 transition-colors cursor-pointer"
              >
                <Delete className="w-4 h-4" />
              </button>
            </div>

            <button
              type="submit"
              disabled={isVerifying}
              className="w-full h-11 px-4 inline-flex items-center justify-center gap-2 text-sm font-semibold text-white bg-red-700 hover:bg-red-800 active:bg-red-900 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              {isVerifying ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Verifying Account…</span>
                </>
              ) : (
                <>
                  <KeyRound className="w-4 h-4" />
                  <span>
                    {normalizedUsername
                      ? `Sign In as ${normalizedUsername}`
                      : 'Sign In'}
                  </span>
                </>
              )}
            </button>

            <div className="pt-2 border-t border-slate-100 flex items-start gap-2 text-[11px] text-slate-500 leading-relaxed">
              <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
              <span>
                Protected by server-verified username and PIN authentication (
                <span className="font-mono font-medium text-slate-700">
                  JN - _ _ _ _
                </span>
                ).
              </span>
            </div>
          </form>
        </div>
      </div>

      <footer className="text-center text-[11px] text-slate-400 pt-6 flex items-center justify-center gap-1.5">
        <ShieldCheck className="w-3.5 h-3.5 text-slate-400" />
        <span>IQAF-005 Store Inspection System · LND &amp; QA Portal</span>
      </footer>
    </div>
  );
}
