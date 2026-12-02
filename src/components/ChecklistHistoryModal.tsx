import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  Clock,
  Eye,
  History,
  Loader2,
  MinusCircle,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  CHECKLIST_SECTIONS,
  TOTAL_ITEMS_COUNT,
  formatReportNo,
} from '../data/checklistData';
import type {
  ChecklistHistoryEntry,
  ComplianceStatus,
  InspectionReport,
} from '../types/inspection';

interface ChecklistHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentReport: InspectionReport;
  entries: ChecklistHistoryEntry[];
  isLoading: boolean;
  isReadOnly?: boolean;
  onCreateCheckpointNow: (customLabel?: string) => Promise<void>;
  onRestoreVersion: (entry: ChecklistHistoryEntry) => Promise<void>;
}

function formatHistoryTimestamp(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
}

function renderStatusPill(status: ComplianceStatus) {
  if (status === 'Yes') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded bg-emerald-50 text-emerald-900 border border-emerald-200">
        <CheckCircle2 className="w-3 h-3 text-emerald-700" />
        Yes
      </span>
    );
  }
  if (status === 'No') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded bg-red-50 text-red-900 border border-red-200">
        <AlertTriangle className="w-3 h-3 text-red-700" />
        No
      </span>
    );
  }
  if (status === 'N/A') {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded bg-slate-100 text-slate-700 border border-slate-200">
        <MinusCircle className="w-3 h-3 text-slate-600" />
        N/A
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded">
      Unanswered
    </span>
  );
}

