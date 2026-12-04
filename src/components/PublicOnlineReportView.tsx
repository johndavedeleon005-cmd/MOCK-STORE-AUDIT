import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  FileCheck2,
  Globe,
  Loader2,
  PieChart as PieChartIcon,
  Printer,
  QrCode,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  ALL_CHECKLIST_ITEMS,
  CHECKLIST_SECTIONS,
  IQAF_BASIS_STATEMENT,
  REPORT_CC_LINE,
  REPORT_CONFIDENTIALITY_NOTICE,
  REPORT_CREATED_BY_LINE,
  SECTION_RANGE_LABEL,
  TOTAL_ITEMS_COUNT,
  TOTAL_SECTIONS_COUNT,
  createEmptyResponse,
  formatDisplayDate,
  formatInspectionTimeRange,
  formatReportNo,
  normalizeBranchName,
  resolveReportSequenceMap,
  type ReportSequenceRecord,
} from '../data/checklistData';
import type { InspectionReport, PhotoProof } from '../types/inspection';
import type { CloudReportSummary } from '../utils/cloudReports';
import { formatTakenTimestamp } from '../utils/imageUtils';
import { collectIndexedPhotos } from '../utils/pdfExporter';
import { buildPublicReportUrl } from '../utils/qrCodeGenerator';
import { JiangNanLogo } from './JiangNanLogo';
import { QrCodeSvg } from './QrCodeSvg';

interface PublicOnlineReportViewProps {
  report: InspectionReport;
  branchHistoryReports: CloudReportSummary[];
  isExportingPdf: boolean;
  onExportPdf: () => Promise<void>;
  onOpenQrModal: () => void;
  onInspectPhoto: (
    itemNumber: number,
    itemText: string,
    photo: PhotoProof
  ) => void;
  onExitPublicView: () => void;
}

