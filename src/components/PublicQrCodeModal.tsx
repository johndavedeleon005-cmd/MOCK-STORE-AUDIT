import { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  Globe,
  Loader2,
  QrCode,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  ALL_CHECKLIST_ITEMS,
  REPORT_CC_LINE,
  createEmptyResponse,
  formatDisplayDate,
  formatReportNo,
} from '../data/checklistData';
import type { InspectionReport } from '../types/inspection';
import {
  buildPublicReportUrl,
  generateQrCodeDataUrl,
} from '../utils/qrCodeGenerator';
import { QrCodeSvg } from './QrCodeSvg';

interface PublicQrCodeModalProps {
  report: InspectionReport;
  isSyncingOnline: boolean;
  onSyncOnlineNow: () => Promise<void>;
  onOpenPublicViewHere: () => void;
  onClose: () => void;
}

export function PublicQrCodeModal({
  report,
  isSyncingOnline,
  onSyncOnlineNow,
  onOpenPublicViewHere,
  onClose,
}: PublicQrCodeModalProps) {
  const [copied, setCopied] = useState(false);
  const [autoSynced, setAutoSynced] = useState(false);

  const reportNo = useMemo(
    () =>
      formatReportNo(
        report.meta.storeLocation,
        report.meta.dateOfInspection,
        report.meta.reportSequence
      ),
    [
      report.meta.storeLocation,
      report.meta.dateOfInspection,
      report.meta.reportSequence,
    ]
  );

  const publicUrl = useMemo(
    () => buildPublicReportUrl({ reportId: report.id }),
    [report.id]
  );

  const metrics = useMemo(() => {
    let yes = 0;
    let no = 0;
    let na = 0;
    for (const item of ALL_CHECKLIST_ITEMS) {
      const r = report.responses[item.number] ?? createEmptyResponse();
      if (r.complied === 'Yes') yes++;
      else if (r.complied === 'No') no++;
      else if (r.complied === 'N/A') na++;
    }
    const applicable = yes + no;
    const rate = applicable > 0 ? Math.round((yes / applicable) * 100) : null;
    const tenPt = rate !== null ? Number((rate / 10).toFixed(1)) : null;
    return { yes, no, na, rate, tenPt };
  }, [report]);

  // Automatically sync report online when the QR code modal opens so public viewers get the latest data
  useEffect(() => {
    let active = true;
    const runSync = async () => {
      try {
        await onSyncOnlineNow();
        if (active) setAutoSynced(true);
      } catch {
        // Non-fatal; local/cloud fallback remains active
      }
    };
    void runSync();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  const handleDownloadQrPng = () => {
    const dataUrl = generateQrCodeDataUrl(publicUrl, 640, 4);
    if (!dataUrl) return;
    const link = document.createElement('a');
    link.href = dataUrl;
    const safeReportNo = reportNo.replace(/[^a-zA-Z0-9_-]/g, '-');
    link.download = `${safeReportNo}-Public-QR.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="public-qr-modal-title"
    >
      <div
        className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 bg-slate-950 text-white">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-400">
              <Globe className="w-3.5 h-3.5" />
              <span>Public Read-Only Access · No Login Required</span>
            </div>
            <h2
              id="public-qr-modal-title"
              className="text-base font-bold text-white mt-0.5 flex items-center gap-2"
            >
              <QrCode className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Public Online Report &amp; Graphs QR Code</span>
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-md transition-colors"
            aria-label="Close QR code dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto p-5 space-y-4">
          {/* QR Card */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col items-center text-center space-y-3">
            <div className="p-3 bg-white border-2 border-slate-900 rounded-xl shadow-xs">
              <QrCodeSvg value={publicUrl} size={208} marginModules={2} />
            </div>

            <div className="space-y-1">
              <div className="font-mono text-xs font-bold text-red-700">
                Report No.: {reportNo} · {REPORT_CC_LINE}
              </div>
              <div className="text-sm font-bold text-slate-950">
                {report.meta.storeLocation || 'Store Branch Not Set'}
              </div>
              <div className="text-xs text-slate-500">
                {formatDisplayDate(report.meta.dateOfInspection) ||
                  'Date not set'}
                {metrics.rate !== null
                  ? ` · Score: ${metrics.rate}% (${metrics.tenPt} / 10 pts)`
                  : ''}
              </div>
            </div>

            {/* Live Cloud Status Pill */}
            <div className="w-full pt-2 border-t border-slate-200/80 flex items-center justify-between gap-2 text-[11px]">
              {isSyncingOnline ? (
                <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-500" />
                  Syncing report online for public QR access…
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-emerald-700 font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {autoSynced
                    ? 'Synced online — ready for public scanning'
                    : 'Available online for public viewing'}
                </span>
              )}

              <button
                type="button"
                disabled={isSyncingOnline}
                onClick={() => void onSyncOnlineNow()}
                className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-950 font-semibold disabled:opacity-50"
                title="Refresh online copy"
              >
                <RefreshCw
                  className={`w-3 h-3 ${isSyncingOnline ? 'animate-spin' : ''}`}
                />
                <span>Sync</span>
              </button>
            </div>
          </div>

          {/* What Public Viewers See */}
          <div className="p-3.5 bg-emerald-50/50 border border-emerald-200 rounded-lg space-y-1.5 text-xs text-slate-700">
            <div className="font-bold text-slate-900 flex items-center gap-1.5">
              <BarChart3 className="w-3.5 h-3.5 text-emerald-700" />
              <span>Included in Public Read-Only Online View:</span>
            </div>
            <ul className="text-[11.5px] text-slate-600 space-y-1 pl-4 list-disc">
              <li>
                <strong>Interactive Compliance Graphs:</strong> Yes/No
                Compliance Pie Chart, 10-Inspection Store Compliance Rate Trend,
                and Section A–Q Breakdown Chart
              </li>
              <li>
                <strong>Executive Summary &amp; Deviations:</strong> Overall{' '}
                <span className="font-mono">%</span> and{' '}
                <span className="font-mono">10pt</span> decimal score, recorded
                deviations, and corrective actions
              </li>
              <li>
                <strong>Read-Only Checklist &amp; Photo Proofs:</strong> All 67
                IQAF-005 items, digital sign-offs, and{' '}
                <span className="font-mono font-semibold">
                  {REPORT_CC_LINE}
                </span>
              </li>
            </ul>
          </div>

          {/* Public Link Copy Field */}
          <div className="space-y-1.5">
            <label
              htmlFor="public-report-url-input"
              className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500"
            >
              Public Read-Only Report URL
            </label>
            <div className="flex items-center gap-2">
              <input
                id="public-report-url-input"
                type="text"
                readOnly
                value={publicUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 h-9 px-2.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg text-slate-700"
              />
              <button
                type="button"
                onClick={handleCopyLink}
                className="inline-flex items-center gap-1.5 px-3 h-9 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Link</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleDownloadQrPng}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 h-9 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download QR PNG</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenPublicViewHere();
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 h-9 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded-lg transition-colors"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Open Public View &amp; Graphs</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