export const ChecklistHistoryModal: React.FC<ChecklistHistoryModalProps> = ({
  isOpen,
  onClose,
  currentReport,
  entries,
  isLoading,
  isReadOnly = false,
  onCreateCheckpointNow,
  onRestoreVersion,
}) => {
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [onlyDiffsFromCurrent, setOnlyDiffsFromCurrent] = useState(false);
  const [checkpointLabel, setCheckpointLabel] = useState('');
  const [isSavingCheckpoint, setIsSavingCheckpoint] = useState(false);
  const [isRestoringId, setIsRestoringId] = useState<string | null>(null);

  const activeEntry = useMemo(() => {
    if (entries.length === 0) return null;
    if (selectedEntryId) {
      const found = entries.find((e) => e.id === selectedEntryId);
      if (found) return found;
    }
    return entries[0];
  }, [entries, selectedEntryId]);

  const diffFromCurrentCount = useMemo(() => {
    if (!activeEntry) return 0;
    let count = 0;
    for (const sec of CHECKLIST_SECTIONS) {
      for (const item of sec.items) {
        const snapR = activeEntry.snapshot.responses[item.number];
        const currR = currentReport.responses[item.number];
        const aComp = snapR?.complied ?? '';
        const bComp = currR?.complied ?? '';
        const aDev = (snapR?.deviation ?? '').trim();
        const bDev = (currR?.deviation ?? '').trim();
        const aAct = (snapR?.correctiveAction ?? '').trim();
        const bAct = (currR?.correctiveAction ?? '').trim();
        const aPhotos = (snapR?.photos ?? [])
          .map((p) => `${p.id}:${(p.caption ?? '').trim()}`)
          .join('|');
        const bPhotos = (currR?.photos ?? [])
          .map((p) => `${p.id}:${(p.caption ?? '').trim()}`)
          .join('|');
        if (
          aComp !== bComp ||
          aDev !== bDev ||
          aAct !== bAct ||
          aPhotos !== bPhotos
        ) {
          count++;
        }
      }
    }
    return count;
  }, [activeEntry, currentReport]);

  if (!isOpen) return null;

  const reportNo = formatReportNo(
    currentReport.meta.storeLocation,
    currentReport.meta.dateOfInspection,
    currentReport.meta.reportSequence
  );

  const handleSaveManualCheckpoint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingCheckpoint || isReadOnly) return;
    setIsSavingCheckpoint(true);
    try {
      await onCreateCheckpointNow(
        checkpointLabel.trim() || 'Manual checklist checkpoint'
      );
      setCheckpointLabel('');
    } finally {
      setIsSavingCheckpoint(false);
    }
  };

  const handleRestore = async (entry: ChecklistHistoryEntry) => {
    if (isRestoringId || isReadOnly) return;
    setIsRestoringId(entry.id);
    try {
      await onRestoreVersion(entry);
      onClose();
    } finally {
      setIsRestoringId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="checklist-history-title"
    >
      <div className="bg-white border border-slate-200 rounded-xl shadow-xl w-full max-w-6xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-red-700 flex items-center justify-center shrink-0">
              <History className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0">
              <h2
                id="checklist-history-title"
                className="text-sm sm:text-base font-bold tracking-tight text-white truncate"
              >
                Checklist Version History &amp; Audit Trail
              </h2>
              <p className="text-xs text-slate-300 truncate font-mono tabular-nums">
                {currentReport.meta.storeLocation || 'Unspecified Branch'} ·{' '}
                {currentReport.meta.dateOfInspection || 'No Date'} · {reportNo}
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

        {/* Manual Checkpoint Bar */}
        {!isReadOnly && (
          <form
            onSubmit={handleSaveManualCheckpoint}
            className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0"
          >
            <div className="text-xs text-slate-600">
              Versions are recorded automatically as you edit and save. You can also save a named checkpoint anytime:
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                maxLength={120}
                value={checkpointLabel}
                onChange={(e) => setCheckpointLabel(e.target.value)}
                placeholder="Optional note (e.g., Pre-kitchen audit)…"
                className="h-8 px-3 text-xs bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-700/20 focus:border-red-700 min-w-[210px]"
              />
              <button
                type="submit"
                disabled={isSavingCheckpoint}
                className="inline-flex items-center gap-1.5 px-3 h-8 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-md transition-colors whitespace-nowrap"
              >
                {isSavingCheckpoint ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <BookmarkPlus className="w-3.5 h-3.5" />
                )}
                Save Checkpoint Now
              </button>
            </div>
          </form>
        )}

        {/* Body: Left Timeline List + Right Snapshot Inspector */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          {/* Left Column: Revision Timeline */}
          <div className="lg:col-span-5 bg-slate-50/60 overflow-y-auto max-h-[75vh] p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Saved Revisions ({entries.length})
              </h3>
              {isLoading && (
                <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Syncing…
                </span>
              )}
            </div>

            {entries.length === 0 && !isLoading ? (
              <div className="bg-white border border-slate-200 rounded-lg p-6 text-center space-y-2">
                <p className="text-xs font-semibold text-slate-800">
                  No version snapshots recorded yet for this checklist.
                </p>
                <p className="text-xs text-slate-500">
                  Click &ldquo;Save Checkpoint Now&rdquo; above or edit the checklist to automatically record version history.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {entries.map((entry, idx) => {
                  const isSelected = activeEntry?.id === entry.id;
                  return (
                    <div
                      key={entry.id}
                      onClick={() => setSelectedEntryId(entry.id)}
                      className={`p-3 rounded-lg border transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-white border-red-700 ring-1 ring-red-700/20 shadow-xs'
                          : 'bg-white border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="px-2 py-0.5 text-[11px] font-mono font-bold rounded bg-slate-900 text-white tabular-nums">
                            v{entry.syncVersion || entries.length - idx}
                          </span>
                          <span className="text-xs font-bold text-slate-900 truncate">
                            {entry.actionLabel}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono text-slate-500 tabular-nums shrink-0">
                          {entry.stats.complianceRate !== null
                            ? `${entry.stats.complianceRate}%`
                            : '—'}
                        </span>
                      </div>

                      <p className="mt-1.5 text-xs text-slate-700 leading-snug">
                        {entry.changeSummary}
                      </p>

                      <div className="mt-2 pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                          <Clock className="w-3 h-3 text-slate-400" />
                          {formatHistoryTimestamp(entry.savedAtIso)}
                        </span>
                        <span className="font-mono tabular-nums">
                          {entry.stats.answered}/{TOTAL_ITEMS_COUNT} ans ·{' '}
                          <strong className="text-emerald-700">
                            {entry.stats.yes}Y
                          </strong>{' '}
                          ·{' '}
                          <strong className="text-red-700">
                            {entry.stats.no}N
                          </strong>
                        </span>
                      </div>

                      <div className="mt-2 flex items-center justify-between gap-2">
                        <span className="text-[11px] text-slate-500 truncate">
                          By: <strong>{entry.actorName || 'Inspector'}</strong>
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedEntryId(entry.id);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors"
                          >
                            <Eye className="w-3 h-3" />
                            Inspect
                          </button>
                          {!isReadOnly && (
                            <button
                              type="button"
                              disabled={isRestoringId === entry.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleRestore(entry);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded transition-colors"
                            >
                              {isRestoringId === entry.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <RotateCcw className="w-3 h-3" />
                              )}
                              Restore
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Column: Snapshot Inspector */}
          <div className="lg:col-span-7 bg-white overflow-y-auto max-h-[75vh] p-4 space-y-4">
            {!activeEntry ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Select a revision on the left to inspect its checklist answers and deviation notes.
              </div>
            ) : (
              <>
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 text-xs font-mono font-bold rounded bg-slate-900 text-white">
                        Version v{activeEntry.syncVersion}
                      </span>
                      <span className="text-xs font-bold text-slate-900">
                        {activeEntry.actionLabel}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-1">
                      Saved {formatHistoryTimestamp(activeEntry.savedAtIso)} by{' '}
                      <strong>{activeEntry.actorName || 'Inspector'}</strong> ·{' '}
                      Branch:{' '}
                      <strong>
                        {activeEntry.snapshot.meta.storeLocation || 'Unspecified'}
                      </strong>
                    </p>
                  </div>

                  {!isReadOnly && (
                    <button
                      type="button"
                      disabled={isRestoringId === activeEntry.id}
                      onClick={() => void handleRestore(activeEntry)}
                      className="inline-flex items-center gap-1.5 px-3.5 h-8 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded-md transition-colors shrink-0"
                    >
                      {isRestoringId === activeEntry.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3.5 h-3.5" />
                      )}
                      Restore This Version
                    </button>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">
                    {diffFromCurrentCount === 0
                      ? 'Matches current active form state'
                      : `${diffFromCurrentCount} ${diffFromCurrentCount === 1 ? 'item differs' : 'items differ'} from current active form`}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setOnlyDiffsFromCurrent(false)}
                      className={`px-2.5 h-7 text-xs font-semibold rounded transition-colors ${
                        !onlyDiffsFromCurrent
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      All {TOTAL_ITEMS_COUNT} Items
                    </button>
                    <button
                      type="button"
                      onClick={() => setOnlyDiffsFromCurrent(true)}
                      className={`px-2.5 h-7 text-xs font-semibold rounded transition-colors ${
                        onlyDiffsFromCurrent
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      Differences vs Current ({diffFromCurrentCount})
                    </button>
                  </div>
                </div>

                {/* Snapshot Checklist Table */}
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="bg-slate-900 text-white text-[11px] font-bold uppercase tracking-wider">
                        <th className="py-2 px-2.5 w-11 text-center border-r border-slate-800">
                          #
                        </th>
                        <th className="py-2 px-2.5 border-r border-slate-800">
                          Requirement &amp; Snapshot Notes
                        </th>
                        <th className="py-2 px-2.5 w-28 border-r border-slate-800">
                          Snapshot
                        </th>
                        <th className="py-2 px-2.5 w-28">
                          Current Form
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {CHECKLIST_SECTIONS.map((section) => {
                        const visibleItems = section.items.filter((item) => {
                          if (!onlyDiffsFromCurrent) return true;
                          const snapR =
                            activeEntry.snapshot.responses[item.number];
                          const currR = currentReport.responses[item.number];
                          const aPhotos = (snapR?.photos ?? [])
                            .map((p) => `${p.id}:${(p.caption ?? '').trim()}`)
                            .join('|');
                          const bPhotos = (currR?.photos ?? [])
                            .map((p) => `${p.id}:${(p.caption ?? '').trim()}`)
                            .join('|');
                          return (
                            (snapR?.complied ?? '') !==
                              (currR?.complied ?? '') ||
                            (snapR?.deviation ?? '').trim() !==
                              (currR?.deviation ?? '').trim() ||
                            (snapR?.correctiveAction ?? '').trim() !==
                              (currR?.correctiveAction ?? '').trim() ||
                            aPhotos !== bPhotos
                          );
                        });
                        if (visibleItems.length === 0) return null;

                        return (
                          <React.Fragment key={section.code}>
                            <tr className="bg-slate-100 border-y border-slate-200">
                              <td
                                colSpan={4}
                                className="py-1.5 px-2.5 font-bold text-slate-800"
                              >
                                Section {section.code} — {section.title}
                              </td>
                            </tr>
                            {visibleItems.map((item) => {
                              const snapR =
                                activeEntry.snapshot.responses[item.number];
                              const currR =
                                currentReport.responses[item.number];
                              const aPhotos = (snapR?.photos ?? [])
                                .map((p) => `${p.id}:${(p.caption ?? '').trim()}`)
                                .join('|');
                              const bPhotos = (currR?.photos ?? [])
                                .map((p) => `${p.id}:${(p.caption ?? '').trim()}`)
                                .join('|');
                              const differs =
                                (snapR?.complied ?? '') !==
                                  (currR?.complied ?? '') ||
                                (snapR?.deviation ?? '').trim() !==
                                  (currR?.deviation ?? '').trim() ||
                                (snapR?.correctiveAction ?? '').trim() !==
                                  (currR?.correctiveAction ?? '').trim() ||
                                aPhotos !== bPhotos;

                              return (
                                <tr
                                  key={item.number}
                                  className={
                                    differs ? 'bg-amber-50/35' : 'bg-white'
                                  }
                                >
                                  <td className="py-2.5 px-2.5 font-mono font-bold text-center text-slate-800 border-r border-slate-200 align-top">
                                    {item.number}
                                  </td>
                                  <td className="py-2.5 px-2.5 text-slate-900 border-r border-slate-200 align-top space-y-1">
                                    <p>{item.text}</p>
                                    {snapR?.deviation && (
                                      <p className="text-[11px] text-red-900 bg-red-50/70 border border-red-200 rounded px-2 py-1">
                                        <strong>Deviation:</strong>{' '}
                                        {snapR.deviation}
                                      </p>
                                    )}
                                    {snapR?.correctiveAction && (
                                      <p className="text-[11px] text-slate-700 bg-slate-50 border border-slate-200 rounded px-2 py-1">
                                        <strong>Corrective Action:</strong>{' '}
                                        {snapR.correctiveAction}
                                      </p>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-2.5 border-r border-slate-200 align-top">
                                    {renderStatusPill(snapR?.complied ?? '')}
                                  </td>
                                  <td className="py-2.5 px-2.5 align-top">
                                    {renderStatusPill(currR?.complied ?? '')}
                                  </td>
                                </tr>
                              );
                            })}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
