import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  FileDiff,
  Filter,
  Loader2,
  MinusCircle,
  Search,
  X,
} from 'lucide-react';
import {
  ALL_CHECKLIST_ITEMS,
  CHECKLIST_SECTIONS,
  SECTION_RANGE_LABEL,
  TOTAL_ITEMS_COUNT,
  formatReportNo,
} from '../data/checklistData';
import type {
  ComplianceStatus,
  InspectionReport,
  ItemResponse,
} from '../types/inspection';

function computeReportMetrics(responses: Record<number, ItemResponse>) {
  let answered = 0;
  let yes = 0;
  let no = 0;
  let na = 0;
  for (const item of ALL_CHECKLIST_ITEMS) {
    const r = responses[item.number];
    if (!r) continue;
    if (r.complied) answered++;
    if (r.complied === 'Yes') yes++;
    if (r.complied === 'No') no++;
    if (r.complied === 'N/A') na++;
  }
  const applicable = yes + no;
  const complianceRate =
    applicable > 0 ? Math.round((yes / applicable) * 100) : null;
  return { answered, yes, no, na, complianceRate };
}

export type CompareReportSource = 'current' | 'cloud' | 'shared' | 'local';

export interface CompareReportOption {
  key: string; // `${source}:${id}`
  id: string;
  source: CompareReportSource;
  sourceLabel: string;
  storeLocation: string;
  dateOfInspection: string;
  reportNo: string;
  inspectedBy: string;
  updatedAtIso: string;
}

interface CompareReportsModalProps {
  isOpen: boolean;
  onClose: () => void;
  options: CompareReportOption[];
  initialKeyA: string;
  initialKeyB: string;
  onResolveReport: (
    id: string,
    source: CompareReportSource
  ) => Promise<InspectionReport | null>;
}

type DiffFilterMode = 'all_diffs' | 'answer_diffs' | 'note_diffs' | 'all_items';

interface ItemComparisonRow {
  itemNumber: number;
  sectionCode: string;
  sectionTitle: string;
  text: string;
  answerA: ComplianceStatus;
  answerB: ComplianceStatus;
  deviationA: string;
  deviationB: string;
  actionA: string;
  actionB: string;
  photosCountA: number;
  photosCountB: number;
  answerDiff: boolean;
  deviationDiff: boolean;
  actionDiff: boolean;
  anyNoteDiff: boolean;
  anyDiff: boolean;
  transitionKind:
    | 'resolved'
    | 'new_deviation'
    | 'persistent_deviation'
    | 'answer_changed'
    | 'notes_only'
    | 'identical';
}