export function PublicOnlineReportView({
  report,
  branchHistoryReports,
  isExportingPdf,
  onExportPdf,
  onOpenQrModal,
  onInspectPhoto,
  onExitPublicView,
}: PublicOnlineReportViewProps) {
  const [activeTab, setActiveTab] = useState<'all' | 'graphs' | 'checklist'>(
    'all'
  );
  const [hoveredPieSlice, setHoveredPieSlice] = useState<string | null>(null);
  const [hoveredTrendPointId, setHoveredTrendPointId] = useState<string | null>(
    null
  );
  const [pieScope, setPieScope] = useState<'current' | 'branch_10'>('current');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [showConfidentialityNotice, setShowConfidentialityNotice] =
    useState(true);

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

  const indexedPhotos = useMemo(() => collectIndexedPhotos(report), [report]);

  const photoNumbersByItem = useMemo(() => {
    const map = new Map<number, number[]>();
    for (const p of indexedPhotos) {
      const list = map.get(p.itemNumber) ?? [];
      list.push(p.photoIndex);
      map.set(p.itemNumber, list);
    }
    return map;
  }, [indexedPhotos]);

  // Compute current report statistics & category breakdown
  const stats = useMemo(() => {
    let answered = 0;
    let yes = 0;
    let no = 0;
    let na = 0;

    for (const item of ALL_CHECKLIST_ITEMS) {
      const r = report.responses[item.number] ?? createEmptyResponse();
      if (r.complied) answered++;
      if (r.complied === 'Yes') yes++;
      if (r.complied === 'No') no++;
      if (r.complied === 'N/A') na++;
    }

    const applicable = yes + no;
    const complianceRate =
      applicable > 0 ? Math.round((yes / applicable) * 100) : null;
    const tenPointScore =
      complianceRate !== null ? Number((complianceRate / 10).toFixed(1)) : null;

    const categoryRows = CHECKLIST_SECTIONS.map((sec) => {
      let sYes = 0;
      let sNo = 0;
      let sNa = 0;
      let sPending = 0;
      let sPhotos = 0;
      for (const item of sec.items) {
        const r = report.responses[item.number] ?? createEmptyResponse();
        sPhotos += r.photos.length;
        if (r.complied === 'Yes') sYes++;
        else if (r.complied === 'No') sNo++;
        else if (r.complied === 'N/A') sNa++;
        else sPending++;
      }
      const sApplicable = sYes + sNo;
      const sScore =
        sApplicable > 0 ? Math.round((sYes / sApplicable) * 100) : null;
      const sTenPointScore =
        sScore !== null ? Number((sScore / 10).toFixed(1)) : null;
      return {
        code: sec.code,
        title: sec.title,
        total: sec.items.length,
        yes: sYes,
        no: sNo,
        na: sNa,
        pending: sPending,
        photos: sPhotos,
        applicable: sApplicable,
        score: sScore,
        tenPointScore: sTenPointScore,
      };
    });

    const deviations = ALL_CHECKLIST_ITEMS.filter(
      (item) => report.responses[item.number]?.complied === 'No'
    ).map((item) => {
      const section = CHECKLIST_SECTIONS.find(
        (s) => s.code === item.sectionCode
      );
      return {
        item,
        sectionTitle: section?.title ?? '',
        response: report.responses[item.number] ?? createEmptyResponse(),
      };
    });

    return {
      answered,
      unanswered: TOTAL_ITEMS_COUNT - answered,
      yes,
      no,
      na,
      applicable,
      complianceRate,
      tenPointScore,
      categoryRows,
      deviations,
    };
  }, [report]);

  // Build last 10 inspections trend for this store branch (always including the current report)
  const branchName = useMemo(
    () =>
      normalizeBranchName(report.meta.storeLocation) ||
      report.meta.storeLocation ||
      'STORE BRANCH',
    [report.meta.storeLocation]
  );

  const lastTenTrendPoints = useMemo(() => {
    const targetBranchKey = normalizeBranchName(report.meta.storeLocation);
    const byId = new Map<
      string,
      {
        id: string;
        storeLocation: string;
        dateOfInspection: string;
        reportSequence?: number;
        inspectedBy: string;
        yes: number;
        no: number;
        na: number;
        answered: number;
        updatedAtIso: string;
        createdAtIso: string;
      }
    >();

    for (const r of branchHistoryReports) {
      const rKey = normalizeBranchName(r.storeLocation);
      if (targetBranchKey && rKey !== targetBranchKey) continue;
      byId.set(r.id, {
        id: r.id,
        storeLocation: r.storeLocation || branchName,
        dateOfInspection: r.dateOfInspection,
        reportSequence: r.reportSequence,
        inspectedBy: r.inspectedBy,
        yes: r.stats.yes,
        no: r.stats.no,
        na: r.stats.na,
        answered: r.stats.answered,
        updatedAtIso: r.updatedAtIso,
        createdAtIso: r.createdAtIso,
      });
    }

    // Ensure current report is always present with its latest stats
    byId.set(report.id, {
      id: report.id,
      storeLocation: report.meta.storeLocation || branchName,
      dateOfInspection: report.meta.dateOfInspection,
      reportSequence: report.meta.reportSequence,
      inspectedBy: report.meta.inspectedBy,
      yes: stats.yes,
      no: stats.no,
      na: stats.na,
      answered: stats.answered,
      updatedAtIso: report.updatedAt || new Date().toISOString(),
      createdAtIso: report.updatedAt || new Date().toISOString(),
    });

    const allBranchList = Array.from(byId.values());
    const seqRecords: ReportSequenceRecord[] = allBranchList.map((r) => ({
      id: r.id,
      storeLocation: r.storeLocation,
      dateOfInspection: r.dateOfInspection,
      reportSequence: r.reportSequence,
      createdAt: r.createdAtIso,
      updatedAt: r.updatedAtIso,
    }));
    const seqMap = resolveReportSequenceMap(seqRecords);

    const sortedNewestFirst = allBranchList
      .filter((r) => r.yes + r.no > 0 || r.answered > 0 || r.id === report.id)
      .sort((a, b) => {
        const dCmp = (b.dateOfInspection || '').localeCompare(
          a.dateOfInspection || ''
        );
        if (dCmp !== 0) return dCmp;
        const sCmp =
          (b.reportSequence ?? seqMap.get(b.id) ?? 0) -
          (a.reportSequence ?? seqMap.get(a.id) ?? 0);
        if (sCmp !== 0) return sCmp;
        return (b.updatedAtIso || '').localeCompare(a.updatedAtIso || '');
      });

    const recentTen = sortedNewestFirst.slice(0, 10).reverse();

    return recentTen.map((rep, idx) => {
      const seq = rep.reportSequence ?? seqMap.get(rep.id);
      const repNo = formatReportNo(
        rep.storeLocation,
        rep.dateOfInspection,
        seq
      );
      const applicable = rep.yes + rep.no;
      const complianceRate =
        applicable > 0 ? Math.round((rep.yes / applicable) * 100) : 0;
      const tenPtScore = Number((complianceRate / 10).toFixed(1));
      const ratioDecimal =
        rep.no > 0
          ? `${(rep.yes / rep.no).toFixed(1)} : 1`
          : rep.yes > 0
            ? `${rep.yes} : 0`
            : '0 : 0';
      const shortDate = rep.dateOfInspection
        ? formatDisplayDate(rep.dateOfInspection).replace(/,\s*\d{4}$/, '')
        : `Audit #${idx + 1}`;
      const seqTag = seq ? `#${String(seq).padStart(3, '0')}` : `#${idx + 1}`;

      return {
        index: idx + 1,
        id: rep.id,
        isCurrentReport: rep.id === report.id,
        axisLabel: `${seqTag} · ${shortDate}`,
        reportNo: repNo,
        dateDisplay: formatDisplayDate(rep.dateOfInspection) || 'Undated',
        inspectedBy: rep.inspectedBy || 'Inspector',
        yes: rep.yes,
        no: rep.no,
        na: rep.na,
        answered: rep.answered,
        applicable,
        complianceRate,
        tenPtScore,
        yesNoRatioText: `${rep.yes} Yes / ${rep.no} No (${ratioDecimal})`,
      };
    });
  }, [
    branchHistoryReports,
    branchName,
    report.id,
    report.meta.dateOfInspection,
    report.meta.inspectedBy,
    report.meta.reportSequence,
    report.meta.storeLocation,
    report.updatedAt,
    stats.answered,
    stats.na,
    stats.no,
    stats.yes,
  ]);

  const trendSummary = useMemo(() => {
    const count = lastTenTrendPoints.length;
    if (count === 0) {
      return {
        count: 0,
        avgRate: stats.complianceRate,
        avgTenPt: stats.tenPointScore,
        totalYes: stats.yes,
        totalNo: stats.no,
        totalNa: stats.na,
        trajectoryDelta: null as number | null,
      };
    }
    const totalYes = lastTenTrendPoints.reduce((s, p) => s + p.yes, 0);
    const totalNo = lastTenTrendPoints.reduce((s, p) => s + p.no, 0);
    const totalNa = lastTenTrendPoints.reduce((s, p) => s + p.na, 0);
    const avgRate = Math.round(
      lastTenTrendPoints.reduce((s, p) => s + p.complianceRate, 0) / count
    );
    const avgTenPt = Number((avgRate / 10).toFixed(1));
    const trajectoryDelta =
      count > 1
        ? lastTenTrendPoints[count - 1].complianceRate -
          lastTenTrendPoints[0].complianceRate
        : null;
    return {
      count,
      avgRate,
      avgTenPt,
      totalYes,
      totalNo,
      totalNa,
      trajectoryDelta,
    };
  }, [lastTenTrendPoints, stats]);

  const activePieMetrics = useMemo(() => {
    const yes =
      pieScope === 'current' ? stats.yes : trendSummary.totalYes;
    const no =
      pieScope === 'current' ? stats.no : trendSummary.totalNo;
    const na =
      pieScope === 'current' ? stats.na : trendSummary.totalNa;
    const applicable = yes + no;
    const yesPct = applicable > 0 ? Math.round((yes / applicable) * 100) : 0;
    const noPct = applicable > 0 ? 100 - yesPct : 0;
    const tenPtScore = Number((yesPct / 10).toFixed(1));
    const ratioText =
      no > 0
        ? `${(yes / no).toFixed(1)} : 1`
        : yes > 0
          ? `${yes} : 0`
          : '0 : 0';
    const scopeLabel =
      pieScope === 'current'
        ? `This Report (${reportNo})`
        : `Last ${trendSummary.count} Store Audits Combined (${branchName})`;

    const slices =
      applicable > 0
        ? [
            {
              name: 'Yes (Complied)',
              shortName: 'Yes',
              value: yes,
              percentage: yesPct,
              color: '#059669',
            },
            {
              name: 'No (Deviations)',
              shortName: 'No',
              value: no,
              percentage: noPct,
              color: '#dc2626',
            },
          ]
        : [
            {
              name: 'No Applicable Items',
              shortName: 'N/A',
              value: 1,
              percentage: 0,
              color: '#cbd5e1',
            },
          ];

    return {
      yes,
      no,
      na,
      applicable,
      yesPct,
      noPct,
      tenPtScore,
      ratioText,
      scopeLabel,
      slices,
    };
  }, [pieScope, stats, trendSummary, reportNo, branchName]);

  const handleCopyPublicUrl = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 pb-12">
      {/* Top Public Read-Only Navigation Bar */}
      <header className="no-print sticky top-0 z-30 bg-slate-950 text-white border-b border-slate-800 shadow-sm">
        <div className="max-w-[1160px] mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-semibold shrink-0">
              <Globe className="w-3.5 h-3.5" />
              <span>Public Read-Only Online Report</span>
            </div>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-bold text-white truncate">
                {report.meta.storeLocation || 'Store Inspection Report'} ·{' '}
                <span className="font-mono text-slate-300">{reportNo}</span>
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                {formatDisplayDate(report.meta.dateOfInspection) || 'No date'} ·{' '}
                {REPORT_CC_LINE} · Verified Live Online Report &amp; Graphs
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowConfidentialityNotice(true)}
              className="inline-flex items-center gap-1.5 px-3 h-8 text-xs font-semibold text-amber-300 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 rounded-md transition-colors whitespace-nowrap"
              title="View Confidentiality Notice"
            >
              <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
              <span>Confidentiality Notice</span>
            </button>

            <button
              type="button"
              onClick={onOpenQrModal}
              className="inline-flex items-center gap-1.5 px-3 h-8 text-xs font-semibold text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-md transition-colors whitespace-nowrap"
            >
              <QrCode className="w-3.5 h-3.5 text-emerald-400" />
              <span>QR Code</span>
            </button>

            <button
              type="button"
              onClick={handleCopyPublicUrl}
              className="inline-flex items-center gap-1.5 px-3 h-8 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-md transition-colors whitespace-nowrap"
            >
              {copiedUrl ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Copied Link</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy Public Link</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 h-8 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-md transition-colors whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>

            <button
              type="button"
              onClick={onExportPdf}
              disabled={isExportingPdf}
              className="inline-flex items-center gap-1.5 px-3.5 h-8 text-xs font-semibold text-white bg-red-700 hover:bg-red-600 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap"
            >
              {isExportingPdf ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>Download PDF</span>
            </button>

            <button
              type="button"
              onClick={onExitPublicView}
              className="inline-flex items-center gap-1.5 px-3 h-8 text-xs font-semibold text-slate-900 bg-white hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
              title="Open full workspace"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Workspace</span>
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-[1160px] mx-auto px-4 sm:px-6 pt-6 space-y-6">
        {/* Top Report Hero & Embedded QR Card */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 shadow-xs">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
            <div className="flex items-start gap-4 min-w-0">
              <div className="shrink-0 hidden sm:block">
                <JiangNanLogo compact />
              </div>
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-red-700 bg-red-50 border border-red-200 px-2 py-0.5 rounded">
                    Report No.: {reportNo}
                  </span>
                  <span className="font-mono text-xs font-bold text-slate-800 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded">
                    {REPORT_CC_LINE}
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                    <Eye className="w-3 h-3" />
                    Read-Only Public Report
                  </span>
                </div>
                <h1 className="text-xl sm:text-2xl font-bold text-slate-950 tracking-tight">
                  {report.meta.storeLocation || 'Store Inspection Report'} —
                  Store Inspection Report &amp; Compliance Analytics
                </h1>
                <p className="text-xs text-slate-600">
                  Date:{' '}
                  <strong className="text-slate-900">
                    {formatDisplayDate(report.meta.dateOfInspection) ||
                      'Not specified'}
                  </strong>
                  {formatInspectionTimeRange(
                    report.meta.timeOfInspection,
                    report.meta.timeOfInspectionEnded
                  )
                    ? ` · Time: ${formatInspectionTimeRange(
                        report.meta.timeOfInspection,
                        report.meta.timeOfInspectionEnded
                      )}`
                    : ''}
                  {report.meta.inspectedBy
                    ? ` · Inspected By: ${report.meta.inspectedBy}`
                    : ''}
                  {` · Form: ${report.meta.documentationNo || 'IQAF-005'} (Rev. ${
                    report.meta.revisionNo || '0'
                  })`}
                </p>
                <p className="text-[11.5px] font-semibold text-slate-800">
                  {REPORT_CREATED_BY_LINE}
                </p>
                <p className="text-[11px] text-slate-500">
                  {IQAF_BASIS_STATEMENT}
                </p>
              </div>
            </div>

            {/* Scannable QR Code Badge */}
            <div className="flex items-center gap-3 p-3 bg-slate-50 border border-slate-200 rounded-xl shrink-0 self-start lg:self-center">
              <button
                type="button"
                onClick={onOpenQrModal}
                className="p-1.5 bg-white border border-slate-200 rounded-lg hover:border-slate-400 transition-colors shrink-0"
                title="Click to enlarge or download QR code"
              >
                <QrCodeSvg value={publicUrl} size={76} marginModules={2} />
              </button>
              <div className="text-xs space-y-1 max-w-[170px]">
                <div className="font-bold text-slate-900 leading-tight">
                  Online Report View
                </div>
                <p className="text-[11px] text-slate-500 leading-snug">
                  Scan for read-only online report
                </p>
                <div className="font-mono text-[10.5px] font-bold text-slate-700">
                  {REPORT_CC_LINE}
                </div>
              </div>
            </div>
          </div>

          {/* 5-Column Executive KPI Strip */}
          <div className="mt-5 pt-4 border-t border-slate-200 grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-lg">
              <div className="text-[11px] font-medium text-slate-500">
                Compliance Score
              </div>
              <div
                className={`mt-1 text-xl font-bold font-mono tabular-nums ${
                  stats.complianceRate === null
                    ? 'text-slate-400'
                    : stats.complianceRate >= 85
                      ? 'text-emerald-700'
                      : stats.complianceRate >= 70
                        ? 'text-amber-700'
                        : 'text-red-700'
                }`}
              >
                {stats.complianceRate !== null
                  ? `${stats.complianceRate}%`
                  : '—'}
              </div>
              <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                {stats.tenPointScore !== null
                  ? `${stats.tenPointScore} / 10 pts`
                  : 'No applicable items'}
              </div>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-lg">
              <div className="text-[11px] font-medium text-slate-500">
                Items Checked
              </div>
              <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-950">
                {stats.answered}/{TOTAL_ITEMS_COUNT}
              </div>
              <div className="text-[11px] text-slate-500 tabular-nums">
                {stats.unanswered} pending
              </div>
            </div>

            <div className="p-3 bg-emerald-50/60 border border-emerald-200/80 rounded-lg">
              <div className="text-[11px] font-medium text-emerald-800">
                Complied (Yes)
              </div>
              <div className="mt-1 text-xl font-bold font-mono tabular-nums text-emerald-700">
                {stats.yes}
              </div>
              <div className="text-[11px] text-emerald-700/80 tabular-nums">
                Met standard
              </div>
            </div>

            <div className="p-3 bg-red-50/60 border border-red-200/80 rounded-lg">
              <div className="text-[11px] font-medium text-red-800">
                Deviations (No)
              </div>
              <div className="mt-1 text-xl font-bold font-mono tabular-nums text-red-700">
                {stats.no}
              </div>
              <div className="text-[11px] text-red-700/80 tabular-nums">
                Corrective action required
              </div>
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-lg col-span-2 sm:col-span-1">
              <div className="text-[11px] font-medium text-slate-500">
                N/A &amp; Photos
              </div>
              <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                {stats.na} N/A
              </div>
              <div className="text-[11px] text-slate-500 tabular-nums">
                {indexedPhotos.length} photo{' '}
                {indexedPhotos.length === 1 ? 'proof' : 'proofs'}
              </div>
            </div>
          </div>

          {/* View Mode Filter Tabs */}
          <div className="no-print mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'all', label: 'Complete Report & Graphs' },
                  { id: 'graphs', label: 'Compliance Graphs Only' },
                  { id: 'checklist', label: 'Full 67-Item Checklist' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                    activeTab === tab.id
                      ? 'bg-white text-slate-950 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <span className="text-[11px] font-mono text-slate-500">
              {REPORT_CC_LINE} · Form {report.meta.documentationNo || 'IQAF-005'}
            </span>
          </div>
        </section>

        {/* ================================================================= */}
        {/* INTERACTIVE COMPLIANCE GRAPHS SECTION                             */}
        {/* ================================================================= */}
        {(activeTab === 'all' || activeTab === 'graphs') && (
          <section
            aria-label="Compliance graphs and store trend analytics"
            className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-950 flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-red-700" />
                  <span>
                    Compliance Analytics &amp; Store Trend Graphs — {branchName}
                  </span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Interactive Yes/No compliance ratio pie chart, 10-inspection
                  store compliance rate trend, and category breakdown (Sections{' '}
                  {SECTION_RANGE_LABEL}).
                </p>
              </div>
              <div className="no-print inline-flex items-center p-0.5 bg-slate-100 rounded-lg self-start sm:self-center">
                <button
                  type="button"
                  onClick={() => setPieScope('current')}
                  className={`px-2.5 h-7 text-xs font-medium rounded-md transition-colors ${
                    pieScope === 'current'
                      ? 'bg-white text-slate-950 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  This Report ({reportNo})
                </button>
                <button
                  type="button"
                  onClick={() => setPieScope('branch_10')}
                  className={`px-2.5 h-7 text-xs font-medium rounded-md transition-colors ${
                    pieScope === 'branch_10'
                      ? 'bg-white text-slate-950 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Last {trendSummary.count} Store Audits
                </button>
              </div>
            </div>

            <div className="p-5 space-y-6">
              {/* Row 1: Yes/No Pie Chart + Last 10 Inspections Trend Area Chart */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                {/* Left Card: Yes/No Compliance Pie Chart */}
                <div className="lg:col-span-5 bg-slate-50/70 border border-slate-200 rounded-xl p-4 flex flex-col justify-between space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide flex items-center gap-1.5">
                        <PieChartIcon className="w-3.5 h-3.5 text-emerald-700" />
                        <span>Yes / No Compliance Pie Chart</span>
                      </h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {activePieMetrics.scopeLabel}
                      </p>
                    </div>
                    <span className="font-mono text-xs font-bold text-slate-800 bg-white border border-slate-200 px-2 py-0.5 rounded">
                      {activePieMetrics.tenPtScore} / 10 pts
                    </span>
                  </div>

                  {/* SVG Pie Chart */}
                  <div className="h-56 w-full relative flex items-center justify-center">
                    {(() => {
                      const cx = 110;
                      const cy = 110;
                      const r = 84;
                      const total = activePieMetrics.slices.reduce(
                        (sum, s) => sum + s.value,
                        0
                      );
                      let currentAngle = -Math.PI / 2;

                      const computedSlices = activePieMetrics.slices.map(
                        (slice) => {
                          const fraction = total > 0 ? slice.value / total : 0;
                          const sliceAngle = fraction * Math.PI * 2;
                          const startAngle = currentAngle;
                          const endAngle = currentAngle + sliceAngle;
                          const midAngle = startAngle + sliceAngle / 2;
                          currentAngle = endAngle;

                          const x1 = cx + r * Math.cos(startAngle);
                          const y1 = cy + r * Math.sin(startAngle);
                          const x2 = cx + r * Math.cos(endAngle);
                          const y2 = cy + r * Math.sin(endAngle);
                          const largeArcFlag = sliceAngle > Math.PI ? 1 : 0;

                          const labelRadius =
                            fraction >= 0.999 ? 0 : r * 0.56;
                          const labelX = cx + labelRadius * Math.cos(midAngle);
                          const labelY = cy + labelRadius * Math.sin(midAngle);

                          const pathD =
                            fraction <= 0 || fraction >= 0.9999
                              ? ''
                              : `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(
                                  2
                                )} A ${r} ${r} 0 ${largeArcFlag} 1 ${x2.toFixed(
                                  2
                                )} ${y2.toFixed(2)} Z`;

                          return {
                            ...slice,
                            fraction,
                            pathD,
                            labelX,
                            labelY,
                          };
                        }
                      );

                      const hovered =
                        computedSlices.find(
                          (s) => s.name === hoveredPieSlice
                        ) ?? null;

                      return (
                        <>
                          <svg
                            viewBox="0 0 220 220"
                            className="w-52 h-52 select-none overflow-visible"
                            role="img"
                            aria-label={`Yes/No compliance pie chart: ${activePieMetrics.yes} Yes (${activePieMetrics.yesPct}%), ${activePieMetrics.no} No (${activePieMetrics.noPct}%)`}
                          >
                            {computedSlices.map((slice) => {
                              if (slice.fraction <= 0) return null;
                              const isHovered = hoveredPieSlice === slice.name;
                              return (
                                <g
                                  key={slice.name}
                                  onMouseEnter={() =>
                                    setHoveredPieSlice(slice.name)
                                  }
                                  onMouseLeave={() => setHoveredPieSlice(null)}
                                  className="cursor-pointer transition-opacity"
                                  style={{
                                    opacity:
                                      hoveredPieSlice && !isHovered ? 0.82 : 1,
                                  }}
                                >
                                  {slice.fraction >= 0.9999 ? (
                                    <circle
                                      cx={cx}
                                      cy={cy}
                                      r={r}
                                      fill={slice.color}
                                      stroke="#ffffff"
                                      strokeWidth={2}
                                    />
                                  ) : (
                                    <path
                                      d={slice.pathD}
                                      fill={slice.color}
                                      stroke="#ffffff"
                                      strokeWidth={2}
                                      strokeLinejoin="round"
                                    />
                                  )}
                                  {activePieMetrics.applicable > 0 &&
                                    slice.percentage >= 7 && (
                                      <text
                                        x={slice.labelX}
                                        y={slice.labelY}
                                        fill="#ffffff"
                                        textAnchor="middle"
                                        dominantBaseline="central"
                                        className="text-[11px] font-bold font-mono pointer-events-none"
                                      >
                                        {slice.shortName} {slice.percentage}%
                                      </text>
                                    )}
                                </g>
                              );
                            })}
                          </svg>

                          {hovered && activePieMetrics.applicable > 0 && (
                            <div className="pointer-events-none absolute top-2 right-2 bg-slate-950 text-white px-3 py-2 rounded-lg shadow-lg border border-slate-800 text-xs space-y-1 z-10">
                              <div className="font-semibold text-white">
                                {hovered.name}
                              </div>
                              <div className="font-mono text-slate-200 tabular-nums">
                                {hovered.value} items ({hovered.percentage}%)
                              </div>
                              <div className="text-[11px] text-slate-400 border-t border-slate-800 pt-1 font-mono tabular-nums">
                                Ratio: {activePieMetrics.yes}Y /{' '}
                                {activePieMetrics.no}N (
                                {activePieMetrics.ratioText})
                              </div>
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>

                  {/* Pie Legend Strip */}
                  <div className="grid grid-cols-3 divide-x divide-slate-200 bg-white border border-slate-200 rounded-lg text-center">
                    <div className="p-2.5">
                      <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block" />
                        Yes
                      </div>
                      <div className="text-sm font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
                        {activePieMetrics.yes} ({activePieMetrics.yesPct}%)
                      </div>
                    </div>
                    <div className="p-2.5">
                      <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
                        <span className="w-2.5 h-2.5 rounded-full bg-red-600 inline-block" />
                        No
                      </div>
                      <div className="text-sm font-bold font-mono tabular-nums text-red-700 mt-0.5">
                        {activePieMetrics.no} ({activePieMetrics.noPct}%)
                      </div>
                    </div>
                    <div className="p-2.5">
                      <div className="text-[11px] font-semibold text-slate-600">
                        Yes : No Ratio
                      </div>
                      <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                        {activePieMetrics.ratioText}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right Card: Store Compliance Rate Trend (Last 10 Inspections) */}
                <div className="lg:col-span-7 border border-slate-200 rounded-xl p-4 flex flex-col justify-between space-y-3 bg-white">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                    <div>
                      <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                        Store Compliance Rate Trend (Last{' '}
                        {lastTenTrendPoints.length}{' '}
                        {lastTenTrendPoints.length === 1
                          ? 'Inspection'
                          : 'Inspections'}
                        )
                      </h3>
                      <div className="flex flex-wrap items-center gap-4 mt-1">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                          <span className="w-3 h-0.5 bg-red-700 inline-block" />
                          Compliance Rate (%)
                        </span>
                        <span className="inline-flex items-center gap-1.5 text-emerald-700">
                          <span className="w-3 border-t border-dashed border-emerald-600 inline-block" />
                          85% Target Benchmark
                        </span>
                      </div>
                    </div>

                    {trendSummary.trajectoryDelta !== null && (
                      <div
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-bold font-mono tabular-nums ${
                          trendSummary.trajectoryDelta > 0
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : trendSummary.trajectoryDelta < 0
                              ? 'bg-red-50 text-red-700 border border-red-200'
                              : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {trendSummary.trajectoryDelta > 0 ? (
                          <TrendingUp className="w-3.5 h-3.5" />
                        ) : trendSummary.trajectoryDelta < 0 ? (
                          <TrendingDown className="w-3.5 h-3.5" />
                        ) : null}
                        {trendSummary.trajectoryDelta > 0
                          ? `+${trendSummary.trajectoryDelta}%`
                          : `${trendSummary.trajectoryDelta}%`}{' '}
                        trend
                      </div>
                    )}
                  </div>

                  {/* Interactive SVG Area / Line Chart */}
                  <div className="h-56 w-full relative">
                    {(() => {
                      const svgW = 620;
                      const svgH = 220;
                      const padL = 42;
                      const padR = 20;
                      const padT = 16;
                      const padB = 34;
                      const plotW = svgW - padL - padR;
                      const plotH = svgH - padT - padB;
                      const count = lastTenTrendPoints.length;

                      const xForIndex = (idx: number) =>
                        count <= 1
                          ? padL + plotW / 2
                          : padL + (idx / (count - 1)) * plotW;
                      const yForPct = (pct: number) =>
                        padT +
                        plotH -
                        (Math.max(0, Math.min(100, pct)) / 100) * plotH;

                      const coords = lastTenTrendPoints.map((pt, idx) => ({
                        pt,
                        x: xForIndex(idx),
                        y: yForPct(pt.complianceRate),
                      }));

                      const linePath = coords
                        .map(
                          (c, idx) =>
                            `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(
                              1
                            )} ${c.y.toFixed(1)}`
                        )
                        .join(' ');

                      const areaPath =
                        coords.length > 1
                          ? `${linePath} L ${coords[
                              coords.length - 1
                            ].x.toFixed(1)} ${(padT + plotH).toFixed(
                              1
                            )} L ${coords[0].x.toFixed(1)} ${(
                              padT + plotH
                            ).toFixed(1)} Z`
                          : '';

                      const target85Y = yForPct(85);
                      const hoveredCoord =
                        coords.find((c) => c.pt.id === hoveredTrendPointId) ??
                        null;

                      return (
                        <>
                          <svg
                            viewBox={`0 0 ${svgW} ${svgH}`}
                            className="w-full h-full select-none overflow-visible"
                            role="img"
                            aria-label={`Compliance rate trend chart for ${branchName}`}
                          >
                            <defs>
                              <linearGradient
                                id="publicReportComplianceFill"
                                x1="0"
                                y1="0"
                                x2="0"
                                y2="1"
                              >
                                <stop
                                  offset="5%"
                                  stopColor="#b91c1c"
                                  stopOpacity={0.22}
                                />
                                <stop
                                  offset="95%"
                                  stopColor="#b91c1c"
                                  stopOpacity={0.02}
                                />
                              </linearGradient>
                            </defs>

                            {[0, 25, 50, 75, 100].map((tick) => {
                              const ty = yForPct(tick);
                              return (
                                <g key={tick}>
                                  <line
                                    x1={padL}
                                    y1={ty}
                                    x2={svgW - padR}
                                    y2={ty}
                                    stroke="#e2e8f0"
                                    strokeDasharray="3 3"
                                  />
                                  <text
                                    x={padL - 8}
                                    y={ty}
                                    textAnchor="end"
                                    dominantBaseline="central"
                                    fill="#64748b"
                                    className="text-[10.5px] font-mono"
                                  >
                                    {tick}%
                                  </text>
                                </g>
                              );
                            })}

                            {/* 85% Benchmark Line */}
                            <line
                              x1={padL}
                              y1={target85Y}
                              x2={svgW - padR}
                              y2={target85Y}
                              stroke="#059669"
                              strokeDasharray="4 4"
                              strokeWidth={1.5}
                            />

                            {areaPath && (
                              <path
                                d={areaPath}
                                fill="url(#publicReportComplianceFill)"
                              />
                            )}

                            {linePath && (
                              <path
                                d={linePath}
                                fill="none"
                                stroke="#b91c1c"
                                strokeWidth={2.5}
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            )}

                            {coords.map(({ pt, x, y }) => {
                              const isHovered = hoveredTrendPointId === pt.id;
                              const isCurrent = pt.isCurrentReport;
                              return (
                                <g
                                  key={pt.id}
                                  onMouseEnter={() =>
                                    setHoveredTrendPointId(pt.id)
                                  }
                                  onMouseLeave={() =>
                                    setHoveredTrendPointId(null)
                                  }
                                  className="cursor-pointer"
                                >
                                  <text
                                    x={x}
                                    y={svgH - 10}
                                    textAnchor="middle"
                                    fill={isCurrent ? '#b91c1c' : '#64748b'}
                                    className={`text-[10px] font-mono ${
                                      isCurrent ? 'font-bold' : ''
                                    }`}
                                  >
                                    {pt.axisLabel}
                                  </text>
                                  <circle
                                    cx={x}
                                    cy={y}
                                    r={14}
                                    fill="transparent"
                                  />
                                  <circle
                                    cx={x}
                                    cy={y}
                                    r={isHovered || isCurrent ? 6 : 4.5}
                                    fill={isCurrent ? '#059669' : '#b91c1c'}
                                    stroke="#ffffff"
                                    strokeWidth={2}
                                  />
                                </g>
                              );
                            })}
                          </svg>

                          {hoveredCoord && (
                            <div className="pointer-events-none absolute top-2 right-2 bg-slate-950 text-white px-3.5 py-2.5 rounded-lg shadow-lg border border-slate-800 text-xs space-y-1 z-10 max-w-xs">
                              <div className="font-mono font-bold text-white">
                                {hoveredCoord.pt.reportNo}
                                {hoveredCoord.pt.isCurrentReport
                                  ? ' (Current Report)'
                                  : ''}
                              </div>
                              <div className="text-slate-300">
                                {hoveredCoord.pt.dateDisplay} · Inspector:{' '}
                                {hoveredCoord.pt.inspectedBy}
                              </div>
                              <div className="pt-1 border-t border-slate-800 flex items-center justify-between gap-4">
                                <span className="text-slate-400">
                                  Compliance Rate:
                                </span>
                                <span className="font-mono font-bold text-emerald-400">
                                  {hoveredCoord.pt.complianceRate}% (
                                  {hoveredCoord.pt.tenPtScore} / 10 pts)
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-4">
                                <span className="text-slate-400">
                                  Yes / No Ratio:
                                </span>
                                <span className="font-mono font-semibold text-white">
                                  {hoveredCoord.pt.yesNoRatioText}
                                </span>
                              </div>
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>

                  {/* Store Trend Summary Footer Strip */}
                  <div className="grid grid-cols-3 divide-x divide-slate-200 bg-slate-50 border border-slate-200 rounded-lg text-center">
                    <div className="p-2">
                      <div className="text-[10.5px] font-semibold text-slate-500">
                        Store Avg ({trendSummary.count}{' '}
                        {trendSummary.count === 1 ? 'Audit' : 'Audits'})
                      </div>
                      <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                        {trendSummary.avgRate !== null
                          ? `${trendSummary.avgRate}% (${trendSummary.avgTenPt}/10)`
                          : '—'}
                      </div>
                    </div>
                    <div className="p-2">
                      <div className="text-[10.5px] font-semibold text-slate-500">
                        This Report Score
                      </div>
                      <div className="text-sm font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
                        {stats.complianceRate !== null
                          ? `${stats.complianceRate}% (${stats.tenPointScore}/10)`
                          : '—'}
                      </div>
                    </div>
                    <div className="p-2">
                      <div className="text-[10.5px] font-semibold text-slate-500">
                        Total Yes / No
                      </div>
                      <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                        {trendSummary.totalYes}Y / {trendSummary.totalNo}N
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Row 2: Category Compliance Breakdown Horizontal Bar Chart (Sections A–Q) */}
              <div className="border border-slate-200 rounded-xl p-4 bg-white space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                      Category Compliance Breakdown Graph (Sections{' '}
                      {SECTION_RANGE_LABEL})
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Section-by-section compliance rate (%), 10-point decimal
                      score, and Yes/No item counts for {reportNo}.
                    </p>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] font-medium text-slate-600">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" />
                      ≥85% Compliant
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block" />
                      70–84% Needs Attention
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-xs bg-red-600 inline-block" />
                      &lt;70% Failed
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2.5 pt-1">
                  {stats.categoryRows.map((cat) => {
                    const barColor =
                      cat.score === null
                        ? 'bg-slate-300'
                        : cat.score >= 85
                          ? 'bg-emerald-600'
                          : cat.score >= 70
                            ? 'bg-amber-500'
                            : 'bg-red-600';
                    const scoreTextColor =
                      cat.score === null
                        ? 'text-slate-400'
                        : cat.score >= 85
                          ? 'text-emerald-700'
                          : cat.score >= 70
                            ? 'text-amber-700'
                            : 'text-red-700';

                    return (
                      <div key={cat.code} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-slate-800 truncate">
                            <span className="font-mono font-bold text-slate-950">
                              {cat.code}.
                            </span>{' '}
                            {cat.title}
                          </span>
                          <div className="flex items-center gap-2 shrink-0 font-mono text-[11px] tabular-nums">
                            <span className="text-emerald-700">
                              {cat.yes}Y
                            </span>
                            <span
                              className={
                                cat.no > 0
                                  ? 'text-red-700 font-bold'
                                  : 'text-slate-400'
                              }
                            >
                              {cat.no}N
                            </span>
                            {cat.na > 0 && (
                              <span className="text-slate-400">
                                {cat.na}N/A
                              </span>
                            )}
                            <span className={`font-bold ${scoreTextColor}`}>
                              {cat.score !== null
                                ? `${cat.score}% (${cat.tenPointScore}/10)`
                                : 'N/A'}
                            </span>
                          </div>
                        </div>
                        <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full ${barColor} rounded-full transition-all`}
                            style={{
                              width: `${cat.score !== null ? cat.score : 0}%`,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ================================================================= */}
        {/* RECORDED DEVIATIONS & CORRECTIVE ACTIONS REGISTER                 */}
        {/* ================================================================= */}
        {activeTab !== 'graphs' && (
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-950">
                  Summary of Deviations &amp; Corrective Actions (
                  {stats.deviations.length})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  All non-compliant (&ldquo;No&rdquo;) items recorded during
                  this inspection along with required corrective actions.
                </p>
              </div>
              <span
                className={`font-mono text-xs font-bold px-2.5 py-1 rounded-md ${
                  stats.deviations.length === 0
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-red-50 text-red-700 border border-red-200'
                }`}
              >
                {stats.deviations.length}{' '}
                {stats.deviations.length === 1 ? 'Deviation' : 'Deviations'}
              </span>
            </div>

            {stats.deviations.length === 0 ? (
              <div className="p-6 flex items-center gap-3 text-xs text-emerald-900 bg-emerald-50/40">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                <span>
                  No non-compliant items (&ldquo;No&rdquo;) were recorded during
                  this inspection.
                </span>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-700 font-bold text-left">
                      <th className="py-2.5 px-3 w-14 text-center">No.</th>
                      <th className="py-2.5 px-3 w-1/3">
                        Category &amp; Inspection Standard
                      </th>
                      <th className="py-2.5 px-3">Deviation / Findings</th>
                      <th className="py-2.5 px-3">Corrective Action</th>
                      <th className="py-2.5 px-3 w-28 text-center">Photos</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {stats.deviations.map(
                      ({ item, sectionTitle, response }) => {
                        const pNums = photoNumbersByItem.get(item.number) ?? [];
                        return (
                          <tr key={item.number} className="align-top">
                            <td className="py-3 px-3 text-center font-mono font-bold text-red-700 tabular-nums">
                              #{item.number}
                            </td>
                            <td className="py-3 px-3">
                              <div className="font-bold text-[11px] text-slate-500">
                                {item.sectionCode}. {sectionTitle}
                              </div>
                              <div className="text-slate-900 font-medium mt-0.5">
                                {item.text}
                              </div>
                            </td>
                            <td className="py-3 px-3 text-red-900 whitespace-pre-wrap break-words">
                              {response.deviation.trim() || '—'}
                            </td>
                            <td className="py-3 px-3 text-slate-800 whitespace-pre-wrap break-words">
                              {response.correctiveAction.trim() || '—'}
                            </td>
                            <td className="py-3 px-3 text-center">
                              {response.photos.length > 0 ? (
                                <div className="flex flex-wrap items-center justify-center gap-1">
                                  {response.photos.map((photo, idx) => (
                                    <button
                                      key={photo.id}
                                      type="button"
                                      onClick={() =>
                                        onInspectPhoto(
                                          item.number,
                                          item.text,
                                          photo
                                        )
                                      }
                                      className="relative group w-9 h-9 rounded border border-slate-300 overflow-hidden bg-slate-100"
                                      title={`View Photo #${
                                        pNums[idx] ?? idx + 1
                                      }`}
                                    >
                                      <img
                                        src={photo.dataUrl}
                                        alt={
                                          photo.caption ||
                                          `Item ${item.number} photo`
                                        }
                                        referrerPolicy="no-referrer"
                                        className="w-full h-full object-cover"
                                      />
                                    </button>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-slate-400 font-mono">
                                  —
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      }
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* ================================================================= */}
        {/* FULL 67-ITEM READ-ONLY STORE INSPECTION CHECKLIST                 */}
        {/* ================================================================= */}
        {(activeTab === 'all' || activeTab === 'checklist') && (
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-950 flex items-center gap-2">
                  <FileCheck2 className="w-4 h-4 text-slate-700" />
                  <span>
                    Store Inspection Checklist — All {TOTAL_SECTIONS_COUNT}{' '}
                    Categories ({TOTAL_ITEMS_COUNT} Items)
                  </span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Read-only public view of every inspection item, compliance
                  status, deviation, and corrective action.
                </p>
              </div>
              <span className="font-mono text-xs text-slate-600">
                Form {report.meta.documentationNo || 'IQAF-005'} · Rev.{' '}
                {report.meta.revisionNo || '0'} · {REPORT_CC_LINE}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-800 text-white font-bold text-left">
                    <th className="py-2.5 px-3 w-14 text-center">No.</th>
                    <th className="py-2.5 px-3 w-2/5">Inspection Standard</th>
                    <th className="py-2.5 px-3 w-24 text-center">Complied?</th>
                    <th className="py-2.5 px-3">Deviation / Findings</th>
                    <th className="py-2.5 px-3">Corrective Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {CHECKLIST_SECTIONS.map((section) => (
                    <React.Fragment key={section.code}>
                      <tr className="bg-slate-100 border-y border-slate-300 font-bold text-slate-900">
                        <td className="py-2 px-3 text-center font-mono">
                          {section.code}.
                        </td>
                        <td colSpan={4} className="py-2 px-3">
                          {section.title}
                        </td>
                      </tr>
                      {section.items.map((item) => {
                        const resp =
                          report.responses[item.number] ??
                          createEmptyResponse();
                        const photoNums =
                          photoNumbersByItem.get(item.number) ?? [];
                        return (
                          <tr key={item.number} className="align-top">
                            <td className="py-2.5 px-3 text-center font-mono text-slate-600 tabular-nums">
                              {item.number}
                            </td>
                            <td className="py-2.5 px-3 text-slate-900">
                              <div>{item.text}</div>
                              {photoNums.length > 0 && (
                                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                  {resp.photos.map((photo, pIdx) => (
                                    <button
                                      key={photo.id}
                                      type="button"
                                      onClick={() =>
                                        onInspectPhoto(
                                          item.number,
                                          item.text,
                                          photo
                                        )
                                      }
                                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[10.5px] font-mono font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 transition-colors"
                                    >
                                      <Camera className="w-3 h-3" />
                                      Photo #{photoNums[pIdx] ?? pIdx + 1}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-center font-bold">
                              {resp.complied === 'Yes' ? (
                                <span className="inline-block px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  Yes
                                </span>
                              ) : resp.complied === 'No' ? (
                                <span className="inline-block px-2 py-0.5 rounded bg-red-50 text-red-700 border border-red-200">
                                  No
                                </span>
                              ) : resp.complied === 'N/A' ? (
                                <span className="inline-block px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                                  N/A
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-slate-700 whitespace-pre-wrap break-words">
                              {resp.deviation.trim() || '—'}
                            </td>
                            <td className="py-2.5 px-3 text-slate-700 whitespace-pre-wrap break-words">
                              {resp.correctiveAction.trim() || '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* ================================================================= */}
        {/* PHOTO PROOF APPENDIX & OFFICIAL SIGN-OFFS                         */}
        {/* ================================================================= */}
        {activeTab !== 'graphs' && indexedPhotos.length > 0 && (
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-950">
                  Photo Proof &amp; Evidence Attachment ({indexedPhotos.length})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Click any photo proof to inspect full size.
                </p>
              </div>
              <span className="font-mono text-xs text-slate-500">
                {REPORT_CC_LINE}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {indexedPhotos.map((entry) => (
                <div
                  key={entry.photo.id}
                  className="border border-slate-200 rounded-lg overflow-hidden bg-white flex flex-col"
                >
                  <div className="bg-slate-100 border-b border-slate-200 px-3 py-1.5 flex items-center justify-between text-xs font-bold">
                    <span className="font-mono">
                      Photo #{entry.photoIndex} · Item #{entry.itemNumber} (
                      {entry.sectionCode})
                    </span>
                    <span
                      className={
                        entry.complied === 'No'
                          ? 'text-red-700'
                          : entry.complied === 'Yes'
                            ? 'text-emerald-700'
                            : 'text-slate-600'
                      }
                    >
                      {entry.complied || '—'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onInspectPhoto(
                        entry.itemNumber,
                        entry.itemText,
                        entry.photo
                      )
                    }
                    className="h-48 bg-slate-50 p-2 flex items-center justify-center overflow-hidden hover:opacity-95 transition-opacity"
                  >
                    <img
                      src={entry.photo.dataUrl}
                      alt={
                        entry.photo.caption || `Photo #${entry.photoIndex}`
                      }
                      referrerPolicy="no-referrer"
                      className="max-h-full max-w-full object-contain"
                    />
                  </button>
                  <div className="p-3 text-xs space-y-1 flex-1 flex flex-col justify-between">
                    <div>
                      <div className="font-semibold text-slate-900">
                        {entry.sectionCode}. {entry.sectionTitle} —{' '}
                        {entry.itemText}
                      </div>
                      {entry.photo.caption.trim() && (
                        <div className="text-slate-700 mt-1">
                          <strong>Caption:</strong> {entry.photo.caption}
                        </div>
                      )}
                    </div>
                    <div className="text-[10.5px] font-mono text-slate-400 pt-1 border-t border-slate-100">
                      Taken: {formatTakenTimestamp(entry.photo.capturedAt)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Official Sign-Offs & Verification Block */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-950">
              Sign-Off &amp; Verification
            </h2>
            <span className="font-mono text-xs font-bold text-slate-800">
              Quality Assurance Department · {REPORT_CC_LINE}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {(
              [
                {
                  label: 'Performed By',
                  role: 'Food Safety Compliance Officer',
                  entry: report.signOffs.performedBy,
                },
                {
                  label: 'Acknowledged By',
                  role: 'Restaurant / Shift Manager',
                  entry: report.signOffs.acknowledgedBy,
                },
                {
                  label: 'Noted By',
                  role: 'Area Manager',
                  entry: report.signOffs.notedBy,
                },
                {
                  label: 'Reviewed By',
                  role: 'Learning and Development Manager',
                  entry: report.signOffs.reviewedBy,
                },
                {
                  label: 'Approved By',
                  role: 'Quality Assurance Specialist / FSCO',
                  entry: report.signOffs.approvedBy,
                },
              ] as const
            ).map((sig) => (
              <div
                key={sig.label}
                className="border border-slate-200 rounded-lg p-3 flex flex-col justify-between bg-slate-50/50"
              >
                <div className="text-xs font-bold text-slate-900 border-b border-slate-200 pb-1.5">
                  {sig.label}
                </div>
                <div className="h-20 flex flex-col items-center justify-end py-2">
                  {sig.entry.signatureDataUrl ? (
                    <img
                      src={sig.entry.signatureDataUrl}
                      alt={`${sig.label} signature`}
                      referrerPolicy="no-referrer"
                      className="max-h-12 max-w-full object-contain"
                    />
                  ) : (
                    <span className="text-[11px] italic text-slate-400">
                      No signature attached
                    </span>
                  )}
                  {(sig.entry.printedName || sig.entry.date) && (
                    <div className="text-[11px] font-bold text-slate-900 text-center mt-1">
                      {[
                        sig.entry.printedName.trim(),
                        sig.entry.date
                          ? formatDisplayDate(sig.entry.date)
                          : '',
                      ]
                        .filter(Boolean)
                        .join(' / ')}
                    </div>
                  )}
                </div>
                <div className="text-[10.5px] text-slate-500 text-center border-t border-slate-200 pt-1.5">
                  {sig.role}
                </div>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span className="font-mono font-bold text-slate-900">
              Report No.: {reportNo}
            </span>
            <span className="font-semibold text-slate-800">
              {REPORT_CREATED_BY_LINE}
            </span>
            <span>
              Basis Form #: {report.meta.documentationNo || 'IQAF-005'} ·
              Revision No.: {report.meta.revisionNo || '0'}
            </span>
          </div>
          <p className="text-[10.5px] italic text-slate-400">
            {REPORT_CONFIDENTIALITY_NOTICE}
          </p>
        </section>
      </div>

      {/* Confidentiality Notice Pop-up Modal */}
      {showConfidentialityNotice && (
        <div
          className="no-print fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confidentiality-notice-modal-title"
        >
          <div className="w-full max-w-md bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 bg-slate-950 text-white flex items-center gap-3 border-b border-slate-800">
              <div className="w-9 h-9 rounded-lg bg-amber-500/20 border border-amber-400/40 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5 text-amber-400" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
                  Quality Assurance Department · {REPORT_CC_LINE}
                </div>
                <h2
                  id="confidentiality-notice-modal-title"
                  className="text-base font-bold text-white leading-tight"
                >
                  Confidentiality Notice
                </h2>
              </div>
            </div>

            <div className="p-5 space-y-4">
              <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-950 leading-relaxed font-medium">
                {REPORT_CONFIDENTIALITY_NOTICE}
              </div>

              <div className="text-xs text-slate-600 space-y-1.5 leading-relaxed">
                <p>
                  You are accessing the <strong>Online Report View</strong> for{' '}
                  <strong className="text-slate-900">
                    {report.meta.storeLocation || 'Store Inspection Report'}
                  </strong>{' '}
                  (<span className="font-mono font-bold text-slate-900">{reportNo}</span>).
                </p>
                <p>
                  This document contains internal food safety, hygiene, and
                  quality assurance audit findings prepared under{' '}
                  <span className="font-mono font-semibold text-slate-800">
                    {report.meta.documentationNo || 'IQAF-005'}
                  </span>
                  . Please handle all report data and photographic evidence in
                  accordance with company confidentiality policies.
                </p>
                <p className="font-semibold text-slate-800">
                  {REPORT_CREATED_BY_LINE}
                </p>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2.5 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowConfidentialityNotice(false)}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-bold text-white bg-red-700 hover:bg-red-800 rounded-lg transition-colors shadow-xs"
                >
                  <Check className="w-4 h-4" />
                  <span>I Understand &amp; View Online Report</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
