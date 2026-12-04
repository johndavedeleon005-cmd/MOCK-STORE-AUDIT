import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Mail,
  Send,
  ShieldCheck,
  X,
  Zap,
} from 'lucide-react';
import {
  IQAF_BASIS_STATEMENT,
  REPORT_CC_LINE,
  REPORT_CREATED_BY_LINE,
  TOTAL_ITEMS_COUNT,
} from '../data/checklistData';
import {
  clearGmailAccessToken,
  connectGmailForSending,
  getGmailAccessToken,
  getGmailAccountEmail,
} from '../firebase';
import type { InspectionReport } from '../types/inspection';
import {
  GmailAuthError,
  buildEmailHtml,
  buildEmailPlainText,
  buildMailtoHref,
  checkEmailJsConfigurationStatus,
  computeReportEmailData,
  parseAndValidateEmailList,
  sendInspectionEmailViaEmailJs,
  sendInspectionEmailViaGmail,
  stripHeaderBreaks,
} from '../utils/emailReport';

interface EmailReportModalProps {
  report: InspectionReport;
  onClose: () => void;
  onSentSuccess?: (recipientCount: number) => void;
}

type DeliveryMethod = 'emailjs' | 'gmail';

function GoogleLogoSvg() {
  return (
    <svg
      className="w-4 h-4 shrink-0"
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

export function EmailReportModal({
  report,
  onClose,
  onSentSuccess,
}: EmailReportModalProps) {
  const reportData = useMemo(() => computeReportEmailData(report), [report]);

  // Default to Gmail unless EmailJS server/client environment variables are configured
  const [deliveryMethod, setDeliveryMethod] =
    useState<DeliveryMethod>('gmail');
  const [emailJsStatus, setEmailJsStatus] = useState<{
    checked: boolean;
    configured: boolean;
    mode: 'server' | 'client' | 'unconfigured';
  }>({
    checked: false,
    configured: false,
    mode: 'unconfigured',
  });

  const [toInput, setToInput] = useState('');
  const [ccInput, setCcInput] = useState('');
  const [subject, setSubject] = useState(
    `Store Inspection Compliance Summary — ${reportData.reportNo}`
  );
  const [senderNote, setSenderNote] = useState('');

  // Gmail OAuth in-memory session state
  const [gmailToken, setGmailToken] = useState<string | null>(() =>
    getGmailAccessToken()
  );
  const [gmailEmail, setGmailEmail] = useState<string | null>(() =>
    getGmailAccountEmail()
  );
  const [isConnectingGmail, setIsConnectingGmail] = useState(false);

  // Validation, confirmation & send state
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmingSend, setConfirmingSend] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [sentResult, setSentResult] = useState<{
    to: string[];
    cc: string[];
    subject: string;
    messageId: string;
    method: DeliveryMethod;
  } | null>(null);

  // Check server/client EmailJS configuration on mount and auto-enable EmailJS if configured
  useEffect(() => {
    let active = true;
    void checkEmailJsConfigurationStatus().then((status) => {
      if (!active) return;
      setEmailJsStatus({
        checked: true,
        configured: status.configured,
        mode: status.mode,
      });
      if (status.configured) {
        setDeliveryMethod('emailjs');
      } else {
        setDeliveryMethod('gmail');
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Close on Escape unless sending
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSending) {
        if (confirmingSend) {
          setConfirmingSend(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmingSend, isSending, onClose]);

  const handleConnectGmail = async (forceAccountSelect = false) => {
    setIsConnectingGmail(true);
    setFormError(null);
    try {
      const res = await connectGmailForSending(forceAccountSelect);
      setGmailToken(res.accessToken);
      setGmailEmail(res.email);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('popup-closed-by-user')) {
        setFormError(
          'Could not connect Gmail. Please allow popups, approve Gmail send access, and try again (or use Open in Mail App below).'
        );
      }
    } finally {
      setIsConnectingGmail(false);
    }
  };

  const handleRequestConfirmation = () => {
    setFormError(null);

    const parsedTo = parseAndValidateEmailList(toInput);
    if (parsedTo.invalid.length > 0) {
      setFormError(
        `Invalid recipient email address: ${parsedTo.invalid.join(', ')}`
      );
      return;
    }
    if (parsedTo.valid.length === 0) {
      setFormError('Enter at least one valid recipient email in the To field.');
      return;
    }

    const parsedCc = parseAndValidateEmailList(ccInput);
    if (parsedCc.invalid.length > 0) {
      setFormError(`Invalid CC email address: ${parsedCc.invalid.join(', ')}`);
      return;
    }

    if (!stripHeaderBreaks(subject)) {
      setFormError('Please enter an email subject.');
      return;
    }

    setConfirmingSend(true);
  };

  const sendViaGmailWithAutoConnect = async (
    toList: string[],
    ccList: string[],
    cleanSubject: string
  ) => {
    let activeToken = gmailToken;
    if (!activeToken) {
      const connected = await connectGmailForSending(false);
      activeToken = connected.accessToken;
      setGmailToken(connected.accessToken);
      setGmailEmail(connected.email);
    }

    const payload = {
      reportData,
      senderNote,
    };
    const plainText = buildEmailPlainText(payload);
    const html = buildEmailHtml(payload);

    try {
      return await sendInspectionEmailViaGmail({
        accessToken: activeToken,
        to: toList,
        cc: ccList,
        subject: cleanSubject,
        plainText,
        html,
      });
    } catch (err) {
      // If cached token expired or lacked scope, re-authenticate once automatically
      if (err instanceof GmailAuthError) {
        clearGmailAccessToken();
        const reconnected = await connectGmailForSending(false);
        setGmailToken(reconnected.accessToken);
        setGmailEmail(reconnected.email);
        return await sendInspectionEmailViaGmail({
          accessToken: reconnected.accessToken,
          to: toList,
          cc: ccList,
          subject: cleanSubject,
          plainText,
          html,
        });
      }
      throw err;
    }
  };

  const handleConfirmSend = async () => {
    const parsedTo = parseAndValidateEmailList(toInput);
    const parsedCc = parseAndValidateEmailList(ccInput);
    const cleanSubject = stripHeaderBreaks(subject);

    if (parsedTo.valid.length === 0) {
      setConfirmingSend(false);
      return;
    }

    setIsSending(true);
    setFormError(null);

    try {
      // 1. Try EmailJS if configured (or selected)
      if (deliveryMethod === 'emailjs' && emailJsStatus.configured) {
        try {
          const sent = await sendInspectionEmailViaEmailJs({
            to: parsedTo.valid,
            cc: parsedCc.valid,
            subject: cleanSubject,
            reportData,
            senderNote,
          });

          setConfirmingSend(false);
          setSentResult({
            to: parsedTo.valid,
            cc: parsedCc.valid,
            subject: cleanSubject,
            messageId: sent.id,
            method: 'emailjs',
          });
          onSentSuccess?.(parsedTo.valid.length + parsedCc.valid.length);
          return;
        } catch (emailJsErr) {
          const msg =
            emailJsErr instanceof Error
              ? emailJsErr.message
              : String(emailJsErr);
          // If EmailJS was not configured, fall through automatically to Gmail delivery
          if (!msg.toLowerCase().includes('not configured')) {
            throw emailJsErr;
          }
        }
      }

      // 2. Automated Gmail Direct Send (auto-connects Google OAuth if not yet connected)
      const sent = await sendViaGmailWithAutoConnect(
        parsedTo.valid,
        parsedCc.valid,
        cleanSubject
      );

      setConfirmingSend(false);
      setSentResult({
        to: parsedTo.valid,
        cc: parsedCc.valid,
        subject: cleanSubject,
        messageId: sent.id,
        method: 'gmail',
      });
      onSentSuccess?.(parsedTo.valid.length + parsedCc.valid.length);
    } catch (err) {
      setConfirmingSend(false);
      if (err instanceof GmailAuthError) {
        clearGmailAccessToken();
        setGmailToken(null);
        setFormError(err.message);
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('popup-closed-by-user')) {
          setFormError(
            'Google sign-in window was closed before completing delivery. Click Review & Send Email to try again, or use Open in Mail App.'
          );
        } else {
          setFormError(
            msg || 'Failed to send compliance summary email. Please try again.'
          );
        }
      }
    } finally {
      setIsSending(false);
    }
  };

  const parsedToPreview = useMemo(
    () => parseAndValidateEmailList(toInput).valid,
    [toInput]
  );
  const parsedCcPreview = useMemo(
    () => parseAndValidateEmailList(ccInput).valid,
    [ccInput]
  );

  const mailtoHref = useMemo(
    () =>
      buildMailtoHref({
        to: parsedToPreview,
        cc: parsedCcPreview,
        subject,
        reportData,
        senderNote,
      }),
    [parsedToPreview, parsedCcPreview, subject, reportData, senderNote]
  );

  const scoreToneClass =
    reportData.complianceRate === null
      ? 'text-slate-700'
      : reportData.complianceRate >= 85
        ? 'text-emerald-700'
        : reportData.complianceRate >= 70
          ? 'text-amber-700'
          : 'text-red-700';

  const useEmailJs = deliveryMethod === 'emailjs' && emailJsStatus.configured;

  return (
    <div
      className="no-print fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      onClick={() => {
        if (!isSending) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="email-report-modal-title"
    >
      <div
        className="relative w-full max-w-5xl max-h-[92vh] bg-white border border-slate-200 rounded-xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4 bg-white shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Mail className="w-4 h-4 text-red-700 shrink-0" />
              <h2
                id="email-report-modal-title"
                className="text-base font-bold text-slate-950 truncate"
              >
                Send Compliance Summary Email
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 truncate font-mono tabular-nums">
              Report No.: {reportData.reportNo} · {reportData.storeLocation} ·{' '}
              {reportData.complianceRate !== null
                ? `${reportData.complianceRate}% (${reportData.tenPointScore} / 10 pts)`
                : 'Draft'}{' '}
              · {reportData.no}{' '}
              {reportData.no === 1 ? 'Deviation' : 'Deviations'}
            </p>
          </div>
          <button
            type="button"
            disabled={isSending}
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded-md transition-colors disabled:opacity-40"
            aria-label="Close email dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Success Screen */}
        {sentResult ? (
          <div className="p-8 sm:p-10 text-center max-w-lg mx-auto space-y-4">
            <CheckCircle2 className="w-11 h-11 text-emerald-600 mx-auto" />
            <div>
              <h3 className="text-lg font-bold text-slate-950">
                Compliance Summary Email Sent
              </h3>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">
                Your inspection summary, compliance score (
                {reportData.complianceRate !== null
                  ? `${reportData.complianceRate}% / ${reportData.tenPointScore} pts`
                  : 'Draft'}
                ), and recorded deviations were delivered via{' '}
                {sentResult.method === 'emailjs'
                  ? 'EmailJS Automation'
                  : 'Gmail'}
                .
              </p>
            </div>
            <div className="text-left bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs space-y-1.5">
              <div>
                <span className="font-semibold text-slate-600">To:</span>{' '}
                <span className="text-slate-900">
                  {sentResult.to.join(', ')}
                </span>
              </div>
              {sentResult.cc.length > 0 && (
                <div>
                  <span className="font-semibold text-slate-600">Cc:</span>{' '}
                  <span className="text-slate-900">
                    {sentResult.cc.join(', ')}
                  </span>
                </div>
              )}
              <div>
                <span className="font-semibold text-slate-600">Subject:</span>{' '}
                <span className="text-slate-900">{sentResult.subject}</span>
              </div>
            </div>
            <div className="pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-5 h-9 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Body: 2-column compose + summary preview */}
            <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
              {/* Left Column: Delivery Automation, Recipients, Subject */}
              <div className="lg:col-span-5 p-5 space-y-4 bg-white">
                {/* Delivery Channel Panel */}
                {emailJsStatus.configured ? (
                  <div className="space-y-2">
                    <span className="block text-xs font-semibold text-slate-800">
                      Delivery Channel
                    </span>
                    <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 border border-slate-200 rounded-lg">
                      <button
                        type="button"
                        onClick={() => {
                          setDeliveryMethod('emailjs');
                          setFormError(null);
                        }}
                        className={`inline-flex items-center justify-center gap-1.5 h-8 px-2.5 text-xs font-semibold rounded-md transition-colors ${
                          deliveryMethod === 'emailjs'
                            ? 'bg-white text-slate-950 shadow-2xs border border-slate-200/80'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Zap className="w-3.5 h-3.5 text-red-700 shrink-0" />
                        <span>EmailJS Auto</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDeliveryMethod('gmail');
                          setFormError(null);
                        }}
                        className={`inline-flex items-center justify-center gap-1.5 h-8 px-2.5 text-xs font-semibold rounded-md transition-colors ${
                          deliveryMethod === 'gmail'
                            ? 'bg-white text-slate-950 shadow-2xs border border-slate-200/80'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <GoogleLogoSvg />
                        <span>Gmail Direct</span>
                      </button>
                    </div>
                  </div>
                ) : null}

                {useEmailJs ? (
                  <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/70 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                        <Zap className="w-3.5 h-3.5 text-red-700 shrink-0" />
                        EmailJS Automated Delivery
                      </span>
                      <span className="text-[10.5px] font-mono font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
                        Active
                      </span>
                    </div>
                    <p className="text-[11.5px] text-slate-600 leading-relaxed">
                      Automatically dispatches the report summary, score, and
                      deviations via EmailJS.
                    </p>
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/70 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800">
                        Gmail Automated Sender
                      </span>
                      {gmailToken && (
                        <button
                          type="button"
                          disabled={isConnectingGmail}
                          onClick={() => handleConnectGmail(true)}
                          className="text-[11px] font-medium text-slate-600 hover:text-slate-900 underline"
                        >
                          Switch account
                        </button>
                      )}
                    </div>

                    {gmailToken ? (
                      <div className="flex items-center gap-2 text-xs text-emerald-800">
                        <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                        <span className="truncate font-medium">
                          Ready to send via{' '}
                          {gmailEmail || 'your Gmail account'}
                        </span>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <p className="text-[11.5px] text-slate-600 leading-relaxed">
                          Connect your Google account below, or simply click{' '}
                          <strong className="font-semibold text-slate-800">
                            Review &amp; Send Email
                          </strong>{' '}
                          and you will be prompted automatically on send.
                        </p>
                        <button
                          type="button"
                          disabled={isConnectingGmail}
                          onClick={() => handleConnectGmail(false)}
                          className="w-full inline-flex items-center justify-center gap-2.5 h-9 px-4 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 active:bg-slate-100 rounded-lg shadow-2xs transition-colors disabled:opacity-60"
                        >
                          {isConnectingGmail ? (
                            <Loader2 className="w-4 h-4 animate-spin text-slate-600" />
                          ) : (
                            <GoogleLogoSvg />
                          )}
                          <span>
                            {isConnectingGmail
                              ? 'Connecting Gmail…'
                              : gmailEmail
                                ? `Authorize ${gmailEmail}`
                                : 'Connect Google Account'}
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Recipient Inputs */}
                <div className="space-y-3">
                  <label className="block">
                    <span className="block text-xs font-semibold text-slate-700 mb-1">
                      To <span className="text-red-700">*</span>
                    </span>
                    <input
                      type="text"
                      value={toInput}
                      onChange={(e) => {
                        setToInput(e.target.value);
                        setFormError(null);
                      }}
                      placeholder="areamanager@company.com, storemanager@company.com"
                      className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700"
                    />
                    <span className="block text-[11px] text-slate-500 mt-1">
                      Separate multiple email addresses with commas
                    </span>
                  </label>

                  <label className="block">
                    <span className="block text-xs font-semibold text-slate-700 mb-1">
                      Cc (optional)
                    </span>
                    <input
                      type="text"
                      value={ccInput}
                      onChange={(e) => {
                        setCcInput(e.target.value);
                        setFormError(null);
                      }}
                      placeholder="qa.team@company.com"
                      className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700"
                    />
                  </label>

                  <label className="block">
                    <span className="block text-xs font-semibold text-slate-700 mb-1">
                      Subject
                    </span>
                    <input
                      type="text"
                      maxLength={220}
                      value={subject}
                      onChange={(e) => {
                        setSubject(e.target.value);
                        setFormError(null);
                      }}
                      className="w-full h-9 px-3 text-xs bg-white border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700"
                    />
                  </label>

                  <label className="block">
                    <span className="block text-xs font-semibold text-slate-700 mb-1">
                      Introductory Note (optional)
                    </span>
                    <textarea
                      rows={3}
                      maxLength={1200}
                      value={senderNote}
                      onChange={(e) => setSenderNote(e.target.value)}
                      placeholder="Optional context or follow-up deadline for the branch team…"
                      className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700 resize-y"
                    />
                  </label>
                </div>

                {formError && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                    <span>{formError}</span>
                  </div>
                )}
              </div>

              {/* Right Column: Email Summary, Score & Deviations Preview */}
              <div className="lg:col-span-7 p-5 bg-slate-50 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                      Email Summary Preview
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Only the report summary, compliance score, and recorded
                      deviations are included
                    </p>
                  </div>
                  <span className="text-[11px] font-mono text-slate-600 tabular-nums">
                    {reportData.answered}/{TOTAL_ITEMS_COUNT} checked
                  </span>
                </div>

                {/* Inspection Metadata Summary Card */}
                <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-200 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
                    <div className="px-3.5 py-2.5">
                      <span className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-400 block">
                        Store Location
                      </span>
                      <span className="font-semibold text-slate-900 mt-0.5 block truncate">
                        {reportData.storeLocation}
                      </span>
                    </div>
                    <div className="px-3.5 py-2.5">
                      <span className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-400 block">
                        Report No.
                      </span>
                      <span className="font-mono font-semibold text-slate-900 mt-0.5 block truncate">
                        {reportData.reportNo}
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
                    <div className="px-3.5 py-2.5">
                      <span className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-400 block">
                        Date &amp; Time
                      </span>
                      <span className="text-slate-800 mt-0.5 block truncate">
                        {reportData.dateFormatted} · {reportData.timeFormatted}
                      </span>
                    </div>
                    <div className="px-3.5 py-2.5">
                      <span className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-400 block">
                        Inspected By
                      </span>
                      <span className="text-slate-800 mt-0.5 block truncate">
                        {reportData.inspectedBy}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Compliance Score & KPI Strip */}
                <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-5 divide-x divide-slate-200 text-center">
                  <div className="p-3">
                    <div className="text-[10.5px] font-medium text-slate-500">
                      Compliance
                    </div>
                    <div
                      className={`text-base sm:text-lg font-bold font-mono tabular-nums mt-0.5 ${scoreToneClass}`}
                    >
                      {reportData.complianceRate !== null
                        ? `${reportData.complianceRate}%`
                        : '—'}
                    </div>
                  </div>
                  <div className="p-3">
                    <div className="text-[10.5px] font-medium text-slate-500">
                      10-Pt Score
                    </div>
                    <div
                      className={`text-base sm:text-lg font-bold font-mono tabular-nums mt-0.5 ${scoreToneClass}`}
                    >
                      {reportData.tenPointScore !== null
                        ? `${reportData.tenPointScore} / 10`
                        : '—'}
                    </div>
                  </div>
                  <div className="p-3">
                    <div className="text-[10.5px] font-medium text-slate-500">
                      Yes
                    </div>
                    <div className="text-base sm:text-lg font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
                      {reportData.yes}
                    </div>
                  </div>
                  <div className="p-3">
                    <div className="text-[10.5px] font-medium text-slate-500">
                      Deviations
                    </div>
                    <div
                      className={`text-base sm:text-lg font-bold font-mono tabular-nums mt-0.5 ${
                        reportData.no > 0 ? 'text-red-700' : 'text-emerald-700'
                      }`}
                    >
                      {reportData.no}
                    </div>
                  </div>
                  <div className="p-3">
                    <div className="text-[10.5px] font-medium text-slate-500">
                      N/A
                    </div>
                    <div className="text-base sm:text-lg font-bold font-mono tabular-nums text-slate-700 mt-0.5">
                      {reportData.na}
                    </div>
                  </div>
                </div>

                {/* Recorded Deviations List */}
                <div className="space-y-2.5">
                  <div className="text-xs font-bold text-slate-900">
                    Recorded Deviations ({reportData.deviations.length})
                  </div>

                  {reportData.deviations.length === 0 ? (
                    <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-4 text-xs text-emerald-900 flex items-center gap-2.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                      <span>
                        No deviations (&ldquo;No&rdquo;) recorded — the email
                        will report full compliance across checked items.
                      </span>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {reportData.deviations.map((dev) => (
                        <div
                          key={dev.itemNumber}
                          className="bg-white border border-slate-200 rounded-lg overflow-hidden"
                        >
                          <div className="px-3.5 py-2 bg-red-50/70 border-b border-red-100 flex items-center justify-between gap-2 text-xs">
                            <span className="font-mono font-bold text-red-700 tabular-nums">
                              Item #{dev.itemNumber}
                            </span>
                            <span className="text-[11px] text-slate-600 truncate">
                              {dev.sectionCode}. {dev.sectionTitle}
                            </span>
                          </div>

                          <div className="p-3.5 space-y-2 text-xs">
                            <div className="font-semibold text-slate-900 leading-snug">
                              {dev.itemText}
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11.5px] text-slate-700 bg-slate-50 rounded p-2.5 border border-slate-100">
                              <div>
                                <span className="font-semibold text-slate-500 block">
                                  Recorded Findings:
                                </span>
                                {dev.recordedDeviation || (
                                  <span className="italic text-slate-400">
                                    Not specified
                                  </span>
                                )}
                              </div>
                              <div>
                                <span className="font-semibold text-slate-500 block">
                                  Recorded Corrective Action:
                                </span>
                                {dev.recordedCorrectiveAction || (
                                  <span className="italic text-slate-400">
                                    Not specified
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Email Footer Preview Note */}
                <div className="pt-2 border-t border-slate-200 text-[11px] text-slate-500 space-y-0.5">
                  <div className="font-mono font-semibold text-slate-700">
                    Report No.: {reportData.reportNo}
                  </div>
                  <div className="font-semibold text-slate-700">
                    {REPORT_CREATED_BY_LINE}
                  </div>
                  <div>{IQAF_BASIS_STATEMENT}</div>
                </div>
              </div>
            </div>

            {/* Footer Action Bar */}
            <div className="px-5 py-3.5 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3">
                <a
                  href={mailtoHref}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 underline"
                  title="Open pre-filled summary email in your default email application"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open in Mail App</span>
                </a>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isSending}
                  onClick={onClose}
                  className="px-3.5 h-9 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSending}
                  onClick={handleRequestConfirmation}
                  className="inline-flex items-center gap-1.5 px-4 h-9 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-50 rounded-lg transition-colors"
                >
                  <Send className="w-3.5 h-3.5" />
                  Review &amp; Send Email
                </button>
              </div>
            </div>
          </>
        )}

        {/* Explicit Send Confirmation Overlay */}
        {confirmingSend && !sentResult && (
          <div className="absolute inset-0 z-10 bg-slate-950/55 flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl shadow-xl p-5 space-y-4">
              <div>
                <h3 className="text-base font-bold text-slate-950">
                  Confirm Email Delivery
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  Review the recipients and summary details below before sending
                  your compliance summary email.
                </p>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs space-y-2">
                <div>
                  <span className="font-semibold text-slate-500 block">
                    Delivery Service
                  </span>
                  <span className="text-slate-900 font-medium">
                    {useEmailJs
                      ? 'EmailJS Automated Service'
                      : gmailToken
                        ? `Gmail (${gmailEmail || 'Connected Google Account'})`
                        : `Gmail (${gmailEmail || 'Will prompt Google authorization on click'})`}
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-slate-500 block">To</span>
                  <span className="text-slate-900 break-words">
                    {parsedToPreview.join(', ')}
                  </span>
                </div>
                {parsedCcPreview.length > 0 && (
                  <div>
                    <span className="font-semibold text-slate-500 block">
                      Cc
                    </span>
                    <span className="text-slate-900 break-words">
                      {parsedCcPreview.join(', ')}
                    </span>
                  </div>
                )}
                <div>
                  <span className="font-semibold text-slate-500 block">
                    Subject
                  </span>
                  <span className="text-slate-900">
                    {stripHeaderBreaks(subject)}
                  </span>
                </div>
                <div className="pt-1.5 border-t border-slate-200 text-[11px] text-slate-600 tabular-nums">
                  Includes report summary, compliance score (
                  {reportData.complianceRate !== null
                    ? `${reportData.complianceRate}% / ${reportData.tenPointScore} pts`
                    : 'draft'}
                  ), and {reportData.deviations.length}{' '}
                  {reportData.deviations.length === 1
                    ? 'recorded deviation'
                    : 'recorded deviations'}
                  .
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={isSending}
                  onClick={() => setConfirmingSend(false)}
                  className="px-3.5 h-9 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors"
                >
                  Back to Edit
                </button>
                <button
                  type="button"
                  disabled={isSending}
                  onClick={() => void handleConfirmSend()}
                  className="inline-flex items-center gap-1.5 px-4 h-9 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded-lg transition-colors"
                >
                  {isSending ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  {isSending
                    ? 'Sending…'
                    : !useEmailJs && !gmailToken
                      ? 'Authorize & Send Email'
                      : 'Confirm & Send Email'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