function normalizeTextForCompare(value: string | undefined | null): string {
  return (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function formatAnswerLabel(status: ComplianceStatus): string {
  if (status === 'Yes') return 'Yes';
  if (status === 'No') return 'No';
  if (status === 'N/A') return 'N/A';
  return 'Unanswered';
}

function renderAnswerBadge(
  status: ComplianceStatus,
  isDifferent: boolean
): React.ReactNode {
  if (status === 'Yes') {
    return (
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded border ${
          isDifferent
            ? 'bg-emerald-100 text-emerald-950 border-emerald-400 ring-1 ring-emerald-400/50'
            : 'bg-emerald-50 text-emerald-900 border-emerald-200'
        }`}
      >
        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
        Yes
      </span>
    );
  }
  if (status === 'No') {
    return (
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded border ${
          isDifferent
            ? 'bg-red-100 text-red-950 border-red-400 ring-1 ring-red-400/50'
            : 'bg-red-50 text-red-900 border-red-200'
        }`}
      >
        <AlertTriangle className="w-3.5 h-3.5 text-red-700 shrink-0" />
        No (Deviation)
      </span>
    );
  }
  if (status === 'N/A') {
    return (
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded border ${
          isDifferent
            ? 'bg-slate-200 text-slate-900 border-slate-400 ring-1 ring-slate-400/50'
            : 'bg-slate-100 text-slate-700 border-slate-200'
        }`}
      >
        <MinusCircle className="w-3.5 h-3.5 text-slate-600 shrink-0" />
        N/A
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded border ${
        isDifferent
          ? 'bg-amber-50 text-amber-900 border-amber-300 ring-1 ring-amber-300/50'
          : 'bg-slate-50 text-slate-500 border-slate-200'
      }`}
    >
      Unanswered
    </span>
  );
}

export const CompareReportsModal: React.FC<CompareReportsModalProps> = ({
  isOpen,
  onClose,
  options,
  initialKeyA,
  initialKeyB,
  onResolveReport,
}) => {
  const [selectedKeyA, setSelectedKeyA] = useState<string>(initialKeyA);
  const [selectedKeyB, setSelectedKeyB] = useState<string>(initialKeyB);
  const [reportA, setReportA] = useState<InspectionReport | null>(null);
  const [reportB, setReportB] = useState<InspectionReport | null>(null);
  const [loadingA, setLoadingA] = useState<boolean>(false);
  const [loadingB, setLoadingB] = useState<boolean>(false);
  const [errorA, setErrorA] = useState<string | null>(null);
  const [errorB, setErrorB] = useState<string | null>(null);

  const [filterMode, setFilterMode] = useState<DiffFilterMode>('all_diffs');
  const [sectionFilter, setSectionFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  useEffect(() => {
    if (isOpen) {
      setSelectedKeyA(initialKeyA);
      setSelectedKeyB(initialKeyB);
    }
  }, [isOpen, initialKeyA, initialKeyB]);

  const optionA = useMemo(
    () => options.find((o) => o.key === selectedKeyA) ?? null,
    [options, selectedKeyA]
  );

  const optionB = useMemo(
    () => options.find((o) => o.key === selectedKeyB) ?? null,
    [options, selectedKeyB]
  );

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    if (!optionA) {
      setReportA(null);
      setErrorA(null);
      return;
    }
    setLoadingA(true);
    setErrorA(null);
    onResolveReport(optionA.id, optionA.source)
      .then((res) => {
        if (cancelled) return;
        if (res) {
          setReportA(res);
        } else {
          setReportA(null);
          setErrorA('Could not load Report A.');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setReportA(null);
          setErrorA('Failed to load Report A.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingA(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, optionA, onResolveReport]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    if (!optionB) {
      setReportB(null);
      setErrorB(null);
      return;
    }
    setLoadingB(true);
    setErrorB(null);
    onResolveReport(optionB.id, optionB.source)
      .then((res) => {
        if (cancelled) return;
        if (res) {
          setReportB(res);
        } else {
          setReportB(null);
          setErrorB('Could not load Report B.');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setReportB(null);
          setErrorB('Failed to load Report B.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingB(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, optionB, onResolveReport]);

  const handleSwapReports = () => {
    const prevA = selectedKeyA;
    setSelectedKeyA(selectedKeyB);
    setSelectedKeyB(prevA);
  };

  const metricsA = useMemo(
    () => (reportA ? computeReportMetrics(reportA.responses) : null),
    [reportA]
  );
  const metricsB = useMemo(
    () => (reportB ? computeReportMetrics(reportB.responses) : null),
    [reportB]
  );

  const comparisonRows = useMemo<ItemComparisonRow[]>(() => {
    if (!reportA || !reportB) return [];
    const rows: ItemComparisonRow[] = [];

    for (const section of CHECKLIST_SECTIONS) {
      for (const item of section.items) {
        const respA = reportA.responses[item.number];
        const respB = reportB.responses[item.number];

        const answerA: ComplianceStatus = respA?.complied ?? '';
        const answerB: ComplianceStatus = respB?.complied ?? '';
        const deviationA = (respA?.deviation ?? '').trim();
        const deviationB = (respB?.deviation ?? '').trim();
        const actionA = (respA?.correctiveAction ?? '').trim();
        const actionB = (respB?.correctiveAction ?? '').trim();

        const answerDiff = answerA !== answerB;
        const deviationDiff =
          normalizeTextForCompare(deviationA) !==
          normalizeTextForCompare(deviationB);
        const actionDiff =
          normalizeTextForCompare(actionA) !== normalizeTextForCompare(actionB);
        const anyNoteDiff = deviationDiff || actionDiff;
        const anyDiff = answerDiff || anyNoteDiff;

        let transitionKind: ItemComparisonRow['transitionKind'] = 'identical';
        if (answerA === 'No' && answerB === 'Yes') {
          transitionKind = 'resolved';
        } else if (answerA !== 'No' && answerB === 'No') {
          transitionKind = 'new_deviation';
        } else if (answerA === 'No' && answerB === 'No' && anyNoteDiff) {
          transitionKind = 'persistent_deviation';
        } else if (answerDiff) {
          transitionKind = 'answer_changed';
        } else if (anyNoteDiff) {
          transitionKind = 'notes_only';
        }

        rows.push({
          itemNumber: item.number,
          sectionCode: section.code,
          sectionTitle: section.title,
          text: item.text,
          answerA,
          answerB,
          deviationA,
          deviationB,
          actionA,
          actionB,
          photosCountA: respA?.photos?.length ?? 0,
          photosCountB: respB?.photos?.length ?? 0,
          answerDiff,
          deviationDiff,
          actionDiff,
          anyNoteDiff,
          anyDiff,
          transitionKind,
        });
      }
    }

    return rows;
  }, [reportA, reportB]);

  const diffSummary = useMemo(() => {
    let totalDiffs = 0;
    let answerDiffs = 0;
    let deviationDiffs = 0;
    let actionDiffs = 0;
    let anyNoteDiffs = 0;
    let resolvedCount = 0;
    let newDeviationCount = 0;

    for (const row of comparisonRows) {
      if (row.anyDiff) totalDiffs++;
      if (row.answerDiff) answerDiffs++;
      if (row.deviationDiff) deviationDiffs++;
      if (row.actionDiff) actionDiffs++;
      if (row.anyNoteDiff) anyNoteDiffs++;
      if (row.transitionKind === 'resolved') resolvedCount++;
      if (row.transitionKind === 'new_deviation') newDeviationCount++;
    }

    return {
      totalDiffs,
      answerDiffs,
      deviationDiffs,
      actionDiffs,
      anyNoteDiffs,
      resolvedCount,
      newDeviationCount,
      identicalCount: comparisonRows.length - totalDiffs,
    };
  }, [comparisonRows]);

  const filteredRows = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return comparisonRows.filter((row) => {
      if (filterMode === 'all_diffs' && !row.anyDiff) return false;
      if (filterMode === 'answer_diffs' && !row.answerDiff) return false;
      if (filterMode === 'note_diffs' && !row.anyNoteDiff) return false;

      if (sectionFilter !== 'ALL' && row.sectionCode !== sectionFilter) {
        return false;
      }

      if (query) {
        const matchesNumber = String(row.itemNumber).includes(query);
        const matchesText = row.text.toLowerCase().includes(query);
        const matchesSection =
          row.sectionCode.toLowerCase().includes(query) ||
          row.sectionTitle.toLowerCase().includes(query);
        const matchesNotes =
          row.deviationA.toLowerCase().includes(query) ||
          row.deviationB.toLowerCase().includes(query) ||
          row.actionA.toLowerCase().includes(query) ||
          row.actionB.toLowerCase().includes(query);
        if (!matchesNumber && !matchesText && !matchesSection && !matchesNotes) {
          return false;
        }
      }

      return true;
    });
  }, [comparisonRows, filterMode, sectionFilter, searchQuery]);

  const groupedSections = useMemo(() => {
    const map = new Map<
      string,
      {
        code: string;
        title: string;
        rows: ItemComparisonRow[];
      }
    >();

    for (const row of filteredRows) {
      const existing = map.get(row.sectionCode);
      if (existing) {
        existing.rows.push(row);
      } else {
        map.set(row.sectionCode, {
          code: row.sectionCode,
          title: row.sectionTitle,
          rows: [row],
        });
      }
    }

    return Array.from(map.values());
  }, [filteredRows]);

  if (!isOpen) return null;

  const reportNoA = reportA
    ? optionA?.reportNo ||
      formatReportNo(
        reportA.meta.storeLocation,
        reportA.meta.dateOfInspection,
        reportA.meta.reportSequence
      )
    : '—';
  const reportNoB = reportB
    ? optionB?.reportNo ||
      formatReportNo(
        reportB.meta.storeLocation,
        reportB.meta.dateOfInspection,
        reportB.meta.reportSequence
      )
    : '—';
  const isSameReportSelected =
    Boolean(selectedKeyA) && selectedKeyA === selectedKeyB;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="compare-reports-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-7xl max-h-[94vh] flex flex-col overflow-hidden">
        {/* Top Modal Header */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-red-700 flex items-center justify-center shrink-0">
              <FileDiff className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0">
              <h2
                id="compare-reports-title"
                className="text-sm sm:text-base font-bold tracking-tight text-white truncate"
              >
                Compare Inspection Reports
              </h2>
              <p className="text-xs text-slate-300 truncate">
                Side-by-side comparison of checklist answers, deviation findings, and corrective action notes across all {TOTAL_ITEMS_COUNT} items
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 px-3 h-8 text-xs font-semibold text-slate-200 hover:text-white bg-slate-800 hover:bg-slate-700 rounded-md transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
            Close
          </button>
        </div>

        {/* Scrollable Modal Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 bg-slate-50">
          {/* Report A & Report B Selector Controls */}
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="grid grid-cols-1 lg:grid-cols-11 gap-3 items-end">
              {/* Report A Selector */}
              <div className="lg:col-span-5">
                <label
                  htmlFor="compare-select-report-a"
                  className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
                >
                  Report A (Baseline / Earlier Report)
                </label>
                <select
                  id="compare-select-report-a"
                  value={selectedKeyA}
                  onChange={(e) => setSelectedKeyA(e.target.value)}
                  className="w-full h-10 px-3 text-xs sm:text-sm bg-white border border-slate-300 rounded-md text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700"
                >
                  {options.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      [{opt.sourceLabel}] {opt.storeLocation || 'Unspecified Branch'} —{' '}
                      {opt.dateOfInspection || 'No Date'} ({opt.reportNo})
                    </option>
                  ))}
                </select>
              </div>

              {/* Swap Button */}
              <div className="lg:col-span-1 flex justify-center">
                <button
                  type="button"
                  onClick={handleSwapReports}
                  title="Swap Report A and Report B"
                  className="inline-flex items-center justify-center gap-1.5 w-full lg:w-10 h-10 px-3 lg:px-0 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-md transition-colors"
                >
                  <ArrowLeftRight className="w-4 h-4" />
                  <span className="lg:hidden">Swap Reports A &amp; B</span>
                </button>
              </div>

              {/* Report B Selector */}
              <div className="lg:col-span-5">
                <label
                  htmlFor="compare-select-report-b"
                  className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
                >
                  Report B (Comparison / Target Report)
                </label>
                <select
                  id="compare-select-report-b"
                  value={selectedKeyB}
                  onChange={(e) => setSelectedKeyB(e.target.value)}
                  className="w-full h-10 px-3 text-xs sm:text-sm bg-white border border-slate-300 rounded-md text-slate-900 font-medium focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700"
                >
                  {options.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      [{opt.sourceLabel}] {opt.storeLocation || 'Unspecified Branch'} —{' '}
                      {opt.dateOfInspection || 'No Date'} ({opt.reportNo})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {isSameReportSelected && (
              <div className="mt-3 px-3 py-2 bg-amber-50 border border-amber-200 rounded-md text-xs text-amber-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  Report A and Report B are currently set to the exact same report. Select a different report in either dropdown above to compare differences.
                </span>
              </div>
            )}
          </div>

          {/* Loading or Error States */}
          {(loadingA || loadingB) && (
            <div className="bg-white border border-slate-200 rounded-lg p-8 flex items-center justify-center gap-2.5 text-sm text-slate-600">
              <Loader2 className="w-5 h-5 animate-spin text-red-700" />
              <span>Loading full checklist responses for comparison…</span>
            </div>
          )}

          {!loadingA && !loadingB && (errorA || errorB) && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-4 text-xs text-red-900 space-y-1">
              {errorA && <p className="font-semibold">Report A: {errorA}</p>}
              {errorB && <p className="font-semibold">Report B: {errorB}</p>}
            </div>
          )}

          {/* Side-by-Side Report Summary & Diff KPI Strip */}
          {!loadingA && !loadingB && reportA && reportB && metricsA && metricsB && (
            <>
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
                {/* Report A Metadata Card */}
                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <div className="flex items-center justify-between gap-2 pb-2 mb-2.5 border-b border-slate-100">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Report A · {optionA?.sourceLabel}
                    </span>
                    <span className="font-mono text-xs font-bold text-slate-800 tabular-nums">
                      {reportNoA}
                    </span>
                  </div>
                  <div className="text-sm font-bold text-slate-900 truncate">
                    {reportA.meta.storeLocation || 'Unspecified Store Location'}
                  </div>
                  <div className="mt-1 text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-mono tabular-nums">
                      Date: <strong>{reportA.meta.dateOfInspection || '—'}</strong>
                    </span>
                    <span>
                      Inspector: <strong>{reportA.meta.inspectedBy || '—'}</strong>
                    </span>
                  </div>
                  <div className="mt-3 pt-2.5 border-t border-slate-100 grid grid-cols-4 gap-2 text-center">
                    <div className="bg-slate-50 border border-slate-200/80 rounded p-1.5">
                      <div className="text-[10px] uppercase text-slate-500 font-semibold">
                        Score
                      </div>
                      <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                        {metricsA.complianceRate !== null
                          ? `${metricsA.complianceRate}%`
                          : '—'}
                      </div>
                    </div>
                    <div className="bg-emerald-50/70 border border-emerald-200/80 rounded p-1.5">
                      <div className="text-[10px] uppercase text-emerald-800 font-semibold">
                        Yes
                      </div>
                      <div className="text-sm font-bold font-mono tabular-nums text-emerald-900">
                        {metricsA.yes}
                      </div>
                    </div>
                    <div className="bg-red-50/70 border border-red-200/80 rounded p-1.5">
                      <div className="text-[10px] uppercase text-red-800 font-semibold">
                        No
                      </div>
                      <div className="text-sm font-bold font-mono tabular-nums text-red-900">
                        {metricsA.no}
                      </div>
                    </div>
                    <div className="bg-slate-50 border border-slate-200/80 rounded p-1.5">
                      <div className="text-[10px] uppercase text-slate-600 font-semibold">
                        N/A
                      </div>
                      <div className="text-sm font-bold font-mono tabular-nums text-slate-800">
                        {metricsA.na}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Comparison Summary Card */}
                <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col justify-between">
                  <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-100">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-red-700">
                      Difference Summary (A vs B)
                    </span>
                    <span className="font-mono text-xs font-semibold text-slate-600 tabular-nums">
                      {TOTAL_ITEMS_COUNT} Checklist Items
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2">
                    <div className="bg-amber-50/80 border border-amber-200 rounded p-2">
                      <div className="text-[10px] uppercase font-bold text-amber-900">
                        Items w/ Diffs
                      </div>
                      <div className="text-base font-bold font-mono tabular-nums text-amber-950">
                        {diffSummary.totalDiffs}
                      </div>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded p-2">
                      <div className="text-[10px] uppercase font-bold text-slate-700">
                        Answer Changes
                      </div>
                      <div className="text-base font-bold font-mono tabular-nums text-slate-900">
                        {diffSummary.answerDiffs}
                      </div>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded p-2">
                      <div className="text-[10px] uppercase font-bold text-slate-700">
                        Note Changes
                      </div>
                      <div className="text-base font-bold font-mono tabular-nums text-slate-900">
                        {diffSummary.anyNoteDiffs}
                      </div>
                    </div>
                    <div className="bg-slate-50 border border-slate-200 rounded p-2">
                      <div className="text-[10px] uppercase font-bold text-slate-600">
                        Resolved / New No
                      </div>
                      <div className="text-xs font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                        <span className="text-emerald-700">
                          +{diffSummary.resolvedCount} fixed
                        </span>{' '}
                        ·{' '}
                        <span className="text-red-700">
                          {diffSummary.newDeviationCount} new
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Report B Metadata Card */}
                <div className="bg-white border border-slate-200 rounded-lg p-4">
                  <div className="flex items-center justify-between gap-2 pb-2 mb-2.5 border-b border-slate-100">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Report B · {optionB?.sourceLabel}
                    </span>
                    <span className="font-mono text-xs font-bold text-slate-800 tabular-nums">
                      {reportNoB}
                    </span>
                  </div>
                  <div className="text-sm font-bold text-slate-900 truncate">
                    {reportB.meta.storeLocation || 'Unspecified Store Location'}
                  </div>
                  <div className="mt-1 text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-mono tabular-nums">
                      Date: <strong>{reportB.meta.dateOfInspection || '—'}</strong>
                    </span>
                    <span>
                      Inspector: <strong>{reportB.meta.inspectedBy || '—'}</strong>
                    </span>
                  </div>
                  <div className="mt-3 pt-2.5 border-t border-slate-100 grid grid-cols-4 gap-2 text-center">
                    <div className="bg-slate-50 border border-slate-200/80 rounded p-1.5">
                      <div className="text-[10px] uppercase text-slate-500 font-semibold">
                        Score
                      </div>
                      <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                        {metricsB.complianceRate !== null
                          ? `${metricsB.complianceRate}%`
                          : '—'}
                      </div>
                    </div>
                    <div className="bg-emerald-50/70 border border-emerald-200/80 rounded p-1.5">
                      <div className="text-[10px] uppercase text-emerald-800 font-semibold">
                        Yes
                      </div>
                      <div className="text-sm font-bold font-mono tabular-nums text-emerald-900">
                        {metricsB.yes}
                      </div>
                    </div>
                    <div className="bg-red-50/70 border border-red-200/80 rounded p-1.5">
                      <div className="text-[10px] uppercase text-red-800 font-semibold">
                        No
                      </div>
                      <div className="text-sm font-bold font-mono tabular-nums text-red-900">
                        {metricsB.no}
                      </div>
                    </div>
                    <div className="bg-slate-50 border border-slate-200/80 rounded p-1.5">
                      <div className="text-[10px] uppercase text-slate-600 font-semibold">
                        N/A
                      </div>
                      <div className="text-sm font-bold font-mono tabular-nums text-slate-800">
                        {metricsB.na}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Filter Tabs, Section Dropdown & Search Bar */}
              <div className="bg-white border border-slate-200 rounded-lg p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                {/* Filter Mode Tabs */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setFilterMode('all_diffs')}
                    className={`px-3 h-8 text-xs font-semibold rounded-md transition-colors font-mono tabular-nums ${
                      filterMode === 'all_diffs'
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    All Differences ({diffSummary.totalDiffs})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode('answer_diffs')}
                    className={`px-3 h-8 text-xs font-semibold rounded-md transition-colors font-mono tabular-nums ${
                      filterMode === 'answer_diffs'
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    Answer Changes ({diffSummary.answerDiffs})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode('note_diffs')}
                    className={`px-3 h-8 text-xs font-semibold rounded-md transition-colors font-mono tabular-nums ${
                      filterMode === 'note_diffs'
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    Deviation / Note Changes ({diffSummary.anyNoteDiffs})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode('all_items')}
                    className={`px-3 h-8 text-xs font-semibold rounded-md transition-colors font-mono tabular-nums ${
                      filterMode === 'all_items'
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    All Items ({TOTAL_ITEMS_COUNT})
                  </button>
                </div>

                {/* Section Filter & Text Search */}
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  <div className="relative">
                    <Filter className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <select
                      aria-label="Filter by checklist section"
                      value={sectionFilter}
                      onChange={(e) => setSectionFilter(e.target.value)}
                      className="h-8 pl-8 pr-3 text-xs bg-white border border-slate-300 rounded-md text-slate-800 focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700"
                    >
                      <option value="ALL">All Sections ({SECTION_RANGE_LABEL})</option>
                      {CHECKLIST_SECTIONS.map((sec) => (
                        <option key={sec.code} value={sec.code}>
                          Section {sec.code}: {sec.title}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="relative min-w-[220px]">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search item #, text, or notes…"
                      className="w-full h-8 pl-8 pr-7 text-xs bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                        aria-label="Clear search"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Side-by-Side Comparison Table */}
              {groupedSections.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-lg p-10 text-center space-y-2">
                  <p className="text-sm font-semibold text-slate-800">
                    {filterMode === 'all_diffs' && diffSummary.totalDiffs === 0
                      ? 'No differences found between Report A and Report B.'
                      : 'No checklist items match your current filter criteria.'}
                  </p>
                  <p className="text-xs text-slate-500">
                    {filterMode !== 'all_items'
                      ? `Switch to "All Items (${TOTAL_ITEMS_COUNT})" to inspect every checklist question side-by-side.`
                      : `Try clearing the search query or selecting "All Sections (${SECTION_RANGE_LABEL})".`}
                  </p>
                  {filterMode !== 'all_items' && (
                    <button
                      type="button"
                      onClick={() => setFilterMode('all_items')}
                      className="mt-2 inline-flex items-center gap-1.5 px-3.5 h-8 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
                    >
                      Show All {TOTAL_ITEMS_COUNT} Items
                    </button>
                  )}
                </div>
              ) : (
                <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-left">
                      <thead>
                        <tr className="bg-slate-900 text-white text-[11px] font-bold uppercase tracking-wider">
                          <th className="py-2.5 px-3 w-12 text-center border-r border-slate-800">
                            #
                          </th>
                          <th className="py-2.5 px-3 min-w-[220px] max-w-[300px] border-r border-slate-800">
                            Checklist Requirement
                          </th>
                          <th className="py-2.5 px-3 min-w-[260px] w-[30%] border-r border-slate-800">
                            Report A ({reportA.meta.storeLocation || 'Branch A'} ·{' '}
                            {reportA.meta.dateOfInspection || 'No Date'})
                          </th>
                          <th className="py-2.5 px-3 min-w-[260px] w-[30%] border-r border-slate-800">
                            Report B ({reportB.meta.storeLocation || 'Branch B'} ·{' '}
                            {reportB.meta.dateOfInspection || 'No Date'})
                          </th>
                          <th className="py-2.5 px-3 w-44">
                            Difference Highlights
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 text-xs">
                        {groupedSections.map((section) => (
                          <React.Fragment key={section.code}>
                            {/* Section Group Banner */}
                            <tr className="bg-slate-100 border-y border-slate-200">
                              <td
                                colSpan={5}
                                className="py-2 px-3 font-bold text-slate-800 text-xs"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span>
                                    Section {section.code} — {section.title}
                                  </span>
                                  <span className="font-mono text-[11px] font-semibold text-slate-600 tabular-nums">
                                    Showing {section.rows.length}{' '}
                                    {section.rows.length === 1 ? 'item' : 'items'}
                                  </span>
                                </div>
                              </td>
                            </tr>

                            {section.rows.map((row) => {
                              const rowHighlightClass = row.anyDiff
                                ? 'bg-amber-50/25 hover:bg-amber-50/50'
                                : 'bg-white hover:bg-slate-50/80';

                              return (
                                <tr
                                  key={row.itemNumber}
                                  className={`${rowHighlightClass} transition-colors align-top`}
                                >
                                  {/* Item Number */}
                                  <td className="py-3 px-3 font-mono font-bold text-slate-800 text-center tabular-nums border-r border-slate-200">
                                    {row.itemNumber}
                                  </td>

                                  {/* Requirement Text */}
                                  <td className="py-3 px-3 text-slate-900 border-r border-slate-200 leading-relaxed">
                                    {row.text}
                                  </td>

                                  {/* Report A Answer & Deviation Notes */}
                                  <td
                                    className={`py-3 px-3 border-r border-slate-200 space-y-2 ${
                                      row.anyDiff ? 'bg-amber-50/20' : ''
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      {renderAnswerBadge(
                                        row.answerA,
                                        row.answerDiff
                                      )}
                                      {row.photosCountA > 0 && (
                                        <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                                          {row.photosCountA}{' '}
                                          {row.photosCountA === 1
                                            ? 'photo'
                                            : 'photos'}
                                        </span>
                                      )}
                                    </div>

                                    {(row.deviationA ||
                                      row.deviationB ||
                                      row.answerA === 'No') && (
                                      <div
                                        className={`p-2 rounded border text-xs ${
                                          row.deviationDiff
                                            ? 'bg-amber-50/90 border-amber-300 text-slate-900'
                                            : 'bg-slate-50 border-slate-200 text-slate-700'
                                        }`}
                                      >
                                        <div className="flex items-center justify-between gap-1 mb-0.5">
                                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                                            Deviation / Findings
                                          </span>
                                          {row.deviationDiff && (
                                            <span className="text-[10px] font-bold uppercase text-amber-800">
                                              Differs
                                            </span>
                                          )}
                                        </div>
                                        {row.deviationA ? (
                                          <p className="whitespace-pre-wrap break-words leading-snug">
                                            {row.deviationA}
                                          </p>
                                        ) : (
                                          <p className="italic text-slate-400">
                                            No deviation note recorded
                                          </p>
                                        )}
                                      </div>
                                    )}

                                    {(row.actionA ||
                                      row.actionB ||
                                      row.answerA === 'No') && (
                                      <div
                                        className={`p-2 rounded border text-xs ${
                                          row.actionDiff
                                            ? 'bg-amber-50/90 border-amber-300 text-slate-900'
                                            : 'bg-slate-50 border-slate-200 text-slate-700'
                                        }`}
                                      >
                                        <div className="flex items-center justify-between gap-1 mb-0.5">
                                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                                            Corrective Action
                                          </span>
                                          {row.actionDiff && (
                                            <span className="text-[10px] font-bold uppercase text-amber-800">
                                              Differs
                                            </span>
                                          )}
                                        </div>
                                        {row.actionA ? (
                                          <p className="whitespace-pre-wrap break-words leading-snug">
                                            {row.actionA}
                                          </p>
                                        ) : (
                                          <p className="italic text-slate-400">
                                            No corrective action recorded
                                          </p>
                                        )}
                                      </div>
                                    )}
                                  </td>

                                  {/* Report B Answer & Deviation Notes */}
                                  <td
                                    className={`py-3 px-3 border-r border-slate-200 space-y-2 ${
                                      row.anyDiff ? 'bg-amber-50/20' : ''
                                    }`}
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      {renderAnswerBadge(
                                        row.answerB,
                                        row.answerDiff
                                      )}
                                      {row.photosCountB > 0 && (
                                        <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                                          {row.photosCountB}{' '}
                                          {row.photosCountB === 1
                                            ? 'photo'
                                            : 'photos'}
                                        </span>
                                      )}
                                    </div>

                                    {(row.deviationA ||
                                      row.deviationB ||
                                      row.answerB === 'No') && (
                                      <div
                                        className={`p-2 rounded border text-xs ${
                                          row.deviationDiff
                                            ? 'bg-amber-50/90 border-amber-300 text-slate-900'
                                            : 'bg-slate-50 border-slate-200 text-slate-700'
                                        }`}
                                      >
                                        <div className="flex items-center justify-between gap-1 mb-0.5">
                                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                                            Deviation / Findings
                                          </span>
                                          {row.deviationDiff && (
                                            <span className="text-[10px] font-bold uppercase text-amber-800">
                                              Differs
                                            </span>
                                          )}
                                        </div>
                                        {row.deviationB ? (
                                          <p className="whitespace-pre-wrap break-words leading-snug">
                                            {row.deviationB}
                                          </p>
                                        ) : (
                                          <p className="italic text-slate-400">
                                            No deviation note recorded
                                          </p>
                                        )}
                                      </div>
                                    )}

                                    {(row.actionA ||
                                      row.actionB ||
                                      row.answerB === 'No') && (
                                      <div
                                        className={`p-2 rounded border text-xs ${
                                          row.actionDiff
                                            ? 'bg-amber-50/90 border-amber-300 text-slate-900'
                                            : 'bg-slate-50 border-slate-200 text-slate-700'
                                        }`}
                                      >
                                        <div className="flex items-center justify-between gap-1 mb-0.5">
                                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                                            Corrective Action
                                          </span>
                                          {row.actionDiff && (
                                            <span className="text-[10px] font-bold uppercase text-amber-800">
                                              Differs
                                            </span>
                                          )}
                                        </div>
                                        {row.actionB ? (
                                          <p className="whitespace-pre-wrap break-words leading-snug">
                                            {row.actionB}
                                          </p>
                                        ) : (
                                          <p className="italic text-slate-400">
                                            No corrective action recorded
                                          </p>
                                        )}
                                      </div>
                                    )}
                                  </td>

                                  {/* Explicit Difference Summary Column */}
                                  <td className="py-3 px-3 space-y-1.5">
                                    {!row.anyDiff ? (
                                      <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500">
                                        <CheckCircle2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                        Identical
                                      </span>
                                    ) : (
                                      <div className="space-y-1.5">
                                        {row.transitionKind === 'resolved' && (
                                          <div className="px-2 py-1 rounded bg-emerald-50 border border-emerald-300 text-emerald-950 font-semibold text-[11px]">
                                            Resolved (No → Yes)
                                          </div>
                                        )}
                                        {row.transitionKind ===
                                          'new_deviation' && (
                                          <div className="px-2 py-1 rounded bg-red-50 border border-red-300 text-red-950 font-semibold text-[11px]">
                                            New Deviation (
                                            {formatAnswerLabel(row.answerA)} → No)
                                          </div>
                                        )}
                                        {row.transitionKind ===
                                          'answer_changed' && (
                                          <div className="px-2 py-1 rounded bg-amber-50 border border-amber-300 text-amber-950 font-semibold text-[11px]">
                                            Answer:{' '}
                                            {formatAnswerLabel(row.answerA)} →{' '}
                                            {formatAnswerLabel(row.answerB)}
                                          </div>
                                        )}
                                        {row.deviationDiff && (
                                          <div className="px-2 py-1 rounded bg-amber-50/90 border border-amber-200 text-amber-900 font-medium text-[11px]">
                                            Deviation note changed
                                          </div>
                                        )}
                                        {row.actionDiff && (
                                          <div className="px-2 py-1 rounded bg-amber-50/90 border border-amber-200 text-amber-900 font-medium text-[11px]">
                                            Corrective action changed
                                          </div>
                                        )}
                                      </div>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </React.Fragment>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
